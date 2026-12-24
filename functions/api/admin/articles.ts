import { CACHE_CONTROL } from '../../_lib/cache';
import { buildSeoCacheTargets, invalidateSeoCaches, purgeCloudflareEdgeCache } from '../../_lib/article-cache';
import { verifyAdminPassword } from '../../_lib/auth';
import { enforceRateLimit } from '../../_lib/rate-limit';
import { fetchArticlesFromJsonBin, writeArticlesToJsonBin } from '../../_lib/jsonbin';
import {
  deleteArticleFromD1,
  fetchArticleFromD1,
  fetchArticleSummariesFromD1,
  fetchArticlesFromD1,
  fetchOtherSlugForArticleIdFromD1,
  nextArticleIdFromD1,
  writeArticleToD1,
  writeArticlesToD1,
  type ArticleWriteGuard,
} from '../../_lib/d1';
import {
  fetchArticlesWithFallback,
  isPublishedArticle,
  persistD1ArticlesSnapshot,
  scheduleD1ArticlesSnapshot,
  shouldUseD1Articles,
} from '../../_lib/articles';
import { getArticlePath } from '../../_lib/seo';
import { json, readCappedJsonBody } from '../../_lib/http';
import { isMissingSchemaError } from '../../_lib/migration-guard';
import {
  articleContentStamp,
  persistUrlChannelResults,
  recordIndexingRun,
  submitToIndexNow,
} from '../../_lib/seo-indexing';
import type { Article, Env } from '../../_lib/types';

interface AuthPayload {
  password?: string;
}

interface UpdatePayload {
  password?: string;
  articles?: Article[];
}

interface SingleUpdatePayload {
  password?: string;
  article?: Article;
  /** `create` — новая статья, `update` — правка открытой (DA-02, DA-03). */
  mode?: 'create' | 'update';
  /** `updatedAt` статьи на момент открытия в редакторе. */
  expected_updated_at?: string;
  /** Дату выхода очистили в форме (DA-45). */
  clear_published_at?: boolean;
}

const MAX_ARTICLES = 500;
const MAX_CONTENT_LENGTH = 120_000;
const MAX_TEXT_LENGTH = 2_000;
const PROTECTED_ARTICLE_SLUG = 'kak-meta-ads-i-google-ads-sozdayut-effektivnuyu-voronku-prodazh';

function getSiteUrl(env: Env, request: Request): string {
  if (env.SITE_URL) return env.SITE_URL.replace(/\/$/, '');
  const { origin } = new URL(request.url);
  return origin.replace(/\/$/, '');
}

async function notifyIndexNow(env: Env, siteUrl: string, updatedArticles: Article[]): Promise<void> {
  // Только опубликованные статьи и их реальные адреса: кейсы живут на /cases/,
  // черновики и запланированные на будущее отдают 404 — пинговать их рано.
  const published = updatedArticles.filter((article) => isPublishedArticle(article));
  if (published.length === 0) return;

  const items = published.slice(0, 50).map((article) => {
    const path = getArticlePath(article);
    return {
      url: `${siteUrl}${path}`,
      path,
      contentStamp: articleContentStamp(article),
    };
  });

  const result = await submitToIndexNow(env, siteUrl, items.map((item) => item.url));

  if (env.DB) {
    try {
      await persistUrlChannelResults(env.DB, 'indexnow', items, result.ok, result.error);
      await recordIndexingRun(env.DB, {
        triggerSource: 'publish',
        channel: 'indexnow',
        status: result.ok ? 'ok' : 'error',
        urls: items.map((item) => item.url),
        summary: result.ok
          ? `Автопинг при сохранении: IndexNow принял ${result.acceptedCount} URL.`
          : `Автопинг при сохранении: ${result.error || `HTTP ${result.status}`}`,
        details: result,
      });
    } catch (error) {
      if (!isMissingSchemaError(error)) {
        console.warn('[indexnow] Не удалось записать журнал отправки:', error);
      }
    }
  }

  if (!result.ok && result.endpoint) {
    throw new Error(result.error || `IndexNow HTTP ${result.status}`);
  }
}

