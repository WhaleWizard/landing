import { effectiveArticleModified } from '../shared/article-modified.mjs';
import { articleCollectionCacheControl, CACHE_CONTROL, matchCache, putCache } from './_lib/cache';
import { fetchArticleSummariesWithFallback, filterVisibleArticles } from './_lib/articles';
import { getArticlePath, renderSitemapXml } from './_lib/seo';
import { findPageLock, readPageLockSnapshot } from './_lib/page-locks';
import { xml } from './_lib/http';
import { headFromGet } from './_lib/article-page';
import { compareBlogArticlesNewest } from '../src/app/utils/blogListing';
import type { Env } from './_lib/types';

const STATIC_ROUTES = ['/', '/blog', '/cases', '/about', '/faq', '/marketing-glossary', '/calculator', '/roi-calculator', '/privacy-policy', '/offer', '/cookie-policy', '/meta-ads', '/meta-apps', '/online-schools', '/reels', '/google-ads', '/consult'];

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
    const allArticles = await fetchArticleSummariesWithFallback(env, request);
    // Закрытая страница отдаёт 503 и не должна попадать в карту сайта.
    const { locks } = await readPageLockSnapshot(env, waitUntil);
    const now = new Date();
    const cacheControl = articleCollectionCacheControl(CACHE_CONTROL.sitemap, allArticles, now.getTime());
    const articles = filterVisibleArticles(allArticles, now.toISOString()).sort(compareBlogArticlesNewest);
    const articleRoutes = articles.map((article) => getArticlePath(article));
    const articleDates = Object.fromEntries(
      articles.map((article) => [
        getArticlePath(article),
        effectiveArticleModified(article) || '',
      ]),
    );

    const routes = [...STATIC_ROUTES, ...articleRoutes]
      .filter((route) => !findPageLock(locks, route));

    const sitemapXml = renderSitemapXml(siteUrl, routes, articleDates);

    const response = xml(sitemapXml, {
      headers: {
        'Cache-Control': cacheControl,
      },
    });

    if (cacheControl !== CACHE_CONTROL.noStore) waitUntil(putCache(cacheKey, response).catch(() => undefined));
    return response;
  } catch {
    return xml('<!-- sitemap generation failed -->', {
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
