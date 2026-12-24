import { applyFreshnessMetadata, normalizeArticles, normalizeCaseData } from './jsonbin';
import type { Article, Env } from './types';

interface D1Row {
  id: number;
  slug: string;
  title: string;
  category: string;
  read_time: string;
  date: string;
  description: string;
  content: string;
  image: string;
  seo_title: string | null;
  seo_description: string | null;
  published_at: string | null;
  updated_at: string | null;
  tags_json: string | null;
  summary: string | null;
  key_takeaways_json: string | null;
  faq_json: string | null;
  status: string | null;
  case_data_json?: string | null;
  featured_order?: number | null;
}

/**
 * Есть ли подключённая база. Это не просто проверка, а сужение типа: после
 * неё TypeScript знает, что `env.DB` уже не может быть пустым, и перестаёт
 * требовать восклицательные знаки в каждом обращении.
 */
function hasD1(env: Env): env is Env & { DB: D1Database } {
  return Boolean(env.DB);
}

// Колонка case_data_json появляется миграцией 0007. Проверяем её наличие,
// чтобы код работал и до применения миграции (кейс-поля просто не сохранятся).
const articlesColumnsCache = new WeakMap<D1Database, { columns: Set<string>; expiresAt: number }>();

async function getArticlesColumns(db: D1Database): Promise<Set<string>> {
  const now = Date.now();
  const cached = articlesColumnsCache.get(db);
  if (cached && cached.expiresAt > now) {
    return cached.columns;
  }
  const result = await db.prepare('PRAGMA table_info(articles)').all<{ name: string }>();
  const columns = new Set((result.results || []).map((column) => column.name).filter(Boolean));
  articlesColumnsCache.set(db, { columns, expiresAt: now + 5 * 60 * 1000 });
  return columns;
}

function parseArray(value: string | null): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map((item) => String(item)).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function parseFaq(value: string | null): Array<{ question: string; answer: string }> {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => ({
        question: String(item?.question || '').trim(),
        answer: String(item?.answer || '').trim(),
      }))
      .filter((item) => item.question && item.answer);
  } catch {
    return [];
  }
}

function parseCaseData(value: string | null | undefined): Article['caseData'] {
  if (!value) return undefined;
  try {
    return normalizeCaseData(JSON.parse(value));
  } catch {
    return undefined;
  }
}

function normalizeArticleStatus(value: string | null | undefined): Article['status'] {
  return value === 'draft' ? 'draft' : 'published';
}

function mapRowToArticle(row: D1Row): Article {
  return {
    id: Number(row.id),
    slug: String(row.slug || ''),
    title: String(row.title || ''),
    category: String(row.category || 'Блог'),
    readTime: String(row.read_time || ''),
    date: String(row.date || new Date().toISOString().slice(0, 10)),
    description: String(row.description || ''),
    content: String(row.content || ''),
    image: String(row.image || '/og-image-v2.jpg'),
    seoTitle: row.seo_title || undefined,
    seoDescription: row.seo_description || undefined,
    publishedAt: row.published_at || undefined,
    updatedAt: row.updated_at || undefined,
    tags: parseArray(row.tags_json),
    summary: row.summary || undefined,
    keyTakeaways: parseArray(row.key_takeaways_json),
    faq: parseFaq(row.faq_json),
    status: normalizeArticleStatus(row.status),
    caseData: parseCaseData(row.case_data_json),
    featuredOrder: row.featured_order === null || row.featured_order === undefined
      ? undefined
      : Number(row.featured_order),
  };
}

export async function fetchArticlesFromD1(env: Env): Promise<Article[]> {
  if (!hasD1(env)) return [];
  const result = await env.DB
    .prepare(`SELECT * FROM articles ORDER BY id ASC`)
    .all<D1Row>();
  return (result.results || []).map(mapRowToArticle);
}

