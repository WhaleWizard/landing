import { buildSeoCacheTargets, invalidateSeoCaches, purgeCloudflareEdgeCache } from './article-cache';
import { fetchArticleSummariesWithFallback, filterVisibleArticles } from './articles';
import { findPageLock, readPageLockSnapshot } from './page-locks';
import { getArticlePath, isCaseArticle } from './seo';
import { compareBlogArticlesNewest } from '../../src/app/utils/blogListing';
import type { Article, Env } from './types';

export const DEFAULT_INDEXNOW_KEY = '61487b66d6dc49dabfbd628839b66215';
const ALLOWED_INDEXNOW_HOSTS = new Set(['api.indexnow.org', 'www.bing.com', 'yandex.com']);
const GSC_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GSC_WRITE_SCOPE = 'https://www.googleapis.com/auth/webmasters';
const TASHKENT_TZ = 'Asia/Tashkent';
const MAX_INSPECT_BATCH = 15;
const DEPLOY_HOOK_MANUAL_COOLDOWN_MS = 10 * 60 * 1000;
const DEPLOY_HOOK_AUTO_COOLDOWN_MS = 120 * 60 * 1000;

export const INDEXABLE_STATIC_ROUTES: ReadonlyArray<{ path: string; title: string }> = [
  { path: '/', title: 'Главная страница' },
  { path: '/meta-ads/', title: 'Услуга: Таргетированная реклама Meta Ads' },
  { path: '/meta-apps/', title: 'Услуга: Продвижение мобильных приложений' },
  { path: '/reels/', title: 'Услуга: Создание Reels с ИИ' },
  { path: '/online-schools/', title: 'Услуга: Продвижение онлайн-школ' },
  { path: '/google-ads/', title: 'Услуга: Контекстная реклама Google Ads' },
  { path: '/consult/', title: 'Услуга: Консультация и аудит рекламы' },
  { path: '/blog/', title: 'Блог (каталог статей)' },
  { path: '/cases/', title: 'Кейсы (каталог проектов)' },
  { path: '/about/', title: 'Обо мне' },
  { path: '/faq/', title: 'Частые вопросы (FAQ)' },
  { path: '/marketing-glossary/', title: 'Словарь маркетинговых метрик' },
  { path: '/calculator/', title: 'Калькулятор рекламного бюджета' },
  { path: '/roi-calculator/', title: 'Калькулятор окупаемости (ROI / ROMI)' },
  { path: '/privacy-policy/', title: 'Политика конфиденциальности' },
  { path: '/offer/', title: 'Публичная оферта' },
  { path: '/cookie-policy/', title: 'Политика использования cookie' },
];

export interface IndexingSettings {
  autoEnabled: boolean;
  scheduleHour: number;
  scheduleMinute: number;
  dailyLimit: number;
  pingIndexNow: boolean;
  pingGscSitemap: boolean;
  pingBingApi: boolean;
  pingYandexApi: boolean;
  triggerDeployHook: boolean;
  lastAutoRunDay: string | null;
  lastAutoRunAt: string | null;
  lastDeployHookAt: string | null;
  lastGscSitemapAt: string | null;
  lastGscSitemapStatus: string | null;
}

export interface IndexingUrlRow {
  url: string;
  path: string;
  contentStamp: string | null;
  indexnowStatus: string | null;
  indexnowSentAt: string | null;
  indexnowStamp: string | null;
  indexnowError: string | null;
  bingStatus: string | null;
  bingSentAt: string | null;
  bingStamp: string | null;
  bingError: string | null;
  yandexStatus: string | null;
  yandexSentAt: string | null;
  yandexStamp: string | null;
  yandexError: string | null;
  googleVerdict: string | null;
  googleCoverageState: string | null;
  googleIndexingState: string | null;
  googleLastCrawlAt: string | null;
  googleCanonical: string | null;
  googleInspectedAt: string | null;
  googleError: string | null;
}

export interface InventoryUrlItem {
  url: string;
  path: string;
  kind: 'static' | 'article' | 'case';
  title: string;
  publishedAt: string | null;
  updatedAt: string | null;
  publishedToday: boolean;
  contentStamp: string;
  needsIndexNow: boolean;
  state: IndexingUrlRow | null;
  inboundLinksCount?: number;
  staleAfterUpdate?: boolean;
  canonicalMismatch?: boolean;
}

export interface GscSitemapSummary {
  configured: boolean;
  ok: boolean;
  propertyName: string;
  clientEmail: string | null;
  sitemapUrl: string;
  sitemapFound: boolean;
  lastSubmitted: string | null;
  lastDownloaded: string | null;
  isPending: boolean;
  errors: number;
  warnings: number;
  submittedUrls: number | null;
  indexedUrls: number | null;
  error?: string;
  hint?: string;
}

export interface IndexingRunRecord {
  id: number;
  triggerSource: string;
  channel: string;
  status: string;
  urlsCount: number;
  urls: string[];
  summary: string;
  details: Record<string, unknown> | null;
  createdAt: string;
}

export function resolveSiteUrl(env: Env, request?: Request): string {
  if (env.SITE_URL) return env.SITE_URL.replace(/\/$/, '');
  if (request) return new URL(request.url).origin.replace(/\/$/, '');
  return 'https://www.whalewzrd.com';
}

export function tashkentClock(now = new Date()): {
  day: string;
  hour: number;
  minute: number;
  minuteOfDay: number;
} {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TASHKENT_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const pick = (type: string) => parts.find((part) => part.type === type)?.value || '00';
  const year = pick('year');
  const month = pick('month');
  const dayNum = pick('day');
  const hour = Number(pick('hour')) % 24;
  const minute = Number(pick('minute')) % 60;
  return {
    day: `${year}-${month}-${dayNum}`,
    hour,
    minute,
    minuteOfDay: hour * 60 + minute,
  };
}

function toTashkentDay(value?: string | null): string | null {
  if (!value) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) return null;
  return new Intl.DateTimeFormat('en-CA', { timeZone: TASHKENT_TZ }).format(new Date(parsed));
}

export function defaultIndexingSettings(): IndexingSettings {
  return {
    autoEnabled: true,
    scheduleHour: 22,
    scheduleMinute: 30,
    dailyLimit: 20,
    pingIndexNow: true,
    pingGscSitemap: true,
    pingBingApi: false,
    pingYandexApi: false,
    triggerDeployHook: true,
    lastAutoRunDay: null,
    lastAutoRunAt: null,
    lastDeployHookAt: null,
    lastGscSitemapAt: null,
    lastGscSitemapStatus: null,
  };
}

export async function readIndexingSettings(db: D1Database): Promise<IndexingSettings> {
  const row = await db.prepare('SELECT * FROM seo_indexing_settings WHERE id = 1 LIMIT 1')
    .first<Record<string, unknown>>();
  if (!row) return defaultIndexingSettings();
  return {
    autoEnabled: Number(row.auto_enabled ?? 1) === 1,
    scheduleHour: Math.min(23, Math.max(0, Number(row.schedule_hour ?? 22))),
    scheduleMinute: Math.min(59, Math.max(0, Number(row.schedule_minute ?? 30))),
    dailyLimit: Math.min(200, Math.max(1, Number(row.daily_limit ?? 20))),
    pingIndexNow: Number(row.ping_indexnow ?? 1) === 1,
    pingGscSitemap: Number(row.ping_gsc_sitemap ?? 1) === 1,
    pingBingApi: Number(row.ping_bing_api ?? 0) === 1,
    pingYandexApi: Number(row.ping_yandex_api ?? 0) === 1,
    triggerDeployHook: Number(row.trigger_deploy_hook ?? 1) === 1,
    lastAutoRunDay: row.last_auto_run_day ? String(row.last_auto_run_day) : null,
    lastAutoRunAt: row.last_auto_run_at ? String(row.last_auto_run_at) : null,
    lastDeployHookAt: row.last_deploy_hook_at ? String(row.last_deploy_hook_at) : null,
    lastGscSitemapAt: row.last_gsc_sitemap_at ? String(row.last_gsc_sitemap_at) : null,
    lastGscSitemapStatus: row.last_gsc_sitemap_status ? String(row.last_gsc_sitemap_status) : null,
  };
}

