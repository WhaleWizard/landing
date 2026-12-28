import { restoreCareerStat } from '../../shared/career.mjs';
import { CONTENT_BODY_FONTS, CONTENT_TITLE_FONTS } from './content-font-ids';
import { normalizeLandingSections } from '../../src/app/data/landingLayout';

export const SERVICE_CONTENT_KEYS = [
  'service:meta-ads',
  'service:meta-apps',
  'service:online-schools',
  'service:reels',
  'service:google-ads',
  'service:consult',
] as const;

export const FAQ_CONTENT_KEY = 'site:faq' as const;
export const HOME_CONTENT_KEY = 'site:home' as const;
export const ABOUT_CONTENT_KEY = 'site:about' as const;
export const SITE_CONTENT_KEYS = [...SERVICE_CONTENT_KEYS, HOME_CONTENT_KEY, FAQ_CONTENT_KEY, ABOUT_CONTENT_KEY] as const;

export type ServiceContentKey = typeof SERVICE_CONTENT_KEYS[number];
export type SiteContentKey = typeof SITE_CONTENT_KEYS[number];

type UnknownRecord = Record<string, unknown>;

/**
 * One Meta Ads block used to describe common advertising problems in the slot
 * that is now occupied by real case studies. Stored snapshots of that exact
 * source block must yield to the current source-backed cases. Keep the full
 * text fingerprint here: matching only the three headings can erase a newer
 * CMS block that deliberately kept the old heading.
 */
const LEGACY_META_ADS_CASES = {
  badge: 'С чем чаще всего приходят',
  titlePrefix: 'Где теряется результат',
  titleAccent: 'в Meta Ads',
  description: 'Лиды могут быть дорогими, не доходить до продаж, расходиться с аналитикой или перестать расти в объёме. Для каждой причины нужна своя проверка — универсальной «оптимизации кабинета» здесь нет.',
  items: [
    {
      title: 'Лиды есть, продаж мало',
      category: 'Услуги и B2B',
      description: 'Возвращаем из CRM статусы квалификации и продажи, чтобы видеть не только CPL, но и стоимость клиента.',
      stats: [
        { label: 'Заявка', value: 'CPL' },
        { label: 'Качество', value: 'CRM' },
        { label: 'Клиент', value: 'CAC' },
      ],
    },
    {
      title: 'Лиды слишком дорогие',
      category: 'Лидогенерация',
      description: 'Проверяем оффер, креатив, форму и посадочную по цепочке, чтобы понять, где именно теряется конверсия.',
      stats: [
        { label: 'Объявление', value: 'CTR' },
        { label: 'Страница', value: 'CR' },
        { label: 'Заявка', value: 'CPL' },
      ],
    },
    {
      title: 'Продажи есть, экономика не сходится',
      category: 'E-commerce',
      description: 'Проверяем Purchase, сумму покупки, CAPI, каталог и маржу. Оптимизируем кампании по продажам или выручке, когда данных уже достаточно.',
      stats: [
        { label: 'Покупка', value: 'CPA' },
        { label: 'Выручка', value: 'ROAS' },
        { label: 'Экономика', value: 'Маржа' },
      ],
    },
    {
      title: 'Кампании упёрлись в объём',
      category: 'Масштабирование',
      description: 'Добавляем новые креативные направления и увеличиваем бюджет поэтапно — с контролем цены и качества результата.',
      stats: [
        { label: 'Расход', value: 'Бюджет' },
        { label: 'Результат', value: 'CPA' },
        { label: 'Показы', value: 'Частота' },
      ],
    },
  ],
} as const;

const LEGACY_DEFAULT_TYPOGRAPHY: Readonly<Record<string, unknown>> = {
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
};

function isUnchangedLegacyTypography(value: unknown): boolean {
  if (value === undefined) return true;
  const typography = object(value);
  const entries = Object.entries(typography);
  return entries.length > 0 && entries.every(([key, current]) => (
    Object.prototype.hasOwnProperty.call(LEGACY_DEFAULT_TYPOGRAPHY, key)
    && LEGACY_DEFAULT_TYPOGRAPHY[key] === current
  ));
}

