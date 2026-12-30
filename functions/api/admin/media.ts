import { json, readCappedJsonBody } from '../../_lib/http';
import { CACHE_CONTROL } from '../../_lib/cache';
import { verifyAdminPassword } from '../../_lib/auth';
import { enforceRateLimit } from '../../_lib/rate-limit';
import {
  FOLDER_MARKER,
  MAX_FOLDER_NAME_LENGTH,
  UPLOADS_PREFIX,
  folderFromKey,
  isFolderMarker,
  isSafeUploadKey,
  normalizeFolderName,
  publicUploadUrl,
  reKeyToFolder,
} from '../../_lib/media-folders';
import { isImageVariantKey, variantKeysFor } from '../../_lib/image-variants';
import { fetchArticlesWithFallback, shouldUseD1Articles } from '../../_lib/articles';
import type { Env } from '../../_lib/types';
import { MAX_MEDIA_DELETE_KEYS, MAX_MEDIA_MOVE_KEYS, type MediaMoveResult } from '../../../shared/admin-media';

const noStore = { 'Cache-Control': CACHE_CONTROL.noStore };

/**
 * Бюджет обращений к хранилищу на один запрос переноса.
 *
 * Каждый вызов binding R2 и D1 — подзапрос воркера, а на бесплатном тарифе
 * Workers их 50 на запрос. Перенос картинки с четырьмя копиями стоит ~21
 * вызов (см. `moveCost`), документа без копий — 5. Сверх лимита R2 бросает
 * «Too many subrequests» посреди переноса, и файл остаётся в двух папках
 * сразу, поэтому пачка режется заранее по стоимости, а не по числу ключей:
 * две картинки с полным набором копий или около восьми документов. Остаток
 * возвращается в `skipped` — клиент шлёт его следующим запросом. Запас до 50
 * оставлен ограничителю частоты (Cache API), одному запросу к статьям
 * (проверка «файл используется», `readUsageSources`) и самому ответу.
 */
const MOVE_BUDGET = 42;

/** Сколько вызовов хранилища стоит перенос одного файла (`moveUpload`). */
function moveCost(key: string): number {
  // Оригинал: get, put, head, delete; каждая копия: get, put, head, delete;
  // плюс одна строка D1 — перенос подписи.
  return 5 + 4 * variantKeysFor(key).length;
}

interface MediaFile {
  key: string;
  url: string;
  size: number;
  uploaded: string;
  contentType: string;
  name: string;
  folder: string;
  alt: string;
  /**
   * Заголовки публикаций, где файл используется. Считает сервер по полным
   * текстам; поля нет вовсе, если статьи прочитать не удалось — клиент верит
   * даже пустому списку, и `[]` сделало бы все файлы кандидатами на удаление.
   */
  usage?: string[];
}

const ALT_MIGRATION = '0031_media_alt.sql';
const MAX_ALT_LENGTH = 300;
const CONTROL_CHARS = new RegExp('[\\u0000-\\u001F\\u007F]', 'g');

function isMissingTableError(error: unknown): boolean {
  return /no such table/i.test(error instanceof Error ? error.message : String(error));
}

function cleanAlt(value: unknown): string {
  return String(value ?? '').replace(CONTROL_CHARS, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_ALT_LENGTH);
}

/** Подписи ко всем файлам разом: их десятки, отдельный запрос на файл лишний. */
async function readAltTexts(env: Env, keys: string[]): Promise<{ map: Map<string, string>; migration: string }> {
  if (!env.DB || !keys.length) return { map: new Map(), migration: '' };
  try {
    const rows = await env.DB.prepare('SELECT object_key, alt FROM media_alt WHERE object_key IN (SELECT value FROM json_each(?))').bind(JSON.stringify(keys)).all<{ object_key: string; alt: string }>();
    return { map: new Map((rows.results || []).map((row) => [row.object_key, row.alt])), migration: '' };
  } catch (error) {
    return { map: new Map(), migration: isMissingTableError(error) ? ALT_MIGRATION : '' };
  }
}

function getPublicHost(env: Env): string {
  return String(env.R2_PUBLIC_HOST || 'https://pub-0c68f065a6a3442c97a55535ba03e377.r2.dev').replace(/\/$/, '');
}

/**
 * Файл, с которым владелец работает в медиатеке: не метка папки и не
 * уменьшенная копия. Копии живут и умирают вместе со своим оригиналом.
 */
