import {
  invoiceOutstanding, invoiceReceived, invoiceReceipts,
  type ClientWork, type WorkInvoice, type WorkspaceData
} from '../../../../../shared/admin-workspace';
import { monthLabel } from '../caseFromClient';
import { money } from './WorkspaceUI';

export function plusDays(day: string, count: number) {
  const d = new Date(day + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + count);
  return d.toISOString().slice(0, 10);
}

export function nextMonth(day: string) {
  const d = new Date(day.slice(0, 7) + '-01T12:00:00Z');
  d.setUTCMonth(d.getUTCMonth() + 1);
  return d.toISOString().slice(0, 7);
}

export const dueDay = (work: ClientWork, period: string) =>
  period + '-' + String(work.billing_day).padStart(2, '0');

export function renewalBills(invoices: WorkInvoice[], work: ClientWork, period: string) {
  return invoices.filter(i => i.status !== 'cancelled' && i.client_id === work.client_id &&
    i.period === period && (i.work_id === work.id || (!i.work_id && i.kind === 'retainer')));
}

export function openBills(invoices: WorkInvoice[], clientId: number, workId?: number) {
  return invoices.filter(i => i.client_id === clientId && invoiceOutstanding(i) > 0)
    .sort((a,b) => Number(b.work_id === workId) - Number(a.work_id === workId) ||
      (a.due_at || '9999').localeCompare(b.due_at || '9999') || b.id - a.id);
}

export function billTitle(i: WorkInvoice, work?: ClientWork) {
  return (!i.work_id && i.kind === 'retainer' ? 'Общий счёт' : i.note || work?.title || 'Счёт') +
    (i.period ? ' · ' + monthLabel(i.period) : '');
}

export function paymentPayload(i: WorkInvoice, amount: number, paid_on: string, note: string) {
  return { action: 'record_payment', invoice_id: i.id, client_id: i.client_id, work_id: i.work_id || null,
    currency: i.currency, invoice_amount: i.amount, period: i.period, amount, paid_on, note,
    expected_received_cents: Math.round(invoiceReceived(i) * 100) };
}

export function renewalPayload(w: ClientWork, period: string) {
  return { action: 'quick_project', intent: 'issue', renewal: true, period,
    client_id: w.client_id, work_id: w.id, revision: w.revision, title: w.title, service: w.service,
    billing: w.billing, amount: w.amount, currency: w.currency };
}

export type CalendarItem = {
  day: string;
  kind: 'payment' | 'due' | 'period' | 'plan';
  amount: number;
  currency: string;
  invoice?: WorkInvoice;
  work?: ClientWork;
  period: string;
};

// Срок счёта, дата фактического платежа и начало оплаченного периода независимы.
export function calendarItems(start: string, invoices: WorkInvoice[], work: ClientWork[]): CalendarItem[] {
  const end = plusDays(start, 13);
  const inside = (day?: string | null): day is string => !!day && day >= start && day <= end;
  const result: CalendarItem[] = [];
  const byId = new Map(work.map(w => [w.id, w]));
  for (const i of invoices) {
    if (i.status === 'cancelled') continue;
    const base = { invoice: i, currency: i.currency, work: byId.get(i.work_id || 0), period: i.period };
    const serviceStart = i.period && i.period + '-01';
    if (inside(i.due_at)) {
      result.push({ ...base, day: i.due_at, kind: 'due', amount: invoiceOutstanding(i) });
    }
    if (inside(serviceStart) && (!i.due_at || !i.due_at.startsWith(i.period))) {
      result.push({ ...base, day: serviceStart, kind: 'period', amount: invoiceOutstanding(i) });
    }
    for (const receipt of invoiceReceipts(i)) {
      if (inside(receipt.day) && receipt.day !== i.due_at && receipt.day !== serviceStart) {
        result.push({ ...base, day: receipt.day, kind: 'payment', amount: receipt.amount });
      }
    }
  }
  for (const w of work) {
    if (w.status !== 'active' || w.billing !== 'monthly' || !w.amount) continue;
    for (const period of new Set([start.slice(0,7), end.slice(0,7)])) {
      const day = dueDay(w, period);
      if (inside(day) && !renewalBills(invoices, w, period).length) {
        result.push({ day, kind: 'plan', period, work: w, currency: w.currency, amount: w.amount });
      }
    }
  }
  return result.sort((a,b) => a.day.localeCompare(b.day));
}

