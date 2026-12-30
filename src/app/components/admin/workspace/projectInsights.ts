import { invoiceReceipts, type WorkInvoice, type WorkMonth, type WorkspaceData } from '../../../../../shared/admin-workspace';
import { adTotals, type AdDay, type CreativeData } from '../../../../../shared/admin-workflow';

export function usableLink(value: string) {
  if (!value || !/^(?:https?:\/\/|\/(?!\/))/i.test(value) || /[\s\\]/.test(value)) return false;
  try {
    const link = new URL(value,'https://www.whalewzrd.com/');
    return ['https:', 'http:'].includes(link.protocol) && !link.username && !link.password;
  } catch { return false; }
}

// Daily spend and manually entered report spend can overlap. Never add them.
export function projectCampaigns(data: CreativeData, workId: number) {
  const placements = data.entries.filter(p => p.scope === 'project' && p.work_id === workId);
  const groups = new Map<string, Map<string, AdDay[]>>();
  for (const p of placements) groups.set(p.id, new Map());
  for (const row of data.metrics) {
    const currencies = groups.get(row.placement_id);
    if (!currencies) continue;
    const entries = currencies.get(row.currency) ?? [];
    entries.push(row);
    currencies.set(row.currency, entries);
  }
  return placements.map(p => ({
    placement: p,
    totals: [...groups.get(p.id)!.values()].map(entries => adTotals(entries)!),
  }));
}

export function latestPayment(bills: WorkInvoice[]) {
  const receipts = bills.filter(i => i.status !== 'cancelled' && i.status !== 'draft')
    .flatMap(invoice => invoiceReceipts(invoice).map(row => ({ ...row, invoice })));
  return {
    latest: receipts.filter(r => r.day).sort((a, b) => b.day!.localeCompare(a.day!) || b.id - a.id)[0],
    undated: receipts.filter(r => !r.day).length,
  };
}

// A missing common access belongs to the client, not to a specific campaign.
export function pendingAccess(data: WorkspaceData) {
  const projects = new Map<number, string[]>(), clients = new Map<number, string[]>();
  const append = (map: Map<number,string[]>, key: number, title: string) => {
    const names = map.get(key) ?? [];
    names.push(title);
    map.set(key, names);
  };
  for (const r of data.resources) {
    if (r.kind === 'access' && r.state === 'waiting') append(projects, r.work_id, r.title);
  }
  for (const a of data.common?.access ?? []) {
    if (a.status === 'waiting') append(clients, a.client_id, a.name);
  }
  return { projects, clients };
}

export type Figures = Pick<WorkMonth, 'spend'|'leads'|'sales'|'revenue'>;

export function totalFigures(rows: Figures[]): Figures & { cpl: number | null } {
  function sum(field: keyof Figures) {
    if (!rows.length || rows.some(row => row[field] == null)) return null;
    return rows.reduce((acc, row) => acc + Math.round(row[field]! * 100), 0) / 100;
  }
  const spend = sum('spend'), leads = sum('leads');
  return { spend, leads, sales: sum('sales'), revenue: sum('revenue'),
    cpl: spend != null && leads != null && leads > 0 ? spend / leads : null };
}

export function monthByCurrency(rows: WorkMonth[], month: string, workIds: Set<number>) {
  const groups = new Map<string, WorkMonth[]>();
  for (const row of rows) {
    if (row.month !== month || !workIds.has(row.work_id)) continue;
    const list = groups.get(row.currency) ?? [];
    list.push(row);
    groups.set(row.currency, list);
  }
  return [...groups].map(([currency, entries]) => ({ currency, entries, ...totalFigures(entries) }));
}

export type GeoInput = Record<keyof Figures | 'geo', string>;
export const emptyGeo = (): GeoInput => ({geo:'', spend:'', leads:'', sales:'', revenue:''});

export function verifyRegions(rows: GeoInput[]): {error: string} | {totals: ReturnType<typeof totalFigures>} {
  const regions = new Set<string>();
  const values: Figures[] = [];
  for (const row of rows) {
    const region = row.geo.trim().replace(/\s+/g,' ').toLowerCase();
    if (!region || /^(итого|всего|общий итог|total|grand total|все)$/i.test(region))
      return { error: 'Укажите страну в каждой строке. Строка с общим итогом не нужна.' };
    if (regions.has(region)) return { error: 'Объедините повторяющиеся страны перед расчётом.' };
    regions.add(region);
    const result: Figures = { spend:null, leads:null, sales:null, revenue:null };
    for (const key of ['spend','leads','sales','revenue'] as const) {
      const raw = row[key].trim().replace(',', '.');
      if (!raw) continue;
      const count = key === 'leads' || key === 'sales';
      if (!(count ? /^\d+$/ : /^\d+(\.\d{1,2})?$/).test(raw) || Number(raw) > 1_000_000_000)
        return { error: 'Проверьте числа. Заявки и продажи вводятся целыми, суммы — до сотых.' };
      result[key] = Number(raw);
    }
    if (Object.values(result).every(v => v == null)) return { error: 'Для каждой страны нужен хотя бы один показатель.' };
    values.push(result);
  }
  const totals = totalFigures(values);
  if (Object.values(totals).every(v => v == null)) return { error: 'Заполните хотя бы один показатель по всем странам.' };
  if (Object.entries(totals).some(([key,v]) => key !== 'cpl' && v != null && v > 1_000_000_000))
    return { error: 'Итог превышает допустимое значение. Проверьте строки.' };
  return { totals };
}