function isValidArticlePayload(article: Article): boolean {
  if (!article) return false;
  if (String(article.title || '').trim().length === 0) return false;
  if (String(article.slug || '').trim().length === 0) return false;
  if (String(article.content || '').length > MAX_CONTENT_LENGTH) return false;
  if (String(article.description || '').length > MAX_TEXT_LENGTH) return false;
  if (String(article.seoTitle || '').length > 120) return false;
  if (String(article.seoDescription || '').length > 220) return false;
  if ((article.tags || []).length > 20) return false;
  if ((article.keyTakeaways || []).length > 20) return false;
  if ((article.faq || []).length > 20) return false;
  if (article.status && article.status !== 'draft' && article.status !== 'published') return false;
  if (article.caseData && JSON.stringify(article.caseData).length > 4_000) return false;
  return true;
}

function findProtectedArticle(articles: Article[]): Article | undefined {
  return articles.find((article) => article.slug === PROTECTED_ARTICLE_SLUG);
}

function comparableProtectedArticle(article: Article): Record<string, unknown> {
  return {
    slug: article.slug || '',
    title: article.title || '',
    category: article.category || '',
    readTime: article.readTime || '',
    date: article.date || '',
    description: article.description || '',
    content: article.content || '',
    image: article.image || '',
    seoTitle: article.seoTitle || '',
    seoDescription: article.seoDescription || '',
    publishedAt: article.publishedAt || '',
    tags: article.tags || [],
    summary: article.summary || '',
    keyTakeaways: article.keyTakeaways || [],
    faq: article.faq || [],
    status: article.status || 'published',
  };
}

function isProtectedArticleUnchanged(existing: Article[], incoming: Article[]): boolean {
  const currentProtected = findProtectedArticle(existing);
  if (!currentProtected) return true;

  const nextProtected = findProtectedArticle(incoming);
  if (!nextProtected) return false;

  return JSON.stringify(comparableProtectedArticle(currentProtected)) === JSON.stringify(comparableProtectedArticle(nextProtected));
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const rateLimited = await enforceRateLimit(request, 'admin');
  if (rateLimited) return rateLimited;

  const payload = (await readCappedJsonBody(request)) as AuthPayload;
  const password = String(request.headers.get('X-Admin-Password') || payload?.password || '');

  if (!verifyAdminPassword(password, env)) {
    return json(
      { success: false, error: 'Unauthorized' },
      {
        status: 401,
        headers: { 'Cache-Control': CACHE_CONTROL.noStore },
      },
    );
  }

  return json(
    { success: true },
    {
      headers: { 'Cache-Control': CACHE_CONTROL.noStore },
    },
  );
};

export const onRequestGet: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const rateLimited = await enforceRateLimit(request, 'admin');
  if (rateLimited) return rateLimited;

  const password = String(request.headers.get('X-Admin-Password') || '');

  if (!verifyAdminPassword(password, env)) {
    return json(
      { success: false, error: 'Unauthorized' },
      {
        status: 401,
        headers: { 'Cache-Control': CACHE_CONTROL.noStore },
      },
    );
  }

  const url = new URL(request.url);
  const requestedSlug = String(url.searchParams.get('slug') || '').trim();
  const summaryView = url.searchParams.get('view') === 'summary';
  const useD1 = shouldUseD1Articles(env) && Boolean(env.DB);

  try {
    if (requestedSlug) {
      if (!isValidAdminSlug(requestedSlug)) {
        return json({ success: false, error: 'Некорректный адрес статьи' }, { status: 400, headers: { 'Cache-Control': CACHE_CONTROL.noStore } });
      }
      // Одна статья целиком — вместе с черновиками и запланированными: это
      // админка, а не публичная выдача. Точечное чтение из D1, при сбое —
      // общая цепочка со снимком.
      const direct = useD1 ? await fetchArticleFromD1(env, requestedSlug).catch(() => null) : null;
      const article = direct
        ?? (await fetchArticlesWithFallback(env, request, waitUntil)).find((item) => item.slug === requestedSlug)
        ?? null;
      if (!article) {
        return json({ success: false, error: 'Статья не найдена' }, { status: 404, headers: { 'Cache-Control': CACHE_CONTROL.noStore } });
      }
      return json({ success: true, article }, { headers: { 'Cache-Control': CACHE_CONTROL.noStore } });
    }

    // Список без текстов: при шестистах статьях полные тела весят мегабайты,
    // а списку нужны только заголовок, статус и даты. Текст редактор
    // догружает по слагу при открытии.
    const summaries = summaryView && useD1
      ? await fetchArticleSummariesFromD1(env).catch(() => null)
      : null;
    const articles = summaries ?? await fetchArticlesWithFallback(env, request, waitUntil);
    articles.sort((a, b) => Number(a.id || 0) - Number(b.id || 0));
    const payload = summaryView
      ? articles.map((article) => ({ ...article, content: '', _summary: true }))
      : articles;

    return json(
      { success: true, articles: payload },
      {
        headers: { 'Cache-Control': CACHE_CONTROL.noStore },
      },
    );
  } catch (error) {
    return json(
      {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to load admin articles',
      },
      {
        status: 503,
        headers: { 'Cache-Control': CACHE_CONTROL.noStore },
      },
    );
  }
};

