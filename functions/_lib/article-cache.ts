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
}

// caches.default.delete() чистит кэш только текущего дата-центра Cloudflare.
// Для глобальной очистки нужен API-вызов purge_cache — работает, если заданы
// CF_ZONE_ID и CF_CACHE_PURGE_TOKEN (токен с правом Zone.Cache Purge).
export async function purgeCloudflareEdgeCache(env: Env, urls: string[]): Promise<{ attempted: boolean; ok: boolean; error?: string }> {
  const zoneId = env.CF_ZONE_ID;
  const apiToken = env.CF_CACHE_PURGE_TOKEN;
  if (!zoneId || !apiToken) return { attempted: false, ok: false };

  try {
    // Cloudflare ограничивает purge_by_url 30 адресами за вызов.
    for (let offset = 0; offset < urls.length; offset += 30) {
      const response = await fetch(`https://api.cloudflare.com/client/v4/zones/${zoneId}/purge_cache`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiToken}`,
        },
        body: JSON.stringify({ files: urls.slice(offset, offset + 30) }),
      });
      if (!response.ok) {
        return { attempted: true, ok: false, error: `HTTP ${response.status}` };
      }
    }
    return { attempted: true, ok: true };
  } catch (error) {
    return { attempted: true, ok: false, error: error instanceof Error ? error.message : 'purge failed' };
  }
}

const MAX_LOCAL_CACHE_DELETIONS = 25;

export async function invalidateSeoCaches(targets: string[]): Promise<CacheInvalidationReport> {
  // На тарифе Cloudflare Workers Free лимит — 50 подзапросов на весь HTTP-вызов,
  // и каждый caches.default.delete() считается за 1 подзапрос. При массовых
  // операциях чистим ключевые витрины и первые цели, остальное покрывает
  // глобальный purgeCloudflareEdgeCache (30 адресов за 1 запрос).
  const boundedTargets = targets.slice(0, MAX_LOCAL_CACHE_DELETIONS);
  const settled = await Promise.allSettled(
    boundedTargets.map(async (url) => {
      await deleteCacheByUrl(url);
      if (typeof caches !== 'undefined' && caches?.default && typeof caches.default.delete === 'function') {
        const parsed = new URL(url);
        if (
          !parsed.pathname.startsWith('/api/')
          && !/\.[a-z0-9]+$/i.test(parsed.pathname)
          && !parsed.search
          && !/^\/(?:blog|cases)\/[^/]+\/?$/.test(parsed.pathname)
        ) {
          await caches.default.delete(staticPageCacheKey(parsed));
        }
      }
    }),
  );
  const successful: string[] = [];
  const failed: string[] = [];

  settled.forEach((result, index) => {
    if (result.status === 'fulfilled') successful.push(boundedTargets[index]);
    else failed.push(boundedTargets[index]);
  });

  return { targets: boundedTargets, successful, failed };
}
