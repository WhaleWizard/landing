import {
  invoiceIsOverdue, invoiceOutstanding, invoiceReceipts, invoiceReceived, moneyGroups, type WorkInvoice,
} from '../../../../shared/admin-workspace';

export type FinanceClient = {
  id: number;
  name: string;
  status: string;
  retainer_amount: number;
  retainer_currency: string;
  billing_day: number | null;
  relationship_type?: string;
  started_at?: string | null;
};
export type FinanceWork = {
  id: number;
  client_id: number;
  title: string;
  status: string;
  billing: string;
  amount: number;
  currency: string;
  billing_day?: number;
};
export type FinanceTime = {
  day: string;
  work_id?: number | null;
  client_id: number | null;
  hours: number;
};
export type FinanceExpense = {
  id: number;
  category: string;
  note?: string;
  day: string;
  currency: string;
  amount: number;
};
type Amount = { amount: number; currency: string };
export type Contract = Amount & {
  client: FinanceClient;
  project?: FinanceWork;
  paused: boolean;
  billingDay: number | null;
};

export function shiftMonth(day: string, offset: number) {
  const [year, month] = day.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1 + offset, 1)).toISOString().slice(0, 7);
}

// Как в «Клиентах», абонентка клиента заменяется списком ежемесячных
// проектов. Завершение или пауза не должны восстановить старую ставку.
export function regularContracts(clients: FinanceClient[], work: FinanceWork[]): Contract[] {
  const monthly = new Map<number, FinanceWork[]>();
  for (const project of work) {
    if (project.billing !== 'monthly') continue;
    const projects = monthly.get(project.client_id) || [];
    projects.push(project);
    monthly.set(project.client_id, projects);
  }
  const rows: Contract[] = [];
  for (const client of clients) {
    if (client.status !== 'active' && client.status !== 'paused') continue;
    const projects = monthly.get(client.id);
    if (projects) {
      for (const project of projects) {
        if (project.status !== 'active' && project.status !== 'paused') continue;
        rows.push({
          client, project, amount: project.amount, currency: project.currency,
          billingDay: project.billing_day ?? null,
          paused: client.status === 'paused' || project.status === 'paused',
        });
      }
    } else if (client.relationship_type !== 'one_off' && client.retainer_amount > 0) {
      rows.push({
        client, amount: client.retainer_amount, currency: client.retainer_currency,
        billingDay: client.billing_day, paused: client.status === 'paused',
      });
    }
  }
  return rows;
}

const isRecurringBill = (bill: WorkInvoice) => !bill.kind || bill.kind === 'retainer';

// Сравниваем только два однозначных счёта одного договора в одной валюте.
// Изменение суммы не даёт оснований считать, что ставка договора менялась.
export function recurringInvoiceHistory(invoices: WorkInvoice[]) {
  const bills = invoices.filter(b => isRecurringBill(b) && (b.status === 'issued' || b.status === 'paid'))
    .sort((a, b) => (b.period || '').localeCompare(a.period || '') || b.id - a.id);
  const byPeriod = new Map<string, WorkInvoice | null>();
  const key = (bill: WorkInvoice, period: string) =>
    [bill.client_id, bill.work_id || 0, bill.currency, period].join('/');
  for (const bill of bills) {
    if (!bill.client_id || !/^\d{4}-(0[1-9]|1[0-2])$/.test(bill.period)) continue;
    const id = key(bill, bill.period);
    byPeriod.set(id, byPeriod.has(id) ? null : bill);
  }
  return bills.map(bill => {
    const prior = byPeriod.get(key(bill, bill.period)) &&
      byPeriod.get(key(bill, shiftMonth(bill.period, -1)));
    const difference = prior ? (Math.round(bill.amount * 100) - Math.round(prior.amount * 100)) / 100 : null;
    return { bill, difference };
  });
}

// Сравниваем период услуги, а не месяц, когда был получен аванс.
// Общий счёт без work_id блокирует план продления всех проектов клиента.
export function expectedPayments(invoices: WorkInvoice[], contracts: Contract[], month: string, today: string) {
  const due: WorkInvoice[] = [];
  const covered = new Set<string>();
  for (const bill of invoices) {
    if (bill.status === 'cancelled') continue;
    if (bill.due_at?.slice(0, 7) === month && invoiceOutstanding(bill) > 0) due.push(bill);
    if (bill.period === month && isRecurringBill(bill)) {
      covered.add(bill.client_id + '/' + (bill.work_id || 0));
    }
  }
  due.sort((a, b) => a.due_at!.localeCompare(b.due_at!) || a.id - b.id);
  const possible = contracts.filter(row =>
    !row.paused && row.amount > 0 && month >= today.slice(0, 7) &&
    (!row.client.started_at || row.client.started_at.slice(0, 7) <= month) &&
    !covered.has(row.client.id + '/0') &&
    !covered.has(row.client.id + '/' + (row.project?.id || 0))
  ).sort((a, b) => (a.billingDay || 32) - (b.billingDay || 32));
  return {
    due, possible,
    dueAmount: moneyGroups(due.map(bill => ({ amount: invoiceOutstanding(bill), currency: bill.currency }))),
    possibleAmount: moneyGroups(possible),
  };
}

