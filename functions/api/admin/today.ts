import { verifyAdminPassword } from '../../_lib/auth';
import { CACHE_CONTROL } from '../../_lib/cache';
import { json } from '../../_lib/http';
import { enforceRateLimit } from '../../_lib/rate-limit';
import { pageLockLabel, readPageLockSnapshot } from '../../_lib/page-locks';
import { localTodayIsoFromOffset, sqliteLocalModifier } from '../../_lib/local-day';
import type { Env } from '../../_lib/types';

const noStore = { 'Cache-Control': CACHE_CONTROL.noStore };

type AttentionLevel = 'critical' | 'attention' | 'info';

type Destination = 'leads' | 'articles' | 'health' | 'meta' | 'content' | 'planner' | 'attribution' | 'access';

type TodayItem = {
  id: string;
  title: string;
  detail: string;
  count: number;
  level: AttentionLevel;
  destination: Destination;
};

/** Конкретное дело с именем и сроком, а не просто счётчик. */
type FocusItem = {
  id: string;
  leadId?: number;
  kind: 'lead_overdue' | 'lead_new' | 'task_overdue' | 'task_today' | 'planner_task';
  title: string;
  subtitle: string;
  when: string | null;
  destination: Destination;
};

const FOCUS_LIMIT_PER_KIND = 5;

function leadTitle(row: { name?: string; email?: string; phone?: string; telegram_username?: string }): string {
  const name = String(row.name || '').trim();
  if (name) return name;
  const contact = String(row.email || row.phone || row.telegram_username || '').trim();
  return contact || 'Без имени';
}

interface PlannerTask {
  id: string;
  text: string;
  done: boolean;
}

/**
 * План на сегодня. Неделя хранится одним JSON, поэтому строка читается
 * целиком, а нужный день достаётся в коде. Возвращаются все задачи дня,
 * а не только невыполненные: экран «Сегодня» показывает их списком с
 * отметками, а не просто счётчиком.
 */
async function plannerToday(db: D1Database, timezoneOffsetMinutes = 0): Promise<{
  tasks: PlannerTask[];
  notes: Array<{ id: string; text: string }>;
  done: number;
  total: number;
  weekStart: string;
  dayIndex: number;
  streak: number;
} | null> {
  // День берётся по календарю владельца, а не по UTC.
  //
  // Планер — про собственные дни человека, и в браузере он считает их местным
  // календарём. Сервер считал по UTC, и в сдвинутом часовом поясе ночью день
  // расходился: стартовый экран показывал план вчерашнего дня, а отметка
  // задачи с него уходила не в тот день недели. `getTimezoneOffset()` в JS
  // равен «UTC минус местное», поэтому знак здесь обратный.
  const now = new Date(Date.now() - timezoneOffsetMinutes * 60_000);
  // В планере неделя начинается с понедельника, а getUTCDay() — с воскресенья.
  const weekdayIndex = (now.getUTCDay() + 6) % 7;
  const monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - weekdayIndex));
  const weekStart = monday.toISOString().slice(0, 10);

  const row = await db.prepare('SELECT data_json FROM planner_weeks WHERE week_start = ?')
    .bind(weekStart)
    .first<{ data_json: string }>();

  // Недели ещё нет — это не ошибка: план на сегодня просто пустой, и его
  // можно завести прямо с этого экрана.
  const streak = await plannerStreak(db, weekStart, weekdayIndex);
  const empty = {
    tasks: [] as PlannerTask[],
    notes: [] as Array<{ id: string; text: string }>,
    done: 0,
    total: 0,
    weekStart,
    dayIndex: weekdayIndex,
    streak,
  };
  if (!row?.data_json) return empty;

  let parsed: {
    days?: Array<{
      tasks?: Array<{ id?: string; text?: string; done?: boolean }>;
      notes?: Array<{ id?: string; text?: string }>;
    }>;
  };
  try {
    parsed = JSON.parse(row.data_json);
  } catch {
    return empty;
  }

  const tasks = (parsed.days?.[weekdayIndex]?.tasks || [])
    .filter((task) => String(task?.text || '').trim())
    .slice(0, 30)
    .map((task, index) => ({
      id: String(task?.id || `task-${index}`),
      text: String(task?.text || '').slice(0, 300),
      done: Boolean(task?.done),
    }));

  const notes = (parsed.days?.[weekdayIndex]?.notes || [])
    .filter((note) => String(note?.text || '').trim())
    .slice(0, 10)
    .map((note, index) => ({
      id: String(note?.id || `note-${index}`),
      text: String(note?.text || '').slice(0, 500),
    }));

  return {
    tasks,
    notes,
    done: tasks.filter((task) => task.done).length,
    total: tasks.length,
    weekStart,
    dayIndex: weekdayIndex,
    streak,
  };
}