export async function saveIndexingSettings(
  db: D1Database,
  patch: Partial<Pick<
    IndexingSettings,
    | 'autoEnabled'
    | 'scheduleHour'
    | 'scheduleMinute'
    | 'dailyLimit'
    | 'pingIndexNow'
    | 'pingGscSitemap'
    | 'pingBingApi'
    | 'pingYandexApi'
    | 'triggerDeployHook'
  >>,
): Promise<IndexingSettings> {
  const current = await readIndexingSettings(db);
  const next: IndexingSettings = {
    ...current,
    autoEnabled: patch.autoEnabled !== undefined ? Boolean(patch.autoEnabled) : current.autoEnabled,
    scheduleHour: patch.scheduleHour !== undefined
      ? Math.min(23, Math.max(0, Math.trunc(Number(patch.scheduleHour) || 0)))
      : current.scheduleHour,
    scheduleMinute: patch.scheduleMinute !== undefined
      ? Math.min(59, Math.max(0, Math.trunc(Number(patch.scheduleMinute) || 0)))
      : current.scheduleMinute,
    dailyLimit: patch.dailyLimit !== undefined
      ? Math.min(200, Math.max(1, Math.trunc(Number(patch.dailyLimit) || 20)))
      : current.dailyLimit,
    pingIndexNow: patch.pingIndexNow !== undefined ? Boolean(patch.pingIndexNow) : current.pingIndexNow,
    pingGscSitemap: patch.pingGscSitemap !== undefined ? Boolean(patch.pingGscSitemap) : current.pingGscSitemap,
    pingBingApi: patch.pingBingApi !== undefined ? Boolean(patch.pingBingApi) : current.pingBingApi,
    pingYandexApi: patch.pingYandexApi !== undefined ? Boolean(patch.pingYandexApi) : current.pingYandexApi,
    triggerDeployHook: patch.triggerDeployHook !== undefined ? Boolean(patch.triggerDeployHook) : current.triggerDeployHook,
  };

  await db.prepare(
    `INSERT INTO seo_indexing_settings (
      id, auto_enabled, schedule_hour, schedule_minute, daily_limit,
      ping_indexnow, ping_gsc_sitemap, ping_bing_api, ping_yandex_api, trigger_deploy_hook,
      updated_at
    ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(id) DO UPDATE SET
      auto_enabled = excluded.auto_enabled,
      schedule_hour = excluded.schedule_hour,
      schedule_minute = excluded.schedule_minute,
      daily_limit = excluded.daily_limit,
      ping_indexnow = excluded.ping_indexnow,
      ping_gsc_sitemap = excluded.ping_gsc_sitemap,
      ping_bing_api = excluded.ping_bing_api,
      ping_yandex_api = excluded.ping_yandex_api,
      trigger_deploy_hook = excluded.trigger_deploy_hook,
      updated_at = datetime('now')`,
  ).bind(
    next.autoEnabled ? 1 : 0,
    next.scheduleHour,
    next.scheduleMinute,
    next.dailyLimit,
    next.pingIndexNow ? 1 : 0,
    next.pingGscSitemap ? 1 : 0,
    next.pingBingApi ? 1 : 0,
    next.pingYandexApi ? 1 : 0,
    next.triggerDeployHook ? 1 : 0,
  ).run();

  return readIndexingSettings(db);
}

export async function readIndexingUrlStates(db: D1Database): Promise<Map<string, IndexingUrlRow>> {
  const result = await db.prepare('SELECT * FROM seo_indexing_urls').all<Record<string, unknown>>();
  const map = new Map<string, IndexingUrlRow>();
  for (const row of result.results || []) {
    const url = String(row.url || '');
    if (!url) continue;
    map.set(url, {
      url,
      path: String(row.path || ''),
      contentStamp: row.content_stamp ? String(row.content_stamp) : null,
      indexnowStatus: row.indexnow_status ? String(row.indexnow_status) : null,
      indexnowSentAt: row.indexnow_sent_at ? String(row.indexnow_sent_at) : null,
      indexnowStamp: row.indexnow_stamp ? String(row.indexnow_stamp) : null,
      indexnowError: row.indexnow_error ? String(row.indexnow_error) : null,
      bingStatus: row.bing_status ? String(row.bing_status) : null,
      bingSentAt: row.bing_sent_at ? String(row.bing_sent_at) : null,
      bingStamp: row.bing_stamp ? String(row.bing_stamp) : null,
      bingError: row.bing_error ? String(row.bing_error) : null,
      yandexStatus: row.yandex_status ? String(row.yandex_status) : null,
      yandexSentAt: row.yandex_sent_at ? String(row.yandex_sent_at) : null,
      yandexStamp: row.yandex_stamp ? String(row.yandex_stamp) : null,
      yandexError: row.yandex_error ? String(row.yandex_error) : null,
      googleVerdict: row.google_verdict ? String(row.google_verdict) : null,
      googleCoverageState: row.google_coverage_state ? String(row.google_coverage_state) : null,
      googleIndexingState: row.google_indexing_state ? String(row.google_indexing_state) : null,
      googleLastCrawlAt: row.google_last_crawl_at ? String(row.google_last_crawl_at) : null,
      googleCanonical: row.google_canonical ? String(row.google_canonical) : null,
      googleInspectedAt: row.google_inspected_at ? String(row.google_inspected_at) : null,
      googleError: row.google_error ? String(row.google_error) : null,
    });
  }
  return map;
}

export async function readRecentIndexingRuns(db: D1Database, limit = 20): Promise<IndexingRunRecord[]> {
  const result = await db.prepare(
    'SELECT * FROM seo_indexing_runs ORDER BY id DESC LIMIT ?',
  ).bind(limit).all<Record<string, unknown>>();
  return (result.results || []).map((row) => {
    let urls: string[] = [];
    let details: Record<string, unknown> | null = null;
    try {
      const parsed = JSON.parse(String(row.urls_json || '[]'));
      if (Array.isArray(parsed)) urls = parsed.map(String);
    } catch {
      urls = [];
    }
    try {
      const parsed = row.details_json ? JSON.parse(String(row.details_json)) : null;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) details = parsed as Record<string, unknown>;
    } catch {
      details = null;
    }
    return {
      id: Number(row.id),
      triggerSource: String(row.trigger_source || 'manual'),
      channel: String(row.channel || ''),
      status: String(row.status || 'ok'),
      urlsCount: Number(row.urls_count || 0),
      urls,
      summary: String(row.summary || ''),
      details,
      createdAt: String(row.created_at || ''),
    };
  });
}

