import { getClientIp, json } from './http';
import { enforceRateLimit, getRateLimitProfile } from './rate-limit';
import type { Env } from './types';

type ArticleReadScope = 'articles_detail' | 'articles_uncached';

// Emergency limits for anonymous public article reads only. The ordinary
// limiter remains authoritative when D1 is healthy; no protected route,
// session verification, login or mutation can use this fallback.
// Cache API counters aren't atomic across isolates, so reserve synchronously
// in memory before trying a shared counter. Both budgets expire each window.
// Aggregate caps bound memory/cost even if requests have many distinct IPs.
const emergencyWindows = new Map<ArticleReadScope, {
  index: number;
  count: number;
  hits: Map<string, number>;
}>();

function reserveEmergencyRead(request: Request, scope: ArticleReadScope): Response | null {
  const profile = getRateLimitProfile(scope);
  const seconds = Math.floor(Date.now() / 1000);
  const index = Math.floor(seconds / profile.windowSeconds);
  const retryAfter = profile.windowSeconds - (seconds % profile.windowSeconds);
  let window = emergencyWindows.get(scope);
  if (!window || window.index !== index) {
    window = { index, count: 0, hits: new Map() };
    emergencyWindows.set(scope, window);
  }
  const ip = getClientIp(request).slice(0, 128);
  const hits = window.hits.get(ip) || 0;
  const aggregateMax = scope === 'articles_uncached' ? 100 : 500;
  if (hits >= profile.maxRequests || window.count >= aggregateMax) {
    return json({ error: 'Too many requests', scope, retryable: true, retry_after: retryAfter }, {
      status: 429,
      headers: { 'Cache-Control': 'no-store', 'Retry-After': String(retryAfter) },
    });
  }
  window.hits.set(ip, hits + 1);
  window.count += 1;
  return null;
}

export async function enforcePublicArticleReadLimit(
  request: Request,
  scope: ArticleReadScope,
  env: Pick<Env, 'DB'>,
): Promise<Response | null> {
  // Defense in depth if a future JS caller passes a security scope.
  if (scope !== 'articles_detail' && scope !== 'articles_uncached') {
    return enforceRateLimit(request, scope, env);
  }
  if (env.DB) {
    const primary = await enforceRateLimit(request, scope, env).catch(() =>
      new Response(null, { status: 503 }));
    // A real denial must not be retried against a weaker counter.
    if (!primary || primary.status !== 503) return primary;
  }
  const localDenial = reserveEmergencyRead(request, scope);
  if (localDenial) return localDenial;
  try {
    return await enforceRateLimit(request, scope);
  } catch {
    // Cache unavailable too; the already-reserved isolate-local window
    // allows only a small bounded volume of public last-known-good reads.
    // It grants no authorization and doesn't override storage failures.
    return null;
  }
}
