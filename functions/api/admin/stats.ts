import { json } from '../../_lib/http';
import { CACHE_CONTROL } from '../../_lib/cache';
import { verifyAdminPassword } from '../../_lib/auth';
import { getLeadsColumns, hasLeadSoftDelete } from '../../_lib/leads';
import { isoSince, sqliteLocalModifier, timezoneOffsetFromRequest } from '../../_lib/local-day';
import {
  MIGRATION_BY_TABLE,
  isMissingSchemaError,
  missingTableFromError,
} from '../../_lib/migration-guard';
import { enforceRateLimit } from '../../_lib/rate-limit';
import type { Env } from '../../_lib/types';

const noStore = { 'Cache-Control': CACHE_CONTROL.noStore };

/**
 * Сводка собирается из независимых таблиц, и падать целиком из-за одной
 * непринятой миграции ей нельзя — иначе стартовый экран пропадает весь.
 * Но и молча рисовать ноль вместо данных нельзя тоже: ноль заявок и
 * «таблицы заявок ещё нет» для владельца выглядят одинаково. Поэтому
 * отсутствующие таблицы собираются в список и уезжают в ответ.
 */
function createSchemaGaps() {
  const tables = new Set<string>();

  const remember = (error: unknown): boolean => {
    if (!isMissingSchemaError(error)) return false;
    const table = missingTableFromError(error);
    if (table) tables.add(table);
    return true;
  };

  return {
    remember,
    /** Пропуски в схеме, сгруппированные по файлу миграции. */
    report() {
      const byMigration = new Map<string, string[]>();
      for (const table of tables) {
        const migration = MIGRATION_BY_TABLE[table] || 'неизвестную миграцию';
        byMigration.set(migration, [...(byMigration.get(migration) || []), table]);
      }
      return [...byMigration.entries()]
        .sort(([left], [right]) => left.localeCompare(right, 'en'))
        .map(([migration, missing]) => ({ migration, tables: missing.sort() }));
    },
  };
}

type SchemaGaps = ReturnType<typeof createSchemaGaps>;

async function safeAll<T>(gaps: SchemaGaps, promise: Promise<{ results?: T[] }>): Promise<T[]> {
  try {
    return (await promise).results || [];
  } catch (error) {
    if (gaps.remember(error)) return [];
    throw error;
  }
}

async function safeFirst<T>(gaps: SchemaGaps, promise: Promise<T | null>): Promise<T | null> {
  try {
    return await promise;
  } catch (error) {
    if (gaps.remember(error)) return null;
    throw error;
  }
}