export async function recordIndexingRun(
  db: D1Database,
  run: {
    triggerSource: 'manual' | 'cron' | 'publish';
    channel: string;
    status: 'ok' | 'partial' | 'error' | 'skipped';
    urls?: string[];
    summary: string;
    details?: Record<string, unknown>;
  },
): Promise<void> {
  const urls = (run.urls || []).slice(0, 50);
  await db.prepare(
    `INSERT INTO seo_indexing_runs (trigger_source, channel, status, urls_count, urls_json, summary, details_json)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    run.triggerSource,
    run.channel,
    run.status,
    run.urls ? run.urls.length : 0,
    JSON.stringify(urls),
    run.summary.slice(0, 500),
    run.details ? JSON.stringify(run.details).slice(0, 8000) : null,
  ).run();
}

export function articleContentStamp(article: Pick<Article, 'updatedAt' | 'publishedAt' | 'status' | 'title'>): string {
  return `v1|${article.updatedAt || ''}|${article.publishedAt || ''}|${article.status || 'published'}|${article.title || ''}`;
}

export async function collectIndexableInventory(
  env: Env,
  request: Request | undefined,
  waitUntil?: (promise: Promise<unknown>) => void,
): Promise<{
  siteUrl: string;
  items: InventoryUrlItem[];
  allArticles: Article[];
  visibleArticles: Article[];
  todayDay: string;
}> {
  const siteUrl = resolveSiteUrl(env, request);
  const fakeReq = request || new Request(`${siteUrl}/sitemap.xml`);
  const [{ locks }, allArticles, savedStates] = await Promise.all([
    readPageLockSnapshot(env, waitUntil),
    fetchArticleSummariesWithFallback(env, fakeReq),
    env.DB ? readIndexingUrlStates(env.DB) : Promise.resolve(new Map<string, IndexingUrlRow>()),
  ]);
  const now = new Date();
  const { day: todayDay } = tashkentClock(now);
  const visibleArticles = filterVisibleArticles(allArticles, now.toISOString())
    .filter((article) => !findPageLock(locks, getArticlePath(article)))
    .sort(compareBlogArticlesNewest);

  const blogArticles = visibleArticles.filter((article) => !isCaseArticle(article));
  const caseArticles = visibleArticles.filter(isCaseArticle);
  const latestBlogStamp = blogArticles[0]
    ? `${blogArticles[0].slug}|${blogArticles[0].publishedAt || blogArticles[0].date}`
    : 'empty';
  const latestCaseStamp = caseArticles[0]
    ? `${caseArticles[0].slug}|${caseArticles[0].publishedAt || caseArticles[0].date}`
    : 'empty';

  const items: InventoryUrlItem[] = [];

  for (const article of visibleArticles) {
    const path = getArticlePath(article);
    const url = `${siteUrl}${path}`;
    const kind = isCaseArticle(article) ? 'case' : 'article';
    const contentStamp = articleContentStamp(article);
    const publishedDay = toTashkentDay(article.publishedAt || article.date);
    const state = savedStates.get(url) || null;
    items.push({
      url,
      path,
      kind,
      title: article.title || path,
      publishedAt: article.publishedAt || article.date || null,
      updatedAt: article.updatedAt || article.publishedAt || article.date || null,
      publishedToday: publishedDay === todayDay,
      contentStamp,
      needsIndexNow: !state || state.indexnowStatus !== 'sent' || state.indexnowStamp !== contentStamp,
      state,
    });
  }

  for (const route of INDEXABLE_STATIC_ROUTES) {
    if (findPageLock(locks, route.path)) continue;
    const url = `${siteUrl}${route.path}`;
    const contentStamp = route.path === '/blog/'
      ? `blog|${blogArticles.length}|${latestBlogStamp}`
      : route.path === '/cases/'
        ? `cases|${caseArticles.length}|${latestCaseStamp}`
        : route.path === '/'
          ? `home|${Math.min(blogArticles.length, 10)}|${latestBlogStamp}`
          : 'static|v1';
    const state = savedStates.get(url) || null;
    items.push({
      url,
      path: route.path,
      kind: 'static',
      title: route.title,
      publishedAt: null,
      updatedAt: null,
      publishedToday: false,
      contentStamp,
      needsIndexNow: !state || state.indexnowStatus !== 'sent' || state.indexnowStamp !== contentStamp,
      state,
    });
  }

  return { siteUrl, items, allArticles, visibleArticles, todayDay };
}

/**
 * Отбирает приоритетные URL для отправки без эффекта «массового залива»:
 * сначала статьи, вышедшие сегодня, затем обновлённые каталоги (/blog/, /cases/, /),
 * затем остальные неотправленные статьи от свежих к старым, в пределах limit.
 */
export function selectPrioritizedPendingUrls(
  items: InventoryUrlItem[],
  limit: number,
  channel: 'indexnow' | 'bing' | 'yandex' = 'indexnow',
): InventoryUrlItem[] {
  const needsSubmit = (item: InventoryUrlItem) => {
    if (!item.state) return true;
    if (channel === 'bing') {
      return item.state.bingStatus !== 'sent' || item.state.bingStamp !== item.contentStamp;
    }
    if (channel === 'yandex') {
      return item.state.yandexStatus !== 'sent' || item.state.yandexStamp !== item.contentStamp;
    }
    return item.needsIndexNow;
  };

  const priorityRank = (item: InventoryUrlItem): number => {
    if (item.kind !== 'static' && item.publishedToday) return 0;
    if (item.path === '/blog/' || item.path === '/cases/' || item.path === '/') return 1;
    if (item.kind !== 'static') return 2;
    return 3;
  };

  return items
    .filter(needsSubmit)
    .sort((a, b) => {
      const rankDiff = priorityRank(a) - priorityRank(b);
      if (rankDiff !== 0) return rankDiff;
      const aTime = Date.parse(a.publishedAt || a.updatedAt || '') || 0;
      const bTime = Date.parse(b.publishedAt || b.updatedAt || '') || 0;
      return bTime - aTime;
    })
    .slice(0, Math.max(1, limit));
}

export function selectUrlsForGoogleInspection(
  items: InventoryUrlItem[],
  limit = 10,
  mode: 'all' | 'errors' | 'unchecked' = 'all',
): InventoryUrlItem[] {
  const isErrorRow = (item: InventoryUrlItem) =>
    Boolean(item.state?.googleError) && !item.state?.googleVerdict;
  const isUnchecked = (item: InventoryUrlItem) =>
    !item.state?.googleInspectedAt && !item.state?.googleVerdict && !item.state?.googleError;

  const filtered = mode === 'errors'
    ? items.filter((item) => isErrorRow(item) || (Boolean(item.state?.googleError) && item.state?.googleVerdict !== 'PASS'))
    : mode === 'unchecked'
      ? items.filter(isUnchecked)
      : items;

  const rank = (item: InventoryUrlItem): number => {
    if (isErrorRow(item)) return 0;
    if (item.publishedToday && isUnchecked(item)) return 1;
    if (isUnchecked(item)) return item.kind !== 'static' ? 2 : 3;
    if (item.state?.googleError && item.state?.googleVerdict !== 'PASS') return 4;
    if (item.state?.googleVerdict && item.state.googleVerdict !== 'PASS') {
      return item.staleAfterUpdate ? 4 : 5;
    }
    return 6;
  };

  return [...filtered]
    .sort((a, b) => {
      const rankDiff = rank(a) - rank(b);
      if (rankDiff !== 0) return rankDiff;
      const aInspect = Date.parse(a.state?.googleInspectedAt || '') || 0;
      const bInspect = Date.parse(b.state?.googleInspectedAt || '') || 0;
      if (aInspect !== bInspect) return aInspect - bInspect;
      const aPub = Date.parse(a.publishedAt || a.updatedAt || '') || 0;
      const bPub = Date.parse(b.publishedAt || b.updatedAt || '') || 0;
      return bPub - aPub;
    })
    .slice(0, Math.min(15, Math.max(1, limit)));
}

function normalizeUrlCompare(raw: string): string {
  try {
    const u = new URL(raw.trim());
    const cleanPath = u.pathname === '/' ? '/' : u.pathname.replace(/\/+$/, '');
    return `${u.origin.toLowerCase()}${cleanPath}`;
  } catch {
    return raw.trim().replace(/\/+$/, '').toLowerCase();
  }
}

export async function computeArticleInboundLinks(
  db: D1Database | undefined,
  visibleArticles: Article[],
  items: InventoryUrlItem[],
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (!db || visibleArticles.length === 0 || items.length === 0) return counts;

  const pathBySlug = new Map<string, string>();
  for (const article of visibleArticles) {
    if (!article.slug) continue;
    pathBySlug.set(article.slug, getArticlePath(article));
  }

  const lookupTarget = new Map<string, string>();
  for (const item of items) {
    lookupTarget.set(item.path, item.path);
    if (item.path !== '/' && item.path.endsWith('/')) {
      lookupTarget.set(item.path.slice(0, -1), item.path);
    } else if (item.path !== '/') {
      lookupTarget.set(`${item.path}/`, item.path);
    }
  }

  let rows: Array<{ slug: string | null; content: string | null }> = [];
  try {
    const res = await db
      .prepare('SELECT slug, content FROM articles')
      .all<{ slug: string | null; content: string | null }>();
    rows = res.results || [];
  } catch {
    return counts;
  }

  const linkRegex = /(?:href\s*=\s*["']|\]\()(?:https?:\/\/(?:www\.)?whalewzrd\.com)?(\/[a-z0-9_/-]*)/gi;
  for (const row of rows) {
    const slug = String(row.slug || '').trim();
    const sourcePath = pathBySlug.get(slug);
    if (!sourcePath || !row.content) continue;
    const foundTargets = new Set<string>();
    linkRegex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = linkRegex.exec(row.content)) !== null) {
      const rawPath = (match[1] || '/').split(/[?#]/)[0] || '/';
      const canonicalTarget = lookupTarget.get(rawPath);
      if (canonicalTarget && canonicalTarget !== sourcePath) {
        foundTargets.add(canonicalTarget);
      }
    }
    for (const target of foundTargets) {
      counts.set(target, (counts.get(target) || 0) + 1);
    }
  }

  return counts;
}

export function enrichInventoryDiagnostics(
  items: InventoryUrlItem[],
  inboundLinksMap: Map<string, number>,
): void {
  for (const item of items) {
    item.inboundLinksCount = inboundLinksMap.get(item.path) || 0;
    const crawlTs = Date.parse(item.state?.googleLastCrawlAt || '');
    const updatedTs = Date.parse(item.updatedAt || '');
    item.staleAfterUpdate = Number.isFinite(crawlTs)
      && Number.isFinite(updatedTs)
      && updatedTs > crawlTs + 60_000;
    item.canonicalMismatch = Boolean(
      item.state?.googleCanonical
      && normalizeUrlCompare(item.state.googleCanonical) !== normalizeUrlCompare(item.url),
    );
  }
}

function base64Url(bytes: Uint8Array): string {
  return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function extractGoogleServiceAccountEmail(credentials?: string): string | null {
  if (!credentials) return null;
  try {
    let raw = credentials.trim();
    if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) {
      try {
        const unquoted = JSON.parse(raw) as unknown;
        if (typeof unquoted === 'string') raw = unquoted.trim();
      } catch {
        raw = raw.slice(1, -1).trim();
      }
    }
    if (!raw.startsWith('{')) return null;
    const parsed = JSON.parse(raw) as unknown;
    const account = (typeof parsed === 'string' ? JSON.parse(parsed) : parsed) as { client_email?: string };
    return account.client_email ? String(account.client_email).trim() : null;
  } catch {
    return null;
  }
}

async function getGoogleAccessToken(credentials: string, scope = GSC_WRITE_SCOPE): Promise<{ token: string; clientEmail: string }> {
  let raw = credentials.trim();
  if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) {
    try {
      const unquoted = JSON.parse(raw) as unknown;
      if (typeof unquoted === 'string') raw = unquoted.trim();
    } catch {
      raw = raw.slice(1, -1).trim();
    }
  }
  if (!raw.startsWith('{')) {
    throw new Error('Ключ Search Console должен быть JSON-файлом сервисного аккаунта');
  }
  const parsed = JSON.parse(raw) as unknown;
  const account = (typeof parsed === 'string' ? JSON.parse(parsed) : parsed) as { client_email?: string; private_key?: string };
  if (!account.client_email || !account.private_key) {
    throw new Error('В ключе Search Console отсутствуют client_email или private_key');
  }
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: object) => base64Url(new TextEncoder().encode(JSON.stringify(value)));
  const assertion = [
    encode({ alg: 'RS256', typ: 'JWT' }),
    encode({ iss: account.client_email, scope, aud: GSC_TOKEN_URL, iat: now, exp: now + 600 }),
  ].join('.');
  const pem = account.private_key
    .replace(/\\n/g, '\n')
    .replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, '');
  const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  const key = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(pem), (c) => c.charCodeAt(0)), algorithm, false, ['sign']);
  const signature = await crypto.subtle.sign(algorithm, key, new TextEncoder().encode(assertion));
  const response = await fetch(GSC_TOKEN_URL, {
    method: 'POST',
    redirect: 'manual',
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${assertion}.${base64Url(new Uint8Array(signature))}`,
    }),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`Ошибка авторизации Google (${response.status}): ${text.slice(0, 160)}`);
  }
  const payload = await response.json() as { access_token?: string };
  if (!payload.access_token) throw new Error('Google не вернул access_token');
  return { token: payload.access_token, clientEmail: account.client_email };
}

function gscCredentials(env: Env): string {
  return String(env.GSC_SERVICE_ACCOUNT_JSON || env.GOOGLE_SEARCH_CONSOLE_KEY || '').trim();
}