function isExactLegacyMetaAdsCases(value: unknown): boolean {
  const source = object(value);
  if (
    source.badge !== LEGACY_META_ADS_CASES.badge
    || source.titlePrefix !== LEGACY_META_ADS_CASES.titlePrefix
    || source.titleAccent !== LEGACY_META_ADS_CASES.titleAccent
    || source.description !== LEGACY_META_ADS_CASES.description
    || !isUnchangedLegacyTypography(source.typography)
    || !Array.isArray(source.items)
    || source.items.length !== LEGACY_META_ADS_CASES.items.length
  ) {
    return false;
  }

  const sourceItems = Array.isArray(source.items) ? source.items : [];
  return LEGACY_META_ADS_CASES.items.every((expected, index) => {
    const item = object(sourceItems[index]);
    if (
      item.title !== expected.title
      || item.category !== expected.category
      || item.description !== expected.description
      || (item.visualSlot !== undefined && item.visualSlot !== index)
      || !Array.isArray(item.stats)
      || item.stats.length !== expected.stats.length
    ) {
      return false;
    }
    return expected.stats.every((expectedStat, statIndex) => {
      const stats = Array.isArray(item.stats) ? item.stats : [];
      const stat = object(stats[statIndex]);
      return stat.label === expectedStat.label && stat.value === expectedStat.value;
    });
  });
}

/**
 * Отдельные поля, сохранённые в D1 из прежней версии исходника.
 *
 * Админка сохраняет раздел целиком, поэтому в базу попадают и те строки,
 * которых владелец не касался. Пока там лежит точная копия старого значения,
 * она перекрывает новый текст в коде — правка SEO молча не доезжает до сайта.
 *
 * Совпадение проверяется побайтно и только на чтении: отредактированный
 * владельцем текст под это условие не подпадает и остаётся на месте.
 */
const SUPERSEDED_STORED_FIELDS: Partial<Record<
  SiteContentKey,
  ReadonlyArray<readonly [section: string, field: string, superseded: string]>
>> = {
  'service:meta-ads': [
    ['seo', 'title', 'Настройка Meta Ads для заявок и продаж'],
    ['seo', 'title', 'Таргетолог Meta Ads: настройка рекламы в Instagram и Facebook'],
    ['seo', 'title', 'Таргетолог Meta Ads: настройка таргетированной рекламы в Instagram и Facebook'],
    ['seo', 'description', 'Запуск и ведение рекламы в Facebook и Instagram: оффер, креативы, Meta Pixel, Conversions API и передача статусов лидов из CRM.'],
    ['seo', 'description', 'Настройка и ведение таргетированной рекламы в Instagram и Facebook под заявки и продажи, а не клики: оффер, креативы, Pixel и Conversions API, статусы лидов из CRM. Удалённо, по всему миру.'],
    ['hero', 'badge', 'Meta Ads для заявок и продаж'],
    ['cases', 'description', 'Четыре опубликованных кейса из разных ниш. В карточках — фактические показатели проектов; названия клиентов скрыты по условиям NDA.'],
  ],
  'service:meta-apps': [
    ['seo', 'title', 'Реклама мобильных приложений в Meta Ads'],
    ['seo', 'title', 'Продвижение мобильных приложений в Meta Ads: реклама в Instagram и Facebook'],
    ['seo', 'description', 'Продвижение iOS и Android приложений в Meta Ads под ключ: окупаемые установки, регистрации, покупки и подписки. Настройка Meta SDK, MMP (AppsFlyer, Adjust) и Conversions API. Креативы под Reels и Stories.'],
    ['seo', 'description', 'Продвижение iOS- и Android-приложений: события после установки, Meta SDK, MMP, Conversions API, креативы и оптимизация по целевому действию.'],
    ['hero', 'badge', 'Meta Ads для iOS и Android'],
  ],
};

function dropSupersededStoredFields(key: SiteContentKey, value: UnknownRecord): UnknownRecord {
  const fields = SUPERSEDED_STORED_FIELDS[key];
  if (!fields) return value;

  let result = value;
  for (const [section, field, superseded] of fields) {
    const block = result[section];
    if (!block || typeof block !== 'object' || Array.isArray(block)) continue;
    const current = block as UnknownRecord;
    if (current[field] !== superseded) continue;

    const { [field]: _superseded, ...rest } = current;
    result = { ...result };
    // Пустой раздел убирается целиком: `{ seo: {} }` в слиянии ведёт себя не
    // так, как его отсутствие, и мешает исходнику подставить свой текст.
    if (Object.keys(rest).length > 0) result[section] = rest;
    else delete result[section];
  }
  return result;
}

