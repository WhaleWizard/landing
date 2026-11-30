/**
 * Неразрывные пробелы в отображаемом тексте (CL-26, CL-30).
 *
 * Русский набор требует, чтобы тире не начинало строку, а число не
 * разрывалось между разрядами («$810» в конце строки и «000» на следующей),
 * как и название площадки («Meta» / «Ads»). Тексты приходят и из кода, и из
 * CMS, поэтому правило одно и применяется при выводе, а не правкой каждой
 * строки. Меняются только пробелы — буквы и цифры остаются прежними, а в
 * базу ничего не записывается.
 *
 * Функция чистая: на сборке и в браузере результат одинаковый, поэтому
 * гидратация первого экрана не расходится.
 */

const NBSP = ' ';

/** Тире отдельным словом: пробел перед ним становится неразрывным. */
const SPACE_BEFORE_DASH = / ([—–])(?=\s|$)/g;
/** Разряды числа: «810 000», «1 200 000». */
const SPACE_BETWEEN_DIGIT_GROUPS = /(\d) (?=\d{3}(?!\d))/g;
/** Число и валюта, процент или сокращение: «500 USD», «20 %», «3 млн». */
const SPACE_BEFORE_UNIT = /(\d) (?=(?:₽|\$|€|USD|EUR|RUB|UZS|руб\.?|сум|%|млн|млрд|тыс\.?)(?![\p{L}\d]))/gu;
/** Названия площадок и инструментов, которые нельзя разрывать. */
const BRAND_PAIRS = /\b(Meta|Google|Performance|Search|Tag|Events) (Ads|Apps|Pixel|Analytics|Max|Console|Manager)\b/g;

/**
 * Короткие предлоги, союзы и частицы не остаются в конце строки: «в», «со»,
 * «и», «до», «от», «для»… привязываются к следующему слову. Так строка не
 * обрывается на «Что клиенты ценят в работе со» с «мной» на следующей.
 * Без lookbehind — регулярные выражения с ним роняют старые iPhone (до iOS 16.4).
 */
const SHORT_WORD_BEFORE_SPACE = /(^|[\s(«„"'—–-])(а|в|во|да|до|за|и|из|изо|к|ко|на|не|ни|но|о|об|обо|от|ото|по|с|со|у|я|мы|вы|без|для|над|под|при|про|или|перед|через|после|между|около)( )/giu;
/** Частицы «же», «ли», «бы» держатся за предыдущее слово. */
const SPACE_BEFORE_PARTICLE = / (ли|ль|же|ж|бы|б)(?=$|[\s.,!?;:…»)])/giu;

function bindShortWords(value: string): string {
  // Цепочка «и в работе»: совпадения не пересекаются, поэтому второй проход
  // привязывает слово, разделитель перед которым съел первый.
  let result = value;
  for (let pass = 0; pass < 3; pass += 1) {
    const next = result.replace(SHORT_WORD_BEFORE_SPACE, `$1$2${NBSP}`);
    if (next === result) break;
    result = next;
  }
  return result.replace(SPACE_BEFORE_PARTICLE, `${NBSP}$1`);
}

export function typographText(value: string): string {
  if (typeof value !== 'string' || !value.includes(' ')) return value;
  return bindShortWords(value
    .replace(SPACE_BEFORE_DASH, `${NBSP}$1`)
    .replace(SPACE_BETWEEN_DIGIT_GROUPS, `$1${NBSP}`)
    .replace(SPACE_BEFORE_UNIT, `$1${NBSP}`)
    .replace(BRAND_PAIRS, (match, first: string, second: string) => (isBrandPair(first, second) ? `${first}${NBSP}${second}` : match)));
}

const BRANDS = new Set([
  'Meta Ads', 'Meta Apps', 'Meta Pixel', 'Google Ads', 'Google Analytics', 'Performance Max',
  'Search Console', 'Tag Manager', 'Events Manager',
]);

function isBrandPair(first: string, second: string): boolean {
  return BRANDS.has(`${first} ${second}`);
}

/** Поля текстов сайта, которые не выводятся как текст: адреса, шрифты, эффекты. */
const STRUCTURAL_KEYS = new Set([
  'href', 'to', 'url', 'link', 'src', 'image', 'icon', 'id', 'key', 'slug', 'anchor',
  'font', 'effect', 'speed', 'color', 'typography', 'hiddenSections', 'sectionOrder',
]);

const contentCache = new WeakMap<object, unknown>();

/**
 * Тот же набор правил для всего объекта текстов страницы. Результат для
 * одного и того же объекта кэшируется: React получает стабильную ссылку и не
 * перерисовывает секцию без причины.
 */
export function typographContent<T>(value: T, key = ''): T {
  if (typeof value === 'string') return (STRUCTURAL_KEYS.has(key) ? value : typographText(value)) as T;
  if (!value || typeof value !== 'object' || STRUCTURAL_KEYS.has(key)) return value;
  const cached = contentCache.get(value as object);
  if (cached !== undefined) return cached as T;
  const result = Array.isArray(value)
    ? value.map((item) => typographContent(item, key))
    : Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([field, item]) => [field, typographContent(item, field)]));
  contentCache.set(value as object, result);
  return result as T;
}

