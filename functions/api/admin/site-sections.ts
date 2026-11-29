import { staticPageCacheKey } from '../../_lib/static-page-cache-key';
import { verifyAdminPassword } from '../../_lib/auth';
import { CACHE_CONTROL, deleteCacheByUrl } from '../../_lib/cache';
import { json, readCappedJsonBody } from '../../_lib/http';
import { enforceRateLimit } from '../../_lib/rate-limit';
import { isMissingSchemaError, migrationRequiredResponse } from '../../_lib/migration-guard';
import { isSiteContentKey, safeSiteJsonObject, sanitizeSiteContent, validateSiteContentInput } from '../../_lib/site-content';
import type { Env } from '../../_lib/types';

const noStore = { 'Cache-Control': CACHE_CONTROL.noStore };

const missingSchema = isMissingSchemaError;

/** Тексты сайта живут в таблицах миграции 0013. */
function sectionsMigrationResponse(error: unknown, action: 'read' | 'write'): Response {
  return migrationRequiredResponse(
    error,
    '0013_site_sections.sql',
    action === 'read'
      ? 'до неё тексты страниц негде хранить, сайт показывает версию из кода.'
      : 'до неё сохранять правки текстов некуда.',
  );
}

function credentials(request: Request, body?: { password?: string }): string {
  return request.headers.get('X-Admin-Password') || body?.password || '';
}

function siteUrl(env: Env, request: Request): string {
  return String(env.SITE_URL || new URL(request.url).origin).replace(/\/$/, '');
}