export const onRequestPut: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const rateLimited = await enforceRateLimit(request, 'admin');
  if (rateLimited) return rateLimited;

  const payload = (await readCappedJsonBody(request)) as UpdatePayload;
  // Пароль берётся и из заголовка: после перезагрузки /admin сессия
  // восстанавливается по cookie, и `_middleware.ts` подставляет пароль только
  // в заголовок. Читая одно лишь тело, сохранение отвечало «Unauthorized»,
  // пока владелец не выйдет и не войдёт заново.
  const password = String(request.headers.get('X-Admin-Password') || payload?.password || '');

  if (!verifyAdminPassword(password, env)) {
    return json(
      { success: false, error: 'Unauthorized' },
      {
        status: 401,
        headers: { 'Cache-Control': CACHE_CONTROL.noStore },
      },
    );
  }

  if (!Array.isArray(payload?.articles)) {
    return json(
      { success: false, error: 'Не передан список статей' },
      {
        status: 400,
        headers: { 'Cache-Control': CACHE_CONTROL.noStore },
      },
    );
  }
  if (payload.articles.length > MAX_ARTICLES) {
    return json(
      { success: false, error: `Полная замена списка ограничена ${MAX_ARTICLES} статьями. Сохраняйте отдельные статьи без замены всего каталога.` },
      {
        status: 400,
        headers: { 'Cache-Control': CACHE_CONTROL.noStore },
      },
    );
  }
  if (!payload.articles.every((article) => isValidArticlePayload(article as Article))) {
    return json(
      { success: false, error: 'Статья не сохранена: заполните обязательные поля и проверьте, что текст не слишком большой' },
      {
        status: 400,
        headers: { 'Cache-Control': CACHE_CONTROL.noStore },
      },
    );
  }

  try {
    const useD1 = shouldUseD1Articles(env);
    const existing = useD1 ? await fetchArticlesFromD1(env) : await fetchArticlesFromJsonBin(env);

    if (!isProtectedArticleUnchanged(existing, payload.articles)) {
      return json(
        {
          success: false,
          error: `Protected article "${PROTECTED_ARTICLE_SLUG}" cannot be changed through admin updates`,
        },
        {
          status: 409,
          headers: { 'Cache-Control': CACHE_CONTROL.noStore },
        },
      );
    }

    if (existing.length > 0 && payload.articles.length === 0) {
      return json(
        { success: false, error: 'Пустой список статей не может заменить опубликованный блог' },
        {
          status: 400,
          headers: { 'Cache-Control': CACHE_CONTROL.noStore },
        },
      );
    }

    const articlesWithStatus = payload.articles.map((article, index) => ({
      ...article,
      id: index + 1,
      status: article.status || 'published',
    }));

    const updated = useD1
      ? await writeArticlesToD1(env, articlesWithStatus, existing)
      : await writeArticlesToJsonBin(env, articlesWithStatus, existing);

    if (useD1) {
      scheduleD1ArticlesSnapshot(env, updated, waitUntil);
    }

    const existingBySlug = new Map(existing.map((article) => [article.slug, article]));
    const changedPublished = updated.filter((article) => {
      if (!isPublishedArticle(article)) return false;
      const prev = existingBySlug.get(article.slug);
      if (!prev || !isPublishedArticle(prev)) return true;
      return (
        prev.title !== article.title
        || prev.description !== article.description
        || prev.content !== article.content
        || prev.image !== article.image
        || prev.publishedAt !== article.publishedAt
        || prev.updatedAt !== article.updatedAt
      );
    });

    const changedSlugs = Array.from(new Set(
      updated
        .filter((article) => {
          const prev = existingBySlug.get(article.slug);
          return !prev
            || prev.status !== article.status
            || prev.publishedAt !== article.publishedAt
            || prev.updatedAt !== article.updatedAt
            || prev.title !== article.title;
        })
        .map((article) => article.slug),
    ));
    const removedSlugs = existing
      .filter((article) => !updated.some((item) => item.slug === article.slug))
      .map((article) => article.slug);
    const purgeSlugs = Array.from(new Set([...changedSlugs, ...removedSlugs]));
    const siteUrl = getSiteUrl(env, request);
    const cacheTargets = buildSeoCacheTargets(siteUrl, purgeSlugs);

    const invalidationPromise = invalidateSeoCaches(cacheTargets);
    waitUntil(invalidationPromise.then(() => undefined));
    waitUntil(purgeCloudflareEdgeCache(env, cacheTargets).then(() => undefined));
    if (changedPublished.length > 0) {
      waitUntil(notifyIndexNow(env, siteUrl, changedPublished).catch(() => console.warn('[indexnow] Notification failed')));
    }

    const invalidationReport = await invalidationPromise;

    return json(
      {
        success: true,
        articles: updated,
        cacheInvalidationAttempted: true,
        globalPurgeConfigured: Boolean(env.CF_ZONE_ID && env.CF_CACHE_PURGE_TOKEN),
        siteUrlUsed: siteUrl,
        requestOrigin: new URL(request.url).origin.replace(/\/$/, ''),
        invalidatedPathsCount: invalidationReport.successful.length,
        invalidationTargetsCount: invalidationReport.targets.length,
        invalidationFailedCount: invalidationReport.failed.length,
        invalidationSkippedCount: invalidationReport.skipped.length,
        invalidationAbsentCount: invalidationReport.absent.length,
      },
      {
        headers: {
          'Cache-Control': CACHE_CONTROL.noStore,
        },
      },
    );
  } catch (error) {
    return json(
      {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to save articles',
      },
      {
        status: 502,
        headers: { 'Cache-Control': CACHE_CONTROL.noStore },
      },
    );
  }
};

