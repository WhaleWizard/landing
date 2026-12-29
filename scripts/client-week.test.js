import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({
  entryPoints: ['src/app/components/admin/clientWeekModel.ts'],
  bundle: true, platform: 'node', format: 'esm', target: 'es2022', write: false,
});
const { clientWeekEvents } = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64')
);

function workspace({ tasks = [], invoices = [], crmTasks = [] } = {}) {
  return {
    clients: [{ id: 8, lead_id: 25 }, { id: 9, lead_id: null }],
    tasks, invoices, common: { crmTasks },
  };
}

const day = '2026-12-31';
const task = { id: 1, client_id: 8, work_id: 23, invoice_id: null, title: 'Бриф', done: 0, due_at: day };
const call = { id: 1, lead_id: 25, title: 'Обсудить запуск', status: 'open', kind: 'call', due_at: null };
const invoice = { id: 1, client_id: 8, work_id: 23, number: 'WW-1', amount: 1500, currency: 'USD', status: 'issued', due_at: day };
const reminder = { ...task, invoice_id: 1, title: 'Напомнить об оплате' };

test('calendar days stay local, timed CRM calls move across week boundaries in the browser timezone', () => {
  const originalTZ = process.env.TZ;
  try {
    const data = workspace({
      tasks: [task], invoices: [invoice],
      crmTasks: [
        { ...call, due_at: '2026-12-27T21:07:00.000Z' },
        { ...call, id: 2, kind: 'meeting', due_at: '2027-01-03T20:00:00.000Z' },
      ],
    });
    process.env.TZ = 'Asia/Tashkent';
    const dates = () => clientWeekEvents(data).map(e => [e.kind, e.day, e.time]);
    assert.deepEqual(dates(), [
      ['call', '2026-12-28', '02:07'], ['due', day, undefined],
      ['task', day, undefined], ['call', '2027-01-04', '01:00'],
    ]);
    process.env.TZ = 'America/New_York';
    assert.deepEqual(dates(), [
      ['call', '2026-12-27', '16:07'], ['due', day, undefined],
      ['task', day, undefined], ['call', '2027-01-03', '15:00'],
    ]);
  } finally {
    if (originalTZ == null) delete process.env.TZ;
    else process.env.TZ = originalTZ;
  }
});

test('same-day reminders never duplicate a deadline, active receipts lower the balance by cents', () => {
  const bill = { ...invoice, payments: [
    { amount_cents: 100001, paid_on: null, voided_at: null },
    { amount_cents: 50000, paid_on: day, voided_at: day },
  ] };
  const data = workspace({ tasks: [reminder], invoices: [bill] });
  const [event, ...others] = clientWeekEvents(data);
  assert.equal(others.length, 0);
  assert.equal(event.key, 'bill/1');
  assert.equal(event.workId, 23);
  assert.equal(event.title, 'Счёт № WW-1');
  assert.equal(event.amount, 499.99);
  assert.equal(event.invoice, bill);
});

test('an earlier reminder can be completed without settling next week’s invoice', () => {
  const bill = { ...invoice, due_at: '2027-01-06' };
  for (const done of [0, 1]) {
    const result = clientWeekEvents(workspace({ tasks: [{ ...reminder, done }], invoices: [bill] }));
    assert.deepEqual(result.map(e => [e.key, e.kind, e.day, e.amount, e.done]), [
      ['task/1', 'task', day, undefined, Boolean(done)], ['bill/1', 'due', bill.due_at, 1500, false],
    ]);
    assert.equal(result[0].invoice, bill);
    assert.equal(result[0].task.id, 1);
  }
});

test('cancelled, unlinked, draft, paid and fully covered invoices never leave phantom debts or reminders', () => {
  for (const override of [
    { status: 'draft' }, { status: 'cancelled' }, { status: 'paid' },
    { payments: [{ amount_cents: 150000 }] }, { client_id: null }, { client_id: 11 },
  ]) {
    assert.deepEqual(clientWeekEvents(workspace({
      tasks: [{ ...reminder, due_at: '2026-12-29' }], invoices: [{ ...invoice, ...override }],
    })), []);
  }
  assert.deepEqual(clientWeekEvents(workspace({ tasks: [reminder] })), []);
});

test('manual clients keep their work and currency, orphaned tasks and unrelated reminders stay out', () => {
  const manual = { ...invoice, client_id: 9, currency: 'EUR', due_at: null, number: '', work_id: null };
  const data = workspace({
    tasks: [reminder, { ...task, id: 2, client_id: 9, work_id: null }, { ...task, id: 3, client_id: 10 }],
    invoices: [manual],
  });
  delete data.common;
  assert.deepEqual(clientWeekEvents(data).map(e => [e.clientId, e.title, e.day, e.invoice?.currency]), [
    [9, 'Бриф', day, undefined], [9, 'Счёт № 1', null, 'EUR'],
  ]);
});

test('completed tasks and meetings can be filtered, missing dates remain unscheduled, CRM joins only by lead', () => {
  const data = workspace({
    tasks: [{ ...task, done: 1 }, { ...task, id: 2, due_at: '2026-02-31' }],
    crmTasks: [
      { ...call, kind: 'follow_up', due_at: day },
      { ...call, id: 2, status: 'cancelled' }, { ...call, id: 3, lead_id: 8 },
      { ...call, id: 4, kind: 'meeting', status: 'completed' },
    ],
  });
  const before = structuredClone(data);
  const events = clientWeekEvents(data);
  assert.deepEqual(events.map(e => [e.key, e.kind, e.day, e.done]), [
    ['crm/1', 'task', day, false], ['task/1', 'task', day, true],
    ['task/2', 'task', null, false], ['crm/4', 'call', null, true],
  ]);
  assert.equal(events[0].crm, data.common.crmTasks[0]);
  assert.deepEqual(data, before);
});
