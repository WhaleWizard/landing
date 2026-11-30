import {
  useCallback,
  useEffect,
  useState,
  type CSSProperties,
  type RefCallback,
} from 'react';

import { CONTENT_FONT_CATALOG, type ContentFontWeight } from './contentFontCatalog';

export type {
  ContentFontCategory,
  ContentFontDefinition,
  ContentFontSource,
  ContentFontWeight,
} from './contentFontCatalog';
export { CONTENT_FONT_CATALOG } from './contentFontCatalog';

type CatalogWeight = (typeof CONTENT_FONT_CATALOG)[number]['weights'][number];

export type TypographyPreset = 'compact' | 'standard' | 'large';
export type TypographySize = TypographyPreset | number;
export type ContentTitleWeight = 'auto' | CatalogWeight;
export type ContentTitleLineHeight = 'auto' | 'tight' | 'snug' | 'normal' | 'relaxed';
export type ContentTitleLetterSpacing = 'auto' | 'tight' | 'normal' | 'wide';

export type ContentFontId = (typeof CONTENT_FONT_CATALOG)[number]['id'];
export type ContentFont = (typeof CONTENT_FONT_CATALOG)[number];

export const CONTENT_FONT_OPTIONS = CONTENT_FONT_CATALOG;
export const DISPLAY_CONTENT_FONTS = CONTENT_FONT_CATALOG;
export const BODY_SAFE_CONTENT_FONTS = CONTENT_FONT_CATALOG.filter((font) => font.bodySafe);

const CONTENT_FONT_BY_ID = new Map<string, ContentFont>(
  CONTENT_FONT_CATALOG.map((font) => [font.id, font]),
);

const SERIF_FALLBACK = 'Georgia, "Times New Roman", Times, serif';
const HANDWRITTEN_FALLBACK = '"Segoe Print", "Bradley Hand", cursive';
const MONO_FALLBACK = 'ui-monospace, "Cascadia Mono", Consolas, "Courier New", monospace';
const TITLE_AUTO_FAMILY = 'var(--ww-font-display, "Segoe UI", ui-sans-serif, system-ui, sans-serif)';
const BODY_AUTO_FAMILY = 'var(--ww-font-text, "Segoe UI", ui-sans-serif, system-ui, sans-serif)';
// Акцидентные шрифты с засечками: пока грузится файл, подмена должна быть
// тоже с засечками, иначе строка на мгновение меняет ширину и «прыгает».
const DISPLAY_SERIF_FONT_IDS = new Set<string>([
  'prata',
  'cormorant-garamond',
  'oranienbaum',
  'playfair-display',
  'yeseva-one',
  'forum',
  'kelly-slab',
  'ruslan-display',
]);

export function isContentFontId(value: unknown): value is ContentFontId {
  return typeof value === 'string' && CONTENT_FONT_BY_ID.has(value);
}

export function getContentFontDefinition(value: unknown): ContentFont {
  return (typeof value === 'string' && CONTENT_FONT_BY_ID.get(value)) || CONTENT_FONT_CATALOG[0];
}

export function isBodySafeContentFont(value: unknown): boolean {
  return getContentFontDefinition(value).bodySafe;
}

export function ensureFontLibraryLoaded(): void {
  if (typeof document === 'undefined') return;
  const libraryLink = document.querySelector('link[data-ww-font-library]') as HTMLLinkElement | null;
  if (libraryLink) {
    if (libraryLink.media && libraryLink.media !== 'all') libraryLink.media = 'all';
    return;
  }
  const existing = document.querySelector('link[href*="/fonts/library.css"]') as HTMLLinkElement | null;
  if (existing) {
    existing.setAttribute('data-ww-font-library', '1');
    if (existing.media && existing.media !== 'all') existing.media = 'all';
    return;
  }
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = '/fonts/library.css';
  link.setAttribute('data-ww-noncritical', '1');
  link.setAttribute('data-ww-font-library', '1');
  document.head.appendChild(link);
}
export function fontFamilyForContent(
  value: ContentFontId | string | null | undefined,
  role: 'title' | 'body' = 'title',
): string {
  const font = getContentFontDefinition(value);
  if (font.id === 'auto' || (role === 'body' && !font.bodySafe)) {
    return role === 'body' ? BODY_AUTO_FAMILY : TITLE_AUTO_FAMILY;
  }
  if (font.id !== 'inter' && typeof window !== 'undefined') {
    queueMicrotask(ensureFontLibraryLoaded);
  }

  const fallback = font.category === 'mono'
    ? MONO_FALLBACK
    : font.category === 'serif' || DISPLAY_SERIF_FONT_IDS.has(font.id)
      ? SERIF_FALLBACK
      : font.category === 'handwritten'
        ? HANDWRITTEN_FALLBACK
        : role === 'body' ? BODY_AUTO_FAMILY : TITLE_AUTO_FAMILY;
  return `${font.cssFamily}, ${fallback}`;
}

export type ContentTypography = {
  /** Legacy presets remain valid; numeric values are interpreted as CSS px. */
  titleDesktop?: TypographySize;
  titleMobile?: TypographySize;
  /** Legacy body preset controlling both breakpoints. */
  body?: TypographyPreset;
  /** Optional exact body sizes in CSS px. */
  bodyDesktop?: number;
  bodyMobile?: number;
  titleFont?: ContentFontId;
  bodyFont?: ContentFontId;
  /** 0 and undefined both mean unlimited. */
  titleMaxLinesDesktop?: number;
  /** 0 and undefined both mean unlimited. */
  titleMaxLinesMobile?: number;
  titleWeight?: ContentTitleWeight;
  titleLineHeight?: ContentTitleLineHeight;
  titleLetterSpacing?: ContentTitleLetterSpacing;
};

export type NormalizedContentTypography = {
  titleDesktop: TypographySize;
  titleMobile: TypographySize;
  body: TypographyPreset;
  bodyDesktop?: number;
  bodyMobile?: number;
  titleFont: ContentFontId;
  bodyFont: ContentFontId;
  titleMaxLinesDesktop: number;
  titleMaxLinesMobile: number;
  titleWeight: ContentTitleWeight;
  titleLineHeight: ContentTitleLineHeight;
  titleLetterSpacing: ContentTitleLetterSpacing;
};