/**
 * Applies compatibility only to JSON read from D1/version history. POST input
 * still goes through sanitizeSiteContent unchanged, so a newly submitted block
 * can never disappear merely because it resembles an older source version.
 */
function isLegacyAccidentalMetaAdsHeroFonts(lines: unknown[]): boolean {
  if (!Array.isArray(lines) || lines.length !== 2) return false;
  const line0 = object(lines[0]);
  const line1 = object(lines[1]);
  return line0.text === 'Реклама в Meta:'
    && line0.font === 'inter'
    && !line0.effect
    && line1.text === 'привожу клиентов, а не просто лиды'
    && line1.font === 'pangolin'
    && !line1.effect;
}

function applyStoredSiteContentCompatibility(
  key: SiteContentKey,
  value: UnknownRecord,
): UnknownRecord {
  let current = restoreCareerStat(dropSupersededStoredFields(key, value));
  if (key === 'service:meta-ads' && current.hero && typeof current.hero === 'object' && !Array.isArray(current.hero)) {
    const hero = current.hero as UnknownRecord;
    if (Array.isArray(hero.titleLines) && isLegacyAccidentalMetaAdsHeroFonts(hero.titleLines)) {
      const titleLines = hero.titleLines.map((line) => {
        if (line && typeof line === 'object' && !Array.isArray(line)) {
          const row = line as UnknownRecord;
          if (
            (row.text === 'Реклама в Meta:' && row.font === 'inter')
            || (row.text === 'привожу клиентов, а не просто лиды' && row.font === 'pangolin')
          ) {
            const { font: _font, ...rest } = row;
            return rest;
          }
          return row;
        }
        return line;
      });
      current = { ...current, hero: { ...hero, titleLines } };
    }
  }
  if (key !== 'service:meta-ads' || !isExactLegacyMetaAdsCases(current.cases)) return current;
  const { cases: _legacyCases, ...withoutCases } = current;
  return withoutCases;
}

export function isServiceContentKey(value: string): value is ServiceContentKey {
  return (SERVICE_CONTENT_KEYS as readonly string[]).includes(value);
}

export function isSiteContentKey(value: string): value is SiteContentKey {
  return (SITE_CONTENT_KEYS as readonly string[]).includes(value);
}

function object(value: unknown): UnknownRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as UnknownRecord : {};
}

function text(value: unknown, max = 500): string | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value
    .replace(/<[^>]*>/g, '')
    .replace(/[<>]/g, '')
    .replace(/\r\n/g, '\n')
    .trim()
    .slice(0, max);
  return normalized || undefined;
}

function texts(value: unknown, count: number, max = 500): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const result = value.slice(0, count).map((item) => text(item, max)).filter((item): item is string => Boolean(item));
  return result.length ? result : undefined;
}

function assignText(target: UnknownRecord, source: UnknownRecord, key: string, max?: number): void {
  const value = text(source[key], max);
  if (value !== undefined) target[key] = value;
}

function sanitizeSeo(value: unknown): UnknownRecord | undefined {
  const source = object(value);
  const target: UnknownRecord = {};
  assignText(target, source, 'title', 90);
  assignText(target, source, 'description', 220);
  return Object.keys(target).length ? target : undefined;
}