function gscProperty(env: Env): string {
  return env.GSC_PROPERTY?.trim() || 'sc-domain:whalewzrd.com';
}

export async function fetchGscSitemapsStatus(env: Env, siteUrl: string): Promise<GscSitemapSummary> {
  const credentials = gscCredentials(env);
  const propertyName = gscProperty(env);
  const sitemapUrl = `${siteUrl}/sitemap.xml`;
  const clientEmail = extractGoogleServiceAccountEmail(credentials);
  if (!credentials) {
    return {
      configured: false,
      ok: false,
      propertyName,
      clientEmail: null,
      sitemapUrl,
      sitemapFound: false,
      lastSubmitted: null,
      lastDownloaded: null,
      isPending: false,
      errors: 0,
      warnings: 0,
      submittedUrls: null,
      indexedUrls: null,
      hint: 'Добавьте секрет GSC_SERVICE_ACCOUNT_JSON в Cloudflare Pages и выдайте права владельца в Search Console.',
    };
  }

  try {
    const { token } = await getGoogleAccessToken(credentials, GSC_WRITE_SCOPE);
    const endpoint = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(propertyName)}/sitemaps`;
    const response = await fetch(endpoint, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      return {
        configured: true,
        ok: false,
        propertyName,
        clientEmail,
        sitemapUrl,
        sitemapFound: false,
        lastSubmitted: null,
        lastDownloaded: null,
        isPending: false,
        errors: 0,
        warnings: 0,
        submittedUrls: null,
        indexedUrls: null,
        error: `Google Search Console вернул HTTP ${response.status}${body ? `: ${body.slice(0, 160)}` : ''}`,
        hint: response.status === 403 && clientEmail
          ? `У сервисного аккаунта ${clientEmail} недостаточно прав на ресурс ${propertyName}. Назначьте ему роль «Владелец» (Owner) в Search Console → Настройки → Пользователи и разрешения.`
          : undefined,
      };
    }
    const payload = await response.json() as {
      sitemap?: Array<{
        path?: string;
        lastSubmitted?: string;
        lastDownloaded?: string;
        isPending?: boolean;
        errors?: string | number;
        warnings?: string | number;
        contents?: Array<{ type?: string; submitted?: string | number; indexed?: string | number }>;
      }>;
    };
    const list = payload.sitemap || [];
    const target = list.find((item) => item.path === sitemapUrl)
      || list.find((item) => String(item.path || '').endsWith('/sitemap.xml'))
      || list[0];
    if (!target) {
      return {
        configured: true,
        ok: true,
        propertyName,
        clientEmail,
        sitemapUrl,
        sitemapFound: false,
        lastSubmitted: null,
        lastDownloaded: null,
        isPending: false,
        errors: 0,
        warnings: 0,
        submittedUrls: null,
        indexedUrls: null,
        hint: 'Карта сайта ещё не отправлена в Google Search Console. Нажмите «Отправить Sitemap в Google».',
      };
    }
    const webContent = (target.contents || []).find((c) => c.type === 'web') || target.contents?.[0];
    const submitted = webContent?.submitted !== undefined ? Number(webContent.submitted) : null;
    const indexed = webContent?.indexed !== undefined ? Number(webContent.indexed) : null;
    return {
      configured: true,
      ok: true,
      propertyName,
      clientEmail,
      sitemapUrl: target.path || sitemapUrl,
      sitemapFound: true,
      lastSubmitted: target.lastSubmitted || null,
      lastDownloaded: target.lastDownloaded || null,
      isPending: Boolean(target.isPending),
      errors: Number(target.errors || 0),
      warnings: Number(target.warnings || 0),
      submittedUrls: Number.isFinite(submitted as number) ? submitted : null,
      indexedUrls: Number.isFinite(indexed as number) ? indexed : null,
    };
  } catch (error) {
    return {
      configured: true,
      ok: false,
      propertyName,
      clientEmail,
      sitemapUrl,
      sitemapFound: false,
      lastSubmitted: null,
      lastDownloaded: null,
      isPending: false,
      errors: 0,
      warnings: 0,
      submittedUrls: null,
      indexedUrls: null,
      error: error instanceof Error ? error.message : 'Не удалось получить статус Sitemap в Google',
    };
  }
}

export async function submitGscSitemap(
  env: Env,
  siteUrl: string,
): Promise<{ ok: boolean; status: number; sitemapUrl: string; error?: string; hint?: string }> {
  const credentials = gscCredentials(env);
  const propertyName = gscProperty(env);
  const sitemapUrl = `${siteUrl}/sitemap.xml`;
  const clientEmail = extractGoogleServiceAccountEmail(credentials);
  if (!credentials) {
    return {
      ok: false,
      status: 400,
      sitemapUrl,
      error: 'Секрет GSC_SERVICE_ACCOUNT_JSON не настроен в Cloudflare Pages.',
    };
  }

  try {
    const { token } = await getGoogleAccessToken(credentials, GSC_WRITE_SCOPE);
    const endpoint = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(propertyName)}/sitemaps/${encodeURIComponent(sitemapUrl)}`;
    const response = await fetch(endpoint, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (response.ok) {
      return { ok: true, status: response.status, sitemapUrl };
    }
    const body = await response.text().catch(() => '');
    const hint = response.status === 403
      ? `Для отправки Sitemap через API сервисному аккаунту ${clientEmail || ''} нужна роль «Владелец» (Owner), а не «Полный» или «Ограниченный». Откройте Search Console → Настройки → Пользователи и разрешения (или Управление владельцами в Webmaster Central) и добавьте аккаунт как Владельца.`
      : undefined;
    return {
      ok: false,
      status: response.status,
      sitemapUrl,
      error: `Google Sitemaps API ответил HTTP ${response.status}${body ? `: ${body.slice(0, 180)}` : ''}`,
      hint,
    };
  } catch (error) {
    return {
      ok: false,
      status: 502,
      sitemapUrl,
      error: error instanceof Error ? error.message : 'Ошибка отправки Sitemap в Google',
    };
  }
}

interface SingleInspectResult {
  url: string;
  ok: boolean;
  verdict: string | null;
  coverageState: string | null;
  indexingState: string | null;
  lastCrawlAt: string | null;
  googleCanonical: string | null;
  inspectionResultLink?: string | null;
  error?: string;
  retriable?: boolean;
  statusCode?: number;
}

/**
 * URL Inspection API возвращает официальную ссылку вида
 * `https://search.google.com/search-console/inspect?resource_id=...&id=<token>`,
 * где `id` — внутренний токен Google (передача сырого URL в `id=` даёт 404).
 * Пропускаем наружу только валидные HTTPS-ссылки на search.google.com/search-console/.
 */
function sanitizeGscInspectionLink(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || parsed.hostname !== 'search.google.com') return null;
    if (!parsed.pathname.startsWith('/search-console/')) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function normalizeGoogleInspectionError(raw: unknown): string {
  if (raw instanceof Error) {
    if (raw.name === 'TimeoutError' || raw.name === 'AbortError' || /aborted|timeout/i.test(raw.message)) {
      return 'Таймаут ответа Google (15 с) — повторим автоматически';
    }
    return raw.message;
  }
  const text = String(raw || 'Ошибка проверки URL').trim();
  if (/aborted|timeout/i.test(text)) {
    return 'Таймаут ответа Google (15 с) — повторим автоматически';
  }
  return text;
}

async function inspectSingleGoogleUrl(
  endpoint: string,
  token: string,
  propertyName: string,
  inspectionUrl: string,
  timeoutMs: number,
): Promise<SingleInspectResult> {
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        inspectionUrl,
        siteUrl: propertyName,
        languageCode: 'ru',
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const errorText = res.status === 429
        ? 'Лимит запросов Google API (429) — повторите позже'
        : `HTTP ${res.status}${text ? `: ${text.slice(0, 140)}` : ''}`;
      return {
        url: inspectionUrl,
        ok: false,
        verdict: null,
        coverageState: null,
        indexingState: null,
        lastCrawlAt: null,
        googleCanonical: null,
        error: errorText,
        retriable: res.status === 429 || res.status >= 500,
        statusCode: res.status,
      };
    }
    const data = await res.json() as {
      inspectionResult?: {
        inspectionResultLink?: string;
        indexStatusResult?: {
          verdict?: string;
          coverageState?: string;
          indexingState?: string;
          lastCrawlTime?: string;
          googleCanonical?: string;
        };
      };
    };
    const status = data.inspectionResult?.indexStatusResult;
    return {
      url: inspectionUrl,
      ok: true,
      verdict: status?.verdict || null,
      coverageState: status?.coverageState || null,
      indexingState: status?.indexingState || null,
      lastCrawlAt: status?.lastCrawlTime || null,
      googleCanonical: status?.googleCanonical || null,
      inspectionResultLink: sanitizeGscInspectionLink(data.inspectionResult?.inspectionResultLink),
    };
  } catch (err) {
    return {
      url: inspectionUrl,
      ok: false,
      verdict: null,
      coverageState: null,
      indexingState: null,
      lastCrawlAt: null,
      googleCanonical: null,
      error: normalizeGoogleInspectionError(err),
      retriable: true,
    };
  }
}

