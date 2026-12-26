import { hasWorkspace } from '../../_lib/admin-workspace';
import { readClientWorkSummary, type WorkSummaryRow } from '../../_lib/client-work-summary';
import { moneyGroups } from '../../../shared/admin-workspace';
import { json, readRequestText } from '../../_lib/http';
import { CACHE_CONTROL } from '../../_lib/cache';
import { verifyAdminPassword } from '../../_lib/auth';
import { enforceRateLimit } from '../../_lib/rate-limit';
import { ACCOUNTING_CURRENCY, parseMoney, parseMoneyOrZero } from '../../_lib/money';
import { localTodayIso } from '../../_lib/local-day';
import { hasLeadSoftDelete } from '../../_lib/leads';
import type { Env } from '../../_lib/types';

/**
 * Клиенты — то, что начинается после выигранной сделки.
 *
 * Здесь нет ни одного «примерного» числа: регулярный доход считается только
 * по активным клиентам с заполненным чеком, а разные валюты не складываются —
 * курсов в системе нет, как и в «Воронке».
 */

const noStore = { 'Cache-Control': CACHE_CONTROL.noStore };
const MIGRATION = '0032_clients.sql';
const MAX_BODY_BYTES = 128 * 1024;

const LIMITS = {
  name: 160,
  company: 200,
  contact: 200,
  text: 2000,
  note: 4000,
  url: 600,
  number: 80,
  services: 12,
} as const;

const CONTROL_CHARS = new RegExp('[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F]', 'g');

type ClientStatus = 'active' | 'paused' | 'finished';
type AccessStatus = 'waiting' | 'granted' | 'revoked';
type Health = 'ok' | 'attention' | 'critical';

interface ClientRow {
  id: number;
  lead_id: number | null;
  name: string;
  company: string;
  status: ClientStatus;
  started_at: string;
  paused_until: string | null;
  finished_at: string | null;
  finish_reason: string;
  contact_method: string;
  contact_value: string;
  timezone_offset: number | null;
  services: string;
  retainer_amount: number;
  retainer_currency: string;
  billing_day: number | null;
  contract_number: string;
  contract_signed_at: string | null;
  contract_ends_at: string | null;
  contract_auto_renew: number;
  contract_file_url: string;
  scope_included: string;
  scope_excluded: string;
  next_touch_at: string | null;
  next_touch_text: string;
  media_folder: string;
  created_at: string;
  updated_at: string;
  relationship_type?: string;
}

function isMissingTableError(error: unknown): boolean {
  return /no such table/i.test(error instanceof Error ? error.message : String(error));
}

function migrationResponse() {
  return json(
    {
      success: false,
      migrationRequired: true,
      migration: MIGRATION,
      error: `Примените миграцию ${MIGRATION} — до неё раздел «Клиенты» негде хранить.`,
    },
    { status: 503, headers: noStore },
  );
}

function getPassword(request: Request, body?: { password?: string }): string {
  return request.headers.get('X-Admin-Password') || body?.password || '';
}

function cleanText(value: unknown, maxLength: number): string {
  return String(value ?? '').replace(CONTROL_CHARS, '').slice(0, maxLength).trim();
}

function cleanLine(value: unknown, maxLength: number): string {
  return cleanText(value, maxLength).replace(/\s+/g, ' ');
}

function cleanSafeUrl(value: unknown, maxLength: number): string {
  const line = cleanLine(value, maxLength);
  if (!line) return '';
  if (/^(?:javascript|data|vbscript):/i.test(line)) return '';
  if (/^https?:\/\//i.test(line) || /^\/[A-Za-z0-9]/.test(line)) {
    return line;
  }
  return '';
}