export const DEFAULT_CONTENT_TYPOGRAPHY: Readonly<NormalizedContentTypography> = Object.freeze({
  titleDesktop: 'standard',
  titleMobile: 'standard',
  body: 'standard',
  titleFont: 'auto',
  bodyFont: 'auto',
  titleMaxLinesDesktop: 0,
  titleMaxLinesMobile: 0,
  titleWeight: 'auto',
  titleLineHeight: 'auto',
  titleLetterSpacing: 'auto',
});

const TYPOGRAPHY_PRESETS = new Set<TypographyPreset>(['compact', 'standard', 'large']);
const FONT_WEIGHTS = new Set<ContentFontWeight>([300, 400, 500, 600, 700, 800]);
const LINE_HEIGHT_PRESETS = new Set<ContentTitleLineHeight>(['auto', 'tight', 'snug', 'normal', 'relaxed']);
const LETTER_SPACING_PRESETS = new Set<ContentTitleLetterSpacing>(['auto', 'tight', 'normal', 'wide']);

export const TITLE_LINE_HEIGHT_VALUES: Readonly<Record<Exclude<ContentTitleLineHeight, 'auto'>, number>> = {
  tight: 0.95,
  snug: 1.05,
  normal: 1.15,
  relaxed: 1.3,
};

export const TITLE_LETTER_SPACING_VALUES: Readonly<Record<Exclude<ContentTitleLetterSpacing, 'auto'>, string>> = {
  tight: '-0.035em',
  normal: '0em',
  wide: '0.045em',
};

function isFinitePositiveNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function normalizeTitleSize(value: unknown, fallback: TypographySize): TypographySize {
  if (isFinitePositiveNumber(value)) return Math.min(240, Math.max(8, value));
  if (typeof value === 'string' && TYPOGRAPHY_PRESETS.has(value as TypographyPreset)) {
    return value as TypographyPreset;
  }
  return fallback;
}

function normalizeOptionalBodySize(value: unknown): number | undefined {
  if (!isFinitePositiveNumber(value)) return undefined;
  return Math.min(120, Math.max(8, value));
}

function normalizeMaxLines(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
  return Math.min(6, Math.max(1, Math.floor(value)));
}

/**
 * Заголовок блока на телефоне — не больше двух строк.
 *
 * На узком экране длинный заголовок разъезжался на три и четыре строки и
 * занимал пол-экрана. Ограничение включается по умолчанию для всех блоков
 * сайта; если владелец задал своё число строк в редакторе текстов, оно
 * главнее.
 *
 * Ограничение выполняет подгонка кегля: она уменьшает шрифт, пока строк не
 * станет достаточно мало, но не ниже предела читаемости у каждого блока.
 * Если даже на минимальном кегле две строки недостижимы — значит текст
 * слишком длинный, и заголовок остаётся в задуманном размере: нечитаемый
 * мелкий шрифт хуже лишней строки.
 */
export const MOBILE_TITLE_LINES = 2;

export function withMobileTitleLines(
  typography: ContentTypography | null | undefined,
  lines: number = MOBILE_TITLE_LINES,
): ContentTypography {
  const source = typography || {};
  return {
    ...source,
    titleMaxLinesMobile: normalizeMaxLines(source.titleMaxLinesMobile) || lines,
  };
}

export function normalizeContentTypography(
  value?: ContentTypography | null,
): NormalizedContentTypography {
  const source = value || {};
  const body = typeof source.body === 'string' && TYPOGRAPHY_PRESETS.has(source.body)
    ? source.body
    : DEFAULT_CONTENT_TYPOGRAPHY.body;
  const titleWeight = source.titleWeight === 'auto' || FONT_WEIGHTS.has(source.titleWeight as ContentFontWeight)
    ? source.titleWeight as ContentTitleWeight
    : DEFAULT_CONTENT_TYPOGRAPHY.titleWeight;
  const titleLineHeight = typeof source.titleLineHeight === 'string'
    && LINE_HEIGHT_PRESETS.has(source.titleLineHeight as ContentTitleLineHeight)
    ? source.titleLineHeight as ContentTitleLineHeight
    : DEFAULT_CONTENT_TYPOGRAPHY.titleLineHeight;
  const titleLetterSpacing = typeof source.titleLetterSpacing === 'string'
    && LETTER_SPACING_PRESETS.has(source.titleLetterSpacing as ContentTitleLetterSpacing)
    ? source.titleLetterSpacing as ContentTitleLetterSpacing
    : DEFAULT_CONTENT_TYPOGRAPHY.titleLetterSpacing;

  return {
    titleDesktop: normalizeTitleSize(source.titleDesktop, DEFAULT_CONTENT_TYPOGRAPHY.titleDesktop),
    titleMobile: normalizeTitleSize(source.titleMobile, DEFAULT_CONTENT_TYPOGRAPHY.titleMobile),
    body,
    bodyDesktop: normalizeOptionalBodySize(source.bodyDesktop),
    bodyMobile: normalizeOptionalBodySize(source.bodyMobile),
    titleFont: isContentFontId(source.titleFont) ? source.titleFont : 'auto',
    bodyFont: isContentFontId(source.bodyFont) && isBodySafeContentFont(source.bodyFont) ? source.bodyFont : 'auto',
    titleMaxLinesDesktop: normalizeMaxLines(source.titleMaxLinesDesktop),
    titleMaxLinesMobile: normalizeMaxLines(source.titleMaxLinesMobile),
    titleWeight,
    titleLineHeight,
    titleLetterSpacing,
  };
}