export async function inspectGoogleUrls(
  env: Env,
  urls: string[],
): Promise<{
  ok: boolean;
  inspected: Array<{
    url: string;
    ok: boolean;
    verdict: string | null;
    coverageState: string | null;
    indexingState: string | null;
    lastCrawlAt: string | null;
    googleCanonical: string | null;
    inspectionResultLink?: string;
    error?: string;
  }>;
  error?: string;
  hint?: string;
}> {
  const credentials = gscCredentials(env);
  const propertyName = gscProperty(env);
  const clientEmail = extractGoogleServiceAccountEmail(credentials);
  if (!credentials) {
    return { ok: false, inspected: [], error: 'Секрет GSC_SERVICE_ACCOUNT_JSON не настроен.' };
  }
  const targets = urls.slice(0, MAX_INSPECT_BATCH);
  if (targets.length === 0) return { ok: true, inspected: [] };

  let token: string;
  try {
    ({ token } = await getGoogleAccessToken(credentials, GSC_WRITE_SCOPE));
  } catch (error) {
    return {
      ok: false,
      inspected: [],
      error: error instanceof Error ? error.message : 'Ошибка авторизации Google API',
    };
  }

  const endpoint = 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect';
  const resultMap = new Map<string, SingleInspectResult>();
  let fatalHint: string | undefined;

  for (let i = 0; i < targets.length; i += 3) {
    const chunk = targets.slice(i, i + 3);
    const settled = await Promise.all(
      chunk.map((inspectionUrl) => inspectSingleGoogleUrl(endpoint, token, propertyName, inspectionUrl, 15_000)),
    );
    for (const item of settled) {
      if (item.statusCode === 403 && !fatalHint) {
        fatalHint = `Google URL Inspection API вернул 403. Убедитесь, что в Google Cloud включён «Google Search Console API», а аккаунту ${clientEmail || ''} в Search Console выданы права «Полный» или «Владелец».`;
      }
      resultMap.set(item.url, item);
    }
  }

  const retryTargets = targets.filter((u) => {
    const entry = resultMap.get(u);
    return Boolean(entry && !entry.ok && entry.retriable);
  }).slice(0, 6);

  if (retryTargets.length > 0) {
    await new Promise((resolve) => setTimeout(resolve, 350));
    for (let i = 0; i < retryTargets.length; i += 2) {
      const chunk = retryTargets.slice(i, i + 2);
      const retried = await Promise.all(
        chunk.map((inspectionUrl) => inspectSingleGoogleUrl(endpoint, token, propertyName, inspectionUrl, 12_000)),
      );
      for (const item of retried) {
        resultMap.set(item.url, item);
      }
    }
  }

  const results = targets.map((targetUrl) => {
    const entry = resultMap.get(targetUrl)!;
    return {
      url: entry.url,
      ok: entry.ok,
      verdict: entry.verdict,
      coverageState: entry.coverageState,
      indexingState: entry.indexingState,
      lastCrawlAt: entry.lastCrawlAt,
      googleCanonical: entry.googleCanonical,
      ...(entry.inspectionResultLink ? { inspectionResultLink: entry.inspectionResultLink } : {}),
      ...(entry.error ? { error: entry.error } : {}),
    };
  });

  return {
    ok: results.some((item) => item.ok),
    inspected: results,
    hint: fatalHint,
  };
}

export async function submitToIndexNow(
  env: Env,
  siteUrl: string,
  urls: string[],
): Promise<{ ok: boolean; status: number; endpoint: string; acceptedCount: number; error?: string }> {
  const host = new URL(siteUrl).host;
  const key = env.INDEXNOW_KEY || (host === 'www.whalewzrd.com' ? DEFAULT_INDEXNOW_KEY : '');
  if (!key) {
    return {
      ok: false,
      status: 400,
      endpoint: '',
      acceptedCount: 0,
      error: 'Ключ IndexNow (INDEXNOW_KEY) не настроен для этого домена.',
    };
  }
  const cleanUrls = Array.from(new Set(urls.filter((item) => {
    try {
      return new URL(item).host === host;
    } catch {
      return false;
    }
  }))).slice(0, 10_000);
  if (cleanUrls.length === 0) {
    return { ok: true, status: 200, endpoint: '', acceptedCount: 0 };
  }

  const configured = env.INDEXNOW_ENDPOINT || 'https://api.indexnow.org/indexnow';
  const candidates = [configured];
  if (configured === 'https://api.indexnow.org/indexnow') {
    candidates.push('https://www.bing.com/indexnow', 'https://yandex.com/indexnow');
  }

  let lastStatus = 502;
  let lastError = 'IndexNow недоступен';
  let lastEndpoint = configured;

  for (const endpoint of candidates) {
    let parsed: URL;
    try {
      parsed = new URL(endpoint);
    } catch {
      continue;
    }
    if (parsed.protocol !== 'https:' || !ALLOWED_INDEXNOW_HOSTS.has(parsed.host)) {
      continue;
    }
    lastEndpoint = endpoint;
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({
          host,
          key,
          keyLocation: `${siteUrl}/${key}.txt`,
          urlList: cleanUrls,
        }),
        cf: { cacheEverything: false, cacheTtl: 0 },
        signal: AbortSignal.timeout(10_000),
      });
      lastStatus = response.status;
      if (response.ok || response.status === 202) {
        return { ok: true, status: response.status, endpoint, acceptedCount: cleanUrls.length };
      }
      const errBody = await response.text().catch(() => '');
      lastError = `IndexNow HTTP ${response.status}${errBody ? `: ${errBody.slice(0, 140)}` : ''}`;
      if (response.status >= 400 && response.status < 500 && response.status !== 429) {
        break;
      }
    } catch (error) {
      lastError = error instanceof Error ? error.message : 'Сетевая ошибка IndexNow';
    }
  }

  return { ok: false, status: lastStatus, endpoint: lastEndpoint, acceptedCount: 0, error: lastError };
}

export async function submitToBingWebmaster(
  env: Env,
  siteUrl: string,
  urls: string[],
): Promise<{ configured: boolean; ok: boolean; status: number; acceptedCount: number; error?: string }> {
  const apiKey = String(env.BING_WEBMASTER_API_KEY || '').trim();
  if (!apiKey) {
    return { configured: false, ok: false, status: 0, acceptedCount: 0, error: 'BING_WEBMASTER_API_KEY не задан' };
  }
  const batch = urls.slice(0, 500);
  if (batch.length === 0) return { configured: true, ok: true, status: 200, acceptedCount: 0 };

  try {
    const endpoint = `https://ssl.bing.com/webmaster/api.svc/json/SubmitUrlbatch?apikey=${encodeURIComponent(apiKey)}`;
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ siteUrl: `${siteUrl}/`, urlList: batch }),
      signal: AbortSignal.timeout(10_000),
    });
    if (response.ok) {
      return { configured: true, ok: true, status: response.status, acceptedCount: batch.length };
    }
    const text = await response.text().catch(() => '');
    return {
      configured: true,
      ok: false,
      status: response.status,
      acceptedCount: 0,
      error: `Bing Webmaster API HTTP ${response.status}${text ? `: ${text.slice(0, 140)}` : ''}`,
    };
  } catch (error) {
    return {
      configured: true,
      ok: false,
      status: 502,
      acceptedCount: 0,
      error: error instanceof Error ? error.message : 'Ошибка Bing Webmaster API',
    };
  }
}

