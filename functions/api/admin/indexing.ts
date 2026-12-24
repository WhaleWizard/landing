import { verifyAdminPassword } from '../../_lib/auth';
import { CACHE_CONTROL } from '../../_lib/cache';
import { json, readCappedJsonBody } from '../../_lib/http';
import { isMissingSchemaError, migrationRequiredResponse } from '../../_lib/migration-guard';
import { enforceRateLimit } from '../../_lib/rate-limit';
import {
  DEFAULT_INDEXNOW_KEY,
  collectIndexableInventory,
  computeArticleInboundLinks,
  enrichInventoryDiagnostics,
  extractGoogleServiceAccountEmail,
  fetchGscSitemapsStatus,
  inspectGoogleUrls,
  persistGoogleInspectionResults,
  persistUrlChannelResults,
  readIndexingSettings,
  readRecentIndexingRuns,
  recordIndexingRun,
  refreshSitemapCaches,
  runDailyIndexingPipeline,
  saveIndexingSettings,
  selectPrioritizedPendingUrls,
  selectUrlsForGoogleInspection,
  submitGscSitemap,
  submitToBingWebmaster,
  submitToIndexNow,
  submitToYandexWebmaster,
  tashkentClock,
  triggerStaticRebuild,
  type GscSitemapSummary,
  type InventoryUrlItem,
} from '../../_lib/seo-indexing';
import { getArticlePath } from '../../_lib/seo';
import {
  AUTOPILOT_MIGRATION,
  buildAutopilotReschedulePlan,
  buildEditorialAutopilotSnapshot,
  evaluateEditorialAutopilot,
  inspectActiveQueueReadiness,
  readAutopilotSettingsSafe,
  runEditorialAutopilotCycle,
  saveAutopilotSettings,
} from '../../_lib/editorial-autopilot';
import type { Env } from '../../_lib/types';

const noStore = { 'Cache-Control': CACHE_CONTROL.noStore };

interface IndexingPostBody {
  action?: string;
  settings?: Record<string, unknown>;
  autopilot?: Record<string, unknown>;
  urls?: unknown;
  limit?: unknown;
  force?: unknown;
  mode?: unknown;
}

function dbMissingResponse(): Response {
  return json(
    { success: false, error: 'База данных D1 (DB) не подключена.' },
    { status: 503, headers: noStore },
  );
}

function indexingMigrationResponse(error: unknown): Response {
  return migrationRequiredResponse(
    error,
    '0049_seo_indexing.sql',
    'до неё раздел «Индексация и Sitemap» не может хранить настройки автоотправки, статусы URL и журнал уведомлений.',
  );
}

function parseUrlSelection(raw: unknown, items: InventoryUrlItem[], maxCount: number): InventoryUrlItem[] {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  const byUrl = new Map<string, InventoryUrlItem>();
  for (const item of items) {
    byUrl.set(item.url, item);
    byUrl.set(item.path, item);
  }
  const picked: InventoryUrlItem[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (typeof entry !== 'string') continue;
    const matched = byUrl.get(entry.trim());
    if (!matched || seen.has(matched.url)) continue;
    seen.add(matched.url);
    picked.push(matched);
    if (picked.length >= maxCount) break;
  }
  return picked;
}

