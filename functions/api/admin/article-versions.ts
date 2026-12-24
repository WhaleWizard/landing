import { json, readCappedJsonBody } from '../../_lib/http';
import { isMissingSchemaError, migrationRequiredResponse } from '../../_lib/migration-guard';
import { CACHE_CONTROL } from '../../_lib/cache';
import { verifyAdminPassword } from '../../_lib/auth';
import { enforceRateLimit } from '../../_lib/rate-limit';
import type { Env } from '../../_lib/types';

// Версия хранит статью целиком: лимит не меньше того, что пропускает само
// сохранение статьи (тело запроса до 256 КБ). При 160 000 знаков длинная
// статья сохранялась, а её версия молча отклонялась (DA-56).
const MAX_VERSION_PAYLOAD_LENGTH = 262_144;
// Тот же предел адреса, что у статьи (`isValidAdminSlug`): обрезка до 140
// склеивала истории двух длинных адресов с общим началом (DA-46).
const MAX_SLUG_LENGTH = 200;

/**
 * Есть ли подключённая база. Это не просто проверка, а сужение типа: после
 * неё TypeScript знает, что `env.DB` уже не может быть пустым, и перестаёт
 * требовать восклицательные знаки в каждом обращении.
 */
function hasD1(env: Env): env is Env & { DB: D1Database } {
  return Boolean(env.DB);
}

function sanitizeSlug(value: string | null | undefined): string {
  return String(value || '').trim();
}

function isValidSlug(slug: string): boolean {
  return slug.length <= MAX_SLUG_LENGTH && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug);
}

async function readJsonPayload(request: Request): Promise<{ password?: string; slug?: string; article?: unknown }> {
  return (await readCappedJsonBody(request)) as { password?: string; slug?: string; article?: unknown };
}

function getPasswordFromRequest(request: Request, payload?: { password?: string }): string {
  return request.headers.get('X-Admin-Password') || String(payload?.password || '');
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const rateLimited = await enforceRateLimit(request, 'admin');
  if (rateLimited) return rateLimited;

  if (!hasD1(env)) {
    return json({ success: false, error: 'База данных D1 не подключена к сайту в настройках Cloudflare' }, { status: 503, headers: { 'Cache-Control': CACHE_CONTROL.noStore } });
  }

  const payload = await readJsonPayload(request);
  const password = getPasswordFromRequest(request, payload);
  if (!verifyAdminPassword(password, env)) {
    return json({ success: false, error: 'Unauthorized' }, { status: 401, headers: { 'Cache-Control': CACHE_CONTROL.noStore } });
  }

  const slug = sanitizeSlug(payload?.slug);
  if (!isValidSlug(slug)) {
    return json({ success: false, error: 'valid slug required' }, { status: 400, headers: { 'Cache-Control': CACHE_CONTROL.noStore } });
  }

  const versionData = JSON.stringify(payload.article || {});
  if (versionData.length > MAX_VERSION_PAYLOAD_LENGTH) {
    return json({ success: false, error: 'article version payload is too large' }, { status: 400, headers: { 'Cache-Control': CACHE_CONTROL.noStore } });
  }

  try {
    await env.DB.prepare('INSERT INTO article_versions (slug, version_data) VALUES (?, ?)')
      .bind(slug, versionData)
      .run();
    return json({ success: true }, { headers: { 'Cache-Control': CACHE_CONTROL.noStore } });
  } catch (error) {
    if (isMissingSchemaError(error)) return migrationRequiredResponse(error, '0006_articles_status_and_versions.sql', 'история версий статей недоступна');
    return json({ success: false, error: 'Не удалось обработать историю версий' }, { status: 500, headers: { 'Cache-Control': CACHE_CONTROL.noStore } });
  }
};

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const rateLimited = await enforceRateLimit(request, 'admin');
  if (rateLimited) return rateLimited;

  if (!hasD1(env)) {
    return json({ success: false, error: 'База данных D1 не подключена к сайту в настройках Cloudflare' }, { status: 503, headers: { 'Cache-Control': CACHE_CONTROL.noStore } });
  }

  const url = new URL(request.url);
  const password = getPasswordFromRequest(request);
  if (!verifyAdminPassword(password, env)) {
    return json({ success: false, error: 'Unauthorized' }, { status: 401, headers: { 'Cache-Control': CACHE_CONTROL.noStore } });
  }

  const slug = sanitizeSlug(url.searchParams.get('slug'));
  if (!isValidSlug(slug)) {
    return json({ success: false, error: 'valid slug required' }, { status: 400, headers: { 'Cache-Control': CACHE_CONTROL.noStore } });
  }

  try {
    const result = await env.DB.prepare('SELECT id, slug, version_data, created_at FROM article_versions WHERE slug = ? ORDER BY created_at DESC LIMIT 20').bind(slug).all();
    return json({ success: true, versions: result.results || [] }, { headers: { 'Cache-Control': CACHE_CONTROL.noStore } });
  } catch (error) {
    if (isMissingSchemaError(error)) return migrationRequiredResponse(error, '0006_articles_status_and_versions.sql', 'история версий статей недоступна');
    return json({ success: false, error: 'Не удалось обработать историю версий' }, { status: 500, headers: { 'Cache-Control': CACHE_CONTROL.noStore } });
  }
};
