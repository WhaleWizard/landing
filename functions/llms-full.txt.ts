import { articleCollectionCacheControl, CACHE_CONTROL, matchCache, putCache } from './_lib/cache';
import { fetchArticlesWithFallback, filterVisibleArticles, shouldUseD1Articles } from './_lib/articles';
import { getArticlePath, renderLlmsFullArticle, renderLlmsFullTxt } from './_lib/seo';
import { findPageLock, readPageLockSnapshot } from './_lib/page-locks';
import { readLlmsPreamble, streamArticleExport } from './_lib/article-export';
import { hasLargeArticleDataset, fetchArticleSummariesFromD1 } from './_lib/d1';
import { text } from './_lib/http';
import { headFromGet } from './_lib/article-page';
import type { Env } from './_lib/types';

function getSiteUrl(env: Env, request: Request): string {
  if (env.SITE_URL) return env.SITE_URL.replace(/\/$/, '');
  return new URL(request.url).origin.replace(/\/$/, '');
}

export const onRequestGet: PagesFunction<Env> = async (context) => {
  const { request, env, waitUntil, next } = context;
  const requestUrl = new URL(request.url);
  const cacheKey = new Request(new URL(requestUrl.pathname, requestUrl.origin).toString(), { method: 'GET' });
  const cached = await matchCache(cacheKey).catch(() => null);
  if (cached) return cached;

  try {
    const siteUrl = getSiteUrl(env, request);
    const staticRes = await next();
    if (!staticRes.ok) throw new Error(`llms-full.txt static shell returned ${staticRes.status}`);
    const staticContent = await readLlmsPreamble(staticRes);

    const { locks } = await readPageLockSnapshot(env, waitUntil);
    // Срок кэша — не дольше ближайшей запланированной публикации (DA-17), как
    // у карты сайта: иначе статья, вышедшая по расписанию, появлялась в своде
    // на пять минут позже.
    if (shouldUseD1Articles(env) && await hasLargeArticleDataset(env)) {
      try {
        const summary = await fetchArticleSummariesFromD1(env);
        const eligible = filterVisibleArticles(summary).filter(a => !findPageLock(locks, getArticlePath(a)));
        // Preserve every eligible full body; there is no silent archive cap.
        const body = await streamArticleExport(env, eligible,
          `${staticContent}\n\n---\n\n# Full content (auto-generated at build)\n\n`, '',
          article => `${renderLlmsFullArticle(article, siteUrl)}\n\n`,
          a => !findPageLock(locks, getArticlePath(a)));
        return new Response(body, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': CACHE_CONTROL.noStore } });
      } catch { /* before headers: retry through the authoritative fallback chain */ }
    }
    const allArticles = await fetchArticlesWithFallback(env, request);
    const cacheControl = articleCollectionCacheControl(CACHE_CONTROL.sitemap, allArticles, Date.now());
    const articles = filterVisibleArticles(allArticles)
      .filter((article) => !findPageLock(locks, getArticlePath(article)));

    const content = renderLlmsFullTxt(staticContent, articles, siteUrl);

    const response = text(content, {
      headers: {
        'Cache-Control': cacheControl,
      },
    });

    if (cacheControl !== CACHE_CONTROL.noStore) waitUntil(putCache(cacheKey, response).catch(() => undefined));
    return response;
  } catch {
    // A build artifact may still contain a withdrawn publication.
    return text('Temporarily unavailable', { status: 503, headers: {
      'Cache-Control': CACHE_CONTROL.noStore, 'Retry-After': '60',
    } });
  }
};

export const onRequestHead: PagesFunction<Env> = headFromGet(onRequestGet);
