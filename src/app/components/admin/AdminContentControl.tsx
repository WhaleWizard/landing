import { formatAdminTimestamp } from '../../utils/adminTimestamp';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAutosizeTextarea } from '../hooks/useAutosizeTextarea';
import { useDialogFocus, useDialogScrollLock } from '../hooks/useDialogFocus';
import AdminOverlay from './AdminOverlay';
import { withPlural } from '../../utils/plural';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronRight,
  Clock3,
  ExternalLink,
  GripVertical,
  Minus,
  MoreHorizontal,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  Trash2,
  Type,
  WandSparkles,
  GitCompare,
  Eye,
  EyeOff,
  X,
} from 'lucide-react';
import { META_APPS_TESTIMONIAL_CONTENT, pageConfigs, type ServiceType } from '../../pages/ServiceLandingPage';
import { ABOUT_CONTENT_KEY, ABOUT_DEFAULTS, ABOUT_SECTIONS, type AboutSection, type AboutTextBlock } from '../../data/about';
import { defaultHeroContent } from '../Hero';
import { defaultServicesContent, type ServicesContent } from '../Services';
import { bookCaseStatIndex, defaultCTA, projects } from '../book/editionCopy';
import { defaultTestimonialsContent, defaultTestimonialsStats, type TestimonialsContent } from '../Testimonials';
import { defaultContactContent } from '../ContactForm';
import { mergeContent } from '../../hooks/useServiceContent';
import {
  BODY_SAFE_CONTENT_FONTS,
  CONTENT_FONT_OPTIONS,
  getContentFontCatalogEntry,
  type ContentFont,
} from '../../utils/contentFontCatalog';
import {
  DEFAULT_CONTENT_TYPOGRAPHY,
  fontFamilyForContent,
  normalizeContentTypography,
  type ContentFontId,
  type ContentTypography,
  type TypographySize,
} from '../../utils/contentTypography';
import {
  HERO_TITLE_EFFECT_LABELS,
  HERO_TITLE_EFFECT_OPTIONS,
  HERO_TITLE_EFFECT_SPEED_OPTIONS,
  type HeroTitleEffect,
  type HeroTitleEffectSpeed,
  type HeroTitleLineSize,
} from '../HeroTitleEffect';
import AdminFaqControl from './AdminFaqControl';
import AdminDisclosure from './AdminDisclosure';
import { AdminSectionSkeleton, confirmAsk } from './AdminFeedback';
import { AdminSelect } from './AdminUI';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
import AdminContentPreview from './AdminContentPreview';
import { landingSectionOrder } from '../../data/landingLayout';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '../ui/dialog';

export type {
  TypographySettings,
  IntroContent,
  EditableContent,
  EditorPage,
  EditorSection,
} from '../../types/editorContent';
import type {
  TypographySettings,
  IntroContent,
  EditableContent,
  EditorPage,
  EditorSection,
} from '../../types/editorContent';

type SectionPayload = {
  key: string;
  pagePath: string;
  label: string;
  draft: Record<string, unknown>;
  published: Record<string, unknown>;
  status: 'draft' | 'published';
  version: number;
  publishedVersion?: number | null;
  updatedAt?: string;
  publishedAt?: string;
};

type VersionRow = { id: number; source: 'draft' | 'published'; created_at: string };

/** Сколько знаков вмещает одна строка заголовка хиро — тот же предел у сервера (`sanitizeHero`). */
const HERO_TITLE_LINE_MAX = 180;

const DEFAULT_TYPOGRAPHY: TypographySettings = { ...DEFAULT_CONTENT_TYPOGRAPHY };

const DEFAULT_HERO_TITLE_ANIMATION: EditableContent['hero']['titleAnimation'] = {
  effect: 'none',
  speed: 'normal',
  delayMs: 100,
};

const HOME_SEO = {
  title: 'Таргетолог Meta Ads и Google Ads — реклама',
  description: 'Настраиваю и веду рекламу в Instagram, Facebook и Google для бизнеса и мобильных приложений: заявки, продажи, установки. Pixel, Conversions API, GA4 и данные CRM. Удалённо, по всему миру.',
};

const PAGES: Array<{ value: EditorPage; label: string; path: string; key: string }> = [
  { value: 'home', label: 'Главная', path: '/', key: 'site:home' },
  { value: 'about', label: 'Обо мне', path: '/about/', key: ABOUT_CONTENT_KEY },
  { value: 'meta-ads', label: 'Meta Ads', path: '/meta-ads', key: 'service:meta-ads' },
  { value: 'meta-apps', label: 'Meta Apps', path: '/meta-apps', key: 'service:meta-apps' },
  { value: 'reels', label: 'Reels с ИИ', path: '/reels', key: 'service:reels' },
  { value: 'online-schools', label: 'Онлайн-школы', path: '/online-schools', key: 'service:online-schools' },
  { value: 'google-ads', label: 'Google Ads', path: '/google-ads', key: 'service:google-ads' },
  { value: 'consult', label: 'Консультация', path: '/consult', key: 'service:consult' },
];

const SECTION_LABELS: Record<EditorSection, string> = {
  seo: 'SEO страницы',
  hero: 'Хиро',
  services: 'Услуги и офферы',
  cases: 'Кейсы',
  cta: 'CTA',
  testimonials: 'Отзывы и доверие',
  contact: 'Форма и контакт',
  aboutIntro: 'Первый экран',
  aboutStory: 'Как я пришёл в рекламу',
  aboutWork: 'Как я работаю',
  aboutProjects: 'Проекты',
  aboutFocus: 'Текущий фокус',
  aboutExtra: 'Дополнительные блоки',
  aboutInvitation: 'Приглашение к диалогу',
};

function isAboutSection(section: string): section is AboutSection {
  return ABOUT_SECTIONS.some((value) => value === section);
}

function editorSectionOrder(page: EditorPage, content: EditableContent): EditorSection[] {
  if (page !== 'about') return ['seo', 'hero', ...landingSectionOrder({ sectionOrder: content.sectionOrder })];
  return [...new Set<EditorSection>(['seo', 'aboutIntro', ...(content.sectionOrder ?? []).filter(isAboutSection), ...ABOUT_SECTIONS])];
}

function layoutSummary(page: EditorPage, content: EditableContent): string {
  return editorSectionOrder(page, content)
    .filter((section) => section !== 'seo')
    .map((section) => SECTION_LABELS[section] + (content.hiddenSections?.includes(section) ? ' (скрыт)' : ''))
    .join(' → ');
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function intro(source: { badge: string; titlePrefix: string; titleAccent: string; description: string }): IntroContent {
  return {
    badge: source.badge,
    titlePrefix: source.titlePrefix,
    titleAccent: source.titleAccent,
    description: source.description,
    typography: { ...DEFAULT_TYPOGRAPHY },
  };
}

/** Модалка «Как я работаю»: иконка раздела остаётся за кодом, редактируется текст. */
function detailedDefaults(source: ServicesContent): EditableContent['services']['detailed'] {
  return {
    title: source.detailed?.title || '',
    button: source.detailed?.button || '',
    sections: (source.detailed?.sections || []).map((section, visualSlot) => ({
      title: section.title,
      text: section.text,
      visualSlot,
    })),
  };
}

function testimonialsDefaults(source: TestimonialsContent, stats = defaultTestimonialsStats): EditableContent['testimonials'] {
  return {
    ...intro(source),
    stats: stats.map((item) => ({ ...item })),
    items: (source.items ?? defaultTestimonialsContent.items ?? []).map((item) => ({ ...item })),
  };
}

function homeDefaults(): EditableContent {
  return {
    seo: { ...HOME_SEO },
    hero: {
      badge: defaultHeroContent.badge,
      titlePrefix: String(defaultHeroContent.titlePrefix || ''),
      titleAccent: String(defaultHeroContent.titleAccent || ''),
      titleLines: (defaultHeroContent.titleLines || []).map((line) => ({
        text: line.text,
        tone: line.tone === 'accent' || line.tone === 'supporting' ? line.tone : undefined,
        font: line.font,
        effect: line.effect,
        speed: line.speed,
        size: line.size,
      })),
      paragraphs: defaultHeroContent.paragraphs.map(String),
      primaryButton: defaultHeroContent.primaryButton,
      secondaryButton: defaultHeroContent.secondaryButton,
      stats: defaultHeroContent.stats.map((item) => ({ ...item })),
      typography: { ...DEFAULT_TYPOGRAPHY },
      titleAnimation: { ...DEFAULT_HERO_TITLE_ANIMATION },
    },
    services: {
      ...intro(defaultServicesContent),
      cards: defaultServicesContent.cards.map((card, visualSlot) => ({
        title: card.title,
        description: card.description,
        features: [...card.features],
        visualSlot,
      })),
      detailed: detailedDefaults(defaultServicesContent),
    },
    cases: {
      ...intro({ badge: '', titlePrefix: 'Кейсы', titleAccent: '', description: '' }),
      items: projects.map(([, category, title, description, value, label], visualSlot) => ({
        title, category, description, stats: [{ label, value }], visualSlot,
      })),
    },
    cta: { badge: '', ...defaultCTA, typography: { ...DEFAULT_TYPOGRAPHY } },
    testimonials: testimonialsDefaults(defaultTestimonialsContent),
    contact: {
      ...intro(defaultContactContent),
      bullets: [],
      benefits: defaultContactContent.benefits.map((item) => ({ ...item })),
    },
  };
}

function serviceDefaults(service: ServiceType): EditableContent {
  const source = pageConfigs[service];
  return {
    ...(source.hiddenSections ? {hiddenSections: [...source.hiddenSections]} : {}),
    seo: { title: source.seo.title, description: source.seo.description },
    hero: {
      badge: source.hero.badge || '',
      titlePrefix: String(source.hero.titlePrefix || ''),
      titleAccent: String(source.hero.titleAccent || ''),
      titleLines: (source.hero.titleLines || []).map((line) => ({
        text: line.text,
        tone: line.tone === 'accent' || line.tone === 'supporting' ? line.tone : undefined,
        font: line.font,
        effect: line.effect,
        speed: line.speed,
        size: line.size,
      })),
      paragraphs: (source.hero.paragraphs || []).map(String),
      primaryButton: source.hero.primaryButton || '',
      secondaryButton: source.hero.secondaryButton || '',
      stats: (source.hero.stats || []).map((item) => ({ ...item })),
      typography: { ...DEFAULT_TYPOGRAPHY },
      titleAnimation: { ...DEFAULT_HERO_TITLE_ANIMATION },
    },
    services: {
      ...intro(source.services),
      cards: source.services.cards.map((card, visualSlot) => ({
        title: card.title,
        description: card.description,
        features: [...card.features],
        visualSlot,
      })),
      detailed: detailedDefaults(source.services),
    },
    cases: {
      ...intro(source.cases),
      items: source.cases.items.map((item, visualSlot) => ({
        title: item.title,
        category: item.category,
        description: item.description,
        stats: item.stats.map((stat) => ({ ...stat })),
        visualSlot,
      })),
    },
    cta: { ...source.cta, typography: { ...DEFAULT_TYPOGRAPHY } },
    // Meta Apps показывает свой вариант заголовков блока отзывов.
    testimonials: testimonialsDefaults(
      service === 'meta-apps' ? META_APPS_TESTIMONIAL_CONTENT : defaultTestimonialsContent,
    ),
    contact: {
      ...intro(source.contact),
      bullets: [...source.contact.bullets],
      benefits: [],
    },
  };
}

function editableDefaults(page: EditorPage): EditableContent {
  if (page === 'about') return { ...homeDefaults(), ...clone(ABOUT_DEFAULTS) };
  return page === 'home' ? homeDefaults() : serviceDefaults(page);
}

function normalizeStored(page: EditorPage, raw: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!raw) return {};
  if (page === 'consult' && raw.hero && typeof raw.hero === 'object') {
    const hero = raw.hero as Record<string, unknown>;
    const stats = hero.stats;
    // A short legacy list still renders the default fee or plan. Keep those
    // same fields editable without replacing any existing values.
    const defaults = pageConfigs.consult.hero.stats;
    if (Array.isArray(stats) && defaults && stats.length < defaults.length) {
      return { ...raw, hero: { ...hero, stats: [...stats, ...defaults.slice(stats.length)] } };
    }
  }
  if (page !== 'home') return raw;
  return { ...raw, cta: raw.callToAction || raw.cta };
}

function serializeContent(page: EditorPage, content: EditableContent): Record<string, unknown> {
  if (page === 'about') {
    const source = content as unknown as Record<string, unknown>;
    return Object.fromEntries(['seo', ...ABOUT_SECTIONS, 'sectionOrder', 'hiddenSections'].map((key) => [key, source[key]]));
  }
  if (page !== 'home') return clone(content) as unknown as Record<string, unknown>;
  const { cta, ...rest } = clone(content);
  return { ...rest, callToAction: cta } as unknown as Record<string, unknown>;
}