export async function hasLargeArticleDataset(env: Env): Promise<boolean> {
  if (!env.DB) return false;
  try {
    // Fast threshold probe: no HTML, no full table count, works pre-migrations.
    return Boolean(await env.DB.prepare('SELECT 1 AS present FROM articles LIMIT 1 OFFSET 120').first());
  } catch { return false; }
}

// A bounded batch for streaming the historic full-export contract. Preserve
// caller order by slug; never depend on the ordering of SQLite IN results.
export async function fetchArticleBodiesBySlugs(env: Env, slugs: readonly string[]): Promise<Article[]> {
  if (!env.DB || !slugs.length) return [];
  if (slugs.length > 80) throw new Error('Article body batch too large');
  const result = await env.DB.prepare(`SELECT * FROM articles WHERE slug IN (${slugs.map(() => '?').join(',')})`)
    .bind(...slugs).all<D1Row>();
  const lookup = new Map((result.results || []).map(row => [row.slug, mapRowToArticle(row)]));
  return slugs.flatMap(slug => { const article = lookup.get(slug); return article ? [article] : []; });
}

/**
 * Public article detail requests know the canonical slug already. Read exactly
 * that row so a short slug cannot pull every legacy-prefix candidate (and all
 * of their HTML bodies) through the API response path.
 */
export async function fetchArticleFromD1(env: Env, rawSlug: string): Promise<Article | null> {
  if (!hasD1(env)) return null;

  const slug = String(rawSlug || '').trim();
  if (!slug) return null;

  const result = await env.DB
    .prepare(`SELECT * FROM articles WHERE slug = ? LIMIT 1`)
    .bind(slug)
    .all<D1Row>();

  const row = result.results?.[0];
  return row ? mapRowToArticle(row) : null;
}

/**
 * Listing cards need article metadata, not every HTML body. Selecting an empty
 * content alias keeps the shared Article mapper/contract while avoiding the
 * largest column in the D1 result and in the public response pipeline.
 */
export async function fetchArticleSummariesFromD1(env: Env): Promise<Article[]> {
  if (!hasD1(env)) return [];

  const articleColumns = await getArticlesColumns(env.DB);
  const hasCaseColumn = articleColumns.has('case_data_json');
  const hasFeaturedColumn = articleColumns.has('featured_order');
  const statusSelection = articleColumns.has('status')
    ? 'status'
    : "'published' AS status";
  const result = await env.DB
    .prepare(`SELECT
      id, slug, title, category, read_time, date, description,
      '' AS content, image, seo_title, seo_description, published_at, updated_at,
      tags_json, summary, ${statusSelection},
      '[]' AS key_takeaways_json, '[]' AS faq_json
      ${hasCaseColumn ? ', case_data_json' : ''}
      ${hasFeaturedColumn ? ', featured_order' : ''}
      FROM articles
      ORDER BY id ASC`)
    .all<D1Row>();

  return (result.results || []).map(mapRowToArticle);
}

/**
 * Read only the rows that can satisfy an article route. Besides the exact slug,
 * the route supports a legacy shortened-slug redirect when exactly one article
 * starts with `${slug}-`. The range predicate stays index-friendly and avoids
 * treating `%`/`_` from an untrusted URL as LIKE wildcards.
 */
export async function fetchArticleCandidatesFromD1(env: Env, rawSlug: string): Promise<Article[]> {
  if (!hasD1(env)) return [];

  const slug = String(rawSlug || '').trim();
  if (!slug) return [];

  const prefixStart = `${slug}-`;
  const prefixEnd = `${slug}.`;
  const result = await env.DB
    .prepare(`SELECT * FROM articles
      WHERE slug = ? OR (slug >= ? AND slug < ?)
      ORDER BY id ASC`)
    .bind(slug, prefixStart, prefixEnd)
    .all<D1Row>();

  return (result.results || []).map(mapRowToArticle);
}