function sanitizeTypography(value: unknown): UnknownRecord | undefined {
  const source = object(value);
  const sizePresets = new Set(['compact', 'standard', 'large']);
  const titleFonts = CONTENT_TITLE_FONTS;
  const bodyFonts = CONTENT_BODY_FONTS;
  const target: UnknownRecord = {};
  for (const key of ['titleDesktop', 'titleMobile'] as const) {
    const current = source[key];
    if (typeof current === 'string' && sizePresets.has(current)) target[key] = current;
    else if (typeof current === 'number' && Number.isFinite(current)) target[key] = Math.min(240, Math.max(8, current));
  }
  if (typeof source.body === 'string' && sizePresets.has(source.body)) target.body = source.body;
  for (const key of ['bodyDesktop', 'bodyMobile'] as const) {
    const current = source[key];
    if (typeof current === 'number' && Number.isFinite(current)) target[key] = Math.min(120, Math.max(8, current));
  }
  if (typeof source.titleFont === 'string' && titleFonts.has(source.titleFont)) target.titleFont = source.titleFont;
  if (typeof source.bodyFont === 'string' && bodyFonts.has(source.bodyFont)) target.bodyFont = source.bodyFont;
  for (const key of ['titleMaxLinesDesktop', 'titleMaxLinesMobile'] as const) {
    const current = source[key];
    if (typeof current === 'number' && Number.isFinite(current)) target[key] = Math.min(6, Math.max(0, Math.floor(current)));
  }
  if (source.titleWeight === 'auto') target.titleWeight = 'auto';
  else if (typeof source.titleWeight === 'number' && [300, 400, 500, 600, 700, 800].includes(source.titleWeight)) target.titleWeight = source.titleWeight;
  if (typeof source.titleLineHeight === 'string' && ['auto', 'tight', 'snug', 'normal', 'relaxed'].includes(source.titleLineHeight)) {
    target.titleLineHeight = source.titleLineHeight;
  }
  if (typeof source.titleLetterSpacing === 'string' && ['auto', 'tight', 'normal', 'wide'].includes(source.titleLetterSpacing)) {
    target.titleLetterSpacing = source.titleLetterSpacing;
  }
  return Object.keys(target).length ? target : undefined;
}

// Совпадает с HERO_TITLE_EFFECTS/SPEEDS в src/app/components/HeroTitleEffect.tsx.
const HERO_EFFECTS = new Set([
  'none', 'fade-up', 'fade-in', 'slide-left', 'slide-right', 'blur-reveal', 'typewriter', 'words',
]);
const HERO_SPEEDS = new Set(['slow', 'normal', 'fast']);

function sanitizeHeroTitleAnimation(value: unknown): UnknownRecord | undefined {
  const source = object(value);
  const effects = HERO_EFFECTS;
  const speeds = HERO_SPEEDS;
  const target: UnknownRecord = {};
  if (typeof source.effect === 'string' && effects.has(source.effect)) target.effect = source.effect;
  if (typeof source.speed === 'string' && speeds.has(source.speed)) target.speed = source.speed;
  if (typeof source.delayMs === 'number' && Number.isFinite(source.delayMs)) {
    target.delayMs = Math.min(2_000, Math.max(0, Math.round(source.delayMs / 50) * 50));
  }
  return Object.keys(target).length ? target : undefined;
}

function assignTypography(target: UnknownRecord, source: UnknownRecord): void {
  const typography = sanitizeTypography(source.typography);
  if (typography) target.typography = typography;
}

function assignVisualSlot(target: UnknownRecord, source: UnknownRecord): void {
  const value = Number(source.visualSlot);
  if (Number.isInteger(value) && value >= 0 && value <= 99) target.visualSlot = value;
}

function sanitizeHero(value: unknown): UnknownRecord | undefined {
  const source = object(value);
  const target: UnknownRecord = {};
  assignClearableText(target, source, 'badge', 120);
  assignClearableText(target, source, 'titlePrefix', 180);
  assignClearableText(target, source, 'titleAccent', 240);
  assignClearableText(target, source, 'primaryButton', 80);
  assignClearableText(target, source, 'secondaryButton', 80);
  assignTypography(target, source);
  const titleAnimation = sanitizeHeroTitleAnimation(source.titleAnimation);
  if (titleAnimation) target.titleAnimation = titleAnimation;
  const paragraphs = texts(source.paragraphs, 3, 900);
  if (paragraphs) target.paragraphs = paragraphs;

  if (Array.isArray(source.titleLines)) {
    const titleLines = source.titleLines.slice(0, 5).map((item) => {
      const row = object(item);
      const lineText = text(row.text, 180);
      if (!lineText) return null;
      const tone = row.tone === 'accent' || row.tone === 'supporting' ? row.tone : undefined;
      const line: UnknownRecord = { text: lineText };
      if (tone) line.tone = tone;
      // Своя гарнитура и своя анимация строки. Пустое поле не пишем: оно
      // означает «как у всего заголовка», и лишний ключ ломал бы наследование.
      if (typeof row.font === 'string' && CONTENT_TITLE_FONTS.has(row.font)) line.font = row.font;
      if (typeof row.effect === 'string' && HERO_EFFECTS.has(row.effect)) line.effect = row.effect;
      if (typeof row.speed === 'string' && HERO_SPEEDS.has(row.speed)) line.speed = row.speed;
      if (typeof row.size === 'string' && ['compact', 'normal', 'large'].includes(row.size)) line.size = row.size;
      return line;
    }).filter(Boolean);
    // Пустой массив осмыслен: он переключает Hero обратно на две части
    // titlePrefix/titleAccent и не должен теряться при merge с pageConfig.
    target.titleLines = titleLines;
  }

  if (Array.isArray(source.stats)) {
    const stats = source.stats.slice(0, 4).map((item) => {
      const row = object(item);
      const valueText = text(row.value, 40);
      const label = text(row.label, 100);
      return valueText && label ? { value: valueText, label } : null;
    }).filter(Boolean);
    target.stats = stats;
  }
  return Object.keys(target).length ? target : undefined;
}

