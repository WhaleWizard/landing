import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({
  entryPoints: ['src/app/components/admin/financeInsightsModel.ts'],
  bundle: true, platform: 'node', format: 'esm', target: 'es2022', write: false,
});
const { regularContracts, recurringInvoiceHistory, expectedPayments, shiftMonth, closingReview, timeByProject, hourlyScenario } =
  await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));

const client = {
  id: 1, name: 'Пример', status: 'active', started_at: '2026-01-01',
  retainer_amount: 2500, retainer_currency: 'USD', billing_day: 20,
};
const work = {
  id: 3, client_id: 1, title: 'Аудит', status: 'active', billing: 'monthly',
  amount: 1000, currency: 'USD', billing_day: 5,
};
const bill = {
  id: 8, client_id: 1, work_id: 3, kind: 'retainer', status: 'issued', period: '2026-12',
  amount: 1000, currency: 'USD', due_at: '2026-12-05', issued_at: '2026-12-01',
};
const today = '2026-12-15';
const month = '2026-12';

test('06. Прогноз использует остатки, не смешивает валюты и не считает оплату дважды', () => {
  const contracts = regularContracts([client], [work, { ...work, id: 4, currency: 'EUR' }]);
  const invoices = [
    { ...bill, payments: [
      { id: 1, amount_cents: 22517, paid_on: '2026-11-12' },
      { id: 2, amount_cents: 20000, paid_on: '2026-12-12', voided_at: '2026-12-13' },
    ] },
    { ...bill, id: 9, work_id: 4, status: 'paid' },
    { ...bill, id: 10, work_id: 4, kind: 'audit', due_at: '2026-12-03', amount: 113, currency: 'EUR' },
    { ...bill, id: 11, due_at: '2027-01-01' },
  ];
  const p = expectedPayments(invoices, contracts, month, today);
  assert.deepEqual(p.due.map(b => b.id), [10, 8]);
  assert.deepEqual(p.dueAmount, [{ amount: 113, currency: 'EUR' }, { amount: 774.83, currency: 'USD' }]);
  assert.deepEqual(p.possible, []);
  assert.equal(shiftMonth(today, 1), '2027-01');
  assert.equal(shiftMonth('2027-01-31', -1), month);
});

test('06. Черновик и общий счёт закрывают план, отмена и разовая продажа его не закрывают', () => {
  const contracts = regularContracts([client], [work, { ...work, id: 4, currency: 'EUR' }]);
  const forecast = invoices => expectedPayments(invoices, contracts, month, today);
  assert.deepEqual(forecast([{ ...bill, status: 'draft', work_id: null }]).possible, []);
  assert.deepEqual(forecast([{ ...bill, status: 'draft' }]).possibleAmount, [{ amount: 1000, currency: 'EUR' }]);
  assert.equal(forecast([{ ...bill, status: 'cancelled' }, { ...bill, work_id: 4, kind: 'audit' }]).possible.length, 2);
  assert.equal(expectedPayments([], contracts, '2026-11', today).possible.length, 0);
});

test('08. Ежемесячный проект замещает старый договор, паузы и будущие даты исключены из плана', () => {
  assert.equal(regularContracts([client], [])[0].amount, 2500);
  assert.deepEqual(regularContracts([{ ...client, relationship_type: 'one_off' }], []), []);
  assert.deepEqual(regularContracts([client], [{ ...work, status: 'completed' }]), []);
  const contracts = regularContracts([client, { ...client, id: 2, started_at: '2027-02-01' }], [
    { ...work, status: 'paused' }, { ...work, id: 4, billing: 'one_off' },
  ]);
  assert.equal(contracts.length, 2);
  assert.equal(contracts[0].paused, true);
  assert.equal(contracts[0].billingDay, 5);
  assert.deepEqual(expectedPayments([], contracts, month, today).possible, []);
});

test('07. Часы по проектам, общие часы и валюты учитываются раздельно, будущие часы исключены', () => {
  const entry = { client_id: 1, work_id: 3, hours: 1.25, day: today };
  const rows = timeByProject([
    entry, entry, { ...entry, work_id: null }, { ...entry, day: '2026-12-31', hours: 7 },
    { ...entry, work_id: 4, hours: 1 }, { ...entry, day: '2026-11-29', hours: 13 },
  ], [client], [work, { ...work, id: 4, currency: 'EUR' }], [
    { ...bill, amount: 975 }, { ...bill, amount: 100, currency: 'KZT' },
    { ...bill, status: 'draft' }, { ...bill, status: 'cancelled' },
  ], month, today);
  assert.deepEqual(rows.map(r => [r.key, r.hours, r.source]), [
    ['1/3', 2.5, 'invoice'], ['1/0', 1.25, 'none'], ['1/4', 1, 'current'],
  ]);
  assert.deepEqual(rows[0].amounts, [{ amount: 975, currency: 'USD' }, { amount: 100, currency: 'KZT' }]);
  assert.deepEqual(rows[1].amounts, []);
  assert.deepEqual(rows[2].amounts, [{ amount: 1000, currency: 'EUR' }]);
});

test('07. Прошлому месяцу не приписывается текущая ставка, разовая услуга учитывается по дате счёта', () => {
  const entries = [{ client_id: 1, work_id: 3, hours: 2, day: '2026-10-15' }];
  const row = invoices => timeByProject(entries, [client], [work], invoices, '2026-10', today)[0];
  assert.equal(row([bill]).source, 'none');
  assert.equal(row([{ ...bill, kind: 'setup', period: '', issued_at: '2026-10-01' }]).source, 'invoice');
});

test('09. Сравнение цены не подменяет отсутствующие затраты нулём и учитывает копейки', () => {
  assert.deepEqual(hourlyScenario(4, 400, null, null), { actual: 100, afterCost: null, proposed: null, delta: null });
  assert.deepEqual(hourlyScenario(4, 400.3, 400.4, 40.3), { actual: 100.075, afterCost: 90, proposed: 90.025, delta: 0.1 });
  assert.equal(hourlyScenario(0, 400, 500, 40), null);
  assert.equal(hourlyScenario(2, 100, 50, 150).proposed, -50);
});

test('08. История сравнивает соседние месяцы одного договора и пропускает неоднозначные суммы', () => {
  const prior = { ...bill, id: 4, period: '2026-11', amount: 950.05 };
  assert.equal(recurringInvoiceHistory([bill, prior])[0].difference, 49.95);
  for (const change of [{ currency: 'EUR' }, { work_id: 5 }, { period: '2026-10' }, { kind: 'audit' }, { status: 'draft' }]) {
    assert.equal(recurringInvoiceHistory([bill, { ...prior, ...change }])[0].difference, null);
  }
  assert.equal(recurringInvoiceHistory([bill, prior, { ...prior, id: 5 }])[0].difference, null);
});

test('10. Сверка отделяет недатированные поступления и замечает просрочку, черновики и расхождения', () => {
  const review = closingReview([
    bill, { ...bill, id: 2, status: 'draft' }, { ...bill, id: 3, due_at: null },
    { ...bill, id: 4, status: 'paid', payments: [{ id: 10, paid_on: null, amount_cents: 7000 }] },
    { ...bill, id: 5, status: 'cancelled' }, { ...bill, id: 6, due_at: today },
  ], month, today);
  assert.deepEqual(review.rows.map(r => r.issues), [
    ['Просрочен'], ['Черновик'], ['Нет срока оплаты'], ['Сумма в журнале не совпадает со счётом'],
  ]);
  assert.deepEqual(review.undated.map(r => [r.bill.id, r.amount]), [[4, 70]]);
});