type ArticleUpsertContext = {
  insertSql: string;
  /** Новая статья: id выдаётся в том же INSERT, занятый адрес не перезаписывается (DA-05, DA-03). */
  createSql: string;
  /** Правка: только существующая строка и только той версии, что открыта в редакторе (DA-02, DA-03). */
  updateSql: string;
  hasCaseColumn: boolean;
  hasFeaturedColumn: boolean;
};

/**
 * Как писать одну статью из админки.
 * `create` — новая статья: адрес не должен быть занят, id выдаёт база.
 * `update` — правка открытой статьи: строка должна существовать и иметь
 * ту же `updated_at`, что была у редактора при открытии. Без режима —
 * прежний upsert (импорт из файлов, старые клиенты).
 */
export type ArticleWriteGuard =
  | { mode: 'create' }
  | { mode: 'update'; expectedUpdatedAt: string | null };

/**
 * Один SQL upsert на все пути записи. Раньше он собирался внутри записи
 * всего списка; точечное сохранение одной статьи использует тот же текст,
 * чтобы правила про published_at и набор колонок не разошлись.
 */
async function getArticleUpsertContext(env: Env & { DB: D1Database }): Promise<ArticleUpsertContext> {
  const columnsInDb = await getArticlesColumns(env.DB);
  const hasCaseColumn = columnsInDb.has('case_data_json');
  const hasFeaturedColumn = columnsInDb.has('featured_order');

  const baseColumns = [
    'id', 'slug', 'title', 'category', 'read_time', 'date', 'description', 'content', 'image',
    'seo_title', 'seo_description', 'published_at', 'updated_at', 'tags_json', 'summary',
    'key_takeaways_json', 'faq_json', 'status',
  ];
  const columns = [
    ...baseColumns,
    ...(hasCaseColumn ? ['case_data_json'] : []),
    ...(hasFeaturedColumn ? ['featured_order'] : []),
  ];
  const placeholders = columns.map(() => '?').join(', ');
  const updateSet = columns
    .filter((column) => column !== 'id' && column !== 'slug')
    .map((column) => (
      // Дату публикации разрешает applyFreshnessMetadata: там уже учтено и
      // введённое значение, и прежнее. Здесь прежнее значение больше не
      // выигрывает — иначе правка даты не доезжала бы до базы. COALESCE
      // оставлен как страховка от NULL: обнулять сохранённую дату нельзя.
      column === 'published_at'
        ? 'published_at = COALESCE(excluded.published_at, articles.published_at)'
        // Закрепление на главной меняет свой эндпоинт (articles-featured).
        // Обычное сохранение статьи, где поля нет, не должно его снимать.
        : column === 'featured_order'
          ? 'featured_order = COALESCE(excluded.featured_order, articles.featured_order)'
          : `${column} = excluded.${column}`
    ));
  updateSet.unshift('id = excluded.id');

  const insertSql = `INSERT INTO articles (${columns.join(', ')}) VALUES (${placeholders})
    ON CONFLICT(slug) DO UPDATE SET ${updateSet.join(', ')}`;

  // id новой статьи считается в самой вставке: раньше MAX(id)+1 читался до
  // записи, и две одновременные новые статьи получали один номер (DA-05).
  const createPlaceholders = columns.map((column) => (column === 'id' ? '(SELECT COALESCE(MAX(id), 0) + 1 FROM articles)' : '?')).join(', ');
  const createSql = `INSERT INTO articles (${columns.join(', ')}) VALUES (${createPlaceholders})
    ON CONFLICT(slug) DO NOTHING`;

  const updateColumns = columns.filter((column) => column !== 'id' && column !== 'slug');
  const updateSql = `UPDATE articles SET ${updateColumns.map((column) => (
    column === 'published_at'
      ? 'published_at = COALESCE(?, published_at)'
      : column === 'featured_order'
        ? 'featured_order = COALESCE(?, featured_order)'
        : `${column} = ?`
  )).join(', ')}
    WHERE slug = ? AND updated_at IS ?`;

  return { insertSql, createSql, updateSql, hasCaseColumn, hasFeaturedColumn };
}