/**
 * Стрик выполнения плана — сколько дней подряд план закрывался полностью.
 *
 * Правила намеренно щадящие: день без единой задачи не считается провалом
 * (нельзя провалить план, который не составлял) — он просто пропускается.
 * Сегодняшний день тоже не обрывает стрик, пока не кончился: если он ещё
 * не закрыт, отсчёт начинается со вчерашнего. Обрывает только день, в
 * котором задачи были и остались невыполненными.
 */
async function plannerStreak(db: D1Database, weekStart: string, todayIndex: number): Promise<number> {
  const rows = await db
    .prepare('SELECT week_start, data_json FROM planner_weeks WHERE week_start <= ? ORDER BY week_start DESC LIMIT 8')
    .bind(weekStart)
    .all<{ week_start: string; data_json: string }>();

  // День → сколько задач было и сколько закрыто.
  const byDay = new Map<string, { total: number; done: number }>();
  for (const row of rows.results || []) {
    let parsed: { days?: Array<{ tasks?: Array<{ text?: string; done?: boolean }> }> };
    try {
      parsed = JSON.parse(row.data_json);
    } catch {
      continue;
    }
    const monday = new Date(`${row.week_start}T00:00:00Z`);
    if (Number.isNaN(monday.getTime())) continue;
    for (let index = 0; index < 7; index += 1) {
      const tasks = (parsed.days?.[index]?.tasks || []).filter((task) => String(task?.text || '').trim());
      if (!tasks.length) continue;
      const day = new Date(monday.getTime() + index * 86_400_000).toISOString().slice(0, 10);
      byDay.set(day, { total: tasks.length, done: tasks.filter((task) => task.done).length });
    }
  }

  const startOfToday = new Date(`${weekStart}T00:00:00Z`).getTime() + todayIndex * 86_400_000;
  let streak = 0;
  for (let back = 0; back < 45; back += 1) {
    const day = new Date(startOfToday - back * 86_400_000).toISOString().slice(0, 10);
    const stats = byDay.get(day);
    if (!stats) continue;                       // в этот день плана не было — пропускаем
    if (stats.done >= stats.total) {
      streak += 1;
      continue;
    }
    if (back === 0) continue;                   // сегодня ещё не кончилось
    break;                                      // план этого дня остался незакрытым
  }
  return streak;
}

/**
 * Три источника, которые принесли больше всего заявок за 30 дней.
 * Цена лида появляется только там, где расход по этому источнику введён
 * вручную и в одной валюте: курсов в системе нет, складывать разные валюты
 * нельзя, а выдумывать расход — тем более.
 */
