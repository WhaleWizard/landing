import { articleCollectionCacheControl, CACHE_CONTROL, matchCache, putCache } from '../_lib/cache';
import {
  fetchArticleWithFallback,
  fetchArticleSummariesWithFallback,
  fetchArticlesWithFallback,
  filterVisibleArticles, shouldUseD1Articles,
} from '../_lib/articles';
import { streamArticleExport } from '../_lib/article-export';
import { hasLargeArticleDataset, fetchArticleSummariesFromD1 } from '../_lib/d1';
import { enforcePublicArticleReadLimit } from '../_lib/article-rate-limit';
import { withManagedArticleAlt } from '../_lib/article-media-alt';
import { json } from '../_lib/http';
import { hasValidAdminSession } from '../_lib/admin-session';
import { headFromGet } from '../_lib/article-page';
import type { Article, Env } from '../_lib/types';

export type PublicArticleSummary = Article & { _summary: true };

export function toPublicArticleSummary(article: Article): PublicArticleSummary {
  const {
    content: _content,
    faq: _faq,
    seoTitle: _seoTitle,
    seoDescription: _seoDescription,
    ...summary
  } = article;
  return {
    ...summary,
    // Keep one stable public shape so older clients remain compatible, but do
    // not send heavy article bodies or SEO/FAQ arrays to listing pages.
    content: '',
    _summary: true,
  };
}