/** Пустая строка вместо даты — это «не задано», а не «1970 год». */
function cleanDate(value: unknown): string | null {
  const text = String(value ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const parsed = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === text ? text : null;
}

function cleanMonth(value: unknown): string | null {
  const text = String(value ?? '').trim();
  return /^\d{4}-\d{2}$/.test(text) ? text : null;
}

const cleanAmount = parseMoneyOrZero;
const cleanOptionalNumber = parseMoney;

function cleanStatus(value: unknown): ClientStatus {
  const text = String(value ?? '');
  return text === 'paused' || text === 'finished' ? text : 'active';
}

function cleanServices(value: unknown): string {
  if (!Array.isArray(value)) return '[]';
  const list = value.slice(0, LIMITS.services).map((item) => {
    const service = (item || {}) as { name?: unknown; status?: unknown; since?: unknown };
    const status = String(service.status || '') === 'paused' ? 'paused' : 'active';
    return { name: cleanLine(service.name, 120), status, since: cleanMonth(service.since) || '' };
  }).filter((item) => item.name);
  return JSON.stringify(list);
}

/**
 * Календарь светофора идёт от местной даты владельца (`YYYY-MM-DD` из
 * `localTodayIso`), а не от `new Date()` по Гринвичу: до пяти утра по местному
 * времени «после десятого числа» и «дней до конца договора» иначе считались
 * от вчерашнего дня.
 */
function previousMonthOf(todayIso: string): string {
  const [year, month] = todayIso.split('-').map(Number);
  const previous = new Date(Date.UTC(year, month - 2, 1));
  return `${previous.getUTCFullYear()}-${String(previous.getUTCMonth() + 1).padStart(2, '0')}`;
}

function dayOfMonthOf(todayIso: string): number {
  return Number(todayIso.slice(8, 10)) || 0;
}

function daysUntil(iso: string | null, todayIso: string): number | null {
  if (!iso) return null;
  const target = new Date(`${iso}T00:00:00Z`).getTime();
  const today = new Date(`${todayIso}T00:00:00Z`).getTime();
  if (Number.isNaN(target) || Number.isNaN(today)) return null;
  return Math.round((target - today) / 86_400_000);
}

/**
 * Светофор риска: клиенты уходят не внезапно — просто некому заметить
 * накопившиеся мелочи. Каждый повод объясняется словами, чтобы было понятно,
 * что именно чинить.
 */
function computeHealth(
  client: ClientRow,
  previousMonthReported: boolean,
  trend: { current: number | null; previous: number | null },
  todayIso: string,
): { health: Health; reasons: string[] } {
  if (client.status === 'finished') return { health: 'ok', reasons: [] };

  const reasons: string[] = [];
  let health: Health = 'ok';
  const raise = (level: Health) => {
    if (level === 'critical' || (level === 'attention' && health === 'ok')) health = level;
  };

  const previousMonth = previousMonthOf(todayIso);
  // До десятого числа отчёт за прошлый месяц ещё не просрочен — это нормальный
  // срок на сбор цифр, а не повод краснеть.
  //
  // Спрашиваем именно про прошлый месяц, а не «совпадает ли он с самым свежим
  // отправленным». Отчёт за текущий месяц, отправленный вперёд, делал самый
  // свежий месяц текущим — и раздел требовал отчёт, который давно отправлен.
  //
  // Отчёт требуется только у того, кто в прошлом месяце уже работал: клиент,
  // заведённый 15-го числа, иначе сразу «требовал действий» за месяц, за
  // который отчитываться не за что. Некорректная дата начала оставляет
  // старое поведение, чтобы не потерять тревогу у старых карточек.
  const startedMonth = String(client.started_at || '').slice(0, 7);
  const workedPreviousMonth = !/^\d{4}-\d{2}$/.test(startedMonth) || startedMonth <= previousMonth;
  if (client.status === 'active' && client.relationship_type !== 'one_off' && dayOfMonthOf(todayIso) > 10 && !previousMonthReported && workedPreviousMonth) {
    reasons.push(`Отчёт за ${previousMonth} не отправлен`);
    raise('critical');
  }

  const untilEnd = daysUntil(client.contract_ends_at, todayIso);
  if (untilEnd !== null && untilEnd >= 0 && !client.contract_auto_renew) {
    if (untilEnd <= 14) {
      reasons.push(`Договор кончается через ${untilEnd} дн.`);
      raise('critical');
    } else if (untilEnd <= 30) {
      reasons.push(`Договор кончается через ${untilEnd} дн.`);
      raise('attention');
    }
  }
  if (untilEnd !== null && untilEnd < 0 && !client.contract_auto_renew) {
    reasons.push('Договор уже закончился');
    raise('critical');
  }

  const untilTouch = daysUntil(client.next_touch_at, todayIso);
  if (untilTouch !== null && untilTouch < 0) {
    reasons.push(`Следующее касание просрочено на ${Math.abs(untilTouch)} дн.`);
    raise('critical');
  }

  // Цена лида выросла больше чем на треть — повод поговорить раньше,
  // чем клиент сам придёт с вопросом «почему так дорого».
  if (trend.current !== null && trend.previous !== null && trend.previous > 0) {
    const growth = (trend.current - trend.previous) / trend.previous;
    if (growth > 0.3) {
      reasons.push(`Цена лида выросла на ${Math.round(growth * 100)}%`);
      raise('attention');
    }
  }

  if (client.status === 'paused') {
    const back = daysUntil(client.paused_until, todayIso);
    if (back !== null && back < 0) {
      reasons.push('Пауза кончилась, а клиент всё ещё на паузе');
      raise('attention');
    }
  }

  return { health, reasons };
}

/** Месяц в том виде, в каком его читает светофор: отчёт, цена лида, валюта. */
type HealthMonth = { month: string; reported: boolean; cpl: number | null; currency: string };

function toHealthMonth(row: {
  month: string; report_sent_at: string | null; spend: number | null; leads: number | null; spend_currency: string | null;
}): HealthMonth {
  return {
    month: row.month,
    reported: Boolean(row.report_sent_at),
    cpl: row.spend !== null && row.leads ? row.spend / row.leads : null,
    currency: String(row.spend_currency || ''),
  };
}

type ProjectHealthRow = { month: string; report_sent_at: string | null; spend: number | null; leads: number | null; currency: string | null };

function effectiveHealthMonths(legacy: HealthMonth[], projects: ProjectHealthRow[]): HealthMonth[] {
  const groups = new Map<string, ProjectHealthRow[]>();
  for (const row of projects) {
    const group = groups.get(row.month);
    if (group) group.push(row); else groups.set(row.month, [row]);
  }
  const merged = new Map(legacy.map(month => [month.month, month]));
  for (const [month, group] of groups) {
    const currencies = new Set(group.map(row => String(row.currency || '').trim().toUpperCase()));
    const currency = currencies.size === 1 ? [...currencies][0] : '';
    const paired = Boolean(currency) && group.every(row => row.spend !== null && row.leads !== null);
    const spend = group.reduce((sum, row) => sum + (row.spend ?? 0), 0);
    const leads = group.reduce((sum, row) => sum + (row.leads ?? 0), 0);
    merged.set(month, { month, reported: group.some(row => Boolean(row.report_sent_at)),
      currency, cpl: paired && leads > 0 ? spend / leads : null });
  }
  return [...merged.values()].sort((a,b) => b.month.localeCompare(a.month));
}

/**
 * Светофор по одному клиенту. Ожидает месяцы новыми вперёд.
 *
 * Вынесено из `listClients`, потому что карточка одного клиента считала его
 * не так — точнее, не считала вовсе: `getClient` возвращал строку из таблицы
 * без `health` и `healthReasons`, и блок с причинами в карточке не появлялся
 * никогда. Владелец видел светофор только точкой в списке, а зачем она горит,
 * узнать было негде.
 */
function healthOf(client: ClientRow, months: HealthMonth[], todayIso: string, work: WorkSummaryRow[] = []): { health: Health; reasons: string[]; lastReportMonth: string | null } {
  const previousMonthKey = previousMonthOf(todayIso);
  const withCpl = months.filter((item) => item.cpl !== null);
  // Два месяца сравниваются только внутри одной валюты. Иначе смена валюты
  // в таблице месяцев рисовала бы «цена лида выросла на 12 000%» — число,
  // за которым нет ничего, кроме разных единиц измерения.
  const comparable = withCpl[1] && withCpl[0] && withCpl[1].currency === withCpl[0].currency;
  let { health, reasons } = computeHealth(
    work.length ? { ...client, relationship_type: 'one_off' } : client,
    months.some((item) => item.month === previousMonthKey && item.reported),
    { current: withCpl[0]?.cpl ?? null, previous: comparable ? withCpl[1].cpl : null },
    todayIso,
  );
  if (client.status === 'active' && dayOfMonthOf(todayIso) > 10) {
    const missing = work.filter(w => w.status==='active' && w.created_at.slice(0,7)<=previousMonthKey && !w.reported);
    if(missing.length){health='critical';reasons.push(...missing.map(w=>`Отчёт за ${previousMonthKey} не отправлен: ${w.title}`));}
  }
  return { health, reasons, lastReportMonth: months.find((item) => item.reported)?.month || null };
}

async function listClients(env: Env, todayIso: string, params?: URLSearchParams): Promise<Response> {
  const db = env.DB as D1Database;
  const [clientRows, monthRows, work] = await Promise.all([
    db.prepare('SELECT * FROM clients ORDER BY (status = \'finished\'), name COLLATE NOCASE').all<ClientRow>(),
    db.prepare(
      `SELECT client_id, month, report_sent_at, spend, spend_currency, leads
       FROM client_months ORDER BY month DESC`,
    ).all<{ client_id: number; month: string; report_sent_at: string | null; spend: number | null; spend_currency: string | null; leads: number | null }>(),
    readClientWorkSummary(db,todayIso),
  ]);

  const monthsByClient = new Map<number, HealthMonth[]>();
  for (const row of monthRows.results || []) {
    const list = monthsByClient.get(row.client_id) || [];
    list.push(toHealthMonth(row));
    monthsByClient.set(row.client_id, list);
  }

  const projectsByClient = new Map<number, ProjectHealthRow[]>();
  const workByClient = new Map<number, WorkSummaryRow[]>();
  if (work !== null) {
    for (const item of work) {
      const group = workByClient.get(item.client_id);
      if (group) group.push(item); else workByClient.set(item.client_id, [item]);
    }
    const projectMonths = await db.prepare(
      `SELECT w.client_id, m.month, m.report_sent_at, m.spend, m.leads, m.currency
       FROM client_work_months m JOIN client_work w ON w.id=m.work_id WHERE w.status != 'cancelled'`
    ).all<ProjectHealthRow & { client_id: number }>();
    for (const item of projectMonths.results || []) {
      const group = projectsByClient.get(item.client_id);
      if (group) group.push(item); else projectsByClient.set(item.client_id, [item]);
    }
  }
  const clients = (clientRows.results || []).map((client) => {
    const months = effectiveHealthMonths(monthsByClient.get(client.id) || [], projectsByClient.get(client.id) || []);
    const clientWork = workByClient.get(client.id);
    const { health, reasons, lastReportMonth } = healthOf(client, months, todayIso,clientWork);
    return {
      ...client,
      services: (() => { try { return JSON.parse(client.services); } catch { return []; } })(),
      lastReportMonth,
      monthsTracked: months.length,
      health,
      healthReasons: reasons,
      workspaceSummary: clientWork?.length ? {
        titles: clientWork.map(w=>w.title),
        recurring: moneyGroups(clientWork.filter(w=>w.status==='active')),
      } : null,
    };
  });

  // Регулярный доход считается по валютам раздельно: складывать доллары с
  // рублями без курса — это выдуманное число.
  const recurring = new Map<string, number>();
  let activeCount = 0;
  let withoutRetainer = 0;
  for (const client of clients) {
    if (client.status !== 'active') continue;
    // «Активных» — это про статус. Клиент без заполненного чека всё равно
    // активный: он просто не попадает в сумму регулярного дохода.
    activeCount += 1;
    const monthly = work?.filter(w=>w.client_id===client.id) || [];
    if(monthly.length){for(const w of monthly.filter(w=>w.status==='active')){if(w.amount>0)recurring.set(w.currency,(recurring.get(w.currency)||0)+w.amount);else withoutRetainer+=1;}continue;}
    if(client.relationship_type==='one_off')continue;
    if (client.retainer_amount <= 0) {
      withoutRetainer += 1;
      continue;
    }
    recurring.set(client.retainer_currency, (recurring.get(client.retainer_currency) || 0) + client.retainer_amount);
  }

  // Завершённый клиент без даты конца (карточки, закрытые до того, как
  // дата стала ставиться сама) в срок жизни не попадает: считать его до
  // сегодня — значит растить «Средний срок жизни» каждый день, а подставлять
  // день правки — выдумывать число.
  const lifetimes = clients
    .filter((client) => client.started_at && (client.status !== 'finished' || client.finished_at))
    .map((client) => {
      const start = new Date(`${client.started_at}T00:00:00Z`).getTime();
      const end = client.finished_at ? new Date(`${client.finished_at}T00:00:00Z`).getTime() : Date.now();
      return Number.isNaN(start) || Number.isNaN(end) ? 0 : Math.max(0, (end - start) / 86_400_000);
    })
    .filter((days) => days > 0);

  const statusFilter = params?.get('status') || '';
  const filteredClients = statusFilter
    ? clients.filter((client) => (statusFilter === 'attention' ? client.health !== 'ok' : client.status === statusFilter))
    : clients;
  const rawLimit = Number(params?.get('limit') || 0);
  const rawOffset = Number(params?.get('offset') || 0);
  const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 500) : 0;
  const offset = Number.isInteger(rawOffset) && rawOffset >= 0 ? rawOffset : 0;
  const pagedClients = limit > 0 ? filteredClients.slice(offset, offset + limit) : filteredClients;

  return json({
    success: true,
    clients: pagedClients,
    ...(limit > 0 ? { pagination: { total: filteredClients.length, limit, offset, hasMore: offset + pagedClients.length < filteredClients.length } } : {}),
    connectedWorkspace: work !== null,
    summary: {
      recurring: [...recurring.entries()].map(([currency, amount]) => ({ currency, amount })),
      activeCount,
      withoutRetainer,
      totalCount: clients.length,
      needAttention: clients.filter((client) => client.health !== 'ok').length,
      averageLifetimeDays: lifetimes.length
        ? Math.round(lifetimes.reduce((sum, days) => sum + days, 0) / lifetimes.length)
        : 0,
    },
  }, { headers: noStore });
}

