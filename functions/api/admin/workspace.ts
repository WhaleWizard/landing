import { json, readRequestText } from "../../_lib/http";
import { CACHE_CONTROL } from "../../_lib/cache";
import { verifyAdminPassword } from "../../_lib/auth";
import { enforceRateLimit } from "../../_lib/rate-limit";
import { localTodayIso } from "../../_lib/local-day";
import {
  hasWorkspace,
  readLedgerInvoices,
  workspaceMutation,
  WorkspaceError,
  WORKSPACE_MIGRATION,
} from "../../_lib/admin-workspace";
import type { Env } from "../../_lib/types";
const headers = { "Cache-Control": CACHE_CONTROL.noStore };
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const limited = await enforceRateLimit(request, "admin");
  if (limited) return limited;
  if (!verifyAdminPassword(request.headers.get("X-Admin-Password") || "", env))
    return json(
      { success: false, error: "Unauthorized" },
      { status: 401, headers },
    );
  try {
    if (!env.DB || !(await hasWorkspace(env.DB)))
      return json(
        {
          success: false,
          migrationRequired: true,
          code: 'MIGRATION_REQUIRED', table: 'client_work',
          migration: WORKSPACE_MIGRATION,
          error:
            "Для связанных проектов и оплат нужна миграция " +
            WORKSPACE_MIGRATION,
        },
        { status: 503, headers },
      );
    const db = env.DB;
    const today = localTodayIso(request);
    const [todayYear, todayMonth] = today.split('-').map(Number);
    const historySince = new Date(Date.UTC(todayYear, todayMonth - 12, 1)).toISOString().slice(0, 10);
    const [
      clients,
      work,
      invoices,
      tasks,
      resources,
      months,
      activity,
      access,
      notes,
      commonMonths,
      crmTasks,
      times,
    ] = await Promise.all([
      db
        .prepare(
          `SELECT c.id,c.lead_id,l.id AS active_lead_id,c.timezone_offset,c.name,c.company,c.status,c.needs,c.interests,c.relationship_type,
                  c.contact_method,c.contact_value,c.media_folder,c.contract_file_url,c.next_touch_at,
                  c.next_touch_text,c.scope_included,c.retainer_amount,c.retainer_currency,c.billing_day,
                  l.service AS lead_service,l.created_at AS lead_created_at,l.deal_value,l.deal_currency
           FROM clients c LEFT JOIN leads l ON l.id=c.lead_id AND l.deleted_at IS NULL ORDER BY c.name`,
        )
        .all(),
      db
        .prepare("SELECT * FROM client_work ORDER BY updated_at DESC,id DESC")
        .all(),
      readLedgerInvoices(db, historySince),
      db
        .prepare(
          "SELECT * FROM client_tasks ORDER BY done,COALESCE(due_at,'9999'),id",
        )
        .all(),
      db.prepare("SELECT * FROM client_work_resources ORDER BY id DESC").all(),
      db.prepare("SELECT * FROM client_work_months ORDER BY month DESC,work_id DESC LIMIT 1001").all(),
      db
        .prepare(
          "SELECT * FROM client_work_activity ORDER BY id DESC LIMIT 301",
        )
        .all(),
      db.prepare("SELECT * FROM client_access ORDER BY id").all(),
      db
        .prepare("SELECT * FROM client_notes ORDER BY pinned DESC,id DESC")
        .all(),
      db.prepare("SELECT * FROM client_months ORDER BY month DESC,client_id DESC LIMIT 1001").all(),
      db
        .prepare(
          // Задачи сделки из корзины в карточке клиента не показываются — то же
          // правило, что в сводке CRM (DA-09). Корзина — с миграции 0020, а
          // рабочее место требует 0044, так что колонка уже есть.
          "SELECT t.id,t.lead_id,t.title,t.kind,t.revision,t.status,t.due_at FROM crm_tasks t JOIN clients c ON c.lead_id=t.lead_id JOIN leads l ON l.id=t.lead_id AND l.deleted_at IS NULL ORDER BY t.id DESC",
        )
        .all(),
      db.prepare('SELECT * FROM time_entries WHERE day >= ? ORDER BY day DESC,id DESC LIMIT 1001').bind(historySince).all(),
    ]);
    if (!Array.isArray(months.results) || !Array.isArray(activity.results)
      || !Array.isArray(commonMonths.results) || !Array.isArray(times.results)
      || [clients, work, tasks, resources, access, notes, crmTasks].some(result => !Array.isArray(result.results))) {
      return json({ success: false, error: 'Проекты загрузились не полностью. Обновите раздел.' }, { status: 503, headers });
    }
    // One extra row distinguishes a real truncation from exactly filling the visible window.
    const truncated: string[] = [];
    if (months.results.length > 1000) truncated.push('months');
    if (activity.results.length > 300) truncated.push('activity');
    if (commonMonths.results.length > 1000) truncated.push('common.months');
    if (times.results.length > 1000) truncated.push('times');
    return json(
      {
        success: true,
        today,
        historySince,
        truncated,
        clients: clients.results,
        work: work.results,
        invoices,
        tasks: tasks.results,
        resources: resources.results,
        months: months.results.slice(0, 1000),
        activity: activity.results.slice(0, 300),
        times: times.results.slice(0, 1000),
        common: {
          access: access.results,
          notes: notes.results,
          months: commonMonths.results.slice(0, 1000),
          crmTasks: crmTasks.results,
        },
      },
      { headers },
    );
  } catch {
    return json(
      {
        success: false,
        error: "Не удалось загрузить проекты",
      },
      { status: 500, headers },
    );
  }
};
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const limited = await enforceRateLimit(request, "admin");
  if (limited) return limited;
  if (!verifyAdminPassword(request.headers.get("X-Admin-Password") || "", env))
    return json(
      { success: false, error: "Unauthorized" },
      { status: 401, headers },
    );
  const raw = await readRequestText(request, 64 * 1024);
  if (!raw.ok)
    return json(
      { success: false, error: "Слишком большой запрос" },
      { status: 413, headers },
    );
  try {
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(raw.text);
      if (!body || typeof body !== "object" || Array.isArray(body)) throw 0;
    } catch {
      return json(
        { success: false, error: "Некорректный JSON" },
        { status: 400, headers },
      );
    }
    if (!env.DB || !(await hasWorkspace(env.DB)))
      return json(
        {
          success: false,
          migrationRequired: true,
          code: 'MIGRATION_REQUIRED', table: 'client_work',
          migration: WORKSPACE_MIGRATION,
          error: "Примените миграцию " + WORKSPACE_MIGRATION,
        },
        { status: 503, headers },
      );
    return json(await workspaceMutation(env.DB, body, localTodayIso(request)), {
      headers,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const known =
      /PAYMENT_|INVOICE_HAS_PAYMENTS|WORK_CLIENT_MISMATCH|PAID_INVOICE_CLIENT_LOCKED|UNIQUE constraint/.test(
        message,
      );
    return json(
      {
        success: false,
        error: known
          ? "Запись конфликтует с текущими оплатами или связями. Обновите данные."
          : e instanceof WorkspaceError && e.status < 500 ? message : 'Не удалось сохранить изменения проекта.',
      },
      {
        status: e instanceof WorkspaceError ? e.status : known ? 409 : 500,
        headers,
      },
    );
  }
};