function isValidSlug(value: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const url = new URL(request.url);
  // Два разных обхода кэша, и права у них разные.
  //
  // `?_=<произвольное>` — сбрасыватель кэша админки. Он принимает **любое**
  // значение, поэтому запросы `?_=1`, `?_=2`, `?_=3` и так далее заставляли
  // базу читать все статьи заново на каждый запрос и плодили ключи кэша.
  // Теперь он требует действующую сессию админки (HttpOnly-cookie после входа).
  //
  // Голый пароль в заголовке здесь НЕ принимается: адрес публичный, у него нет
  // ни лимита попыток входа, ни проверки второго фактора из
  // `api/admin/_middleware.ts`, а разные заголовки кэша для верного и
  // неверного пароля превращали его в бесконечный подбор пароля админки.
  // Админка ходит сюда с cookie сессии (`fetchArticles({ bypassCache })`).
  //
  // `?cache=no-store` — фиксированная строка, её использует production-сборка
  // (`scripts/config.js`, `PUBLIC_ARTICLES_URL`), и она ходит без заголовков
  // авторизации. Закрыть её паролем нельзя, не сломав получение свежих статей
  // при сборке, — оставлена открытой осознанно.
  // An unavailable session store cannot grant the admin cache/write bypass.
  // This public route still serves public articles as an anonymous request.
  const adminBypass = url.searchParams.has('_') && await hasValidAdminSession(request, env).catch(() => false);
  const bypassCache = adminBypass || url.searchParams.get('cache') === 'no-store';
  const requestedSlug = String(url.searchParams.get('slug') || '').trim();
  const summaryView = url.searchParams.get('view') === 'summary';

  if (requestedSlug && !isValidSlug(requestedSlug)) {
    return json(
      { error: 'Invalid article slug' },
      { status: 400, headers: { 'Cache-Control': CACHE_CONTROL.noStore } },
    );
  }

  // Ignore parameters that do not change the response. Otherwise each UTM or
  // unauthenticated `?_=...` creates another D1 read and a cache entry that
  // the canonical URLs in buildSeoCacheTargets cannot invalidate.
  const cacheUrl = new URL(url.pathname, url.origin);
  if (requestedSlug) cacheUrl.searchParams.set('slug', requestedSlug);
  else if (summaryView) cacheUrl.searchParams.set('view', 'summary');
  const cacheKey = new Request(cacheUrl.toString(), { method: 'GET' });
  const responseCacheControl = bypassCache ? CACHE_CONTROL.noStore : CACHE_CONTROL.apiArticles;
  if (!bypassCache) {
    try {
      const cached = await matchCache(cacheKey);
      if (cached) return cached;
    } catch {
      // Ignore edge cache failures and continue with live data fetch.
    }
  }

  try {
    if (!adminBypass && (bypassCache || requestedSlug)) {
      const limited = await enforcePublicArticleReadLimit(request, requestedSlug ? 'articles_detail' : 'articles_uncached', env);
      if (limited) return limited;
    }
    if (!requestedSlug && !summaryView && !adminBypass && shouldUseD1Articles(env) && await hasLargeArticleDataset(env)) {
      try {
        const summaries = await fetchArticleSummariesFromD1(env);
        const ordered = filterVisibleArticles(summaries).sort((a, b) => a.id - b.id);
        const body = await streamArticleExport(env, ordered, '{"articles":[', ']}',
          (article, previous) => (previous ? ',' : '') + JSON.stringify(article));
        return new Response(body, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': CACHE_CONTROL.noStore } });
      } catch { /* before headers: retry through the authoritative fallback chain */ }
    }
    const requestedArticle = requestedSlug
      ? await fetchArticleWithFallback(env, request, requestedSlug)
      : null;
    // Снимок в R2 перезаписывается только по запросу админки с паролем.
    // Открытый `?cache=no-store` и обычный промах кэша читают базу без записи:
    // иначе любой бот с `?cache=no-store` на каждый запрос читал все статьи и
    // переписывал многомегабайтный снимок. Свежесть снимок не теряет — его
    // обновляет каждое сохранение, удаление, закрепление и расписание из
    // админки (`persistD1ArticlesSnapshot`), а черновики и будущие даты
    // отфильтровываются уже после чтения.
    const allArticles = requestedSlug
      ? requestedArticle ? [requestedArticle] : []
      : summaryView
        ? await fetchArticleSummariesWithFallback(env, request)
        : await fetchArticlesWithFallback(env, request, adminBypass ? waitUntil : undefined);
    const now = new Date();
    const visibleArticles = filterVisibleArticles(allArticles, now.toISOString());
    visibleArticles.sort((a, b) => Number(a.id || 0) - Number(b.id || 0));

    if (requestedSlug) {
      const article = visibleArticles.find((item) => item.slug === requestedSlug);
      if (!article) {
        return json(
          { error: 'Article not found' },
          { status: 404, headers: { 'Cache-Control': CACHE_CONTROL.noStore } },
        );
      }

      const rendered = await withManagedArticleAlt(env, article, request.url);
      const response = json(
        { article: rendered.article },
        { headers: { 'Cache-Control': rendered.dynamic ? CACHE_CONTROL.noStore : responseCacheControl } },
      );
      if (!bypassCache && !rendered.dynamic) {
        waitUntil(putCache(cacheKey, response).catch(() => undefined));
      }
      return response;
    }

    const isEmpty = !Array.isArray(visibleArticles) || visibleArticles.length === 0;
    const responseArticles = summaryView
      ? visibleArticles.map(toPublicArticleSummary)
      : visibleArticles;
    const cacheControl = isEmpty ? CACHE_CONTROL.noStore
      : articleCollectionCacheControl(responseCacheControl, allArticles, now.getTime());
    const response = json(
      { articles: responseArticles },
      {
        headers: {
          'Cache-Control': cacheControl,
        },
      },
    );

    if (cacheControl !== CACHE_CONTROL.noStore) {
      waitUntil(
        putCache(cacheKey, response).catch(() => {
          // Ignore cache write errors; response is already ready.
        }),
      );
    }
    return response;
  } catch (error) {
    // Причина уходит в лог, а не в публичный ответ: наружу утекали внутренние
    // сообщения вроде «no last-known-good D1 snapshot» и сырые ошибки SQLite.
    console.error('[articles] Public read failed:', error);
    return json(
      {
        error: 'Failed to load articles',
      },
      {
        status: 503,
        headers: {
          'Cache-Control': CACHE_CONTROL.noStore,
          'Retry-After': '300',
        },
      },
    );
  }
};

// HEAD отвечает тем же статусом и заголовками, что GET: без своего
// обработчика Cloudflare Pages отдавал на HEAD /api/articles статику (404).
export const onRequestHead: PagesFunction<Env> = headFromGet(onRequestGet);