function presetTitleClasses(
  mobile: TypographySize,
  desktop: TypographySize,
  variant: 'hero' | 'section' | 'cta' | 'contact',
): string[] {
  const mobileClass = variant === 'hero'
    ? mobile === 'compact' ? '!text-[17px] min-[360px]:!text-[19px] sm:!text-[23px]' : mobile === 'large' ? '!text-[22px] min-[360px]:!text-[24px] sm:!text-[29px]' : ''
    : variant === 'cta'
      ? mobile === 'compact' ? '!text-lg' : mobile === 'large' ? '!text-2xl' : ''
      : mobile === 'compact' ? '!text-2xl' : mobile === 'large' ? '!text-[2rem]' : '';
  const desktopClass = variant === 'hero'
    ? desktop === 'compact' ? 'md:!text-[28px] lg:!text-[29px] xl:!text-[32px]' : desktop === 'large' ? 'md:!text-[36px] lg:!text-[38px] xl:!text-[43px]' : ''
    : variant === 'cta'
      ? desktop === 'compact' ? 'md:!text-xl lg:!text-2xl' : desktop === 'large' ? 'md:!text-3xl lg:!text-4xl' : ''
      : desktop === 'compact' ? 'md:!text-3xl lg:!text-[38px]' : desktop === 'large' ? 'md:!text-[42px] lg:!text-[50px]' : '';
  return [mobileClass, desktopClass].filter(Boolean);
}

export function managedTitleClasses(
  typography: ContentTypography | undefined,
  variant: 'hero' | 'section' | 'cta' | 'contact' = 'section',
): string {
  const mobile = normalizeTitleSize(typography?.titleMobile, 'standard');
  const desktop = normalizeTitleSize(typography?.titleDesktop, 'standard');
  const classes = presetTitleClasses(mobile, desktop, variant);
  if (typeof mobile === 'number') classes.push('ww-managed-title-mobile-size');
  if (typeof desktop === 'number') classes.push('ww-managed-title-desktop-size');
  return classes.join(' ').trim();
}

export function managedBodyClasses(typography: ContentTypography | undefined): string {
  const classes: string[] = [];
  if (typography?.body === 'compact') classes.push('!text-sm md:!text-base');
  if (typography?.body === 'large') classes.push('!text-base md:!text-xl');
  if (isFinitePositiveNumber(typography?.bodyMobile)) classes.push('ww-managed-body-mobile-size');
  if (isFinitePositiveNumber(typography?.bodyDesktop)) classes.push('ww-managed-body-desktop-size');
  return classes.join(' ').trim();
}

type ManagedTypographyCustomProperty =
  | '--ww-content-title-size-mobile'
  | '--ww-content-title-size-desktop'
  | '--ww-content-body-size-mobile'
  | '--ww-content-body-size-desktop';

export type ManagedTypographyStyle = CSSProperties
  & Partial<Record<ManagedTypographyCustomProperty, string>>;

export function managedTitleStyle(typography: ContentTypography | undefined): ManagedTypographyStyle {
  if (!typography) return {};
  const normalized = normalizeContentTypography(typography);
  const style: ManagedTypographyStyle = {};

  if (typeof normalized.titleMobile === 'number') {
    style['--ww-content-title-size-mobile'] = `${normalized.titleMobile}px`;
  }
  if (typeof normalized.titleDesktop === 'number') {
    style['--ww-content-title-size-desktop'] = `${normalized.titleDesktop}px`;
  }
  if (typography.titleFont && normalized.titleFont !== 'auto') {
    style.fontFamily = fontFamilyForContent(normalized.titleFont, 'title');
  }
  if (normalized.titleWeight !== 'auto') style.fontWeight = normalized.titleWeight;
  if (normalized.titleLineHeight !== 'auto') {
    style.lineHeight = TITLE_LINE_HEIGHT_VALUES[normalized.titleLineHeight];
  }
  if (normalized.titleLetterSpacing !== 'auto') {
    style.letterSpacing = TITLE_LETTER_SPACING_VALUES[normalized.titleLetterSpacing];
  }
  return style;
}

export function managedBodyStyle(typography: ContentTypography | undefined): ManagedTypographyStyle {
  if (!typography) return {};
  const normalized = normalizeContentTypography(typography);
  const style: ManagedTypographyStyle = {};
  if (normalized.bodyMobile !== undefined) {
    style['--ww-content-body-size-mobile'] = `${normalized.bodyMobile}px`;
  }
  if (normalized.bodyDesktop !== undefined) {
    style['--ww-content-body-size-desktop'] = `${normalized.bodyDesktop}px`;
  }
  if (typography.bodyFont && normalized.bodyFont !== 'auto') {
    style.fontFamily = fontFamilyForContent(normalized.bodyFont, 'body');
  }
  return style;
}

export const managedTitleStyles = managedTitleStyle;
export const managedBodyStyles = managedBodyStyle;

/**
 * Ставится на заголовок только на время замера. CSS эффектов появления по
 * этому признаку показывает конечное состояние текста.
 */
export const TITLE_FIT_MEASURING_ATTRIBUTE = 'data-title-fit-measuring';

/**
 * Сколько процентов исходного кегля осталось у заголовка после подгонки.
 * Ставится только когда подгонка действительно уменьшила текст, и нужен
 * редактору: настройка «максимум строк» умеет ужать заголовок втрое, и без
 * этого признака владелец видит только результат, а причину — нет.
 * На внешний вид не влияет: обычный признак, к которому нет ни одного правила
 * в стилях.
 */
export const TITLE_FIT_SCALE_ATTRIBUTE = 'data-title-fit-scale';
/**
 * Крайний случай (DA-151): строка не помещается в колонку даже на
 * минимальном кегле — например, автор вписал в одну строку 147 знаков. Тогда
 * внутри этой строки разрешается перенос: граница между авторскими строками
 * сохраняется, а текст не уезжает за правый край телефона. В обычных
 * заголовках признак не ставится, и вид не меняется.
 */
export const TITLE_FIT_WRAP_ATTRIBUTE = 'data-title-fit-wrap';

/**
 * Подгонка, которую сделал встроенный скрипт страницы (`scripts/title-prefit.js`)
 * до первого кадра — страница статьи приходит готовой разметкой. Это наш же
 * результат, а не авторский размер: хук снимает признак и дальше ведёт себя
 * так, будто уменьшил кегль сам, — иначе на повороте экрана заголовок не
 * вернулся бы к размеру из CSS.
 */