interface WorkspaceMonthRow {
  month: string;
  spend: number | null;
  currency: string | null;
  leads: number | null;
  sales: number | null;
  revenue: number | null;
  report_url: string;
  report_sent_at: string | null;
  note: string;
}

function sumNullable(current: number | null, next: number | null): number | null {
  if (typeof next !== 'number' || !Number.isFinite(next)) return current;
  return (current ?? 0) + next;
}

function mergeWorkspaceCaseMonths(
  workRows: WorkspaceMonthRow[],
  legacyRows: Array<{
    id?: number; client_id?: number; month: string; spend: number | null; spend_currency: string | null;
    leads: number | null; sales?: number | null; revenue?: number | null;
    report_url?: string; report_sent_at: string | null; note?: string;
  }>,
  clientId: number,
) {
  const byMonth = new Map<string, {
    month: string; spend: number | null; spend_currency: string | null;
    leads: number | null; sales: number | null; revenue: number | null;
    report_sent_at: string | null; report_url: string; note: string;
    currencies: Set<string>;
  }>();

  for (const row of workRows) {
    const existing = byMonth.get(row.month) || {
      month: row.month,
      spend: null,
      spend_currency: null,
      leads: null,
      sales: null,
      revenue: null,
      report_sent_at: null,
      report_url: '',
      note: '',
      currencies: new Set<string>(),
    };
    const curr = String(row.currency || '').trim().toUpperCase();
    if (curr) existing.currencies.add(curr);
    existing.spend = sumNullable(existing.spend, row.spend);
    existing.leads = sumNullable(existing.leads, row.leads);
    existing.sales = sumNullable(existing.sales, row.sales);
    existing.revenue = sumNullable(existing.revenue, row.revenue);
    existing.report_sent_at = existing.report_sent_at || row.report_sent_at || null;
    existing.report_url = existing.report_url || row.report_url || '';
    existing.note = existing.note || row.note || '';
    byMonth.set(row.month, existing);
  }

  const resolvedWorkMonths = [...byMonth.values()].map((item) => ({
    id: 0,
    client_id: clientId,
    month: item.month,
    spend: item.currencies.size <= 1 ? item.spend : null,
    spend_currency: item.currencies.size === 1 ? [...item.currencies][0] : (item.currencies.size > 1 ? '__MIXED__' : null),
    leads: item.leads,
    sales: item.sales,
    revenue: item.currencies.size <= 1 ? item.revenue : null,
    report_url: item.report_url,
    report_sent_at: item.report_sent_at,
    note: item.note,
  }));

  if (resolvedWorkMonths.some((m) => m.spend_currency === '__MIXED__')) {
    return workRows.map((row) => ({
      id: 0,
      client_id: clientId,
      month: row.month,
      spend: row.spend,
      spend_currency: String(row.currency || '').trim().toUpperCase() || null,
      leads: row.leads,
      sales: row.sales,
      revenue: row.revenue,
      report_url: row.report_url || '',
      report_sent_at: row.report_sent_at || null,
      note: row.note || '',
    }));
  }

  const seenMonths = new Set(resolvedWorkMonths.map((item) => item.month));
  const merged = [...resolvedWorkMonths];
  for (const row of legacyRows) {
    if (!seenMonths.has(row.month)) merged.push({
      id: Number(row.id || 0),
      client_id: clientId,
      month: row.month,
      spend: row.spend ?? null,
      spend_currency: row.spend_currency ?? null,
      leads: row.leads ?? null,
      sales: row.sales ?? null,
      revenue: row.revenue ?? null,
      report_url: row.report_url || '',
      report_sent_at: row.report_sent_at ?? null,
      note: row.note || '',
    });
  }
  return merged.sort((a, b) => b.month.localeCompare(a.month));
}