// Сводка для дашборда админки: посещаемость, заявки, здоровье Meta CAPI.
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const rateLimited = await enforceRateLimit(request, 'admin');
  if (rateLimited) return rateLimited;

  if (!verifyAdminPassword(request.headers.get('X-Admin-Password') || '', env)) {
    return json({ success: false, error: 'Unauthorized' }, { status: 401, headers: noStore });
  }
  if (!env.DB) {
    return json({ success: false, error: 'База D1 не подключена (доступно только на продакшене)' }, { status: 503, headers: noStore });
  }

  try {
    const db = env.DB;
    const gaps = createSchemaGaps();
    // Заявки в корзине (миграция 0020) не учитываются в сводке дашборда.
    const activeCond = (await hasLeadSoftDelete(db)) ? 'deleted_at IS NULL' : '1=1';
    const localModifier = sqliteLocalModifier(timezoneOffsetFromRequest(request));
    // Заявка считается по последнему обращению контакта, как в «Воронке» и
    // отчёте (DA-107): повторная заявка от давнего контакта иначе не попадала
    // в «Заявки за 7 дней», хотя в отчёте месяца она есть.
    const leadColumns = await getLeadsColumns(db);
    const newLead = leadColumns.has('pipeline_stage') ? "COALESCE(pipeline_stage, 'new') = 'new'" : "status = 'new'";
    const leadTime = leadColumns.has('last_submitted_at') ? 'COALESCE(last_submitted_at, created_at)' : 'created_at';
    const [viewsDaily, uniquesDaily, topPages, viewTotals, leadCounts, recentLeads, outboxPending, capiDay] = await Promise.all([
      // просмотры по дням за 14 дней (для графика и сравнения недель)
      safeAll<{ day: string; views: number }>(gaps, db.prepare(
        `SELECT day, SUM(views) AS views FROM page_stats_daily
         WHERE day >= date('now', '-13 day') GROUP BY day ORDER BY day ASC`
      ).all()),
      // уникальные по дням за 14 дней
      safeAll<{ day: string; uniques: number }>(gaps, db.prepare(
        `SELECT day, COUNT(*) AS uniques FROM visitor_hashes_daily
         WHERE day >= date('now', '-13 day') GROUP BY day ORDER BY day ASC`
      ).all()),
      // топ страниц за 7 дней
      safeAll<{ page_path: string; views: number }>(gaps, db.prepare(
        `SELECT page_path, SUM(views) AS views FROM page_stats_daily
         WHERE day >= date('now', '-6 day') GROUP BY page_path ORDER BY views DESC LIMIT 10`
      ).all()),
      // суммы просмотров: текущие 7 дней и предыдущие 7 дней
      safeFirst<{ current: number; previous: number }>(gaps, db.prepare(
        `SELECT
           SUM(CASE WHEN day >= date('now', '-6 day') THEN views ELSE 0 END) AS current,
           SUM(CASE WHEN day < date('now', '-6 day') THEN views ELSE 0 END) AS previous
         FROM page_stats_daily WHERE day >= date('now', '-13 day')`
      ).first()),
      // заявки по статусам + за 7 дней (сутки считаются по календарю владельца)
      safeFirst<{ total: number; fresh: number; week: number }>(gaps, db.prepare(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN ${newLead} THEN 1 ELSE 0 END) AS fresh,
                SUM(CASE WHEN date(${leadTime}, ?) >= date('now', ?, '-6 day') THEN 1 ELSE 0 END) AS week
         FROM leads WHERE ${activeCond}`
      ).bind(localModifier, localModifier).first()),
      // последние заявки для дашборда
      safeAll<{ id: number; name: string; service: string; budget: string; status: string; created_at: string }>(gaps, db.prepare(
        `SELECT id, name, service, budget, status, created_at FROM leads WHERE ${activeCond} ORDER BY id DESC LIMIT 5`
      ).all()),
      // очередь недоставленных событий Meta
      safeFirst<{ pending: number }>(gaps, db.prepare(
        "SELECT COUNT(*) AS pending FROM meta_outbox WHERE status IN ('pending','retry')"
      ).first()),
      // события CAPI за сутки: отправлено/ошибки. Граница — в ISO, как и сама
      // колонка: `datetime('now', '-1 day')` отдаёт другой формат и считал
      // до 48 часов (см. isoSince).
      // По последней записи о каждом событии (DA-112): временный отказ с
      // последующей доставкой — одно доставленное событие, а не «1 + 1 отказ».
      safeFirst<{ sent: number; failed: number }>(gaps, db.prepare(
        `SELECT SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) AS sent,
                SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed
         FROM (
           SELECT status, ROW_NUMBER() OVER (
             PARTITION BY event_name, COALESCE(event_id, 'row:' || id) ORDER BY created_at DESC, id DESC
           ) AS rn
           FROM meta_capi_diagnostics WHERE created_at >= ? AND COALESCE(service,'') NOT IN ('meta_capi_test_event','meta_capi_diagnostics_health')
         ) WHERE rn = 1`
      ).bind(isoSince(1)).first()),
    ]);

    // Заявки по дням нужны графику на экране «Сегодня»: без них пришлось бы
    // сравнивать трафик и заявки на глаз по разным экранам.
    //
    // Граница — начало суток (`date(...)`), а не скользящие 13×24 часа: иначе
    // у самого левого дня учитывались только заявки после текущего времени
    // суток, и первая точка графика выглядела провалом рядом с полными
    // просмотрами за тот же день. Сравнивается сама колонка со строкой-датой:
    // `'2026-09-11 00:30:00' > '2026-09-11'`, и индекс idx_leads_created
    // остаётся в деле — `date(created_at) >= …` его бы отключил.
    const leadsDaily = await safeAll<{ day: string; leads: number }>(gaps, db.prepare(
      `SELECT date(${leadTime}, ?) AS day, COUNT(*) AS leads FROM leads
       WHERE date(${leadTime}, ?) >= date('now', ?, '-13 day') AND ${activeCond}
       GROUP BY day ORDER BY day ASC`
    ).bind(localModifier, localModifier, localModifier).all());

    const uniquesTotals = await safeFirst<{ current: number; previous: number }>(gaps, db.prepare(
      `SELECT
         SUM(CASE WHEN day >= date('now', '-6 day') THEN 1 ELSE 0 END) AS current,
         SUM(CASE WHEN day < date('now', '-6 day') THEN 1 ELSE 0 END) AS previous
       FROM visitor_hashes_daily WHERE day >= date('now', '-13 day')`
    ).first());

    return json({
      success: true,
      viewsDaily,
      uniquesDaily,
      leadsDaily,
      topPages,
      totals: {
        views7: viewTotals?.current || 0,
        views7Prev: viewTotals?.previous || 0,
        uniques7: uniquesTotals?.current || 0,
        uniques7Prev: uniquesTotals?.previous || 0,
        leadsTotal: leadCounts?.total || 0,
        leadsNew: leadCounts?.fresh || 0,
        leads7: leadCounts?.week || 0,
      },
      recentLeads,
      capi: {
        outboxPending: outboxPending?.pending || 0,
        sent24h: capiDay?.sent || 0,
        failed24h: capiDay?.failed || 0,
      },
      // Пусто в обычной жизни. Непустое означает: часть цифр выше — не ноль,
      // а «данных ещё негде взять», и интерфейс обязан сказать это словами.
      schemaGaps: gaps.report(),
    }, { headers: noStore });
  } catch (error) {
    return json({ success: false, error: error instanceof Error ? error.message : 'Failed to load stats' }, { status: 500, headers: noStore });
  }
};