async function topSources(db: D1Database, schema: SchemaCache, timezoneOffset = 0): Promise<Array<{
  source: string;
  leads: number;
  spend: number | null;
  currency: string;
  costPerLead: number | null;
}>> {
  if (!(await schema.tableExists('leads'))) return [];
  const [hasUtm, hasCreatedAt, hasLastSubmittedAt, hasSoftDelete] = await Promise.all([
    schema.columnExists('leads', 'utm_source'),
    schema.columnExists('leads', 'created_at'),
    schema.columnExists('leads', 'last_submitted_at'),
    schema.columnExists('leads', 'deleted_at'),
  ]);
  if (!hasUtm || !hasCreatedAt) return [];

  const localModifier = sqliteLocalModifier(timezoneOffset);
  const leadTime = hasLastSubmittedAt ? 'COALESCE(last_submitted_at, created_at)' : 'created_at';
  const rows = await db.prepare(
    // Источник без учёта регистра (DA-84): «Meta» и «meta» — один источник,
    // и общий расход делится на все его заявки, а не показывается дважды.
    `SELECT LOWER(COALESCE(NULLIF(TRIM(utm_source), ''), '')) AS source, COUNT(*) AS leads
     FROM leads
     WHERE date(${leadTime}, ?1) BETWEEN date('now', ?1, '-29 day') AND date('now', ?1)${hasSoftDelete ? ' AND deleted_at IS NULL' : ''}
     GROUP BY source ORDER BY leads DESC, source ASC LIMIT 3`,
  ).bind(localModifier).all<{ source: string; leads: number }>();

  const sources = rows.results || [];
  if (!sources.length) return [];

  const spendBySource = new Map<string, { amount: number; currencies: Set<string> }>();
  if (await schema.tableExists('ad_spend')) {
    const spend = await db.prepare(
      `SELECT source, currency, SUM(amount) AS amount FROM ad_spend
       WHERE day BETWEEN date('now', ?1, '-29 day') AND date('now', ?1) GROUP BY source, currency`,
    ).bind(localModifier).all<{ source: string; currency: string; amount: number }>();
    for (const row of spend.results || []) {
      const key = String(row.source || '').trim().toLowerCase();
      const entry = spendBySource.get(key) || { amount: 0, currencies: new Set<string>() };
      entry.amount += Number(row.amount) || 0;
      entry.currencies.add(row.currency);
      spendBySource.set(key, entry);
    }
  }

  return sources.map((row) => {
    const spend = spendBySource.get(String(row.source || '').trim().toLowerCase());
    const currency = spend && spend.currencies.size === 1 ? [...spend.currencies][0] : '';
    return {
      source: row.source || 'без метки',
      leads: row.leads,
      spend: currency ? spend!.amount : null,
      currency,
      costPerLead: currency && row.leads > 0 ? spend!.amount / row.leads : null,
    };
  });
}

/**
 * Схема спрашивается один раз за запрос.
 *
 * Экран «Сегодня» собирается из десятка независимых источников, и каждый
 * проверяет свои таблицы и колонки. Без памяти это давало 24 служебных запроса
 * на одно открытие стартового экрана админки — причём двенадцать `PRAGMA
 * table_info(leads)` подряд, то есть один и тот же ответ двенадцать раз.
 *
 * Кэш живёт ровно на время запроса: схема внутри одного ответа измениться
 * не может, а между запросами по-прежнему перечитывается — миграцию будет
 * видно сразу.
 */
function createSchemaCache(db: D1Database) {
  const tables = new Map<string, Promise<boolean>>();
  const columns = new Map<string, Promise<Set<string>>>();

  return {
    tableExists(table: string): Promise<boolean> {
      if (!tables.has(table)) {
        tables.set(table, db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?")
          .bind(table)
          .first<{ name: string }>()
          .then((row) => Boolean(row?.name)));
      }
      return tables.get(table)!;
    },
    async columnExists(table: string, column: string): Promise<boolean> {
      if (!columns.has(table)) {
        columns.set(table, db.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>()
          .then((rows) => new Set((rows.results || []).map((row) => String(row.name || '')))));
      }
      return (await columns.get(table)!).has(column);
    },
  };
}

type SchemaCache = ReturnType<typeof createSchemaCache>;