export async function submitToYandexWebmaster(
  env: Env,
  siteUrl: string,
  urls: string[],
): Promise<{
  configured: boolean;
  ok: boolean;
  acceptedCount: number;
  failedCount: number;
  acceptedUrls: string[];
  error?: string;
}> {
  const token = String(env.YANDEX_WEBMASTER_TOKEN || '').trim();
  if (!token) {
    return { configured: false, ok: false, acceptedCount: 0, failedCount: 0, acceptedUrls: [], error: 'YANDEX_WEBMASTER_TOKEN не задан' };
  }
  const headers = {
    Authorization: `OAuth ${token}`,
    'Content-Type': 'application/json',
  };
  try {
    const userRes = await fetch('https://api.webmaster.yandex.net/v4/user', {
      headers,
      signal: AbortSignal.timeout(8000),
    });
    if (!userRes.ok) {
      return { configured: true, ok: false, acceptedCount: 0, failedCount: 0, acceptedUrls: [], error: `Яндекс /user HTTP ${userRes.status}` };
    }
    const { user_id: userId } = await userRes.json() as { user_id?: number };
    if (!userId) {
      return { configured: true, ok: false, acceptedCount: 0, failedCount: 0, acceptedUrls: [], error: 'Не удалось определить user_id Яндекса' };
    }

    let hostId = String(env.YANDEX_WEBMASTER_HOST_ID || '').trim();
    if (!hostId) {
      const targetHost = new URL(siteUrl).host.toLowerCase();
      const bareTarget = targetHost.replace(/^www\./, '');
      const hostsRes = await fetch(`https://api.webmaster.yandex.net/v4/user/${userId}/hosts`, {
        headers,
        signal: AbortSignal.timeout(8000),
      });
      if (!hostsRes.ok) {
        return { configured: true, ok: false, acceptedCount: 0, failedCount: 0, acceptedUrls: [], error: `Яндекс /hosts HTTP ${hostsRes.status}` };
      }
      const hostsData = await hostsRes.json() as { hosts?: Array<{ host_id?: string; unicode_host_url?: string; ascii_host_url?: string }> };
      const hostList = hostsData.hosts || [];
      const parseHost = (entry: { unicode_host_url?: string; ascii_host_url?: string }) => {
        const raw = String(entry.unicode_host_url || entry.ascii_host_url || '').trim().toLowerCase();
        if (!raw) return '';
        try {
          return new URL(raw).host.toLowerCase();
        } catch {
          return raw;
        }
      };
      const match = hostList.find((h) => parseHost(h) === targetHost)
        || hostList.find((h) => parseHost(h).replace(/^www\./, '') === bareTarget);
      hostId = String(match?.host_id || '');
      if (!hostId) {
        const available = hostList
          .map((h) => h.unicode_host_url || h.ascii_host_url || h.host_id)
          .filter(Boolean)
          .slice(0, 3)
          .join(', ');
        return {
          configured: true,
          ok: false,
          acceptedCount: 0,
          failedCount: 0,
          acceptedUrls: [],
          error: available
            ? `Сайт ${targetHost} не найден среди подтверждённых в Яндекс Вебмастере (найдены: ${available})`
            : 'В этом Яндекс-аккаунте нет подтверждённых сайтов — добавьте whalewzrd.com в webmaster.yandex.ru или проверьте владельца токена YANDEX_WEBMASTER_TOKEN',
        };
      }
    }

    let quotaLeft = 10;
    const quotaRes = await fetch(`https://api.webmaster.yandex.net/v4/user/${userId}/hosts/${encodeURIComponent(hostId)}/recrawl/quota`, {
      headers,
      signal: AbortSignal.timeout(8000),
    }).catch(() => null);
    if (quotaRes?.ok) {
      const quotaJson = await quotaRes.json() as { quota_remainder?: number };
      if (typeof quotaJson.quota_remainder === 'number') {
        quotaLeft = Math.max(0, Math.min(10, quotaJson.quota_remainder));
      }
    }
    if (quotaLeft === 0) {
      return { configured: true, ok: false, acceptedCount: 0, failedCount: 0, acceptedUrls: [], error: 'Суточная квота переобхода Яндекса исчерпана (0)' };
    }

    const targets = urls.slice(0, quotaLeft);
    const acceptedUrls: string[] = [];
    let failedCount = 0;
    let lastError: string | undefined;

    for (const url of targets) {
      const recrawlRes = await fetch(
        `https://api.webmaster.yandex.net/v4/user/${userId}/hosts/${encodeURIComponent(hostId)}/recrawl/queue`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ url }),
          signal: AbortSignal.timeout(8000),
        },
      );
      if (recrawlRes.ok) acceptedUrls.push(url);
      else {
        failedCount += 1;
        lastError = `Яндекс recrawl HTTP ${recrawlRes.status}`;
      }
    }

    return {
      configured: true,
      ok: acceptedUrls.length > 0,
      acceptedCount: acceptedUrls.length,
      failedCount,
      acceptedUrls,
      ...(lastError ? { error: lastError } : {}),
    };
  } catch (error) {
    return {
      configured: true,
      ok: false,
      acceptedCount: 0,
      failedCount: urls.length,
      acceptedUrls: [],
      error: error instanceof Error ? error.message : 'Ошибка Яндекс Вебмастер API',
    };
  }
}

export async function refreshSitemapCaches(
  env: Env,
  siteUrl: string,
  articlePathsOrSlugs: string[] = [],
): Promise<{
  invalidatedCount: number;
  globalPurgeAttempted: boolean;
  globalPurgeOk: boolean;
}> {
  const normalizedPaths = Array.from(new Set(
    articlePathsOrSlugs
      .map((entry) => String(entry || '').trim())
      .filter(Boolean)
      .flatMap((entry) => (entry.startsWith('/') ? [entry] : [`/blog/${entry}`, `/cases/${entry}`])),
  ));

  // Локально в Cache API удаляем только ключевые витрины (8) + первые 2 статьи (итого <= 13 подзапросов),
  // чтобы гарантированно оставить запас до 50 подзапросов на запросы в Google/IndexNow/Bing/Яндекс.
  const localTargets = [
    `${siteUrl}/api/articles`,
    `${siteUrl}/api/articles?view=summary`,
    `${siteUrl}/sitemap.xml`,
    `${siteUrl}/feed.xml`,
    `${siteUrl}/llms.txt`,
    `${siteUrl}/`,
    `${siteUrl}/blog/`,
    `${siteUrl}/cases/`,
    ...normalizedPaths.slice(0, 2).map((path) => `${siteUrl}${path}`),
  ];

  // В глобальный Cloudflare Cache Purge укладываем 11 общих + до 19 точных URL (= 30 в одном fetch).
  const baseGlobal = buildSeoCacheTargets(siteUrl, []);
  const globalTargets = Array.from(new Set([
    ...baseGlobal,
    ...normalizedPaths.slice(0, Math.max(0, 30 - baseGlobal.length)).map((path) => `${siteUrl}${path}`),
  ])).slice(0, 30);

  const [local, globalPurge] = await Promise.all([
    invalidateSeoCaches(localTargets),
    purgeCloudflareEdgeCache(env, globalTargets),
  ]);
  return {
    invalidatedCount: local.successful.length,
    globalPurgeAttempted: globalPurge.attempted,
    globalPurgeOk: globalPurge.ok,
  };
}

