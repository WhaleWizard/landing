import { json } from '../../_lib/http';
import { boundedMultipart } from '../../_lib/bounded-multipart';
import { CACHE_CONTROL } from '../../_lib/cache';
import { verifyAdminPassword } from '../../_lib/auth';
import { enforceRateLimit } from '../../_lib/rate-limit';
import { UPLOADS_PREFIX, normalizeFolderName, publicUploadUrl } from '../../_lib/media-folders';
import { dimensionSuffix, isValidImageDimension, variantKey, variantWidths } from '../../_lib/image-variants';
import type { Env } from '../../_lib/types';

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const MAX_MULTIPART_UPLOAD_BYTES = MAX_UPLOAD_BYTES * 2;

const ALLOWED_UPLOAD_TYPES: Record<string, string[]> = {
  'image/jpeg': ['jpg', 'jpeg'],
  'image/png': ['png'],
  'image/webp': ['webp'],
  'image/gif': ['gif'],
  'image/avif': ['avif'],
  'application/pdf': ['pdf'],
  'application/zip': ['zip'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['docx'],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['xlsx'],
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': ['pptx'],
};

// Пароль берётся только из заголовка: поле формы прочитать нельзя, не разобрав
// тело запроса целиком, а разбирать тело до проверки доступа — значит делать
// работу за неавторизованного отправителя. Все вызывающие стороны в админке
// передают заголовок.
function getPassword(request: Request): string {
  return request.headers.get('X-Admin-Password') || '';
}

// Та же таблица, что у transliterate() в редакторе статей (Admin.tsx): файл
// «Договор.pdf» в медиатеке называется «dogovor.pdf», а не «upload.pdf».
const CYRILLIC_TO_LATIN: Record<string, string> = {
  'а': 'a', 'б': 'b', 'в': 'v', 'г': 'g', 'д': 'd', 'е': 'e', 'ё': 'e',
  'ж': 'zh', 'з': 'z', 'и': 'i', 'й': 'y', 'к': 'k', 'л': 'l', 'м': 'm',
  'н': 'n', 'о': 'o', 'п': 'p', 'р': 'r', 'с': 's', 'т': 't', 'у': 'u',
  'ф': 'f', 'х': 'h', 'ц': 'ts', 'ч': 'ch', 'ш': 'sh', 'щ': 'sch', 'ъ': '',
  'ы': 'y', 'ь': '', 'э': 'e', 'ю': 'yu', 'я': 'ya',
};

function transliterate(value: string): string {
  return value.toLowerCase().split('').map((char) => (
    Object.prototype.hasOwnProperty.call(CYRILLIC_TO_LATIN, char) ? CYRILLIC_TO_LATIN[char] : char
  )).join('');
}

/**
 * Имя файла: расширение берётся из исходного имени ДО очистки, очищается
 * только основа.
 *
 * Раньше имя целиком проходило через замену всего, кроме латиницы, на «-»:
 * «Договор.pdf» превращался в «-.pdf», обрезка краёв оставляла «pdf» без
 * точки, и проверка расширения отвечала «File extension .unknown». Любой
 * файл с русским именем — договор в «Клиентах», обложка в редакторе — не
 * загружался, пока владелец не переименует его латиницей.
 */
function splitFilename(filename: string): { base: string; ext: string } {
  const raw = String(filename || '').normalize('NFKC').trim();
  const match = raw.match(/^(.*)\.([A-Za-z0-9]+)$/);
  return { base: match ? match[1] : raw, ext: (match ? match[2] : '').toLowerCase() };
}

function sanitizeBase(base: string): string {
  // Точка в основе не пропускается намеренно: иначе появлялось бы второе
  // расширение, а суффикс размеров копий ищет ровно одно в конце имени.
  const cleaned = transliterate(base)
    .normalize('NFKD')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return cleaned || 'upload';
}

/** Одно имя на всё: проверку, ключ в R2, Content-Disposition и метаданные. */
export function buildSafeName(filename: string): { safeName: string; ext: string } {
  const { base, ext } = splitFilename(filename);
  const safeBase = sanitizeBase(base);
  return { safeName: ext ? `${safeBase}.${ext}` : safeBase, ext };
}

function matchesPrefix(bytes: Uint8Array, prefix: number[]): boolean {
  if (bytes.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i += 1) {
    if (bytes[i] !== prefix[i]) return false;
  }
  return true;
}

function asciiSlice(bytes: Uint8Array, start: number, end: number): string {
  const limit = Math.min(bytes.length, end);
  let out = '';
  for (let i = start; i < limit; i += 1) out += String.fromCharCode(bytes[i]);
  return out;
}

function matchesMagicBytes(head: Uint8Array, mime: string): boolean {
  switch (mime) {
    case 'image/jpeg':
      return head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
    case 'image/png':
      return matchesPrefix(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case 'image/gif': {
      const sig = asciiSlice(head, 0, 6);
      return sig === 'GIF87a' || sig === 'GIF89a';
    }
    case 'image/webp':
      return head.length >= 12 && asciiSlice(head, 0, 4) === 'RIFF' && asciiSlice(head, 8, 12) === 'WEBP';
    case 'image/avif':
      return head.length >= 12 && asciiSlice(head, 4, 8) === 'ftyp' && /(?:avif|avis)/i.test(asciiSlice(head, 8, 64));
    case 'application/pdf':
      return head.length >= 5 && asciiSlice(head, 0, 5) === '%PDF-';
    case 'application/zip':
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
    case 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':
    case 'application/vnd.openxmlformats-officedocument.presentationml.presentation':
      return head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b && (
        (head[2] === 0x03 && head[3] === 0x04)
        || (head[2] === 0x05 && head[3] === 0x06)
        || (head[2] === 0x07 && head[3] === 0x08)
      );
    default:
      return false;
  }
}

export async function validateMagicBytes(file: File, mime: string): Promise<string | null> {
  const head = new Uint8Array(await file.slice(0, 64).arrayBuffer());
  if (!matchesMagicBytes(head, mime)) {
    return `Содержимое файла не соответствует заявленному типу ${mime}`;
  }
  return null;
}

export function validateUpload(file: File, ext: string): string | null {
  if (file.size <= 0) return 'Файл пустой';
  if (file.size > MAX_UPLOAD_BYTES) return 'Файл слишком большой: не больше 15 МБ';

  const mime = String(file.type || '').toLowerCase();
  const allowedExtensions = Object.prototype.hasOwnProperty.call(ALLOWED_UPLOAD_TYPES, mime) ? ALLOWED_UPLOAD_TYPES[mime] : undefined;
  if (!allowedExtensions) return `Такой тип файла загружать нельзя (${mime || 'тип не определён'})`;

  // Сверка расширения с типом не ослабляется: файл без расширения или с чужим
  // по-прежнему получает 400, а SVG/HTML/JS закрыты списком типов выше.
  if (!allowedExtensions.includes(ext)) {
    return `Расширение файла «.${ext || '?'}» не совпадает с его типом ${mime}`;
  }

  return null;
}

/** Картинки, у которых бывают копии: GIF не пережимается, документы — не картинки. */
const VARIANT_SOURCE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif']);
const VARIANT_FIELD = /^variant-(\d{1,5})$/;

type VariantPlan = { width: number; height: number; files: Array<{ width: number; file: File }> };

/**
 * Копии принимаются только полным набором: суффикс размеров в имени файла
 * обещает странице все ширины сразу, и одна недостающая дала бы в `srcset`
 * ссылку на пустоту. Набор ширин сервер выводит сам из ширины оригинала.
 */
function readVariantPlan(formData: FormData, file: File): VariantPlan | null | string {
  const fields = [...formData.keys()].filter((name) => VARIANT_FIELD.test(name));
  const hasSize = formData.has('width') || formData.has('height');
  if (!fields.length && !hasSize) return null;

  const mime = String(file.type || '').toLowerCase();
  if (!VARIANT_SOURCE_TYPES.has(mime)) return 'Image variants are allowed only for JPEG, PNG, WebP or AVIF';
  const width = Number(formData.get('width'));
  const height = Number(formData.get('height'));
  if (!isValidImageDimension(width) || !isValidImageDimension(height)) return 'Invalid image width or height';

  const expected = variantWidths(width);
  const provided = new Set(fields.map((name) => Number(VARIANT_FIELD.exec(name)?.[1])));
  if (provided.size !== expected.length || expected.some((value) => !provided.has(value))) {
    return `Image variants must be exactly: ${expected.join(', ')}`;
  }

  const files: Array<{ width: number; file: File }> = [];
  for (const value of expected) {
    const variant = formData.get(`variant-${value}`);
    if (!(variant instanceof File)) return `Variant ${value} is not a file`;
    if (String(variant.type || '').toLowerCase() !== 'image/webp') return `Variant ${value} must be image/webp`;
    if (variant.size <= 0 || variant.size > MAX_UPLOAD_BYTES) return `Variant ${value} has invalid size`;
    files.push({ width: value, file: variant });
  }
  return { width, height, files };
}

function getPublicHost(env: Env): string {
  return String(env.R2_PUBLIC_HOST || 'https://pub-0c68f065a6a3442c97a55535ba03e377.r2.dev').replace(/\/$/, '');
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  // Свой профиль ограничения (`admin_media` в rate-limit.ts): сорок
  // скриншотов подряд упирались в общие 30 запросов/мин админки на 31-м
  // файле. Пароль роут проверяет по-прежнему; без профиля в rate-limit.ts
  // действует общий лимит по умолчанию.
  const rateLimited = await enforceRateLimit(request, 'admin_media');
  if (rateLimited) return rateLimited;

  // Проверка доступа идёт до чтения тела. Раньше сюда сначала приходил
  // request.formData(), и неавторизованный запрос успевал заставить сервер
  // разобрать присланный файл; кривой запрос при этом падал в 500 с текстом
  // ошибки парсера наружу.
  if (!verifyAdminPassword(getPassword(request), env)) {
    return json({ success: false, error: 'Unauthorized' }, { status: 401, headers: { 'Cache-Control': CACHE_CONTROL.noStore } });
  }

  // Тело обязано быть multipart-формой. Без этого request.formData() бросает
  // исключение, а не возвращает ошибку, и клиент получал 500 вместо 415.
  const contentType = String(request.headers.get('Content-Type') || '').toLowerCase();
  if (!contentType.includes('multipart/form-data')) {
    return json(
      { success: false, error: 'Файл не передан' },
      { status: 415, headers: { 'Cache-Control': CACHE_CONTROL.noStore } },
    );
  }

  // Объявленный размер отсекается до разбора тела: оригинал (до 15 МБ) плюс
  // полный комплект WebP-копий в multipart-теле ограничены 30 МБ.
  const declaredLength = Number(request.headers.get('Content-Length') || 0);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_MULTIPART_UPLOAD_BYTES) {
    return json(
      { success: false, error: 'Файл слишком большой: запрос загрузки не должен превышать 30 МБ' },
      { status: 413, headers: { 'Cache-Control': CACHE_CONTROL.noStore } },
    );
  }

  if (!env.BUCKET) {
    return json({ success: false, error: 'R2 bucket is not configured' }, { status: 503, headers: { 'Cache-Control': CACHE_CONTROL.noStore } });
  }

  try {
    const formData = await boundedMultipart(request, MAX_MULTIPART_UPLOAD_BYTES);
    if (typeof formData === 'number') return json({ success:false, error:'Не удалось принять файл: проверьте формат и размер.' }, {status:formData, headers:{'Cache-Control':'no-store'}});

    const file = formData.get('file') as File | null;
    if (!file || typeof file === 'string' || typeof file.slice !== 'function') {
      return json({ success: false, error: 'Файл не выбран' }, { status: 400, headers: { 'Cache-Control': CACHE_CONTROL.noStore } });
    }

    const { safeName, ext } = buildSafeName(file.name);
    const validationError = validateUpload(file, ext);
    if (validationError) {
      return json({ success: false, error: validationError }, { status: 400, headers: { 'Cache-Control': CACHE_CONTROL.noStore } });
    }

    const plan = readVariantPlan(formData, file);
    if (typeof plan === 'string') {
      return json({ success: false, error: plan }, { status: 400, headers: { 'Cache-Control': CACHE_CONTROL.noStore } });
    }

    const totalUploadedBytes = file.size + (plan ? plan.files.reduce((sum, item) => sum + item.file.size, 0) : 0);
    if (totalUploadedBytes > MAX_MULTIPART_UPLOAD_BYTES) {
      return json(
        { success: false, error: 'Суммарный размер файла и его копий превышает допустимые 30 МБ' },
        { status: 413, headers: { 'Cache-Control': CACHE_CONTROL.noStore } },
      );
    }

    const fileMime = String(file.type || '').toLowerCase();
    const magicError = await validateMagicBytes(file, fileMime);
    if (magicError) {
      return json({ success: false, error: magicError }, { status: 400, headers: { 'Cache-Control': CACHE_CONTROL.noStore } });
    }
    if (plan) {
      for (const item of plan.files) {
        const variantMagicError = await validateMagicBytes(item.file, 'image/webp');
        if (variantMagicError) {
          return json({ success: false, error: `Копия ${item.width}px: ${variantMagicError}` }, { status: 400, headers: { 'Cache-Control': CACHE_CONTROL.noStore } });
        }
      }
    }

    // Папка выбирается в медиатеке; без неё раскладка остаётся прежней — по дате.
    const folder = normalizeFolderName(formData.get('folder'));
    // Суффикс размеров получает только файл с полным набором копий.
    const storedName = plan
      ? safeName.replace(/(\.[a-z0-9]+)$/i, `${dimensionSuffix(plan.width, plan.height)}$1`)
      : safeName;
    // Номер загрузки — отпечаток содержимого из браузера (DA-81). С ним ключ
    // одинаков для повтора того же файла: потерянный ответ и повторная
    // отправка больше не дают два оригинала и двойной набор копий. Без номера
    // (старые вкладки) ключ, как раньше, случайный.
    const uploadIdRaw = String(formData.get('upload_id') || '').toLowerCase();
    let uploadId = '';
    if (uploadIdRaw) {
      if (!/^(?:[a-f0-9]{32}|[a-f0-9]{64})$/.test(uploadIdRaw)) return json({success:false,error:'Некорректный номер загрузки.'},{status:400});
      const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
      const computed = Array.from(new Uint8Array(digest), b=>b.toString(16).padStart(2,'0')).join('');
      if (computed.slice(0,uploadIdRaw.length) !== uploadIdRaw) return json({success:false,error:'Отпечаток файла не совпадает. Повторно выберите файл.'},{status:400});
      uploadId = computed.slice(0,32);
    }
    const key = `${UPLOADS_PREFIX}${folder ? `${folder}/` : ''}${new Date().toISOString().slice(0, 10)}/${uploadId || `${Date.now()}-${crypto.randomUUID()}`}-${storedName}`;
    const contentType = String(file.type || 'application/octet-stream').toLowerCase();
    const isImage = contentType.startsWith('image/');
    const immutable = 'public, max-age=31536000, immutable';

    const variantWidths = plan ? plan.files.map((item) => item.width) : [];
    const success = (extra: Record<string, unknown> = {}) => json(
      { success: true, url: publicUploadUrl(getPublicHost(env), key), key, contentType, size: file.size, variants: variantWidths, ...extra },
      { headers: { 'Cache-Control': CACHE_CONTROL.noStore } },
    );
    // Тот же файл уже загружен под этим номером — это повтор, а не новый файл.
    if (uploadId && await env.BUCKET.head(key)) return success({ idempotent: true });

    // Сначала копии, оригинал последним: ссылка уходит в статью, только когда
    // на месте всё, на что она укажет. Сбой посередине убирает записанное.
    const writtenVariants: string[] = [];
    if (plan) {
      try {
        for (const variant of plan.files) {
          const target = variantKey(key, variant.width);
          if (!target) throw new Error('variant key');
          await env.BUCKET.put(target, variant.file.stream(), {
            httpMetadata: { contentType: 'image/webp', cacheControl: immutable, contentDisposition: 'inline' },
            customMetadata: { originalName: safeName, uploadedBy: 'admin', variantOf: key, variantWidth: String(variant.width) },
          });
          writtenVariants.push(target);
        }
      } catch (error) {
        if (!uploadId) for (const target of writtenVariants) await env.BUCKET.delete(target).catch(() => undefined);
        throw error;
      }
    }

    // Сбой записи оригинала тоже убирает уже записанные копии (DA-74):
    // иначе в хранилище оставались невидимые в медиатеке файлы.
    let original: unknown;
    try {
      original = await env.BUCKET.put(key, file.stream(), {
        httpMetadata: {
          contentType,
          cacheControl: immutable,
          contentDisposition: isImage ? 'inline' : `attachment; filename="${safeName}"`,
        },
        customMetadata: {
          originalName: safeName,
          uploadedBy: 'admin',
        },
        ...(uploadId ? { onlyIf: new Headers({ 'If-None-Match': '*' }) } : {}),
      });
    } catch (error) {
      // A concurrent content-addressed retry may already reference these variants.
      if (!uploadId) for (const target of writtenVariants) await env.BUCKET.delete(target).catch(() => undefined);
      throw error;
    }
    // Параллельный повтор того же файла успел записать оригинал первым:
    // копии у обоих одинаковые, результат тот же.
    if (original === null) return success({ idempotent: true });
    return success();
  } catch (error) {
    // Внутренняя причина уходит в лог, а не в ответ: текст исключения парсера
    // рассказывал вызывающей стороне об устройстве обработчика.
    console.error('[Admin upload] Failed:', error);
    return json({ success: false, error: 'Не удалось загрузить файл' }, { status: 500, headers: { 'Cache-Control': CACHE_CONTROL.noStore } });
  }
};