/** Теги, внутри которых текст не трогается: код показывается как есть. */
const RAW_TAGS = /^<\s*(\/?)\s*(pre|code|script|style|textarea|kbd|samp)\b/i;
const HEADING_TAGS = /^<\s*(\/?)\s*h[1-4]\b/i;
const HEADING_SHORT_WORD = /^[«"“(]*[A-Za-zА-Яа-яЁё]{1,2}$/;
const HEADING_CONNECTOR = /^(?:как|что|где|кто|чем|все|это|уже|ещё|при|без|под|над|про|или)$/iu;
const HEADING_DASH = /^[—–-]+$/;

function canJoinHeadingTail(left: string, right: string): boolean {
  if (!left || !right) return false;
  if (right.includes(NBSP) || left.split(NBSP).length > 2) return false;
  if (/[/:—–-]$/.test(left) || /^[/:—–-]/.test(right)) return false;
  return left.length + 1 + right.length <= 18;
}

/**
 * Грамотные переносы для заголовков: предлоги, короткие вопросительные слова и
 * связки (1–3 буквы) не висят в конце строки, а одиночное слово не падает
 * одно на последнюю строку.
 */
export function typographHeadingText(input: string): string {
  if (typeof input !== 'string' || !input.includes(' ')) return input;
  const value = typographText(input);
  const leading = /^[ \t\r\n]+/.exec(value)?.[0] ?? '';
  const trailing = /[ \t\r\n]+$/.exec(value)?.[0] ?? '';
  const trimmed = value.slice(leading.length, value.length - trailing.length);
  if (!trimmed.includes(' ')) return value;

  const words = trimmed.split(' ');
  const glueTail = words.length >= 3 && canJoinHeadingTail(words[words.length - 2], words[words.length - 1]);
  let result = words[0];

  for (let index = 1; index < words.length; index += 1) {
    const prev = words[index - 1];
    const curr = words[index];
    const isLastEdge = index === words.length - 1;
    const isConnector = HEADING_SHORT_WORD.test(prev)
      || (HEADING_CONNECTOR.test(prev) && !/[,:;.!?]$/.test(prev) && (!curr.includes(NBSP) || prev.length + 1 + curr.length <= 20));
    const glued = HEADING_DASH.test(curr) || isConnector || (glueTail && isLastEdge);
    result += (glued ? NBSP : ' ') + curr;
  }

  return `${leading}${result}${trailing}`;
}

/**
 * Типографика для HTML статьи при выводе. Меняется только текст между
 * тегами, атрибуты и код в `<pre>`/`<code>` остаются как есть; внутри `<h1>–<h4>`
 * дополнительно удерживаются хвостовые слова. Хранимый текст статьи не меняется.
 */
export function typographHtml(html: string): string {
  if (typeof html !== 'string' || !html.includes(' ')) return html;
  let rawDepth = 0;
  let headingDepth = 0;
  return html.split(/(<[^>]*>)/).map((part) => {
    if (part.startsWith('<')) {
      const match = RAW_TAGS.exec(part);
      if (match && !part.endsWith('/>')) rawDepth = Math.max(0, rawDepth + (match[1] ? -1 : 1));
      const headingMatch = HEADING_TAGS.exec(part);
      if (headingMatch && !part.endsWith('/>')) headingDepth = Math.max(0, headingDepth + (headingMatch[1] ? -1 : 1));
      return part;
    }
    if (rawDepth > 0) return part;
    return headingDepth > 0 ? typographHeadingText(part) : typographText(part);
  }).join('');
}