function isManagedKey(key: string): boolean {
  return isSafeUploadKey(key) && !isFolderMarker(key) && !isImageVariantKey(key);
}

/**
 * Где используется файл — считает сервер, а не интерфейс.
 *
 * Список статей в админке приходит без текстов (под шестьсот статей), и по
 * нему видно только обложки: картинка из тела статьи считалась свободной, и
 * медиатека разрешала её удалить. Поэтому источник правды здесь: полные
 * тексты, обложки и цифры кейсов всех публикаций — опубликованных,
 * черновиков, запланированных — одним запросом `SELECT … FROM articles`.
 * Ссылки ищутся и по публичному адресу (`publicUploadUrl`), и по самому
 * ключу; уменьшенная копия (`…--<Ш>x<В>-<ширина>.webp`) засчитывается
 * оригиналу, потому что в медиатеке живёт только он.
 *
 * Разбор делается в коде, а не `LIKE` в SQL: в ключах бывают `_` и `%`, а
 * один проход по текстам дешевле запроса на каждый файл.
 */
interface UsageSource {
  title: string;
  /** Всё, где может лежать адрес файла: обложка, текст, цифры кейса. */
  haystack: string;
}

type UsageIndex = Map<string, Set<string>>;

const UPLOAD_REFERENCE = /uploads\/[^\s"'<>()\\]+/g;

// Scan in SQLite, not in the Worker heap. A key is at most 1024 UTF-8 bytes
// (up to 3072 percent-encoded characters). Return only bounded fragments
// beginning at actual upload references, including drafts and oldest rows.
async function readArticleUsageRows(db: D1Database): Promise<UsageSource[]> {
  const query = async (withCases: boolean) => {
    const source = `coalesce(image,'') || char(10) || coalesce(content,'')${withCases ? " || char(10) || coalesce(case_data_json,'')" : ''}`;
    const result = await db.prepare(`WITH RECURSIVE
      docs(slug,title,body) AS (SELECT slug,coalesce(nullif(title,''),slug),${source} FROM articles),
      refs(slug,title,body,pos) AS (
        SELECT slug,title,body,instr(body,'uploads/') FROM docs WHERE instr(body,'uploads/')>0
        UNION ALL
        SELECT slug,title,body,pos+6+instr(substr(body,pos+7),'uploads/') FROM refs
        WHERE instr(substr(body,pos+7),'uploads/')>0
      )
      SELECT title,substr(body,pos,3073) AS fragment FROM refs`).all<{ title: string; fragment: string }>();
    return (result.results || []).map(row => ({
      title: row.title, haystack: row.fragment.match(/^uploads\/[^\s"'<>()\\]+/)?.[0] || '',
    }));
  };
  try { return await query(true); } catch (error) {
    if (!/no such column: (?:articles\.)?case_data_json/i.test(String(error))) throw error;
    return query(false);
  }
}

async function readSiteSectionUsageRows(db: D1Database): Promise<Array<{ section_key: string; page_path: string | null; label: string | null; draft_json: string | null; published_json: string | null }>> {
  try {
    const rows = await db.prepare(
      'SELECT section_key, page_path, label, draft_json, published_json FROM site_sections',
    ).all<{ section_key: string; page_path: string | null; label: string | null; draft_json: string | null; published_json: string | null }>();
    return rows.results || [];
  } catch (error) {
    if (/no such table/i.test(error instanceof Error ? error.message : String(error))) return [];
    throw error;
  }
}

/**
 * Файлы из карточек клиентов и проектов (DA-72): договор, отчёты по месяцам,
 * ресурсы проекта. Загружаются в ту же медиатеку, и раньше удаление или
 * перенос такого файла проходили, а карточка оставалась со ссылкой в пустоту.
 * Таблицы появляются с миграциями 0032 и 0044 — до них источника просто нет.
 */
async function readWorkspaceUsageRows(db: D1Database): Promise<UsageSource[]> {
  // Одним запросом: проверка использования стоит в бюджете обращений
  // переноса (`MOVE_BUDGET`). До миграции 0044 проектов нет — тогда только
  // клиенты и их месяцы (0032), а до неё источника нет вовсе.
  const clientParts = [
    "SELECT 'Клиент: ' || name AS title, contract_file_url AS url FROM clients WHERE contract_file_url != ''",
    "SELECT 'Отчёт клиента ' || c.name || ' за ' || m.month, m.report_url FROM client_months m JOIN clients c ON c.id = m.client_id WHERE m.report_url != ''",
  ];
  const workParts = [
    "SELECT 'Проект: ' || w.title, r.url FROM client_work_resources r JOIN client_work w ON w.id = r.work_id WHERE r.url != ''",
    "SELECT 'Отчёт проекта ' || w.title || ' за ' || m.month, m.report_url FROM client_work_months m JOIN client_work w ON w.id = m.work_id WHERE m.report_url != ''",
  ];
  const creatives = "SELECT 'Креатив: ' || title || ' · ' || version AS title, asset_url AS url FROM ww_placements WHERE asset_url != ''";
  for (const parts of [[...clientParts, ...workParts, creatives], [...clientParts, ...workParts], clientParts]) {
    try {
      const rows = await db.prepare(parts.join(' UNION ALL ')).all<{ title: string; url: string }>();
      return (rows.results || []).map((row) => ({ title: String(row.title), haystack: String(row.url || '') }));
    } catch (error) {
      if (!/no such (table|column)/i.test(error instanceof Error ? error.message : String(error))) throw error;
    }
  }
  return [];
}

/**
 * Публикации и разделы сайта для проверки использования. `null` — проверить не удалось:
 * база данных недоступна или запрос упал. Это не «ничего не используется».
 */
async function readUsageSources(env: Env, request: Request): Promise<UsageSource[] | null> {
  try {
    if (shouldUseD1Articles(env)) {
      if (!env.DB) return null;
      const [articleRows, siteSectionRows, workspaceSources] = await Promise.all([
        readArticleUsageRows(env.DB),
        readSiteSectionUsageRows(env.DB),
        readWorkspaceUsageRows(env.DB),
      ]);
      const articleSources = articleRows;
      const siteSources: UsageSource[] = siteSectionRows.map((row) => ({
        title: `Раздел сайта: ${row.label || row.page_path || row.section_key}`,
        haystack: [row.draft_json, row.published_json].filter(Boolean).join('\n'),
      }));
      return [...articleSources, ...siteSources, ...workspaceSources];
    }
    // Статьи живут в JSONBin: читаем тем же путём, что публичный сайт. Пустой
    // список здесь означает, что ни один источник не ответил (JSONBin пустой
    // продолжает цепочку, а недоступный seed даёт пусто), а не «статей нет».
    const articles = await fetchArticlesWithFallback(env, request);
    if (articles.length === 0) return null;
    const articleSources: UsageSource[] = articles.map((article) => ({
      title: String(article.title || article.slug || ''),
      haystack: [article.image, article.content, article.caseData ? JSON.stringify(article.caseData) : ''].filter(Boolean).join('\n'),
    }));
    let siteSources: UsageSource[] = [];
    if (env.DB) {
      const siteSectionRows = await readSiteSectionUsageRows(env.DB);
      siteSources = siteSectionRows.map((row) => ({
        title: `Раздел сайта: ${row.label || row.page_path || row.section_key}`,
        haystack: [row.draft_json, row.published_json].filter(Boolean).join('\n'),
      }));
      siteSources.push(...await readWorkspaceUsageRows(env.DB));
    }
    return [...articleSources, ...siteSources];
  } catch (error) {
    console.error('[media] usage check failed', error instanceof Error ? error.message : error);
    return null;
  }
}

/** Варианты записи одной ссылки: как есть, раскодированная, без хвостовой пунктуации из текста. */
function referenceKeys(token: string): string[] {
  // `guide.pdf?v=2` и `checklist.pdf#page=2` указывают на тот же объект
  // (DA-73): раньше ключ сравнивался вместе с хвостом, и файл считался
  // свободным.
  const path = token.split(/[?#]/, 1)[0];
  const keys = new Set<string>([token, path]);
  try { keys.add(decodeURIComponent(token)); } catch { /* ссылка не в URL-кодировке */ }
  for (const key of [...keys]) {
    const trimmed = key.replace(/[.,;:!?]+$/, '');
    if (trimmed) keys.add(trimmed);
  }
  return [...keys];
}

function buildUsageIndex(sources: UsageSource[]): UsageIndex {
  const index: UsageIndex = new Map();
  for (const source of sources) {
    for (const match of source.haystack.matchAll(UPLOAD_REFERENCE)) {
      for (const key of referenceKeys(match[0])) {
        const titles = index.get(key) || new Set<string>();
        titles.add(source.title);
        index.set(key, titles);
      }
    }
  }
  return index;
}

/** Заголовки публикаций, где встречается файл или любая из его копий. */
function usageFor(index: UsageIndex, key: string): string[] {
  const titles = new Set<string>();
  for (const candidate of [key, ...variantKeysFor(key)]) {
    for (const title of index.get(candidate) || []) titles.add(title);
  }
  return [...titles];
}

/**
 * Заслон перед удалением и переносом: ни одно действие не выполняется, если
 * хоть один файл пачки используется (409) или проверить это нечем (503).
 * Перенос меняет публичную ссылку, удаление — тем более: картинка в статье
 * превратилась бы в пустое место, и узнать об этом владелец мог бы только с
 * сайта.
 */
async function refuseIfUsed(env: Env, request: Request, keys: string[], action: 'delete' | 'move'): Promise<Response | null> {
  const sources = await readUsageSources(env, request);
  if (!sources) {
    return json({
      success: false,
      code: 'USAGE_UNAVAILABLE',
      error: 'Не удалось проверить, используются ли файлы в публикациях: база статей недоступна. '
        + (action === 'delete' ? 'Удаление' : 'Перенос')
        + ' отложен — вслепую ссылки из статей ломать нельзя, попробуйте позже.',
    }, { status: 503, headers: noStore });
  }
  const index = buildUsageIndex(sources);
  const blocked = keys
    .map((key) => ({ key, usage: usageFor(index, key) }))
    .filter((entry) => entry.usage.length > 0);
  if (blocked.length === 0) return null;
  const usage = [...new Set(blocked.flatMap((entry) => entry.usage))];
  const names = blocked.slice(0, 3).map((entry) => `«${entry.key.split('/').pop()}»`).join(', ') + (blocked.length > 3 ? '…' : '');
  const titles = usage.slice(0, 3).map((title) => `«${title}»`).join(', ') + (usage.length > 3 ? ` и ещё ${usage.length - 3}` : '');
  return json({
    success: false,
    code: 'MEDIA_IN_USE',
    usage,
    files: blocked,
    error: `${blocked.length > 1 ? 'Файлы' : 'Файл'} ${names} использу${blocked.length > 1 ? 'ются' : 'ется'} · ${titles}. `
      + (action === 'delete' ? 'Ничего не удалено' : 'Ничего не перенесено')
      + ' — сначала замените картинку в самой публикации.',
  }, { status: 409, headers: noStore });
}

function getPassword(request: Request, body?: { password?: string }): string {
  return request.headers.get('X-Admin-Password') || body?.password || '';
}

type MoveOutcome =
  | { ok: true; key: string; previousKey: string; moved: boolean }
  | { ok: false; error: string; status: number };

/**
 * Перенос одного файла в другую папку.
 *
 * R2 не умеет переименовывать: объект копируется с теми же заголовками, и
 * только после подтверждённой записи удаляется исходный. Уменьшенные копии
 * едут первыми: имя копии выводится из имени оригинала, и оригинал на новом
 * месте без них показывал бы srcset на пустоту. Если копия не записалась,
 * всё записанное откатывается, а файл остаётся на месте.
 */
async function moveUpload(env: Env, bucket: R2Bucket, key: string, folder: string): Promise<MoveOutcome> {
  if (!isManagedKey(key)) return { ok: false, error: 'Некорректный файл', status: 400 };
  const target = reKeyToFolder(key, folder);
  if (!target) return { ok: false, error: 'Не удалось построить новый путь файла', status: 400 };
  if (target === key) return { ok: true, key, previousKey: key, moved: false };

  const source = await bucket.get(key);
  if (!source) return { ok: false, error: 'Файл не найден', status: 404 };

  const targetVariants = variantKeysFor(target);
  const variantMoves = variantKeysFor(key)
    .map((from, index) => ({ from, to: targetVariants[index] }))
    .filter((pair): pair is { from: string; to: string } => Boolean(pair.to));
  const writtenVariants: string[] = [];
  const onlyIfMissing = new Headers({ 'If-None-Match': '*' });
  const conflict: MoveOutcome = { ok: false, error: 'В папке назначения уже есть файл или его копия с таким именем', status: 409 };
  const rollback = async () => {
    for (const written of writtenVariants) await bucket.delete(written).catch(() => undefined);
  };
  // Исключение хранилища посреди переноса тоже откатывает записанное
  // (DA-79): иначе скрытая копия в новой папке блокировала повтор.
  try {
    for (const pair of variantMoves) {
      const variant = await bucket.get(pair.from);
      // Имя оригинала обещает браузеру все ширины. Перенос с неполным
      // набором копий выдал бы на новом адресе пустые места вместо картинки
      // (DA-75): записанное откатывается, файл остаётся на месте.
      if (!variant) {
        await rollback();
        return { ok: false, error: 'У картинки не хватает уменьшенных копий — загрузите её заново, затем переносите', status: 409 };
      }
      const copy = await bucket.put(pair.to, variant.body, { onlyIf: onlyIfMissing,
        httpMetadata: variant.httpMetadata, customMetadata: { ...variant.customMetadata, variantOf: target } });
      if (copy === null) {
        // Копия от прошлой прерванной попытки этого же переноса — своя, а не
        // чужой файл: её можно оставить и идти дальше.
        const existing = await bucket.head(pair.to);
        if (existing?.customMetadata?.variantOf === target && existing.size === variant.size) {
          writtenVariants.push(pair.to);
          continue;
        }
        await rollback();
        return conflict;
      }
      if (!(await bucket.head(pair.to))) {
        await rollback();
        return { ok: false, error: 'Копия картинки не перенеслась, файл оставлен на месте', status: 500 };
      }
      writtenVariants.push(pair.to);
    }

    const copy = await bucket.put(target, source.body, {
      onlyIf: onlyIfMissing,
      httpMetadata: source.httpMetadata,
      customMetadata: source.customMetadata,
    });
    if (copy === null) {
      await rollback();
      return conflict;
    }
    const written = await bucket.head(target);
    if (!written) {
      await rollback();
      return { ok: false, error: 'Копия не создалась, файл оставлен на месте', status: 500 };
    }
  } catch (error) {
    await rollback();
    throw error;
  }
  await bucket.delete(key);
  for (const pair of variantMoves) await bucket.delete(pair.from);
  // Подпись привязана к ключу объекта — переносим её вслед за файлом.
  if (env.DB) {
    try {
      await env.DB.prepare('UPDATE media_alt SET object_key = ? WHERE object_key = ?').bind(target, key).run();
    } catch { /* таблицы может не быть — перенос файла это не отменяет */ }
  }
  return { ok: true, key: target, previousKey: key, moved: true };
}

async function listUploads(env: Env, cursor?: string): Promise<{ files: MediaFile[]; markedFolders: string[]; nextCursor?: string }> {
  const publicHost = getPublicHost(env);
  const files: MediaFile[] = [];
  const markedFolders = new Set<string>();
  // R2 отдаёт максимум 1000 объектов за запрос; страховка от бесконечного цикла.
  for (let page = 0; page < 5; page += 1) {
    const listing = await env.BUCKET.list({ prefix: UPLOADS_PREFIX, limit: 1000, cursor, include: ['httpMetadata', 'customMetadata'] });
    for (const object of listing.objects) {
      const folder = folderFromKey(object.key);
      if (isFolderMarker(object.key)) {
        if (folder) markedFolders.add(folder);
        continue;
      }
      // Уменьшенные копии — служебные файлы оригинала, в списке их не показываем.
      if (isImageVariantKey(object.key)) continue;
      files.push({
        key: object.key,
        url: publicUploadUrl(publicHost, object.key),
        size: object.size,
        uploaded: object.uploaded instanceof Date ? object.uploaded.toISOString() : String(object.uploaded || ''),
        contentType: object.httpMetadata?.contentType || '',
        name: object.customMetadata?.originalName || object.key.split('/').pop() || object.key,
        folder,
        alt: '',
      });
    }
    if (!listing.truncated) {
      cursor = undefined;
      break;
    }
    if (!listing.cursor || listing.cursor === cursor) throw new Error('Не удалось продолжить загрузку списка R2');
    cursor = listing.cursor;
  }
  files.sort((a, b) => (a.uploaded < b.uploaded ? 1 : -1));
  return { files, markedFolders: [...markedFolders], nextCursor: cursor };
}

function collectFolders(files: MediaFile[], markedFolders: string[]): Array<{ name: string; count: number; size: number }> {
  const folders = new Map<string, { name: string; count: number; size: number }>();
  for (const folder of markedFolders) folders.set(folder, { name: folder, count: 0, size: 0 });
  for (const file of files) {
    if (!file.folder) continue;
    const entry = folders.get(file.folder) || { name: file.folder, count: 0, size: 0 };
    entry.count += 1;
    entry.size += file.size;
    folders.set(file.folder, entry);
  }
  return [...folders.values()].sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}

// Список загруженных файлов и папок (новые файлы сверху)
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const rateLimited = await enforceRateLimit(request, 'admin_media');
  if (rateLimited) return rateLimited;

  if (!verifyAdminPassword(getPassword(request), env)) {
    return json({ success: false, error: 'Unauthorized' }, { status: 401, headers: noStore });
  }
  if (!env.BUCKET) {
    return json({ success: false, error: 'Хранилище R2 не подключено (доступно только на продакшене)' }, { status: 503, headers: noStore });
  }

  try {
    const cursor = new URL(request.url).searchParams.get('cursor') || undefined;
    const { files, markedFolders, nextCursor } = await listUploads(env, cursor);
    const [{ map: altTexts, migration: altMigration }, usageSources] = await Promise.all([
      readAltTexts(env, files.map(file => file.key)),
      readUsageSources(env, request),
    ]);
    const usageIndex = usageSources ? buildUsageIndex(usageSources) : null;
    for (const file of files) {
      file.alt = altTexts.get(file.key) || '';
      if (usageIndex) file.usage = usageFor(usageIndex, file.key);
    }
    return json(
      {
        success: true,
        files,
        folders: collectFolders(files, markedFolders),
        nextCursor: nextCursor ?? null,
        altMigration,
        // false — статьи прочитать не удалось, у файлов нет `usage`, и клиент
        // считает использование сам по списку статей (видны только обложки).
        usageChecked: usageIndex !== null,
      },
      { headers: noStore },
    );
  } catch (error) {
    return json({ success: false, error: error instanceof Error ? error.message : 'Failed to list media' }, { status: 500, headers: noStore });
  }
};

/**
 * Действия медиатеки: удаление файлов, создание и удаление папок, перенос
 * файла между папками. Перенос меняет публичную ссылку, а удаление ломает её
 * совсем, поэтому оба разрешены только файлам, которых нет ни в одной
 * публикации, — это проверяет сам сервер по полным текстам статей
 * (`refuseIfUsed`), интерфейсу тут верить нельзя: его список статей без
 * текстов. Область действий ограничена префиксом uploads/.
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  // Профиль `admin_media` (rate-limit.ts): перенос сорока файлов по одному
  // запросу упирался в общие 30 запросов/мин админки. Пароль по-прежнему
  // обязателен; без профиля действует общий лимит по умолчанию.
  const rateLimited = await enforceRateLimit(request, 'admin_media');
  if (rateLimited) return rateLimited;

  const body = await readCappedJsonBody(request) as {
    password?: string; action?: string; key?: string; keys?: string[]; folder?: string; name?: string; alt?: string;
  };
  if (!verifyAdminPassword(getPassword(request, body), env)) {
    return json({ success: false, error: 'Unauthorized' }, { status: 401, headers: noStore });
  }
  if (!env.BUCKET) {
    return json({ success: false, error: 'Хранилище R2 не подключено' }, { status: 503, headers: noStore });
  }

  const bucket = env.BUCKET;
  const action = String(body.action || '');

  try {
    if (action === 'delete') {
      const keys = [...new Set((Array.isArray(body.keys) ? body.keys : [body.key]).map((key) => String(key || '')))];
      if (!keys.length || keys.some((key) => !isManagedKey(key))) {
        return json({ success: false, error: 'В запросе есть некорректный ключ файла' }, { status: 400, headers: noStore });
      }
      if (keys.length > MAX_MEDIA_DELETE_KEYS) {
        return json({ success: false, error: `За один раз можно удалить до ${MAX_MEDIA_DELETE_KEYS} файлов` }, { status: 400, headers: noStore });
      }
      const refused = await refuseIfUsed(env, request, keys, 'delete');
      if (refused) return refused;
      // Оригиналы и их варианты укладываются в один вызов R2.
      await bucket.delete(keys.flatMap((key) => [key, ...variantKeysFor(key)]));
      // Ссылка могла появиться между проверкой и удалением — например, в
      // соседней вкладке сохранили статью с этой обложкой (DA-77). Хранилище
      // и база не дают общей транзакции, поэтому после удаления проверяем ещё
      // раз и честно говорим, где теперь пустое место. Сохранение статьи со
      // ссылкой на уже удалённый файл сервер отклоняет сам.
      const after = await readUsageSources(env, request);
      const postIndex = after && buildUsageIndex(after);
      const lateUsage = postIndex ? keys.flatMap(key => usageFor(postIndex, key)) : [];
      // Подпись без файла не нужна, но её потеря не должна ронять удаление.
      if (env.DB) {
        try {
          await env.DB.prepare('DELETE FROM media_alt WHERE object_key IN (SELECT value FROM json_each(?))')
            .bind(JSON.stringify(keys)).run();
        } catch { /* таблицы может не быть — это не мешает удалить файл */ }
      }
      if (!postIndex) return json({ success: true, deleted: keys.length, warning: 'Файлы удалены, но повторно проверить использование не удалось. Обновите медиатеку.' }, { headers: noStore });
      if (lateUsage.length) {
        const titles = [...new Set(lateUsage)];
        return json({
          success: true,
          deleted: keys.length,
          warning: `Пока файл удалялся, его добавили: ${titles.slice(0, 3).map((title) => `«${title}»`).join(', ')}. Замените там картинку.`,
          usage: titles,
        }, { headers: noStore });
      }
      return json({ success: true, deleted: keys.length }, { headers: noStore });
    }

    if (action === 'set_alt') {
      const key = String(body.key || '');
      if (!isManagedKey(key)) {
        return json({ success: false, error: 'Некорректный файл' }, { status: 400, headers: noStore });
      }
      if (!env.DB) {
        return json({ success: false, error: 'База D1 не подключена' }, { status: 503, headers: noStore });
      }
      const alt = cleanAlt(body.alt);
      // Старая вкладка после переноса или удаления файла сохраняла подпись по
      // несуществующему ключу (DA-76): подпись повисала отдельно, а у самого
      // файла оставалась прежняя.
      if (alt && !(await bucket.head(key))) {
        return json({ success: false, code: 'MEDIA_MOVED', error: 'Файл перенесли или удалили. Обновите медиатеку и сохраните подпись заново.' }, { status: 409, headers: noStore });
      }
      try {
        if (alt) {
          await env.DB
            .prepare('INSERT OR REPLACE INTO media_alt (object_key, alt, updated_at) VALUES (?, ?, ?)')
            .bind(key, alt, new Date().toISOString())
            .run();
        } else {
          await env.DB.prepare('DELETE FROM media_alt WHERE object_key = ?').bind(key).run();
        }
      } catch (error) {
        if (isMissingTableError(error)) {
          return json(
            {
              success: false,
              migrationRequired: true,
              migration: ALT_MIGRATION,
              error: `Примените миграцию ${ALT_MIGRATION} — до неё alt-тексты негде хранить.`,
            },
            { status: 503, headers: noStore },
          );
        }
        throw error;
      }
      return json({ success: true, key, alt }, { headers: noStore });
    }

    if (action === 'create_folder') {
      const folder = normalizeFolderName(body.name ?? body.folder);
      if (!folder) {
        return json({
          success: false,
          error: `Название папки — латиница или кириллица, цифры, дефис; до ${MAX_FOLDER_NAME_LENGTH} символов и не в виде даты.`,
        }, { status: 400, headers: noStore });
      }
      // Пустая папка в объектном хранилище существует только как объект-метка.
      await bucket.put(`${UPLOADS_PREFIX}${folder}/${FOLDER_MARKER}`, new Uint8Array(0), {
        httpMetadata: { contentType: 'application/x-empty', cacheControl: 'no-store' },
        customMetadata: { folderMarker: 'true' },
      });
      return json({ success: true, folder }, { headers: noStore });
    }

    if (action === 'delete_folder') {
      const folder = normalizeFolderName(body.name ?? body.folder);
      if (!folder) return json({ success: false, error: 'Некорректное имя папки' }, { status: 400, headers: noStore });
      const listing = await bucket.list({ prefix: `${UPLOADS_PREFIX}${folder}/`, limit: 20 });
      const files = listing.objects.filter((object) => !isFolderMarker(object.key) && !isImageVariantKey(object.key));
      // Уменьшенные копии без оригинала — это загрузка, которая идёт прямо
      // сейчас (копии пишутся первыми), или след прерванной. Удаление папки
      // их уносило, и загрузка выдавала адрес картинки без копий (DA-78).
      const variants = listing.objects.filter((object) => isImageVariantKey(object.key));
      if (files.length > 0 || variants.length > 0 || listing.truncated) {
        return json({
          success: false,
          error: files.length
            ? 'Папка не пуста. Сначала перенесите или удалите файлы из неё.'
            : variants.length
              ? 'В папку сейчас загружается картинка или осталась прерванная загрузка. Подождите минуту и обновите медиатеку.'
              : 'Не удалось проверить, что папка пуста.',
        }, { status: 409, headers: noStore });
      }
      for (const object of listing.objects) await bucket.delete(object.key);
      return json({ success: true, folder }, { headers: noStore });
    }

    if (action === 'move') {
      const folder = String(body.folder ?? '');
      // Сохраняем поддержку одиночного переноса для предпросмотра.
      if (Array.isArray(body.keys)) {
        const keys = [...new Set(body.keys.map((key) => String(key || '')).filter(Boolean))];
        if (!keys.length) return json({ success: false, error: 'Не указан ни один файл' }, { status: 400, headers: noStore });
        if (keys.length > MAX_MEDIA_MOVE_KEYS) {
          return json({ success: false, error: `За один раз можно перенести до ${MAX_MEDIA_MOVE_KEYS} файлов` }, { status: 400, headers: noStore });
        }
        const refused = await refuseIfUsed(env, request, keys, 'move');
        if (refused) return refused;
        const moved: MediaMoveResult[] = [];
        const failed: Array<{ key: string; error: string }> = [];
        // Не тронутые этим запросом: не уместились в бюджет или идут после
        // прерванного переноса. Клиент шлёт их следующим запросом.
        const skipped: string[] = [];
        let spent = 0;
        let interrupted = '';
        for (const key of keys) {
          const cost = moveCost(key);
          if (interrupted || spent + cost > MOVE_BUDGET) {
            skipped.push(key);
            continue;
          }
          spent += cost;
          let outcome: MoveOutcome;
          try {
            outcome = await moveUpload(env, bucket, key, folder);
          } catch (error) {
            // Бросок хранилища посреди переноса (сеть, лимит подзапросов):
            // дальше не идём — следующий вызов упал бы так же, а этот файл
            // мог успеть скопироваться без удаления исходника.
            const message = error instanceof Error ? error.message : String(error);
            failed.push({ key, error: `Перенос прерван: ${message}` });
            interrupted = key;
            continue;
          }
          if (outcome.ok) {
            const { key: newKey, previousKey, moved: didMove } = outcome;
            moved.push({ key: newKey, previousKey, moved: didMove,
              url: publicUploadUrl(getPublicHost(env), newKey), folder: folderFromKey(newKey) });
          } else failed.push({ key, error: outcome.error });
        }
        const error = interrupted
          ? `${failed[failed.length - 1].error}. Обновите список — «${interrupted.split('/').pop()}» мог остаться в обеих папках.`
          : failed.length
            ? `Не перенесено ${failed.length} из ${keys.length}: ${failed[0].error}`
            : '';
        return json({
          success: failed.length === 0 || moved.length > 0,
          moved,
          failed,
          skipped,
          ...(interrupted ? { interrupted } : {}),
          ...(error ? { error } : {}),
        }, { headers: noStore });
      }

      const singleKey = String(body.key || '');
      const refused = await refuseIfUsed(env, request, [singleKey], 'move');
      if (refused) return refused;
      const outcome = await moveUpload(env, bucket, singleKey, folder);
      if (!outcome.ok) return json({ success: false, error: outcome.error }, { status: outcome.status, headers: noStore });
      return json({ success: true, key: outcome.key, previousKey: outcome.previousKey, moved: outcome.moved }, { headers: noStore });
    }

    return json({ success: false, error: 'Неизвестное действие или файл' }, { status: 400, headers: noStore });
  } catch (error) {
    return json({ success: false, error: error instanceof Error ? error.message : 'Не удалось выполнить действие' }, { status: 500, headers: noStore });
  }
};