function bindArticleUpsert(
  env: Env & { DB: D1Database },
  context: ArticleUpsertContext,
  article: Article,
  nowIso: string,
  guard?: ArticleWriteGuard,
): D1PreparedStatement {
  // Статья уже прошла applyFreshnessMetadata, где дата публикации разрешена
  // по правилу «введённое важнее прежнего». Повторно сверяться с прежним
  // значением здесь нельзя: именно это и отменяло правку даты.
  //
  // Черновик без даты пишется с NULL (колонка это допускает), а не с «сейчас»:
  // иначе он выходил бы задним числом при публикации. COALESCE в upsert при
  // этом сохраняет дату уже выходившей статьи, временно снятой в черновик.
  const publishedAt = article.publishedAt || (normalizeArticleStatus(article.status) === 'draft' ? null : nowIso);
  const updatedAt = article.updatedAt || nowIso;

  const values: Array<string | number | null> = [
    article.id,
    article.slug,
    article.title,
    article.category,
    article.readTime || '',
    article.date,
    article.description,
    article.content,
    article.image || '/og-image-v2.jpg',
    article.seoTitle || article.title,
    article.seoDescription || article.description,
    publishedAt,
    updatedAt,
    JSON.stringify(article.tags || []),
    article.summary || '',
    JSON.stringify(article.keyTakeaways || []),
    JSON.stringify(article.faq || []),
    normalizeArticleStatus(article.status) as string,
  ];
  if (context.hasCaseColumn) {
    values.push(article.caseData ? JSON.stringify(article.caseData) : null);
  }
  if (context.hasFeaturedColumn) {
    values.push(Number.isInteger(article.featuredOrder) && Number(article.featuredOrder) > 0
      ? Number(article.featuredOrder)
      : null);
  }

  if (guard?.mode === 'create') {
    // Первое значение — id: его выдаёт подзапрос в самом INSERT.
    return env.DB.prepare(context.createSql).bind(...values.slice(1));
  }
  if (guard?.mode === 'update') {
    // Без id и slug, затем условие: тот же адрес и та же версия.
    return env.DB.prepare(context.updateSql).bind(...values.slice(2), article.slug, guard.expectedUpdatedAt);
  }
  return env.DB.prepare(context.insertSql).bind(...values);
}

export async function writeArticlesToD1(env: Env, rawArticles: Article[], existingArticles: Article[]): Promise<Article[]> {
  if (!hasD1(env)) {
    throw new Error('D1 is not configured');
  }

  const normalized = applyFreshnessMetadata(normalizeArticles(rawArticles), existingArticles);
  const nowIso = new Date().toISOString();
  const context = await getArticleUpsertContext(env);

  const statements: D1PreparedStatement[] = [];
  const seen = new Set<string>();

  for (const article of normalized) {
    seen.add(article.slug);
    statements.push(bindArticleUpsert(env, context, article, nowIso));
  }

  if (existingArticles.length > 0 && normalized.length > 0) {
    const slugsToDelete = existingArticles.map((article) => article.slug).filter((slug) => !seen.has(slug));
    for (const slug of slugsToDelete) {
      statements.push(env.DB.prepare('DELETE FROM articles WHERE slug = ?').bind(slug));
    }
  }

  if (statements.length > 0) {
    await env.DB.batch(statements);
  }

  return fetchArticlesFromD1(env);
}

/**
 * Сохранение одной статьи. Остальной блог не трогается: ни удалений
 * отсутствующих слагов, ни перенумерации id — только upsert одной строки.
 * Ради этого админка и импорт перестали гонять весь список одним запросом:
 * тринадцать статей уже весили 168 КБ при лимите тела 256 КБ.
 */
/**
 * Запись одной статьи. С `guard` возвращает `null`, если условие не
 * выполнилось: адрес занят (create) или статью удалили либо сохранили в
 * другой вкладке (update). Вызывающий различает случаи повторным чтением.
 */