export function validateEditableContent(content: EditableContent, page?: EditorPage): { section: EditorSection; message: string } | null {
  const blank = (value: string) => !value.trim();
  if (blank(content.seo.title) || blank(content.seo.description)) {
    return { section: 'seo', message: 'заполните SEO-заголовок и SEO-описание' };
  }
  if (page === 'about') {
    for (const section of ABOUT_SECTIONS) {
      const block = content[section]!;
      if ('title' in block && blank(block.title)) return { section, message: 'заполните заголовок блока' };
      if ('lead' in block && (blank(block.lead) || blank(block.imageAlt))) return { section, message: 'заполните вступление и описание фотографии' };
      if ('text' in block && blank(block.text)) return { section, message: 'заполните текст блока' };
      if ('paragraphs' in block && block.paragraphs.some(blank)) return { section, message: 'удалите пустой абзац или заполните его' };
      if ('items' in block && block.items.some((item) => blank(item.title) || blank(item.text))) return { section, message: 'заполните заголовок и текст каждого элемента' };
      if (section === 'aboutProjects' && content.aboutProjects!.items.some(({ href, linkLabel }) => Boolean(href.trim()) !== Boolean(linkLabel.trim()) || (href.trim() && !/^\/cases\/[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(href.trim())))) {
        return { section, message: 'укажите подпись и адрес кейса в формате /cases/название латиницей' };
      }
    }
    return null;
  }
  if (content.hero.titleLines.length > 0) {
    if (content.hero.titleLines.some((line) => blank(line.text))) {
      return { section: 'hero', message: 'в заголовке хиро осталась пустая строка' };
    }
    // Длина строки — как у сервера: длиннее он молча обрезал бы (DA-155).
    if (content.hero.titleLines.some((line) => line.text.trim().length > HERO_TITLE_LINE_MAX)) {
      return { section: 'hero', message: `строка заголовка хиро длиннее ${HERO_TITLE_LINE_MAX} знаков — сократите её` };
    }
    // Поясняющие строки стоят под заголовком, а не в нём (DA-152): без
    // обычной или выделенной строки у страницы нет видимого заголовка H1.
    if (content.hero.titleLines.every((line) => line.tone === 'supporting')) {
      return { section: 'hero', message: 'в заголовке хиро нужна хотя бы одна обычная или выделенная строка — поясняющие стоят под ним' };
    }
  } else if (blank(content.hero.titlePrefix) && blank(content.hero.titleAccent)) {
    return { section: 'hero', message: 'заполните заголовок хиро' };
  }
  if (!content.hero.paragraphs.length || content.hero.paragraphs.some(blank)) {
    return { section: 'hero', message: 'удалите пустой абзац или заполните его' };
  }
  if (content.hero.stats.some((item) => blank(item.value) || blank(item.label))) {
    return { section: 'hero', message: 'у каждой цифры хиро должны быть значение и подпись' };
  }
  if (!content.services.cards.length || content.services.cards.some((card) => (
    blank(card.title) || blank(card.description)
    || (page !== 'reels' && (!card.features.length || card.features.some(blank)))
  ))) {
    return { section: 'services', message: page === 'reels' ? 'заполните название и описание каждого этапа' : 'заполните название, описание и пункты каждой карточки услуги' };
  }
  // Reels starts with no case studies. A visible case grid still needs all four cards.
  const emptyReelsCases = page === 'reels' && content.hiddenSections?.includes('cases') && !content.cases.items.length;
  // Legacy home snapshots can contain a fourth card. Preserve it without
  // making users edit a card that the three-tab book never displays.
  const visibleCases = page === 'home' ? content.cases.items.slice(0, projects.length) : content.cases.items;
  if ((!emptyReelsCases && visibleCases.length !== (page === 'home' ? projects.length : 4)) || visibleCases.some((item) => (
    blank(item.title) || blank(item.category) || blank(item.description)
    || item.stats.some((stat) => blank(stat.value) || blank(stat.label))
  ))) {
    return { section: 'cases', message: page === 'home' ? 'заполните три карточки кейсов и их показатели' : 'в блоке должно быть четыре заполненные карточки кейсов; заполните также все добавленные показатели' };
  }
  if (content.services.detailed.sections.some((item) => blank(item.title) || blank(item.text))) {
    return { section: 'services', message: 'в разборе «как я работаю» остался пустой заголовок или текст' };
  }
  if (blank(content.cta.title) || blank(content.cta.button)) {
    return { section: 'cta', message: 'заполните заголовок и кнопку CTA' };
  }
  if (content.testimonials.stats.some((item) => blank(item.value) || blank(item.label))) {
    return { section: 'testimonials', message: 'у каждой цифры доверия должны быть значение и подпись' };
  }
  if (content.testimonials.items.some((item) => blank(item.name) || blank(item.text))) {
    return { section: 'testimonials', message: 'у каждого отзыва должны быть имя и текст' };
  }
  if (blank(content.contact.titlePrefix) && blank(content.contact.titleAccent)) {
    return { section: 'contact', message: 'заполните заголовок контактного блока' };
  }
  if (content.contact.benefits.some((item) => blank(item.title) || blank(item.description))) {
    return { section: 'contact', message: 'заполните все добавленные преимущества' };
  }
  if (content.contact.bullets.some(blank)) {
    return { section: 'contact', message: 'удалите пустой пункт рядом с формой или заполните его' };
  }
  return null;
}

const SEARCHABLE_TEXT_SKIP_KEYS = new Set([
  'typography', 'titleAnimation', 'visualSlot', 'tone', 'font', 'effect', 'speed', 'size',
]);

/** Все текстовые значения блока — для поиска «где это написано». */
function collectSectionTexts(value: unknown, out: string[]): void {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed) out.push(trimmed);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item) => collectSectionTexts(item, out));
    return;
  }
  if (value && typeof value === 'object') {
    Object.entries(value as Record<string, unknown>).forEach(([key, item]) => {
      // Оформление — не текст страницы: без этого поиск по слову «mono»
      // находил бы строку заголовка из-за выбранного в ней шрифта.
      if (SEARCHABLE_TEXT_SKIP_KEYS.has(key)) return;
      collectSectionTexts(item, out);
    });
  }
}

function sectionTexts(content: EditableContent, section: EditorSection): string[] {
  const source = section === 'testimonials' ? content.testimonials : (content as unknown as Record<string, unknown>)[section];
  const out: string[] = [];
  collectSectionTexts(source, out);
  return out;
}

/** Короткая сводка блока для списка слева: сразу видно, где сколько всего. */
function sectionSummary(content: EditableContent, section: EditorSection, page: EditorPage): string {
  if (page === 'home') {
    if (section === 'hero') return 'Обложка и меню';
    if (section === 'cases') return 'Три вкладки';
    if (section === 'services') return 'Окно «Подробнее о работе»';
    if (section === 'cta') return 'Google + Meta';
  }
  if (section === 'seo') return 'Поисковая выдача';
  if (isAboutSection(section)) {
    const block = content[section];
    if (block && 'items' in block) return withPlural(block.items.length, ['элемент', 'элемента', 'элементов']);
    if (block && 'paragraphs' in block) return withPlural(block.paragraphs.length, ['абзац', 'абзаца', 'абзацев']);
    return 'Заголовок, текст и кнопка';
  }
  if (section === 'hero') return `${content.hero.paragraphs.length} абз. · ${withPlural(content.hero.stats.length, ['цифра', 'цифры', 'цифр'])}`;
  if (section === 'services') return `${content.services.cards.length} карт. · ${content.services.detailed.sections.length} разд.`;
  if (section === 'cases') return withPlural(content.cases.items.length, ['карточка', 'карточки', 'карточек']);
  if (section === 'cta') return 'Заголовок и кнопка';
  if (section === 'testimonials') return `${withPlural(content.testimonials.items.length, ['отзыв', 'отзыва', 'отзывов'])} · ${withPlural(content.testimonials.stats.length, ['цифра', 'цифры', 'цифр'])}`;
  return withPlural(content.contact.bullets.length + content.contact.benefits.length, ['пункт', 'пункта', 'пунктов']);
}

function highlightSnippet(text: string, query: string): string {
  const position = text.toLocaleLowerCase('ru').indexOf(query.toLocaleLowerCase('ru'));
  if (position < 0) return text.slice(0, 90);
  const from = Math.max(0, position - 30);
  const snippet = text.slice(from, from + 110);
  return `${from > 0 ? '…' : ''}${snippet}${from + 110 < text.length ? '…' : ''}`;
}

/**
 * Копирует только ветку по пути, остальное переиспользует. Раньше здесь был
 * полный `JSON.parse(JSON.stringify(...))` на каждую нажатую клавишу — именно
 * он вместе с непрерывной перерисовкой предпросмотра и давал заметный лаг.
 */
const stableObjectKeys = new WeakMap<object, string>();
let stableKeySeq = 0;

function stableItemKey(item: object): string {
  let key = stableObjectKeys.get(item);
  if (!key) {
    key = `k-${++stableKeySeq}`;
    stableObjectKeys.set(item, key);
  }
  return key;
}

function setAtPath(content: EditableContent, path: Array<string | number>, value: unknown): EditableContent {
  if (path.length === 0) return value as EditableContent;
  const [head, ...rest] = path;
  const branch = (content as unknown as Record<string | number, unknown>)[head];
  const nextBranch = rest.length === 0
    ? value
    : setAtPath(branch as EditableContent, rest, value);

  if (Array.isArray(content)) {
    const copy = (content as unknown as unknown[]).slice();
    copy[head as number] = nextBranch;
    return copy as unknown as EditableContent;
  }
  const nextObj = { ...(content as unknown as Record<string | number, unknown>), [head]: nextBranch };
  const knownKey = stableObjectKeys.get(content as object);
  if (knownKey) stableObjectKeys.set(nextObj, knownKey);
  return nextObj as unknown as EditableContent;
}

/**
 * Текстовое поле, которое растёт под содержимое: длинные блоки вроде разбора
 * «как я работаю» больше не редактируются в окошке на четыре строки.
 */
function AutoTextarea({ id, ariaLabel, value, maxLength, rows, onChange }: {
  id?: string;
  ariaLabel?: string;
  value: string;
  maxLength: number;
  rows: number;
  onChange: (value: string) => void;
}) {
  const ref = useAutosizeTextarea(value, rows, 640);

  return (
    <textarea
      id={id}
      aria-label={ariaLabel}
      ref={ref}
      rows={rows}
      className="admin-input"
      maxLength={maxLength}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

function Field({ id, label, value, onChange, multiline = false, hint, maxLength = 900, rows = 4 }: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  multiline?: boolean;
  hint?: string;
  maxLength?: number;
  rows?: number;
}) {
  // Счётчик подсвечивается заранее, а не в момент, когда текст уже обрезан.
  const usage = maxLength > 0 ? value.length / maxLength : 0;
  const countState = usage >= 1 ? 'is-full' : usage >= 0.9 ? 'is-near' : '';

  return (
    <label className={`admin-field${multiline ? ' admin-field--wide' : ''}`} htmlFor={id}>
      <span className="admin-label-row">
        <span className="admin-label">{label}</span>
        <span className={`admin-char-count ${countState}`}>{value.length}/{maxLength}</span>
      </span>
      {multiline ? (
        <AutoTextarea id={id} value={value} maxLength={maxLength} rows={rows} onChange={onChange} />
      ) : (
        <input id={id} className="admin-input" maxLength={maxLength} value={value} onChange={(event) => onChange(event.target.value)} />
      )}
      {hint ? <span className="admin-hint">{hint}</span> : null}
    </label>
  );
}

function StringListEditor({ label, singular, values, maxItems, maxLength, minItems = 1, onChange }: {
  label: string;
  singular: string;
  values: string[];
  maxItems: number;
  maxLength: number;
  minItems?: number;
  onChange: (values: string[]) => void;
}) {
  const move = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= values.length) return;
    const next = [...values];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };
  return (
    <div className="admin-field admin-field--wide">
      <div className="admin-label-row"><span className="admin-label">{label}</span><span className="admin-char-count">{values.length}/{maxItems}</span></div>
      <div className="admin-list-editor">
        {values.map((value, index) => (
          <div className="admin-list-editor__item" key={`${singular}-${index}`}>
            <div className="admin-list-editor__header">
              <span><GripVertical aria-hidden="true" /> {singular} {index + 1}</span>
              <div>
                <button type="button" className="admin-icon-button" onClick={() => move(index, -1)} disabled={index === 0} aria-label={`Поднять ${singular.toLowerCase()} ${index + 1}`}><ArrowUp aria-hidden="true" /></button>
                <button type="button" className="admin-icon-button" onClick={() => move(index, 1)} disabled={index === values.length - 1} aria-label={`Опустить ${singular.toLowerCase()} ${index + 1}`}><ArrowDown aria-hidden="true" /></button>
                <button type="button" className="admin-icon-button admin-icon-button--danger" onClick={() => onChange(values.filter((_, itemIndex) => itemIndex !== index))} disabled={values.length <= minItems} aria-label={`Удалить ${singular.toLowerCase()} ${index + 1}`}><Trash2 aria-hidden="true" /></button>
              </div>
            </div>
            <AutoTextarea
              rows={singular === 'Абзац' ? 4 : 2}
              maxLength={maxLength}
              value={value}
              ariaLabel={`${singular} ${index + 1}`}
              onChange={(text) => onChange(values.map((item, itemIndex) => itemIndex === index ? text : item))}
            />
            <span className="admin-char-count admin-char-count--below">{value.length}/{maxLength}</span>
          </div>
        ))}
        <button type="button" className="admin-button admin-button--secondary admin-list-editor__add" disabled={values.length >= maxItems} onClick={() => onChange([...values, ''])}>
          <Plus aria-hidden="true" /> Добавить {singular.toLowerCase()}
        </button>
      </div>
    </div>
  );
}

function moveItem<T>(values: T[], index: number, direction: -1 | 1): T[] {
  const target = index + direction;
  if (target < 0 || target >= values.length) return values;
  const next = [...values];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

function OrderedItemHeader({
  label,
  index,
  count,
  minItems = 0,
  onMove,
  onDelete,
}: {
  label: string;
  index: number;
  count: number;
  minItems?: number;
  onMove: (direction: -1 | 1) => void;
  onDelete: () => void;
}) {
  const itemNumber = index + 1;
  return (
    <div className="admin-list-editor__header">
      <span><GripVertical aria-hidden="true" /> {label} {itemNumber}</span>
      <div role="group" aria-label={`Управление: ${label.toLowerCase()} ${itemNumber}`}>
        <button type="button" className="admin-icon-button" onClick={() => onMove(-1)} disabled={index === 0} title="Поднять выше" aria-label={`Поднять ${label.toLowerCase()} ${itemNumber}`}><ArrowUp aria-hidden="true" /></button>
        <button type="button" className="admin-icon-button" onClick={() => onMove(1)} disabled={index === count - 1} title="Опустить ниже" aria-label={`Опустить ${label.toLowerCase()} ${itemNumber}`}><ArrowDown aria-hidden="true" /></button>
        <button type="button" className="admin-icon-button admin-icon-button--danger" onClick={onDelete} disabled={count <= minItems} title={count <= minItems ? `Нужно оставить минимум ${minItems}` : 'Удалить'} aria-label={`Удалить ${label.toLowerCase()} ${itemNumber}`}><Trash2 aria-hidden="true" /></button>
      </div>
    </div>
  );
}

function AddItemButton({ label, count, maxItems, onAdd }: {
  label: string;
  count: number;
  maxItems: number;
  onAdd: () => void;
}) {
  return (
    <button type="button" className="admin-button admin-button--secondary admin-list-editor__add" disabled={count >= maxItems} onClick={onAdd}>
      <Plus aria-hidden="true" /> {label}
    </button>
  );
}

function AboutFields({ content, section, update }: {
  content: EditableContent;
  section: AboutSection;
  update: (path: Array<string | number>, value: unknown) => void;
}) {
  const block = content[section]!;
  const setField = (key: string, value: unknown) => update([section, key], value);
  const field = (key: string, label: string, value: string, maxLength: number, multiline = false) => (
    <Field id={section + '-' + key} label={label} value={value} maxLength={maxLength} multiline={multiline} onChange={(next) => setField(key, next)} />
  );
  const itemLabel = section === 'aboutProjects' ? 'Проект' : section === 'aboutWork' ? 'Этап' : 'Блок';
  const renderItems = (items: AboutTextBlock[]) => (
    <div className="admin-list-editor">
      {items.map((item, index) => (
        <div key={stableItemKey(item)} className="admin-list-editor__item">
          <OrderedItemHeader label={itemLabel} index={index} count={items.length} minItems={0}
            onMove={(direction) => setField('items', moveItem(items, index, direction))}
            onDelete={() => setField('items', items.filter((_, itemIndex) => itemIndex !== index))} />
          <div className="admin-form-grid">
            <Field id={section + '-item-title-' + index} label="Заголовок" value={item.title} maxLength={140}
              onChange={(value) => update([section, 'items', index, 'title'], value)} />
            <Field id={section + '-item-text-' + index} label="Текст" value={item.text} multiline maxLength={1600}
              onChange={(value) => update([section, 'items', index, 'text'], value)} />
            {'href' in item && 'linkLabel' in item && <>
              <Field id={section + '-item-href-' + index} label="Адрес кейса" value={String(item.href)} maxLength={250}
                hint="Например, /cases/nazvanie-keisa. Можно оставить пустым."
                onChange={(value) => update([section, 'items', index, 'href'], value)} />
              <Field id={section + '-item-link-' + index} label="Подпись ссылки" value={String(item.linkLabel)} maxLength={80}
                onChange={(value) => update([section, 'items', index, 'linkLabel'], value)} />
            </>}
          </div>
        </div>
      ))}
      <AddItemButton label={'Добавить ' + itemLabel.toLocaleLowerCase('ru')} count={items.length} maxItems={12}
        onAdd={() => setField('items', [...items, {
          title: '',
          text: '',
          ...(section === 'aboutWork' ? { visualSlot: items.length % 3 } : {}),
          ...(section === 'aboutProjects' ? { href: '', linkLabel: '' } : {}),
        }])} />
    </div>
  );
  return (
    <div className="admin-stack admin-stack--lg">
      <div className="admin-form-grid">
        {'title' in block && field('title', 'Заголовок', block.title, 140)}
        {'lead' in block && field('lead', 'Вступление', block.lead, 300, true)}
        {'imageAlt' in block && field('imageAlt', 'Описание фотографии', block.imageAlt, 240)}
        {'text' in block && field('text', 'Текст', block.text, 1600, true)}
        {'button' in block && field('button', 'Подпись кнопки', block.button, 80)}
        {'payment' in block && field('payment', 'Условия оплаты', block.payment, 1600, true)}
      </div>
      {'paragraphs' in block && <StringListEditor label="Абзацы" singular="Абзац" values={block.paragraphs} minItems={0}
        maxItems={12} maxLength={1600} onChange={(next) => setField('paragraphs', next)} />}
      {'items' in block && renderItems(block.items)}
      <p className="admin-hint">В тексте можно выделить <code>**важные слова**</code> и поставить внутреннюю ссылку <code>[подпись](/meta-apps/)</code>.</p>
    </div>
  );
}

const FONT_CATEGORY_LABELS = {
  all: 'Все',
  sans: 'Без засечек',
  serif: 'С засечками',
  mono: 'Печатная машинка',
  display: 'Акцентные',
  handwritten: 'Рукописные',
} as const;

/**
 * Карточка шрифта в диалоге. Гарнитура применяется, только когда карточка
 * реально появилась на экране: в библиотеке под девяносто семейств, и без
 * этого одно открытие списка тянуло бы десяток мегабайт шрифтов.
 */
function FontCard({
  font,
  role,
  sample,
  selected,
  onSelect,
}: {
  font: ContentFont;
  role: 'title' | 'body';
  sample: string;
  selected: boolean;
  onSelect: () => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    const node = ref.current;
    if (!node || revealed) return;
    // Видимые сразу карточки показываем без ожидания наблюдателя: он срабатывает
    // только на следующем кадре отрисовки, и первый экран успевал мигнуть.
    const box = node.getBoundingClientRect();
    if (box.height > 0 && box.top < window.innerHeight + 220 && box.bottom > -220) {
      setRevealed(true);
      return;
    }
    if (typeof IntersectionObserver === 'undefined') {
      setRevealed(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setRevealed(true);
    }, { rootMargin: '220px' });
    observer.observe(node);
    return () => observer.disconnect();
  }, [revealed]);

  const family = revealed ? fontFamilyForContent(font.id, role) : undefined;
  return (
    <button
      ref={ref}
      type="button"
      className="admin-font-card"
      aria-pressed={selected}
      onClick={onSelect}
    >
      <span className="admin-font-card__name">
        <strong style={{ fontFamily: family }}>{font.label}</strong>
        {selected ? <Check aria-hidden="true" /> : null}
      </span>
      <span className="admin-font-card__sample" style={{ fontFamily: family }}>
        {sample || 'Клиенты выбирают результат'}
      </span>
      <small>{font.description}</small>
    </button>
  );
}

