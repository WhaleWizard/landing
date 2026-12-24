import { CACHE_CONTROL } from '../../_lib/cache';
import { fetchArticleSummariesWithFallback, filterVisibleArticles, shouldUseD1Articles } from '../../_lib/articles';
import { json } from '../../_lib/http';
import { enforceRateLimit } from '../../_lib/rate-limit';
import type { Env } from '../../_lib/types';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const rateLimited = await enforceRateLimit(request, 'default');
  if (rateLimited) return rateLimited;

  try {
    // COUNT does not materialize article bodies or refresh the R2 snapshot.
    // Preserve fallback behavior if the primary database is unavailable.
    let count: number | undefined;
    if (shouldUseD1Articles(env) && env.DB) {
      try {
        const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM articles WHERE COALESCE(status,'published') <> 'draft' AND (published_at IS NULL OR published_at = '' OR julianday(published_at) <= julianday(?))")
          .bind(new Date().toISOString()).first<{ n: number }>();
        if (row && Number.isSafeInteger(row.n) && row.n >= 0) count = row.n;
      } catch { /* fall back to the normal authoritative read chain */ }
    }
    const articlesCount = count ?? filterVisibleArticles(await fetchArticleSummariesWithFallback(env, request)).length;
    return json(
      {
        ok: true,
        source: articlesCount > 0 ? 'content_available' : 'empty_or_fallback',
        articlesCount,
        timestamp: new Date().toISOString(),
      },
      {
        headers: {
          'Cache-Control': CACHE_CONTROL.noStore,
        },
      },
    );
  } catch (error) {
    console.error('[health/content] Article read failed:', error);
    return json(
      {
        ok: false,
        source: 'error',
        articlesCount: 0,
        timestamp: new Date().toISOString(),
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

