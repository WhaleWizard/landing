import { verifyDebugSecret } from '../_lib/auth';
import { CACHE_CONTROL } from '../_lib/cache';
import { json, readCappedJsonBody } from '../_lib/http';
import { isMissingSchemaError, migrationRequiredResponse } from '../_lib/migration-guard';
import { enforceRateLimit } from '../_lib/rate-limit';
import { collectIndexableInventory, runCronBackgroundGoogleMaintenance, runDailyIndexingPipeline } from '../_lib/seo-indexing';
import { runEditorialAutopilotCycle } from '../_lib/editorial-autopilot';
import type { Env } from '../_lib/types';

const noStore = { 'Cache-Control': CACHE_CONTROL.noStore };

/**
 * Автоматический прогон индексации в конце дня (вызывается по расписанию
 * из внешнего Cloudflare Worker `meta-outbox-cron` с секретом `x-meta-debug-secret`).
 *
 * Проверяет расписание в часовом поясе Ташкента (Asia/Tashkent), берёт только
 * сегодняшние и ещё не отправленные страницы в рамках дневного лимита без спама
 * и гарантирует запуск не чаще одного раза в сутки.
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const rateLimited = await enforceRateLimit(request, 'admin');
  if (rateLimited) return rateLimited;

  const provided = request.headers.get('x-meta-debug-secret') || undefined;
  if (!verifyDebugSecret(provided, env)) {
    return json(
      { success: false, error: 'META_CAPI_DEBUG_SECRET is required and must match x-meta-debug-secret' },
      { status: 403, headers: noStore },
    );
  }

  if (!env.DB) {
    return json({ success: false, error: 'D1 (DB) не подключена' }, { status: 503, headers: noStore });
  }

  const rawBody = await readCappedJsonBody(request).catch(() => null);
  const body = (rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)
    ? rawBody
    : null) as { force?: boolean } | null;

  try {
    const result = await runDailyIndexingPipeline(env, env.DB, {
      triggerSource: 'cron',
      request,
      waitUntil,
      force: Boolean(body?.force),
    });
    let maintenance: {
      ran: boolean;
      checkedCount: number;
      indexedNow: number;
      summary?: string;
    } | null = null;
    if (!result.executed && (result.reason === 'before_schedule' || result.reason === 'already_ran_today')) {
      maintenance = await runCronBackgroundGoogleMaintenance(env, env.DB, {
        reason: result.reason,
        request,
        waitUntil,
      }).catch(() => null);
    }
    let autopilotSummary: string | null = null;
    // Sending a sitemap (even force=true) is not a Google URL inspection.
    // Preserve the previous editorial decision until an actual inspection succeeded.
    if (maintenance?.ran && maintenance.checkedCount > 0 && result.reason === 'already_ran_today') {
      try {
        const freshInventory = await collectIndexableInventory(env, request, waitUntil);
        const cycle = await runEditorialAutopilotCycle(env, env.DB, freshInventory.items, freshInventory.allArticles, {
          triggerSource: 'cron',
          applySchedule: false,
          waitUntil,
        });
        if (cycle.rescheduledCount > 0) {
          autopilotSummary = cycle.summary;
        }
      } catch {
        // Автопилот не должен срывать основной cron-прогон индексации
      }
    }
    const heartbeatParts = [result.summary];
    if (maintenance?.ran && maintenance.summary) heartbeatParts.push(maintenance.summary);
    if (autopilotSummary) heartbeatParts.push(autopilotSummary);
    const heartbeatSummary = heartbeatParts.join(' · ');
    const kvPut = env.META_CAPI_DIAGNOSTICS?.put(
      'seo:indexing_cron_heartbeat',
      JSON.stringify({
        at: new Date().toISOString(),
        day: result.day,
        executed: result.executed,
        reason: result.reason || null,
        summary: heartbeatSummary,
        autoHealedCount: maintenance?.ran ? maintenance.checkedCount : 0,
      }),
      { expirationTtl: 7 * 86_400 },
    ).catch(() => undefined);
    if (kvPut) waitUntil(kvPut);
    return json({ success: true, ...result, ...(maintenance?.ran ? { maintenance } : {}) }, { headers: noStore });
  } catch (error) {
    if (isMissingSchemaError(error)) {
      return migrationRequiredResponse(
        error,
        '0049_seo_indexing.sql',
        'до неё автоматическая индексация в конце дня не может сохранить расписание и журнал.',
      );
    }
    return json(
      {
        success: false,
        error: error instanceof Error ? error.message : 'seo-indexing-run failed',
      },
      { status: 500, headers: noStore },
    );
  }
};
