import { articleCollectionCacheControl, CACHE_CONTROL, matchCache, putCache } from './_lib/cache';
import { fetchArticleSummariesWithFallback, filterVisibleArticles } from './_lib/articles';
import { getArticlePath, renderFeedXml } from './_lib/seo';
import { findPageLock, readPageLockSnapshot } from './_lib/page-locks';
import { xml } from './_lib/http';
import { headFromGet } from './_lib/article-page';
import type { Env } from './_lib/types';

function getSiteUrl(env: Env, request: Request): string {
  if (env.SITE_URL) return env.SITE_URL.replace(/\/$/, '');
  return new URL(request.url).origin.replace(/\/$/, '');
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  // Ключ кэша — без query: иначе `?_=<случайное>` на каждый запрос заново
  // читал все статьи из D1, и такой ключ не чистился `buildSeoCacheTargets`.
  const requestUrl = new URL(request.url);
  const cacheKey = new Request(new URL(requestUrl.pathname, requestUrl.origin).toString(), { method: 'GET' });
  const cached = await matchCache(cacheKey).catch(() => null);
  if (cached) return cached;

  try {
    const siteUrl = getSiteUrl(env, request);
    const { locks } = await readPageLockSnapshot(env, waitUntil);
    // Материал закрытого раздела в ленте вёл бы подписчика на заглушку.
    const allArticles = await fetchArticleSummariesWithFallback(env, request);
    const now = new Date();
    const cacheControl = articleCollectionCacheControl(CACHE_CONTROL.feed, allArticles, now.getTime());
    const articles = filterVisibleArticles(allArticles, now.toISOString())
      .filter((article) => !findPageLock(locks, getArticlePath(article)));
    const feed = renderFeedXml(siteUrl, articles);

    const response = xml(feed, {
      headers: {
        'Cache-Control': cacheControl,
      },
    });

    if (cacheControl !== CACHE_CONTROL.noStore) waitUntil(putCache(cacheKey, response).catch(() => undefined));
    return response;
  } catch {
    return xml('<!-- feed generation failed -->', {
      status: 503,
      headers: {
        'Cache-Control': CACHE_CONTROL.noStore,
        'Retry-After': '300',
      },
    });
  }
};

// HEAD отвечает тем же статусом и заголовками, что GET: без своего
// обработчика Cloudflare Pages отдавал на HEAD статику, то есть 404.
export const onRequestHead: PagesFunction<Env> = headFromGet(onRequestGet);