function FontPicker({
  label,
  value,
  role,
  sample,
  inheritLabel,
  compact = false,
  onChange,
}: {
  label: string;
  value: ContentFontId;
  role: 'title' | 'body';
  sample: string;
  /** Чем подписать вариант «auto» — у строки это «как у заголовка». */
  inheritLabel?: string;
  compact?: boolean;
  onChange: (value: ContentFontId) => void;
}) {
  const [open, setOpen] = useState(false);
  const [searchValue, setSearchValue] = useState('');
  const [category, setCategory] = useState<keyof typeof FONT_CATEGORY_LABELS>('all');
  const selected = getContentFontCatalogEntry(value);
  const source = role === 'body' ? BODY_SAFE_CONTENT_FONTS : CONTENT_FONT_OPTIONS;
  const normalizedSearch = searchValue.trim().toLocaleLowerCase('ru');
  const options = source.filter((font) => (
    (category === 'all' || font.category === category)
    && (!normalizedSearch || `${font.label} ${font.description}`.toLocaleLowerCase('ru').includes(normalizedSearch))
  ));

  return (
    <div className="admin-field">
      <span className="admin-label">{label}</span>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          // Поиск и категория живут только внутри открытого диалога. Иначе
          // набранное в прошлый раз «рукоп» оставалось в поле, и при следующем
          // открытии владелец видел три шрифта из сорока семи — выглядит так,
          // будто библиотека сломалась.
          if (next) {
            setSearchValue('');
            setCategory('all');
          }
          setOpen(next);
        }}
      >
        <DialogTrigger asChild>
          <button type="button" className={`admin-font-trigger${compact ? ' admin-font-trigger--compact' : ''}`} aria-label={`${label}: ${inheritLabel && selected.id === 'auto' ? inheritLabel : selected.label}`}>
            <span style={{ fontFamily: fontFamilyForContent(selected.id, role) }}>
              {inheritLabel && selected.id === 'auto' ? inheritLabel : selected.label}
            </span>
            {compact ? <ChevronRight aria-hidden="true" /> : <small>{selected.description}</small>}
          </button>
        </DialogTrigger>
        <DialogContent className="admin-font-dialog">
          <DialogHeader>
            <DialogTitle>{label}</DialogTitle>
            <DialogDescription>
              {options.length} из {source.length}: все варианты локальные и с кириллицей.
              Посетителю загрузится только выбранная гарнитура.
            </DialogDescription>
          </DialogHeader>
          <div className="admin-font-dialog__toolbar">
            <label className="admin-font-search">
              <Search aria-hidden="true" />
              <input
                id="admin-font-search"
                name="fontSearch"
                type="search"
                aria-label="Найти шрифт"
                className="admin-input"
                placeholder="Найти шрифт"
                value={searchValue}
                onChange={(event) => setSearchValue(event.target.value)}
              />
            </label>
            <div className="admin-font-categories" role="group" aria-label="Категория шрифта">
              {(Object.keys(FONT_CATEGORY_LABELS) as Array<keyof typeof FONT_CATEGORY_LABELS>).map((key) => (
                <button type="button" key={key} aria-pressed={category === key} onClick={() => setCategory(key)}>
                  {FONT_CATEGORY_LABELS[key]}
                </button>
              ))}
            </div>
          </div>
          <div className="admin-font-grid">
            {options.map((font) => (
              <FontCard
                key={font.id}
                font={font}
                role={role}
                sample={sample}
                selected={selected.id === font.id}
                onSelect={() => {
                  onChange(font.id);
                  setOpen(false);
                }}
              />
            ))}
            {options.length === 0 ? <p className="admin-muted">По такому запросу шрифтов не нашлось.</p> : null}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

type HeroTitleLineValue = EditableContent['hero']['titleLines'][number];

/**
 * Оформление одной строки заголовка. Пустое значение здесь всегда значит
 * «как у всего заголовка», поэтому владелец может тронуть только ту строку,
 * которую действительно хочет выделить, и не трогать остальные.
 */
function TitleLineStyleControls({
  line,
  blockFont,
  blockEffect,
  onChange,
}: {
  line: HeroTitleLineValue;
  blockFont: ContentFontId;
  blockEffect: HeroTitleEffect;
  onChange: (patch: Partial<HeroTitleLineValue>) => void;
}) {
  const effectValue = line.effect ?? 'inherit';
  const lineEffect = line.effect ?? blockEffect;
  const blockFontLabel = blockFont === 'auto' ? '' : getContentFontCatalogEntry(blockFont).label;

  return (
    <div className="admin-line-style">
      <FontPicker
        label="Шрифт строки"
        compact
        value={line.font ?? 'auto'}
        role="title"
        sample={line.text || 'Пример строки'}
        inheritLabel={blockFontLabel ? `Как у заголовка · ${blockFontLabel}` : 'Как у заголовка'}
        onChange={(font) => onChange({ font: font === 'auto' ? undefined : font })}
      />
      <AdminSelect
        label="Размер строки"
        value={line.size ?? 'inherit'}
        options={[
          { value: 'inherit', label: 'Как у заголовка' },
          { value: 'compact', label: 'Компактный (82%)' },
          { value: 'normal', label: 'Обычный (100%)' },
          { value: 'large', label: 'Крупный (120%)' },
        ]}
        onValueChange={(next) => onChange({ size: next === 'inherit' ? undefined : next as HeroTitleLineSize })}
      />
      <AdminSelect
        label="Эффект строки"
        value={effectValue}
        options={[
          { value: 'inherit', label: `Как у заголовка · ${HERO_TITLE_EFFECT_LABELS[blockEffect]}` },
          ...HERO_TITLE_EFFECT_OPTIONS,
        ]}
        onValueChange={(next) => onChange({
          effect: next === 'inherit' ? undefined : next as HeroTitleEffect,
          // Скорость без своего эффекта смысла не имеет.
          speed: next === 'inherit' || next === 'none' ? undefined : line.speed,
        })}
      />
      {line.effect && line.effect !== 'none' ? (
        <AdminSelect
          label="Скорость строки"
          value={line.speed ?? 'inherit'}
          options={[{ value: 'inherit', label: 'Как у заголовка' }, ...HERO_TITLE_EFFECT_SPEED_OPTIONS]}
          onValueChange={(next) => onChange({ speed: next === 'inherit' ? undefined : next as HeroTitleEffectSpeed })}
        />
      ) : null}
      {lineEffect !== 'none' && (line.font || line.effect) ? (
        <p className="admin-hint admin-line-style__note">
          Строки появляются по очереди сверху вниз — задержка считается от общей настройки блока.
        </p>
      ) : null}
    </div>
  );
}

function TypographySizeControl({
  label,
  value,
  min,
  max,
  recommended,
  onChange,
}: {
  label: string;
  value: TypographySize | undefined;
  min: number;
  max: number;
  recommended: number;
  onChange: (value: TypographySize) => void;
}) {
  const numericValue = typeof value === 'number' ? value : recommended;
  const inherited = typeof value !== 'number';
  const inheritedLabel = value === 'compact' ? 'Компактный пресет' : value === 'large' ? 'Крупный пресет' : 'Как в дизайне';
  return (
    <div className="admin-size-control">
      <div className="admin-label-row">
        <span className="admin-label">{label}</span>
        <output>{inherited ? inheritedLabel : `${numericValue} px`}</output>
      </div>
      <div className="admin-size-control__row">
        <input
          name={label}
          type="range"
          min={min}
          max={max}
          step={1}
          value={numericValue}
          aria-label={label}
          onChange={(event) => onChange(Number(event.target.value))}
        />
        <button
          type="button"
          className="admin-button admin-button--quiet admin-button--compact"
          aria-pressed={inherited}
          onClick={() => onChange('standard')}
        >
          Авто
        </button>
      </div>
    </div>
  );
}

function TypographyControls({
  value,
  variant,
  sample,
  onChange,
}: {
  value: TypographySettings;
  variant: 'hero' | 'section' | 'cta' | 'contact';
  sample: string;
  onChange: (value: TypographySettings) => void;
}) {
  const normalized = normalizeContentTypography(value);
  const titleRecommendations = variant === 'hero'
    ? { mobile: 32, desktop: 56 }
    : variant === 'cta'
      ? { mobile: 26, desktop: 36 }
      : variant === 'contact'
        ? { mobile: 32, desktop: 44 }
        : { mobile: 32, desktop: 44 };
  const selectedTitleFont = getContentFontCatalogEntry(normalized.titleFont);
  const weightOptions = [
    { value: 'auto', label: 'Как в дизайне' },
    ...(normalized.titleFont === 'auto'
      ? []
      : selectedTitleFont.weights.map((weight) => ({ value: String(weight), label: String(weight) }))),
  ];
  const update = (patch: Partial<ContentTypography>) => onChange(normalizeContentTypography({ ...normalized, ...patch }));
  const lineOptions = [
    { value: '0', label: 'Без ограничения' },
    ...Array.from({ length: 6 }, (_, index) => ({ value: String(index + 1), label: `${index + 1} ${index === 0 ? 'строка' : index < 4 ? 'строки' : 'строк'}` })),
  ];

  return (
    <section className="admin-typography-panel" aria-labelledby={`typography-${variant}`}>
      <div className="admin-typography-panel__heading">
        <Type aria-hidden="true" />
        <div>
          <strong id={`typography-${variant}`}>Оформление текста</strong>
          <span>Шрифты с кириллицей, отдельные размеры для экранов и безопасное ограничение строк без обрезания текста.</span>
        </div>
        <button
          type="button"
          className="admin-button admin-button--quiet admin-button--compact admin-typography-reset"
          onClick={() => onChange({ ...DEFAULT_CONTENT_TYPOGRAPHY })}
        >
          Сбросить
        </button>
      </div>

      <div className="admin-font-role-grid">
        <FontPicker compact label="Шрифт заголовка" value={normalized.titleFont} role="title" sample={sample} onChange={(titleFont) => update({ titleFont, titleWeight: 'auto' })} />
        <FontPicker compact label="Шрифт основного текста" value={normalized.bodyFont} role="body" sample="Понятный текст помогает принять решение" onChange={(bodyFont) => update({ bodyFont })} />
      </div>

      <div className="admin-typography-subsection">
        <div className="admin-typography-subsection__heading">
          <strong>Размеры</strong>
          <span>«Авто» сохраняет исходный дизайн конкретной страницы.</span>
        </div>
        <div className="admin-size-grid">
          <TypographySizeControl label="Заголовок · ПК" value={normalized.titleDesktop} min={20} max={96} recommended={titleRecommendations.desktop} onChange={(titleDesktop) => update({ titleDesktop })} />
          <TypographySizeControl label="Заголовок · телефон" value={normalized.titleMobile} min={16} max={64} recommended={titleRecommendations.mobile} onChange={(titleMobile) => update({ titleMobile })} />
          <TypographySizeControl label="Текст · ПК" value={normalized.bodyDesktop} min={12} max={28} recommended={18} onChange={(bodyDesktop) => update({ bodyDesktop: typeof bodyDesktop === 'number' ? bodyDesktop : undefined, body: 'standard' })} />
          <TypographySizeControl label="Текст · телефон" value={normalized.bodyMobile} min={12} max={24} recommended={16} onChange={(bodyMobile) => update({ bodyMobile: typeof bodyMobile === 'number' ? bodyMobile : undefined, body: 'standard' })} />
        </div>
      </div>

      <div className="admin-typography-grid admin-typography-grid--advanced">
        <AdminSelect label="Максимум строк · ПК" value={String(normalized.titleMaxLinesDesktop)} options={lineOptions} onValueChange={(next) => update({ titleMaxLinesDesktop: Number(next) })} />
        <AdminSelect label="Максимум строк · телефон" value={String(normalized.titleMaxLinesMobile)} options={lineOptions} onValueChange={(next) => update({ titleMaxLinesMobile: Number(next) })} />
        <AdminSelect label="Насыщенность заголовка" value={String(normalized.titleWeight)} options={weightOptions} onValueChange={(next) => update({ titleWeight: next === 'auto' ? 'auto' : Number(next) as TypographySettings['titleWeight'] })} />
        <AdminSelect label="Межстрочный интервал" value={normalized.titleLineHeight} options={[{ value: 'auto', label: 'Как в дизайне' }, { value: 'tight', label: 'Плотный' }, { value: 'snug', label: 'Собранный' }, { value: 'normal', label: 'Обычный' }, { value: 'relaxed', label: 'Свободный' }]} onValueChange={(next) => update({ titleLineHeight: next as TypographySettings['titleLineHeight'] })} />
        <AdminSelect label="Расстояние между буквами" value={normalized.titleLetterSpacing} options={[{ value: 'auto', label: 'Как в дизайне' }, { value: 'tight', label: 'Плотно' }, { value: 'normal', label: 'Обычно' }, { value: 'wide', label: 'Шире' }]} onValueChange={(next) => update({ titleLetterSpacing: next as TypographySettings['titleLetterSpacing'] })} />
      </div>
      {(normalized.titleMaxLinesDesktop > 0 || normalized.titleMaxLinesMobile > 0) ? (
        <p className="admin-typography-note">Если текст не помещается, сайт немного уменьшит заголовок, но никогда не обрежет слова.</p>
      ) : null}
    </section>
  );
}

