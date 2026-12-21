import { hasWorkspace, WORKSPACE_MIGRATION, WorkspaceError } from './admin-workspace';

// Одна область выборки для предпросмотра и удаления. Порядок от дочерних
// записей к родительским оставляет ограничения внешних ключей включёнными.
function scope(client: boolean) {
  const ref = client ? 'client_id=?1' : 'work_id=?1';
  const work = client ? 'work_id IN (SELECT id FROM client_work WHERE client_id=?1)' : ref;
  const rows: [string, string, string][] = [
    ['invoice_payments', 'invoice_id IN (SELECT id FROM invoices WHERE ' + ref + ')',
      'id, invoice_id, amount_cents, paid_on, voided_at'],
    ['client_tasks', ref, 'id, revision, work_id, invoice_id'],
    ['time_entries', ref, 'id, work_id, day, hours, note'],
    ['invoices', ref, 'id, currency, amount, status, work_id, period, updated_at, number, note, due_at, issued_at, paid_at'],
    ['client_work_resources', work, 'id, revision'],
    ['client_work_months', work, 'work_id, month, revision'],
    ['client_work_activity', ref, 'id'],
    ['client_work', client ? ref : 'id=?1', 'id, client_id, title, revision'],
  ];
  if (client) rows.push(
    ['client_months', ref, 'month, report_sent_at, report_url, spend, spend_currency, leads, sales, revenue, note, updated_at'],
    ['client_access', ref, 'id, name, status, note, changed_at'],
    ['client_notes', ref, 'id, pinned, body'],
    ['clients', 'id=?1', 'id, name, company, lead_id, status, updated_at, services, retainer_amount, retainer_currency, contact_value, contract_number'],
  );
  return rows;
}

const stale = () => new WorkspaceError('Карточка или связанные записи изменились. Проверьте данные и подтвердите удаление заново.', 409);

export async function removeCrmRecord(db: D1Database, body: Record<string, unknown>) {
  const { id, kind, action } = body;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1 ||
      (kind !== 'client' && kind !== 'work') || (action !== 'preview' && action !== 'remove')) {
    throw new WorkspaceError('Укажите карточку и действие.');
  }
  if (!(await hasWorkspace(db))) {
    return { success: false, migrationRequired: true, code: 'MIGRATION_REQUIRED', table: 'client_work',
      migration: WORKSPACE_MIGRATION, error: 'Необходима миграция ' + WORKSPACE_MIGRATION };
  }
  const client = kind === 'client';
  const rows = scope(client);
  // Стабильный порядок важен при смене плана запроса. На клиент уходят
  // только название, объёмы и отпечаток, без текстов заметок и реквизитов.
  const snapshot = 'json_object(' + rows.map(([table, where, columns]) =>
    `'${table}',(SELECT json_group_array(json_array(${columns})) FROM (SELECT * FROM ${table} WHERE ${where} ORDER BY rowid))`,
  ).join(',') + ')';
  const raw = await db.prepare(`SELECT ${snapshot} AS state`).bind(id).first<{state: string}>();
  if (!raw) throw stale();
  const data = JSON.parse(raw.state);
  const target = client ? data.clients[0] : data.client_work[0];
  if (!target) throw new WorkspaceError('Карточка уже удалена. Обновите список.', 404);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw.state));
  const token = Array.from(new Uint8Array(digest), (v) => v.toString(16).padStart(2, '0')).join('');
  const confirmation = 'УДАЛИТЬ ' + id;

  if (action === 'preview') {
    const amounts = new Map<string, number>();
    const currencies = new Map<number, string>(data.invoices.map(([invoice, currency]: [number, string]) => [invoice, currency]));
    for (const [, invoice, cents, , voided] of data.invoice_payments) {
      const currency = currencies.get(invoice);
      if (currency && !voided) amounts.set(currency, (amounts.get(currency) || 0) + cents);
    }
    return {
      success: true, name: client ? target[1] : target[2], confirmation, token,
      totals: Array.from(amounts, ([currency, cents]) => ({ currency, cents })),
      counts: Object.fromEntries(rows.map(([table]) => [table, data[table].length])),
    };
  }
  if (body.confirmation !== confirmation || body.token !== token) throw stale();
  try {
    // Перепроверяем весь снимок внутри атомарного batch. Только при конфликте
    // SQLite прерывает пакет ошибкой переполнения abs(минимального int64).
    await db.batch([
      db.prepare(`SELECT CASE WHEN ${snapshot} = ?2 THEN 1 ELSE abs(-9223372036854775808) END`).bind(id, raw.state),
      ...rows.map(([table, where]) => db.prepare(`DELETE FROM ${table} WHERE ${where}`).bind(id)),
    ]);
  } catch (error) {
    if (/integer overflow|foreign key constraint/i.test(String(error))) throw stale();
    throw error;
  }
  return { success: true, removed: id };
}