export interface LeadHistory {
  lead: { id: number };
  activities: Array<{ type: string; created_at: string; from?: string; to?: string; note?: string }>;
  notes: Array<{ created_at: string; body: string }>;
}
type Group = 'money' | 'talk' | 'project';
export interface JourneyEvent { day: string; time: string; group: Group; title: string; detail: string; bill?: WorkInvoice }
const stages: Record<string,string> = {
  new: 'Новая заявка', contacted: 'Связались', qualified: 'Целевая', proposal: 'Предложение',
  discovery: 'Обсуждение', won: 'Выиграна', lost: 'Проиграна', archived: 'Архив',
};

function localDate(stamp: string) {
  if (stamp.length === 10) return stamp;
  const dt = new Date(stamp.includes('T') ? stamp : stamp.replace(' ','T')+'Z');
  if (!Number.isFinite(dt.getTime())) return stamp.slice(0,10);
  return new Date(dt.getTime() - dt.getTimezoneOffset() * 60000).toISOString().slice(0,16);
}

export function historyFor(data: WorkspaceData, id: number, crm?: LeadHistory) {
  const events: JourneyEvent[] = [];
  function add(at: string | null | undefined, group: Group, title: string, detail: string, bill?: WorkInvoice) {
    if (!at) return;
    const time = localDate(at);
    events.push({ day: time.slice(0,10), time, group, title, detail, bill });
  }
  const client = data.clients.find(c => c.id === id);
  add(client?.lead_created_at, 'talk', 'Получена заявка', client?.lead_service || '');
  if (crm && crm.lead.id === client?.lead_id) {
    for (const a of crm.activities) {
      if (a.type === 'pipeline_stage_changed') {
        const path = [a.from,a.to].map(v => v && stages[v]).filter(Boolean);
        add(a.created_at, 'talk', 'Смена этапа', path.join(' → ') || a.note || 'Этап сделки изменён');
      } else if (a.type === 'next_action_text_updated' && a.to) {
        add(a.created_at, 'talk', 'Следующий шаг', a.to);
      } else if (a.note && ['notes_updated','call','contact','message'].includes(a.type)) {
        add(a.created_at, 'talk', 'Контакт с клиентом', a.note);
      }
    }
    for (const n of crm.notes || []) add(n.created_at, 'talk', 'Заметка по сделке', n.body);
  }
  for (const n of data.common?.notes || []) if (n.client_id === id) add(n.created_at, 'talk', 'Памятка клиента', n.body);
  const works = new Map(data.work.filter(w=>w.client_id === id).map(w => [w.id,w]));
  for (const w of works.values()) add(w.created_at,'project',w.kind === 'service' ? 'Добавлена услуга' : 'Создан проект',w.title);
  for (const a of data.activity) {
    if (a.client_id !== id || (a.kind === 'work' && a.text.startsWith('Создано:'))) continue;
    add(a.created_at, 'project', a.kind === 'task' ? 'Задачи' : 'Работа', a.text);
  }
  for (const m of data.months) if (works.has(m.work_id)) {
    add(m.report_sent_at,'project','Отправлен отчёт',works.get(m.work_id)!.title+' · '+monthLabel(m.month));
  }
  for (const m of data.common?.months || []) if (m.client_id === id && typeof m.report_sent_at === 'string') {
    add(m.report_sent_at,'project','Отправлен общий отчёт',monthLabel(String(m.month)));
  }
  for (const i of data.invoices) {
    if (i.client_id !== id) continue;
    const ref = '№ ' + (i.number || i.id) + ' · ' + billTitle(i, works.get(i.work_id || 0));
    const label = i.status === 'draft' ? 'Черновик' : i.status === 'cancelled' ? 'Выставлен счёт (отменён)' : 'Выставлен счёт';
    add(i.issued_at, 'money', label + ' · ' + money(i.amount, i.currency), ref, i);
    for (const p of invoiceReceipts(i)) add(p.day, 'money', 'Получено ' + money(p.amount, i.currency), ref, i);
    for (const p of i.payments || []) if (p.voided_at) {
      add(p.voided_at, 'money', 'Отменён платёж · ' + money(p.amount_cents/100, i.currency), ref + ' · ' + p.void_reason, i);
    }
  }
  return events.sort((a,b)=>b.time.localeCompare(a.time));
}