function sanitizeSectionIntro(value: unknown): UnknownRecord | undefined {
  const source = object(value);
  const target: UnknownRecord = {};
  assignClearableText(target, source, 'badge', 120);
  assignClearableText(target, source, 'titlePrefix', 180);
  assignClearableText(target, source, 'titleAccent', 220);
  assignClearableText(target, source, 'description', 900);
  assignTypography(target, source);
  return Object.keys(target).length ? target : undefined;
}

/**
 * Поле, у которого пустая строка — осмысленное значение.
 * Обычный text() пустую строку выбрасывает, и на публичной странице
 * всплывает старый текст из кода: очистить поле в админке становится нельзя.
 */
function clearableText(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  return value.replace(/<[^>]*>/g, '').replace(/[<>]/g, '').replace(/\r\n/g, '\n').trim().slice(0, max);
}

function assignClearableText(target: UnknownRecord, source: UnknownRecord, key: string, max: number): void {
  const value = clearableText(source[key], max);
  if (value !== undefined) target[key] = value;
}

/** Модалка «Как я работаю»: заголовок, кнопка и разделы с длинным текстом. */
function sanitizeDetailed(value: unknown): UnknownRecord | undefined {
  const source = object(value);
  const target: UnknownRecord = {};
  assignClearableText(target, source, 'title', 160);
  assignClearableText(target, source, 'button', 80);

  if (Array.isArray(source.sections)) {
    const sections = source.sections.slice(0, 8).map((item) => {
      const row = object(item);
      const title = text(row.title, 200);
      const body = text(row.text, 2_500);
      if (!title && !body) return null;
      const section: UnknownRecord = {};
      if (title) section.title = title;
      if (body) section.text = body;
      assignVisualSlot(section, row);
      return section;
    }).filter((item): item is UnknownRecord => Boolean(item));
    target.sections = sections;
  }

  return Object.keys(target).length ? target : undefined;
}

/**
 * Карточки отзывов. Все четыре поля пишем всегда: массивы объектов
 * подмешиваются к исходным по позиции, и пропущенный ключ подтянул бы
 * компанию или должность от чужого отзыва.
 */
function sanitizeTestimonialItems(value: unknown): UnknownRecord[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value.slice(0, 40).map((item): UnknownRecord | null => {
    const row = object(item);
    const name = text(row.name, 80);
    const body = text(row.text, 900);
    if (!name || !body) return null;
    return {
      name,
      text: body,
      company: clearableText(row.company, 120) ?? '',
      position: clearableText(row.position, 120) ?? '',
    };
  }).filter((item): item is UnknownRecord => Boolean(item));
  return items.length ? items : undefined;
}

function sanitizeCards(value: unknown): UnknownRecord[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const cards = value.slice(0, 8).map((item) => {
    const source = object(item);
    const target: UnknownRecord = {};
    assignText(target, source, 'title', 160);
    assignText(target, source, 'description', 700);
    const features = texts(source.features, 8, 120);
    if (features) target.features = features;
    if (!Object.keys(target).length) return null;
    assignVisualSlot(target, source);
    return target;
  }).filter(Boolean) as UnknownRecord[];
  return cards.length ? cards : undefined;
}