export async function triggerStaticRebuild(
  env: Env,
  db: D1Database | undefined,
  options: { manual?: boolean; force?: boolean } = {},
): Promise<{
  configured: boolean;
  triggered: boolean;
  skippedCooldown?: boolean;
  waitMinutes?: number;
  error?: string;
}> {
  const rawUrl = String(env.CF_PAGES_DEPLOY_HOOK_URL || env.CF_PAGES_DEPLOY_HOOK_URI || '').trim();
  if (!rawUrl) return { configured: false, triggered: false };

  let hookUrl: URL;
  try {
    hookUrl = new URL(rawUrl);
  } catch {
    return { configured: true, triggered: false, error: 'Некорректный адрес Deploy Hook' };
  }
  if (
    hookUrl.protocol !== 'https:'
    || hookUrl.hostname !== 'api.cloudflare.com'
    || !hookUrl.pathname.startsWith('/client/v4/pages/webhooks/deploy_hooks/')
  ) {
    return { configured: true, triggered: false, error: 'Запрещённый адрес Deploy Hook' };
  }

  if (db && !options.force) {
    const settings = await readIndexingSettings(db);
    if (settings.lastDeployHookAt) {
      const elapsed = Date.now() - Date.parse(settings.lastDeployHookAt);
      const cooldown = options.manual ? DEPLOY_HOOK_MANUAL_COOLDOWN_MS : DEPLOY_HOOK_AUTO_COOLDOWN_MS;
      if (Number.isFinite(elapsed) && elapsed < cooldown) {
        return {
          configured: true,
          triggered: false,
          skippedCooldown: true,
          waitMinutes: Math.max(1, Math.ceil((cooldown - elapsed) / 60_000)),
        };
      }
    }
  }

  try {
    const response = await fetch(hookUrl.toString(), {
      method: 'POST',
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      return { configured: true, triggered: false, error: `Deploy Hook HTTP ${response.status}` };
    }
    if (db) {
      await db.prepare(
        `INSERT INTO seo_indexing_settings (id, last_deploy_hook_at, updated_at)
         VALUES (1, ?, datetime('now'))
         ON CONFLICT(id) DO UPDATE SET last_deploy_hook_at = excluded.last_deploy_hook_at, updated_at = datetime('now')`,
      ).bind(new Date().toISOString()).run();
    }
    return { configured: true, triggered: true };
  } catch (error) {
    return {
      configured: true,
      triggered: false,
      error: error instanceof Error ? error.message : 'Не удалось запустить сборку',
    };
  }
}

export async function persistUrlChannelResults(
  db: D1Database,
  channel: 'indexnow' | 'bing' | 'yandex',
  items: Array<{ url: string; path: string; contentStamp: string }>,
  ok: boolean,
  errorText?: string,
): Promise<void> {
  if (items.length === 0) return;
  const nowIso = new Date().toISOString();
  const status = ok ? 'sent' : 'error';
  const errVal = ok ? null : (errorText || 'Ошибка отправки').slice(0, 240);

  const statements = items.map((item) => {
    if (channel === 'indexnow') {
      return db.prepare(
        `INSERT INTO seo_indexing_urls (url, path, content_stamp, indexnow_status, indexnow_sent_at, indexnow_stamp, indexnow_error, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(url) DO UPDATE SET
           path = excluded.path,
           content_stamp = excluded.content_stamp,
           indexnow_status = excluded.indexnow_status,
           indexnow_sent_at = excluded.indexnow_sent_at,
           indexnow_stamp = CASE WHEN excluded.indexnow_status = 'sent' THEN excluded.indexnow_stamp ELSE seo_indexing_urls.indexnow_stamp END,
           indexnow_error = excluded.indexnow_error,
           updated_at = datetime('now')`,
      ).bind(item.url, item.path, item.contentStamp, status, nowIso, item.contentStamp, errVal);
    }
    if (channel === 'bing') {
      return db.prepare(
        `INSERT INTO seo_indexing_urls (url, path, content_stamp, bing_status, bing_sent_at, bing_stamp, bing_error, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(url) DO UPDATE SET
           path = excluded.path,
           content_stamp = excluded.content_stamp,
           bing_status = excluded.bing_status,
           bing_sent_at = excluded.bing_sent_at,
           bing_stamp = CASE WHEN excluded.bing_status = 'sent' THEN excluded.bing_stamp ELSE seo_indexing_urls.bing_stamp END,
           bing_error = excluded.bing_error,
           updated_at = datetime('now')`,
      ).bind(item.url, item.path, item.contentStamp, status, nowIso, item.contentStamp, errVal);
    }
    return db.prepare(
      `INSERT INTO seo_indexing_urls (url, path, content_stamp, yandex_status, yandex_sent_at, yandex_stamp, yandex_error, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(url) DO UPDATE SET
         path = excluded.path,
         content_stamp = excluded.content_stamp,
         yandex_status = excluded.yandex_status,
         yandex_sent_at = excluded.yandex_sent_at,
         yandex_stamp = CASE WHEN excluded.yandex_status = 'sent' THEN excluded.yandex_stamp ELSE seo_indexing_urls.yandex_stamp END,
         yandex_error = excluded.yandex_error,
         updated_at = datetime('now')`,
    ).bind(item.url, item.path, item.contentStamp, status, nowIso, item.contentStamp, errVal);
  });

  for (let i = 0; i < statements.length; i += 40) {
    await db.batch(statements.slice(i, i + 40));
  }
}

export async function persistGoogleInspectionResults(
  db: D1Database,
  entries: Array<{
    url: string;
    path: string;
    contentStamp: string;
    ok: boolean;
    verdict: string | null;
    coverageState: string | null;
    indexingState: string | null;
    lastCrawlAt: string | null;
    googleCanonical: string | null;
    error?: string;
  }>,
): Promise<void> {
  if (entries.length === 0) return;
  const nowIso = new Date().toISOString();
  const statements = entries.map((entry) => db.prepare(
    `INSERT INTO seo_indexing_urls (
       url, path, content_stamp, google_verdict, google_coverage_state,
       google_indexing_state, google_last_crawl_at, google_canonical,
       google_inspected_at, google_error, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(url) DO UPDATE SET
       path = excluded.path,
       content_stamp = excluded.content_stamp,
       google_verdict = CASE WHEN excluded.google_error IS NULL THEN excluded.google_verdict ELSE seo_indexing_urls.google_verdict END,
       google_coverage_state = CASE WHEN excluded.google_error IS NULL THEN excluded.google_coverage_state ELSE seo_indexing_urls.google_coverage_state END,
       google_indexing_state = CASE WHEN excluded.google_error IS NULL THEN excluded.google_indexing_state ELSE seo_indexing_urls.google_indexing_state END,
       google_last_crawl_at = COALESCE(excluded.google_last_crawl_at, seo_indexing_urls.google_last_crawl_at),
       google_canonical = COALESCE(excluded.google_canonical, seo_indexing_urls.google_canonical),
       google_inspected_at = excluded.google_inspected_at,
       google_error = excluded.google_error,
       updated_at = datetime('now')`,
  ).bind(
    entry.url,
    entry.path,
    entry.contentStamp,
    entry.verdict,
    entry.coverageState,
    entry.indexingState,
    entry.lastCrawlAt,
    entry.googleCanonical,
    nowIso,
    entry.ok ? null : (entry.error || 'Ошибка проверки').slice(0, 240),
  ));

  for (let i = 0; i < statements.length; i += 40) {
    await db.batch(statements.slice(i, i + 40));
  }
}

export async function runDailyIndexingPipeline(
  env: Env,
  db: D1Database,
  options: {
    triggerSource: 'manual' | 'cron';
    request?: Request;
    waitUntil?: (promise: Promise<unknown>) => void;
    force?: boolean;
  },
): Promise<{
  executed: boolean;
  reason?: string;
  day: string;
  selectedUrls: string[];
  summary: string;
  details: Record<string, unknown>;
}> {
  const now = new Date();
  const clock = tashkentClock(now);
  const settings = await readIndexingSettings(db);

  if (options.triggerSource === 'cron' && !options.force) {
    if (!settings.autoEnabled) {
      return {
        executed: false,
        reason: 'auto_disabled',
        day: clock.day,
        selectedUrls: [],
        summary: 'Авто-индексация выключена в настройках.',
        details: {},
      };
    }
    const targetMinute = settings.scheduleHour * 60 + settings.scheduleMinute;
    if (clock.minuteOfDay < targetMinute) {
      return {
        executed: false,
        reason: 'before_schedule',
        day: clock.day,
        selectedUrls: [],
        summary: `Ещё не наступило время запуска (${String(settings.scheduleHour).padStart(2, '0')}:${String(settings.scheduleMinute).padStart(2, '0')} по Ташкенту).`,
        details: {},
      };
    }
    if (settings.lastAutoRunDay === clock.day) {
      const lastCronRow = await db.prepare(
        `SELECT created_at FROM seo_indexing_runs
         WHERE trigger_source = 'cron' AND channel = 'daily'
         ORDER BY id DESC LIMIT 1`,
      ).first<{ created_at?: string }>().catch(() => null);
      const lastCronRaw = lastCronRow?.created_at ? String(lastCronRow.created_at).trim() : '';
      const lastCronIso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(lastCronRaw)
        ? `${lastCronRaw.replace(' ', 'T')}Z`
        : lastCronRaw;
      const hasCronRunToday = Boolean(lastCronIso && toTashkentDay(lastCronIso) === clock.day);

      // Старая версия ошибочно ставила last_auto_run_day при ручном клике:
      // если сегодня был только ручной запуск, не блокируем плановый cron.
      let poisonedByManualRun = false;
      if (!hasCronRunToday) {
        const lastManualRow = await db.prepare(
          `SELECT created_at FROM seo_indexing_runs
           WHERE trigger_source = 'manual' AND channel = 'daily'
           ORDER BY id DESC LIMIT 1`,
        ).first<{ created_at?: string }>().catch(() => null);
        const manualRaw = lastManualRow?.created_at ? String(lastManualRow.created_at).trim() : '';
        const manualIso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(manualRaw)
          ? `${manualRaw.replace(' ', 'T')}Z`
          : manualRaw;
        poisonedByManualRun = Boolean(manualIso && toTashkentDay(manualIso) === clock.day);
      }

      if (!poisonedByManualRun) {
        return {
          executed: false,
          reason: 'already_ran_today',
          day: clock.day,
          selectedUrls: [],
          summary: `Сегодня (${clock.day}) прогон уже выполнялся.`,
          details: {},
        };
      }
      await db.prepare(
        `UPDATE seo_indexing_settings SET last_auto_run_day = NULL, updated_at = datetime('now') WHERE id = 1`,
      ).run().catch(() => undefined);
    }
    // Атомарная бронь дня: гарантируем наличие строки id=1 с NULL, затем обновляем только если день еще не занят.
    await db.prepare(
      `INSERT INTO seo_indexing_settings (id, updated_at)
       VALUES (1, datetime('now'))
       ON CONFLICT(id) DO NOTHING`,
    ).run();
    const claim = await db.prepare(
      `UPDATE seo_indexing_settings
       SET last_auto_run_day = ?, last_auto_run_at = ?, updated_at = datetime('now')
       WHERE id = 1 AND (last_auto_run_day IS NULL OR last_auto_run_day != ?)`,
    ).bind(clock.day, now.toISOString(), clock.day).run();
    if ((claim.meta?.changes ?? 0) === 0) {
      return {
        executed: false,
        reason: 'already_claimed',
        day: clock.day,
        selectedUrls: [],
        summary: `Сегодня (${clock.day}) прогон уже забронирован другим процессом.`,
        details: {},
      };
    }
  }

  const inventory = await collectIndexableInventory(env, options.request, options.waitUntil);
  const pendingIndexNow = settings.pingIndexNow
    ? selectPrioritizedPendingUrls(inventory.items, settings.dailyLimit, 'indexnow')
    : [];
  const pendingBing = settings.pingBingApi && env.BING_WEBMASTER_API_KEY
    ? selectPrioritizedPendingUrls(inventory.items, settings.dailyLimit, 'bing')
    : [];
  const pendingYandex = settings.pingYandexApi && env.YANDEX_WEBMASTER_TOKEN
    ? selectPrioritizedPendingUrls(inventory.items, Math.min(10, settings.dailyLimit), 'yandex')
    : [];
  const publishedTodayCount = inventory.items.filter((item) => item.publishedToday).length;
  const primaryBatch = pendingIndexNow.length > 0
    ? pendingIndexNow
    : pendingBing.length > 0
      ? pendingBing
      : pendingYandex;
  const pendingArticlesOrCatalog = primaryBatch.filter(
    (item) => item.kind !== 'static' || item.path === '/blog/' || item.path === '/cases/' || item.path === '/',
  );

  if (primaryBatch.length === 0 && publishedTodayCount === 0) {
    const summary = 'Новых или обновлённых страниц для отправки сегодня нет — повторный спам в поисковики не отправлен.';
    await recordIndexingRun(db, {
      triggerSource: options.triggerSource,
      channel: 'daily',
      status: 'skipped',
      urls: [],
      summary,
    });
    return {
      executed: true,
      day: clock.day,
      selectedUrls: [],
      summary,
      details: { skipped: true },
    };
  }

  const newPaths = inventory.visibleArticles
    .filter((article) => toTashkentDay(article.publishedAt) === clock.day)
    .map((article) => getArticlePath(article));
  const cacheResult = await refreshSitemapCaches(env, inventory.siteUrl, newPaths);

  const details: Record<string, unknown> = { cache: cacheResult };
  const summaryParts: string[] = [];
  let hasSuccess = false;
  let hasFailure = false;

  if (settings.pingIndexNow && pendingIndexNow.length > 0) {
    const inowRes = await submitToIndexNow(env, inventory.siteUrl, pendingIndexNow.map((item) => item.url));
    await persistUrlChannelResults(db, 'indexnow', pendingIndexNow, inowRes.ok, inowRes.error);
    details.indexnow = inowRes;
    if (inowRes.ok) {
      hasSuccess = true;
      summaryParts.push(`IndexNow (Bing/Яндекс): ${inowRes.acceptedCount} URL`);
    } else {
      hasFailure = true;
      summaryParts.push(`IndexNow ошибка: ${inowRes.error || inowRes.status}`);
    }
  }

  if (settings.pingGscSitemap && gscCredentials(env)) {
    const gscRes = await submitGscSitemap(env, inventory.siteUrl);
    details.gscSitemap = gscRes;
    await db.prepare(
      `INSERT INTO seo_indexing_settings (id, last_gsc_sitemap_at, last_gsc_sitemap_status, updated_at)
       VALUES (1, ?, ?, datetime('now'))
       ON CONFLICT(id) DO UPDATE SET last_gsc_sitemap_at = excluded.last_gsc_sitemap_at, last_gsc_sitemap_status = excluded.last_gsc_sitemap_status, updated_at = datetime('now')`,
    ).bind(now.toISOString(), gscRes.ok ? 'ok' : (gscRes.error || `HTTP ${gscRes.status}`).slice(0, 200)).run();
    if (gscRes.ok) {
      hasSuccess = true;
      summaryParts.push('Google Sitemap обновлён');
    } else {
      hasFailure = true;
      summaryParts.push(`Google Sitemap: ${gscRes.error || `HTTP ${gscRes.status}`}`);
    }
  }

  if (settings.pingBingApi && env.BING_WEBMASTER_API_KEY && pendingBing.length > 0) {
    const bingRes = await submitToBingWebmaster(env, inventory.siteUrl, pendingBing.map((item) => item.url));
    await persistUrlChannelResults(db, 'bing', pendingBing, bingRes.ok, bingRes.error);
    details.bing = bingRes;
    if (bingRes.ok) {
      hasSuccess = true;
      summaryParts.push(`Bing API: ${bingRes.acceptedCount} URL`);
    } else {
      hasFailure = true;
      summaryParts.push(`Bing API ошибка: ${bingRes.error}`);
    }
  }

  if (settings.pingYandexApi && env.YANDEX_WEBMASTER_TOKEN) {
    const yandexCap = env.YANDEX_WEBMASTER_HOST_ID ? 8 : 7;
    const yandexLimit = Math.min(yandexCap, settings.dailyLimit);
    const yaPendingList = pendingYandex.slice(0, yandexLimit);
    if (yaPendingList.length > 0) {
      const yaRes = await submitToYandexWebmaster(env, inventory.siteUrl, yaPendingList.map((item) => item.url));
      const acceptedSet = new Set(yaRes.acceptedUrls);
      const yaSucceeded = yaPendingList.filter((item) => acceptedSet.has(item.url));
      const yaFailed = yaPendingList.filter((item) => !acceptedSet.has(item.url)).slice(0, yaRes.failedCount);
      if (yaSucceeded.length > 0) {
        await persistUrlChannelResults(db, 'yandex', yaSucceeded, true);
      }
      if (yaFailed.length > 0) {
        await persistUrlChannelResults(db, 'yandex', yaFailed, false, yaRes.error);
      }
      details.yandex = yaRes;
      if (yaRes.ok) {
        hasSuccess = true;
        summaryParts.push(`Яндекс Вебмастер: ${yaRes.acceptedCount} URL`);
      } else {
        hasFailure = true;
        summaryParts.push(`Яндекс API: ${yaRes.error}`);
      }
    }
  }

  if (settings.triggerDeployHook && (pendingArticlesOrCatalog.length > 0 || publishedTodayCount > 0)) {
    const deployRes = await triggerStaticRebuild(env, db, { manual: false });
    details.deployHook = deployRes;
    if (deployRes.triggered) {
      summaryParts.push('запущена пересборка статики');
    }
  }

  const finalStatus = hasSuccess && !hasFailure ? 'ok' : hasSuccess ? 'partial' : 'error';
  const summary = summaryParts.join(' · ') || 'Нет активных каналов отправки.';
  const selectedUrls = Array.from(new Set(primaryBatch.map((item) => item.url)));

  await recordIndexingRun(db, {
    triggerSource: options.triggerSource,
    channel: 'daily',
    status: finalStatus,
    urls: selectedUrls,
    summary,
    details,
  });

  return {
    executed: true,
    day: clock.day,
    selectedUrls,
    summary,
    details,
  };
}

function parseSqliteOrIsoMs(raw: string | null | undefined): number {
  if (!raw) return 0;
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(raw)
    ? `${raw.replace(' ', 'T')}Z`
    : raw;
  const ts = Date.parse(normalized);
  return Number.isFinite(ts) ? ts : 0;
}

/**
 * Фоновое самолечение ошибок проверки Google и ежедневное обновление статусов
 * по расписанию внешнего Cloudflare Worker (без перегрузки лимита subrequests).
 *
 * - До времени запуска (`before_schedule`): повторно проверяет до 5 URL с `google_error`,
 *   которые не проверялись дольше 30 минут.
 * - После дневного прогона (`already_ran_today`): один раз в сутки (минимум через 10 мин
 *   после основного прогона, то есть на тике ~22:45) проверяет до 10 приоритетных URL
 *   (ошибки -> ещё не проверенные -> давно не проверявшиеся `не в индексе`).
 */
export async function runCronBackgroundGoogleMaintenance(
  env: Env,
  db: D1Database,
  options: {
    reason: 'before_schedule' | 'already_ran_today';
    request?: Request;
    waitUntil?: (promise: Promise<unknown>) => void;
  },
): Promise<{
  ran: boolean;
  checkedCount: number;
  indexedNow: number;
  summary?: string;
}> {
  if (!gscCredentials(env)) {
    return { ran: false, checkedCount: 0, indexedNow: 0 };
  }

  const now = new Date();
  const { day: todayDay } = tashkentClock(now);
  const nowMs = now.getTime();
  const recentRuns = await readRecentIndexingRuns(db, 20);

  if (options.reason === 'already_ran_today') {
    const lastDailyCron = recentRuns.find(
      (run) => run.triggerSource === 'cron' && run.channel === 'daily',
    );
    if (!lastDailyCron || nowMs - parseSqliteOrIsoMs(lastDailyCron.createdAt) < 10 * 60_000) {
      return { ran: false, checkedCount: 0, indexedNow: 0 };
    }
    const alreadyInspectedToday = recentRuns.some(
      (run) => run.triggerSource === 'cron'
        && run.channel === 'google_inspect'
        && toTashkentDay(parseSqliteOrIsoMs(run.createdAt) ? new Date(parseSqliteOrIsoMs(run.createdAt)).toISOString() : null) === todayDay,
    );
    if (alreadyInspectedToday) {
      return { ran: false, checkedCount: 0, indexedNow: 0 };
    }
  }

  const inventory = await collectIndexableInventory(env, options.request, options.waitUntil);
  let candidates: InventoryUrlItem[];
  if (options.reason === 'before_schedule') {
    candidates = inventory.items
      .filter((item) => {
        if (!item.state?.googleError || item.state.googleVerdict) return false;
        const lastCheckMs = parseSqliteOrIsoMs(item.state.googleInspectedAt);
        return nowMs - lastCheckMs >= 30 * 60_000;
      })
      .slice(0, 5);
  } else {
    const errorUrls = selectUrlsForGoogleInspection(inventory.items, 10, 'errors');
    const uncheckedUrls = selectUrlsForGoogleInspection(inventory.items, 10, 'unchecked');
    const staleMissing = inventory.items.filter((item) => {
      if (!item.state?.googleVerdict || item.state.googleVerdict === 'PASS') return false;
      const lastCheckMs = parseSqliteOrIsoMs(item.state.googleInspectedAt);
      return nowMs - lastCheckMs >= 48 * 3600_000;
    });
    const combined: InventoryUrlItem[] = [];
    const seen = new Set<string>();
    for (const item of [...errorUrls, ...uncheckedUrls, ...staleMissing]) {
      if (seen.has(item.url)) continue;
      seen.add(item.url);
      combined.push(item);
      if (combined.length >= 10) break;
    }
    candidates = combined;
  }

  if (candidates.length === 0) {
    return { ran: false, checkedCount: 0, indexedNow: 0 };
  }

  const res = await inspectGoogleUrls(env, candidates.map((item) => item.url));
  const byUrl = new Map(candidates.map((item) => [item.url, item]));
  await persistGoogleInspectionResults(
    db,
    res.inspected.map((entry) => {
      const meta = byUrl.get(entry.url);
      return {
        ...entry,
        path: meta?.path || new URL(entry.url).pathname,
        contentStamp: meta?.contentStamp || 'v1',
      };
    }),
  );

  const checkedOk = res.inspected.filter((entry) => entry.ok).length;
  const indexedNow = res.inspected.filter((entry) => entry.ok && entry.verdict === 'PASS').length;
  const summary = options.reason === 'before_schedule'
    ? `Автоповтор ошибок Google: проверено ${checkedOk} из ${res.inspected.length} (в индексе: ${indexedNow}).`
    : `Автопроверка Google после дневного пакета: ${checkedOk} из ${res.inspected.length} URL (в индексе: ${indexedNow}).`;

  await recordIndexingRun(db, {
    triggerSource: 'cron',
    channel: 'google_inspect',
    status: res.ok ? (checkedOk === res.inspected.length ? 'ok' : 'partial') : 'error',
    urls: candidates.map((item) => item.url),
    summary,
    details: { reason: options.reason, indexedNow, checkedOk, total: res.inspected.length },
  });

  return {
    ran: true,
    checkedCount: checkedOk,
    indexedNow,
    summary,
  };
}