async function getClient(env: Env, id: number, todayIso: string): Promise<Response> {
  const db = env.DB as D1Database;
  const client = await db.prepare('SELECT * FROM clients WHERE id = ?').bind(id).first<ClientRow>();
  if (!client) return json({ success: false, error: 'Клиент не найден' }, { status: 404, headers: noStore });

  const [months, access, notes] = await Promise.all([
    db.prepare('SELECT * FROM client_months WHERE client_id = ? ORDER BY month DESC').bind(id).all(),
    db.prepare('SELECT * FROM client_access WHERE client_id = ? ORDER BY id').bind(id).all(),
    db.prepare('SELECT * FROM client_notes WHERE client_id = ? ORDER BY pinned DESC, created_at DESC').bind(id).all(),
  ]);

  // Светофор считается тем же кодом, что и в списке: карточка обязана
  // объяснять причину, а не просто повторять цвет точки из списка.
  const monthRows = (months.results || []) as Array<{
    id?: number; client_id?: number; month: string; report_sent_at: string | null;
    spend: number | null; leads: number | null; sales?: number | null; revenue?: number | null;
    spend_currency: string | null; report_url?: string; note?: string;
  }>;
  const work = await readClientWorkSummary(db, todayIso);
  let workspaceMonths = monthRows;
  let projectHealth: ProjectHealthRow[] = [];
  if (work !== null) {
    const workMonthRows = await db.prepare(
      `SELECT m.month, m.spend, m.currency, m.leads, m.sales, m.revenue, m.report_url, m.report_sent_at, m.note
       FROM client_work_months m
       JOIN client_work w ON w.id = m.work_id
       WHERE w.client_id = ? AND w.status != 'cancelled'
       ORDER BY m.month DESC, m.work_id ASC`,
    ).bind(id).all<WorkspaceMonthRow>();
    projectHealth = workMonthRows.results || [];
    workspaceMonths = mergeWorkspaceCaseMonths(workMonthRows.results || [], monthRows, id);
  }
  const { health, reasons, lastReportMonth } = healthOf(client, effectiveHealthMonths(monthRows.map(toHealthMonth), projectHealth), todayIso,work?.filter(w=>w.client_id===client.id));

  return json({
    success: true,
    client: {
      ...client,
      services: (() => { try { return JSON.parse(client.services); } catch { return []; } })(),
      health,
      healthReasons: reasons,
      lastReportMonth,
    },
    months: months.results || [],
    workspaceMonths,
    hasProjectResults: projectHealth.length > 0,
    access: access.results || [],
    notes: notes.results || [],
  }, { headers: noStore });
}

