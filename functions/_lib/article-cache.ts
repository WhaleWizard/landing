import { deleteCacheByUrl } from './cache';
import { staticPageCacheKey } from './static-page-cache-key';
import type { Env } from './types';

/**
 * Какие адреса устаревают после изменения статьи: списки, карта сайта,
 * RSS и страницы самой статьи. Общий список для всех путей записи —
 * сохранения по одной, списка, удаления и закрепления на главной.
 */
export function buildSeoCacheTargets(siteUrl: string, articleSlugs: string[]): string[] {
  return [
    `${siteUrl}/api/articles`,
    `${siteUrl}/api/articles?view=summary`,
    `${siteUrl}/sitemap.xml`,
    `${siteUrl}/feed.xml`,
    // Своды для ИИ перечисляют те же статьи (DA-17): без очистки они
    // показывали прежнюю версию до пяти минут после правки.
    `${siteUrl}/llms.txt`,
    `${siteUrl}/llms-full.txt`,
    `${siteUrl}/`,
    `${siteUrl}/blog/`,
    `${siteUrl}/blog/?page=2`,
    `${siteUrl}/blog/?page=3`,
    `${siteUrl}/cases/`,
    ...articleSlugs.flatMap((slug) => [
      `${siteUrl}/api/articles?slug=${encodeURIComponent(slug)}`,
      `${siteUrl}/blog/${slug}`,
      `${siteUrl}/cases/${slug}`,
    ]),
  ];
}

export interface CacheInvalidationReport {
  targets: string[];
  successful: string[];
  failed: string[];
  skipped: string[];
  absent: string[];
}

// caches.default.delete() чистит кэш только текущего дата-центра Cloudflare.
// Для глобальной очистки нужен API-вызов purge_cache — работает, если заданы
// CF_ZONE_ID и CF_CACHE_PURGE_TOKEN (токен с правом Zone.Cache Purge).
const GLOBAL_PURGE_BATCH_SIZE = 30;
const MAX_GLOBAL_BATCHES = 24;
const MAX_LOCAL_CACHE_DELETIONS = 25;
const LARGE_SAVE_LOCAL_LIMIT = 9;
export function planGlobalCachePurge(urls: string[]) {
  const unique = [...new Set(urls)];
  return { targets: unique.slice(0, GLOBAL_PURGE_BATCH_SIZE * MAX_GLOBAL_BATCHES), total: unique.length };
}

export async function purgeCloudflareEdgeCache(env: Env, urls: string[]): Promise<{
  attempted: boolean; ok: boolean; total: number; purged: number; remaining: number; error?: string;
}> {
  const { targets, total } = planGlobalCachePurge(urls);
  const zoneId = env.CF_ZONE_ID;
  const apiToken = env.CF_CACHE_PURGE_TOKEN;
  let purged = 0;
  const report = (attempted: boolean, error?: string) => ({
    attempted, ok: attempted && !error && purged === total, total, purged, remaining: total - purged, ...(error ? { error } : {}),
  });
  if (!zoneId || !apiToken) return report(false);

  try {
    for (let offset = 0; offset < targets.length; offset += GLOBAL_PURGE_BATCH_SIZE) {
      const files = targets.slice(offset, offset + GLOBAL_PURGE_BATCH_SIZE);
      const response = await fetch(`https://api.cloudflare.com/client/v4/zones/${zoneId}/purge_cache`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiToken}` },
        body: JSON.stringify({ files }),
      });
      if (!response.ok || (await response.json() as {success?: boolean}).success !== true) {
        console.warn('[cache-purge] Global purge incomplete', { purged, total, status: response.status });
        return report(true, `Cloudflare HTTP ${response.status}; purge not confirmed`);
      }
      purged += files.length;
    }
    if (purged !== total) console.warn('[cache-purge] Per-request budget reached; remaining keys expire by TTL', { purged, total });
    return report(true);
  } catch {
    console.warn('[cache-purge] Global purge unavailable', { purged, total });
    return report(true, 'purge unavailable');
  }
}

export async function invalidateSeoCaches(targets: string[]): Promise<CacheInvalidationReport> {
  // На тарифе Cloudflare Workers Free лимит — 50 подзапросов на весь HTTP-вызов,
  // и каждый caches.default.delete() считается за 1 подзапрос. При массовых
  // операциях чистим ключевые витрины и первые цели, остальное покрывает
  // глобальный purgeCloudflareEdgeCache (30 адресов за 1 запрос).
  const uniqueTargets = [...new Set(targets)];
  // On large saves reserve enough subrequests for global invalidation and storage.
  const localLimit = uniqueTargets.length > 180 ? LARGE_SAVE_LOCAL_LIMIT : MAX_LOCAL_CACHE_DELETIONS;
  const boundedTargets = uniqueTargets.slice(0, localLimit);
  const settled = await Promise.allSettled(
    boundedTargets.map(async (url) => {
      let deleted = await deleteCacheByUrl(url);
      if (typeof caches !== 'undefined' && caches?.default && typeof caches.default.delete === 'function') {
        const parsed = new URL(url);
        if (
          !parsed.pathname.startsWith('/api/')
          && !/\.[a-z0-9]+$/i.test(parsed.pathname)
          && !parsed.search
          && !/^\/(?:blog|cases)\/[^/]+\/?$/.test(parsed.pathname)
        ) {
          deleted = (await caches.default.delete(staticPageCacheKey(parsed))) || deleted;
        }
      }
      return deleted;
    }),
  );
  const successful: string[] = [];
  const failed: string[] = [];

  const absent: string[] = [];
  settled.forEach((result, index) => {
    if (result.status === 'fulfilled') (result.value ? successful : absent).push(boundedTargets[index]);
    else failed.push(boundedTargets[index]);
  });

  return { targets: uniqueTargets, successful, failed, absent, skipped: uniqueTargets.slice(boundedTargets.length) };
}