function pathsForCachePurge(items: InventoryUrlItem[]): string[] {
  return items.filter((item) => item.kind !== 'static').map((item) => item.path).slice(0, 19);
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  if (!verifyAdminPassword(request.headers.get('X-Admin-Password') || '', env)) {
    return json({ success: false, error: 'Unauthorized' }, { status: 401, headers: noStore });
  }
  const rateLimited = await enforceRateLimit(request, 'admin');
  if (rateLimited) return rateLimited;
  if (!env.DB) return dbMissingResponse();

  const includeGsc = new URL(request.url).searchParams.get('gsc') !== '0';

  try {
    const [settings, inventory, runs, cronHeartbeat] = await Promise.all([
      readIndexingSettings(env.DB),
      collectIndexableInventory(env, request, waitUntil),
      readRecentIndexingRuns(env.DB, 30),
      env.META_CAPI_DIAGNOSTICS?.get('seo:indexing_cron_heartbeat', 'json')
        .then((val) => val as {
          at?: string;
          day?: string;
          executed?: boolean;
          reason?: string | null;
          summary?: string;
        } | null)
        .catch(() => null) ?? Promise.resolve(null),
    ]);

    const inboundLinks = await computeArticleInboundLinks(env.DB, inventory.visibleArticles, inventory.items);
    enrichInventoryDiagnostics(inventory.items, inboundLinks);
    const autopilot = await buildEditorialAutopilotSnapshot(
      env.DB,
      inventory.items,
      inventory.allArticles,
    ).catch(() => null);

    const rawCredentials = env.GSC_SERVICE_ACCOUNT_JSON || env.GOOGLE_SEARCH_CONSOLE_KEY;
    const gscConfigured = Boolean(String(rawCredentials || '').trim());
    const gscClientEmail = extractGoogleServiceAccountEmail(rawCredentials);
    const gscProperty = env.GSC_PROPERTY?.trim() || 'sc-domain:whalewzrd.com';

    const gscSitemap: GscSitemapSummary = includeGsc
      ? await fetchGscSitemapsStatus(env, inventory.siteUrl)
      : {
          configured: gscConfigured,
          ok: false,
          propertyName: gscProperty,
          clientEmail: gscClientEmail,
          sitemapUrl: `${inventory.siteUrl}/sitemap.xml`,
          sitemapFound: false,
          lastSubmitted: settings.lastGscSitemapAt,
          lastDownloaded: null,
          isPending: false,
          errors: 0,
          warnings: 0,
          submittedUrls: null,
          indexedUrls: null,
        };

    const visiblePaths = new Set(inventory.visibleArticles.map((article) => article.slug));
    const scheduledFutureCount = inventory.allArticles.filter((article) => (
      article.status !== 'draft'
      && !visiblePaths.has(article.slug)
      && Boolean(article.publishedAt)
    )).length;

    const articlesCount = inventory.items.filter((item) => item.kind === 'article').length;
    const casesCount = inventory.items.filter((item) => item.kind === 'case').length;
    const staticCount = inventory.items.filter((item) => item.kind === 'static').length;
    const publishedTodayCount = inventory.items.filter((item) => item.publishedToday).length;
    const pendingIndexNowCount = inventory.items.filter((item) => item.needsIndexNow).length;
    const sentIndexNowCount = inventory.items.filter((item) => !item.needsIndexNow).length;
    const googleCheckedItems = inventory.items.filter(
      (item) => Boolean(item.state?.googleInspectedAt) && Boolean(item.state?.googleVerdict),
    );
    const googleInspectedCount = googleCheckedItems.length;
    const googleIndexedCount = googleCheckedItems.filter((item) => item.state?.googleVerdict === 'PASS').length;
    const googleNotIndexedItems = googleCheckedItems.filter((item) => item.state?.googleVerdict !== 'PASS');
    const googleNotIndexedCount = googleNotIndexedItems.length;
    const googleErrorCount = inventory.items.filter(
      (item) => Boolean(item.state?.googleError) && !item.state?.googleVerdict,
    ).length;
    const googleUncheckedCount = Math.max(0, inventory.items.length - googleInspectedCount - googleErrorCount);
    const googleDiscoveredCount = googleNotIndexedItems.filter((item) => {
      const s = String(item.state?.googleCoverageState || '').toLowerCase();
      return s.includes('обнаружен') || s.includes('discovered');
    }).length;
    const googleUnknownCount = googleNotIndexedItems.filter((item) => {
      const s = String(item.state?.googleCoverageState || '').toLowerCase();
      return s.includes('неизвест') || s.includes('unknown');
    }).length;
    const googleCrawledNotIndexedCount = googleNotIndexedItems.filter((item) => {
      const s = String(item.state?.googleCoverageState || '').toLowerCase();
      return s.includes('просканирован') || s.includes('crawled');
    }).length;
    const lastCronRunAt = runs.find((run) => run.triggerSource === 'cron' && run.channel === 'daily')?.createdAt || null;
    const lastManualRunAt = runs.find((run) => run.triggerSource === 'manual' && run.channel === 'daily')?.createdAt || null;
    const bingSentCount = inventory.items.filter(
      (item) => item.state?.bingStatus === 'sent' && item.state?.bingStamp === item.contentStamp,
    ).length;
    const yandexSentCount = inventory.items.filter(
      (item) => item.state?.yandexStatus === 'sent' && item.state?.yandexStamp === item.contentStamp,
    ).length;
    const orphanArticlesCount = inventory.items.filter(
      (item) => item.kind !== 'static' && (item.inboundLinksCount || 0) === 0,
    ).length;
    const staleCrawlCount = inventory.items.filter((item) => Boolean(item.staleAfterUpdate)).length;

    const nextBatch = selectPrioritizedPendingUrls(inventory.items, settings.dailyLimit, 'indexnow')
      .map((item) => item.url);

    let host = 'www.whalewzrd.com';
    try {
      host = new URL(inventory.siteUrl).host;
    } catch {
      host = 'www.whalewzrd.com';
    }
    const indexNowKey = env.INDEXNOW_KEY || (host === 'www.whalewzrd.com' ? DEFAULT_INDEXNOW_KEY : '');

    return json({
      success: true,
      siteUrl: inventory.siteUrl,
      sitemapUrl: `${inventory.siteUrl}/sitemap.xml`,
      rssUrl: `${inventory.siteUrl}/feed.xml`,
      todayDay: inventory.todayDay,
      tashkentNow: tashkentClock(),
      settings,
      gscSitemap,
      stats: {
        totalUrls: inventory.items.length,
        articlesCount,
        casesCount,
        staticCount,
        publishedTodayCount,
        scheduledFutureCount,
        pendingIndexNowCount,
        sentIndexNowCount,
        googleInspectedCount,
        googleIndexedCount,
        googleNotIndexedCount,
        googleErrorCount,
        googleUncheckedCount,
        googleDiscoveredCount,
        googleUnknownCount,
        googleCrawledNotIndexedCount,
        bingSentCount,
        yandexSentCount,
        orphanArticlesCount,
        staleCrawlCount,
      },
      cronHeartbeat,
      lastCronRunAt,
      lastManualRunAt,
      nextBatch,
      config: {
        gscConfigured,
        gscClientEmail,
        gscProperty,
        indexNowConfigured: Boolean(indexNowKey),
        indexNowKeyLocation: indexNowKey ? `${inventory.siteUrl}/${indexNowKey}.txt` : '',
        bingConfigured: Boolean(String(env.BING_WEBMASTER_API_KEY || '').trim()),
        yandexConfigured: Boolean(String(env.YANDEX_WEBMASTER_TOKEN || '').trim()),
        deployHookConfigured: Boolean(String(env.CF_PAGES_DEPLOY_HOOK_URL || env.CF_PAGES_DEPLOY_HOOK_URI || '').trim()),
        edgePurgeConfigured: Boolean(env.CF_ZONE_ID && env.CF_CACHE_PURGE_TOKEN),
        cronSecretConfigured: Boolean(env.META_CAPI_DEBUG_SECRET),
      },
      items: inventory.items,
      runs,
      autopilot,
    }, { headers: noStore });
  } catch (error) {
    if (isMissingSchemaError(error)) {
      return indexingMigrationResponse(error);
    }
    return json(
      {
        success: false,
        error: error instanceof Error ? error.message : 'Не удалось загрузить данные индексации.',
      },
      { status: 500, headers: noStore },
    );
  }
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  if (!verifyAdminPassword(request.headers.get('X-Admin-Password') || '', env)) {
    return json({ success: false, error: 'Unauthorized' }, { status: 401, headers: noStore });
  }
  const rateLimited = await enforceRateLimit(request, 'admin');
  if (rateLimited) return rateLimited;
  if (!env.DB) return dbMissingResponse();

  const rawBody = await readCappedJsonBody(request).catch(() => null);
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return json({ success: false, error: 'Некорректное тело запроса.' }, { status: 400, headers: noStore });
  }
  const body = rawBody as IndexingPostBody;

  if (body.urls !== undefined && (!Array.isArray(body.urls) || body.urls.some((url) => typeof url !== 'string'))) {
    return json({ success: false, error: 'Неверный список выбранных URL.' }, { status: 400, headers: noStore });
  }
  const action = String(body.action || '').trim();

  try {
    if (action === 'save_settings') {
      const raw = body.settings || {};
      const settings = await saveIndexingSettings(env.DB, {
        ...(raw.autoEnabled !== undefined ? { autoEnabled: Boolean(raw.autoEnabled) } : {}),
        ...(raw.scheduleHour !== undefined ? { scheduleHour: Number(raw.scheduleHour) } : {}),
        ...(raw.scheduleMinute !== undefined ? { scheduleMinute: Number(raw.scheduleMinute) } : {}),
        ...(raw.dailyLimit !== undefined ? { dailyLimit: Number(raw.dailyLimit) } : {}),
        ...(raw.pingIndexNow !== undefined ? { pingIndexNow: Boolean(raw.pingIndexNow) } : {}),
        ...(raw.pingGscSitemap !== undefined ? { pingGscSitemap: Boolean(raw.pingGscSitemap) } : {}),
        ...(raw.pingBingApi !== undefined ? { pingBingApi: Boolean(raw.pingBingApi) } : {}),
        ...(raw.pingYandexApi !== undefined ? { pingYandexApi: Boolean(raw.pingYandexApi) } : {}),
        ...(raw.triggerDeployHook !== undefined ? { triggerDeployHook: Boolean(raw.triggerDeployHook) } : {}),
      });
      return json({ success: true, settings }, { headers: noStore });
    }

    if (action === 'refresh_sitemap') {
      const inventory = await collectIndexableInventory(env, request, waitUntil);
      const paths = inventory.visibleArticles.slice(0, 19).map((article) => getArticlePath(article));
      const cache = await refreshSitemapCaches(env, inventory.siteUrl, paths);
      const summary = `Sitemap и edge-кэш обновлены (очищено записей на узле: ${cache.invalidatedCount}${cache.globalPurgeOk ? ', глобальный кэш Cloudflare сброшен' : ''}).`;
      await recordIndexingRun(env.DB, {
        triggerSource: 'manual',
        channel: 'sitemap',
        status: 'ok',
        urls: [`${inventory.siteUrl}/sitemap.xml`, `${inventory.siteUrl}/feed.xml`],
        summary,
        details: cache,
      });
      return json({ success: true, cache, summary }, { headers: noStore });
    }

    if (action === 'submit_gsc_sitemap') {
      const inventory = await collectIndexableInventory(env, request, waitUntil);
      await refreshSitemapCaches(env, inventory.siteUrl, inventory.visibleArticles.slice(0, 15).map((a) => getArticlePath(a)));
      const res = await submitGscSitemap(env, inventory.siteUrl);
      const statusText = res.ok ? 'ok' : (res.error || `HTTP ${res.status}`).slice(0, 200);
      await env.DB.prepare(
        `INSERT INTO seo_indexing_settings (id, last_gsc_sitemap_at, last_gsc_sitemap_status, updated_at)
         VALUES (1, ?, ?, datetime('now'))
         ON CONFLICT(id) DO UPDATE SET last_gsc_sitemap_at = excluded.last_gsc_sitemap_at, last_gsc_sitemap_status = excluded.last_gsc_sitemap_status, updated_at = datetime('now')`,
      ).bind(new Date().toISOString(), statusText).run();

      const summary = res.ok
        ? `Sitemap (${res.sitemapUrl}) отправлен в Google Search Console.`
        : `Google Search Console: ${res.error || `HTTP ${res.status}`}`;
      await recordIndexingRun(env.DB, {
        triggerSource: 'manual',
        channel: 'gsc_sitemap',
        status: res.ok ? 'ok' : 'error',
        urls: [res.sitemapUrl],
        summary,
        details: res,
      });
      return json({ success: res.ok, summary, ...res }, { status: res.ok ? 200 : (res.status >= 400 ? res.status : 502), headers: noStore });
    }

    if (action === 'inspect_google') {
      const inventory = await collectIndexableInventory(env, request, waitUntil);
      const inboundLinks = await computeArticleInboundLinks(env.DB, inventory.visibleArticles, inventory.items);
      enrichInventoryDiagnostics(inventory.items, inboundLinks);
      const explicit = parseUrlSelection(body.urls, inventory.items, 15);
      const defaultLimit = explicit.length > 0 ? 15 : 10;
      const requestedLimit = Math.min(15, Math.max(1, Math.trunc(Number(body.limit) || defaultLimit)));
      const inspectMode = body.mode === 'errors' || body.mode === 'unchecked' ? body.mode : 'all';
      const targets = body.urls !== undefined
        ? explicit
        : selectUrlsForGoogleInspection(inventory.items, requestedLimit, inspectMode);
      const targetUrls = targets.map((item) => item.url);
      if (targetUrls.length === 0) {
        return json({
          success: true,
          inspected: [],
          summary: inspectMode === 'errors'
            ? 'Ошибок проверки Google больше нет.'
            : inspectMode === 'unchecked'
              ? 'Непроверенных страниц больше нет.'
              : 'Нет доступных URL для проверки.',
        }, { headers: noStore });
      }

      const res = await inspectGoogleUrls(env, targetUrls);
      const itemMap = new Map(targets.map((item) => [item.url, item]));
      const persistRows = res.inspected.map((entry) => {
        const meta = itemMap.get(entry.url);
        return {
          ...entry,
          path: meta?.path || new URL(entry.url).pathname,
          contentStamp: meta?.contentStamp || 'v1',
        };
      });
      await persistGoogleInspectionResults(env.DB, persistRows);

      const indexedNow = res.inspected.filter((entry) => entry.ok && entry.verdict === 'PASS').length;
      const checkedOk = res.inspected.filter((entry) => entry.ok).length;
      const summary = res.ok
        ? `Google проверил ${checkedOk} из ${res.inspected.length} URL (в индексе: ${indexedNow}).`
        : `Проверка Google завершилась ошибкой: ${res.error || 'нет ответа'}`;

      await recordIndexingRun(env.DB, {
        triggerSource: 'manual',
        channel: 'google_inspect',
        status: res.ok ? (checkedOk === res.inspected.length ? 'ok' : 'partial') : 'error',
        urls: targetUrls,
        summary,
        details: { indexedNow, checkedOk, total: res.inspected.length, hint: res.hint, error: res.error },
      });

      return json(
        { success: res.ok, summary, ...res },
        { status: res.ok ? 200 : 502, headers: noStore },
      );
    }

    if (action === 'send_indexnow') {
      const [settings, inventory] = await Promise.all([
        readIndexingSettings(env.DB),
        collectIndexableInventory(env, request, waitUntil),
      ]);
      const requestedLimit = Math.min(200, Math.max(1, Math.trunc(Number(body.limit) || settings.dailyLimit)));
      const explicit = parseUrlSelection(body.urls, inventory.items, 200);
      const targets = body.urls !== undefined
        ? explicit
        : selectPrioritizedPendingUrls(inventory.items, requestedLimit, 'indexnow');

      if (targets.length === 0) {
        return json({
          success: true,
          acceptedCount: 0,
          urls: [],
          summary: 'Все актуальные страницы уже отправлены в IndexNow — повторная массовая рассылка не требуется.',
        }, { headers: noStore });
      }

      await refreshSitemapCaches(env, inventory.siteUrl, pathsForCachePurge(targets));

      const res = await submitToIndexNow(env, inventory.siteUrl, targets.map((t) => t.url));
      await persistUrlChannelResults(env.DB, 'indexnow', targets, res.ok, res.error);
      const summary = res.ok
        ? `IndexNow (Bing/Яндекс) принял ${res.acceptedCount} URL.`
        : `IndexNow ошибка: ${res.error || `HTTP ${res.status}`}`;

      await recordIndexingRun(env.DB, {
        triggerSource: 'manual',
        channel: 'indexnow',
        status: res.ok ? 'ok' : 'error',
        urls: targets.map((t) => t.url),
        summary,
        details: res,
      });

      return json(
        { success: res.ok, summary, urls: targets.map((t) => t.url), ...res },
        { status: res.ok ? 200 : 502, headers: noStore },
      );
    }

    if (action === 'send_bing') {
      const [settings, inventory] = await Promise.all([
        readIndexingSettings(env.DB),
        collectIndexableInventory(env, request, waitUntil),
      ]);
      const explicit = parseUrlSelection(body.urls, inventory.items, 200);
      const targets = body.urls !== undefined
        ? explicit
        : selectPrioritizedPendingUrls(inventory.items, Math.min(200, Number(body.limit) || settings.dailyLimit), 'bing');
      if (targets.length === 0) {
        return json({ success: true, acceptedCount: 0, urls: [], summary: 'Нет новых URL для Bing API.' }, { headers: noStore });
      }
      const res = await submitToBingWebmaster(env, inventory.siteUrl, targets.map((t) => t.url));
      if (res.configured) {
        await persistUrlChannelResults(env.DB, 'bing', targets, res.ok, res.error);
      }
      const summary = res.ok
        ? `Bing Webmaster API принял ${res.acceptedCount} URL.`
        : `Bing API: ${res.error || `HTTP ${res.status}`}`;
      await recordIndexingRun(env.DB, {
        triggerSource: 'manual',
        channel: 'bing',
        status: res.ok ? 'ok' : 'error',
        urls: targets.map((t) => t.url),
        summary,
        details: res,
      });
      return json(
        { success: res.ok, summary, urls: targets.map((t) => t.url), ...res },
        { status: res.ok ? 200 : (res.configured ? 502 : 400), headers: noStore },
      );
    }

    if (action === 'send_yandex') {
      const [settings, inventory] = await Promise.all([
        readIndexingSettings(env.DB),
        collectIndexableInventory(env, request, waitUntil),
      ]);
      const explicit = parseUrlSelection(body.urls, inventory.items, 10);
      const targets = body.urls !== undefined
        ? explicit
        : selectPrioritizedPendingUrls(inventory.items, Math.min(10, Number(body.limit) || settings.dailyLimit), 'yandex');
      if (targets.length === 0) {
        return json({ success: true, acceptedCount: 0, urls: [], summary: 'Нет новых URL для Яндекс Переобхода.' }, { headers: noStore });
      }
      const res = await submitToYandexWebmaster(env, inventory.siteUrl, targets.map((t) => t.url));
      if (res.configured) {
        const acceptedSet = new Set(res.acceptedUrls);
        const succeeded = targets.filter((t) => acceptedSet.has(t.url));
        const failed = targets.filter((t) => !acceptedSet.has(t.url)).slice(0, res.failedCount);
        if (succeeded.length > 0) await persistUrlChannelResults(env.DB, 'yandex', succeeded, true);
        if (failed.length > 0) await persistUrlChannelResults(env.DB, 'yandex', failed, false, res.error);
      }
      const summary = res.ok
        ? `Яндекс Вебмастер принял на переобход ${res.acceptedCount} URL.`
        : `Яндекс Вебмастер: ${res.error || 'ошибка отправки'}`;
      await recordIndexingRun(env.DB, {
        triggerSource: 'manual',
        channel: 'yandex',
        status: res.ok ? (res.failedCount > 0 ? 'partial' : 'ok') : 'error',
        urls: targets.map((t) => t.url),
        summary,
        details: res,
      });
      return json(
        { success: res.ok, summary, urls: targets.map((t) => t.url), ...res },
        { status: res.ok ? 200 : (res.configured ? 502 : 400), headers: noStore },
      );
    }

    if (action === 'trigger_deploy') {
      const deployRes = await triggerStaticRebuild(env, env.DB, { manual: true, force: Boolean(body.force) });
      const summary = !deployRes.configured
        ? 'Секрет CF_PAGES_DEPLOY_HOOK_URL не задан в Cloudflare Pages.'
        : deployRes.triggered
          ? 'Запущена полная пересборка статических страниц на Cloudflare Pages.'
          : deployRes.skippedCooldown
            ? `Пересборка уже запускалась недавно. Следующий запуск через ~${deployRes.waitMinutes} мин.`
            : `Не удалось запустить сборку: ${deployRes.error || 'ошибка'}`;

      if (deployRes.triggered || deployRes.error) {
        await recordIndexingRun(env.DB, {
          triggerSource: 'manual',
          channel: 'deploy',
          status: deployRes.triggered ? 'ok' : 'error',
          summary,
          details: deployRes,
        });
      }
      return json(
        { success: deployRes.triggered || Boolean(deployRes.skippedCooldown), summary, ...deployRes },
        { status: deployRes.triggered || deployRes.skippedCooldown ? 200 : (deployRes.configured ? 502 : 400), headers: noStore },
      );
    }

    if (action === 'refresh_and_submit') {
      const [settings, inventory] = await Promise.all([
        readIndexingSettings(env.DB),
        collectIndexableInventory(env, request, waitUntil),
      ]);
      const explicit = parseUrlSelection(body.urls, inventory.items, 50);
      const targets = body.urls !== undefined
        ? explicit
        : inventory.items.filter((item) => item.needsIndexNow || item.staleAfterUpdate).slice(0, settings.dailyLimit);
      if (targets.length === 0) {
        return json({
          success: true,
          urls: [],
          summary: 'Нет выбранных или обновлённых страниц для переотправки.',
        }, { headers: noStore });
      }

      const targetUrls = targets.map((item) => item.url);
      const cache = await refreshSitemapCaches(env, inventory.siteUrl, pathsForCachePurge(targets));
      const summaryParts: string[] = [
        `Кэш обновлён (${cache.globalPurgeOk ? 'локально и глобально' : 'на узле'})`,
      ];
      let hasSuccess = cache.invalidatedCount > 0 || cache.globalPurgeOk;
      let hasFailure = cache.globalPurgeAttempted && !cache.globalPurgeOk;

      if (settings.pingIndexNow) {
        const inowRes = await submitToIndexNow(env, inventory.siteUrl, targetUrls);
        await persistUrlChannelResults(env.DB, 'indexnow', targets, inowRes.ok, inowRes.error);
        if (inowRes.ok) {
          hasSuccess = true;
          summaryParts.push(`IndexNow: ${inowRes.acceptedCount}`);
        } else {
          hasFailure = true;
          summaryParts.push(`IndexNow ошибка: ${inowRes.error || inowRes.status}`);
        }
      }

      if (settings.pingBingApi && env.BING_WEBMASTER_API_KEY) {
        const bingRes = await submitToBingWebmaster(env, inventory.siteUrl, targetUrls);
        if (bingRes.configured) {
          await persistUrlChannelResults(env.DB, 'bing', targets, bingRes.ok, bingRes.error);
        }
        if (bingRes.ok) {
          hasSuccess = true;
          summaryParts.push(`Bing: ${bingRes.acceptedCount}`);
        } else if (bingRes.configured) {
          hasFailure = true;
          summaryParts.push(`Bing: ${bingRes.error || bingRes.status}`);
        }
      }

      if (settings.pingYandexApi && env.YANDEX_WEBMASTER_TOKEN) {
        const yaTargets = targets.slice(0, 8);
        const yaRes = await submitToYandexWebmaster(env, inventory.siteUrl, yaTargets.map((t) => t.url));
        if (yaRes.configured) {
          const acceptedSet = new Set(yaRes.acceptedUrls);
          const succeeded = yaTargets.filter((t) => acceptedSet.has(t.url));
          const failed = yaTargets.filter((t) => !acceptedSet.has(t.url)).slice(0, yaRes.failedCount);
          if (succeeded.length > 0) await persistUrlChannelResults(env.DB, 'yandex', succeeded, true);
          if (failed.length > 0) await persistUrlChannelResults(env.DB, 'yandex', failed, false, yaRes.error);
        }
        if (yaRes.ok) {
          hasSuccess = true;
          if (yaRes.failedCount > 0) hasFailure = true;
          summaryParts.push(`Яндекс: ${yaRes.acceptedCount}`);
        } else if (yaRes.configured) {
          hasFailure = true;
          summaryParts.push(`Яндекс: ${yaRes.error || 'ошибка'}`);
        }
      }

      if (settings.pingGscSitemap && (env.GSC_SERVICE_ACCOUNT_JSON || env.GOOGLE_SEARCH_CONSOLE_KEY)) {
        const gscRes = await submitGscSitemap(env, inventory.siteUrl);
        if (gscRes.ok) {
          hasSuccess = true;
          summaryParts.push('Sitemap отправлен в Google');
        } else {
          hasFailure = true;
          summaryParts.push(`Google Sitemap: ${gscRes.error || gscRes.status}`);
        }
      }

      const summary = summaryParts.join(' · ');
      await recordIndexingRun(env.DB, {
        triggerSource: 'manual',
        channel: 'refresh',
        status: !hasSuccess ? 'error' : hasFailure ? 'partial' : 'ok',
        urls: targetUrls,
        summary,
        details: { cache },
      });
      const ok = hasSuccess && !hasFailure;
      return json({ success: ok, status: ok ? 'ok' : hasSuccess ? 'partial' : 'error', partial: hasSuccess && hasFailure, summary, ...(!ok ? { error: summary } : {}), urls: targetUrls, cache }, {
        status: ok ? 200 : hasSuccess ? 207 : 502, headers: noStore,
      });
    }

    if (action === 'save_autopilot') {
      const raw = body.autopilot || body.settings || {};
      try {
        const saved = await saveAutopilotSettings(env.DB, {
          ...(raw.autopilotEnabled !== undefined ? { autopilotEnabled: Boolean(raw.autopilotEnabled) } : {}),
          ...(raw.minPerDay !== undefined ? { minPerDay: Number(raw.minPerDay) } : {}),
          ...(raw.boostPerDay !== undefined ? { boostPerDay: Number(raw.boostPerDay) } : {}),
          ...(raw.boostThresholdPct !== undefined ? { boostThresholdPct: Number(raw.boostThresholdPct) } : {}),
          ...(raw.pauseThresholdPct !== undefined ? { pauseThresholdPct: Number(raw.pauseThresholdPct) } : {}),
          ...(raw.prepublishSeoGate !== undefined ? { prepublishSeoGate: Boolean(raw.prepublishSeoGate) } : {}),
        });
        return json({
          success: true,
          autopilotSettings: saved,
          summary: 'Настройки автопилота публикаций сохранены.',
        }, { headers: noStore });
      } catch (error) {
        if (isMissingSchemaError(error)) {
          return migrationRequiredResponse(
            error,
            AUTOPILOT_MIGRATION,
            'до неё настройки автопилота темпа публикаций и журнал его решений не могут сохраняться в базе.',
          );
        }
        throw error;
      }
    }

    if (action === 'preview_autopilot_schedule') {
      const inventory = await collectIndexableInventory(env, request, waitUntil);
      const { migrationRequired, settings } = await readAutopilotSettingsSafe(env.DB);
      const evaluation = evaluateEditorialAutopilot(inventory.items, settings);
      const queue = await inspectActiveQueueReadiness(env.DB, inventory.allArticles);
      const plan = buildAutopilotReschedulePlan(queue.activeItems, evaluation.effectiveMode, settings);
      const capacityBlocked = 'capacityBlocked' in plan && plan.capacityBlocked === true;
      const unchangedSlugs = 'unchangedSlugs' in plan && Array.isArray(plan.unchangedSlugs) ? plan.unchangedSlugs : [];
      return json({
        success: true,
        migrationRequired,
        evaluation,
        queueReadiness: queue.summary,
        preview: {
          mode: evaluation.effectiveMode,
          targetPerDay: evaluation.targetPerDay,
          plannedCount: plan.items.length,
          blockedSlugs: plan.blockedSlugs,
          capacityBlocked,
          unchangedSlugs,
          items: plan.items.slice(0, 40),
        },
        summary: capacityBlocked ? 'При заданном дневном лимите очередь не помещается в расписание. Текущие даты и темп сохранены.' : `Предпросмотр готов: к пересчёту ${plan.items.length} ст.${plan.blockedSlugs.length ? `, удержано SEO-фильтром: ${plan.blockedSlugs.length}` : ''}.`,
      }, { headers: noStore });
    }

    if (action === 'apply_autopilot_schedule') {
      const inventory = await collectIndexableInventory(env, request, waitUntil);
      const cycle = await runEditorialAutopilotCycle(env, env.DB, inventory.items, inventory.allArticles, {
        triggerSource: 'manual',
        applySchedule: true,
        waitUntil,
      });
      return json({ success: true, ...cycle }, { headers: noStore });
    }

    if (action === 'run_daily_now') {
      const result = await runDailyIndexingPipeline(env, env.DB, {
        triggerSource: 'manual',
        request,
        waitUntil,
        force: true,
      });
      return json({ success: true, ...result }, { headers: noStore });
    }

    return json({ success: false, error: `Неизвестное действие: ${action || 'пусто'}` }, { status: 400, headers: noStore });
  } catch (error) {
    if (isMissingSchemaError(error)) {
      return indexingMigrationResponse(error);
    }
    return json(
      {
        success: false,
        error: error instanceof Error ? error.message : 'Ошибка выполнения операции индексации.',
      },
      { status: 500, headers: noStore },
    );
  }
};