/**
 * Поля карточки, которые приходят одним объектом при сохранении.
 *
 * `finished_at` здесь нет: дата завершения ставится один раз — в день
 * перевода в «Завершён» — и не сдвигается при каждом сохранении карточки,
 * поэтому обработчики пишут её сами (см. `finishedAtValue`).
 */
function clientFields(body: Record<string, unknown>, todayIso: string): { columns: string[]; values: unknown[]; status: ClientStatus; finishedAt: string | null } {
  const status = cleanStatus(body.status);
  const map: Array<[string, unknown]> = [
    ['name', cleanLine(body.name, LIMITS.name)],
    ['company', cleanLine(body.company, LIMITS.company)],
    ['status', status],
    // Запасная дата начала — местный день владельца, а не Гринвич: до пяти
    // утра клиент заводился вчерашним числом.
    ['started_at', cleanDate(body.started_at) || todayIso],
    ['paused_until', cleanDate(body.paused_until)],
    ['finish_reason', cleanText(body.finish_reason, LIMITS.text)],
    ['contact_method', cleanLine(body.contact_method, 40)],
    ['contact_value', cleanLine(body.contact_value, LIMITS.contact)],
    ['timezone_offset', (() => {
      // Number(null) === 0: без этой проверки «не указан» сохранялся как UTC+0 (FX-07).
      if (body.timezone_offset === null || body.timezone_offset === '') return null;
      const parsed = Number(body.timezone_offset);
      return Number.isFinite(parsed) && Math.abs(parsed) <= 840 ? Math.round(parsed) : null;
    })()],
    ['services', cleanServices(body.services)],
    ['retainer_amount', cleanAmount(body.retainer_amount)],
    ['retainer_currency', ACCOUNTING_CURRENCY],
    ['billing_day', (() => {
      const parsed = Number(body.billing_day);
      return Number.isInteger(parsed) && parsed >= 1 && parsed <= 28 ? parsed : null;
    })()],
    ['contract_number', cleanLine(body.contract_number, LIMITS.number)],
    ['contract_signed_at', cleanDate(body.contract_signed_at)],
    ['contract_ends_at', cleanDate(body.contract_ends_at)],
    ['contract_auto_renew', body.contract_auto_renew ? 1 : 0],
    ['contract_file_url', cleanSafeUrl(body.contract_file_url, LIMITS.url)],
    ['scope_included', cleanText(body.scope_included, LIMITS.text)],
    ['scope_excluded', cleanText(body.scope_excluded, LIMITS.text)],
    ['next_touch_at', cleanDate(body.next_touch_at)],
    ['next_touch_text', cleanLine(body.next_touch_text, 240)],
    ['media_folder', cleanLine(body.media_folder, 120)],
  ];
  return {
    columns: map.map(([column]) => column),
    values: map.map(([, value]) => value),
    status,
    finishedAt: cleanDate(body.finished_at),
  };
}

/**
 * Дата завершения при создании: «Завершён» без даты — сегодня по времени
 * владельца; любой другой статус — пусто. Раньше её не ставил никто, и
 * ушедший клиент считался в «Среднем сроке жизни» до сегодняшнего дня.
 */