const HERO_EFFECT_DESCRIPTIONS: Record<HeroTitleEffect, string> = {
  none: 'Сразу',
  'fade-up': 'Мягко снизу',
  'fade-in': 'Проявление',
  'slide-left': 'Слева',
  'slide-right': 'Справа',
  'blur-reveal': 'Из фокуса',
  typewriter: 'По буквам',
  words: 'По словам',
};

function AdminNumberStepper({
  label,
  value,
  min,
  max,
  step,
  suffix,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix?: string;
  onChange: (value: number) => void;
}) {
  const update = (direction: -1 | 1) => onChange(Math.min(max, Math.max(min, value + direction * step)));
  return (
    <div className="admin-field">
      <span className="admin-label">{label}</span>
      <div className="admin-number-stepper" role="group" aria-label={label}>
        <button type="button" onClick={() => update(-1)} disabled={value <= min} aria-label={`Уменьшить: ${label}`}><Minus aria-hidden="true" /></button>
        <output aria-live="polite">{value}{suffix}</output>
        <button type="button" onClick={() => update(1)} disabled={value >= max} aria-label={`Увеличить: ${label}`}><Plus aria-hidden="true" /></button>
      </div>
    </div>
  );
}

function HeroEffectControls({
  value,
  onReplay,
  onChange,
}: {
  value: EditableContent['hero']['titleAnimation'];
  onReplay: () => void;
  onChange: (value: EditableContent['hero']['titleAnimation']) => void;
}) {
  return (
    <section className="admin-motion-panel" aria-labelledby="hero-motion-title">
      <div className="admin-typography-panel__heading">
        <WandSparkles aria-hidden="true" />
        <div>
          <strong id="hero-motion-title">Появление заголовка</strong>
          <span>Пока вы здесь, эффект повторяется в предпросмотре по кругу — так его видно. На сайте он проигрывается один раз и отключается для тех, кто выбрал уменьшение движения.</span>
        </div>
        {/* Кнопка живёт рядом с эффектами, а не в шапке предпросмотра:
            смотрят анимацию именно отсюда. */}
        <button
          type="button"
          className="admin-button admin-button--quiet admin-button--compact admin-typography-reset"
          onClick={onReplay}
        >
          <Play aria-hidden="true" /> Показать ещё раз
        </button>
      </div>
      <div className="admin-effect-grid" role="group" aria-label="Эффект появления заголовка">
        {HERO_TITLE_EFFECT_OPTIONS.map((option) => (
          <button
            type="button"
            key={option.value}
            className="admin-effect-card"
            aria-pressed={value.effect === option.value}
            onClick={() => onChange({ ...value, effect: option.value })}
          >
            <span>{option.label}</span>
            <small>{HERO_EFFECT_DESCRIPTIONS[option.value]}</small>
          </button>
        ))}
      </div>
      {value.effect !== 'none' ? (
        <div className="admin-motion-settings">
          <AdminSelect
            label="Скорость"
            value={value.speed}
            options={HERO_TITLE_EFFECT_SPEED_OPTIONS}
            onValueChange={(speed) => onChange({ ...value, speed: speed as HeroTitleEffectSpeed })}
          />
          <AdminNumberStepper
            label="Задержка перед стартом"
            value={value.delayMs}
            min={0}
            max={2000}
            step={100}
            suffix=" мс"
            onChange={(delayMs) => onChange({ ...value, delayMs })}
          />
        </div>
      ) : null}
    </section>
  );
}

/** Вопрос «уйти и потерять правки?» — отвечает true, если уходить можно. */
type PagesBuildState =
  | { status: 'idle' }
  | { status: 'requested'; pagePath: string }
  | { status: 'error'; error: string; pagePath: string };

const STORAGE_KEY_BUILD = 'ww_pages_build_state';

function readSavedBuildState(): PagesBuildState {
  if (typeof window === 'undefined') return { status: 'idle' };
  try {
    const raw = localStorage.getItem(STORAGE_KEY_BUILD);
    if (!raw) return { status: 'idle' };
    const parsed = JSON.parse(raw) as Partial<PagesBuildState>;
    if (parsed.status === 'requested') return { status: 'requested', pagePath: String(parsed.pagePath || '/') };
    if (parsed.status === 'error') {
      return { status: 'error', error: String(parsed.error || 'Ошибка'), pagePath: String(parsed.pagePath || '/') };
    }
  } catch {
    // Ignore restricted or unparseable storage
  }
  return { status: 'idle' };
}

function persistBuildState(state: PagesBuildState): void {
  if (typeof window === 'undefined') return;
  try {
    if (state.status === 'idle') {
      localStorage.removeItem(STORAGE_KEY_BUILD);
    } else {
      localStorage.setItem(STORAGE_KEY_BUILD, JSON.stringify(state));
    }
  } catch {
    // Ignore storage issues
  }
}

export type LeaveGuard = () => Promise<boolean>;

export type SiteContentBackup = {
  key: string;
  page: EditorPage;
  label: string;
  content: EditableContent;
  savedAt: number;
};

export const SITE_CONTENT_BACKUP_PREFIX = 'ww_site_content_backup:';

export function siteContentBackupKey(pageKey: string): string {
  return `${SITE_CONTENT_BACKUP_PREFIX}${pageKey}`;
}

function mergeConcurrentEdits(base: unknown, local: unknown, latest: unknown): { value: unknown; conflict: boolean } {
  if (JSON.stringify(base) === JSON.stringify(local)) return { value: latest, conflict: false };
  if (JSON.stringify(base) === JSON.stringify(latest) || JSON.stringify(local) === JSON.stringify(latest)) {
    return { value: local, conflict: false };
  }
  const isRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value);
  // Порядок карточек и строки заголовка сверяются целиком: индексы могли поменяться.
  if (!isRecord(base) || !isRecord(local) || !isRecord(latest)) return { value: local, conflict: true };
  const keys = new Set([...Object.keys(latest), ...Object.keys(local), ...Object.keys(base)]);
  const fields = [...keys].map((key) => [key, mergeConcurrentEdits(base[key], local[key], latest[key])] as const);
  return {
    value: Object.fromEntries(fields.filter(([, field]) => field.value !== undefined).map(([key, field]) => [key, field.value])),
    conflict: fields.some(([, field]) => field.conflict),
  };
}

export function parseSiteContentBackup(raw: string | null): SiteContentBackup | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<SiteContentBackup> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    if (typeof parsed.key !== 'string' || typeof parsed.savedAt !== 'number' || !parsed.content) return null;
    return {
      key: parsed.key,
      page: (parsed.page as EditorPage) || 'home',
      label: parsed.label || parsed.key,
      content: parsed.content as EditableContent,
      savedAt: parsed.savedAt,
    };
  } catch {
    return null;
  }
}

export function readSiteContentBackups(storage?: Pick<Storage, 'getItem' | 'key' | 'length'>): SiteContentBackup[] {
  const store = storage || (typeof window !== 'undefined' ? window.localStorage : null);
  if (!store) return [];
  const backups: SiteContentBackup[] = [];
  try {
    for (let i = 0; i < store.length; i += 1) {
      const key = store.key(i);
      if (!key || !key.startsWith(SITE_CONTENT_BACKUP_PREFIX)) continue;
      const backup = parseSiteContentBackup(store.getItem(key));
      if (backup) backups.push(backup);
    }
  } catch {
    return [];
  }
  return backups.sort((a, b) => b.savedAt - a.savedAt);
}

interface DiffEntry {
  field: string;
  label: string;
  oldVal: string;
  newVal: string;
}

interface SectionDiff {
  section: EditorSection;
  label: string;
  changes: DiffEntry[];
}

function computeSectionDiff(_section: EditorSection, baseSec: unknown, currSec: unknown): DiffEntry[] {
  const entries: DiffEntry[] = [];
  const baseObj = (baseSec && typeof baseSec === 'object' ? baseSec : {}) as Record<string, unknown>;
  const currObj = (currSec && typeof currSec === 'object' ? currSec : {}) as Record<string, unknown>;

  const allKeys = Array.from(new Set([...Object.keys(baseObj), ...Object.keys(currObj)]));
  for (const key of allKeys) {
    if (key === 'typography' || key === 'titleAnimation') continue;
    const bVal = baseObj[key];
    const cVal = currObj[key];
    if (JSON.stringify(bVal) === JSON.stringify(cVal)) continue;

    if (typeof bVal === 'string' || typeof cVal === 'string' || typeof bVal === 'number' || typeof cVal === 'number') {
      entries.push({
        field: key,
        label: key === 'title' ? 'Заголовок' : key === 'titlePrefix' ? 'Префикс заголовка' : key === 'titleAccent' ? 'Акцент заголовка' : key === 'description' ? 'Описание' : key === 'badge' ? 'Бейдж' : key,
        oldVal: String(bVal ?? ''),
        newVal: String(cVal ?? ''),
      });
    } else if (Array.isArray(bVal) || Array.isArray(cVal)) {
      const bArr = Array.isArray(bVal) ? bVal : [];
      const cArr = Array.isArray(cVal) ? cVal : [];
      const maxLen = Math.max(bArr.length, cArr.length);
      for (let i = 0; i < maxLen; i++) {
        const bItem = bArr[i];
        const cItem = cArr[i];
        if (JSON.stringify(bItem) === JSON.stringify(cItem)) continue;
        if (typeof bItem === 'string' || typeof cItem === 'string') {
          entries.push({
            field: `${key}[${i}]`,
            label: `${key === 'paragraphs' ? 'Абзац' : 'Элемент'} #${i + 1}`,
            oldVal: String(bItem ?? ''),
            newVal: String(cItem ?? ''),
          });
        } else if (typeof bItem === 'object' || typeof cItem === 'object') {
          const bIObj = (bItem || {}) as Record<string, unknown>;
          const cIObj = (cItem || {}) as Record<string, unknown>;
          const subKeys = Array.from(new Set([...Object.keys(bIObj), ...Object.keys(cIObj)]));
          for (const subKey of subKeys) {
            if (JSON.stringify(bIObj[subKey]) !== JSON.stringify(cIObj[subKey])) {
              entries.push({
                field: `${key}[${i}].${subKey}`,
                label: `Элемент #${i + 1} → ${subKey === 'title' ? 'Заголовок' : subKey === 'text' || subKey === 'description' ? 'Текст' : subKey}`,
                oldVal: String(bIObj[subKey] ?? ''),
                newVal: String(cIObj[subKey] ?? ''),
              });
            }
          }
        }
      }
    }
  }
  return entries;
}

