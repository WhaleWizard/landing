import type { PlacementStat, ReceiptBreakdown, ReceiptCandidate } from '../../shared/attribution-insights';

type Window = { from: string; to: string };
type Slice = Pick<PlacementStat, 'source' | 'medium' | 'campaign' | 'content'>;
type Confirmed = Slice & { currency: string; cents: number };

const fields = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'];
const usableTags = fields.map(key => `length(trim(l.${key})) > 0 AND instr(l.${key}, '{') = 0 AND instr(l.${key}, '}') = 0`).join(' AND ');
// A subsequent submission can inherit a previous set of tags. Never promote it
// to an ad match. Re-evaluate consent, trash and the owner selection on every read.
const eligibleLead = `l.deleted_at IS NULL AND l.marketing_consent = 1 AND l.submissions_count = 1 AND ${usableTags}`;
const ownPlacement = `ww_placements a ON a.scope = 'own' AND a.archived = 0
  AND a.source = l.utm_source AND a.medium = l.utm_medium
  AND a.campaign = l.utm_campaign AND a.content = l.utm_content`;
const joins = `FROM invoice_payments p JOIN invoices i ON i.id = p.invoice_id
  LEFT JOIN clients c ON c.id = i.client_id
  LEFT JOIN leads l ON l.id = c.lead_id AND ${eligibleLead}
    AND date(COALESCE(l.last_submitted_at,l.created_at),?) <= p.paid_on
  LEFT JOIN ${ownPlacement}
  LEFT JOIN ww_receipt_links x ON x.payment_id = p.id`;
const confirmed = 'x.lead_id = l.id AND x.placement_id = a.id AND x.placement_revision = a.revision';
const validPeriod = 'p.voided_at IS NULL AND p.paid_on BETWEEN ? AND ?';
const sliceKey = (row: Slice) => JSON.stringify([row.source, row.medium, row.campaign, row.content]);

async function readPlacements(db: D1Database, period: Window, modifier: string, quality: boolean) {
  return (await db.prepare(`SELECT l.utm_source AS source, l.utm_medium AS medium, l.utm_campaign AS campaign,
    l.utm_content AS content, count(*) AS leads, ${quality ? "sum(CASE WHEN l.quality = 'target' THEN 1 ELSE 0 END)" : 'NULL'} AS qualified
    FROM leads l JOIN ${ownPlacement} WHERE ${eligibleLead} AND date(COALESCE(l.last_submitted_at,l.created_at),?) BETWEEN ? AND ?
    GROUP BY l.utm_source,l.utm_medium,l.utm_campaign,l.utm_content ORDER BY leads DESC`)
    .bind(modifier, period.from, period.to).all<Omit<PlacementStat, 'receipts'>>()).results;
}

