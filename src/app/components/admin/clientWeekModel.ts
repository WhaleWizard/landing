import { invoiceOutstanding, type WorkInvoice, type WorkTask, type WorkspaceData } from '../../../../shared/admin-workspace';
import { toIsoDate } from './plannerModel';

type CrmTask = NonNullable<WorkspaceData['common']>['crmTasks'][number];

export type ClientWeekEvent = {
  key: string;
  kind: 'task' | 'call' | 'due';
  clientId: number;
  workId?: number | null;
  day: string | null;
  time?: string;
  title: string;
  done: boolean;
  task?: WorkTask;
  crm?: CrmTask;
  invoice?: WorkInvoice;
  /** Only a payment deadline carries money. The currency is on its invoice. */
  amount?: number;
};

// Workspace deadlines are calendar days. Only timed CRM activities represent instants.
function localSchedule(due: string | null): Pick<ClientWeekEvent, 'day' | 'time'> {
  if (!due) return { day: null };
  if (/^\d{4}-\d{2}-\d{2}$/.test(due)) {
    const date = new Date(`${due}T12:00:00Z`);
    return { day: Number.isFinite(date.getTime()) && date.toISOString().startsWith(due) ? due : null };
  }
  const date = new Date(due);
  if (!Number.isFinite(date.getTime())) return { day: null };
  const time = [date.getHours(), date.getMinutes()].map(n => String(n).padStart(2, '0')).join(':');
  return { day: toIsoDate(date), time };
}

/** All dates, including undated and completed work. Week and client selection belong to the view. */
export function clientWeekEvents(data: WorkspaceData): ClientWeekEvent[] {
  const events: ClientWeekEvent[] = [];
  const clients = new Set(data.clients.map(c => c.id));
  const byLead = new Map<number, number>();
  for (const client of data.clients) {
    if (client.lead_id != null) byLead.set(client.lead_id, client.id);
  }

  const outstanding = new Map<number, WorkInvoice>();
  for (const invoice of data.invoices) {
    const clientId = invoice.client_id;
    if (clientId == null || !clients.has(clientId) || invoice.status !== 'issued') continue;
    const amount = invoiceOutstanding(invoice);
    if (!Number.isFinite(amount) || amount <= 0) continue;
    outstanding.set(invoice.id, invoice);
    events.push({
      key: `bill/${invoice.id}`, kind: 'due', clientId, workId: invoice.work_id,
      title: `Счёт № ${invoice.number || invoice.id}`, done: false, invoice, amount,
      ...localSchedule(invoice.due_at),
    });
  }

  for (const task of data.tasks) {
    if (!clients.has(task.client_id)) continue;
    const invoice = task.invoice_id == null ? undefined : outstanding.get(task.invoice_id);
    // A reminder on the due day is already covered by the invoice. A reminder on
    // another day remains actionable even when the bill falls outside the week.
    if (task.invoice_id != null && (!invoice || invoice.client_id !== task.client_id || invoice.due_at === task.due_at)) continue;
    events.push({
      key: `task/${task.id}`, kind: 'task', clientId: task.client_id, workId: task.work_id,
      title: task.title, done: Boolean(task.done), task, invoice,
      ...localSchedule(task.due_at),
    });
  }

  for (const crm of data.common?.crmTasks ?? []) {
    const clientId = byLead.get(crm.lead_id);
    if (clientId == null || (crm.status !== 'open' && crm.status !== 'completed')) continue;
    events.push({
      key: `crm/${crm.id}`, kind: crm.kind === 'call' || crm.kind === 'meeting' ? 'call' : 'task',
      clientId, title: crm.title, done: crm.status === 'completed', crm,
      ...localSchedule(crm.due_at),
    });
  }

  return events.sort((a, b) =>
    Number(!a.day) - Number(!b.day) ||
    (a.day ?? '').localeCompare(b.day ?? '') ||
    (a.time ?? '').localeCompare(b.time ?? '') ||
    Number(a.done) - Number(b.done) ||
    a.key.localeCompare(b.key),
  );
}