function finishedAtValue(status: ClientStatus, finishedAt: string | null, todayIso: string): string | null {
  return status === 'finished' ? finishedAt || todayIso : null;
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const rateLimited = await enforceRateLimit(request, 'admin');
  if (rateLimited) return rateLimited;
  if (!verifyAdminPassword(getPassword(request), env)) {
    return json({ success: false, error: 'Unauthorized' }, { status: 401, headers: noStore });
  }
  if (!env.DB) {
    return json(
      { success: false, localOnly: true, error: 'База D1 не подключена (доступно только на продакшене)' },
      { status: 503, headers: noStore },
    );
  }

  try {
    const params = new URL(request.url).searchParams;
    // Быстрая проверка «а этот лид уже стал клиентом?» — чтобы карточка сделки
    // в CRM не тянула ради этого весь список.
    const leadId = Number(params.get('lead_id') || 0);
    if (leadId > 0) {
      const found = await (env.DB as D1Database)
        .prepare('SELECT id, name FROM clients WHERE lead_id = ?')
        .bind(leadId)
        .first<{ id: number; name: string }>();
      return json({ success: true, client: found || null }, { headers: noStore });
    }
    const id = Number(params.get('id') || 0);
    const todayIso = localTodayIso(request);
    return id > 0 ? await getClient(env, id, todayIso) : await listClients(env, todayIso, params);
  } catch (error) {
    if (isMissingTableError(error)) return migrationResponse();
    return json(
      { success: false, error: 'Не удалось загрузить клиентов' },
      { status: 500, headers: noStore },
    );
  }
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const rateLimited = await enforceRateLimit(request, 'admin');
  if (rateLimited) return rateLimited;

  const raw = await readRequestText(request, MAX_BODY_BYTES);
  if (!raw.ok) return json({ success: false, error: 'Слишком большой объём данных' }, { status: 413, headers: noStore });

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = raw.text ? JSON.parse(raw.text) : {};
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return json({ success: false, error: 'Некорректный JSON' }, { status: 400, headers: noStore });
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return json({ success: false, error: 'Некорректный JSON' }, { status: 400, headers: noStore });
  }

  if (!verifyAdminPassword(getPassword(request, body as { password?: string }), env)) {
    return json({ success: false, error: 'Unauthorized' }, { status: 401, headers: noStore });
  }
  if (!env.DB) return json({ success: false, error: 'База D1 не подключена' }, { status: 503, headers: noStore });

  const db = env.DB;
  const action = String(body.action || '');
  const id = Number(body.id || 0);
  const todayIso = localTodayIso(request);

  try {
    if (action === 'create') {
      const { columns, values, status, finishedAt } = clientFields(body, localTodayIso(request));
      const leadId = body.lead_id == null || body.lead_id === '' ? null : Number(body.lead_id);
      if (leadId !== null && (!Number.isSafeInteger(leadId) || leadId <= 0)) {
        return json({ success: false, error: 'Некорректный номер заявки' }, { status: 400, headers: noStore });
      }
      if (!String(values[0] || '').trim()) {
        return json({ success: false, error: 'Без имени клиента карточка бессмысленна' }, { status: 400, headers: noStore });
      }
      const allColumns = ['lead_id', ...columns, 'finished_at'];
      const active = leadId !== null && await hasLeadSoftDelete(db) ? ' AND deleted_at IS NULL' : '';
      const source = leadId === null ? '' : ` WHERE EXISTS (SELECT 1 FROM leads WHERE id = ?${active})`;
      const result = await db.prepare(
        `INSERT INTO clients (${allColumns.join(', ')}) SELECT ${allColumns.map(() => '?').join(', ')}${source || ' WHERE 1'}
         ON CONFLICT(lead_id) WHERE lead_id IS NOT NULL DO NOTHING`,
      ).bind(leadId, ...values, finishedAtValue(status, finishedAt, todayIso), ...(leadId === null ? [] : [leadId])).run();
      if (leadId && result.meta?.changes === 0) {
        const existing = await db.prepare('SELECT id FROM clients WHERE lead_id = ?').bind(leadId).first<{ id: number }>();
        if (existing) return json({ success: false, error: 'Из этой сделки клиент уже заведён', clientId: existing.id }, { status: 409, headers: noStore });
        return json({ success: false, error: 'Заявка отсутствует или уже в корзине. Обновите список.' }, { status: 409, headers: noStore });
      }
      return json({ success: true, id: result.meta?.last_row_id || 0 }, { headers: noStore });
    }

    if (!Number.isSafeInteger(id) || id <= 0) {
      return json({ success: false, error: 'Нужен id клиента' }, { status: 400, headers: noStore });
    }

    if (action === 'update') {
      const fields = clientFields(body, localTodayIso(request));
      // Валюта абонентки — свойство уже записанной суммы: правка описания или
      // компании не превращает 800 EUR в 800 USD (DA-49). Новые карточки
      // заводятся в валюте учёта, существующие свою валюту сохраняют.
      const keep = fields.columns.map((column) => column !== 'retainer_currency');
      const columns = fields.columns.filter((_, index) => keep[index]);
      const values = fields.values.filter((_, index) => keep[index]);
      const { status, finishedAt } = fields;
      // Карточка пишется только поверх той версии, что открыта в форме
      // (DA-50): старая вкладка иначе возвращала прежние значения полей,
      // которых её владелец даже не трогал.
      const expected = typeof body.updated_at === 'string' && body.updated_at ? body.updated_at : null;
      // Дата завершения ставится один раз: уже сохранённая не теряется из-за
      // пустого поля в теле запроса, первая отметка «Завершён» без даты
      // получает сегодняшний день, а возврат в работу или на паузу её очищает.
      const result = await db.prepare(
        `UPDATE clients SET ${columns.map((column) => `${column} = ?`).join(', ')},
           finished_at = CASE WHEN ? = 'finished' THEN COALESCE(?, finished_at, ?) ELSE NULL END,
           updated_at = datetime('now')
         WHERE id = ? AND (? IS NULL OR updated_at = ?)`,
      ).bind(...values, status, finishedAt, todayIso, id, expected, expected).run();
      if (result.meta?.changes === 0) {
        const current = await db.prepare('SELECT id FROM clients WHERE id = ?').bind(id).first<{ id: number }>();
        if (current) return json({ success: false, code: 'CLIENT_CONFLICT', error: 'Карточку уже изменили в другой вкладке. Ваши правки остались в форме: обновите карточку и внесите их заново.' }, { status: 409, headers: noStore });
        return json({ success: false, error: 'Клиент не найден' }, { status: 404, headers: noStore });
      }
      const saved = await db.prepare('SELECT updated_at FROM clients WHERE id = ?').bind(id).first<{ updated_at: string }>();
      return json({ success: true, updated_at: saved?.updated_at }, { headers: noStore });
    }

    if (action === 'set_month') {
      const month = cleanMonth(body.month);
      if (!month) return json({ success: false, error: 'Нужен месяц в виде 2026-08' }, { status: 400, headers: noStore });
      // create — новый месяц, update — правка открытой строки той же версии,
      // replace — осознанная замена после вопроса «Заменить?» (DA-59). Без
      // режима — прежний upsert для старых вкладок.
      const mode = ['create', 'update', 'replace'].includes(String(body.mode)) ? String(body.mode) : 'replace';
      const expected = typeof body.updated_at === 'string' && body.updated_at ? body.updated_at : null;
      // Заявки и продажи — целые числа, а отчёт, отмеченный отправленным,
      // не может быть отправлен в будущем (DA-60): раньше записывались
      // 2,5 заявки, 1,5 продажи и дата отправки через неделю.
      const countOf = (value: unknown): number | null | false => {
        if (value === null || value === undefined || String(value).trim() === '') return null;
        const parsed = cleanOptionalNumber(value);
        return parsed !== null && Number.isSafeInteger(parsed) ? parsed : false;
      };
      const leadsCount = countOf(body.leads), salesCount = countOf(body.sales);
      if (leadsCount === false || salesCount === false) {
        return json({ success: false, error: 'Заявки и продажи — целые числа без дробной части' }, { status: 400, headers: noStore });
      }
      const sentAt = cleanDate(body.report_sent_at);
      if (sentAt && sentAt > todayIso) {
        return json({ success: false, error: 'Отправленный отчёт не может быть датирован будущим' }, { status: 400, headers: noStore });
      }
      const fields = [
        sentAt,
        cleanSafeUrl(body.report_url, LIMITS.url),
        cleanOptionalNumber(body.spend),
        leadsCount,
        salesCount,
        cleanOptionalNumber(body.revenue),
        cleanText(body.note, LIMITS.text),
      ];
      let changes = 0;
      if (mode === 'update') {
        // Валюта строки не меняется при правке заметки или цифр (DA-49).
        const result = await db.prepare(
          `UPDATE client_months SET report_sent_at = ?, report_url = ?, spend = ?, leads = ?, sales = ?, revenue = ?, note = ?, updated_at = datetime('now')
           WHERE client_id = ? AND month = ? AND (? IS NULL OR updated_at = ?)`,
        ).bind(...fields, id, month, expected, expected).run();
        changes = Number(result.meta?.changes || 0);
        if (!changes) {
          const exists = await db.prepare('SELECT 1 AS ok FROM client_months WHERE client_id = ? AND month = ?').bind(id, month).first();
          return json(
            exists
              ? { success: false, code: 'MONTH_CONFLICT', error: 'Этот месяц уже изменили в другой вкладке. Обновите карточку и повторите правку.' }
              : { success: false, code: 'MONTH_DELETED', error: 'Этот месяц уже удалён. Чтобы сохранить его снова, добавьте месяц заново.' },
            { status: 409, headers: noStore },
          );
        }
      } else {
        // Месяц пишется только к существующей карточке (DA-61): старая
        // вкладка после удаления клиента иначе создавала строку-сироту.
        const onConflict = mode === 'create'
          ? 'DO NOTHING'
          : `DO UPDATE SET
           report_sent_at = excluded.report_sent_at,
           report_url = excluded.report_url,
           spend = excluded.spend,
           leads = excluded.leads,
           sales = excluded.sales,
           revenue = excluded.revenue,
           note = excluded.note,
           updated_at = datetime('now')`;
        const result = await db.prepare(
          `INSERT INTO client_months (client_id, month, report_sent_at, report_url, spend, spend_currency, leads, sales, revenue, note, updated_at)
           SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now')
           WHERE EXISTS (SELECT 1 FROM clients WHERE id = ?)
           ON CONFLICT(client_id, month) ${onConflict}`,
        ).bind(id, month, fields[0], fields[1], fields[2], ACCOUNTING_CURRENCY, fields[3], fields[4], fields[5], fields[6], id).run();
        changes = Number(result.meta?.changes || 0);
        if (!changes) {
          const client = await db.prepare('SELECT id FROM clients WHERE id = ?').bind(id).first();
          if (!client) return json({ success: false, error: 'Клиент уже удалён' }, { status: 404, headers: noStore });
          return json({ success: false, code: 'MONTH_EXISTS', error: 'Этот месяц уже сохранён в другой вкладке. Обновите карточку: сохранённое не перезаписано.' }, { status: 409, headers: noStore });
        }
      }
      return json({ success: true, month }, { headers: noStore });
    }

    if (action === 'delete_month') {
      const month = cleanMonth(body.month);
      if (!month) return json({ success: false, error: 'Нужен месяц' }, { status: 400, headers: noStore });
      await db.prepare('DELETE FROM client_months WHERE client_id = ? AND month = ?').bind(id, month).run();
      return json({ success: true }, { headers: noStore });
    }

    if (action === 'seed_access') {
      // Типовой набор доступов одним batch: каждая строка вставляется, только
      // если доступа с таким названием у клиента ещё нет. Семь запросов по
      // одному давали четырнадцать строк при втором нажатии.
      const names = [...new Set((Array.isArray(body.names) ? body.names : [])
        .map((name) => cleanLine(name, 120))
        .filter(Boolean))].slice(0, 20);
      if (!names.length) return json({ success: false, error: 'Нужен список доступов' }, { status: 400, headers: noStore });
      const results = await db.batch(names.map((name) => db.prepare(
        `INSERT INTO client_access (client_id, name, status)
         SELECT ?, ?, 'waiting' WHERE NOT EXISTS (SELECT 1 FROM client_access WHERE client_id = ? AND name = ?)
           AND EXISTS (SELECT 1 FROM clients WHERE id = ?)`,
      ).bind(id, name, id, name, id)));
      const added = results.reduce((sum, result) => sum + Number(result.meta?.changes || 0), 0);
      return json({ success: true, added, skipped: names.length - added }, { headers: noStore });
    }

    if (action === 'set_access') {
      const name = cleanLine(body.name, 120);
      if (!name) return json({ success: false, error: 'Нужно название доступа' }, { status: 400, headers: noStore });
      const status = ['granted', 'revoked', 'waiting'].includes(String(body.status)) ? String(body.status) as AccessStatus : 'waiting';
      const accessId = Number(body.access_id || 0);
      if (accessId) {
        const updated = await db.prepare(
          `UPDATE client_access SET name = ?, status = ?, note = ?, changed_at = datetime('now')
           WHERE id = ? AND client_id = ?`,
        ).bind(name, status, cleanLine(body.note, 240), accessId, id).run();
        // Запись удалили в другой вкладке (DA-62): ноль строк — не «сохранено».
        if (!updated.meta?.changes) {
          return json({ success: false, code: 'ACCESS_DELETED', error: 'Этот доступ уже удалён. Список обновлён.' }, { status: 404, headers: noStore });
        }
      } else {
        const inserted = await db.prepare(
          `INSERT INTO client_access (client_id, name, status, note)
           SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM clients WHERE id = ?)`,
        ).bind(id, name, status, cleanLine(body.note, 240), id).run();
        if (!inserted.meta?.changes) return json({ success: false, error: 'Клиент уже удалён' }, { status: 404, headers: noStore });
      }
      return json({ success: true }, { headers: noStore });
    }

    if (action === 'delete_access') {
      const accessId = Number(body.access_id || 0);
      if (!accessId) return json({ success: false, error: 'Нужен id доступа' }, { status: 400, headers: noStore });
      const removed = await db.prepare('DELETE FROM client_access WHERE id = ? AND client_id = ?').bind(accessId, id).run();
      // Повтор удаления безопасен и различим: deleted: 0 — записи уже не было.
      return json({ success: true, deleted: Number(removed.meta?.changes || 0) }, { headers: noStore });
    }

    if (action === 'add_note') {
      const noteBody = cleanText(body.body, LIMITS.note);
      if (!noteBody) return json({ success: false, error: 'Пустую памятку сохранять незачем' }, { status: 400, headers: noStore });
      // Памятка пишется только к существующей карточке (DA-61).
      const inserted = await db.prepare(
        `INSERT INTO client_notes (client_id, body, pinned)
         SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM clients WHERE id = ?)`,
      ).bind(id, noteBody, body.pinned ? 1 : 0, id).run();
      if (!inserted.meta?.changes) return json({ success: false, error: 'Клиент уже удалён' }, { status: 404, headers: noStore });
      return json({ success: true }, { headers: noStore });
    }

    if (action === 'delete_note') {
      const noteId = Number(body.note_id || 0);
      if (!noteId) return json({ success: false, error: 'Нужен id памятки' }, { status: 400, headers: noStore });
      await db.prepare('DELETE FROM client_notes WHERE id = ? AND client_id = ?').bind(noteId, id).run();
      return json({ success: true }, { headers: noStore });
    }

    if (action === 'delete') {
      const workspace = await hasWorkspace(db);
      // Счета и часы ссылаются на клиента без внешнего ключа: карточку с ними
      // удалять нельзя, иначе остаются записи с номером несуществующего
      // клиента (DA-04). Счета и часы есть с миграции 0033.
      const finance = workspace || Boolean(await db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'time_entries'").first());
      const guards: string[] = [];
      if (workspace) guards.push('NOT EXISTS (SELECT 1 FROM client_work WHERE client_id = ?)', 'NOT EXISTS (SELECT 1 FROM client_tasks WHERE client_id = ?)');
      if (finance) guards.push('NOT EXISTS (SELECT 1 FROM invoices WHERE client_id = ?)', 'NOT EXISTS (SELECT 1 FROM time_entries WHERE client_id = ?)');
      const guard = guards.length ? ` AND ${guards.join(' AND ')}` : '';
      const bindings = [id, ...guards.map(() => id)];
      // Карточка клиента — это история отношений; удаление уносит и её,
      // поэтому оно всегда осознанное действие из интерфейса с подтверждением.
      const [deleted] = await db.batch([
        db.prepare(`DELETE FROM clients WHERE id = ?${guard}`).bind(...bindings),
        ...['client_months', 'client_access', 'client_notes'].map((table) => db.prepare(
          `DELETE FROM ${table} WHERE client_id = ? AND NOT EXISTS (SELECT 1 FROM clients WHERE id = ?)`,
        ).bind(id, id)),
      ]);
      if (!deleted.meta?.changes) {
        const current = await db.prepare('SELECT id FROM clients WHERE id = ?').bind(id).first<{ id: number }>();
        if (current) return json({ success: false, error: 'У клиента есть связанные проекты, задачи, счета или часы. Переведите карточку в «Завершён», чтобы сохранить историю.' }, { status: 409, headers: noStore });
        return json({ success: false, error: 'Клиент уже удалён' }, { status: 404, headers: noStore });
      }
      return json({ success: true }, { headers: noStore });
    }

    return json({ success: false, error: 'Неизвестное действие' }, { status: 400, headers: noStore });
  } catch (error) {
    if (isMissingTableError(error)) return migrationResponse();
    return json(
      { success: false, error: 'Не удалось сохранить' },
      { status: 500, headers: noStore },
    );
  }
};