async function receipts(db: D1Database, period: Window, modifier: string, tables: Set<string>, tags: boolean) {
  if (!tables.has('invoices')) return null;
  const ledger = tables.has('invoice_payments');
  const ready = tags && ledger && ['clients','ww_placements','ww_receipt_links'].every(name => tables.has(name));
  const rows = (await db.prepare(ledger
    ? `SELECT i.currency, sum(CASE WHEN p.paid_on BETWEEN ? AND ? THEN p.amount_cents ELSE 0 END) AS cents,
        sum(CASE WHEN p.paid_on IS NULL OR p.paid_on = '' THEN 1 ELSE 0 END) AS undated
       FROM invoice_payments p JOIN invoices i ON i.id = p.invoice_id
       WHERE p.voided_at IS NULL AND (p.paid_on BETWEEN ? AND ? OR p.paid_on IS NULL OR p.paid_on = '') GROUP BY i.currency`
    : `SELECT currency, sum(CASE WHEN paid_at BETWEEN ? AND ? THEN round(amount * 100) ELSE 0 END) AS cents,
        sum(CASE WHEN paid_at IS NULL OR paid_at = '' THEN 1 ELSE 0 END) AS undated
       FROM invoices WHERE status='paid' AND (paid_at BETWEEN ? AND ? OR paid_at IS NULL OR paid_at = '') GROUP BY currency`)
    .bind(period.from, period.to, period.from, period.to).all<{currency: string; cents: number; undated: number}>()).results;
  if (!rows) throw new Error('Нет итога поступлений');
  const report: ReceiptBreakdown = {
    ready, undated: rows.reduce((sum, row) => sum + row.undated, 0),
    totals: rows.filter(r => r.cents > 0).map(({currency,cents}) => ({currency,cents,matched:0})),
    sources: [], candidates: [],
  };
  const placed: Confirmed[] = [];
  if (!ready || !report.totals.length) return { report, placed };
  // Independent payment aggregates: many daily rows for an ad never multiply a payment.
  const [sources, review] = await Promise.all([
    db.prepare(`SELECT a.source,a.medium,a.campaign,a.content,i.currency,sum(p.amount_cents) AS cents
      ${joins} WHERE ${validPeriod} AND ${confirmed}
      GROUP BY a.source,a.medium,a.campaign,a.content,i.currency`)
      .bind(modifier, period.from, period.to).all<Confirmed>(),
    db.prepare(`SELECT p.id AS paymentId,i.id AS invoiceId,i.number AS invoice,p.paid_on AS paidOn,
        i.currency,p.amount_cents AS cents,l.id AS leadId,a.id AS placementId,
        a.revision AS placementRevision,coalesce(x.revision,0) AS revision,
        CASE WHEN ${confirmed} THEN 1 ELSE 0 END AS confirmed,
        a.source,a.title,a.content,a.campaign,a.medium
      ${joins} WHERE ${validPeriod} AND a.id IS NOT NULL
      ORDER BY confirmed ASC, p.paid_on DESC,p.id DESC`)
      .bind(modifier, period.from, period.to).all<ReceiptCandidate>(),
  ]);
  if (!sources.results || !review.results) throw new Error('Нет разбивки поступлений');
  const bySource = new Map<string, ReceiptBreakdown['sources'][number]>();
  for (const row of sources.results) {
    const total = report.totals.find(t => t.currency === row.currency);
    if (!total || (total.matched += row.cents) > total.cents) throw new Error('Несогласованный итог оплаты');
    const key = JSON.stringify([row.source,row.currency]);
    const source = bySource.get(key) ?? { source: row.source, currency: row.currency, cents: 0 };
    source.cents += row.cents;
    bySource.set(key,source);
    placed.push(row);
  }
  report.sources = [...bySource.values()];
  report.candidates = review.results.map(row => ({...row,confirmed:Boolean(row.confirmed)}));
  return { report, placed };
}

export async function attributionInsights(db: D1Database, period: Window, modifier: string, columns: Set<string>) {
  const tags = [...fields,'deleted_at','marketing_consent','submissions_count','last_submitted_at','created_at'].every(field => columns.has(field));
  const quality = columns.has('quality');
  const tables = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('invoices','invoice_payments','clients','ww_placements','ww_receipt_links')").all<{name:string}>();
  if (!tables.results) throw new Error('Не удалось определить схему');
  const available = new Set(tables.results.map(t => t.name));
  const [counts, money] = await Promise.all([
    tags && available.has('ww_placements') ? readPlacements(db,period,modifier,quality).catch(() => null) : null,
    receipts(db,period,modifier,available,tags).catch(() => null),
  ]);
  const placements = new Map<string,PlacementStat>();
  for (const row of counts ?? []) placements.set(sliceKey(row),{...row,receipts:null});
  for (const {currency,cents,...slice} of money?.placed ?? []) {
    const key = sliceKey(slice);
    const stat: PlacementStat = placements.get(key) ?? {...slice, leads:0, qualified:quality ? 0 : null,receipts:null};
    (stat.receipts ??= []).push({currency,cents});
    placements.set(key,stat);
  }
  return { placements: counts ? [...placements.values()] : null, receipts: money?.report ?? null };
}

/** A single conditional write. Only link metadata can change, never a financial row. */
export async function setReceiptSource(db: D1Database, command: 'link' | 'unlink', row: ReceiptCandidate, modifier: string) {
  const assign = command === 'link';
  const result = await db.prepare(`INSERT INTO ww_receipt_links(payment_id,lead_id,placement_id,placement_revision)
    SELECT p.id,${assign ? 'l.id,a.id,a.revision' : 'NULL,NULL,NULL'} ${joins}
    WHERE p.id = ? AND p.voided_at IS NULL AND p.paid_on = ? AND p.amount_cents = ?
      AND i.id = ? AND i.currency = ? AND l.id = ? AND a.id = ? AND a.revision = ?
      AND coalesce(x.revision,0) = ? AND (CASE WHEN ${confirmed} THEN 1 ELSE 0 END) = ?
    ON CONFLICT(payment_id) DO UPDATE SET lead_id=excluded.lead_id,placement_id=excluded.placement_id,
      placement_revision=excluded.placement_revision,revision=ww_receipt_links.revision+1,updated_at=datetime('now')`)
    .bind(modifier,row.paymentId,row.paidOn,row.cents,row.invoiceId,row.currency,row.leadId,row.placementId,row.placementRevision,row.revision,assign ? 0 : 1).run();
  return result.meta?.changes === 1;
}