function isValidAdminSlug(value: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) && value.length <= 200;
}

function protectedArticleError(): Response {
  return json(
    { success: false, error: `Protected article "${PROTECTED_ARTICLE_SLUG}" cannot be changed through admin updates` },
    { status: 409, headers: { 'Cache-Control': CACHE_CONTROL.noStore } },
  );
}

/**
 * Сохранение идёт по слагу, поэтому смена адреса у сохранённой статьи молча
 * создавала вторую копию: старая страница оставалась, новая дублировала текст,
 * а удаление старой давало 404 без переадресации и потерю позиций.
 * Переименования с 301 нет — адрес сохранённой статьи не меняется.
 */
function slugChangeError(currentSlug: string): Response {
  return json(
    {
      success: false,
      code: 'SLUG_CHANGE_FORBIDDEN',
      currentSlug,
      error: `Адрес сохранённой статьи менять нельзя: старая страница /${currentSlug} останется, а новая станет её дублем. Верните прежний адрес.`,
    },
    { status: 409, headers: { 'Cache-Control': CACHE_CONTROL.noStore } },
  );
}

/** id сохранённой статьи из payload; 0 — новая статья или копия. */
function incomingArticleId(article: Article): number {
  const id = Number(article.id);
  return Number.isInteger(id) && id > 0 ? id : 0;
}

/**
 * Сохранение ОДНОЙ статьи по слагу. Режим списка (PUT) остался для удаления
 * и перестановки, но редактор и импорт ходят сюда: список из тринадцати
 * статей уже весил 168 КБ при лимите тела 256 КБ, и на двадцатой статье
 * сохранение целиком просто перестало бы проходить.
 *
 * Остальные статьи не трогаются: id не перенумеровываются, отсутствующие
 * слаги не удаляются. Защита опорной статьи действует так же, как в PUT.
 */