export async function writeArticleToD1(
  env: Env,
  rawArticle: Article,
  existing: Article | null,
  guard?: ArticleWriteGuard,
): Promise<Article | null> {
  if (!hasD1(env)) {
    throw new Error('D1 is not configured');
  }

  const [normalized] = applyFreshnessMetadata(normalizeArticles([rawArticle]), existing ? [existing] : []);
  if (!normalized) {
    throw new Error('Article payload could not be normalized');
  }

  const context = await getArticleUpsertContext(env);
  const result = await bindArticleUpsert(env, context, normalized, new Date().toISOString(), guard).run();
  if (guard && Number(result.meta?.changes || 0) === 0) return null;
  return fetchArticleFromD1(env, normalized.slug);
}

/**
 * Слаг другой статьи с этим id, если такая есть. Нужен, чтобы отличить
 * новую статью от сохранённой, у которой в редакторе поменяли адрес:
 * upsert идёт по слагу, и смена адреса молча создала бы вторую копию.
 */
export async function fetchOtherSlugForArticleIdFromD1(env: Env, id: number, slug: string): Promise<string | null> {
  if (!hasD1(env) || !Number.isInteger(id) || id <= 0) return null;
  const row = await env.DB
    .prepare('SELECT slug FROM articles WHERE id = ? AND slug <> ? LIMIT 1')
    .bind(id, slug)
    .first<{ slug: string }>();
  return row?.slug ? String(row.slug) : null;
}

/** Следующий свободный id для новой статьи: id в базе не перенумеровываются. */
export async function nextArticleIdFromD1(env: Env): Promise<number> {
  if (!hasD1(env)) return 1;
  const row = await env.DB
    .prepare('SELECT COALESCE(MAX(id), 0) + 1 AS next_id FROM articles')
    .first<{ next_id: number }>();
  return Math.max(1, Number(row?.next_id || 1));
}

/** Закрепление на главной: перечисленным — порядок 1..N, всем остальным — пусто. */
export async function writeFeaturedOrderToD1(env: Env, slugs: string[], visibleLimit: number): Promise<boolean> {
  if (!hasD1(env)) {
    throw new Error('D1 is not configured');
  }
  // Validate and replace in one statement. A removed article or a case must
  // leave the entire previous order intact.
  const result = await env.DB.prepare(`
    WITH requested AS MATERIALIZED (
      SELECT value AS slug, key + 1 AS position FROM json_each(?1)
    ),
    eligible AS MATERIALIZED (
      SELECT requested.slug, requested.position
      FROM requested JOIN articles ON articles.slug = requested.slug
      WHERE TRIM(articles.category, char(9, 10, 13, 32, 160)) NOT GLOB '[Кк][Ее][Йй][Сс][Ыы]'
        AND (?2 <= ?3 OR articles.featured_order > 0)
    ),
    validated AS MATERIALIZED (SELECT COUNT(*) = ?2 AS ok FROM eligible)
    UPDATE articles
    SET featured_order = (SELECT position FROM eligible WHERE eligible.slug = articles.slug)
    WHERE (SELECT ok FROM validated)
      AND (featured_order IS NOT NULL OR slug IN (SELECT slug FROM eligible))
  `).bind(JSON.stringify(slugs), slugs.length, visibleLimit).run();
  return slugs.length === 0 || Number(result.meta?.changes ?? 0) > 0;
}

/**
 * Удаление одной статьи. История версий не удаляется, а уходит в архив под
 * адресом `<slug>~deleted-<время>` (DA-47): иначе новая статья на том же
 * адресе показывала бы чужие версии вперемешку со своими и могла
 * «восстановить» текст удалённой. Архив через API истории не читается —
 * адрес с `~` не проходит проверку, — но в базе остаётся.
 */