function sanitizeCta(value: unknown): UnknownRecord | undefined {
  const source = object(value);
  const target: UnknownRecord = {};
  assignClearableText(target, source, 'badge', 120);
  assignText(target, source, 'title', 260);
  assignClearableText(target, source, 'description', 900);
  assignText(target, source, 'button', 80);
  assignTypography(target, source);
  return Object.keys(target).length ? target : undefined;
}

function sanitizeContact(value: unknown): UnknownRecord | undefined {
  const source = object(value);
  const target: UnknownRecord = {};
  assignClearableText(target, source, 'badge', 120);
  assignClearableText(target, source, 'titlePrefix', 180);
  assignClearableText(target, source, 'titleAccent', 220);
  assignClearableText(target, source, 'description', 900);
  const bullets = texts(source.bullets, 8, 180);
  if (bullets) target.bullets = bullets;
  if (Array.isArray(source.benefits)) {
    const benefits = source.benefits.slice(0, 6).map((item) => {
      const row = object(item);
      const title = text(row.title, 160);
      const description = text(row.description, 400);
      return title && description ? { title, description } : null;
    }).filter(Boolean);
    if (benefits.length) target.benefits = benefits;
  }
  assignTypography(target, source);
  return Object.keys(target).length ? target : undefined;
}

function sanitizeCaseItems(value: unknown): UnknownRecord[] | undefined {
  if (!Array.isArray(value)) return undefined;
  // The public layout, mobile navigation and deferred section geometry are a
  // four-card contract. Accepting twelve here produced clipped navigation and
  // severe layout shifts that the editor could not accurately preview.
  const items = value.slice(0, 4).map((item) => {
    const source = object(item);
    const target: UnknownRecord = {};
    assignText(target, source, 'title', 180);
    assignText(target, source, 'category', 100);
    assignText(target, source, 'description', 700);
    if (Array.isArray(source.stats)) {
      const stats = source.stats.slice(0, 6).map((stat) => {
        const row = object(stat);
        const label = text(row.label, 100);
        const valueText = text(row.value, 60);
        return label && valueText ? { label, value: valueText } : null;
      }).filter(Boolean);
      target.stats = stats;
    }
    if (!Object.keys(target).length) return null;
    assignVisualSlot(target, source);
    return target;
  }).filter((item): item is UnknownRecord => Boolean(item));
  return items.length ? items : undefined;
}

function sanitizeStats(value: unknown): UnknownRecord[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const stats = value.slice(0, 6).map((item) => {
    const row = object(item);
    const valueText = text(row.value, 60);
    const label = text(row.label, 120);
    return valueText && label ? { value: valueText, label } : null;
  }).filter(Boolean) as UnknownRecord[];
  return stats;
}

export function sanitizeServiceContent(value: unknown): UnknownRecord {
  const source = object(value);
  const target: UnknownRecord = {};
  const hero = sanitizeHero(source.hero);
  const services = sanitizeSectionIntro(source.services);
  const serviceCards = sanitizeCards(object(source.services).cards);
  const serviceDetailed = sanitizeDetailed(object(source.services).detailed);
  if (services || serviceCards || serviceDetailed) {
    target.services = {
      ...(services || {}),
      ...(serviceCards ? { cards: serviceCards } : {}),
      ...(serviceDetailed ? { detailed: serviceDetailed } : {}),
    };
  }
  const cases = sanitizeSectionIntro(source.cases);
  const caseItems = sanitizeCaseItems(object(source.cases).items);
  const cta = sanitizeCta(source.cta);
  const contact = sanitizeContact(source.contact);
  const seo = sanitizeSeo(source.seo);
  const testimonials = sanitizeSectionIntro(source.testimonials);
  const testimonialStats = sanitizeStats(object(source.testimonials).stats);
  const testimonialItems = sanitizeTestimonialItems(object(source.testimonials).items);
  if (seo) target.seo = seo;
  if (hero) target.hero = hero;
  if (cases || caseItems) target.cases = { ...(cases || {}), ...(caseItems ? { items: caseItems } : {}) };
  if (cta) target.cta = cta;
  // Блок отзывов на страницах услуг раньше вообще не принимался сервером:
  // он отображался, но правился только в коде.
  if (testimonials || testimonialStats || testimonialItems) {
    target.testimonials = {
      ...(testimonials || {}),
      ...(testimonialStats ? { stats: testimonialStats } : {}),
      ...(testimonialItems ? { items: testimonialItems } : {}),
    };
  }
  if (contact) target.contact = contact;
  for (const key of ['sectionOrder', 'hiddenSections']) {
    if (Array.isArray(source[key])) target[key] = normalizeLandingSections(source[key]);
  }
  return target;
}