export function AdminContentDiffModal({
  isOpen,
  onClose,
  pageLabel,
  page,
  content,
  baseline,
  changedSections,
  onRevertSection,
}: {
  isOpen: boolean;
  onClose: () => void;
  pageLabel: string;
  page: EditorPage;
  content: EditableContent;
  baseline: EditableContent;
  changedSections: Set<EditorSection>;
  onRevertSection: (sec: EditorSection) => void;
}) {
  const dialogRef = useDialogFocus<HTMLDivElement>(isOpen, onClose);
  useDialogScrollLock(isOpen);

  if (!isOpen) return null;

  const oldLayout = layoutSummary(page, baseline);
  const newLayout = layoutSummary(page, content);
  const layoutChanged = oldLayout !== newLayout;
  const diffs: SectionDiff[] = Array.from(changedSections).map((sec) => {
    const baseVal = (baseline as unknown as Record<string, unknown>)[sec];
    const currVal = (content as unknown as Record<string, unknown>)[sec];
    return {
      section: sec,
      label: SECTION_LABELS[sec],
      changes: computeSectionDiff(sec, baseVal, currVal),
    };
  });

  return (
    <AdminOverlay><div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-in fade-in duration-200">
      <div role="dialog" aria-modal="true" aria-labelledby="admin-content-diff-title" ref={dialogRef} tabIndex={-1} className="relative w-full max-w-3xl max-h-[85vh] flex flex-col rounded-2xl border border-[var(--adm-border)] bg-[var(--adm-card)] shadow-2xl overflow-hidden text-[var(--adm-fg)]">
        <div className="flex items-center justify-between border-b border-[var(--adm-border)] px-5 py-4 bg-[var(--adm-surface-subtle)]">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-[var(--adm-primary)]/15 text-[var(--adm-primary)]">
              <GitCompare className="w-5 h-5" />
            </div>
            <div>
              <h3 id="admin-content-diff-title" className="font-semibold text-base leading-tight">Сравнение изменений: {pageLabel}</h3>
              <p className="text-xs text-[var(--adm-fg)]/60 mt-0.5">
                {diffs.length > 0 ? `Изменено блоков: ${diffs.length}` : layoutChanged ? 'Изменено расположение блоков' : 'Все блоки совпадают с сохранённой версией'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[var(--adm-fg)]/60 hover:text-[var(--adm-fg)] hover:bg-[var(--adm-muted)] transition-colors"
            aria-label="Закрыть diff"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-6 scrollbar-brand">
          {layoutChanged && <div className="adm-inset space-y-2 p-4 text-sm">
            <p className="font-semibold">Порядок и видимость блоков</p>
            <p>Было — {oldLayout}</p>
            <p>Стало — {newLayout}</p>
          </div>}
          {diffs.length === 0 && !layoutChanged ? (
            <div className="adm-inset p-8 text-center text-sm text-[var(--adm-fg)]/60">
              Текущее состояние полностью совпадает с сохранённой версией в базе данных. Изменений нет.
            </div>
          ) : (
            diffs.map((d) => (
              <div key={d.section} className="rounded-xl border border-[var(--adm-border)] bg-[var(--adm-surface-subtle)] overflow-hidden">
                <div className="flex flex-wrap gap-2 items-center justify-between px-4 py-2.5 border-b border-[var(--adm-border)] bg-[var(--adm-card)]">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-sm">{d.label}</span>
                    <span className="text-xs px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 font-medium">
                      {d.changes.length} {d.changes.length === 1 ? 'изменение' : d.changes.length < 5 ? 'изменения' : 'изменений'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onRevertSection(d.section)}
                    className="text-xs font-medium text-[var(--adm-primary)] hover:underline flex items-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3" /> Вернуть блок
                  </button>
                </div>

                <div className="p-4 space-y-3">
                  {d.changes.length === 0 ? (
                    <p className="text-xs text-[var(--adm-fg)]/50 italic">Изменены параметры оформления или анимации.</p>
                  ) : (
                    d.changes.map((change, idx) => (
                      <div key={idx} className="space-y-1.5 text-xs">
                        <span className="font-medium text-[var(--adm-fg)]/70">{change.label}</span>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 font-mono">
                          <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-300 overflow-x-auto whitespace-pre-wrap">
                            <span className="text-[10px] text-rose-400/80 font-sans block mb-1 font-bold">− БЫЛО</span>
                            {change.oldVal || <span className="opacity-40 italic">пусто</span>}
                          </div>
                          <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 overflow-x-auto whitespace-pre-wrap">
                            <span className="text-[10px] text-emerald-400/80 font-sans block mb-1 font-bold">+ СТАЛО</span>
                            {change.newVal || <span className="opacity-40 italic">пусто</span>}
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            ))
          )}
        </div>

        <div className="border-t border-[var(--adm-border)] px-5 py-3.5 bg-[var(--adm-surface-subtle)] flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-[var(--adm-border)] bg-[var(--adm-card)] hover:bg-[var(--adm-muted)] text-sm font-medium transition-colors"
          >
            Закрыть
          </button>
        </div>
      </div>
    </div></AdminOverlay>
  );
}

export default function AdminContentControl({ password, onRegisterLeaveGuard }: {
  password: string;
  /**
   * Оболочка админки зовёт зарегистрированную функцию перед сменой раздела.
   * Без неё переход через меню или палитру молча стирал несохранённые
   * правки: раздел размонтируется вместе с черновиком.
   */
  onRegisterLeaveGuard?: (guard: LeaveGuard | null) => void;
}) {
  const [page, setPage] = useState<EditorPage>('home');
  const book = page === 'home';
  const caseCount = book ? projects.length : 4;
  const paper = page === 'reels' || page === 'online-schools' || page === 'consult';
  const [content, setContent] = useState<EditableContent>(() => editableDefaults('home'));
  const [section, setSection] = useState<SectionPayload | null>(null);
  const [versions, setVersions] = useState<VersionRow[]>([]);
  const [activeSection, setActiveSection] = useState<EditorSection>('hero');
  const [sectionActions, setSectionActions] = useState<string | null>(null);
  const blockEditorRef = useRef<HTMLFieldSetElement>(null);
  const selectSection = (value: EditorSection) => {
    setActiveSection(value);
    requestAnimationFrame(() => blockEditorRef.current?.scrollIntoView({ block: 'start', inline: 'nearest' }));
  };
  const [loading, setLoading] = useState(true);
  const [hydratedKey, setHydratedKey] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [publishArmed, setPublishArmed] = useState(false);
  const [contentMode, setContentMode] = useState<'pages' | 'faq'>('pages');
  const [search, setSearch] = useState('');
  // Отдельно от notice: «нужна миграция» — не ошибка редактора, а недоделанная
  // настройка базы, и подсказка должна пережить любое следующее сообщение.
  const [migration, setMigration] = useState('');
  const [buildState, setBuildState] = useState<PagesBuildState>(() => readSavedBuildState());
  const [activeBackup, setActiveBackup] = useState<SiteContentBackup | null>(null);
  const [diffOpen, setDiffOpen] = useState(false);
  const [versionConflict, setVersionConflict] = useState(false);
  const [previewSource, setPreviewSource] = useState<'draft' | 'published'>('draft');
  const publishedContent = useMemo(() => {
    const defaults = editableDefaults(page);
    return section?.publishedVersion != null
      ? mergeContent(defaults, normalizeStored(page, section.published))
      : defaults;
  }, [page, section]);

  // Счётчик живёт здесь: кнопку повтора нажимают в настройках эффекта,
  // а перезапускать анимацию надо в кадре предпросмотра.
  const [replayKey, setReplayKey] = useState(0);
  const loadSequence = useRef(0);
  const savedVersion = useRef<{ key: string; version: number } | null>(null);
  const contentRef = useRef(content);
  // Сохранённая версия держится в состоянии, а не в ref: от неё зависит и
  // «есть несохранённые изменения», и отметки изменённых блоков, а ref не
  // вызывает перерисовку и обе подсказки отставали на один шаг.
  const [baseline, setBaseline] = useState<EditableContent>(content);

  // Один stringify на изменение контента вместо двух на каждый рендер.
  const contentSignature = useMemo(() => JSON.stringify(content), [content]);
  const baselineSignature = useMemo(() => JSON.stringify(baseline), [baseline]);
  useEffect(() => { contentRef.current = content; }, [content]);

  const pageMeta = useMemo(() => PAGES.find((item) => item.value === page) || PAGES[0], [page]);
  // Блок отзывов есть и на страницах услуг — раньше он был только у главной.
  const availableSections = useMemo(() => editorSectionOrder(page, content), [content, page]);
  const hiddenSections = content.hiddenSections ?? [];
  const layoutChanged = layoutSummary(page, content) !== layoutSummary(page, baseline);

  const toggleSectionVisibility = (sec: EditorSection) => {
    const isHidden = hiddenSections.includes(sec);
    const nextHidden = isHidden
      ? hiddenSections.filter((s) => s !== sec)
      : [...hiddenSections, sec];
    update(['hiddenSections'], nextHidden);
    setNotice(isHidden ? `Блок «${SECTION_LABELS[sec]}» снова виден в черновике.` : `Блок «${SECTION_LABELS[sec]}» скрыт в черновике.`);
  };

  const moveSection = (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;
    const firstMovable = 2;
    if (targetIndex < firstMovable || targetIndex >= availableSections.length || index < firstMovable) return;
    const next = [...availableSections];
    const item = next[index];
    next.splice(index, 1);
    next.splice(targetIndex, 0, item);
    update(['sectionOrder'], next.slice(firstMovable));
  };
  const isDirty = contentSignature !== baselineSignature;
  const isHydrated = hydratedKey === pageMeta.key;
  const hasUnpublishedDraft = section?.status === 'draft';
  const canPublish = isDirty || hasUnpublishedDraft;

  /**
   * Какие блоки отличаются от сохранённой версии. Правка одного заголовка
   * раньше просто зажигала «есть несохранённые изменения» — по какой странице
   * и в каком блоке, приходилось вспоминать самому.
   */
  const changedSections = useMemo(() => {
    const changed = new Set<EditorSection>();
    if (!isDirty) return changed;
    availableSections.forEach((value) => {
      const left = JSON.stringify((content as unknown as Record<string, unknown>)[value]);
      const right = JSON.stringify((baseline as unknown as Record<string, unknown>)[value]);
      if (left !== right) changed.add(value);
    });
    return changed;
  }, [availableSections, baseline, content, isDirty]);

  /** Вернуть один блок к сохранённому виду, не трогая правки в остальных. */
  const revertSection = (value: EditorSection) => {
    setContent((current) => setAtPath(current, [value], clone((baseline as unknown as Record<string, unknown>)[value])));
    setPublishArmed(false);
    setNotice(`Блок «${SECTION_LABELS[value]}» возвращён к сохранённой версии.`);
  };

  // Поиск по всем текстам страницы: показывает, в каком блоке лежит фраза,
  // и открывает его. Без него длинные блоки приходится обходить вручную.
  const searchQuery = search.trim();
  const searchHits = useMemo(() => {
    if (searchQuery.length < 2) return [];
    const needle = searchQuery.toLocaleLowerCase('ru');
    return availableSections.flatMap((value) => {
      const match = sectionTexts(content, value).find((item) => item.toLocaleLowerCase('ru').includes(needle));
      return match ? [{ section: value, snippet: highlightSnippet(match, searchQuery) }] : [];
    });
  }, [availableSections, content, searchQuery]);

  const load = useCallback(async (preserveNotice = false, recovery?: {
    base: EditableContent;
    backup: SiteContentBackup;
  }): Promise<boolean> => {
    const requestId = ++loadSequence.current;
    const contentAtRequest = JSON.stringify(contentRef.current);
    setLoading(true);
    if (!preserveNotice) setNotice('');
    try {
      const response = await fetch(`/api/admin/site-sections?key=${encodeURIComponent(pageMeta.key)}`, {
        headers: { 'X-Admin-Password': password },
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const payload = await response.json().catch(() => null) as {
        success?: boolean; error?: string; code?: string; migration?: string;
        section?: SectionPayload | null; versions?: VersionRow[];
      } | null;
      if (requestId !== loadSequence.current) return false;
      if (!response.ok || !payload?.success) {
        setMigration(payload?.code === 'MIGRATION_REQUIRED' ? String(payload.migration || '') : '');
        throw new Error(payload?.error || `HTTP ${response.status}`);
      }
      setMigration('');
      if (JSON.stringify(contentRef.current) !== contentAtRequest) {
        setNotice('Ответ получен, но не применён: в редакторе уже есть более новые несохранённые изменения.');
        return false;
      }
      const defaults = editableDefaults(page);
      const next = payload.section?.draft ? mergeContent(defaults, normalizeStored(page, payload.section.draft)) : defaults;
      setSection(payload.section || null);
      savedVersion.current = { key: pageMeta.key, version: Number(payload.section?.version || 0) };
      setVersions(payload.versions || []);
      setContent(next);
      setBaseline(next);
      setHydratedKey(pageMeta.key);
      setVersionConflict(false);

      if (recovery) {
        const merged = mergeConcurrentEdits(recovery.base, recovery.backup.content, next);
        const combined = merged.value as EditableContent;
        if (merged.conflict) {
          const review = { ...recovery.backup, content: combined };
          setActiveBackup(review);
          try {
            localStorage.setItem(siteContentBackupKey(pageMeta.key), JSON.stringify(review));
          } catch {
            // The recovery remains available in this editor.
          }
          setNotice('Обе вкладки меняли одни и те же поля или списки. Загружена свежая версия. Откройте локальную копию, чтобы сверить свои значения.');
        } else {
          const hasEdits = JSON.stringify(combined) !== JSON.stringify(next);
          setContent(combined);
          setActiveBackup(null);
          setDiffOpen(hasEdits);
          setNotice(hasEdits
            ? 'Загружена свежая версия. Ваши правки добавлены к ней в редакторе. Проверьте изменения перед сохранением.'
            : 'Загружена свежая версия. Она уже содержит ваши правки.');
        }
        return true;
      }

      try {
        const stored = parseSiteContentBackup(localStorage.getItem(siteContentBackupKey(pageMeta.key)));
        if (stored && JSON.stringify(stored.content) !== JSON.stringify(next)) {
          setActiveBackup(stored);
        } else {
          if (stored) localStorage.removeItem(siteContentBackupKey(pageMeta.key));
          setActiveBackup(null);
        }
      } catch {
        setActiveBackup(null);
      }

      return true;
    } catch (error) {
      if (requestId !== loadSequence.current) return false;
      setNotice(error instanceof Error ? error.message : 'Не удалось загрузить тексты');
      return false;
    } finally {
      if (requestId === loadSequence.current) setLoading(false);
    }
  }, [page, pageMeta.key, password]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      if (!isDirty) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isDirty]);

  /** Тот же вопрос для любого ухода: на другую страницу, во вкладку FAQ, в другой раздел. */
  const confirmDiscardPages = useCallback((title: string) => confirmAsk({
    title,
    description: 'Несохранённые правки страницы останутся в локальной копии, если браузер успел её записать. Чтобы сохранить их в редакторе сайта, сохраните черновик.',
    confirmLabel: 'Перейти и потерять правки',
    cancelLabel: 'Остаться',
    tone: 'danger',
  }), []);

  // Несохранённое во вкладке FAQ: AdminFaqControl регистрирует свой страж,
  // а здесь он учитывается и при переключении на «Страницы», и при уходе
  // из раздела. Правки страниц при открытой вкладке FAQ не пропадают — они
  // остаются в состоянии этого компонента, — но уход из раздела теряет их.
  const faqGuardRef = useRef<LeaveGuard | null>(null);
  const registerFaqGuard = useCallback((guard: LeaveGuard | null) => {
    faqGuardRef.current = guard;
  }, []);

  useEffect(() => {
    if (!onRegisterLeaveGuard) return undefined;
    onRegisterLeaveGuard(async () => {
      if (contentMode === 'faq' && faqGuardRef.current && !(await faqGuardRef.current())) return false;
      if (!isDirty) return true;
      return confirmDiscardPages('Уйти из редактора сайта?');
    });
    return () => onRegisterLeaveGuard(null);
  }, [confirmDiscardPages, contentMode, isDirty, onRegisterLeaveGuard]);

  const switchContentMode = async (nextMode: 'pages' | 'faq') => {
    if (nextMode === contentMode) return;
    // Из FAQ на «Страницы» — спрашивает страж FAQ; из страниц в FAQ правки
    // страниц остаются в памяти, вопрос не нужен.
    if (nextMode === 'pages' && faqGuardRef.current && !(await faqGuardRef.current())) return;
    setContentMode(nextMode);
  };

  const switchPage = async (nextPage: EditorPage) => {
    if (nextPage === page) return;
    // Раньше редактор просто отказывался переключаться и оставлял владельца
    // гадать, что делать дальше. Теперь выбор явный и остаётся в одном окне.
    if (isDirty) {
      const discard = await confirmDiscardPages(`Перейти на страницу «${PAGES.find((item) => item.value === nextPage)?.label}»?`);
      if (!discard) return;
    }
    loadSequence.current += 1;
    const next = editableDefaults(nextPage);
    contentRef.current = next;
    setPage(nextPage);
    setLoading(true);
    setContent(next);
    setBaseline(next);
    setSection(null);
    setVersions([]);
    setActiveSection(nextPage === 'about' ? 'aboutIntro' : 'hero');
    setNotice('');
    setSectionActions(null);
    setPublishArmed(false);
    setVersionConflict(false);
    setPreviewSource('draft');
    setHydratedKey(null);
    setActiveBackup(null);
  };

  // Автосохранение черновика в localStorage при наличии несохранённых изменений
  useEffect(() => {
    if (!isHydrated || !isDirty) return undefined;
    const timer = window.setTimeout(() => {
      try {
        const backup: SiteContentBackup = {
          key: pageMeta.key,
          page,
          label: pageMeta.label,
          content,
          savedAt: Date.now(),
        };
        localStorage.setItem(siteContentBackupKey(pageMeta.key), JSON.stringify(backup));
      } catch {
        // quota exceeded or unavailable
      }
    }, 800);
    return () => window.clearTimeout(timer);
  }, [content, isDirty, isHydrated, page, pageMeta.key, pageMeta.label]);

  const update = (path: Array<string | number>, value: unknown) => {
    setContent((current) => setAtPath(current, path, value));
    setPublishArmed(false);
  };

  const convertHeroTitleToLines = () => {
    const lines: EditableContent['hero']['titleLines'] = [];
    const prefix = content.hero.titlePrefix.trim();
    const accent = content.hero.titleAccent.trim();
    // Строка заголовка вмещает до 180 знаков, а «Выделенная часть» — до 240
    // (DA-155). Раньше разделение проходило, а сервер молча отрезал конец
    // строки при сохранении. Теперь разделение останавливается, и текст
    // остаётся в двух полях, пока его не сократят.
    const tooLong = [['Основная часть', prefix], ['Выделенная часть', accent]].find(([, part]) => part.length > HERO_TITLE_LINE_MAX);
    if (tooLong) {
      setNotice(`«${tooLong[0]}» длиннее ${HERO_TITLE_LINE_MAX} знаков (сейчас ${tooLong[1].length}) — в одну строку заголовка она не поместится. Сократите её или разбейте на две части, потом разделите на строки.`);
      return;
    }
    if (prefix) lines.push({ text: prefix });
    if (accent) lines.push({ text: accent, tone: 'accent' });
    update(['hero', 'titleLines'], lines.length ? lines : [{ text: '' }]);
  };

  const restoreHeroTitleParts = () => {
    setContent((current) => {
      const next = clone(current);
      next.hero.titlePrefix = current.hero.titleLines
        .filter((line) => line.tone !== 'accent')
        .map((line) => line.text.trim())
        .filter(Boolean)
        .join(' ');
      next.hero.titleAccent = current.hero.titleLines
        .filter((line) => line.tone === 'accent')
        .map((line) => line.text.trim())
        .filter(Boolean)
        .join(' ');
      next.hero.titleLines = [];
      return next;
    });
    setPublishArmed(false);
  };

  const save = async (action: 'save' | 'publish') => {
    if (!isHydrated) {
      setNotice('Сначала дождитесь загрузки сохранённой версии страницы.');
      return;
    }
    const savedContent = clone(content);
    const validationIssue = validateEditableContent(savedContent, page);
    if (validationIssue) {
      setActiveSection(validationIssue.section);
      setPublishArmed(false);
      setNotice(`Не сохранено: ${validationIssue.message}.`);
      return;
    }
    setLoading(true);
    setNotice(action === 'publish' ? 'Публикую…' : 'Сохраняю черновик…');
    try {
      const response = await fetch('/api/admin/site-sections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Password': password },
        credentials: 'same-origin',
        body: JSON.stringify({ action, key: pageMeta.key, label: pageMeta.label, content: serializeContent(page, savedContent),
          expectedVersion: savedVersion.current?.key === pageMeta.key ? savedVersion.current.version : undefined }),
      });
      const payload = await response.json().catch(() => null) as {
        success?: boolean;
        error?: string;
        code?: string;
        version?: number;
        content?: Record<string, unknown>;
        seoBuild?: { configured?: boolean; triggered?: boolean; error?: string };
      } | null;
      if (response.status === 409 && payload?.code === 'SITE_CONTENT_CONFLICT') {
        setVersionConflict(true);
        setPublishArmed(false);
        setNotice('В другой вкладке сохранена более свежая версия. Загрузите её, чтобы сверить правки.');
        return;
      }
      if (!response.ok || !payload?.success) throw new Error(payload?.error || `HTTP ${response.status}`);
      if (typeof payload.version === 'number' && savedVersion.current?.key === pageMeta.key) {
        savedVersion.current = { key: pageMeta.key, version: payload.version };
        const version = payload.version;
        const draft = payload.content ?? serializeContent(page, savedContent);
        const published = action === 'publish';
        setBaseline(mergeContent(editableDefaults(page), normalizeStored(page, draft)));
        setSection((current) => ({
          key: pageMeta.key,
          pagePath: pageMeta.path,
          label: pageMeta.label,
          draft,
          published: published ? draft : current?.published ?? {},
          publishedVersion: published ? version : current?.publishedVersion ?? null,
          publishedAt: current?.publishedAt,
          status: published ? 'published' : 'draft',
          version,
        }));
      }
      setPublishArmed(false);
      let savedNotice = 'Черновик сохранён. Публичная версия не изменилась.';
      if (action === 'publish') {
        const hook = payload.seoBuild;
        let nextState: PagesBuildState = { status: 'idle' };
        if (hook?.triggered) {
          nextState = { status: 'requested', pagePath: pageMeta.path };
          savedNotice = 'Опубликовано на сайте. Версии страниц для поисковиков обновятся сами — обычно за 2–3 минуты.';
        } else if (hook?.configured) {
          const error = hook.error || 'Не удалось запустить сборку';
          nextState = { status: 'error', error, pagePath: pageMeta.path };
          savedNotice = `Опубликовано на сайте — посетители уже видят новый текст. Поисковики увидят его после следующей сборки сайта: автоматическая пересборка не запустилась (${error}).`;
        } else {
          savedNotice = 'Опубликовано на сайте — посетители уже видят новый текст. Поисковики увидят его после следующей сборки сайта (автоматическая пересборка не настроена — Deploy Hook в Cloudflare).';
        }
        setBuildState(nextState);
        persistBuildState(nextState);
      }
      if (JSON.stringify(contentRef.current) !== JSON.stringify(savedContent)) {
        setNotice(`${savedNotice} Более новые изменения остались в редакторе.`);
      } else {
        // Убираем резервную копию, только если в ней ровно сохранённое (DA-93):
        // ключ общий для всех вкладок, и соседняя вкладка могла успеть
        // записать туда свои несохранённые правки.
        try {
          const backupKey = siteContentBackupKey(pageMeta.key);
          const stored = JSON.parse(localStorage.getItem(backupKey) || 'null') as { content?: unknown } | null;
          if (!stored || JSON.stringify(stored.content) === JSON.stringify(savedContent)) localStorage.removeItem(backupKey);
        } catch {
          // ignore
        }
        setActiveBackup(null);
        const refreshed = await load(true);
        if (refreshed) setNotice(savedNotice);
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Не удалось сохранить');
    } finally {
      setLoading(false);
    }
  };

  const restore = async (versionId: number) => {
    if (isDirty) {
      setNotice('Сначала сохраните или отмените текущие изменения — восстановление версии заменит черновик.');
      return;
    }
    const contentBeforeRestore = JSON.stringify(contentRef.current);
    setLoading(true);
    setNotice('Восстанавливаю версию в черновик…');
    try {
      const response = await fetch('/api/admin/site-sections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Password': password },
        credentials: 'same-origin',
        body: JSON.stringify({ action: 'restore', key: pageMeta.key, versionId,
          expectedVersion: savedVersion.current?.key === pageMeta.key ? savedVersion.current.version : undefined }),
      });
      const payload = await response.json().catch(() => null) as { success?: boolean; error?: string; code?: string; version?: number } | null;
      if (response.status === 409 && payload?.code === 'SITE_CONTENT_CONFLICT') {
        setVersionConflict(true);
        setNotice('В другой вкладке сохранена более свежая версия. Обновите редактор перед восстановлением из истории.');
        return;
      }
      if (!response.ok || !payload?.success) throw new Error(payload?.error || `HTTP ${response.status}`);
      if (typeof payload.version === 'number' && savedVersion.current?.key === pageMeta.key) {
        savedVersion.current = { key: pageMeta.key, version: payload.version };
      }
      if (JSON.stringify(contentRef.current) !== contentBeforeRestore) {
        setNotice('Версия восстановлена. Более новые изменения остались в редакторе.');
        return;
      }
      const refreshed = await load(true);
      if (refreshed) setNotice('Версия восстановлена в черновик. Проверьте её перед публикацией.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Не удалось восстановить версию');
    } finally {
      setLoading(false);
    }
  };

  const recoverVersionConflict = () => {
    if (!isDirty) {
      void load();
      return;
    }
    const backup = {
      key: pageMeta.key,
      page,
      label: pageMeta.label,
      content: clone(contentRef.current),
      savedAt: Date.now(),
    };
    try {
      localStorage.setItem(siteContentBackupKey(pageMeta.key), JSON.stringify(backup));
    } catch {
      // The snapshot is also passed in memory, including when storage is blocked.
    }
    void load(false, { base: baseline, backup });
  };

  const renderSectionActions = (value: EditorSection, index: number, surface = 'desktop') => {
    if (index < 2) return null;
    const isHidden = hiddenSections.includes(value);
    const key = `${surface}:${value}`;
    return (
      <Popover open={sectionActions === key} onOpenChange={(open) => setSectionActions(open ? key : null)}>
        <PopoverTrigger asChild>
          <button type="button" className={surface === 'mobile' ? 'admin-icon-button' : 'admin-block-nav__more'} aria-label={`Действия блока: ${SECTION_LABELS[value]}`} disabled={loading}>
            <MoreHorizontal aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent className="admin-block-actions" align={surface === 'mobile' ? 'end' : 'start'} side={surface === 'mobile' ? 'bottom' : 'right'} sideOffset={8} aria-label={`Действия блока: ${SECTION_LABELS[value]}`}>
          <p>{SECTION_LABELS[value]}</p>
          <button type="button" onClick={() => { toggleSectionVisibility(value); setSectionActions(null); }}>
            {isHidden ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}
            {isHidden ? 'Показать блок' : 'Скрыть блок'}
          </button>
          <button type="button" onClick={() => { moveSection(index, -1); setSectionActions(null); }} disabled={index <= 2}>
            <ArrowUp aria-hidden="true" /> Переместить выше
          </button>
          <button type="button" onClick={() => { moveSection(index, 1); setSectionActions(null); }} disabled={index >= availableSections.length - 1}>
            <ArrowDown aria-hidden="true" /> Переместить ниже
          </button>
        </PopoverContent>
      </Popover>
    );
  };

  const contentModeSwitch = (
    <div className="admin-segmented admin-content-mode" role="group" aria-label="Тип контента">
      <button type="button" aria-pressed={contentMode === 'pages'} onClick={() => { void switchContentMode('pages'); }}>Страницы</button>
      <button type="button" aria-pressed={contentMode === 'faq'} onClick={() => { void switchContentMode('faq'); }}>FAQ</button>
    </div>
  );

  if (contentMode === 'faq') return <div className="admin-stack admin-stack--lg">{contentModeSwitch}<AdminFaqControl password={password} onRegisterLeaveGuard={registerFaqGuard} /></div>;

  const renderTypography = (
    key: 'hero' | 'services' | 'cases' | 'cta' | 'testimonials' | 'contact',
    value: TypographySettings,
    variant: 'hero' | 'section' | 'cta' | 'contact',
    sample: string,
  ) => book && key !== 'contact' ? null : (
    <TypographyControls value={value} variant={variant} sample={sample} onChange={(next) => update([key, 'typography'], next)} />
  );

  return (
    <div className="admin-stack admin-stack--lg admin-content-control">
      {contentModeSwitch}
      <div className="admin-section-header">
        <div>
          <h2 className="admin-title">Редактор сайта</h2>
          <p className="admin-subtitle">Проверьте черновик на разных экранах перед публикацией.</p>
        </div>
        <a className="admin-button admin-button--secondary" href={pageMeta.path} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden="true" /> Открыть страницу</a>
      </div>

      <div className="admin-toolbar admin-content-toolbar">
        <AdminSelect label="Страница" value={page} disabled={loading} options={PAGES.map((item) => ({ value: item.value, label: item.label }))} onValueChange={(value) => { void switchPage(value as EditorPage); }} />
        <div className="admin-content-statuses">
          <span className={section?.status === 'published' ? 'admin-state admin-state--success' : 'admin-state admin-state--warning'}>
            {section?.status === 'published' ? <Check aria-hidden="true" /> : <Clock3 aria-hidden="true" />}
            {!isHydrated ? 'Загружаю сохранённую версию…' : section?.status === 'published' ? `На сайте · v${section.version}` : section ? `Черновик · v${section.version}` : 'Статическая версия'}
          </span>
          {isDirty ? (
            <span className="admin-state admin-state--warning">
              Не сохранено: {[...changedSections].map((value) => SECTION_LABELS[value]).concat(layoutChanged ? ['Порядок и видимость'] : []).join(', ')}
            </span>
          ) : <span className="admin-state">{isHydrated ? 'Нет локальных изменений' : 'Редактор пока недоступен'}</span>}
          {buildState.status === 'requested' && buildState.pagePath === pageMeta.path ? (
            <span
              className="admin-state"
              title={`Cloudflare принял запрос для ${buildState.pagePath}. Результат сборки проверяется в Cloudflare Pages.`}
            >
              Запрос сборки принят
            </span>
          ) : buildState.status === 'error' && buildState.pagePath === pageMeta.path ? (
            <span
              className="admin-state admin-state--danger"
              title={`Пересборка сайта не запустилась (Deploy Hook): ${buildState.error}`}
            >
              <AlertTriangle aria-hidden="true" />
              Сборка не запрошена
            </span>
          ) : null}
        </div>
        <button className="admin-button admin-button--secondary" type="button" onClick={() => void load()} disabled={loading || isDirty}><RefreshCw className={loading ? 'animate-spin' : ''} aria-hidden="true" /> Обновить</button>
        <button
          className="admin-button admin-button--secondary"
          type="button"
          onClick={() => setDiffOpen(true)}
          title="Визуальное сравнение текущих правок с сохранённой версией (Diff)"
        >
          <GitCompare aria-hidden="true" />
          <span>Сравнить версии</span>
          {changedSections.size > 0 && (
            <span className="ml-1 px-1.5 py-0.2 rounded-full text-xs font-semibold bg-amber-500/20 text-amber-300">
              {changedSections.size}
            </span>
          )}
        </button>
        {isDirty ? <button className="admin-button admin-button--quiet" type="button" onClick={() => { const next = editableDefaults(page); const restored = section?.draft ? mergeContent(next, normalizeStored(page, section.draft)) : next; setContent(restored); setBaseline(restored); try { localStorage.removeItem(siteContentBackupKey(pageMeta.key)); } catch {} setActiveBackup(null); setNotice('Несохранённые изменения отменены.'); }}>Отменить изменения</button> : null}
      </div>

      {activeBackup && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3" role="status">
          <div className="text-sm text-[var(--adm-fg)]/90">
            Найден локальный автосохранённый черновик страницы «{activeBackup.label}» от {new Date(activeBackup.savedAt).toLocaleString('ru-RU')}.
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              className="admin-button admin-button--primary admin-button--compact"
              onClick={() => {
                setContent(activeBackup.content);
                setActiveBackup(null);
                setDiffOpen(true);
                setNotice('Локальный черновик восстановлен в редакторе.');
              }}
            >
              Восстановить
            </button>
            <button
              type="button"
              className="admin-button admin-button--quiet admin-button--compact"
              onClick={() => {
                try {
                  localStorage.removeItem(siteContentBackupKey(pageMeta.key));
                } catch {}
                setActiveBackup(null);
                setNotice('Локальный черновик удалён.');
              }}
            >
              Удалить
            </button>
          </div>
        </div>
      )}

      {migration ? (
        <div className="admin-notice admin-notice--warning" role="status">
          Примените миграцию <code>{migration}</code> к production D1 — до неё тексты страниц негде хранить,
          сайт продолжает показывать версию из кода, а сохранение здесь работать не будет.
        </div>
      ) : null}
      {notice || versionConflict ? (
        <div className="admin-notice" role="status" aria-live="polite">
          <div className="flex flex-wrap items-center gap-3">
            <span>{notice}</span>
            {versionConflict ? (
              <button className="admin-button admin-button--secondary admin-button--compact" type="button" disabled={loading} onClick={recoverVersionConflict}>
                <RefreshCw aria-hidden="true" /> Загрузить свежую версию
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {!isHydrated ? (
        <section className="admin-card" aria-busy={loading}>
          {loading ? (
            <AdminSectionSkeleton tiles={2} rows={5} />
          ) : (
            <div className="admin-stack">
              <div>
                <h3 className="admin-card-title">Сохранённая версия не загрузилась</h3>
                <p className="admin-muted">Редактирование заблокировано, чтобы случайно не записать поверх базы стандартный текст страницы.</p>
              </div>
              <div><button className="admin-button admin-button--primary" type="button" onClick={() => void load()}><RefreshCw aria-hidden="true" /> Повторить загрузку</button></div>
            </div>
          )}
        </section>
      ) : <>
      <AdminContentPreview
        page={page}
        section={activeSection}
        content={previewSource === 'published' ? publishedContent : content}
        replayKey={replayKey}
        source={previewSource}
        onSourceChange={setPreviewSource}
        publishedVersion={section?.publishedVersion}
      />

      <div className="admin-content-layout">
        <section className="admin-card admin-content-editor">
          <div className="admin-editor-workspace">
            <nav className="admin-block-nav" aria-label="Порядок блоков страницы">
              <p className="admin-label">Порядок на странице</p>
              <div className="admin-block-search">
                <Search aria-hidden="true" />
                <input
                  id="admin-content-text-search"
                  name="contentTextSearch"
                  type="search"
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Найти текст на странице"
                  aria-label="Поиск по текстам страницы"
                />
              </div>
              {searchQuery.length >= 2 ? (
                <div className="admin-block-search__results">
                  {searchHits.length === 0 ? (
                    <p className="admin-meta">Ничего не нашлось на этой странице.</p>
                  ) : searchHits.map((hit) => (
                    <button key={hit.section} type="button" className="admin-block-search__hit" onClick={() => { selectSection(hit.section); setSearch(''); }}>
                      <strong>{SECTION_LABELS[hit.section]}</strong>
                      <span>{hit.snippet}</span>
                    </button>
                  ))}
                </div>
              ) : null}
              {availableSections.map((value, index) => {
                const isHidden = hiddenSections.includes(value);
                return (
                  <div
                    key={value}
                    className={`admin-block-nav__item${activeSection === value ? ' is-active' : ''}${isHidden ? ' is-hidden' : ''}`}
                  >
                    <button
                      type="button"
                      className="admin-block-nav__select"
                      aria-current={activeSection === value ? 'step' : undefined}
                      data-changed={changedSections.has(value) ? 'true' : undefined}
                      onClick={() => selectSection(value)}
                    >
                      <span className="admin-block-nav__number">
                        {value === 'seo' ? 'SEO' : String(index)}
                      </span>
                      <span className="admin-block-nav__copy">
                        <span className="admin-block-nav__label">
                          <strong>{SECTION_LABELS[value]}</strong>
                          {isHidden && (
                            <span className="admin-badge">Скрыт</span>
                          )}
                        </span>
                        <small>
                          {changedSections.has(value) ? 'Изменён, не сохранён' : sectionSummary(content, value, page)}
                        </small>
                      </span>
                    </button>

                    {renderSectionActions(value, index)}
                  </div>
                );
              })}
            </nav>
            <div className="admin-block-nav-mobile">
              <div className="flex items-end gap-2">
                <div className="min-w-0 flex-1">
                  <AdminSelect label="Редактируемый блок" value={activeSection} options={availableSections.map((value, index) => ({ value, label: value === 'seo' ? `SEO · ${SECTION_LABELS[value]}` : `${index}. ${SECTION_LABELS[value]}` }))} onValueChange={(value) => selectSection(value as EditorSection)} />
                </div>
                {renderSectionActions(activeSection, availableSections.indexOf(activeSection), 'mobile')}
              </div>
            </div>

            <fieldset ref={blockEditorRef} className="admin-block-editor admin-editor-fields" disabled={loading}>
              <div className="admin-block-editor__heading">
                <span>{activeSection === 'seo' ? 'SEO' : availableSections.indexOf(activeSection)}</span>
                <div><p className="admin-eyebrow">Редактируемый блок</p><h3>{SECTION_LABELS[activeSection]}</h3></div>
                {changedSections.has(activeSection) ? (
                  <button
                    type="button"
                    className="admin-button admin-button--quiet admin-button--compact"
                    onClick={() => revertSection(activeSection)}
                  >
                    <RotateCcw aria-hidden="true" /> Вернуть блок
                  </button>
                ) : null}
              </div>

              {activeSection === 'seo' ? <div className="admin-form-grid">
                <Field id="seo-title" label="SEO-заголовок" value={content.seo.title} maxLength={90} hint="Рекомендуемая длина — примерно 45–65 знаков." onChange={(value) => update(['seo', 'title'], value)} />
                <Field id="seo-description" label="SEO-описание" value={content.seo.description} multiline maxLength={220} hint="Рекомендуемая длина — примерно 120–170 знаков." onChange={(value) => update(['seo', 'description'], value)} />
                <div className="admin-notice admin-field--wide">Canonical URL, robots, Open Graph URL и техническая разметка защищены кодом. Здесь меняется только текст сниппета и его синхронизированная SEO-копия.</div>
              </div> : null}

              {isAboutSection(activeSection) && <AboutFields content={content} section={activeSection} update={update} />}

              {activeSection === 'hero' ? <div className="admin-stack admin-stack--lg">
                <div className="admin-form-grid">
                  {!book && <Field id="hero-badge" label="Бейдж" value={content.hero.badge} maxLength={120} onChange={(value) => update(['hero', 'badge'], value)} />}
                  {content.hero.titleLines.length === 0 ? <><Field id="hero-prefix" label="Основная часть заголовка" value={content.hero.titlePrefix} maxLength={180} onChange={(value) => update(['hero', 'titlePrefix'], value)} /><Field id="hero-accent" label="Выделенная часть" value={content.hero.titleAccent} maxLength={240} onChange={(value) => update(['hero', 'titleAccent'], value)} /></> : null}
                  <Field id="hero-primary" label="Основная кнопка" value={content.hero.primaryButton} maxLength={80} onChange={(value) => update(['hero', 'primaryButton'], value)} />
                  <Field id="hero-secondary" label="Вторая кнопка" value={content.hero.secondaryButton} maxLength={80} onChange={(value) => update(['hero', 'secondaryButton'], value)} />
                </div>
                {content.hero.titleLines.length === 0 ? (
                  <div className="admin-notice admin-stack">
                    <span><strong>Нужен точный перенос заголовка?</strong> Разделите его на отдельные строки и задайте стиль каждой строке. На мобильном и ПК порядок останется одинаковым.</span>
                    <div><button type="button" className="admin-button admin-button--secondary" onClick={convertHeroTitleToLines}><Plus aria-hidden="true" /> Разделить на строки</button></div>
                  </div>
                ) : (
                  <div className="admin-field admin-field--wide">
                    <div className="admin-label-row"><span className="admin-label">Строки заголовка</span><span className="admin-char-count">{content.hero.titleLines.length}/5</span></div>
                    <div className="admin-list-editor">
                      {content.hero.titleLines.map((line, index) => (
                        <div className="admin-list-editor__item" key={stableItemKey(line)}>
                          <OrderedItemHeader
                            label="Строка"
                            index={index}
                            count={content.hero.titleLines.length}
                            minItems={1}
                            onMove={(direction) => update(['hero', 'titleLines'], moveItem(content.hero.titleLines, index, direction))}
                            onDelete={() => update(['hero', 'titleLines'], content.hero.titleLines.filter((_, itemIndex) => itemIndex !== index))}
                          />
                          <div className="admin-inline-fields">
                            <Field id={`hero-line-${index}`} label="Текст" value={line.text} maxLength={180} onChange={(value) => update(['hero', 'titleLines', index, 'text'], value)} />
                            <AdminSelect label="Выделение" value={line.tone || 'default'} options={[{ value: 'default', label: 'Обычная' }, { value: 'accent', label: 'Акцент' }, { value: 'supporting', label: 'Поддерживающая' }]} onValueChange={(value) => update(['hero', 'titleLines', index, 'tone'], value === 'default' ? undefined : value)} />
                          </div>
                          {!paper && !book && <TitleLineStyleControls
                            line={line}
                            blockFont={content.hero.typography?.titleFont ?? 'auto'}
                            blockEffect={content.hero.titleAnimation?.effect ?? 'none'}
                            onChange={(patch) => update(['hero', 'titleLines', index], { ...line, ...patch })}
                          />}
                        </div>
                      ))}
                      <div className="admin-content-statuses">
                        <AddItemButton label="Добавить строку" count={content.hero.titleLines.length} maxItems={5} onAdd={() => update(['hero', 'titleLines'], [...content.hero.titleLines, { text: '' }])} />
                        <button type="button" className="admin-button admin-button--quiet" onClick={restoreHeroTitleParts}><RotateCcw aria-hidden="true" /> Вернуть две части</button>
                      </div>
                    </div>
                    <span className="admin-hint">При возврате обычного режима все строки без акцента объединятся в основную часть, строки с акцентом — в выделенную.</span>
                  </div>
                )}
                <StringListEditor label="Абзацы под заголовком" singular="Абзац" values={content.hero.paragraphs} maxItems={3} maxLength={900} onChange={(value) => update(['hero', 'paragraphs'], value)} />
                {!paper && !book && <>
                <div className="admin-field admin-field--wide">
                  <div className="admin-label-row"><span className="admin-label">Подтверждённые цифры</span><span className="admin-char-count">{content.hero.stats.length}/4</span></div>
                  <div className="admin-list-editor">
                    {content.hero.stats.map((stat, index) => (
                      <div className="admin-list-editor__item" key={stableItemKey(stat)}>
                        <OrderedItemHeader
                          label="Показатель"
                          index={index}
                          count={content.hero.stats.length}
                          onMove={(direction) => update(['hero', 'stats'], moveItem(content.hero.stats, index, direction))}
                          onDelete={() => update(['hero', 'stats'], content.hero.stats.filter((_, itemIndex) => itemIndex !== index))}
                        />
                        <div className="admin-stat-fields"><Field id={`hero-stat-value-${index}`} label="Значение" value={stat.value} maxLength={40} onChange={(value) => update(['hero', 'stats', index, 'value'], value)} /><Field id={`hero-stat-label-${index}`} label="Подпись" value={stat.label} maxLength={100} onChange={(value) => update(['hero', 'stats', index, 'label'], value)} /></div>
                      </div>
                    ))}
                    <AddItemButton label="Добавить показатель" count={content.hero.stats.length} maxItems={4} onAdd={() => update(['hero', 'stats'], [...content.hero.stats, { value: '', label: '' }])} />
                  </div>
                  <span className="admin-hint">Публикуйте только цифры, подтверждённые кейсом или&nbsp;рекламным&nbsp;кабинетом.</span>
                </div>
                <HeroEffectControls value={content.hero.titleAnimation} onReplay={() => setReplayKey((v) => v + 1)} onChange={(next) => update(['hero', 'titleAnimation'], next)} />
                </>}
                {page === 'consult' && content.hero.stats.length >= 3 && (
                  <div className="admin-form-grid">
                    <Field id="hero-price" label="Стоимость встречи" value={content.hero.stats[0].value} maxLength={40} onChange={value => update(['hero', 'stats', 0, 'value'], value)} />
                    <Field id="hero-time" label="Продолжительность встречи" value={content.hero.stats[0].label} maxLength={80} onChange={value => update(['hero', 'stats', 0, 'label'], value)} />
                    <Field id="hero-days" label="Срок плана" value={content.hero.stats[2].value} maxLength={40} onChange={value => update(['hero', 'stats', 2, 'value'], value)} />
                  </div>
                )}
                {renderTypography('hero', content.hero.typography, 'hero', content.hero.titleLines[0]?.text || content.hero.titlePrefix)}
              </div> : null}

              {activeSection === 'services' ? <div className="admin-stack admin-stack--lg">
                {book && <p className="admin-hint">Здесь меняется текст окна «Подробнее о работе». Под картотекой в предпросмотре показано раскрытое содержимое окна. Семь вкладок и иллюстрации заданы кодом.</p>}
                <div className="admin-form-grid">{page !== 'reels' && <Field id="services-badge" label="Бейдж" value={content.services.badge} maxLength={120} onChange={(value) => update(['services', 'badge'], value)} />}<Field id="services-prefix" label="Заголовок" value={content.services.titlePrefix} maxLength={180} onChange={(value) => update(['services', 'titlePrefix'], value)} /><Field id="services-accent" label="Акцент заголовка" value={content.services.titleAccent} maxLength={220} onChange={(value) => update(['services', 'titleAccent'], value)} />{page !== 'reels' && <Field id="services-description" label="Описание блока" value={content.services.description} multiline maxLength={900} onChange={(value) => update(['services', 'description'], value)} />}</div>
                <div className="admin-field admin-field--wide">
                  <div className="admin-label-row"><span className="admin-label">Карточки услуг</span><span className="admin-char-count">{content.services.cards.length}/8</span></div>
                  <div className="admin-list-editor">
                    {content.services.cards.map((card, index) => (
                      <div key={stableItemKey(card)}>
                        <OrderedItemHeader
                          label="Карточка"
                          index={index}
                          count={content.services.cards.length}
                          minItems={1}
                          onMove={(direction) => update(['services', 'cards'], moveItem(content.services.cards, index, direction))}
                          onDelete={() => update(['services', 'cards'], content.services.cards.filter((_, itemIndex) => itemIndex !== index))}
                        />
                        <AdminDisclosure
                          initialOpen={index === 0}
                          summary={<><span>{card.title || 'Новая карточка услуги'}</span><ChevronRight aria-hidden="true" /></>}
                        >
                          <div className="admin-form-grid"><Field id={`service-title-${index}`} label="Название" value={card.title} maxLength={160} onChange={(value) => update(['services', 'cards', index, 'title'], value)} /><Field id={`service-description-${index}`} label="Описание" value={card.description} multiline maxLength={700} onChange={(value) => update(['services', 'cards', index, 'description'], value)} />{page !== 'reels' && <StringListEditor label="Что входит" singular="Пункт" values={card.features} maxItems={8} maxLength={120} onChange={(value) => update(['services', 'cards', index, 'features'], value)} />}</div>
                        </AdminDisclosure>
                      </div>
                    ))}
                    <AddItemButton label="Добавить карточку" count={content.services.cards.length} maxItems={8} onAdd={() => update(['services', 'cards'], [...content.services.cards, { title: '', description: '', features: page === 'reels' ? [] : [''], visualSlot: content.services.cards.length % editableDefaults(page).services.cards.length }])} />
                  </div>
                </div>

                {page !== 'reels' && <div className="admin-field admin-field--wide">
                  <div className="admin-label-row">
                    <span className="admin-label">Разбор «{content.services.detailed.title || 'Как я работаю'}»</span>
                    <span className="admin-char-count">{content.services.detailed.sections.length}/8</span>
                  </div>
                  <span className="admin-hint">Всплывающее окно по кнопке под карточками услуг. Самый длинный текст страницы — раньше правился только в коде.</span>
                  <div className="admin-form-grid">
                    <Field id="services-detailed-title" label="Заголовок окна" value={content.services.detailed.title} maxLength={160} onChange={(value) => update(['services', 'detailed', 'title'], value)} />
                    <Field id="services-detailed-button" label="Кнопка внизу окна" value={content.services.detailed.button} maxLength={80} onChange={(value) => update(['services', 'detailed', 'button'], value)} />
                  </div>
                  <div className="admin-list-editor">
                    {content.services.detailed.sections.map((item, index) => (
                      <div key={stableItemKey(item)}>
                        <OrderedItemHeader
                          label="Раздел"
                          index={index}
                          count={content.services.detailed.sections.length}
                          onMove={(direction) => update(['services', 'detailed', 'sections'], moveItem(content.services.detailed.sections, index, direction))}
                          onDelete={() => update(['services', 'detailed', 'sections'], content.services.detailed.sections.filter((_, itemIndex) => itemIndex !== index))}
                        />
                        <AdminDisclosure
                          initialOpen={index === 0}
                          summary={<><span>{item.title || 'Новый раздел'}</span><ChevronRight aria-hidden="true" /></>}
                        >
                          <div className="admin-form-grid">
                            <Field id={`detailed-title-${index}`} label="Заголовок раздела" value={item.title} maxLength={200} onChange={(value) => update(['services', 'detailed', 'sections', index, 'title'], value)} />
                            <Field
                              id={`detailed-text-${index}`}
                              label="Текст раздела"
                              value={item.text}
                              multiline
                              rows={10}
                              maxLength={2500}
                              hint="Пустая строка разделяет абзацы. Строка, начинающаяся с «•», выводится пунктом списка."
                              onChange={(value) => update(['services', 'detailed', 'sections', index, 'text'], value)}
                            />
                          </div>
                        </AdminDisclosure>
                      </div>
                    ))}
                    <AddItemButton
                      label="Добавить раздел"
                      count={content.services.detailed.sections.length}
                      maxItems={8}
                      onAdd={() => update(['services', 'detailed', 'sections'], [...content.services.detailed.sections, {
                        title: '',
                        text: '',
                        visualSlot: content.services.detailed.sections.length % Math.max(1, editableDefaults(page).services.detailed.sections.length),
                      }])}
                    />
                  </div>
                  <span className="admin-hint">Значок слева от заголовка закреплён за позицией раздела и меняется вместе с порядком.</span>
                </div>}
                {renderTypography('services', content.services.typography, 'section', `${content.services.titlePrefix} ${content.services.titleAccent}`.trim())}
              </div> : null}

              {activeSection === 'cases' ? <div className="admin-stack admin-stack--lg">
                <div className="admin-form-grid">{!book && <Field id="cases-badge" label="Бейдж" value={content.cases.badge} maxLength={120} onChange={(value) => update(['cases', 'badge'], value)} />}<Field id="cases-prefix" label="Заголовок" value={content.cases.titlePrefix} maxLength={180} onChange={(value) => update(['cases', 'titlePrefix'], value)} /><Field id="cases-accent" label="Акцент заголовка" value={content.cases.titleAccent} maxLength={220} onChange={(value) => update(['cases', 'titleAccent'], value)} />{!book && <Field id="cases-description" label="Описание блока" value={content.cases.description} multiline maxLength={900} onChange={(value) => update(['cases', 'description'], value)} />}</div>
                <div className="admin-field admin-field--wide">
                  <div className="admin-label-row"><span className="admin-label">Карточки кейсов</span><span className="admin-char-count">{Math.min(content.cases.items.length, caseCount)}/{caseCount}</span></div>
                  <span className="admin-hint">{book ? "Вкладки идут в порядке разделов — консьерж-сервис, интернет-магазин, онлайн-обучение. У каждой своя иллюстрация, ссылка и один видимый показатель." : "Все четыре карточки раскрыты сразу. Порядок можно менять стрелками."}</span>
                  <div className="admin-list-editor">
                    {content.cases.items.slice(0, caseCount).map((item, index) => (
                      <div key={stableItemKey(item)}>
                        {!book && <OrderedItemHeader
                          label="Карточка"
                          index={index}
                          count={content.cases.items.length}
                          minItems={4}
                          onMove={(direction) => update(['cases', 'items'], moveItem(content.cases.items, index, direction))}
                          onDelete={() => update(['cases', 'items'], content.cases.items.filter((_, itemIndex) => itemIndex !== index))}
                        />}
                        <AdminDisclosure
                          initialOpen
                          summary={<><span>{item.title || 'Новая карточка кейса'}</span><ChevronRight aria-hidden="true" /></>}
                        >
                          <div className="admin-form-grid">
                            <Field id={`case-title-${index}`} label="Название" value={item.title} maxLength={180} onChange={(value) => update(['cases', 'items', index, 'title'], value)} />
                            <Field id={`case-category-${index}`} label="Категория" value={item.category} maxLength={100} onChange={(value) => update(['cases', 'items', index, 'category'], value)} />
                            <Field id={`case-description-${index}`} label="Описание" value={item.description} multiline maxLength={700} onChange={(value) => update(['cases', 'items', index, 'description'], value)} />
                            <div className="admin-field admin-field--wide">
                              <div className="admin-label-row"><span className="admin-label">Цифры карточки</span>{!book && <span className="admin-char-count">{item.stats.length}/6</span>}</div>
                              <div className="admin-list-editor">
                                {item.stats.map((stat, statIndex) => book && statIndex !== (item.stats[bookCaseStatIndex(index)] ? bookCaseStatIndex(index) : 0) ? null : (
                                  <div className="admin-list-editor__item" key={stableItemKey(stat)}>
                                    {!book && <OrderedItemHeader
                                      label="Показатель"
                                      index={statIndex}
                                      count={item.stats.length}
                                      onMove={(direction) => update(['cases', 'items', index, 'stats'], moveItem(item.stats, statIndex, direction))}
                                      onDelete={() => update(['cases', 'items', index, 'stats'], item.stats.filter((_, itemIndex) => itemIndex !== statIndex))}
                                    />}
                                    <div className="admin-stat-fields"><Field id={`case-${index}-stat-${statIndex}-value`} label="Значение" value={stat.value} maxLength={60} onChange={(value) => update(['cases', 'items', index, 'stats', statIndex, 'value'], value)} /><Field id={`case-${index}-stat-${statIndex}-label`} label="Подпись" value={stat.label} maxLength={100} onChange={(value) => update(['cases', 'items', index, 'stats', statIndex, 'label'], value)} /></div>
                                  </div>
                                ))}
                                <AddItemButton label="Добавить показатель" count={item.stats.length} maxItems={book ? 1 : 6} onAdd={() => update(['cases', 'items', index, 'stats'], [...item.stats, { value: '', label: '' }])} />
                              </div>
                            </div>
                          </div>
                        </AdminDisclosure>
                      </div>
                    ))}
                    {content.cases.items.length < caseCount ? (
                      <AddItemButton
                        label="Добавить недостающую карточку"
                        count={content.cases.items.length}
                        maxItems={caseCount}
                        onAdd={() => {
                          const sourceItems = editableDefaults(page).cases.items;
                          const visualSlot = sourceItems.findIndex((_, slot) => (
                            !content.cases.items.some((item) => item.visualSlot === slot)
                          ));
                          update(['cases', 'items'], [...content.cases.items, {
                            title: '',
                            category: '',
                            description: '',
                            stats: [],
                            visualSlot: visualSlot >= 0 ? visualSlot : content.cases.items.length % (sourceItems.length || 4),
                          }]);
                        }}
                      />
                    ) : null}
                  </div>
                </div>
                {renderTypography('cases', content.cases.typography, 'section', `${content.cases.titlePrefix} ${content.cases.titleAccent}`.trim())}
              </div> : null}

              {activeSection === 'cta' ? <div className="admin-stack admin-stack--lg">{book && <p className="admin-hint">Это приглашение под примером «Google + Meta». Оно видно при включённой форме. Скрытие блока CTA убирает все главы услуг после кейсов.</p>}<div className="admin-form-grid">{!book && page !== 'reels' && <Field id="cta-badge" label="Бейдж" value={content.cta.badge} maxLength={120} onChange={(value) => update(['cta', 'badge'], value)} />}<Field id="cta-title" label="Заголовок" value={content.cta.title} maxLength={260} onChange={(value) => update(['cta', 'title'], value)} />{page !== 'reels' && <Field id="cta-description" label="Описание" value={content.cta.description} multiline maxLength={900} onChange={(value) => update(['cta', 'description'], value)} />}<Field id="cta-button" label="Кнопка" value={content.cta.button} maxLength={80} onChange={(value) => update(['cta', 'button'], value)} /></div>{renderTypography('cta', content.cta.typography, 'cta', content.cta.title)}</div> : null}

              {activeSection === 'testimonials' && content.testimonials ? <div className="admin-stack admin-stack--lg">
                <div className="admin-form-grid"><Field id="testimonials-badge" label="Бейдж" value={content.testimonials.badge} maxLength={120} onChange={(value) => update(['testimonials', 'badge'], value)} /><Field id="testimonials-prefix" label="Заголовок" value={content.testimonials.titlePrefix} maxLength={180} onChange={(value) => update(['testimonials', 'titlePrefix'], value)} /><Field id="testimonials-accent" label="Акцент заголовка" value={content.testimonials.titleAccent} maxLength={220} onChange={(value) => update(['testimonials', 'titleAccent'], value)} />{!book && <Field id="testimonials-description" label="Описание" value={content.testimonials.description} multiline maxLength={900} onChange={(value) => update(['testimonials', 'description'], value)} />}</div>
                <div className="admin-field admin-field--wide">
                  <div className="admin-label-row"><span className="admin-label">Цифры доверия</span><span className="admin-char-count">{content.testimonials.stats.length}/6</span></div>
                  <div className="admin-list-editor">
                    {content.testimonials.stats.map((stat, index) => (
                      <div className="admin-list-editor__item" key={stableItemKey(stat)}>
                        <OrderedItemHeader
                          label="Показатель"
                          index={index}
                          count={content.testimonials!.stats.length}
                          onMove={(direction) => update(['testimonials', 'stats'], moveItem(content.testimonials!.stats, index, direction))}
                          onDelete={() => update(['testimonials', 'stats'], content.testimonials!.stats.filter((_, itemIndex) => itemIndex !== index))}
                        />
                        <div className="admin-stat-fields"><Field id={`trust-value-${index}`} label="Значение" value={stat.value} maxLength={60} onChange={(value) => update(['testimonials', 'stats', index, 'value'], value)} /><Field id={`trust-label-${index}`} label="Подпись" value={stat.label} maxLength={120} onChange={(value) => update(['testimonials', 'stats', index, 'label'], value)} /></div>
                      </div>
                    ))}
                    <AddItemButton label="Добавить показатель" count={content.testimonials.stats.length} maxItems={6} onAdd={() => update(['testimonials', 'stats'], [...content.testimonials!.stats, { value: '', label: '' }])} />
                  </div>
                  <span className="admin-hint">Оставляйте только те цифры, которые сможете подтвердить данными или кейсом.</span>
                </div>

                <div className="admin-field admin-field--wide">
                  <div className="admin-label-row">
                    <span className="admin-label">Карточки отзывов</span>
                    <span className="admin-char-count">{content.testimonials.items.length}/40</span>
                  </div>
                  <span className="admin-hint">Порядок здесь — это порядок в карусели на сайте. Инициалы в кружке считаются из имени автоматически.</span>
                  <div className="admin-list-editor">
                    {content.testimonials.items.map((item, index) => (
                      <div key={stableItemKey(item)}>
                        <OrderedItemHeader
                          label="Отзыв"
                          index={index}
                          count={content.testimonials.items.length}
                          minItems={1}
                          onMove={(direction) => update(['testimonials', 'items'], moveItem(content.testimonials.items, index, direction))}
                          onDelete={() => update(['testimonials', 'items'], content.testimonials.items.filter((_, itemIndex) => itemIndex !== index))}
                        />
                        <AdminDisclosure
                          initialOpen={index === 0}
                          summary={<>
                            <span>{item.name || 'Новый отзыв'}{item.company ? ` · ${item.company}` : ''}</span>
                            <ChevronRight aria-hidden="true" />
                          </>}
                        >
                          <div className="admin-form-grid">
                            <Field id={`review-name-${index}`} label="Имя" value={item.name} maxLength={80} onChange={(value) => update(['testimonials', 'items', index, 'name'], value)} />
                            <Field id={`review-company-${index}`} label="Компания" value={item.company} maxLength={120} hint="Показывается плашкой над текстом отзыва." onChange={(value) => update(['testimonials', 'items', index, 'company'], value)} />
                            <Field id={`review-position-${index}`} label="Должность" value={item.position} maxLength={120} onChange={(value) => update(['testimonials', 'items', index, 'position'], value)} />
                            <Field id={`review-text-${index}`} label="Текст отзыва" value={item.text} multiline rows={5} maxLength={900} onChange={(value) => update(['testimonials', 'items', index, 'text'], value)} />
                          </div>
                        </AdminDisclosure>
                      </div>
                    ))}
                    <AddItemButton
                      label="Добавить отзыв"
                      count={content.testimonials.items.length}
                      maxItems={40}
                      onAdd={() => update(['testimonials', 'items'], [...content.testimonials.items, { name: '', company: '', position: '', text: '' }])}
                    />
                  </div>
                </div>
                {renderTypography('testimonials', content.testimonials.typography, 'section', `${content.testimonials.titlePrefix} ${content.testimonials.titleAccent}`.trim())}
              </div> : null}

              {activeSection === 'contact' ? <div className="admin-stack admin-stack--lg">
                <div className="admin-form-grid"><Field id="contact-badge" label="Бейдж" value={content.contact.badge} maxLength={120} onChange={(value) => update(['contact', 'badge'], value)} /><Field id="contact-prefix" label="Заголовок" value={content.contact.titlePrefix} maxLength={180} onChange={(value) => update(['contact', 'titlePrefix'], value)} /><Field id="contact-accent" label="Акцент заголовка" value={content.contact.titleAccent} maxLength={220} onChange={(value) => update(['contact', 'titleAccent'], value)} /><Field id="contact-description" label="Описание" value={content.contact.description} multiline maxLength={900} onChange={(value) => update(['contact', 'description'], value)} /></div>
                {page === 'home' ? (
                  <div className="admin-field admin-field--wide">
                    <div className="admin-label-row"><span className="admin-label">Преимущества рядом с формой</span><span className="admin-char-count">{content.contact.benefits.length}/6</span></div>
                    <div className="admin-list-editor">
                      {content.contact.benefits.map((item, index) => (
                        <div className="admin-list-editor__item" key={stableItemKey(item)}>
                          <OrderedItemHeader
                            label="Преимущество"
                            index={index}
                            count={content.contact.benefits.length}
                            minItems={1}
                            onMove={(direction) => update(['contact', 'benefits'], moveItem(content.contact.benefits, index, direction))}
                            onDelete={() => update(['contact', 'benefits'], content.contact.benefits.filter((_, itemIndex) => itemIndex !== index))}
                          />
                          <div className="admin-form-grid"><Field id={`benefit-title-${index}`} label="Заголовок" value={item.title} maxLength={160} onChange={(value) => update(['contact', 'benefits', index, 'title'], value)} /><Field id={`benefit-description-${index}`} label="Описание" value={item.description} multiline maxLength={400} onChange={(value) => update(['contact', 'benefits', index, 'description'], value)} /></div>
                        </div>
                      ))}
                      <AddItemButton label="Добавить преимущество" count={content.contact.benefits.length} maxItems={6} onAdd={() => update(['contact', 'benefits'], [...content.contact.benefits, { title: '', description: '' }])} />
                    </div>
                  </div>
                ) : <StringListEditor label="Что обсудим" singular="Пункт" values={content.contact.bullets} maxItems={8} maxLength={180} onChange={(value) => update(['contact', 'bullets'], value)} />}
                {renderTypography('contact', content.contact.typography, 'contact', `${content.contact.titlePrefix} ${content.contact.titleAccent}`.trim())}
              </div> : null}
              <div className="admin-sticky-actions">
                {!publishArmed ? <button type="button" className="admin-button admin-button--secondary" disabled={loading || !isDirty} onClick={() => void save('save')}><Save aria-hidden="true" /><span className="admin-action-label--desktop">Сохранить черновик</span><span className="admin-action-label--mobile">Черновик</span></button> : null}
                {!publishArmed ? <button type="button" className="admin-button admin-button--primary" disabled={loading || !canPublish} onClick={() => setPublishArmed(true)}><Send aria-hidden="true" /> Опубликовать</button> : <div className="admin-confirm-inline" role="alert"><span>{isDirty ? 'Опубликовать изменения' : 'Опубликовать сохранённый черновик'} на {pageMeta.path}?</span><button type="button" className="admin-button admin-button--primary" disabled={loading} onClick={() => void save('publish')}>Да, опубликовать</button><button type="button" className="admin-button admin-button--quiet" disabled={loading} onClick={() => setPublishArmed(false)}>Отмена</button></div>}
              </div>
            </fieldset>
          </div>
        </section>

        <aside className="admin-stack admin-content-aside">
          <section className="admin-card"><div className="admin-section-header admin-section-header--compact"><div><p className="admin-eyebrow">История</p><h3 className="admin-card-title">Последние версии</h3></div></div>{versions.length === 0 ? <p className="admin-muted">Версии появятся после первого сохранения.</p> : <div className="admin-version-list">{versions.map((version) => <div key={version.id}><div><strong>{version.source === 'published' ? 'Публикация' : 'Черновик'}</strong><span>{formatAdminTimestamp(version.created_at)}</span></div><button type="button" className="admin-icon-button" title="Восстановить в черновик" aria-label="Восстановить эту версию в черновик" disabled={loading || isDirty} onClick={() => void restore(version.id)}><RotateCcw aria-hidden="true" /></button></div>)}</div>}</section>
          <div className="admin-notice admin-notice--warning">Опубликованный текст посетители видят сразу или в течение пары минут. Версии страниц для поисковиков обновляются при сборке сайта — админка запускает её сама, если в Cloudflare настроен Deploy Hook.</div>
        </aside>
      </div>
      </>}
      <AdminContentDiffModal
        isOpen={diffOpen}
        onClose={() => setDiffOpen(false)}
        pageLabel={pageMeta.label}
        page={page}
        content={content}
        baseline={baseline}
        changedSections={changedSections}
        onRevertSection={revertSection}
      />
    </div>
  );
}