function pushItem(items: TodayItem[], item: TodayItem): void {
  if (item.count > 0) items.push(item);
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const rateLimited = await enforceRateLimit(request, 'admin');
  if (rateLimited) return rateLimited;

  if (!verifyAdminPassword(request.headers.get('X-Admin-Password') || '', env)) {
    return json({ success: false, error: 'Unauthorized' }, { status: 401, headers: noStore });
  }
  if (!env.DB) {
    return json({
      success: false,
      error: 'База D1 не подключена. Экран «Сегодня» получает рабочие данные только в Cloudflare.',
      localOnly: true,
    }, { status: 503, headers: noStore });
  }

  // Часовой пояс владельца — как в crm-leads: день планера на стартовом экране
  // должен совпадать с тем, который показывает сам планер в браузере.
  const rawOffset = Number(new URL(request.url).searchParams.get('timezone_offset'));
  const timezoneOffset = Number.isFinite(rawOffset) && Math.abs(rawOffset) <= 840 ? Math.trunc(rawOffset) : 0;

  try {
    const db = env.DB;
    const schema = createSchemaCache(db);
    const items: TodayItem[] = [];
    const focus: FocusItem[] = [];
    const hasLeads = await schema.tableExists('leads');
    const hasArticles = await schema.tableExists('articles');
    const hasOutbox = await schema.tableExists('meta_outbox');
    const hasSections = await schema.tableExists('site_sections');
    const hasTasks = await schema.tableExists('crm_tasks');
    const hasPlanner = await schema.tableExists('planner_weeks');

    let newLeads = 0;
    let overdueActions = 0;
    let telegramMissing = 0;
    let drafts = 0;
    let planned = 0;
    let outboxPending = 0;
    let outboxRetry = 0;
    let outboxDead = 0;
    let contentDrafts = 0;
    // null — география недоступна, [] — нет обращений за период.
    let countries: { country: string; leads: number }[] | null = null;

    if (hasLeads) {
      const [hasPipelineStage, hasNextAction, hasLastSubmittedAt, hasStatus, hasTelegramDelivered, hasCreatedAt, hasSoftDelete, hasNextActionText] = await Promise.all([
        schema.columnExists('leads', 'pipeline_stage'),
        schema.columnExists('leads', 'next_action_at'),
        schema.columnExists('leads', 'last_submitted_at'),
        schema.columnExists('leads', 'status'),
        schema.columnExists('leads', 'telegram_delivered'),
        schema.columnExists('leads', 'created_at'),
        schema.columnExists('leads', 'deleted_at'),
        schema.columnExists('leads', 'next_action_text'),
      ]);
      // Заявки в корзине (миграция 0020) не попадают в сводку дня.
      const activeCond = hasSoftDelete ? 'deleted_at IS NULL' : '1=1';
      const newLeadPredicate = hasPipelineStage
        ? "COALESCE(pipeline_stage, 'new') = 'new'"
        : hasStatus ? "status = 'new'" : '0';
      const leadTime = hasLastSubmittedAt && hasCreatedAt
        ? 'COALESCE(last_submitted_at, created_at)'
        : hasCreatedAt ? 'created_at' : 'NULL';
      const missingTelegramPredicate = hasTelegramDelivered && hasCreatedAt
        ? `telegram_delivered<>1 AND datetime(${leadTime}) >= datetime('now', '-7 day')`
        : '0';
      const leadSummary = await db.prepare(
        `SELECT
           SUM(CASE WHEN ${newLeadPredicate} THEN 1 ELSE 0 END) AS fresh,
           SUM(CASE WHEN ${missingTelegramPredicate} THEN 1 ELSE 0 END) AS telegram_missing
         FROM leads WHERE ${activeCond}`,
      ).first<{ fresh: number; telegram_missing: number }>();
      newLeads = Number(leadSummary?.fresh || 0);
      telegramMissing = Number(leadSummary?.telegram_missing || 0);

      // Та же дата обращения и корзина, что у источников. В браузер уходит
      // только группировка по сохранённой стране сети, без контактов и IP.
      if (hasCreatedAt && await schema.columnExists('leads', 'country')) {
        const modifier = sqliteLocalModifier(timezoneOffset);
        try {
          const result = await db.prepare(
            `SELECT CASE WHEN UPPER(TRIM(country)) GLOB '[A-Z][A-Z]' AND UPPER(TRIM(country)) <> 'XX'
                     THEN UPPER(TRIM(country)) ELSE '' END AS country,
                    COUNT(*) AS leads
             FROM leads
             WHERE ${activeCond}
               AND date(${leadTime}, ?1) BETWEEN date('now', ?1, '-29 day') AND date('now', ?1)
             GROUP BY 1 ORDER BY leads DESC, 1 ASC`,
          ).bind(modifier).all<{ country: string; leads: number }>();
          countries = result.results ?? null;
        } catch {
          // Недоступная разбивка по странам не блокирует план и действия по сделкам.
        }
      }

      if (hasNextAction) {
        const terminalFilter = hasPipelineStage
          ? "AND COALESCE(pipeline_stage, '') NOT IN ('won', 'lost', 'archived')"
          : '';
        const overdue = await db.prepare(
          `SELECT COUNT(*) AS count FROM leads
           WHERE next_action_at IS NOT NULL
             AND next_action_at != ''
             AND datetime(next_action_at) < datetime('now')
             AND ${activeCond}
             ${terminalFilter}`,
        ).first<{ count: number }>();
        overdueActions = Number(overdue?.count || 0);
      }

      // Имена и сроки вместо голых счётчиков: по такому списку сразу видно,
      // кому именно писать, и не нужно открывать CRM ради выяснения.
      if (hasNextAction) {
        const terminalFilter = hasPipelineStage
          ? "AND COALESCE(pipeline_stage, '') NOT IN ('won', 'lost', 'archived')"
          : '';
        const rows = await db.prepare(
          `SELECT id, name, email, phone, telegram_username, service, next_action_at
             ${hasNextActionText ? ', next_action_text' : ''}
           FROM leads
           WHERE next_action_at IS NOT NULL AND next_action_at != ''
             AND datetime(next_action_at) < datetime('now')
             AND ${activeCond} ${terminalFilter}
           ORDER BY datetime(next_action_at) ASC LIMIT ${FOCUS_LIMIT_PER_KIND}`,
        ).all<{
          id: number; name: string; email: string; phone: string; telegram_username: string;
          service: string; next_action_at: string; next_action_text?: string;
        }>();
        for (const row of rows.results || []) {
          focus.push({
            id: `lead-overdue-${row.id}`,
            leadId: row.id,
            kind: 'lead_overdue',
            title: leadTitle(row),
            subtitle: String(row.next_action_text || '').trim() || row.service || 'Следующий шаг просрочен',
            when: row.next_action_at,
            destination: 'leads',
          });
        }
      }

      if (hasCreatedAt) {
        // Сначала те, кто ждёт ответа дольше всех: отбор совпадает с итоговым
        // порядком фокуса (по `when` по возрастанию), как у просроченных шагов
        // и задач. С `DESC` в пять мест попадали самые свежие заявки, а те,
        // что ждут третий день, выпадали из списка, хотя счётчик их учитывал.
        const rows = await db.prepare(
          `SELECT id, name, email, phone, telegram_username, service, ${leadTime} AS at
           FROM leads
           WHERE ${newLeadPredicate} AND ${activeCond}
           ORDER BY datetime(${leadTime}) ASC LIMIT ${FOCUS_LIMIT_PER_KIND}`,
        ).all<{ id: number; name: string; email: string; phone: string; telegram_username: string; service: string; at: string }>();
        for (const row of rows.results || []) {
          focus.push({
            id: `lead-new-${row.id}`,
            leadId: row.id,
            kind: 'lead_new',
            title: leadTitle(row),
            subtitle: row.service ? `Новая заявка · ${row.service}` : 'Новая заявка',
            when: row.at,
            destination: 'leads',
          });
        }
      }

      pushItem(items, {
        id: 'new-leads',
        title: 'Новые заявки ждут ответа',
        detail: 'Откройте очередь и зафиксируйте следующий шаг по каждой заявке.',
        count: newLeads,
        level: newLeads >= 5 ? 'critical' : 'attention',
        destination: 'leads',
      });
      pushItem(items, {
        id: 'overdue-actions',
        title: 'Просрочены следующие действия',
        detail: 'Контакты, которым уже пора написать или позвонить.',
        count: overdueActions,
        level: 'critical',
        destination: 'leads',
      });
      pushItem(items, {
        id: 'telegram-missing',
        title: 'Нет подтверждения Telegram',
        detail: 'Проверьте доставку уведомлений по заявкам за последние 7 дней.',
        count: telegramMissing,
        level: 'attention',
        destination: 'health',
      });
    }

    if (hasArticles) {
      const hasStatus = await schema.columnExists('articles', 'status');
      const hasPublishedAt = await schema.columnExists('articles', 'published_at');
      if (hasStatus) {
        const row = await db.prepare("SELECT COUNT(*) AS count FROM articles WHERE status='draft'")
          .first<{ count: number }>();
        drafts = Number(row?.count || 0);
      }
      if (hasPublishedAt) {
        // Черновик с датой выхода не выйдет сам (DA-108): запланированы
        // только статьи в публикуемом статусе с будущей датой.
        const row = await db.prepare(
          `SELECT COUNT(*) AS count FROM articles WHERE published_at IS NOT NULL AND datetime(published_at) > datetime('now')${hasStatus ? " AND COALESCE(status, '') <> 'draft'" : ''}`,
        ).first<{ count: number }>();
        planned = Number(row?.count || 0);
      }
      pushItem(items, {
        id: 'content-drafts',
        title: 'Черновики контента',
        detail: 'Материалы сохранены, но ещё не опубликованы.',
        count: drafts,
        level: 'info',
        destination: 'articles',
      });
      pushItem(items, {
        id: 'scheduled-content',
        title: 'Публикации запланированы',
        detail: 'Проверьте дату и финальный вид материалов до автоматической публикации.',
        count: planned,
        level: 'info',
        destination: 'articles',
      });
    }

    if (hasOutbox && await schema.columnExists('meta_outbox', 'status')) {
      const outbox = await db.prepare(
        `SELECT
           SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END) AS pending,
           SUM(CASE WHEN status='retry' THEN 1 ELSE 0 END) AS retry,
           SUM(CASE WHEN status='dead_letter' THEN 1 ELSE 0 END) AS dead
         FROM meta_outbox`,
      ).first<{ pending: number; retry: number; dead: number }>();
      outboxPending = Number(outbox?.pending || 0);
      outboxRetry = Number(outbox?.retry || 0);
      outboxDead = Number(outbox?.dead || 0);

      pushItem(items, {
        id: 'outbox-retry',
        title: 'Meta-события ожидают повтора',
        detail: 'События сохранены в очереди и будут отправлены повторно.',
        count: outboxPending + outboxRetry,
        level: outboxRetry > 0 ? 'attention' : 'info',
        destination: 'meta',
      });
      pushItem(items, {
        id: 'outbox-dead',
        title: 'Meta-события остановлены',
        detail: 'Исчерпаны попытки или Meta вернула постоянную ошибку — нужна диагностика.',
        count: outboxDead,
        level: 'critical',
        destination: 'meta',
      });
    }

    if (hasSections && await schema.columnExists('site_sections', 'status')) {
      const row = await db.prepare("SELECT COUNT(*) AS count FROM site_sections WHERE status='draft'")
        .first<{ count: number }>();
      contentDrafts = Number(row?.count || 0);
      pushItem(items, {
        id: 'site-copy-drafts',
        title: 'Изменения сайта не опубликованы',
        detail: 'Проверьте тексты в desktop/mobile preview и опубликуйте готовые версии.',
        count: contentDrafts,
        level: 'info',
        destination: 'content',
      });
    }

    let tasksOpen = 0;
    let tasksOverdue = 0;
    let tasksToday = 0;
    if (hasTasks && hasLeads) {
      const activeCond = (await schema.columnExists('leads', 'deleted_at')) ? 'l.deleted_at IS NULL' : '1=1';
      // «Сегодня» у задачи — по дню владельца, а не по Гринвичу: до пяти утра
      // по местному времени задачи на сегодня иначе числились завтрашними.
      const localModifier = sqliteLocalModifier(timezoneOffset);
      const localToday = localTodayIsoFromOffset(timezoneOffset);
      const counters = await db.prepare(
        `SELECT
           SUM(CASE WHEN t.status = 'open' THEN 1 ELSE 0 END) AS open,
           SUM(CASE WHEN t.status = 'open' AND t.due_at IS NOT NULL AND datetime(t.due_at) < datetime('now') THEN 1 ELSE 0 END) AS overdue,
           SUM(CASE WHEN t.status = 'open' AND t.due_at IS NOT NULL AND date(t.due_at, ?1) = ?2 THEN 1 ELSE 0 END) AS today
         FROM crm_tasks t INNER JOIN leads l ON l.id = t.lead_id
         WHERE ${activeCond}`,
      ).bind(localModifier, localToday).first<{ open: number; overdue: number; today: number }>();
      tasksOpen = Number(counters?.open || 0);
      tasksOverdue = Number(counters?.overdue || 0);
      tasksToday = Number(counters?.today || 0);

      const rows = await db.prepare(
        `SELECT t.id, t.title, t.due_at, t.lead_id, l.name, l.email, l.phone, l.telegram_username
         FROM crm_tasks t INNER JOIN leads l ON l.id = t.lead_id
         WHERE t.status = 'open' AND t.due_at IS NOT NULL
           AND date(t.due_at, ?1) <= ?2 AND ${activeCond}
         ORDER BY datetime(t.due_at) ASC LIMIT ${FOCUS_LIMIT_PER_KIND * 2}`,
      ).bind(localModifier, localToday).all<{ id: number; lead_id: number; title: string; due_at: string; name: string; email: string; phone: string; telegram_username: string }>();
      for (const row of rows.results || []) {
        const overdue = new Date(row.due_at).getTime() < Date.now();
        focus.push({
          id: `task-${row.id}`,
          leadId: row.lead_id,
          kind: overdue ? 'task_overdue' : 'task_today',
          title: String(row.title || 'Задача').slice(0, 200),
          subtitle: `Задача по сделке · ${leadTitle(row)}`,
          when: row.due_at,
          destination: 'leads',
        });
      }

      pushItem(items, {
        id: 'crm-tasks-overdue',
        title: 'Просроченные задачи',
        detail: 'Задачи по сделкам, срок которых уже прошёл.',
        count: tasksOverdue,
        level: 'critical',
        destination: 'leads',
      });
    }

    // Закрытая заглушкой страница — это выключенный кусок сайта. Про него
    // легко забыть: в админке всё выглядит рабочим, а посетитель видит 503.
    try {
      const snapshot = await readPageLockSnapshot(env);
      if (snapshot.locks.length > 0) {
        const oldestDays = snapshot.locks.reduce((max, lock) => {
          if (!lock.lockedAt) return max;
          const started = Date.parse(`${lock.lockedAt.replace(' ', 'T')}Z`);
          if (!Number.isFinite(started)) return max;
          return Math.max(max, Math.floor((Date.now() - started) / 86400000));
        }, 0);
        pushItem(items, {
          id: 'page-locks',
          title: 'Страницы закрыты заглушкой',
          detail: `${snapshot.locks.map((lock) => pageLockLabel(lock.path)).join(', ')}. `
            + (oldestDays >= 7 ? `Самая давняя закрыта ${oldestDays} дней назад. ` : '')
            + 'Пока страница закрыта, она не индексируется и не годится под рекламу.',
          count: snapshot.locks.length,
          level: oldestDays >= 7 ? 'critical' : 'attention',
          destination: 'access',
        });
      }
    } catch {
      // Раздел «Сегодня» собирается из независимых источников: доступ к
      // страницам не должен ронять стартовый экран целиком.
    }

    // План на сегодня показывается отдельным списком с отметками, поэтому
    // в «Фокус дня» он больше не дублируется.
    const planner = hasPlanner ? await plannerToday(db, timezoneOffset) : null;
    const sources = await topSources(db, schema, timezoneOffset);

    const priority = { critical: 0, attention: 1, info: 2 } as const;
    items.sort((a, b) => priority[a.level] - priority[b.level] || b.count - a.count);

    // Порядок фокуса: сначала то, что уже горит, потом сегодняшнее, потом новое.
    const focusRank = { lead_overdue: 0, task_overdue: 1, task_today: 2, lead_new: 3, planner_task: 4 } as const;
    focus.sort((a, b) => focusRank[a.kind] - focusRank[b.kind]
      || (a.when || '').localeCompare(b.when || ''));

    return json({
      success: true,
      generatedAt: new Date().toISOString(),
      items,
      focus,
      planner,
      sources,
      countries,
      health: {
        outboxPending,
        outboxRetry,
        outboxDead,
        telegramMissing,
      },
      summary: {
        tasksOpen,
        tasksOverdue,
        tasksToday,
        newLeads,
        overdueActions,
        telegramMissing,
        drafts,
        planned,
        outboxPending,
        outboxRetry,
        outboxDead,
        contentDrafts,
      },
    }, { headers: noStore });
  } catch (error) {
    return json({
      success: false,
      error: error instanceof Error ? error.message : 'Не удалось собрать рабочую сводку',
    }, { status: 500, headers: noStore });
  }
};