export async function deleteArticleFromD1(env: Env, slug: string): Promise<boolean> {
  if (!hasD1(env)) {
    throw new Error('D1 is not configured');
  }
  const archiveSlug = `${slug}~deleted-${Date.now()}`;
  const [result] = await env.DB.batch([
    env.DB.prepare('DELETE FROM articles WHERE slug = ?').bind(slug),
    env.DB.prepare(
      `UPDATE article_versions SET slug = ?
       WHERE slug = ? AND NOT EXISTS (SELECT 1 FROM articles WHERE slug = ?)`,
    ).bind(archiveSlug, slug, slug),
  ]);
  return Number(result?.meta?.changes || 0) > 0;
}

/**
 * Расписание публикаций: статус «опубликована» и дата выхода в будущем.
 * Перепланировать можно только черновик или ещё не вышедшую статью:
 * дата уже вышедшей — это дата первой публикации, её не сдвигают.
 * Дата изменения ставится равной дате выхода, иначе в разметке статьи
 * «изменена» оказалась бы раньше «опубликована».
 */
export async function writeScheduleToD1(
  env: Env,
  items: Array<{ slug: string; publishedAt: string; expectedStatus?: 'draft' | 'published'; expectedPublishedAt?: string | null }>,
  nowIso: string,
  protectedSlug: string,
): Promise<{ scheduled: string[]; skipped: string[] }> {
  if (!hasD1(env)) {
    throw new Error('D1 is not configured');
  }
  // D1 принимает не больше ста параметров на запрос — читаем пачками.
  const current = new Map<string, { status: string | null; published_at: string | null }>();
  for (let offset = 0; offset < items.length; offset += 90) {
    const chunk = items.slice(offset, offset + 90).map((item) => item.slug);
    const placeholders = chunk.map(() => '?').join(', ');
    const result = await env.DB
      .prepare(`SELECT slug, status, published_at FROM articles WHERE slug IN (${placeholders})`)
      .bind(...chunk)
      .all<{ slug: string; status: string | null; published_at: string | null }>();
    for (const row of result.results || []) current.set(row.slug, row);
  }

  const scheduled: string[] = [];
  const skipped: string[] = [];
  const statements: D1PreparedStatement[] = [];
  for (const item of items) {
    const row = current.get(item.slug);
    const reschedulable = Boolean(row)
      && item.slug !== protectedSlug
      && (row?.status === 'draft' || Boolean(row?.published_at && Date.parse(row.published_at) > Date.parse(nowIso)));
    const guarded = item.expectedStatus !== undefined;
    if (!reschedulable || (guarded && (item.expectedStatus !== normalizeArticleStatus(row?.status)
      || (row?.published_at ?? null) !== (item.expectedPublishedAt ?? null)))) {
      skipped.push(item.slug);
      continue;
    }
    scheduled.push(item.slug);
    // То же условие повторяется в самой записи (DA-44): между чтением и
    // записью статью могли опубликовать в другой вкладке (тогда перенос на
    // завтра снял бы её с сайта) или удалить (тогда ответ врал бы, что
    // назначил выход несуществующей статье).
    statements.push(
      env.DB
        .prepare(`UPDATE articles SET status = 'published', published_at = ?, updated_at = ?
          WHERE slug = ? AND slug <> ? AND (status = 'draft' OR julianday(published_at) > julianday(?))
          ${guarded ? "AND (CASE WHEN status = 'draft' THEN 'draft' ELSE 'published' END) = ? AND published_at IS ?" : ''}`)
        .bind(item.publishedAt, item.publishedAt, item.slug, protectedSlug, nowIso,
          ...(guarded ? [item.expectedStatus, item.expectedPublishedAt ?? null] : [])),
    );
  }
  if (statements.length === 0) return { scheduled, skipped };
  const results = await env.DB.batch(statements);
  // В ответ попадает только то, что действительно записано.
  const written = scheduled.filter((_, index) => Number(results[index]?.meta?.changes || 0) > 0);
  const lost = scheduled.filter((slug) => !written.includes(slug));
  return { scheduled: written, skipped: [...skipped, ...lost] };
}