// У старого платежа без даты нет достоверного месяца. Выводим его для
// сверки отдельно, никогда не включаем в поступления выбранного месяца.
export function closingReview(invoices: WorkInvoice[], month: string, today: string) {
  const rows: { bill: WorkInvoice; issues: string[] }[] = [];
  const undated: { bill: WorkInvoice; amount: number }[] = [];
  for (const bill of invoices) {
    const unknown = invoiceReceipts(bill).filter(p => !p.day);
    if (unknown.length) {
      undated.push({ bill, amount: unknown.reduce((sum, p) => sum + Math.round(p.amount * 100), 0) / 100 });
    }
    if (bill.status === 'cancelled') continue;
    const issues: string[] = [];
    const period = bill.period || bill.issued_at?.slice(0, 7);
    if (bill.status === 'draft' && period === month) issues.push('Черновик');
    if (invoiceOutstanding(bill) > 0) {
      if (bill.due_at?.slice(0, 7) === month && invoiceIsOverdue(bill, today)) issues.push('Просрочен');
      if (!bill.due_at && period === month) issues.push('Нет срока оплаты');
    }
    if (period === month && bill.status === 'paid' &&
        Math.round(invoiceReceived(bill) * 100) !== Math.round(bill.amount * 100)) {
      issues.push('Сумма в журнале не совпадает со счётом');
    }
    if (issues.length) rows.push({ bill, issues });
  }
  return { rows, undated };
}

export type TimeRow = {
  key: string;
  name: string;
  project?: FinanceWork;
  clientId: number | null;
  hours: number;
  amounts: Amount[];
  source: 'invoice' | 'current' | 'none';
};

// Не разносить общие часы или общий счёт на каждый из нескольких проектов.
// Ставку из договора нельзя выдавать за цену уже прошедшего месяца.
export function timeByProject(
  entries: FinanceTime[], clients: FinanceClient[], work: FinanceWork[], bills: WorkInvoice[],
  month: string, today: string,
): TimeRow[] {
  const clientsById = new Map(clients.map(c => [c.id, c]));
  const works = new Map(work.map(w => [w.id, w]));
  const key = (clientId: number | null, workId?: number | null) => (clientId || 0) + '/' + (workId || 0);
  const rows = new Map<string, TimeRow>();
  for (const entry of entries) {
    if (entry.day > today || entry.day.slice(0, 7) !== month) continue;
    const id = key(entry.client_id, entry.work_id);
    const existing = rows.get(id);
    if (existing) {
      existing.hours += entry.hours;
      continue;
    }
    const project = works.get(entry.work_id || 0);
    const name = entry.client_id ? (clientsById.get(entry.client_id)?.name || '#' + entry.client_id) : 'Без клиента';
    rows.set(id, {
      key: id, clientId: entry.client_id, name, hours: entry.hours, amounts: [], source: 'none',
      project: project?.client_id === entry.client_id ? project : undefined,
    });
  }
  for (const bill of bills) {
    if (!bill.client_id || !['issued', 'paid'].includes(bill.status)) continue;
    // Для разовых работ без периода используем месяц выставления.
    const period = bill.period || (!isRecurringBill(bill) && bill.issued_at?.slice(0, 7));
    if (period !== month) continue;
    const row = rows.get(key(bill.client_id, bill.work_id));
    if (row) {
      row.amounts.push({ amount: bill.amount, currency: bill.currency });
      row.source = 'invoice';
    }
  }
  if (month === today.slice(0, 7)) {
    for (const contract of regularContracts(clients, work)) {
      if (contract.paused || !contract.amount || (contract.client.started_at && contract.client.started_at > today)) continue;
      const row = rows.get(key(contract.client.id, contract.project?.id));
      if (row && row.source === 'none') {
        row.amounts.push({ amount: contract.amount, currency: contract.currency });
        row.source = 'current';
      }
    }
  }
  for (const row of rows.values()) {
    row.hours = Number(row.hours.toFixed(4));
    row.amounts = moneyGroups(row.amounts);
  }
  return [...rows.values()].sort((a, b) => b.hours - a.hours || a.name.localeCompare(b.name, 'ru'));
}

export function hourlyScenario(hours: number, base: number, price: number | null, costs: number | null) {
  if (!(hours > 0) || !Number.isFinite(hours) || !(base > 0) || !Number.isFinite(base)) return null;
  if (costs !== null && (!Number.isFinite(costs) || costs < 0)) return null;
  const initial = Math.round(base * 100);
  const changed = price !== null && Number.isFinite(price) && price >= 0 ? Math.round(price * 100) : null;
  const cost = costs === null ? null : Math.round(costs * 100);
  return {
    actual: initial / 100 / hours,
    afterCost: cost === null ? null : (initial - cost) / 100 / hours,
    proposed: changed === null ? null : (changed - (cost ?? 0)) / 100 / hours,
    delta: changed === null ? null : (changed - initial) / 100,
  };
}
