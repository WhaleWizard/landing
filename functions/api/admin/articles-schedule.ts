import { CACHE_CONTROL } from '../../_lib/cache';
import { verifyAdminPassword } from '../../_lib/auth';
import { enforceRateLimit } from '../../_lib/rate-limit';
import { json, readCappedJsonBody } from '../../_lib/http';
import { isMissingSchemaError, migrationRequiredResponse } from '../../_lib/migration-guard';
import { fetchArticlesFromJsonBin, writeArticlesToJsonBin } from '../../_lib/jsonbin';
import { writeScheduleToD1 } from '../../_lib/d1';
import { persistD1ArticlesSnapshot, shouldUseD1Articles } from '../../_lib/articles';
import { buildSeoCacheTargets, invalidateSeoCaches, purgeCloudflareEdgeCache } from '../../_lib/article-cache';
import type { Env } from '../../_lib/types';

/**
 * Расписание публикаций: статьям назначаются статус «опубликована» и дата
 * публикации в будущем. До этой даты статья невидима на сайте (фильтр
 * `isPublishedArticle`), после — появляется сама, без пересборки: списки
 * и страницы статей отдаёт Functions, кэш списка живёт две минуты.
 *
 * Меняются только статус и дата — не текст. Сохранять статью целиком здесь
 * нельзя: список в админке приходит без текстов, и полная запись затёрла бы
 * тела статей.
 *
 * Перепланировать можно только черновик или ещё не вышедшую статью. Дата
 * уже вышедшей — это дата её первой публикации, и сдвигать её нельзя.
 */
const MAX_ITEMS = 200;
/**
 * Дата в прошлом не планируется: статья вышла бы задним числом. Допуск в
 * минуту — на рассинхрон часов браузера и сервера, чтобы слот «через
 * полминуты» не отбрасывался.
 */
const PAST_TOLERANCE_MS = 60_000;
const PROTECTED_ARTICLE_SLUG = 'kak-meta-ads-i-google-ads-sozdayut-effektivnuyu-voronku-prodazh';
const noStore = { 'Cache-Control': CACHE_CONTROL.noStore };

interface ScheduleItem {
  expectedStatus?: 'draft' | 'published';
  expectedPublishedAt?: string | null;
  slug: string;
  publishedAt: string;
}

function isValidSlug(value: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) && value.length <= 200;
}

function parseItems(value: unknown): ScheduleItem[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_ITEMS) return null;
  const seen = new Set<string>();
  const items: ScheduleItem[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') return null;
    const slug = String((raw as Record<string, unknown>).slug || '').trim();
    const publishedAt = String((raw as Record<string, unknown>).publishedAt || '').trim();
    const parsed = Date.parse(publishedAt);
    if (!isValidSlug(slug) || seen.has(slug) || !Number.isFinite(parsed)) return null;
    seen.add(slug);
    const item: ScheduleItem = { slug, publishedAt: new Date(parsed).toISOString() };
    const fields = raw as Record<string, unknown>;
    if ('expectedStatus' in fields || 'expectedPublishedAt' in fields) {
      if ((fields.expectedStatus !== 'draft' && fields.expectedStatus !== 'published')
        || !('expectedPublishedAt' in fields) || (fields.expectedPublishedAt !== null
          && (typeof fields.expectedPublishedAt !== 'string' || !Number.isFinite(Date.parse(fields.expectedPublishedAt))))) return null;
      item.expectedStatus = fields.expectedStatus;
      item.expectedPublishedAt = fields.expectedPublishedAt as string | null;
    }
    items.push(item);
  }
  return items;
}

function getSiteUrl(env: Env, request: Request): string {
  if (env.SITE_URL) return env.SITE_URL.replace(/\/$/, '');
  return new URL(request.url).origin.replace(/\/$/, '');
}

export const onRequestPut: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const rateLimited = await enforceRateLimit(request, 'admin');
  if (rateLimited) return rateLimited;

  const payload = (await readCappedJsonBody(request)) as { password?: string; items?: unknown };
  const password = String(request.headers.get('X-Admin-Password') || payload?.password || '');
  if (!verifyAdminPassword(password, env)) {
    return json({ success: false, error: 'Unauthorized' }, { status: 401, headers: noStore });
  }

  const items = parseItems(payload?.items);
  if (!items) {
    return json(
      { success: false, error: `Invalid payload: 1–${MAX_ITEMS} unique items with slug and ISO publishedAt required` },
      { status: 400, headers: noStore },
    );
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  // Панель проверяет слоты при сборке плана, а не при сохранении: план,
  // подтверждённый через полчаса, или ручной запрос обошли бы эту проверку.
  const skippedPast = items
    .filter((item) => Date.parse(item.publishedAt) < nowMs - PAST_TOLERANCE_MS)
    .map((item) => item.slug);
  const future = items.filter((item) => !skippedPast.includes(item.slug));
  try {
    let scheduled: string[] = [];
    let skipped: string[] = [];

    if (future.length === 0) {
      // Всё в прошлом — писать нечего, но и падать не из-за чего.
    } else if (shouldUseD1Articles(env)) {
      ({ scheduled, skipped } = await writeScheduleToD1(env, future, nowIso, PROTECTED_ARTICLE_SLUG));
      if (scheduled.length > 0) waitUntil(persistD1ArticlesSnapshot(env));
    } else {
      const all = await fetchArticlesFromJsonBin(env);
      const bySlug = new Map(future.map((item) => [item.slug, item]));
      const next = all.map((article) => {
        const item = bySlug.get(article.slug);
        const at = item?.publishedAt;
        if (item?.expectedStatus !== undefined && (item.expectedStatus !== (article.status || 'published')
          || (item.expectedPublishedAt ?? null) !== (article.publishedAt ?? null))) return article;
        const reschedulable = article.slug !== PROTECTED_ARTICLE_SLUG
          && (article.status === 'draft' || Boolean(article.publishedAt && Date.parse(article.publishedAt) > nowMs));
        if (!at || !reschedulable) return article;
        scheduled.push(article.slug);
        return { ...article, status: 'published' as const, publishedAt: at };
      });
      skipped = future.map((item) => item.slug).filter((slug) => !scheduled.includes(slug));
      if (scheduled.length > 0) await writeArticlesToJsonBin(env, next, all);
    }
    skipped = [...skipped, ...skippedPast];

    if (scheduled.length > 0) {
      const siteUrl = getSiteUrl(env, request);
      const targets = buildSeoCacheTargets(siteUrl, scheduled);
      waitUntil(invalidateSeoCaches(targets).then(() => undefined));
      waitUntil(purgeCloudflareEdgeCache(env, targets).then(() => undefined));
    }

    return json({ success: true, scheduled, skipped, skippedPast }, { headers: noStore });
  } catch (error) {
    if (isMissingSchemaError(error)) {
      return migrationRequiredResponse(error, '0006_articles_status_and_versions.sql', 'в таблице статей нет колонки статуса или запланированной даты');
    }
    return json(
      { success: false, error: 'Не удалось сохранить расписание. Обновите список статей и повторите попытку.' },
      { status: 502, headers: noStore },
    );
  }
};