export function sanitizeHomeContent(value: unknown): UnknownRecord {
  const source = object(value);
  const target: UnknownRecord = {};
  const seo = sanitizeSeo(source.seo);
  const hero = sanitizeHero(source.hero);
  const services = sanitizeSectionIntro(source.services);
  const serviceCards = sanitizeCards(object(source.services).cards);
  const serviceDetailed = sanitizeDetailed(object(source.services).detailed);
  const cases = sanitizeSectionIntro(source.cases);
  const caseItems = sanitizeCaseItems(object(source.cases).items);
  const callToAction = sanitizeCta(source.callToAction);
  const testimonials = sanitizeSectionIntro(source.testimonials);
  const testimonialStats = sanitizeStats(object(source.testimonials).stats);
  const testimonialItems = sanitizeTestimonialItems(object(source.testimonials).items);
  const contact = sanitizeContact(source.contact);
  if (seo) target.seo = seo;
  if (hero) target.hero = hero;
  if (services || serviceCards || serviceDetailed) {
    target.services = {
      ...(services || {}),
      ...(serviceCards ? { cards: serviceCards } : {}),
      ...(serviceDetailed ? { detailed: serviceDetailed } : {}),
    };
  }
  if (cases || caseItems) target.cases = { ...(cases || {}), ...(caseItems ? { items: caseItems } : {}) };
  if (callToAction) target.callToAction = callToAction;
  if (testimonials || testimonialStats || testimonialItems) {
    target.testimonials = {
      ...(testimonials || {}),
      ...(testimonialStats ? { stats: testimonialStats } : {}),
      ...(testimonialItems ? { items: testimonialItems } : {}),
    };
  }
  if (contact) target.contact = contact;
  for (const key of ['sectionOrder', 'hiddenSections']) {
    if (Array.isArray(source[key])) target[key] = normalizeLandingSections(source[key]);
  }
  return target;
}

