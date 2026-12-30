import { json, readRequestText } from '../../_lib/http';
import { CACHE_CONTROL } from '../../_lib/cache';
import { verifyAdminPassword } from '../../_lib/auth';
import { enforceRateLimit } from '../../_lib/rate-limit';
import { ACCOUNTING_CURRENCY, parseMoney, parseMoneyOrZero } from '../../_lib/money';
import type { Env } from '../../_lib/types';
import { localTodayIso } from '../../_lib/local-day';
import { hasWorkspace, readLedgerInvoices, strictDate, workspaceMutation, WorkspaceError } from '../../_lib/admin-workspace';

/**
 * Финансы: счета, свои расходы, часы по клиентам и настройки.
 *
 * Эндпоинт отдаёт сырые списки за последние 12 месяцев, а сводки считает
 * интерфейс: так переключение периода не требует нового запроса, а у соло-
 * специалиста этих строк десятки, не тысячи.
 *
 * Разные валюты не складываются нигде — курсов в системе нет.
 */

const noStore = { 'Cache-Control': CACHE_CONTROL.noStore };
const MIGRATION = '0033_finance.sql';
const ONE_OFF_SALES_MIGRATION = '0041_invoice_one_off_sales.sql';
const MAX_BODY_BYTES = 64 * 1024;
const CONTROL_CHARS = new RegExp('[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F]', 'g');

function isMissingTableError(error: unknown): boolean {
  return /no such table/i.test(error instanceof Error ? error.message : String(error));
}