export const TITLE_PREFIT_ATTRIBUTE = 'data-ww-title-prefit';

/**
 * Прямоугольники строк текста внутри элемента.
 *
 * Меряется один раз за проверку и используется дважды: и для переполнения по
 * ширине, и для подсчёта строк. Раньше каждая из этих двух проверок строила
 * свой Range и заново заставляла браузер считать раскладку, а подгонка кегля
 * вызывает их по кругу — до девяти раз за один замер. Результат тот же,
 * работы вдвое меньше.
 */
function measureTextRects(element: HTMLElement): DOMRect[] {
  const documentRef = element.ownerDocument;
  if (!documentRef || !element.textContent?.trim()) return [];
  const range = documentRef.createRange();
  range.selectNodeContents(element);
  const rectangles = Array.from(range.getClientRects());
  range.detach?.();
  return rectangles;
}

/**
 * Сколько строк реально занимает текст.
 *
 * Раньше строки различались по середине прямоугольника с допуском в два
 * пикселя. Заголовок из кусков разной высоты — обычная строка и выделенная с
 * другим кеглем или отступом — давал разные середины на одной и той же
 * визуальной строке, и подсчёт завышал число строк. Из-за этого ограничение
 * «две строки» становилось невыполнимым: подгонка уменьшала кегль, счётчик всё
 * равно видел лишнюю строку, и в итоге заголовок оставался нетронутым.
 *
 * Теперь две части считаются одной строкой, если их вертикальные диапазоны
 * перекрываются больше чем наполовину. Это не зависит ни от кегля, ни от
 * отступов.
 */
function countLinesFromRects(rectangles: DOMRect[]): number {
  const visible = rectangles
    .filter((rect) => rect.width > 0.5 && rect.height > 0.5)
    .sort((left, right) => left.top - right.top || left.left - right.left);

  let lines = 0;
  let lineTop = 0;
  let lineBottom = 0;
  for (const rectangle of visible) {
    const top = rectangle.top;
    const bottom = rectangle.bottom;
    if (lines === 0) {
      lines = 1;
      lineTop = top;
      lineBottom = bottom;
      continue;
    }
    const overlap = Math.min(lineBottom, bottom) - Math.max(lineTop, top);
    const smaller = Math.min(lineBottom - lineTop, bottom - top);
    if (smaller > 0 && overlap > smaller / 2) {
      lineTop = Math.min(lineTop, top);
      lineBottom = Math.max(lineBottom, bottom);
      continue;
    }
    lines += 1;
    lineTop = top;
    lineBottom = bottom;
  }
  return lines;
}

function hasNestedNowrap(element: HTMLElement): boolean {
  return Array.from(element.querySelectorAll<HTMLElement>('*')).some((child) => (
    window.getComputedStyle(child).whiteSpace === 'nowrap'
  ));
}

/**
 * `scrollWidth` молчит, когда переполняет вложенная строка с `nowrap` и
 * `max-inline-size: 100%`: её бокс упирается в ширину родителя, а текст уезжает
 * за край и обрезается родительским `overflow: hidden`. Поэтому ширину строк
 * меряем по реальным прямоугольникам текста.
 */
function textOverflowsHorizontally(element: HTMLElement, measured: DOMRect[]): boolean {
  if (element.scrollWidth > element.clientWidth + 1) return true;
  const rectangles = measured.filter((rect) => rect.width > 0.5);
  if (rectangles.length === 0) return false;

  const box = element.getBoundingClientRect();
  const computed = window.getComputedStyle(element);
  const left = box.left
    + (Number.parseFloat(computed.paddingLeft) || 0)
    + (Number.parseFloat(computed.borderLeftWidth) || 0);
  const right = box.right
    - (Number.parseFloat(computed.paddingRight) || 0)
    - (Number.parseFloat(computed.borderRightWidth) || 0);
  return rectangles.some((rect) => rect.right > right + 1 || rect.left < left - 1);
}

function elementTextFits(element: HTMLElement, maxLines: number, singleLine: boolean): boolean {
  if (element.clientWidth <= 0) return true;
  // Дешёвая проверка идёт первой и часто отвечает сама: прямоугольники строк
  // считаются только если она не решила вопрос.
  if (element.scrollWidth > element.clientWidth + 1) return false;

  const rectangles = measureTextRects(element);
  if (textOverflowsHorizontally(element, rectangles)) return false;
  if (singleLine) return countLinesFromRects(rectangles) <= 1;
  if (maxLines <= 0) return true;

  const measuredLines = countLinesFromRects(rectangles);
  if (measuredLines > 0) return measuredLines <= maxLines;

  const computed = window.getComputedStyle(element);
  const fontSize = Number.parseFloat(computed.fontSize) || 16;
  const lineHeight = Number.parseFloat(computed.lineHeight) || fontSize * 1.2;
  const padding = (Number.parseFloat(computed.paddingTop) || 0)
    + (Number.parseFloat(computed.paddingBottom) || 0);
  return element.scrollHeight <= lineHeight * maxLines + padding + 1;
}

export type ManagedTitleFitOptions = {
  enabled?: boolean;
  /** Optional fixed limit, useful outside ContentTypography. 0 means unlimited. */
  maxLines?: number;
  /** Fit to one line even when the element's CSS does not set white-space: nowrap. */
  nowrap?: boolean;
  /** The fit algorithm will not shrink below this readable floor. */
  minFontSize?: number;
  /** Must match the responsive typography breakpoint. */
  desktopMinWidth?: number;
};

/**
 * Returns a callback ref that reduces a managed heading's font size until its
 * full text fits. It never applies overflow clipping or line-clamp. The hook
 * reacts to container, viewport, content, and web-font changes and restores the
 * author's original inline size when no limit is active.
 */