const UPLOAD_KEY_PATTERN = /uploads\/[^\s"'<>()\\]+/g;

/** Ключи файлов медиатеки, на которые ссылается статья: без параметров и якоря. */
function referencedUploadKeys(article: Article): Set<string> {
  const text = [article.image, article.content, article.caseData ? JSON.stringify(article.caseData) : ''].filter(Boolean).join('\n');
  const keys = new Set<string>();
  for (const match of text.matchAll(UPLOAD_KEY_PATTERN)) {
    let key = match[0].split(/[?#]/, 1)[0].replace(/[.,;:!?]+$/, '');
    try { key = decodeURIComponent(key); } catch { /* ссылка не в URL-кодировке */ }
    keys.add(key);
  }
  return keys;
}

/**
 * Новые ссылки статьи на файлы медиатеки должны вести на существующие
 * файлы (DA-77, DA-80): восстановление старой версии с уже удалённой
 * обложкой или сохранение, проскочившее между проверкой и удалением файла,
 * раньше записывали ссылку в пустоту. Проверяются только ссылки, которых в
 * сохранённой статье не было, — старая битая ссылка сохранение не блокирует.
 */
async function missingNewUploads(env: Env, incoming: Article, existing: Article | null): Promise<string[]> {
  if (!env.BUCKET) return [];
  const before = existing ? referencedUploadKeys(existing) : new Set<string>();
  const added = [...referencedUploadKeys(incoming)].filter((key) => !before.has(key)).slice(0, 30);
  const missing: string[] = [];
  for (const key of added) {
    if (!(await env.BUCKET.head(key))) missing.push(key);
  }
  return missing;
}

function missingUploadsError(missing: string[]): Response {
  const names = missing.slice(0, 3).map((key) => `«${key.split('/').pop()}»`).join(', ') + (missing.length > 3 ? ` и ещё ${missing.length - 3}` : '');
  return json(
    {
      success: false,
      code: 'MEDIA_MISSING',
      missing,
      error: `В статье есть ссылки на файлы, которых уже нет в медиатеке: ${names}. Выберите для них другие файлы — текст остался в редакторе.`,
    },
    { status: 409, headers: { 'Cache-Control': CACHE_CONTROL.noStore } },
  );
}

function articleConflictError(current: Article): Response {
  return json(
    {
      success: false,
      code: 'ARTICLE_CONFLICT',
      error: 'Статью уже сохранили в другой вкладке или окне. Ваш текст остался в редакторе: скопируйте нужное, откройте статью заново и перенесите правки.',
      current: { slug: current.slug, title: current.title, updatedAt: current.updatedAt },
    },
    { status: 409, headers: { 'Cache-Control': CACHE_CONTROL.noStore } },
  );
}

function articleGoneError(): Response {
  return json(
    {
      success: false,
      code: 'ARTICLE_DELETED',
      error: 'Эту статью удалили, пока она была открыта. Сохранение её не вернёт; текст остался в редакторе — создайте новую статью, если она нужна.',
    },
    { status: 409, headers: { 'Cache-Control': CACHE_CONTROL.noStore } },
  );
}

function slugTakenError(current: Article): Response {
  return json(
    {
      success: false,
      code: 'SLUG_TAKEN',
      error: `Адрес «${current.slug}» уже занят статьёй «${current.title}». Выберите другой адрес.`,
    },
    { status: 409, headers: { 'Cache-Control': CACHE_CONTROL.noStore } },
  );
}

export const onRequestPatch: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const rateLimited = await enforceRateLimit(request, 'admin');
  if (rateLimited) return rateLimited;

  const payload = (await readCappedJsonBody(request)) as SingleUpdatePayload;
  const password = String(request.headers.get('X-Admin-Password') || payload?.password || '');

  if (!verifyAdminPassword(password, env)) {
    return json({ success: false, error: 'Unauthorized' }, { status: 401, headers: { 'Cache-Control': CACHE_CONTROL.noStore } });
  }

  const incoming = payload?.article;
  if (!incoming || typeof incoming !== 'object' || !isValidArticlePayload(incoming)) {
    return json(
      { success: false, error: 'Статья не сохранена: заполните обязательные поля и проверьте, что текст не слишком большой' },
      { status: 400, headers: { 'Cache-Control': CACHE_CONTROL.noStore } },
    );
  }

  const slug = String(incoming.slug || '').trim();
  if (!isValidAdminSlug(slug)) {
    return json({ success: false, error: 'Некорректный адрес статьи' }, { status: 400, headers: { 'Cache-Control': CACHE_CONTROL.noStore } });
  }

  try {
    const useD1 = shouldUseD1Articles(env);
    let existing: Article | null = null;
    let saved: Article | null = null;

    // Статья с id пришла под адресом, которого у неё нет: это смена адреса,
    // а не новая статья. Id в схеме не уникален, поэтому ищется именно
    // «строка с этим id под другим слагом», а не наличие id вообще.
    // Копия из редактора и импорт из файлов id не передают.
    const incomingId = incomingArticleId(incoming);

    // Режим записи из админки (DA-02, DA-03, DA-05). Старые клиенты и импорт
    // режима не передают и пишут прежним upsert.
    const mode = payload?.mode === 'create' || payload?.mode === 'update' ? payload.mode : undefined;
    const expectedUpdatedAt = typeof payload?.expected_updated_at === 'string' ? payload.expected_updated_at : null;

    if (useD1) {
      existing = await fetchArticleFromD1(env, slug);
      if (mode === 'update' && !existing) return articleGoneError();
      if (mode === 'create' && existing) return slugTakenError(existing);
      if (mode === 'update' && existing && (existing.updatedAt || null) !== expectedUpdatedAt) return articleConflictError(existing);
      if (incomingId && Number(existing?.id) !== incomingId) {
        const currentSlug = await fetchOtherSlugForArticleIdFromD1(env, incomingId, slug);
        if (currentSlug) return slugChangeError(currentSlug);
      }
      if (!isProtectedArticleUnchanged(existing ? [existing] : [], [incoming])) return protectedArticleError();
      if (mode) {
        const missing = await missingNewUploads(env, incoming, existing);
        if (missing.length) return missingUploadsError(missing);
      }
      const article: Article = {
        ...incoming,
        slug,
        id: existing?.id ?? await nextArticleIdFromD1(env),
        status: incoming.status || 'published',
        // Закреплением на главной управляет только PUT articles-featured:
        // значение из тела не принимается, остаётся сохранённое.
        featuredOrder: existing?.featuredOrder ?? undefined,
      };
      // Будущую дату очистили и публикуют (DA-45): статья выходит сейчас.
      // Пустое поле без этого флага по-прежнему значит «дату не трогали», а
      // дату уже вышедшей статьи очистка не сдвигает.
      if (
        payload?.clear_published_at === true
        && !incoming.publishedAt
        && article.status !== 'draft'
        && existing?.publishedAt
        && Date.parse(existing.publishedAt) > Date.now()
      ) {
        article.publishedAt = new Date().toISOString();
      }
      const guard: ArticleWriteGuard | undefined = mode === 'create'
        ? { mode: 'create' }
        : mode === 'update' ? { mode: 'update', expectedUpdatedAt } : undefined;
      saved = await writeArticleToD1(env, article, existing, guard);
      if (!saved && guard) {
        // Условие не выполнилось между чтением и записью: другая вкладка
        // успела сохранить, удалить статью или занять адрес.
        const current = await fetchArticleFromD1(env, slug);
        if (guard.mode === 'create') return current ? slugTakenError(current) : articleGoneError();
        return current ? articleConflictError(current) : articleGoneError();
      }
      waitUntil(persistD1ArticlesSnapshot(env));
    } else {
      const all = await fetchArticlesFromJsonBin(env);
      existing = all.find((article) => article.slug === slug) ?? null;
      if (incomingId && Number(existing?.id) !== incomingId) {
        const renamed = all.find((article) => Number(article.id) === incomingId && article.slug !== slug);
        if (renamed) return slugChangeError(renamed.slug);
      }
      if (!isProtectedArticleUnchanged(existing ? [existing] : [], [incoming])) return protectedArticleError();
      const article: Article = {
        ...incoming,
        slug,
        id: existing?.id ?? Math.max(0, ...all.map((item) => Number(item.id) || 0)) + 1,
        status: incoming.status || 'published',
        // JSONBin заменяет статью целиком — без этого старый порядок на
        // главной терялся при любом сохранении текста.
        featuredOrder: existing?.featuredOrder ?? undefined,
      };
      const next = existing ? all.map((item) => (item.slug === slug ? article : item)) : [...all, article];
      const updated = await writeArticlesToJsonBin(env, next, all);
      saved = updated.find((item) => item.slug === slug) ?? null;
    }

    if (!saved) {
      return json({ success: false, error: 'Статья не сохранилась в базе. Повторите сохранение' }, { status: 502, headers: { 'Cache-Control': CACHE_CONTROL.noStore } });
    }

    const siteUrl = getSiteUrl(env, request);
    const cacheTargets = buildSeoCacheTargets(siteUrl, [slug]);
    const invalidationPromise = invalidateSeoCaches(cacheTargets);
    waitUntil(invalidationPromise.then(() => undefined));
    waitUntil(purgeCloudflareEdgeCache(env, cacheTargets).then(() => undefined));
    waitUntil(notifyIndexNow(env, siteUrl, [saved]).catch(() => console.warn('[indexnow] Notification failed')));
    const invalidationReport = await invalidationPromise;

    return json(
      {
        success: true,
        article: saved,
        created: !existing,
        cacheInvalidationAttempted: true,
        globalPurgeConfigured: Boolean(env.CF_ZONE_ID && env.CF_CACHE_PURGE_TOKEN),
        invalidatedPathsCount: invalidationReport.successful.length,
        invalidationTargetsCount: invalidationReport.targets.length,
        invalidationFailedCount: invalidationReport.failed.length,
        invalidationSkippedCount: invalidationReport.skipped.length,
        invalidationAbsentCount: invalidationReport.absent.length,
      },
      { headers: { 'Cache-Control': CACHE_CONTROL.noStore } },
    );
  } catch (error) {
    return json(
      { success: false, error: error instanceof Error ? error.message : 'Failed to save article' },
      { status: 502, headers: { 'Cache-Control': CACHE_CONTROL.noStore } },
    );
  }
};

/**
 * Удаление одной статьи по слагу. Через режим списка (PUT) удалять больше
 * нельзя: список в админке приходит без текстов, и отправка его обратно
 * затёрла бы тела всех остальных статей пустыми строками.
 */
export const onRequestDelete: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const rateLimited = await enforceRateLimit(request, 'admin');
  if (rateLimited) return rateLimited;

  const password = String(request.headers.get('X-Admin-Password') || '');
  if (!verifyAdminPassword(password, env)) {
    return json({ success: false, error: 'Unauthorized' }, { status: 401, headers: { 'Cache-Control': CACHE_CONTROL.noStore } });
  }

  const slug = String(new URL(request.url).searchParams.get('slug') || '').trim();
  if (!isValidAdminSlug(slug)) {
    return json({ success: false, error: 'Некорректный адрес статьи' }, { status: 400, headers: { 'Cache-Control': CACHE_CONTROL.noStore } });
  }
  if (slug === PROTECTED_ARTICLE_SLUG) return protectedArticleError();

  try {
    let deleted = false;
    if (shouldUseD1Articles(env)) {
      deleted = await deleteArticleFromD1(env, slug);
      if (deleted) waitUntil(persistD1ArticlesSnapshot(env));
    } else {
      const all = await fetchArticlesFromJsonBin(env);
      const next = all.filter((article) => article.slug !== slug);
      deleted = next.length !== all.length;
      if (deleted) await writeArticlesToJsonBin(env, next, all);
    }

    if (!deleted) {
      return json({ success: false, error: 'Статья не найдена' }, { status: 404, headers: { 'Cache-Control': CACHE_CONTROL.noStore } });
    }

    const siteUrl = getSiteUrl(env, request);
    const cacheTargets = buildSeoCacheTargets(siteUrl, [slug]);
    waitUntil(invalidateSeoCaches(cacheTargets).then(() => undefined));
    waitUntil(purgeCloudflareEdgeCache(env, cacheTargets).then(() => undefined));

    return json({ success: true, deleted: slug }, { headers: { 'Cache-Control': CACHE_CONTROL.noStore } });
  } catch (error) {
    return json(
      { success: false, error: error instanceof Error ? error.message : 'Failed to delete article' },
      { status: 502, headers: { 'Cache-Control': CACHE_CONTROL.noStore } },
    );
  }
};