function migrationResponse() {
  return json(
    {
      success: false,
      migrationRequired: true,
      migration: MIGRATION,
      error: `Примените миграцию ${MIGRATION} — до неё раздел «Финансы» негде хранить.`,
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

function cleanDate(value: unknown): string | null {
  return strictDate(String(value ?? '').trim());
}

function cleanMonth(value: unknown): string {
  const text = String(value ?? '').trim();
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(text) ? text : '';
}

/**
 * Денежная строка в число. «1234.56», «1 234,56», «$1,234.56» — одно и то же.
 *
 * Раньше заменялась только **первая** запятая, поэтому «1,234.56» превращалось
 * в «1.234.56», давало NaN и молча сохранялось как **ноль**. Правило здесь то
 * же, что в `ad-spend.ts` и в поле ввода админки: последний разделитель —
 * десятичный, остальные разрядные.
 */
const cleanAmount = parseMoneyOrZero;

function cleanInvoiceStatus(value: unknown): string {
  const text = String(value ?? '');
  return ['draft', 'issued', 'paid', 'cancelled'].includes(text) ? text : 'draft';
}

/**
 * За что деньги. Абонентка — значение по умолчанию: все счета, выставленные до
 * миграции 0041, были именно ей, и подписывать их иначе было бы враньём.
 */
const INVOICE_KINDS = ['retainer', 'consultation', 'audit', 'setup', 'other'];

function cleanInvoiceKind(value: unknown): string {
  const text = String(value ?? '');
  return INVOICE_KINDS.includes(text) ? text : 'retainer';
}

/**
 * Разовые продажи живут в двух колонках счёта, которые приходят с миграцией
 * 0041. Пока её не применили, раздел обязан работать по-старому, а не падать.
 *
 * Схема читается один раз на воркер и кэшируется на минуту. Дольше держать
 * нельзя: сразу после применения миграции владелец открывает раздел и должен
 * увидеть новую кнопку, а не сообщение о том, что миграции нет.
 */
const INVOICE_COLUMNS_TTL_MS = 60 * 1000;

const invoiceColumnsCache = new WeakMap<D1Database, { columns: Set<string>; expiresAt: number }>();

/** Колонка ключа операции у расходов (миграция 0047, DA-51). */
async function hasExpenseRequestKey(db: D1Database): Promise<boolean> {
  const result = await db.prepare('PRAGMA table_info(finance_expenses)').all<{ name: string }>();
  return (result.results || []).some((column) => column.name === 'request_key');
}

async function getInvoiceColumns(db: D1Database): Promise<Set<string>> {
  const now = Date.now();
  const cached = invoiceColumnsCache.get(db);
  if (cached && cached.expiresAt > now) return cached.columns;
  const result = await db.prepare('PRAGMA table_info(invoices)').all<{ name: string }>();
  const columns = new Set((result.results || []).map((column) => column.name).filter(Boolean));
  invoiceColumnsCache.set(db, { columns, expiresAt: now + INVOICE_COLUMNS_TTL_MS });
  return columns;
}

async function hasOneOffSales(db: D1Database): Promise<boolean> {
  const columns = await getInvoiceColumns(db);
  return columns.has('kind') && columns.has('payer');
}

/** Двенадцать календарных месяцев, включая текущий месяц владельца. */
function historyFrom(today: string): string {
  const [year, month] = today.split('-').map(Number);
  return new Date(Date.UTC(year, month - 12, 1)).toISOString().slice(0, 10);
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

  const db = env.DB;
  const today = localTodayIso(request);
  const since = historyFrom(today);

  try {
    const oneOffSales = await hasOneOffSales(db);
    const connectedWorkspace = await hasWorkspace(db);
    const [invoices, expenses, times, settings] = await Promise.all([
      // Выставленный, но не оплаченный счёт приходит всегда, сколько бы ему
      // ни было: иначе через год он пропадал из «Ждём оплаты» и «Просрочено»,
      // и отметить его оплаченным было негде. Индекс idx_invoices_status
      // покрывает условие по статусу.
      connectedWorkspace ? readLedgerInvoices(db, since) : db.prepare(
        `SELECT * FROM invoices
         WHERE (issued_at IS NULL OR issued_at >= ?) OR (paid_at IS NOT NULL AND paid_at >= ?) OR status = 'issued'
         ORDER BY COALESCE(issued_at, created_at) DESC, id DESC`,
      ).bind(since, since).all().then((rows) => rows.results || []),
      db.prepare('SELECT * FROM finance_expenses WHERE day >= ? ORDER BY day DESC, id DESC').bind(since).all(),
      db.prepare('SELECT * FROM time_entries WHERE day >= ? ORDER BY day DESC, id DESC').bind(since).all(),
      db.prepare('SELECT * FROM finance_settings WHERE id = 1').first(),
    ]);

    // Список клиентов нужен для подписей и массового выставления счетов.
    let clients: unknown[] = [];
    try {
      const rows = await db.prepare(
        `SELECT id, name, status, started_at, retainer_amount, retainer_currency, billing_day${connectedWorkspace ? ', relationship_type' : ''}
         FROM clients ORDER BY name COLLATE NOCASE`,
      ).all();
      clients = rows.results || [];
    } catch (clientsError) {
      // Раздел «Клиенты» может быть без миграции — финансы работают и без него.
      if (!isMissingTableError(clientsError)) throw clientsError;
    }

    return json({
      success: true,
      invoices,
      connectedWorkspace,
      historyFrom: since,
      work: connectedWorkspace ? (await db.prepare('SELECT id,client_id,title,status,billing,amount,currency,billing_day FROM client_work ORDER BY title').all()).results || [] : [],
      expenses: expenses.results || [],
      timeEntries: times.results || [],
      clients,
      settings: settings || { tax_rate: 0, target_hourly_rate: 0, main_currency: 'USD', requisites: '' },
      today,
      // Разовые продажи включаются самим фактом применённой миграции: интерфейс
      // не должен предлагать кнопку, которой некуда писать.
      oneOffSales,
      oneOffSalesMigration: ONE_OFF_SALES_MIGRATION,
    }, { headers: noStore });
  } catch (error) {
    if (isMissingTableError(error)) return migrationResponse();
    return json(
      { success: false, error: error instanceof Error ? error.message : 'Не удалось загрузить финансы' },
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
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid body');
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
  try {
    const id = Number(body.id ?? 0);
    if (!Number.isSafeInteger(id) || id < 0) throw new WorkspaceError('Некорректная ссылка на запись');
    if (['save_invoice','mark_paid','delete_invoice','issue_month','save_time'].includes(action) && await hasWorkspace(db)) {
      return json(await workspaceMutation(db, { ...body, request_key: body.request_key || crypto.randomUUID() }, localTodayIso(request)), { headers: noStore });
    }
    if (action === 'save_invoice') {
      const clientId = Number(body.client_id || 0) || null;
      const status = cleanInvoiceStatus(body.status);
      const amount = parseMoney(body.amount);
      if (amount === null) throw new WorkspaceError('Укажите корректную сумму счёта');
      // Выставленный или оплаченный счёт на 0 не сохраняется (CL-40).
      if (amount <= 0 && (status === 'issued' || status === 'paid')) throw new WorkspaceError('Укажите сумму счёта больше нуля');
      const period = cleanMonth(body.period);
      if (body.period && !period) throw new WorkspaceError('Укажите существующий месяц');
      // Дата оплаты есть только у оплаченного счёта: без неё «оплачен» не
      // попадал в «Получено» и «Прибыль», а у выставленного она была бы ложью.
      const paidAt = status === 'paid'
        ? (cleanDate(body.paid_at) || cleanDate(body.issued_at) || localTodayIso(request))
        : null;
      if (paidAt && paidAt > localTodayIso(request)) throw new WorkspaceError('Дата полученной оплаты не может быть в будущем');
      const values = [
        clientId,
        cleanText(body.number, 60),
        period,
        amount,
        cleanDate(body.issued_at),
        cleanDate(body.due_at),
        paidAt,
        status,
        cleanText(body.note, 500),
      ];
      // «За что» и «кто заплатил» пишутся только когда колонки существуют:
      // до миграции 0041 счёт сохраняется как раньше, без потери остальных полей.
      const oneOff = await hasOneOffSales(db);
      const extraColumns = oneOff ? [cleanInvoiceKind(body.kind), cleanText(body.payer, 120)] : [];

      if (id) {
        const result = await db.prepare(
          `UPDATE invoices SET client_id = ?, number = ?, period = ?, amount = ?,
             issued_at = ?, due_at = ?, paid_at = ?, status = ?, note = ?${oneOff ? ', kind = ?, payer = ?' : ''},
             updated_at = datetime('now')
           WHERE id = ?`,
        ).bind(...values, ...extraColumns, id).run();
        if (result.meta?.changes === 0) throw new WorkspaceError('Счёт не найден', 404);
      } else {
        await db.prepare(
          `INSERT INTO invoices (client_id, number, period, amount, issued_at, due_at, paid_at, status, note, currency${oneOff ? ', kind, payer' : ''})
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?${oneOff ? ', ?, ?' : ''})`,
        ).bind(...values, ACCOUNTING_CURRENCY, ...extraColumns).run();
      }
      return json({ success: true, oneOffSales: oneOff }, { headers: noStore });
    }

    if (action === 'mark_paid') {
      if (!id) return json({ success: false, error: 'Нужен id счёта' }, { status: 400, headers: noStore });
      const paidAt = cleanDate(body.paid_at) || localTodayIso(request);
      if (paidAt > localTodayIso(request)) throw new WorkspaceError('Дата полученной оплаты не может быть в будущем');
      const result = await db.prepare(
        `UPDATE invoices SET status = 'paid', paid_at = ?, updated_at = datetime('now') WHERE id = ?`,
      ).bind(paidAt, id).run();
      if (result.meta?.changes === 0) throw new WorkspaceError('Счёт не найден', 404);
      return json({ success: true, paid_at: paidAt }, { headers: noStore });
    }

    if (action === 'delete_invoice') {
      if (!id) return json({ success: false, error: 'Нужен id счёта' }, { status: 400, headers: noStore });
      const removed = await db.prepare('DELETE FROM invoices WHERE id = ?').bind(id).run();
      // Повтор удаления безопасен, но различим (DA-11).
      return json({ success: true, deleted: Number(removed.meta?.changes || 0) }, { headers: noStore });
    }

    /**
     * Массовое выставление за месяц: у абонентки счета из месяца в месяц
     * одинаковые. Клиенты, у которых счёт за этот месяц уже есть, молча
     * пропускаются — повторное нажатие не создаёт дублей.
     */
    if (action === 'issue_month') {
      const period = cleanMonth(body.period);
      if (!period) return json({ success: false, error: 'Нужен месяц в виде 2026-08' }, { status: 400, headers: noStore });

      // Берём всех активных, а не только тех, у кого заполнен чек: клиента без
      // чека надо не молча пропустить, а назвать. Иначе кнопка отвечает «у всех
      // уже есть счёт» там, где счёт просто некому было выставить.
      // Клиенты, с которыми работа началась позже этого месяца, счёт за него
      // не получают (DA-99).
      const startedBy = "(started_at IS NULL OR started_at = '' OR started_at <= date(? || '-01', '+1 month', '-1 day'))";
      const clients = await db.prepare(
        `SELECT id, retainer_amount, retainer_currency, billing_day FROM clients
         WHERE status = 'active' AND ${startedBy}`,
      ).bind(period).all<{ id: number; retainer_amount: number; retainer_currency: string; billing_day: number | null }>();
      const beforeStart = await db.prepare(`SELECT count(*) AS count FROM clients WHERE status = 'active' AND NOT ${startedBy}`)
        .bind(period).first<{ count: number }>();

      // Массовое выставление касается только абонентки. Разовая продажа
      // повторяться из месяца в месяц не может, поэтому и «уже выставлено»
      // считается по абонентке: иначе проданная в августе консультация
      // отменила бы августовский счёт этому же клиенту.
      const oneOffColumns = await hasOneOffSales(db);
      const active = clients.results || [];
      const billable = active.filter((client) => Number(client.retainer_amount) > 0);
      const withoutRetainer = active.length - billable.length;

      const [year, month] = period.split('-').map(Number);
      const statements = billable
        .map((client) => {
          const day = client.billing_day || 1;
          const issued = `${period}-${String(day).padStart(2, '0')}`;
          const due = new Date(Date.UTC(year, month - 1, day + 7)).toISOString().slice(0, 10);
          return db.prepare(
            `INSERT INTO invoices (client_id, period, amount, currency, issued_at, due_at, status${oneOffColumns ? ', kind' : ''})
             SELECT ?, ?, ?, ?, ?, ?, 'issued'${oneOffColumns ? ", 'retainer'" : ''}
             WHERE NOT EXISTS (
               SELECT 1 FROM invoices WHERE client_id = ? AND period = ? AND status != 'cancelled'
                 ${oneOffColumns ? "AND kind = 'retainer'" : ''}
             )`,
          ).bind(client.id, period, client.retainer_amount, client.retainer_currency, issued, due, client.id, period);
        });

      const results = statements.length ? await db.batch(statements) : [];
      const created = results.reduce((total, result) => total + Number(result.meta?.changes || 0), 0);
      return json({
        success: true,
        created,
        skipped: statements.length - created,
        without_retainer: withoutRetainer,
        before_start: Number(beforeStart?.count || 0),
        active_clients: active.length + Number(beforeStart?.count || 0),
      }, { headers: noStore });
    }

    if (action === 'save_expense') {
      const amount = parseMoney(body.amount);
      if (amount === null) throw new WorkspaceError('Укажите корректную сумму расхода');
      const values = [
        cleanDate(body.day) || localTodayIso(request),
        cleanText(body.category, 80),
        amount,
        cleanText(body.note, 300),
      ];
      if (id) {
        const result = await db.prepare('UPDATE finance_expenses SET day = ?, category = ?, amount = ?, note = ? WHERE id = ?')
          .bind(...values, id).run();
        if (result.meta?.changes === 0) throw new WorkspaceError('Расход не найден', 404);
      } else {
        const key = typeof body.request_key === 'string' && body.request_key.trim() ? body.request_key.trim().slice(0, 120) : '';
        const keyed = key && await hasExpenseRequestKey(db);
        if (!keyed) {
          await db.prepare("INSERT INTO finance_expenses (day, category, amount, note, currency) VALUES (?, ?, ?, ?, ?)")
            .bind(...values, ACCOUNTING_CURRENCY).run();
        } else {
          // Ключ операции пишется вместе с расходом (DA-51, миграция 0047):
          // повтор после потерянного ответа не создаёт второй расход, а тот же
          // ключ с другими данными — это ошибка, а не тихий успех.
          await db.prepare("INSERT OR IGNORE INTO finance_expenses (day, category, amount, note, currency, request_key) VALUES (?, ?, ?, ?, ?, ?)")
            .bind(...values, ACCOUNTING_CURRENCY, key).run();
          const stored = await db.prepare('SELECT day, category, amount, note FROM finance_expenses WHERE request_key = ?')
            .bind(key).first<{ day: string; category: string; amount: number; note: string }>();
          if (!stored || stored.day !== values[0] || stored.category !== values[1] || Number(stored.amount) !== values[2] || stored.note !== values[3]) {
            throw new WorkspaceError('Этот запрос уже сохранил другой расход. Обновите список и добавьте расход заново.', 409);
          }
        }
      }
      return json({ success: true }, { headers: noStore });
    }

    if (action === 'delete_expense') {
      if (!id) return json({ success: false, error: 'Нужен id расхода' }, { status: 400, headers: noStore });
      await db.prepare('DELETE FROM finance_expenses WHERE id = ?').bind(id).run();
      return json({ success: true }, { headers: noStore });
    }

    if (action === 'save_time') {
      const hours = Number(String(body.hours ?? '').replace(',', '.'));
      const roundedHours = Math.round(hours * 100) / 100;
      if (!Number.isFinite(hours) || roundedHours <= 0 || hours > 24) {
        return json({ success: false, error: 'Укажите от 0,01 до 24 часов' }, { status: 400, headers: noStore });
      }
      const values = [
        Number(body.client_id || 0) || null,
        cleanDate(body.day) || localTodayIso(request),
        roundedHours,
        cleanText(body.note, 300),
      ];
      if (id) {
        const result = await db.prepare('UPDATE time_entries SET client_id = ?, day = ?, hours = ?, note = ? WHERE id = ?')
          .bind(...values, id).run();
        if (result.meta?.changes === 0) throw new WorkspaceError('Запись времени не найдена', 404);
      } else {
        await db.prepare('INSERT INTO time_entries (client_id, day, hours, note) VALUES (?, ?, ?, ?)')
          .bind(...values).run();
      }
      return json({ success: true }, { headers: noStore });
    }

    if (action === 'delete_time') {
      if (!id) return json({ success: false, error: 'Нужен id записи' }, { status: 400, headers: noStore });
      await db.prepare('DELETE FROM time_entries WHERE id = ?').bind(id).run();
      return json({ success: true }, { headers: noStore });
    }

    if (action === 'update_rates') {
      const rates = body.rates;
      if (!rates || typeof rates !== 'object' || Array.isArray(rates)) throw new WorkspaceError('Укажите изменённые ставки');
      const updates: string[] = [], matches: string[] = [], values: number[] = [], expected: number[] = [];
      for (const [field, change] of Object.entries(rates)) {
        if ((field !== 'tax_rate' && field !== 'target_hourly_rate') || !change || typeof change !== 'object') throw new WorkspaceError('Неизвестная настройка');
        const {value, expected: previous} = change;
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || (field === 'tax_rate' && value > 100)
          || typeof previous !== 'number' || !Number.isFinite(previous) || previous < 0) throw new WorkspaceError('Некорректная ставка');
        updates.push(field + ' = ?'); matches.push(field + ' = ?'); values.push(value); expected.push(previous);
      }
      if (!updates.length) throw new WorkspaceError('Нет изменённых ставок');
      // Fixed field allowlist above; all numeric data stays bound. Preserve untouched rates and requisites.
      const [, result] = await db.batch([
        db.prepare('INSERT OR IGNORE INTO finance_settings(id) VALUES(1)'),
        db.prepare('UPDATE finance_settings SET ' + updates.join(', ') + ", updated_at=datetime('now') WHERE id=1 AND " + matches.join(' AND ')).bind(...values, ...expected),
      ]);
      if (result.meta?.changes !== 1) return json({success:false,error:'Ставка уже изменилась. Обновите значения.'},{status:409,headers:noStore});
      return json({ success: true }, { headers: noStore });
    }

    if (action === 'save_settings') {
      const taxRate = Math.max(0, Math.min(100, Number(String(body.tax_rate ?? '').replace(',', '.')) || 0));
      const hourly = cleanAmount(body.target_hourly_rate);
      await db.prepare(
        `INSERT INTO finance_settings (id, tax_rate, target_hourly_rate, main_currency, requisites, updated_at)
         VALUES (1, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(id) DO UPDATE SET
           tax_rate = excluded.tax_rate,
           target_hourly_rate = excluded.target_hourly_rate,
           main_currency = excluded.main_currency,
           requisites = excluded.requisites,
           updated_at = datetime('now')`,
      ).bind(taxRate, hourly, ACCOUNTING_CURRENCY, cleanText(body.requisites, 2000)).run();
      return json({ success: true }, { headers: noStore });
    }

    return json({ success: false, error: 'Неизвестное действие' }, { status: 400, headers: noStore });
  } catch (error) {
    if (isMissingTableError(error)) return migrationResponse();
    return json(
      { success: false, error: error instanceof Error ? error.message : 'Не удалось сохранить' },
      { status: error instanceof WorkspaceError ? error.status : /PAYMENT_|INVOICE_HAS_PAYMENTS|constraint/i.test(String(error)) ? 409 : 500, headers: noStore },
    );
  }
};