async function purgeCloudflareUrls(env: Env, urls: string[]): Promise<{ configured: boolean; ok: boolean; error?: string }> {
  if (!env.CF_ZONE_ID || !env.CF_CACHE_PURGE_TOKEN) return { configured: false, ok: false };
  try {
    const response = await fetch(`https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(env.CF_ZONE_ID)}/purge_cache`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.CF_CACHE_PURGE_TOKEN}` },
      body: JSON.stringify({ files: urls }),
    });
    return response.ok ? { configured: true, ok: true } : { configured: true, ok: false, error: `HTTP ${response.status}` };
  } catch (error) {
    return { configured: true, ok: false, error: error instanceof Error ? error.message : 'purge failed' };
  }
}

async function triggerSeoBuild(env: Env): Promise<{ configured: boolean; triggered: boolean; status?: number; error?: string }> {
  const rawUrl = String(env.CF_PAGES_DEPLOY_HOOK_URL || env.CF_PAGES_DEPLOY_HOOK_URI || '').trim();
  if (!rawUrl) return { configured: false, triggered: false };

  let hookUrl: URL;
  try {
    hookUrl = new URL(rawUrl);
  } catch {
    return { configured: true, triggered: false, error: 'invalid deploy hook URL' };
  }
  if (
    hookUrl.protocol !== 'https:'
    || hookUrl.hostname !== 'api.cloudflare.com'
    || !hookUrl.pathname.startsWith('/client/v4/pages/webhooks/deploy_hooks/')
  ) {
    return { configured: true, triggered: false, error: 'deploy hook host or path is not allowed' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6_000);
  try {
    const response = await fetch(hookUrl.toString(), { method: 'POST', signal: controller.signal });
    return response.ok
      ? { configured: true, triggered: true, status: response.status }
      : { configured: true, triggered: false, status: response.status, error: `HTTP ${response.status}` };
  } catch (error) {
    return { configured: true, triggered: false, error: error instanceof Error ? error.message : 'deploy hook failed' };
  } finally {
    clearTimeout(timer);
  }
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const rateLimited = await enforceRateLimit(request, 'admin');
  if (rateLimited) return rateLimited;
  if (!verifyAdminPassword(credentials(request), env)) {
    return json({ success: false, error: 'Unauthorized' }, { status: 401, headers: noStore });
  }
  if (!env.DB) return json({ success: false, error: 'D1 не подключена' }, { status: 503, headers: noStore });

  const url = new URL(request.url);
  const key = url.searchParams.get('key') || '';
  try {
    if (key) {
      if (!isSiteContentKey(key)) return json({ success: false, error: 'Unknown section key' }, { status: 400, headers: noStore });
      const section = await env.DB.prepare(
        `SELECT section_key, page_path, label, draft_json, published_json, status, version, published_version, updated_at, published_at
         FROM site_sections WHERE section_key=? LIMIT 1`,
      ).bind(key).first<Record<string, string | number | null>>();
      const versions = await env.DB.prepare(
        `SELECT id, source, created_at FROM site_section_versions
         WHERE section_key=? ORDER BY id DESC LIMIT 20`,
      ).bind(key).all<{ id: number; source: string; created_at: string }>();
      return json({
        success: true,
        section: section ? {
          key: section.section_key,
          pagePath: section.page_path,
          label: section.label,
          draft: safeSiteJsonObject(key, String(section.draft_json || '{}')),
          published: safeSiteJsonObject(key, String(section.published_json || '{}')),
          status: section.status,
          version: Number(section.version || 1),
          publishedVersion: section.published_version === null ? null : Number(section.published_version),
          updatedAt: section.updated_at,
          publishedAt: section.published_at,
        } : null,
        versions: versions.results || [],
      }, { headers: noStore });
    }

    const sections = await env.DB.prepare(
      `SELECT section_key, page_path, label, status, version, published_version, updated_at, published_at
       FROM site_sections ORDER BY page_path`,
    ).all<Record<string, string | number | null>>();
    return json({ success: true, sections: sections.results || [] }, { headers: noStore });
  } catch (error) {
    if (missingSchema(error)) {
      return sectionsMigrationResponse(error, 'read');
    }
    return json({ success: false, error: error instanceof Error ? error.message : 'Не удалось прочитать секции' }, { status: 500, headers: noStore });
  }
};

type WriteBody = {
  password?: string;
  action?: 'save' | 'publish' | 'restore';
  key?: string;
  label?: string;
  content?: unknown;
  versionId?: number;
  expectedVersion?: number;
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const rateLimited = await enforceRateLimit(request, 'admin');
  if (rateLimited) return rateLimited;
  const parsed = await readCappedJsonBody(request);
  const body: WriteBody = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as WriteBody : {};
  if (!verifyAdminPassword(credentials(request, body), env)) {
    return json({ success: false, error: 'Unauthorized' }, { status: 401, headers: noStore });
  }
  if (!env.DB) return json({ success: false, error: 'D1 не подключена' }, { status: 503, headers: noStore });
  if (!body.key || !isSiteContentKey(body.key)) {
    return json({ success: false, error: 'Unknown section key' }, { status: 400, headers: noStore });
  }
  if (!body.action || !['save', 'publish', 'restore'].includes(body.action)) {
    return json({ success: false, error: 'Неизвестное действие' }, { status: 400, headers: noStore });
  }
  if (body.expectedVersion !== undefined && (!Number.isSafeInteger(body.expectedVersion) || body.expectedVersion < 0)) {
    return json({ success: false, error: 'Недопустимая версия страницы' }, { status: 400, headers: noStore });
  }

  try {
    const db = env.DB;
    const existing = await db.prepare(
      'SELECT draft_json, published_json, version FROM site_sections WHERE section_key=? LIMIT 1',
    ).bind(body.key).first<{ draft_json: string; published_json: string; version: number }>();
    const version = existing?.version ?? 0;
    const conflict = () => json({
      success: false, code: 'SITE_CONTENT_CONFLICT',
      error: 'Страница изменилась после загрузки редактора. Скопируйте свои правки и обновите редактор.',
    }, { status: 409, headers: noStore });
    if (body.expectedVersion !== undefined && body.expectedVersion !== version) return conflict();
    const snapshotStatement = (snapshot: string, source: 'draft' | 'published') => db.prepare(
      `INSERT INTO site_section_versions (section_key, snapshot_json, source)
       SELECT section_key, ?, ? FROM site_sections WHERE section_key=? AND version=?`,
    ).bind(snapshot, source, body.key, version);

    if (body.action === 'restore') {
      const versionId = Number(body.versionId || 0);
      if (!Number.isInteger(versionId) || versionId <= 0) {
        return json({ success: false, error: 'Некорректная версия' }, { status: 400, headers: noStore });
      }
      const snapshot = await db.prepare(
        'SELECT snapshot_json FROM site_section_versions WHERE id=? AND section_key=? LIMIT 1',
      ).bind(versionId, body.key).first<{ snapshot_json: string }>();
      if (!snapshot) return json({ success: false, error: 'Версия не найдена' }, { status: 404, headers: noStore });
      const sanitized = JSON.stringify(safeSiteJsonObject(body.key, snapshot.snapshot_json));
      // Черновик уже ровно такой (DA-92): повторное восстановление ничего не
      // меняет — ни версии, ни лишнего снимка, который вытеснил бы из
      // двадцати показанных версий полезную.
      if (existing?.draft_json && JSON.stringify(safeSiteJsonObject(body.key, existing.draft_json)) === sanitized) {
        return json({ success: true, restored: true, unchanged: true, version }, { headers: noStore });
      }
      const update = db.prepare(
        `UPDATE site_sections SET draft_json=?, status='draft', version=version+1, updated_at=datetime('now')
         WHERE section_key=? AND version=?`,
      ).bind(sanitized, body.key, version);
      const results = existing?.draft_json && existing.draft_json !== '{}'
        ? await db.batch([
          snapshotStatement(existing.draft_json, 'draft'),
          update,
        ]) : [await update.run()];
      if (results[results.length - 1]?.meta?.changes !== 1) return conflict();
      return json({ success: true, restored: true, version: version + 1 }, { headers: noStore });
    }

    const validationError = validateSiteContentInput(body.key, body.content);
    if (validationError) {
      return json({ success: false, error: validationError }, { status: 400, headers: noStore });
    }
    const content = sanitizeSiteContent(body.key, body.content);
    if (!Object.keys(content).length) {
      return json({ success: false, error: 'Секция не содержит допустимых текстовых полей' }, { status: 400, headers: noStore });
    }
    const serialized = JSON.stringify(content);
    if (serialized.length > 50_000) {
      return json({ success: false, error: 'Слишком большой объём текста' }, { status: 413, headers: noStore });
    }
    const pagePath = body.key === 'site:faq'
      ? '/faq'
      : body.key === 'site:about'
        ? '/about'
      : body.key === 'site:home'
        ? '/'
        : `/${body.key.replace('service:', '')}`;
    const label = String(body.label || body.key).replace(/[<>]/g, '').slice(0, 120);
    const statements: D1PreparedStatement[] = [];
    const addSnapshot = (snapshot: string, source: 'draft' | 'published') => {
      statements.push(snapshotStatement(snapshot, source));
    };

    if (existing && body.action === 'publish') {
      // Сначала старая live-версия, затем отличающийся сохранённый draft:
      // в списке версий ближайший рабочий draft окажется сверху, дубликатов не будет.
      if (existing.published_json && existing.published_json !== '{}' && existing.published_json !== serialized) {
        addSnapshot(existing.published_json, 'published');
      }
      if (
        existing.draft_json
        && existing.draft_json !== '{}'
        && existing.draft_json !== serialized
        && existing.draft_json !== existing.published_json
      ) {
        addSnapshot(existing.draft_json, 'draft');
      }
    } else if (
      existing?.draft_json
      && existing.draft_json !== '{}'
      && existing.draft_json !== serialized
    ) {
      addSnapshot(existing.draft_json, 'draft');
    }

    if (body.action === 'publish') {
      statements.push(db.prepare(
        `INSERT INTO site_sections
           (section_key, page_path, label, draft_json, published_json, status, version, published_version, created_at, updated_at, published_at)
         SELECT ?, ?, ?, ?, ?, 'published', 1, 1, datetime('now'), datetime('now'), datetime('now')
         WHERE ? = 0 OR EXISTS (SELECT 1 FROM site_sections WHERE section_key=? AND version=?)
         ON CONFLICT(section_key) DO UPDATE SET
           page_path=excluded.page_path,
           label=excluded.label,
           draft_json=excluded.draft_json,
           published_json=excluded.published_json,
           status='published',
           published_version=site_sections.version+1,
           version=site_sections.version+1,
           updated_at=datetime('now'),
           published_at=datetime('now')
         WHERE site_sections.version=?`,
      ).bind(body.key, pagePath, label, serialized, serialized, version, body.key, version, version));
    } else {
      statements.push(db.prepare(
        `INSERT INTO site_sections
           (section_key, page_path, label, draft_json, published_json, status, version, created_at, updated_at)
         SELECT ?, ?, ?, ?, '{}', 'draft', 1, datetime('now'), datetime('now')
         WHERE ? = 0 OR EXISTS (SELECT 1 FROM site_sections WHERE section_key=? AND version=?)
         ON CONFLICT(section_key) DO UPDATE SET
           page_path=excluded.page_path,
           label=excluded.label,
           draft_json=excluded.draft_json,
           status='draft',
           version=site_sections.version+1,
           updated_at=datetime('now')
         WHERE site_sections.version=?`,
      ).bind(body.key, pagePath, label, serialized, version, body.key, version, version));
    }
    const results = await db.batch(statements);
    if (results[results.length - 1]?.meta?.changes !== 1) return conflict();

    let seoBuild: Awaited<ReturnType<typeof triggerSeoBuild>> | undefined;
    if (body.action === 'publish') {
      const baseUrl = siteUrl(env, request);
      const normalizedPagePath = pagePath === '/' ? '/' : `/${pagePath.replace(/^\/+|\/+$/g, '')}/`;
      const targets = Array.from(new Set([
        `${baseUrl}/api/site-content?key=${encodeURIComponent(body.key)}`,
        `${baseUrl}${normalizedPagePath}`,
      ]));
      waitUntil(Promise.allSettled([
        ...targets.map((url) => deleteCacheByUrl(url)),
        // Страница в кэше дата-центра лежит под ключом выкладки (DA-91) — тем
        // же, который вычисляет _middleware.ts.
        caches.default.delete(staticPageCacheKey(new URL(`${baseUrl}${normalizedPagePath}`))),
      ]).then(() => undefined));
      waitUntil(purgeCloudflareUrls(env, targets).then(() => undefined));
      seoBuild = await triggerSeoBuild(env);
    }

    return json({
      success: true,
      version: version + 1,
      status: body.action === 'publish' ? 'published' : 'draft',
      content,
      ...(seoBuild ? { seoBuild } : {}),
      globalPurgeConfigured: Boolean(env.CF_ZONE_ID && env.CF_CACHE_PURGE_TOKEN),
    }, { headers: noStore });
  } catch (error) {
    if (missingSchema(error)) {
      return sectionsMigrationResponse(error, 'write');
    }
    return json({ success: false, error: error instanceof Error ? error.message : 'Не удалось сохранить секцию' }, { status: 500, headers: noStore });
  }
};