const FAQ_CATEGORIES = new Set([
  'Старт', 'Бюджет', 'Аналитика', 'Приложения', 'Результат', 'Процесс', 'Консультация',
]);
const FAQ_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function fallbackFaqId(question: string): string {
  let hash = 2166136261;
  for (let index = 0; index < question.length; index += 1) {
    hash ^= question.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `legacy-${(hash >>> 0).toString(36)}`;
}

export function sanitizeFaqContent(value: unknown): UnknownRecord {
  const source = object(value);
  const target: UnknownRecord = {};
  const seo = sanitizeSeo(source.seo);
  if (seo) target.seo = seo;
  if (!Array.isArray(source.items)) return target;
  const items = source.items.slice(0, 100).map((item) => {
    const row = object(item);
    const question = text(row.question, 240);
    const answer = text(row.answer, 1_200);
    const category = text(row.category, 40);
    const details = texts(row.details, 10, 700);
    if (!question || !answer || !category || !FAQ_CATEGORIES.has(category)) return null;
    const rawId = text(row.id, 80);
    const id = rawId && FAQ_ID_PATTERN.test(rawId) ? rawId : fallbackFaqId(question);
    const relatedTermIds = (texts(row.relatedTermIds, 20, 80) || []).filter((termId) => FAQ_ID_PATTERN.test(termId));
    const sourceIds = (texts(row.sourceIds, 20, 80) || []).filter((sourceId) => FAQ_ID_PATTERN.test(sourceId));
    const rawReviewedAt = text(row.reviewedAt, 10);
    const reviewedAt = rawReviewedAt && /^\d{4}-\d{2}-\d{2}$/.test(rawReviewedAt) ? rawReviewedAt : undefined;
    return {
      id,
      question,
      answer,
      category,
      details: details || [],
      ...(relatedTermIds.length ? { relatedTermIds } : {}),
      ...(sourceIds.length ? { sourceIds } : {}),
      ...(reviewedAt ? { reviewedAt } : {}),
    };
  }).filter(Boolean);
  if (items.length) target.items = items;
  return target;
}

const ABOUT_SECTIONS = ['aboutStory', 'aboutWork', 'aboutProjects', 'aboutFocus', 'aboutExtra', 'aboutInvitation'];

function sanitizeAboutContent(value: unknown): UnknownRecord {
  const source = object(value);
  const target: UnknownRecord = {};
  const seo = sanitizeSeo(source.seo);
  if (seo) target.seo = seo;

  for (const key of ['aboutIntro', ...ABOUT_SECTIONS]) {
    const block = object(source[key]);
    const clean: UnknownRecord = {};
    assignText(clean, block, 'title', 140);
    if (key === 'aboutIntro') {
      assignText(clean, block, 'lead', 300);
      assignText(clean, block, 'imageAlt', 240);
    }
    if (key === 'aboutInvitation') assignText(clean, block, 'text', 1_600);
    if (key === 'aboutWork') assignClearableText(clean, block, 'payment', 1_600);
    if (key === 'aboutInvitation' || key === 'aboutProjects') assignClearableText(clean, block, 'button', 80);
    if (['aboutIntro', 'aboutStory', 'aboutProjects', 'aboutFocus'].includes(key) && Array.isArray(block.paragraphs)) {
      clean.paragraphs = texts(block.paragraphs, 12, 1_600) || [];
    }
    if (['aboutWork', 'aboutProjects', 'aboutExtra'].includes(key) && Array.isArray(block.items)) {
      clean.items = block.items.slice(0, 12).flatMap((item) => {
        const row = object(item);
        const title = text(row.title, 140);
        const body = text(row.text, 1_600);
        if (!title || !body) return [];
        const entry: UnknownRecord = { title, text: body };
        if (key === 'aboutWork') assignVisualSlot(entry, row);
        if (key === 'aboutProjects') {
          const href = (text(row.href, 250) || '').replace(/\/+$/, '');
          entry.href = /^\/cases\/[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(href) ? href : '';
          entry.linkLabel = entry.href ? text(row.linkLabel, 80) || '' : '';
        }
        return [entry];
      });
    }
    if (Object.keys(clean).length) target[key] = clean;
  }

  for (const key of ['sectionOrder', 'hiddenSections']) {
    const sections = source[key];
    if (Array.isArray(sections)) target[key] = [...new Set(sections.filter((section) => ABOUT_SECTIONS.includes(section)))];
  }
  return target;
}

export function validateSiteContentInput(key: SiteContentKey, value: unknown): string | null {
  if (key !== FAQ_CONTENT_KEY) return null;
  const source = object(value);
  if (!Array.isArray(source.items)) return null;
  if (source.items.length > 100) {
    return `В разделе FAQ можно сохранить не больше 100 вопросов (сейчас ${source.items.length}). Сократите список перед сохранением.`;
  }
  for (const item of source.items) {
    const row = object(item);
    const question = text(row.question, 240);
    const answer = text(row.answer, 1_200);
    const category = text(row.category, 40);
    if (question && answer && (!category || !FAQ_CATEGORIES.has(category))) {
      return `У вопроса «${question.slice(0, 60)}» выбрана недопустимая категория «${category || 'пусто'}». Допустимые: ${[...FAQ_CATEGORIES].join(', ')}.`;
    }
  }
  return null;
}

export function sanitizeSiteContent(key: SiteContentKey, value: unknown): UnknownRecord {
  if (key === ABOUT_CONTENT_KEY) return sanitizeAboutContent(value);
  if (key === FAQ_CONTENT_KEY) return sanitizeFaqContent(value);
  if (key === HOME_CONTENT_KEY) return sanitizeHomeContent(value);
  return sanitizeServiceContent(value);
}

export function safeSiteJsonObject(key: SiteContentKey, raw: string | null | undefined): UnknownRecord {
  if (!raw) return {};
  try {
    const sanitized = sanitizeSiteContent(key, JSON.parse(raw));
    return applyStoredSiteContentCompatibility(key, sanitized);
  } catch {
    return {};
  }
}