export function useManagedTitleFit<T extends HTMLElement = HTMLHeadingElement>(
  typography: ContentTypography | undefined,
  options: ManagedTitleFitOptions = {},
): RefCallback<T> {
  const [element, setElement] = useState<T | null>(null);
  const setRef = useCallback<RefCallback<T>>((nextElement) => {
    setElement(nextElement);
  }, []);

  const enabled = options.enabled !== false;
  const explicitMaxLines = normalizeMaxLines(options.maxLines);
  const hasExplicitMaxLines = options.maxLines !== undefined;
  const forceNowrap = options.nowrap === true;
  const minFontSize = isFinitePositiveNumber(options.minFontSize)
    ? Math.max(4, options.minFontSize)
    : 8;
  const desktopMinWidth = isFinitePositiveNumber(options.desktopMinWidth)
    ? options.desktopMinWidth
    : 768;
  const mobileMaxLines = normalizeMaxLines(typography?.titleMaxLinesMobile);
  const desktopMaxLines = normalizeMaxLines(typography?.titleMaxLinesDesktop);
  const titleDesktop = typography?.titleDesktop;
  const titleMobile = typography?.titleMobile;
  const titleFont = typography?.titleFont;
  const titleWeight = typography?.titleWeight;
  const titleLineHeight = typography?.titleLineHeight;
  const titleLetterSpacing = typography?.titleLetterSpacing;

  useEffect(() => {
    if (!element || typeof window === 'undefined' || typeof document === 'undefined') return undefined;
    // Заголовок раздела через AccentTitle подгоняет сам (одна строка или ровно
    // две — docs/DESIGN_TYPOGRAPHY_RULES.md). Две подгонки на одном заголовке
    // спорили: эта ставила кегль с !important, и правило не применялось.
    if (element.querySelector('[data-ww-title-head]')) return undefined;

    let cancelled = false;
    let animationFrame = 0;
    let applyingFit = false;
    let measuredOnce = false;
    let waitingForEffects = false;
    let effectsTimer = 0;
    // Размер, который заголовок принял после нашей же подгонки. Наблюдатель
    // размеров срабатывает и на неё, и без этой отметки замер вызывал сам себя
    // по кругу.
    let lastFitWidth = -1;
    let lastFitHeight = -1;
    let lastAppliedFontSize = '';
    let lastFitSignature = '';
    let contentRevision = 0;
    let fontRevision = 0;
    let lastFitInlineStyle = '';
    let titleFontFamilies = new Set<string>();
    let originalFontSize = element.style.getPropertyValue('font-size');
    let originalFontSizePriority = element.style.getPropertyPriority('font-size');
    const wasPrefitted = element.hasAttribute(TITLE_PREFIT_ATTRIBUTE);
    if (wasPrefitted) {
      lastAppliedFontSize = originalFontSize;
      originalFontSize = '';
      originalFontSizePriority = '';
      element.removeAttribute(TITLE_PREFIT_ATTRIBUTE);
    }

    const restoreOriginalFontSize = () => {
      element.removeAttribute(TITLE_FIT_SCALE_ATTRIBUTE);
      if (!lastAppliedFontSize) return;
      if (originalFontSize) {
        element.style.setProperty('font-size', originalFontSize, originalFontSizePriority);
      } else {
        element.style.removeProperty('font-size');
      }
      lastAppliedFontSize = '';
    };

    const resetBeforeMeasurement = () => {
      const current = element.style.getPropertyValue('font-size');
      if (lastAppliedFontSize && current === lastAppliedFontSize) {
        restoreOriginalFontSize();
        return;
      }
      if (current !== lastAppliedFontSize) {
        originalFontSize = current;
        originalFontSizePriority = element.style.getPropertyPriority('font-size');
        lastAppliedFontSize = '';
      }
    };

    const normalizeFamily = (family: string) => family.replace(/["']/g, '').trim().toLowerCase();
    const readFitSignature = () => {
      const families = new Set<string>();
      // Только сам заголовок, его прямые дети и строки с собственным шрифтом.
      // Раньше сигнатура читала computed style у КАЖДОГО потомка: эффект
      // «печатная машинка» раскладывает заголовок на span по букве, и один
      // замер стоил сотни getComputedStyle — на телефоне это была задача на
      // 200+ мс сразу после первого экрана. Буквы и слова наследуют шрифт
      // строки, поэтому геометрию определяют именно строки.
      const nodes = new Set<HTMLElement>([element]);
      element.querySelectorAll<HTMLElement>(':scope > *, .hero-title-effect').forEach((node) => nodes.add(node));
      const typography = [...nodes].map((node) => {
        const style = window.getComputedStyle(node);
        style.fontFamily.split(',').forEach((family) => families.add(normalizeFamily(family)));
        // Appearance effects change opacity/transform, not text geometry.
        // Keep only inputs that can change line breaks or glyph metrics.
        return [style.fontFamily, style.fontSize, style.fontWeight, style.lineHeight,
          style.letterSpacing, style.whiteSpace, style.display].join('|');
      });
      titleFontFamilies = families;
      return [window.innerWidth, element.clientWidth, element.clientHeight,
        contentRevision, fontRevision, ...typography].join(';');
    };

    if (wasPrefitted) {
      measuredOnce = true;
      lastFitSignature = readFitSignature();
      lastFitWidth = element.clientWidth;
      lastFitHeight = element.clientHeight;
    }

    /*
     * Вылезал ли текст за край ДО того, как замер выключил эффекты появления.
     *
     * На время замера заголовку ставится признак `data-title-fit-measuring`,
     * и CSS показывает конечное состояние эффекта. Раскладка при этом меняется:
     * в спокойном состоянии строка торчала за колонку, а во время замера
     * помещалась — и замер честно решал, что подгонять нечего. Именно так
     * заголовок Meta Ads оставался обрезанным при «уменьшить движение».
     */
    let overflowedBeforeMeasuring = false;

    const measureAndApply = () => {
      resetBeforeMeasurement();
      // Признак ставится заново на каждом замере: иначе прошлая подгонка
      // осталась бы висеть после того, как текст снова помещается целиком.
      element.removeAttribute(TITLE_FIT_SCALE_ATTRIBUTE);
      element.removeAttribute(TITLE_FIT_WRAP_ATTRIBUTE);

      const maxLines = hasExplicitMaxLines
        ? explicitMaxLines
        : window.innerWidth >= desktopMinWidth ? desktopMaxLines : mobileMaxLines;
      const computedWhiteSpace = window.getComputedStyle(element).whiteSpace;
      const wholeHeadingNowrap = forceNowrap || computedWhiteSpace === 'nowrap';
      const nestedNowrap = hasNestedNowrap(element);
      /*
       * «Одна строка» требуется только от заголовка, который сам по себе одна
       * строка. Если внутри уже лежат готовые строки с запретом переноса —
       * автор разбил заголовок вручную, и требовать от него одну строку
       * бессмысленно: сколько кегль ни уменьшай, строк меньше не станет, а
       * алгоритм упирался в минимум и делал заголовок нечитаемым. Ширину при
       * этом всё равно проверяем — за край текст выходить не должен.
       */
      const singleLine = wholeHeadingNowrap && !nestedNowrap;

      // Unlimited, normally wrapping headings must retain their authored CSS.
      //
      // Условие «текст не вылезает за край» добавлено намеренно. Признак
      // запрета переноса у вложенных строк появляется не в первом кадре: пока
      // эффект появления не разложил заголовок на строки, `hasNestedNowrap`
      // отвечает «нет», замер выходил отсюда и оставлял заголовок торчащим за
      // границу колонки — на странице Meta Ads так и было при включённом
      // «уменьшить движение».
      const overflowsWidth = overflowedBeforeMeasuring
        || (element.clientWidth > 0 && element.scrollWidth > element.clientWidth + 1);
      if (maxLines <= 0 && !wholeHeadingNowrap && !nestedNowrap && !overflowsWidth) return;

      const originalWhiteSpace = element.style.getPropertyValue('white-space');
      const originalWhiteSpacePriority = element.style.getPropertyPriority('white-space');
      if (forceNowrap && computedWhiteSpace !== 'nowrap') {
        element.style.setProperty('white-space', 'nowrap', 'important');
      }

      const restoreWhiteSpace = () => {
        if (!forceNowrap || computedWhiteSpace === 'nowrap') return;
        if (originalWhiteSpace) element.style.setProperty('white-space', originalWhiteSpace, originalWhiteSpacePriority);
        else element.style.removeProperty('white-space');
      };

      const computed = window.getComputedStyle(element);
      const authoredSize = Number.parseFloat(computed.fontSize);
      if (!Number.isFinite(authoredSize) || authoredSize <= 0 || element.clientWidth <= 0) {
        restoreWhiteSpace();
        return;
      }

      // Если в спокойном состоянии текст торчал за колонку, «всё помещается»
      // доверять нельзя: проверка идёт с выключенными эффектами, а там
      // раскладка другая.
      if (!overflowsWidth && elementTextFits(element, maxLines, singleLine)) {
        restoreWhiteSpace();
        return;
      }

      const floor = Math.min(authoredSize, minFontSize);
      const safeFloor = floor;
      let low = floor;
      let high = authoredSize;
      let best = floor;
      element.style.setProperty('font-size', `${floor}px`, 'important');

      /**
       * Помещается ли текст по ширине — без учёта ограничения на строки.
       *
       * Меряем в спокойном состоянии, сняв признак замера: под ним CSS
       * показывает конечное состояние эффекта, и раскладка отличается от той,
       * которую увидит посетитель. Из-за этого проверка отвечала «помещается»
       * там, где на деле строка торчала за колонку.
       */
      const withinWidth = () => {
        if (element.clientWidth <= 0) return true;
        if (element.scrollWidth > element.clientWidth + 1) return false;
        return !textOverflowsHorizontally(element, measureTextRects(element));
      };

      if (elementTextFits(element, maxLines, singleLine)) {
        for (let iteration = 0; iteration < 12 && high - low > 0.1; iteration += 1) {
          const candidate = (low + high) / 2;
          element.style.setProperty('font-size', `${candidate}px`, 'important');
          if (elementTextFits(element, maxLines, singleLine)) {
            best = candidate;
            low = candidate;
          } else {
            high = candidate;
          }
        }
      } else {
        /*
         * Даже на минимальном кегле текст не уложился в разрешённое число
         * строк. Так бывает, когда строки заданы разрывами в самом заголовке
         * или когда заголовку задан запрет переноса: количество строк от
         * размера шрифта не зависит, и уменьшать дальше бессмысленно.
         *
         * Раньше алгоритм в этом случае оставлял минимальный кегль: на
         * странице Meta Ads заголовок в 29 px превращался в 18 px на телефоне
         * и 63 px в 18 px на компьютере — то есть требование «одна строка»
         * просто делало заголовок нечитаемым, ничего не исправив.
         *
         * Теперь возвращаем задуманный размер и уменьшаем ровно настолько,
         * чтобы текст не вылезал за край. Если он и так помещается по ширине,
         * не трогаем вовсе.
         */
        element.style.setProperty('font-size', `${authoredSize}px`, 'important');
        if (withinWidth()) {
          restoreOriginalFontSize();
          restoreWhiteSpace();
          return;
        }

        element.style.setProperty('font-size', `${safeFloor}px`, 'important');
        if (withinWidth()) {
          low = floor;
          high = authoredSize;
          best = floor;
          for (let iteration = 0; iteration < 12 && high - low > 0.1; iteration += 1) {
            const candidate = (low + high) / 2;
            element.style.setProperty('font-size', `${candidate}px`, 'important');
            if (withinWidth()) {
              best = candidate;
              low = candidate;
            } else {
              high = candidate;
            }
          }
        }
      }

      lastAppliedFontSize = `${Math.floor(best * 10) / 10}px`;
      element.style.setProperty('font-size', lastAppliedFontSize, 'important');

      /*
       * Последняя страховка. Что бы ни решили правила выше, заголовок не имеет
       * права торчать за границу колонки: там стоит обрезка, и посетитель
       * увидит оборванное слово. Если после подгонки текст всё ещё вылезает,
       * уменьшаем ровно до той величины, при которой он помещается.
       */
      if (!withinWidth()) {

        let safeLow = safeFloor;
        let safeHigh = best;
        let safeBest = safeFloor;
        element.style.setProperty('font-size', `${safeFloor}px`, 'important');
        if (withinWidth()) {
          for (let iteration = 0; iteration < 12 && safeHigh - safeLow > 0.1; iteration += 1) {
            const candidate = (safeLow + safeHigh) / 2;
            element.style.setProperty('font-size', `${candidate}px`, 'important');
            if (withinWidth()) {
              safeBest = candidate;
              safeLow = candidate;
            } else {
              safeHigh = candidate;
            }
          }
        }
        best = safeBest;
        lastAppliedFontSize = `${Math.floor(best * 10) / 10}px`;
        element.style.setProperty('font-size', lastAppliedFontSize, 'important');
        // И на минимальном кегле строка шире колонки — разрешаем перенос
        // внутри неё, чтобы текст не уходил за край экрана (DA-151).
        if (!withinWidth()) element.setAttribute(TITLE_FIT_WRAP_ATTRIBUTE, '');
      }

      element.setAttribute(TITLE_FIT_SCALE_ATTRIBUTE, String(Math.round((best / authoredSize) * 100)));
      restoreWhiteSpace();
    };

    /**
     * Незавершённые анимации появления внутри заголовка. Замер выключает их
     * через `data-title-fit-measuring`, а выключенная CSS-анимация при
     * возвращении начинается с нуля — то есть каждый лишний замер перезапускал
     * эффект заголовка. Ждём, пока он доиграет.
     */
    const runningTitleEffects = (): Animation[] => {
      if (typeof element.getAnimations !== 'function') return [];
      try {
        return element.getAnimations({ subtree: true }).filter((animation) => {
          const name = (animation as Animation & { animationName?: string }).animationName;
          if (typeof name === 'string' && !name.startsWith('hero-title-')) return false;
          return animation.playState === 'running' || animation.playState === 'paused';
        });
      } catch {
        return [];
      }
    };

    const waitForTitleEffects = (running: Animation[]) => {
      if (waitingForEffects) return;
      waitingForEffects = true;
      const release = () => {
        if (!waitingForEffects) return;
        waitingForEffects = false;
        if (effectsTimer) window.clearTimeout(effectsTimer);
        effectsTimer = 0;
        if (!cancelled) scheduleFit();
      };
      // Страховка на случай анимации, которая не завершится сама: без неё
      // отложенный замер не наступил бы никогда.
      effectsTimer = window.setTimeout(release, 6000);
      void Promise.allSettled(running.map((animation) => animation.finished)).then(release);
    };

    const fit = () => {
      animationFrame = 0;
      if (cancelled || applyingFit || !element.isConnected || !enabled) {
        if (!enabled) restoreOriginalFontSize();
        return;
      }

      // Font readiness, ResizeObserver and late guards often report the same
      // settled heading. Do not restore its authored size and perform another
      // binary search unless its text, typography or available space changed.
      if (measuredOnce && readFitSignature() === lastFitSignature) return;

      // Замер всегда ждёт завершения активных анимаций появления заголовка —
      // иначе подгонка кегля обрывала появление на середине и перезапускала
      // эффект через сброс стилей, вызывая мигание и визуальные рывки.
      const running = runningTitleEffects();
      if (running.length > 0) {
        waitForTitleEffects(running);
        return;
      }

      applyingFit = true;
      // Эффекты появления сдвигают, размывают и прячут части заголовка. Пока
      // они играют, любое измерение врёт, и подгонка ужимала заголовок почти
      // до минимума. На время замера эффекты выключаем.
      overflowedBeforeMeasuring = element.clientWidth > 0
        && element.scrollWidth > element.clientWidth + 1;
      element.setAttribute(TITLE_FIT_MEASURING_ATTRIBUTE, '');
      try {
        measureAndApply();
      } finally {
        element.removeAttribute(TITLE_FIT_MEASURING_ATTRIBUTE);
        applyingFit = false;
        measuredOnce = true;
        lastFitWidth = element.offsetWidth;
        lastFitHeight = element.offsetHeight;
        lastFitInlineStyle = element.getAttribute('style') || '';
        lastFitSignature = readFitSignature();
      }
    };

    const scheduleFit = () => {
      if (cancelled || animationFrame) return;
      animationFrame = window.requestAnimationFrame(fit);
    };

    const resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(([entry]) => {
        // Смена кегля меняет и размеры заголовка, поэтому наблюдатель отвечает
        // на собственную же подгонку. Такой сигнал пропускаем: иначе замер
        // ходит по кругу и на каждом круге сбрасывает эффект появления.
        if (!entry) return;
        const borderBox = Array.isArray(entry.borderBoxSize) ? entry.borderBoxSize[0] : undefined;
        const width = Math.round(borderBox?.inlineSize ?? entry.contentRect.width);
        const height = Math.round(borderBox?.blockSize ?? entry.contentRect.height);
        if (
          measuredOnce
          && width === lastFitWidth
          && height === lastFitHeight
        ) return;
        scheduleFit();
      })
      : null;
    resizeObserver?.observe(element);

    const mutationObserver = typeof MutationObserver !== 'undefined'
      ? new MutationObserver((mutations) => {
        // Our font-size writes arrive asynchronously in the same observer.
        // Ignore only the final style we just applied; CMS text/line/style
        // changes must still invalidate the cached fit.
        const changed = mutations.some((mutation) => (
          mutation.type !== 'attributes'
          || mutation.target !== element
          || mutation.attributeName !== 'style'
          || (element.getAttribute('style') || '') !== lastFitInlineStyle
        ));
        if (!changed) return;
        contentRevision += 1;
        scheduleFit();
      })
      : null;
    mutationObserver?.observe(element, {
      childList: true, characterData: true, subtree: true,
      attributes: true, attributeFilter: ['class', 'style', 'data-effect', 'data-speed'],
    });

    const fontSet = document.fonts;
    const onFontsLoaded = (event: Event) => {
      const faces = (event as FontFaceSetLoadEvent).fontfaces;
      if (measuredOnce && faces?.length
        && !faces.some((face) => titleFontFamilies.has(normalizeFamily(face.family)))) return;
      fontRevision += 1;
      scheduleFit();
    };
    void fontSet?.ready.then(() => {
      if (cancelled) return;
      const isAnyFontPending = titleFontFamilies.size > 0
        && [...titleFontFamilies].some((family) => !document.fonts?.check?.(`16px "${family}"`));
      if (measuredOnce && !isAnyFontPending) return;
      fontRevision += 1;
      scheduleFit();
    }).catch(() => undefined);
    fontSet?.addEventListener?.('loadingdone', onFontsLoaded);
    window.addEventListener('resize', scheduleFit, { passive: true });
    window.addEventListener('orientationchange', scheduleFit, { passive: true });
    scheduleFit();

    /*
     * Поздние контрольные замеры.
     *
     * Эффект появления раскладывает заголовок на строки с запретом переноса
     * не в первом кадре. До этого текст переносится обычным образом и за край
     * не вылезает, поэтому ранний замер решает, что подгонять нечего. Когда
     * строки появляются, ширина самого заголовка не меняется — наблюдатель
     * размеров молчит, и заголовок остаётся торчащим за границу колонки.
     * Именно так вело себя «Уменьшить движение» на странице Meta Ads.
     *
     * Замеров три, потому что момент готовности разметки зависит от скорости
     * сети и устройства: один поздний замер иногда попадал в промежуточное
     * состояние. Каждый замер идемпотентен — если подгонять нечего, он просто
     * ничего не меняет.
     */
    const settleTimers = [300, 900, 2000, 3500].map(
      (delay) => window.setTimeout(scheduleFit, delay),
    );

    return () => {
      cancelled = true;
      if (animationFrame) window.cancelAnimationFrame(animationFrame);
      if (effectsTimer) window.clearTimeout(effectsTimer);
      settleTimers.forEach((timer) => window.clearTimeout(timer));
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      fontSet?.removeEventListener?.('loadingdone', onFontsLoaded);
      window.removeEventListener('resize', scheduleFit);
      window.removeEventListener('orientationchange', scheduleFit);
      restoreOriginalFontSize();
    };
  }, [
    element,
    enabled,
    explicitMaxLines,
    hasExplicitMaxLines,
    forceNowrap,
    minFontSize,
    desktopMinWidth,
    mobileMaxLines,
    desktopMaxLines,
    titleDesktop,
    titleMobile,
    titleFont,
    titleWeight,
    titleLineHeight,
    titleLetterSpacing,
  ]);

  return setRef;
}

const BODY_HEADING_FIT_ATTR = 'data-ww-body-fit';

function fitSingleBodyHeading(heading: HTMLElement, maxLines: number, minFontSize: number): void {
  if (heading.hasAttribute(BODY_HEADING_FIT_ATTR)) {
    heading.style.removeProperty('font-size');
    heading.removeAttribute(BODY_HEADING_FIT_ATTR);
  }
  if (heading.clientWidth <= 0 || elementTextFits(heading, maxLines, false)) return;

  const authoredSize = Number.parseFloat(window.getComputedStyle(heading).fontSize);
  if (!Number.isFinite(authoredSize) || authoredSize <= 0) return;

  const floor = Math.min(authoredSize, Math.max(10, minFontSize));
  heading.style.setProperty('font-size', `${floor}px`, 'important');
  if (!elementTextFits(heading, maxLines, false)) {
    heading.setAttribute(BODY_HEADING_FIT_ATTR, 'floor');
    return;
  }

  let low = floor;
  let high = authoredSize;
  let best = floor;
  for (let iteration = 0; iteration < 12 && high - low > 0.1; iteration += 1) {
    const candidate = (low + high) / 2;
    heading.style.setProperty('font-size', `${candidate}px`, 'important');
    if (elementTextFits(heading, maxLines, false)) {
      best = candidate;
      low = candidate;
    } else {
      high = candidate;
    }
  }
  heading.style.setProperty('font-size', `${Math.floor(best * 10) / 10}px`, 'important');
  heading.setAttribute(BODY_HEADING_FIT_ATTR, '1');
}

/**
 * Удерживает длинные `h2` и `h3` внутри тела статьи/кейса в пределах `maxLines`
 * (по умолчанию 2 строки), уменьшая кегль только там, где CSS не хватило.
 */
export function useBodyHeadingsFit(
  container: HTMLElement | null,
  contentDeps: string,
  maxLines = 2,
  minFontSize = 11.5,
): void {
  useEffect(() => {
    if (!container || typeof window === 'undefined' || typeof document === 'undefined') return undefined;

    let cancelled = false;
    let raf = 0;
    let lastWidth = -1;

    const run = () => {
      raf = 0;
      if (cancelled || !container.isConnected || container.clientWidth <= 0) return;
      lastWidth = container.clientWidth;
      container.querySelectorAll<HTMLElement>('h2, h3').forEach((heading) => {
        fitSingleBodyHeading(heading, maxLines, minFontSize);
      });
    };

    const schedule = () => {
      if (cancelled || raf) return;
      raf = window.requestAnimationFrame(run);
    };

    const resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => {
        if (container.clientWidth > 0 && container.clientWidth !== lastWidth) schedule();
      })
      : null;
    resizeObserver?.observe(container);

    const fontSet = document.fonts;
    const onFonts = () => schedule();
    void fontSet?.ready.then(onFonts).catch(() => undefined);
    fontSet?.addEventListener?.('loadingdone', onFonts);
    window.addEventListener('resize', schedule, { passive: true });
    window.addEventListener('orientationchange', schedule, { passive: true });
    schedule();

    return () => {
      cancelled = true;
      if (raf) window.cancelAnimationFrame(raf);
      resizeObserver?.disconnect();
      fontSet?.removeEventListener?.('loadingdone', onFonts);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('orientationchange', schedule);
    };
  }, [container, contentDeps, maxLines, minFontSize]);
}

