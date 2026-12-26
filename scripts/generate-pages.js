import { insertBeforeHeadClose, insertBeforeHtmlAnchor } from './literal-html-insert.js';
import { effectiveArticleModified } from '../shared/article-modified.mjs';
import { supplementaryArticleFaq } from '../shared/article-faq.js';
import { mkdirSync, writeFileSync, readFileSync, existsSync, unlinkSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import React from 'react';
import ReactDOMServer from 'react-dom/server';
import {
  DIST_DIR,
  BUILD_ARTICLES_PATH,
  BUILD_SITE_CONTENT_PATH,
  LOCAL_ARTICLES_PATH,
  PUBLIC_SITE_CONTENT_URL,
  SITE_URL,
  SITE_CONTENT_FETCH_TIMEOUT_MS,
  STRICT_SITE_CONTENT,
  STATIC_ROUTES,
} from './config.js';
import { loadPublishedSiteContent, mergePublishedContent } from './site-content-sync.js';
import { FONT_LIBRARY, cssFamilyName } from './font-library.manifest.js';
import {
  ARTICLE_IMAGE_SIZES,
  readArticleImageManifest,
  resolveManifestImage,
} from './article-image-manifest.js';
import { createArticleSanitizer } from './article-sanitizer.js';
import { SSR_ASSET_PLACEHOLDER, ssrBuildOptions } from './ssr-bundle.js';

const SCRIPTS_DIR = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(SCRIPTS_DIR, '..', 'public');

// Собирает scripts/content-entry.tsx (реэкспорт реальных данных/легальных текстов
// из src/app) в обычный ESM-модуль, чтобы взять из него настоящий контент
// для статической генерации — без запуска React-рендера всего приложения.
async function loadSiteContent() {
  const esbuild = await import('esbuild');
  const outfile = join(SCRIPTS_DIR, '.content-entry.build.mjs');

  // Настройки общие с тестами (scripts/ssr-bundle.js): бандлим только локальные
  // исходники, пакеты грузит Node, стили не нужны, а картинки из импортов
  // заменяются заглушкой — рендер первого экрана проверяет, что она не
  // попала в разметку.
  await esbuild.build(ssrBuildOptions({
    entryPoints: [join(SCRIPTS_DIR, 'content-entry.tsx')],
    format: 'esm',
    outfile,
  }));

  try {
    return await import(`${pathToFileURL(outfile).href}?t=${Date.now()}`);
  } finally {
    try { unlinkSync(outfile); } catch { /* временный файл, не критично */ }
  }
}

const BUILD_DATE = new Date().toISOString().split('T')[0];

// Готовые WebP-варианты картинок статей (scripts/optimize-article-images.js).
// Оболочка страницы отдаёт текст статьи до React, и до этой подмены браузер
// начинал качать оригиналы из CMS по 0,3–2 МБ каждый ещё до первого кадра.
const ARTICLE_IMAGE_MANIFEST = readArticleImageManifest();

/** Адрес обложки для разметки: своя оптимизированная копия, если она есть. */
/** Дата статьи для читателя: та же, что уходит в разметку для поисковика. */
function shellArticleDate(article) {
  const iso = toIsoDate(article?.publishedAt) || toIsoDate(article?.date);
  if (!iso) return String(article?.date || '');
  const [year, month, day] = iso.slice(0, 10).split('-');
  return `${day}.${month}.${year}`;
}

function articleStructuredImage(article) {
  const resolved = resolveManifestImage(ARTICLE_IMAGE_MANIFEST, String(article?.image || '').trim());
  return resolved?.src || article?.image || '/og-image-v2.jpg';
}

function resolveArticleCoverPreload(article) {
  const articleCover = String(article?.image || '').trim();
  const resolved = resolveManifestImage(ARTICLE_IMAGE_MANIFEST, articleCover);
  if (!resolved) return null;
  // Обложка — самый крупный элемент первого экрана статьи. Без preload
  // браузер узнаёт о ней только после загрузки и выполнения React-чанка.
  return {
    href: resolved.src,
    priority: true,
    imageSrcSet: resolved.srcSet,
    imageSizes: ARTICLE_IMAGE_SIZES.cover,
    articleCover,
  };
}

// Санитайзер вынесен в scripts/article-sanitizer.js: там он работает поверх
// jsdom, а не linkedom, у которого DOMPurify считал окружение непригодным и
// возвращал HTML статьи без единой правки. Здесь — только вызов.
const articleSanitizer = createArticleSanitizer({ imageManifest: ARTICLE_IMAGE_MANIFEST });

function sanitizeArticleHtml(html = '') {
  return articleSanitizer.sanitize(html);
}

function isPublishedArticle(article, nowIso = new Date().toISOString()) {
  if (article.status === 'draft') return false;
  if (article.publishedAt && article.publishedAt > nowIso) return false;
  return true;
}

// Reads articles from build cache first, then local fallback for deterministic SEO output

function ensureDir(pathname) {
  if (!existsSync(pathname)) mkdirSync(pathname, { recursive: true });
}

function escapeHtml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function stripHtml(html = '') {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function xmlEscape(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function toAbsoluteUrl(value = '') {
  const url = String(value || '').trim();
  if (!url) return `${SITE_URL}/og-image-v2.jpg`;
  if (/^https?:\/\//i.test(url)) return url;
  return url.startsWith('/') ? `${SITE_URL}${url}` : `${SITE_URL}/${url}`;
}

function isCaseArticle(article) {
  return String(article?.category || '').trim().toLowerCase() === 'кейсы';
}

function getArticleSectionPath(article) {
  return isCaseArticle(article) ? '/cases' : '/blog';
}

function getArticlePath(article) {
  return `${getArticleSectionPath(article)}/${article.slug}`;
}

function getSectionLabel(sectionPath) {
  return sectionPath === '/cases' ? 'Кейсы' : 'Блог';
}

function toIsoDate(value) {
  if (!value) return null;
  const raw = String(value).trim();
  if (!raw) return null;

  if (raw.length <= 10 && /^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return raw;
  }

  const direct = new Date(raw);
  if (!Number.isNaN(direct.getTime())) {
    try {
      return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent' }).format(direct);
    } catch {
      return direct.toISOString().slice(0, 10);
    }
  }

  const ddmmyyyy = raw.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  if (ddmmyyyy) {
    const [, dd, mm, yyyy] = ddmmyyyy;
    return `${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`;
  }

  return null;
}

/**
 * Ключ публикации — тот же, что у RSS (`renderFeedXml` в functions/_lib/seo.ts):
 * publishedAt → date → updatedAt. Раньше блог сортировал по updatedAt, и
 * поправленная старая статья уезжала наверх витрины, а в ленте оставалась
 * на своём месте — блог и RSS отбирали разные материалы.
 */
function resolveArticleDate(article) {
  return toIsoDate(article.publishedAt) || toIsoDate(article.date) || toIsoDate(article.updatedAt);
}

function articlePublicationTime(article) {
  const exact = Date.parse(article.publishedAt || '');
  if (Number.isFinite(exact)) return exact;
  const day = resolveArticleDate(article);
  const fallback = day ? Date.parse(`${day}T00:00:00Z`) : NaN;
  return Number.isFinite(fallback) ? fallback : 0;
}

/** Порядок витрин блога и главной: как в ленте — публикация, затем правка, затем id. */
function compareByPublication(a, b) {
  return articlePublicationTime(b) - articlePublicationTime(a)
    || (Date.parse(b.updatedAt || '') || 0) - (Date.parse(a.updatedAt || '') || 0)
    || Number(b.id || 0) - Number(a.id || 0);
}

/**
 * Обрезка по границе слова, как `cutAtWord` в functions/_lib/jsonbin.ts:
 * описание, обрезанное посреди слова, в сниппете и карточке выглядело как
 * ошибка.
 */
function cutAtWord(text, max) {
  const value = String(text || '').trim();
  if (value.length <= max) return value;
  const head = value.slice(0, max);
  const lastSpace = head.lastIndexOf(' ');
  const cut = (lastSpace > max * 0.6 ? head.slice(0, lastSpace) : head).replace(/[\s,;:–—-]+$/u, '');
  return `${cut}…`;
}

function toSafeSlug(rawSlug, fallback) {
  const normalized = String(rawSlug || fallback || '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');

  return normalized || fallback;
}

function escapeStructuredId(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9-]/g, '');
}

function fallbackFaqId(question) {
  let hash = 2166136261;
  const value = String(question || '');
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `legacy-${(hash >>> 0).toString(36)}`;
}

function glossaryTermLabel(term) {
  const label = String(term?.term || '');
  const abbreviation = String(term?.abbreviation || '');
  const normalize = (value) => value.toLowerCase().replace(/[^a-zа-яё0-9]+/giu, '');
  return abbreviation && normalize(abbreviation) !== normalize(label)
    ? `${abbreviation} — ${label}`
    : label;
}

function readViteIndexHtml() {
  const indexPath = join(DIST_DIR, 'index.html');
  if (!existsSync(indexPath)) {
    throw new Error('dist/index.html is missing. Run vite build before generate:pages.');
  }

  let html = readFileSync(indexPath, 'utf8');
  if (!/<div id="root"><\/div>/i.test(html)) {
    throw new Error('dist/index.html is already generated. Run vite build before generate:pages.');
  }
  html = html.replace(/<!--(?!\s*-->|[\$/?])[\s\S]*?-->/g, '');
  return html;
}

// Подгонка кегля заголовка до первого кадра — только на страницах, где
// есть заголовок с лимитом строк (страницы статей и кейсов). Исходник —
// scripts/title-prefit.js, сюда попадает сжатым; готовится один раз в main().
let titlePrefitScript = '';

async function buildTitlePrefitScript() {
  const esbuild = await import('esbuild');
  const source = readFileSync(fileURLToPath(new URL('./title-prefit.js', import.meta.url)), 'utf8');
  const { code } = await esbuild.transform(source, { minify: true, target: 'es2017', legalComments: 'none' });
  if (code.includes('</script')) throw new Error('title-prefit.js must not contain a closing script tag');
  return code.trim();
}



// Какой модуль страницы отвечает за маршрут. Router грузит его лениво, поэтому
// браузер узнаёт о файле только после разбора index.js — загрузка выстраивается
// лесенкой и на мобильной сети стоит несколько сотен миллисекунд.
const ROUTE_ENTRY_MODULES = {
  // The Home hero mounts CosmicHeroScene through a nested React.lazy. Include
  // that chunk in the generated shell's critical preload set so the browser
  // can fetch the actual first-screen scene while the entry module evaluates,
  // instead of waiting for a second Suspense pass after hand-off.
  '/': [
    'src/app/pages/Home.tsx',
    'src/app/components/CosmicHeroScene.tsx',
  ],
  '/blog': ['src/app/pages/BlogPage.tsx'],
  '/cases': ['src/app/pages/CasesPage.tsx'],
  '/about': ['src/app/pages/AboutPage.tsx'],
  '/faq': ['src/app/pages/FAQPage.tsx'],
  '/marketing-glossary': ['src/app/pages/MarketingGlossaryPage.tsx'],
  '/calculator': ['src/app/pages/Calculator.tsx'],
  '/roi-calculator': ['src/app/pages/RoiPage.tsx'],
  // These direct entries also wait for their lazy route before bootstrap
  // hands off the HTML shell. Discover their code/CSS from HTML, not only
  // after the main JavaScript has downloaded and executed.
  '/privacy-policy': ['src/app/pages/PrivacyPolicy.tsx'],
  '/offer': ['src/app/pages/Offer.tsx'],
  '/cookie-policy': ['src/app/pages/CookiePolicy.tsx'],
  '/thank-you': ['src/app/pages/ThankYou.tsx'],
  '/meta-ads': [
    'src/app/pages/ServiceLandingPage.tsx',
    'src/app/components/service-heroes/MetaAdsEditorialHero.tsx',
  ],
  '/meta-apps': [
    'src/app/pages/ServiceLandingPage.tsx',
    'src/app/components/Hero.tsx',
    'src/app/components/MetaAppsHeroVisual.tsx',
  ],
  '/online-schools': ['src/app/pages/ServiceLandingPage.tsx', 'src/app/components/Hero.tsx'],
  '/google-ads': ['src/app/pages/ServiceLandingPage.tsx', 'src/app/components/Hero.tsx'],
  '/consult': [
    'src/app/pages/ServiceLandingPage.tsx',
    'src/app/components/service-heroes/ConsultStudioHero.tsx',
  ],
  // Internal sentinel used only while generating dist/404.html. Its public
  // canonical is intentionally absent, but it still needs the real NotFound
  // route chunk/CSS instead of inheriting the much heavier Home preload set.
  '/__not-found': ['src/app/pages/NotFound.tsx'],
};

// JSON внутри <script> обязан пережить разбор HTML: незакрытый тег или
// разделитель строки Unicode оборвали бы элемент и сломали страницу.
function serializeInlineJson(value) {
  return JSON.stringify(value)
    .replace(/&/g, '\\u0026')
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function renderSiteContentSeed(key, content) {
  return `<script type="application/json" id="ww-site-content-seed">${serializeInlineJson({
    schemaVersion: 1,
    key,
    content: content ?? null,
  })}</script>`;
}

const INLINE_ARTICLE_SUMMARY_KEYS = new Set([
  'slug',
  'title',
  'category',
  'readTime',
  'date',
  'description',
  'content',
  'image',
  'publishedAt',
  'updatedAt',
  'tags',
  'summary',
  'caseData',
  'featuredOrder',
  '_summary',
]);

function toInlineArticleSummary(article) {
  const summary = {
    slug: String(article.slug || ''),
    title: String(article.title || ''),
    category: String(article.category || ''),
    readTime: String(article.readTime || ''),
    date: String(article.date || ''),
    description: String(article.description || ''),
    content: '',
    image: String(article.image || ''),
    _summary: true,
  };

  for (const key of ['publishedAt', 'updatedAt', 'summary']) {
    if (typeof article[key] === 'string' && article[key]) summary[key] = article[key];
  }
  if (Array.isArray(article.tags) && article.tags.length > 0) summary.tags = article.tags;
  // An explicitly empty object suppresses the legacy case catalog, so it is
  // meaningful and must not be collapsed into an absent value.
  if (article.caseData !== undefined) summary.caseData = article.caseData;
  if (Number.isInteger(article.featuredOrder) && article.featuredOrder > 0) summary.featuredOrder = article.featuredOrder;

  return summary;
}

function toInlineCaseSeed(article) {
  return { ...article };
}

function renderArticleSeed(value) {
  return `<script type="application/json" id="ww-article-seed">${serializeInlineJson(value)}</script>`;
}

let viteManifestCache;

function readViteManifest() {
  if (viteManifestCache !== undefined) return viteManifestCache;
  const manifestPath = join(DIST_DIR, '.vite', 'manifest.json');
  viteManifestCache = existsSync(manifestPath)
    ? JSON.parse(readFileSync(manifestPath, 'utf8'))
    : null;
  return viteManifestCache;
}

function resolveRouteEntries(route) {
  if (ROUTE_ENTRY_MODULES[route]) return ROUTE_ENTRY_MODULES[route];
  // Страницы статей и кейсов рисует тот же модуль, что и раздел блога.
  if (/^\/cases\/[^/]+$/.test(route)) {
    return ['src/app/pages/BlogPage.tsx', 'src/app/components/CaseArticleView.tsx'];
  }
  if (/^\/blog\/[^/]+$/.test(route)) return ['src/app/pages/BlogPage.tsx'];
  return [];
}

function normalizeManifestReference(value = '') {
  return String(value || '').replace(/\\/g, '/').replace(/^\.\//, '');
}

function manifestModuleName(moduleId = '') {
  const filename = normalizeManifestReference(moduleId).split('/').pop() || '';
  return filename.replace(/\.[^.]+$/, '');
}

/**
 * Vite does not guarantee that a dynamic entry's manifest key is its source
 * pathname. When Rollup promotes it to a private chunk the key becomes, for
 * example, `_BlogPage-<hash>.js`, while the stable identity moves to `name`.
 * Resolve both shapes (and older/custom manifests that expose only src/file)
 * so route preloads do not silently disappear after a bundling change.
 */
function resolveManifestKey(manifest, reference) {
  if (!manifest || !reference) return null;
  if (manifest[reference]) return reference;

  const normalizedReference = normalizeManifestReference(reference);
  const expectedName = manifestModuleName(normalizedReference);
  let bestKey = null;
  let bestScore = 0;

  for (const [key, item] of Object.entries(manifest)) {
    if (!item || typeof item !== 'object') continue;

    const source = normalizeManifestReference(item.src);
    const file = normalizeManifestReference(item.file);
    const name = String(item.name || '');
    const fileName = file.split('/').pop() || '';
    const fileStem = fileName.replace(/\.[^.]+$/, '');
    let score = 0;

    if (normalizeManifestReference(key) === normalizedReference) score = 100;
    else if (source && source === normalizedReference) score = 90;
    else if (file && file === normalizedReference) score = 80;
    else if (name && (name === normalizedReference || name === expectedName)) score = 70;
    else if (
      expectedName
      && file.endsWith('.js')
      && (fileStem === expectedName || fileStem.startsWith(`${expectedName}-`))
    ) score = 60;

    if (score > bestScore) {
      bestKey = key;
      bestScore = score;
    }
  }

  return bestKey;
}

function collectRouteManifestItems(route, { recursive = true } = {}) {
  const manifest = readViteManifest();
  const entries = resolveRouteEntries(route);
  if (!manifest || entries.length === 0) return [];

  const items = [];
  const seen = new Set();
  const collect = (reference) => {
    const key = resolveManifestKey(manifest, reference);
    if (!key || seen.has(key)) return;
    const item = manifest[key];
    seen.add(key);
    items.push(item);
    if (recursive) {
      for (const imported of item.imports || []) collect(imported);
    }
  };
  for (const entry of entries) collect(entry);
  return items;
}

const SSR_PRELOAD_SHALLOW_ROUTES = new Set([
  '/',
  '/meta-ads',
  '/meta-apps',
  '/online-schools',
  '/google-ads',
  '/consult',
]);

const DEFERRED_BOOTSTRAP_ROUTES = new Set([
  '/',
  '/meta-ads',
  '/meta-apps',
  '/online-schools',
  '/google-ads',
  '/consult',
  '/marketing-glossary',
  '/calculator',
  '/roi-calculator',
  '/faq',
  '/cases',
  '/blog',
  '/privacy-policy',
  '/offer',
  '/cookie-policy',
  '/thank-you',
]);

function renderModulePreloads(route, baseHtml) {
  const NO_PRELOAD_ROUTES = new Set(['/marketing-glossary', '/roi-calculator']);
  if (NO_PRELOAD_ROUTES.has(route)) return '';
  const isSsr = SSR_PRELOAD_SHALLOW_ROUTES.has(route);
  const seenFiles = new Set();
  const files = collectRouteManifestItems(route, { recursive: !isSsr })
    .map((item) => item.file)
    .filter((file) => file && !seenFiles.has(file) && seenFiles.add(file));

  return files
    // Файлы, уже объявленные в index.html, повторять незачем.
    .filter((file) => !baseHtml.includes(file))
    .map((file) => `<link rel="modulepreload" href="/${file}" fetchpriority="low" />`)
    .join('\n  ');
}

function renderRouteStylesheets(route, baseHtml) {
  const seenFiles = new Set();
  const files = collectRouteManifestItems(route)
    .flatMap((item) => Array.isArray(item.css) ? item.css : [])
    .filter((file) => file && !seenFiles.has(file) && seenFiles.add(file));

  return files
    // Global CSS is already linked by Vite in the original HTML shell.
    .filter((file) => !baseHtml.includes(file))
    .map((file) => `<link rel="stylesheet" crossorigin href="/${file}" />`)
    .join('\n  ');
}

function upsertTag(html, matcher, tag) {
  if (matcher.test(html)) return html.replace(matcher, () => tag);
  return insertBeforeHeadClose(html, tag);
}

function upsertNamedMeta(html, name, content) {
  return upsertTag(
    html,
    new RegExp(`<meta\\s+[^>]*name=["']${name}["'][^>]*>`, 'i'),
    `<meta name="${name}" content="${escapeHtml(content)}" />`,
  );
}

function upsertPropertyMeta(html, property, content) {
  return upsertTag(
    html,
    new RegExp(`<meta\\s+[^>]*property=["']${property}["'][^>]*>`, 'i'),
    `<meta property="${property}" content="${escapeHtml(content)}" />`,
  );
}

function upsertCanonical(html, canonicalUrl) {
  return upsertTag(
    html,
    /<link\s+[^>]*rel=["']canonical["'][^>]*>/i,
    `<link rel="canonical" href="${escapeHtml(canonicalUrl)}" />`,
  );
}

function upsertAlternate(html, hrefLang, href) {
  return upsertTag(
    html,
    new RegExp(`<link\\s+[^>]*rel=["']alternate["'][^>]*hreflang=["']${hrefLang}["'][^>]*>`, 'i'),
    `<link rel="alternate" hreflang="${escapeHtml(hrefLang)}" href="${escapeHtml(href)}" />`,
  );
}

function readArticles(pathname) {
  if (!existsSync(pathname)) return null;

  try {
    const payload = JSON.parse(readFileSync(pathname, 'utf8'));
    return Array.isArray(payload?.articles) ? payload.articles : null;
  } catch {
    return null;
  }
}

function loadArticles() {
  return readArticles(BUILD_ARTICLES_PATH) || readArticles(LOCAL_ARTICLES_PATH) || [];
}

function normalizeCaseData(raw) {
  if (!raw || typeof raw !== 'object') return undefined;
  const src = raw;
  const str = (value, max) => {
    const s = String(value ?? '').trim();
    return s ? s.slice(0, max) : undefined;
  };
  const num = (value) =>
    typeof value === 'number' && Number.isFinite(value) ? value : undefined;

  const sources = Array.isArray(src.sources)
    ? src.sources.map((s) => String(s).trim().toLowerCase()).filter(Boolean).slice(0, 4)
    : undefined;

  const metrics = Array.isArray(src.metrics)
    ? src.metrics
        .map((m) => {
          const metric = m ?? {};
          return { value: str(metric.value, 40) || '', label: str(metric.label, 60) || '' };
        })
        .filter((m) => m.value && m.label)
        .slice(0, 3)
    : undefined;

  let beforeAfter;
  if (src.beforeAfter && typeof src.beforeAfter === 'object') {
    const ba = src.beforeAfter;
    const label = str(ba.label, 60);
    const from = str(ba.from, 40);
    const to = str(ba.to, 40);
    if (label && from && to) beforeAfter = { label, from, to, delta: str(ba.delta, 20) };
  }

  const chartPoints = Array.isArray(src.chartPoints)
    ? src.chartPoints.map(Number).filter(Number.isFinite).slice(0, 24)
    : undefined;

  const data = {
    niche: str(src.niche, 60),
    sources: sources?.length ? sources : undefined,
    period: str(src.period, 60),
    budgetLabel: str(src.budgetLabel, 40),
    budgetValue: num(src.budgetValue),
    leadsValue: num(src.leadsValue),
    roiValue: num(src.roiValue),
    headline: str(src.headline, 40),
    headlineLabel: str(src.headlineLabel, 60),
    trend: str(src.trend, 40),
    metrics: metrics?.length ? metrics : undefined,
    beforeAfter,
    chartPoints: chartPoints && chartPoints.length >= 2 ? chartPoints : undefined,
    featured: src.featured === true ? true : undefined,
  };

  return Object.values(data).some((value) => value !== undefined) ? data : undefined;
}

function normalizeArticles(rawArticles) {
  const usedSlugs = new Set();

  return rawArticles.map((article, index) => {
    const baseSlug = toSafeSlug(article?.slug || article?.title, `article-${index + 1}`);
    let uniqueSlug = baseSlug;
    let suffix = 2;

    while (usedSlugs.has(uniqueSlug)) {
      uniqueSlug = `${baseSlug}-${suffix}`;
      suffix += 1;
    }

    usedSlugs.add(uniqueSlug);

    const content = article?.content || '<p>Контент статьи отсутствует.</p>';
    const description = cutAtWord(stripHtml(article?.description || content), 160);
    const faq = Array.isArray(article?.faq)
      ? article.faq
        .map((item) => ({
          question: String(item?.question || '').trim(),
          answer: String(item?.answer || '').trim(),
        }))
        .filter((item) => item.question && item.answer)
      : [];

    return {
      slug: uniqueSlug,
      title: article?.title || `Статья ${index + 1}`,
      content,
      category: article?.category || 'Блог',
      date: article?.date || BUILD_DATE,
      readTime: article?.readTime || '',
      image: article?.image || `${SITE_URL}/og-image-v2.jpg`,
      description,
      seoTitle: article?.seoTitle || article?.title || `Статья ${index + 1}`,
      seoDescription: article?.seoDescription || description,
      publishedAt: article?.publishedAt || '',
      updatedAt: article?.updatedAt || article?.publishedAt || '',
      status: article?.status === 'draft' ? 'draft' : 'published',
      tags: Array.isArray(article?.tags) ? article.tags.map((tag) => String(tag).trim()).filter(Boolean) : [],
      summary: article?.summary || '',
      keyTakeaways: Array.isArray(article?.keyTakeaways) ? article.keyTakeaways.map((item) => String(item).trim()).filter(Boolean) : [],
      faq,
      id: typeof article?.id === 'number' ? article.id : index + 1,
      caseData: normalizeCaseData(article?.caseData),
      featuredOrder: Number.isInteger(article?.featuredOrder) && Number(article.featuredOrder) > 0 ? Number(article.featuredOrder) : null,
    };
  });
}

// Cloudflare Pages отдаёт статические директории только по адресу со слэшем на
// конце (/meta-ads -> 308 -> /meta-ads/) — редиректит и файлы, и /blog/:slug тут
// не участвуют: они не пре-рендерятся статикой, их отдаёт functions/blog/[slug].ts
// напрямую, без редиректа. canonical/OG/sitemap должны указывать сразу на
// реально отдаваемый адрес, а не на тот, что тут же редиректит сам на себя.
function withTrailingSlashIfStaticRoute(path) {
  if (path === '/') return path;
  if (/\.[a-z0-9]+$/i.test(path)) return path;
  if (/^\/(blog|cases)\/.+/.test(path)) return path;
  return path.endsWith('/') ? path : `${path}/`;
}

function buildOrganizationJsonLd() {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': `${SITE_URL}/#organization`,
    name: 'Whale Wizard',
    url: SITE_URL,
    logo: {
      '@type': 'ImageObject',
      url: `${SITE_URL}/images/brand/whale-wizard.png`,
    },
    image: `${SITE_URL}/og-image-v2.jpg`,
    description: 'Таргетолог Meta Ads и специалист по Google Ads: настройка и ведение рекламы в Instagram, Facebook и Google под заявки, продажи и установки приложений.',
    alternateName: ['WhaleWzrd', 'whalewzrd.com'],
    email: 'white@whalewzrd.com',
    contactPoint: {
      '@type': 'ContactPoint',
      email: 'white@whalewzrd.com',
      contactType: 'customer support',
      areaServed: 'Worldwide',
      availableLanguage: ['Russian'],
    },
    knowsAbout: [
      'Meta Ads',
      'Instagram Ads',
      'Facebook Ads',
      'Google Ads',
      'Performance Max',
      'Google Shopping',
      'Meta Conversions API (CAPI)',
      'SKAdNetwork',
      'Google Analytics 4',
      'Google Tag Manager',
      'Продвижение мобильных приложений в Meta Ads',
      'AppsFlyer',
      'Adjust',
      'Лидогенерация для инфобизнеса и онлайн-школ',
      'Юнит-экономика и расчет ROMI',
    ],
    founder: {
      '@type': 'Person',
      '@id': `${SITE_URL}/about/#ruslan`,
      name: 'Руслан',
      alternateName: 'Whale Wizard',
      jobTitle: 'Таргетолог и performance-маркетолог',
      url: `${SITE_URL}/about/`,
    },
    sameAs: ['https://t.me/white_rsh', 'https://instagram.com/whalewzrd'],
  };
}

function buildWebsiteJsonLd() {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': `${SITE_URL}/#website`,
    name: 'Whale Wizard',
    url: SITE_URL,
    inLanguage: 'ru',
    publisher: {
      '@type': 'Organization',
      '@id': `${SITE_URL}/#organization`,
    },
    potentialAction: {
      '@type': 'SearchAction',
      target: {
        '@type': 'EntryPoint',
        urlTemplate: `${SITE_URL}/blog/?search={search_term_string}`,
      },
      'query-input': 'required name=search_term_string',
    },
  };
}

function buildFaqJsonLd(faqs = [], route = '/faq') {
  if (!faqs.length) return null;
  const baseUrl = `${SITE_URL}${withTrailingSlashIfStaticRoute(route)}`;
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs.map((f) => ({
      '@type': 'Question',
      '@id': `${baseUrl}#faq-${escapeStructuredId(f.id || fallbackFaqId(f.question))}`,
      name: f.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: [f.answer, ...(f.details || [])].filter(Boolean).join(' '),
      },
    })),
  };
}

function buildGlossaryJsonLd(terms = []) {
  if (!terms.length) return null;
  const termSetId = `${SITE_URL}/marketing-glossary/#glossary`;
  return {
    '@context': 'https://schema.org',
    '@type': 'DefinedTermSet',
    '@id': termSetId,
    name: 'Словарь performance-маркетинга и рекламы приложений',
    description: 'Канонические определения метрик, рекламы, аналитики, CRM, SEO и продвижения приложений.',
    inLanguage: 'ru',
    hasDefinedTerm: terms.map((term) => ({
      '@type': 'DefinedTerm',
      '@id': `${SITE_URL}/marketing-glossary/#term-${escapeStructuredId(term.id)}`,
      url: `${SITE_URL}/marketing-glossary/#term-${escapeStructuredId(term.id)}`,
      name: glossaryTermLabel(term),
      ...(term.abbreviation ? { termCode: term.abbreviation } : {}),
      ...(term.aliases?.length ? { alternateName: term.aliases.map((alias) => alias.value).filter(Boolean) } : {}),
      description: term.definition,
      inDefinedTermSet: termSetId,
    })),
  };
}

function countWords(text = '') {
  const clean = String(text || '').replace(/&nbsp;/gi, ' ').trim();
  return clean ? clean.split(/\s+/).filter(Boolean).length : 0;
}

function buildArticleJsonLd(article) {
  const path = getArticlePath(article);
  const canonical = `${SITE_URL}${path}`;
  // datePublished — дата первой публикации, dateModified двигается при правках.
  const publishedDate = toIsoDate(article.publishedAt) || toIsoDate(article.date);
  const modifiedDate = effectiveArticleModified(article);
  const wordCount = countWords(stripHtml(article.content || ''));
  return {
    '@context': 'https://schema.org',
    '@type': isCaseArticle(article) ? 'Article' : 'BlogPosting',
    headline: article.seoTitle || article.title,
    description: article.seoDescription || article.description,
    inLanguage: 'ru',
    // Картинка для поисковика берётся из оптимизированной копии на нашем
    // домене, а не из исходного адреса CMS: раньше в разметке стоял внешний
    // хостинг, и расширенный сниппет Google зависел от чужого сервера.
    image: [toAbsoluteUrl(articleStructuredImage(article))],
    ...(publishedDate ? { datePublished: publishedDate } : {}),
    ...(modifiedDate ? { dateModified: modifiedDate } : {}),
    ...(wordCount > 0 ? { wordCount } : {}),
    mainEntityOfPage: {
      '@type': 'WebPage',
      '@id': canonical,
    },
    isPartOf: {
      '@type': 'WebSite',
      '@id': `${SITE_URL}/#website`,
    },
    author: {
      '@type': 'Person',
      '@id': `${SITE_URL}/about/#ruslan`,
      name: 'Руслан (Whale Wizard)',
      jobTitle: 'Таргетолог и performance-маркетолог',
      url: `${SITE_URL}/about/`,
      sameAs: ['https://t.me/white_rsh', 'https://instagram.com/whalewzrd'],
    },
    publisher: {
      '@type': 'Organization',
      '@id': `${SITE_URL}/#organization`,
      name: 'Whale Wizard',
      logo: {
        '@type': 'ImageObject',
        url: `${SITE_URL}/images/brand/whale-wizard.png`,
      },
    },
    speakable: {
      '@type': 'SpeakableSpecification',
      cssSelector: article.summary?.trim() ? ['h1', '.ww-article-summary'] : ['h1'],
    },
    keywords: article.tags || [],
    ...(isCaseArticle(article) && article.caseData?.niche ? { about: { '@type': 'Thing', name: article.caseData.niche } } : {}),
    articleSection: article.category,
  };
}

function buildBreadcrumbJsonLd(article) {
  const sectionPath = getArticleSectionPath(article);
  const sectionLabel = getSectionLabel(sectionPath);
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      {
        '@type': 'ListItem',
        position: 1,
        name: 'Главная',
        item: `${SITE_URL}/`,
      },
      {
        '@type': 'ListItem',
        position: 2,
        name: sectionLabel,
        item: `${SITE_URL}${withTrailingSlashIfStaticRoute(sectionPath)}`,
      },
      {
        '@type': 'ListItem',
        position: 3,
        name: article.title,
        item: `${SITE_URL}${getArticlePath(article)}`,
      },
    ],
  };
}

// Хлебные крошки в разметке помогают поиску показывать путь до страницы
// вместо голого URL. Для статей они уже строились, для остальных страниц — нет.
function buildStaticBreadcrumbJsonLd(route, name) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Главная', item: `${SITE_URL}/` },
      { '@type': 'ListItem', position: 2, name, item: `${SITE_URL}${withTrailingSlashIfStaticRoute(route)}` },
    ],
  };
}

// Описывает саму услугу, а не сайт: без этого лендинги услуг для поиска и
// ИИ-ответов ничем не отличались от обычной страницы.
function buildServiceJsonLd(route, { name, description, serviceType, audience, offer }) {
  return {
    '@context': 'https://schema.org',
    '@type': 'Service',
    name,
    description,
    serviceType,
    url: `${SITE_URL}${withTrailingSlashIfStaticRoute(route)}`,
    provider: {
      '@type': 'Organization',
      '@id': `${SITE_URL}/#organization`,
      name: 'Whale Wizard',
      url: `${SITE_URL}/`,
    },
    areaServed: 'Worldwide',
    ...(audience ? { audience: { '@type': 'Audience', audienceType: audience } } : {}),
    ...(offer ? {
      offers: {
        '@type': 'Offer',
        price: offer.price,
        priceCurrency: offer.priceCurrency,
        description: offer.description,
        url: `${SITE_URL}${withTrailingSlashIfStaticRoute(route)}`,
        availability: 'https://schema.org/InStock',
      },
    } : {}),
  };
}

function renderJsonLdScripts(schemas = []) {
  const serializeJsonLd = (schema) => JSON.stringify(schema)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  const schemaId = (schema) => {
    const type = String(schema?.['@type'] || '');
    if (type === 'Organization' || type === 'ProfessionalService') return 'ld-organization';
    if (type === 'WebSite') return 'ld-website';
    if (type === 'FAQPage') return 'ld-faq-page';
    if (type === 'DefinedTermSet') return 'ld-marketing-glossary';
    if (type === 'Article' || type === 'BlogPosting') return 'ld-article';
    if (type === 'BreadcrumbList') return 'ld-breadcrumbs';
    if (type === 'CollectionPage') return 'ld-collection';
    if (type === 'Service') return 'ld-service';
    return '';
  };
  return schemas
    .filter(Boolean)
    .map((schema) => `<script${schemaId(schema) ? ` id="${schemaId(schema)}"` : ''} type="application/ld+json">${serializeJsonLd(schema)}</script>`)
    .join('\n  ');
}

/*
 * Картинки первого экрана, которые стоит начать грузить из HTML, не дожидаясь
 * JS. Сайт — SPA: без preload картинка героя стартует только после того, как
 * скачается и выполнится основной бандл, потом чанк роута, потом чанк самого
 * героя — четыре волны ожидания.
 *
 * Портрет (hero-portrait.jpg) рисует RightPanel в Hero.tsx — он остался у
 * Google Ads. На главной хиро теперь космическая сцена, её LCP-кадр это фон
 * и кит; портрет там не рисуется вовсе, и preload на него только отбирал
 * канал у настоящих картинок первого экрана. У Meta Ads и консультации свои
 * LCP-кадры, а у /meta-apps — подставка и корпус телефона.
 *
 * priority: true ставит fetchpriority="high" только фактическому LCP-кадру
 * маршрута. Картинкам /meta-apps высокий приоритет не даём: они всё равно не
 * отрисуются раньше JS, а канал у бандла отберут.
 */
const HERO_PRELOADS = {
  '/': [
    {
      href: '/images/cosmic/whale.webp',
      imageSrcSet: '/images/cosmic/whale-compact.webp 768w, /images/cosmic/whale.webp 1195w',
      imageSizes: '(max-width: 900px) 430px, 1195px',
      priority: true,
    },
    // Небо: тот же набор вариантов и те же размеры, что у <img> (DA-16).
    // Раньше предзагрузка по медиа-условию брала компактный файл, а srcset на
    // телефоне с плотным экраном выбирал полный — качались оба. Ширины —
    // настоящие (800 и 2048), а не 900 и 1920.
    {
      href: '/images/cosmic/sky.webp',
      imageSrcSet: '/images/cosmic/sky-compact.webp 800w, /images/cosmic/sky.webp 2048w',
      imageSizes: '(max-width: 900px) 100vw, 100vw',
      priority: true,
    },
  ],
  '/meta-ads': [
    {
      href: '/images/meta-proof/paper-stack-768.webp',
      imageSrcSet: '/images/meta-proof/paper-stack-480.webp 480w, /images/meta-proof/paper-stack-768.webp 768w',
      imageSizes: '(max-width: 767px) 182px, 384px',
      priority: true,
      media: '(max-width: 767px)',
    },
    {
      href: '/images/meta-proof/ecommerce-photo.webp',
      imageSrcSet: '/images/meta-proof/ecommerce-photo-480.webp 480w, /images/meta-proof/ecommerce-photo-800.webp 800w, /images/meta-proof/ecommerce-photo.webp 1440w',
      imageSizes: '(max-width: 767px) 230px, 400px',
      priority: true,
      media: '(min-width: 768px)',
    },
  ],
  '/about': [
    {
      href: '/images/about/ruslan-workspace.webp',
      imageSrcSet: '/images/about/ruslan-workspace-mobile.webp 720w, /images/about/ruslan-workspace.webp 1440w',
      imageSizes: '(max-width: 720px) 100vw, (max-width: 1280px) 53vw, 680px',
      priority: true,
    },
  ],
  '/google-ads': [
    {
      href: '/images/hero-portrait.webp',
      imageSrcSet: '/images/hero-portrait-mobile.webp 400w, /images/hero-portrait.webp 746w',
      imageSizes: '(max-width: 640px) 150px, 746px',
      priority: true,
    },
  ],
  '/consult': [
    {
      // ConsultDeskScene replaced the old single workspace portrait. Keep the
      // responsive preload in sync with .cds-desk so the real background starts
      // from HTML and the retired photo does not consume the mobile bandwidth.
      // Плотность экрана выбирается теми же дескрипторами, что и image-set в
      // CSS: 2× телефоны берут 800-пиксельный вариант, 3× — оригинал.
      href: '/images/consult-proof/desk-v-800.webp',
      priority: true,
      media: '(max-width: 1023px)',
      imageSrcSet: '/images/consult-proof/desk-v-800.webp 2x, /images/consult-proof/desk-v.webp 3x',
    },
    {
      href: '/images/consult-proof/desk-h.webp',
      priority: true,
      // Match the CSS default at fractional widths too (zoom can yield 1023.33px).
      media: 'not all and (max-width: 1023px)',
    },
    // Предметы сцены рисует React после загрузки чанка хиро; без preload
    // браузер узнавал о них на 6–7-й секунде холодной загрузки, а ноутбук и
    // блокнот — ключевые визуальные объекты первого экрана.
    {
      href: '/images/consult-proof/scene/laptop.webp',
      imageSrcSet: '/images/consult-proof/scene/laptop-mobile.webp 480w, /images/consult-proof/scene/laptop.webp 720w',
      imageSizes: '(max-width: 1023px) 240px, 720px',
      priority: true,
      media: 'not all and (max-width: 1023px)',
    },
    {
      href: '/images/consult-proof/scene/notebook.webp',
      imageSrcSet: '/images/consult-proof/scene/notebook-mobile.webp 400w, /images/consult-proof/scene/notebook.webp 700w',
      imageSizes: '(max-width: 1023px) 210px, 700px',
      media: 'not all and (max-width: 1023px)',
    },
  ],
  '/meta-apps': [
    {
      href: '/images/meta-phone-3d-shell-mobile.webp',
      priority: true,
      media: '(max-width: 767px)',
      imageSrcSet: '/images/meta-phone-3d-shell-mobile.webp 462w, /images/meta-phone-3d-shell-medium.webp 616w, /images/meta-phone-3d-shell.webp 770w',
      imageSizes: '210px',
    },
    {
      href: '/images/meta-hero-pedestal-rack.webp',
      media: '(min-width: 768px)',
      imageSrcSet: '/images/meta-hero-pedestal-rack-mobile.webp 768w, /images/meta-hero-pedestal-rack-medium.webp 1152w, /images/meta-hero-pedestal-rack.webp 1536w',
      imageSizes: '768px',
    },
    {
      href: '/images/meta-phone-3d-shell.webp',
      priority: true,
      media: '(min-width: 768px)',
      imageSrcSet: '/images/meta-phone-3d-shell-mobile.webp 462w, /images/meta-phone-3d-shell-medium.webp 616w, /images/meta-phone-3d-shell.webp 770w',
      imageSizes: '385px',
    },
  ],
};

// Шрифты, которые страница показывает на первом экране из собственного CSS
// (цифры 01/02/03 на /meta-ads используют WW Prata из общей библиотеки).
const ROUTE_FONT_PRELOADS = {
  '/meta-ads': ['/fonts/hero/prata-400-normal-latin.woff2'],
};

const FONT_LIBRARY_BY_ID = new Map(FONT_LIBRARY.map((font) => [font.id, font]));
const CONTENT_FONT_LIBRARY_CSS_PATH = join(SCRIPTS_DIR, '..', 'src', 'styles', 'content-font-library.css');
const FONT_FACE_BY_FAMILY = new Map();
if (existsSync(CONTENT_FONT_LIBRARY_CSS_PATH)) {
  const content = readFileSync(CONTENT_FONT_LIBRARY_CSS_PATH, 'utf8');
  const blocks = content.split(/\/\*\s*([A-Za-z0-9\s-]+)\s*\*\//g);
  for (let i = 1; i < blocks.length; i += 2) {
    const familyKey = blocks[i].trim().toLowerCase().replace(/\s+/g, '-');
    const rules = blocks[i + 1].trim();
    if (rules) {
      FONT_FACE_BY_FAMILY.set(familyKey, rules);
    }
  }
}
const DISPLAY_SERIF_FONT_IDS = new Set([
  'prata',
  'cormorant-garamond',
  'oranienbaum',
  'playfair-display',
  'yeseva-one',
  'forum',
  'kelly-slab',
  'ruslan-display',
]);

function shellFontFamily(fontId, role = 'title') {
  if (!fontId || fontId === 'auto') return '';
  if (fontId === 'inter') {
    return "'Inter Variable',ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif";
  }

  const font = FONT_LIBRARY_BY_ID.get(fontId);
  if (!font || (role === 'body' && !font.bodySafe)) return '';
  const fallback = font.category === 'mono'
    ? "ui-monospace,'Cascadia Mono',Consolas,'Courier New',monospace"
    : font.category === 'serif' || DISPLAY_SERIF_FONT_IDS.has(font.id)
      ? "Georgia,'Times New Roman',Times,serif"
      : font.category === 'handwritten'
        ? "'Segoe Print','Bradley Hand',cursive"
        : "ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif";
  return `'${cssFamilyName(font.family)}',${fallback}`;
}

function nearestFontWeight(font, requestedWeight) {
  const target = Number.isInteger(requestedWeight) ? requestedWeight : 700;
  return font.weights.reduce((nearest, weight) => (
    Math.abs(weight - target) < Math.abs(nearest - target) ? weight : nearest
  ), font.weights[0]);
}

function resolveHeroFontPreloads(hero = {}) {
  const typography = hero?.typography || {};
  const defaultWeight = Number.isInteger(typography.titleWeight) ? typography.titleWeight : 700;
  const requestedFonts = new Map();
  const register = (fontId, text, weight = defaultWeight) => {
    if (fontId === 'inter') {
      const current = requestedFonts.get('inter') || { font: { id: 'inter' }, text: '', weight };
      current.text += ` ${String(text || '')}`;
      requestedFonts.set('inter', current);
      return;
    }
    const font = FONT_LIBRARY_BY_ID.get(fontId);
    if (!font) return;
    const current = requestedFonts.get(fontId) || { font, text: '', weight };
    current.text += ` ${String(text || '')}`;
    requestedFonts.set(fontId, current);
  };

  // Поясняющая строка наследует шрифт заголовка, поэтому её текст тоже
  // участвует в выборе подмножества (кириллица/латиница) для предзагрузки.
  register(typography.titleFont, `${heroHeading(hero)} ${heroSupportingText(hero)}`, defaultWeight);
  register(
    FONT_LIBRARY_BY_ID.get(typography.bodyFont)?.bodySafe ? typography.bodyFont : undefined,
    Array.isArray(hero.paragraphs) ? hero.paragraphs.join(' ') : '',
    400,
  );
  if (Array.isArray(hero.titleLines)) {
    for (const line of hero.titleLines) {
      register(line?.font, line?.text, line?.tone === 'supporting' ? 500 : defaultWeight);
    }
  }

  const hrefs = new Set();
  for (const { font, text, weight } of requestedFonts.values()) {
    if (font.id === 'inter') {
      const manifest = readViteManifest();
      if (manifest) {
        const hasCyrillic = /[\u0400-\u052f]/u.test(text);
        const hasLatinOnly = !hasCyrillic && /[A-Za-z0-9]/u.test(text);
        for (const entry of Object.values(manifest)) {
          if (hasCyrillic && entry.file && entry.file.includes('inter-cyrillic-wght-normal')) {
            hrefs.add('/' + entry.file);
          }
          if (hasLatinOnly && entry.file && entry.file.includes('inter-latin-wght-normal')) {
            hrefs.add('/' + entry.file);
          }
        }
      }
      continue;
    }
    const resolvedWeight = font.fileWeight ?? nearestFontWeight(font, weight);
    const hasCyrillic = /[\u0400-\u052f]/u.test(text);
    const subsets = hasCyrillic ? ['cyrillic'] : [];
    if (/[A-Za-z0-9—–«»…]/u.test(text) || subsets.length === 0) subsets.push('latin');
    const folder = font.dir === 'hero' ? 'hero' : 'library';
    for (const subset of subsets) {
      const fileName = `${font.id}-${resolvedWeight}-normal-${subset}.woff2`;
      if (existsSync(join(PUBLIC_DIR, 'fonts', folder, fileName))) {
        hrefs.add(`/fonts/${folder}/${fileName}`);
      }
    }
  }

  return [...hrefs];
}

function renderFontPreloads(preloads = []) {
  return preloads
    .map((href) => `<link rel="preload" as="font" type="font/woff2" href="${escapeHtml(href)}" crossorigin />`)
    .join('\n  ');
}

function resolveHeroFontFaceCss(hero = {}, fontPreloads = []) {
  const typography = hero?.typography || {};
  const requestedFamilies = new Set();
  const add = (fontId) => {
    if (!fontId || fontId === 'auto' || fontId === 'inter') return;
    const font = FONT_LIBRARY_BY_ID.get(fontId);
    if (!font) return;
    const key = font.family.toLowerCase().replace(/\s+/g, '-');
    requestedFamilies.add(key);
  };

  add(typography.titleFont);
  if (FONT_LIBRARY_BY_ID.get(typography.bodyFont)?.bodySafe) {
    add(typography.bodyFont);
  }
  if (Array.isArray(hero.titleLines)) {
    for (const line of hero.titleLines) {
      add(line?.font);
    }
  }
  for (const href of fontPreloads) {
    const match = href.match(/\/fonts\/(?:hero|library)\/([a-z0-9-]+)-\d+/i);
    if (match) add(match[1]);
  }

  const preloadSet = new Set(fontPreloads);
  const cssBlocks = [];
  for (const familyKey of requestedFamilies) {
    const rules = FONT_FACE_BY_FAMILY.get(familyKey);
    if (!rules) continue;
    if (preloadSet.size > 0) {
      const faceBlocks = rules.match(/@font-face\s*\{[\s\S]*?\}/g) || [];
      for (const block of faceBlocks) {
        const urlMatch = block.match(/url\(["']?([^"')]+)["']?\)/);
        const fontUrl = urlMatch ? urlMatch[1] : null;
        if (fontUrl && preloadSet.has(fontUrl)) {
          let adjusted = block.replace(/font-display:\s*swap;/g, 'font-display: swap;');
          if (fontUrl.includes('-cyrillic.woff2') && !Array.from(preloadSet).some((p) => p.includes('-latin.woff2'))) {
            adjusted = adjusted.replace(/(unicode-range:\s*)/, '$1U+0020, ');
          }
          cssBlocks.push(adjusted);
        }
      }
    } else {
      const adjusted = rules;
      cssBlocks.push(adjusted);
    }
  }

  return cssBlocks.join('\n\n');
}

function renderImagePreloads(preloads = []) {
  return preloads
    .map(({ href, priority, media, imageSrcSet, imageSizes, articleCover }) => {
      const fetchPriority = priority ? ' fetchpriority="high"' : '';
      const mediaAttribute = media ? ` media="${escapeHtml(media)}"` : '';
      const srcSetAttribute = imageSrcSet ? ` imagesrcset="${escapeHtml(imageSrcSet)}"` : '';
      const sizesAttribute = imageSizes ? ` imagesizes="${escapeHtml(imageSizes)}"` : '';
      const coverAttribute = articleCover ? ` data-ww-article-cover="${escapeHtml(articleCover)}"` : '';
      return `<link rel="preload" as="image" href="${escapeHtml(href)}"${fetchPriority}${mediaAttribute}${srcSetAttribute}${sizesAttribute}${coverAttribute} />`;
    })
    .join('\n  ');
}

function htmlTemplate({
  baseHtml,
  title,
  description,
  canonicalPath,
  assetRoute = canonicalPath,
  bodyHtml,
  ogType = 'website',
  ogImage,
  noIndex = false,
  dropCanonical = false,
  headExtra = '',
  extraJsonLd = [],
  imagePreloads = [],
  fontPreloads = [],
  heroFontCss = '',
  articlePublishedTime,
  articleModifiedTime,
  articleSection,
  // Разметка, которую React гидратирует: кладётся в #root без единого
  // лишнего пробела — текстовый узел из переноса строки React считает чужим.
  hydratable = false,
  // Текстовая копия страницы для поисковиков и браузеров без JavaScript —
  // ПОСЛЕ #root, чтобы не участвовать в гидратации; main.tsx убирает её в
  // кадре первого коммита.
  afterRootHtml = '',
  htmlAttributes = null,
}) {
  const canonicalUrl = `${SITE_URL}${withTrailingSlashIfStaticRoute(canonicalPath)}`;
  const imageUrl = toAbsoluteUrl(ogImage || '/og-image-v2.jpg');
  let html = baseHtml;

  html = html.replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${escapeHtml(title)}</title>`);
  html = upsertNamedMeta(html, 'description', description);
  html = upsertNamedMeta(html, 'robots', noIndex ? 'noindex, nofollow, noarchive' : 'index, follow');
  html = upsertPropertyMeta(html, 'og:title', title);
  html = upsertPropertyMeta(html, 'og:description', description);
  html = upsertPropertyMeta(html, 'og:type', ogType);
  html = upsertPropertyMeta(html, 'og:url', canonicalUrl);
  html = upsertPropertyMeta(html, 'og:image', imageUrl);
  html = upsertPropertyMeta(html, 'og:site_name', 'Whale Wizard');
  html = upsertPropertyMeta(html, 'og:locale', 'ru_RU');
  if (articlePublishedTime) html = upsertPropertyMeta(html, 'article:published_time', articlePublishedTime);
  if (articleModifiedTime) html = upsertPropertyMeta(html, 'article:modified_time', articleModifiedTime);
  if (articleSection) html = upsertPropertyMeta(html, 'article:section', articleSection);
  html = upsertNamedMeta(html, 'twitter:card', 'summary_large_image');
  html = upsertNamedMeta(html, 'twitter:title', title);
  html = upsertNamedMeta(html, 'twitter:description', description);
  html = upsertNamedMeta(html, 'twitter:image', imageUrl);
  html = upsertNamedMeta(html, 'twitter:url', canonicalUrl);
  if (dropCanonical) {
    // Страница 404 отвечает по любому несуществующему адресу. Canonical здесь
    // объявил бы каждый такой адрес копией конкретной страницы.
    html = html.replace(/\s*<link\s+[^>]*rel=["'](?:canonical|alternate)["'][^>]*hreflang=[^>]*>/gi, '');
    html = html.replace(/\s*<link\s+[^>]*rel=["']canonical["'][^>]*>/gi, '');
  } else {
    html = upsertCanonical(html, canonicalUrl);
    html = upsertAlternate(html, 'ru', canonicalUrl);
    html = upsertAlternate(html, 'x-default', canonicalUrl);
  }

  const routeStylesheetHtml = renderRouteStylesheets(assetRoute, baseHtml);
  const preloadHtml = renderImagePreloads(imagePreloads);
  const fontPreloadHtml = renderFontPreloads(fontPreloads);
  const modulePreloadHtml = renderModulePreloads(assetRoute, baseHtml);
  const titleScriptHtml = (titlePrefitScript && (bodyHtml.includes('data-ww-title-fit') || bodyHtml.includes('data-ww-title-head')))
    ? `<script>${titlePrefitScript}</script>`
    : '';
  const jsonLdHtml = !noIndex
    ? renderJsonLdScripts([buildOrganizationJsonLd(), buildWebsiteJsonLd(), ...extraJsonLd])
    : '';

  // Извлекаем глобальные стили Vite, скрипты и modulepreloads для строгого упорядочивания <head>:
  // 1. Блокирующий рендер CSS (глобальный и маршрутный) и предзагрузка LCP-изображений
  //    и шрифтов первого экрана идут первыми, прямо перед inline-стилями и некритичным library.css.
  // 2. JavaScript (главный модуль и modulepreloads) смещаются в конец <head>, чтобы
  //    браузер и сетевой планировщик не тратили TCP-окна на скрипты до получения CSS и LCP.
  const globalCssMatch = html.match(/\s*<link[^>]+rel=["']stylesheet["'][^>]+href=["'](\/assets\/index-[^"']+\.css)["'][^>]*>/i);
  const mainScriptMatch = html.match(/\s*<script[^>]+type=["']module["'][^>]+src=["'](\/assets\/index-[^"']+\.js)["'][^>]*><\/script>/i);
  const viteModulePreloads = [...html.matchAll(/\s*<link[^>]+rel=["']modulepreload["'][^>]+href=["'](\/assets\/[^"']+\.js)["'][^>]*>/gi)];

  if (globalCssMatch) html = html.replace(globalCssMatch[0], '');
  if (mainScriptMatch) html = html.replace(mainScriptMatch[0], '');
  for (const match of viteModulePreloads) {
    html = html.replace(match[0], '');
  }

  const heroFontTag = heroFontCss ? `<style id="ww-hero-fonts">\n${heroFontCss}\n</style>` : '';
  const criticalHeadBlock = [
    globalCssMatch?.[0]?.trim(),
    routeStylesheetHtml?.trim(),
    preloadHtml?.trim(),
    fontPreloadHtml?.trim(),
    heroFontTag?.trim(),
  ].filter(Boolean).join('\n  ');

  if (criticalHeadBlock) {
    if (html.includes('<style>html, body')) {
      html = insertBeforeHtmlAnchor(html, '<style>html, body', `  ${criticalHeadBlock}\n  `);
    } else {
      html = insertBeforeHeadClose(html, criticalHeadBlock);
    }
  }

  const isDeferred = DEFERRED_BOOTSTRAP_ROUTES.has(assetRoute) || /^\/(?:blog|cases)\/[^/]+$/.test(assetRoute);
  const deferDelay = 350;
  const headScripts = isDeferred
    ? [
        mainScriptMatch ? `<link rel="modulepreload" href="${mainScriptMatch[1]}" fetchpriority="low" />` : '',
        ...viteModulePreloads.map((m) => {
          const tag = m[0]?.trim() || '';
          return tag.includes('fetchpriority') ? tag : tag.replace('<link rel="modulepreload"', '<link rel="modulepreload" fetchpriority="low"');
        }),
      ].filter(Boolean)
    : [
        mainScriptMatch?.[0]?.trim(),
        ...viteModulePreloads.map((m) => m[0]?.trim()),
      ];
  const deferredHeadBlock = [
    ...headScripts,
    modulePreloadHtml?.trim(),
    headExtra?.trim(),
    titleScriptHtml?.trim(),
    jsonLdHtml?.trim(),
  ].filter(Boolean).join('\n  ');

  if (deferredHeadBlock) {
    html = insertBeforeHeadClose(html, deferredHeadBlock);
  }

  // Отложенный старт приложения. Две страховки:
  // — ранний тап по кнопке меню (DA-26) запускает приложение сразу и
  //   запоминается: Navbar откроет меню после запуска, а не потеряет тап;
  // — сорванная загрузка стартового модуля (DA-149) повторяется дважды с
  //   паузой, потом страница перезагружается один раз за сессию. Раньше
  //   import() без обработки отказа оставлял текст без работающего меню.
  // Простоя браузер ждёт не дольше полутора секунд (FX-09): в фоновой
  // вкладке и во встроенном браузере приложения requestIdleCallback без
  // ограничения не наступает, и страница оставалась без приложения и без
  // счётчиков, пока её не откроют.
  // Пока main.js подгружается в фоне, пользователь может свайпнуть страницу или
  // потянуться к меню: сразу поднимаем тёмную подложку навбара (через атрибут
  // на <html>, не трогая разметку внутри #root) и будим загрузку скрипта.
  const prehydrateScrollScript = hydratable ? `\n  <script>(function(){var d=document.documentElement;function u(){if(!d.hasAttribute('data-ww-prehydrate')){window.removeEventListener('scroll',u);return;}d.setAttribute('data-ww-scrolled',window.scrollY>12?'1':'0');}u();window.addEventListener('scroll',u,{passive:true});})();</script>` : '';
  const bootstrapScript = isDeferred && mainScriptMatch ? `${prehydrateScrollScript}\n  <script type="module">(function(){var u='${mainScriptMatch[1]}',s=false;function rb(){if(/[?&]_v=\\d{13}/.test(location.search))return;var k='ww_boot_reload_v1:'+location.pathname,t;try{t=sessionStorage.getItem(k);if(t&&Math.abs(Date.now()-Number(t))<60000)return;}catch(e){}if(typeof navigator!=='undefined'&&navigator.onLine===false){window.addEventListener('online',rb,{once:true});return;}var stamp=String(Date.now());try{sessionStorage.setItem(k,stamp);}catch(e){}try{var next=new URL(location.href);next.searchParams.set('_v',stamp);location.replace(next.toString());}catch(e){}}function l(n){import(n?u+'?ww-retry='+n:u).catch(function(){if(n<2){setTimeout(function(){l(n+1);},n?3000:1200);return;}rb();});}function go(){if(s)return;s=true;l(0);}document.addEventListener('click',function(e){var t=e.target&&e.target.closest&&e.target.closest('[data-ww-early-menu]');if(t&&!window.__wwMenuReady){window.__wwEarlyMenu=true;go();}},true);window.addEventListener('scroll',go,{once:true,passive:true});window.addEventListener('touchstart',go,{once:true,passive:true});window.addEventListener('pointerdown',go,{once:true,passive:true});setTimeout(function(){window.requestIdleCallback?requestIdleCallback(go,{timeout:1500}):setTimeout(go,1);},${deferDelay});})();</script>` : prehydrateScrollScript;
  const prefitRunScript = titleScriptHtml ? '\n  <script>window.__wwPrefit&&window.__wwPrefit(true);</script>' : '';
  const rootHtml = hydratable
    ? `<div id="root">${bodyHtml}</div>${prefitRunScript}${afterRootHtml ? `\n${afterRootHtml}` : ''}${bootstrapScript}`
    : `  <div id="root">\n${bodyHtml}\n  </div>${prefitRunScript}${afterRootHtml ? `\n${afterRootHtml}` : ''}${bootstrapScript}`;
  if (/<div id="root"><\/div>/i.test(html)) {
    html = html.replace(/<div id="root"><\/div>/i, () => rootHtml.trim());
  } else {
    html = html.replace(/<div id="root">[\s\S]*?<\/div>/i, () => rootHtml.trim());
  }

  if (htmlAttributes) {
    const attributes = Object.entries(htmlAttributes)
      .map(([name, value]) => ` ${name}="${escapeHtml(String(value))}"`)
      .join('');
    html = html.replace(/<html\b([^>]*)>/i, (_, existing) => `<html${existing}${attributes}>`);
  }

  html = html.replace(/<!--(?!\s*-->|[\$/?])[\s\S]*?-->/g, '');
  return html;
}

// Cloudflare Pages отдаёт этот файл с кодом 404 по любому несуществующему
// адресу. Без него не найденный путь возвращал 200 с разметкой главной —
// Google засчитывал это как soft 404 и как копию главной страницы.
function writeNotFoundPage(baseHtml) {
  const html = htmlTemplate({
    baseHtml,
    title: 'Страница не найдена | Whale Wizard',
    description: 'Такой страницы нет. Вернитесь на главную или загляните в блог и кейсы.',
    canonicalPath: '/',
    assetRoute: '/__not-found',
    noIndex: true,
    dropCanonical: true,
    bodyHtml: renderGeneratedShell({
      eyebrow: 'Ошибка 404',
      title: 'Страница не найдена',
      lead: 'Адрес устарел или введён с опечаткой. Проверьте ссылку или начните с главной страницы.',
      children: `        <div style="${generatedShellStyles.list}">
          <a href="/" style="${generatedShellStyles.item}"><strong>На главную</strong></a>
          <a href="/blog/" style="${generatedShellStyles.item}"><strong>Блог</strong></a>
          <a href="/cases/" style="${generatedShellStyles.item}"><strong>Кейсы</strong></a>
        </div>`,
    }),
  });

  writeFileSync(join(DIST_DIR, '404.html'), html, 'utf8');
}

function writeRoute(route, html) {
  const dir = route === '/' ? DIST_DIR : join(DIST_DIR, route.replace(/^\//, ''));
  ensureDir(dir);
  const cleanHtml = (route.startsWith('/cases/') || route.startsWith('/blog/'))
    ? html.replace(/\sdata-ww-block="[^"]*"/g, '').replace(/\sdata-ww-tone="[^"]*"/g, '')
    : html;
  writeFileSync(join(dir, 'index.html'), cleanHtml, 'utf8');
}

const generatedShellStyles = {
  main: [
    'min-height:100vh',
    'box-sizing:border-box',
    'display:grid',
    'place-items:center',
    'padding:48px 20px',
    'background:radial-gradient(circle at 18% 18%, rgba(139,92,246,.30), transparent 34%),radial-gradient(circle at 82% 8%, rgba(56,189,248,.20), transparent 30%),linear-gradient(135deg,#07070e 0%,#101226 52%,#07070e 100%)',
    'color:#f8fafc',
    // Тот же системный стек, что и у живых страниц: Inter в проект не
    // подключён, и ссылка на него всё равно падала в этот же fallback.
    'font-family:ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
  ].join(';'),
  card: [
    'width:min(100%,860px)',
    'box-sizing:border-box',
    'border:1px solid rgba(255,255,255,.14)',
    'border-radius:28px',
    'padding:clamp(28px,5vw,56px)',
    'background:linear-gradient(180deg,rgba(15,23,42,.78),rgba(15,23,42,.48))',
    'box-shadow:0 30px 90px rgba(0,0,0,.38)',
    'backdrop-filter:blur(18px)',
  ].join(';'),
  eyebrow: [
    'display:inline-flex',
    'align-items:center',
    'gap:8px',
    'margin:0 0 18px',
    'padding:8px 12px',
    'border-radius:999px',
    'border:1px solid rgba(129,140,248,.38)',
    'background:rgba(99,102,241,.14)',
    'color:#c4b5fd',
    'font-size:13px',
    'font-weight:700',
    'letter-spacing:.08em',
    'text-transform:uppercase',
  ].join(';'),
  title: [
    'margin:0',
    'max-width:760px',
    'font-size:clamp(40px,9.8vw,68px)',
    'line-height:1.14',
    'letter-spacing:-.045em',
    'font-weight:850',
  ].join(';'),
  lead: [
    'margin:22px 0 0',
    'max-width:680px',
    'color:rgba(226,232,240,.78)',
    'font-size:clamp(16px,2vw,20px)',
    'line-height:1.7',
  ].join(';'),
  footer: [
    'margin-top:32px',
    'display:flex',
    'align-items:center',
    'gap:10px',
    'color:rgba(148,163,184,.78)',
    'font-size:13px',
  ].join(';'),
  dot: 'width:8px;height:8px;border-radius:999px;background:linear-gradient(135deg,#8b5cf6,#38bdf8);box-shadow:0 0 24px rgba(99,102,241,.9)',
  list: 'display:grid;gap:14px;margin-top:28px',
  item: 'display:block;text-decoration:none;color:#f8fafc;padding:16px 18px;border-radius:18px;border:1px solid rgba(255,255,255,.10);background:rgba(255,255,255,.055)',
  muted: 'display:block;margin-top:6px;color:rgba(203,213,225,.72);font-size:14px;line-height:1.55',
  articleMeta: 'margin:18px 0 0;color:rgba(203,213,225,.74);font-size:14px;line-height:1.6',
  articleBody: 'margin-top:34px;padding-top:28px;border-top:1px solid rgba(255,255,255,.12);color:rgba(226,232,240,.86);line-height:1.72;font-size:16px',
};

const SHELL_TITLE_LINE_HEIGHTS = {
  tight: 0.95,
  snug: 1.05,
  normal: 1.15,
  relaxed: 1.3,
};
const SHELL_TITLE_LETTER_SPACING = {
  tight: '-0.035em',
  normal: '0em',
  wide: '0.045em',
};

function shellTitleSize(value, fallback) {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.min(240, Math.max(8, value));
  if (value === 'compact') return fallback - 3;
  if (value === 'large') return fallback + 5;
  return fallback;
}

function renderHeroShellTitle(hero, fallbackTitle) {
  if (!hero || typeof hero !== 'object') {
    return `<h1 style="${generatedShellStyles.title}">${escapeHtml(fallbackTitle)}</h1>`;
  }

  const typography = hero.typography || {};
  const hasTitleLines = Array.isArray(hero.titleLines) && hero.titleLines.length > 0;
  const mobileSize = shellTitleSize(typography.titleMobile, hasTitleLines ? 21 : 22);
  const desktopSize = shellTitleSize(typography.titleDesktop, hasTitleLines ? 35 : 38);
  const titleWeight = Number.isInteger(typography.titleWeight)
    && typography.titleWeight >= 100
    && typography.titleWeight <= 900
    ? typography.titleWeight
    : 700;
  const style = [
    generatedShellStyles.title,
    `font-size:clamp(${mobileSize}px,4vw,${desktopSize}px)`,
    `font-weight:${titleWeight}`,
    'line-height:1.12',
    'letter-spacing:-.03em',
  ];
  const family = shellFontFamily(typography.titleFont);
  if (family) style.push(`font-family:${family}`);
  if (SHELL_TITLE_LINE_HEIGHTS[typography.titleLineHeight]) {
    style.push(`line-height:${SHELL_TITLE_LINE_HEIGHTS[typography.titleLineHeight]}`);
  }
  if (SHELL_TITLE_LETTER_SPACING[typography.titleLetterSpacing]) {
    style.push(`letter-spacing:${SHELL_TITLE_LETTER_SPACING[typography.titleLetterSpacing]}`);
  }

  const renderLine = (line, index) => {
    const lineStyle = ['display:block'];
    const lineFamily = shellFontFamily(line?.font);
    if (lineFamily) lineStyle.push(`font-family:${lineFamily}`);
    if (line?.size === 'compact') lineStyle.push('font-size:0.82em');
    else if (line?.size === 'normal') lineStyle.push('font-size:1em');
    else if (line?.size === 'large') lineStyle.push('font-size:1.2em');
    if (line?.tone === 'accent') {
      lineStyle.push('background:linear-gradient(90deg,#8b5cf6,#38bdf8,#60a5fa)', 'background-clip:text', '-webkit-background-clip:text', 'color:transparent', 'padding-bottom:.18em', 'margin-bottom:-.18em');
    }
    return `<span data-ww-shell-title-line="${index + 1}" style="${lineStyle.join(';')}">${escapeHtml(line?.text || '')}</span>`;
  };

  const allLines = hasTitleLines
    ? hero.titleLines
    : [
      { text: hero.titlePrefix },
      { text: hero.titleAccent, tone: 'accent' },
    ];
  const titleLines = allLines.filter((line) => line?.tone !== 'supporting');
  const supportingLines = allLines.filter((line) => line?.tone === 'supporting');

  const titleHtml = titleLines.map(renderLine).join(' ');
  const h1Html = `<h1 aria-label="${escapeHtml(fallbackTitle)}" style="${style.join(';')}">${titleHtml}</h1>`;

  if (supportingLines.length === 0) {
    return h1Html;
  }

  const supportingHtml = supportingLines
    .map((line) => {
      const supFamily = shellFontFamily(line?.font) || family;
      const supStyle = [
        'color:rgba(203,213,225,.78)',
        'font-weight:500',
        'line-height:1.35',
        'letter-spacing:-.01em',
        `font-size:clamp(${mobileSize * 0.48}px,1.92vw,${desktopSize * 0.48}px)`,
        'margin-top:.7em',
        'margin-bottom:0',
      ];
      if (supFamily) supStyle.push(`font-family:${supFamily}`);
      return `<p data-ww-shell-supporting="true" style="${supStyle.join(';')}">${escapeHtml(line?.text || '')}</p>`;
    })
    .join('');

  return `${h1Html}${supportingHtml}`;
}

function heroShellLeadStyle(hero) {
  const family = shellFontFamily(hero?.typography?.bodyFont, 'body');
  return family ? `${generatedShellStyles.lead};font-family:${family}` : generatedShellStyles.lead;
}

function renderGeneratedShell({ eyebrow = 'Whale Wizard', title, lead, hero, children = '', sections = [], currentRoute = '' }) {
  const sectionsHtml = sections
    .map(
      (s) => `
        <section${s.id ? ` id="${escapeHtml(s.id)}"` : ''} style="margin-top:30px;padding-top:24px;border-top:1px solid rgba(255,255,255,.10)">
          ${s.heading ? `<h2 style="margin:0 0 14px;font-size:19px;font-weight:800;letter-spacing:-.01em">${escapeHtml(s.heading)}</h2>` : ''}
          ${s.bodyHtml}
        </section>`,
    )
    .join('');

  return `    <main style="${generatedShellStyles.main}">
      <section style="${generatedShellStyles.card}${sections.length ? ';width:min(100%,920px)' : ''}">
        <p style="${generatedShellStyles.eyebrow}">${escapeHtml(eyebrow)}</p>
        ${renderHeroShellTitle(hero, title)}
        <p style="${heroShellLeadStyle(hero)}">${escapeHtml(lead)}</p>
${children}${sectionsHtml}
        <div style="${generatedShellStyles.footer}" aria-hidden="true"><span style="${generatedShellStyles.dot}"></span><span>Загружаем интерактивную версию сайта…</span></div>
      </section>
${renderShellNavHtml(currentRoute)}
    </main>`;
}

/**
 * Текстовая копия страницы для маршрутов, чей первый экран рендерится
 * настоящими компонентами и гидратируется (scripts/ssr-entry.tsx).
 *
 * Лежит после #root: поисковику без JavaScript достаются те же разделы и
 * ссылки, что и раньше, а React её не сверяет и не трогает — `main.tsx`
 * убирает блок в кадре первого коммита, когда живые секции уже на месте.
 * Заголовка и лида здесь нет: они уже в настоящем хиро выше.
 */
function renderStaticShellAfterRoot({ sections = [], currentRoute = '' }) {
  const sectionsHtml = sections
    .map(
      (s) => `
        <section${s.id ? ` id="${escapeHtml(s.id)}"` : ''} style="margin-top:30px;padding-top:24px;border-top:1px solid rgba(255,255,255,.10)">
          ${s.heading ? `<h2 style="margin:0 0 14px;font-size:19px;font-weight:800;letter-spacing:-.01em">${escapeHtml(s.heading)}</h2>` : ''}
          ${s.bodyHtml}
        </section>`,
    )
    .join('');

  // Страница статьи приходит с полным текстом в #root — ей остаются только
  // ссылки на разделы, пустая карточка была бы видна без JavaScript.
  const card = sections.length
    ? `\n      <section aria-label="Текстовая версия страницы" style="${generatedShellStyles.card};width:min(100%,920px)">${sectionsHtml}</section>`
    : '';
  const mainStyle = sections.length
    ? ` style="${generatedShellStyles.main};min-height:0"`
    : '';
  return `    <div id="ww-static-shell"${mainStyle}>${card}
${renderShellNavHtml(currentRoute)}
    </div>`;
}

/**
 * Ссылки на остальные разделы прямо в статической оболочке.
 *
 * Оболочка отдаётся до выполнения скриптов, и раньше на страницах услуг, FAQ и
 * калькуляторов в ней не было **ни одной** внутренней ссылки: шапка и подвал
 * появляются только после запуска React. Поисковому роботу с посадочной
 * страницы было некуда идти, вес между страницами не передавался, а обход
 * держался на одной карте сайта.
 *
 * Это те же адреса, что и в готовом подвале, — подмены содержимого нет.
 */
const SHELL_NAV_LINKS = [
  { href: '/', label: 'Главная' },
  { href: '/meta-ads/', label: 'Реклама в Meta' },
  { href: '/meta-apps/', label: 'Реклама приложений' },
  { href: '/online-schools/', label: 'Онлайн-школы' },
  { href: '/google-ads/', label: 'Google Ads' },
  { href: '/consult/', label: 'Консультация' },
  { href: '/cases/', label: 'Кейсы' },
  { href: '/blog/', label: 'Блог' },
  { href: '/faq/', label: 'Вопросы и ответы' },
  { href: '/marketing-glossary/', label: 'Словарь метрик' },
  { href: '/calculator/', label: 'Калькулятор бюджета' },
  { href: '/roi-calculator/', label: 'Калькулятор окупаемости' },
  { href: '/about/', label: 'Обо мне' },
  { href: '/privacy-policy/', label: 'Конфиденциальность' },
  { href: '/offer/', label: 'Оферта' },
  { href: '/cookie-policy/', label: 'Политика cookie' },
];

function renderShellNavHtml(currentRoute) {
  const normalized = String(currentRoute || '').replace(/\/+$/, '') || '/';
  const links = SHELL_NAV_LINKS
    .filter((link) => link.href.replace(/\/+$/, '') !== normalized || link.href === '/')
    .map((link) => `<a href="${link.href}">${escapeHtml(link.label)}</a>`)
    .join('<span aria-hidden="true"> · </span>');

  return `      <nav aria-label="Разделы сайта" style="margin:22px auto 0;max-width:920px;text-align:center;font-size:13px;line-height:2;color:rgba(148,163,184,.75)">
        <style>#ww-static-shell a{color:rgba(148,163,184,.92);text-decoration:none}</style>
        ${links}
      </nav>`;
}

// ─── Рендер разделов из реальных данных сайта (для ботов/ИИ без выполнения JS) ──

const contentStyles = {
  cardBox: 'padding:14px 16px;border-radius:14px;border:1px solid rgba(255,255,255,.10);background:rgba(255,255,255,.03)',
  heading3: 'margin:0 0 6px;font-size:15px;font-weight:700',
  body: 'margin:0;color:rgba(226,232,240,.82);line-height:1.65',
  muted: 'color:rgba(148,163,184,.75);font-size:13px',
  statValue: 'font-weight:800;font-size:21px',
  statLabel: 'font-size:12px;color:rgba(148,163,184,.75)',
};

function renderStatsHtml(stats = []) {
  if (!stats.length) return '';
  return `<div style="display:flex;gap:26px;margin-top:18px;flex-wrap:wrap">${stats
    .map((s) => `<div><div style="${contentStyles.statValue}">${escapeHtml(s.value)}</div><div style="${contentStyles.statLabel}">${escapeHtml(s.label)}</div></div>`)
    .join('')}</div>`;
}

function renderParagraphsHtml(paragraphs = []) {
  return paragraphs.map((p) => `<p style="margin:0 0 12px;${contentStyles.body}">${escapeHtml(String(p))}</p>`).join('');
}

function renderBadgeHtml(badge) {
  if (!badge) return '';
  return `<p style="margin:0 0 10px;${contentStyles.muted};font-weight:700">${escapeHtml(badge)}</p>`;
}

function renderActionLabelsHtml(labels = []) {
  const visible = labels.map((label) => String(label || '').trim()).filter(Boolean);
  if (!visible.length) return '';
  return `<p style="margin:12px 0 0;${contentStyles.muted}">${visible.map((label) => escapeHtml(label)).join(' · ')}</p>`;
}

function renderBenefitsHtml(benefits = []) {
  if (!Array.isArray(benefits) || !benefits.length) return '';
  return `<div style="display:grid;gap:10px;margin-top:14px">${benefits.map((benefit) => `
    <div style="${contentStyles.cardBox}">
      <h3 style="${contentStyles.heading3}">${escapeHtml(benefit.title)}</h3>
      <p style="${contentStyles.body}">${escapeHtml(benefit.description)}</p>
    </div>`).join('')}</div>`;
}

function renderHeroBodyHtml(hero, hidden) {
  const labels = [!hidden.includes('contact') && hero.primaryButton, !hidden.includes('cases') && hero.secondaryButton].filter(Boolean);
  return `${renderBadgeHtml(hero.badge)}${renderStatsHtml(hero.stats)}${renderActionLabelsHtml(labels)}`;
}

function renderServiceCardsHtml(cards = []) {
  return `<div style="display:grid;gap:14px">${cards
    .map(
      (c) => `
        <div style="${contentStyles.cardBox}">
          <h3 style="${contentStyles.heading3}">${escapeHtml(c.title)}</h3>
          <p style="${contentStyles.body};margin-bottom:8px">${escapeHtml(c.description)}</p>
          <p style="${contentStyles.muted}">${(c.features || []).map((f) => escapeHtml(f)).join(' · ')}</p>
        </div>`,
    )
    .join('')}</div>`;
}

function renderCaseItemsHtml(items = []) {
  return `<div style="display:grid;gap:14px">${items
    .map(
      (c) => `
        <div style="${contentStyles.cardBox}">
          <h3 style="${contentStyles.heading3}">${escapeHtml(c.title)} <span style="font-weight:400;${contentStyles.muted}">· ${escapeHtml(c.category)}</span></h3>
          <p style="${contentStyles.body};margin-bottom:8px">${escapeHtml(c.description)}</p>
          <p style="${contentStyles.muted}">${(c.stats || []).map((s) => `${escapeHtml(s.label)}: <strong>${escapeHtml(s.value)}</strong>`).join(' · ')}</p>
        </div>`,
    )
    .join('')}</div>`;
}

function renderTestimonialsHtml(items = []) {
  return `<div style="display:grid;gap:14px">${items
    .map(
      (t) => `
        <div style="${contentStyles.cardBox}">
          <p style="${contentStyles.body};margin-bottom:8px">«${escapeHtml(t.text)}»</p>
          <p style="${contentStyles.muted}">${escapeHtml(t.name)}, ${escapeHtml(t.position)} — ${escapeHtml(t.company)}</p>
        </div>`,
    )
    .join('')}</div>`;
}

function renderTestimonialsSection(content, items = []) {
  return `${renderBadgeHtml(content.badge)}<p style="${contentStyles.body};margin-bottom:14px">${escapeHtml(content.description)}</p>${renderStatsHtml(content.stats)}${renderTestimonialsHtml(items)}`;
}

function renderFaqListHtml(faqs = [], categories = []) {
  const orderedCategories = [
    ...categories,
    ...faqs.map((item) => item.category).filter((category) => category && !categories.includes(category)),
  ];

  return [...new Set(orderedCategories)]
    .map((category) => {
      const items = faqs.filter((item) => item.category === category);
      if (!items.length) return '';
      const categoryId = escapeStructuredId(category) || fallbackFaqId(category);
      return `
        <section aria-labelledby="faq-category-${categoryId}" style="margin-bottom:28px">
          <h2 id="faq-category-${categoryId}" style="margin:0 0 12px;font-size:21px;font-weight:800">${escapeHtml(category)}</h2>
          ${items.map((item) => {
            const id = escapeStructuredId(item.id || fallbackFaqId(item.question));
            return `
              <details id="faq-${id}" style="${contentStyles.cardBox};margin-bottom:12px;scroll-margin-top:96px">
                <summary style="cursor:pointer;font-weight:700;font-size:15px">${escapeHtml(item.question)}</summary>
                <p style="margin:10px 0 0;${contentStyles.body}">${escapeHtml(item.answer)}</p>
                ${(item.details || []).length ? `<ul style="margin:8px 0 0;padding-left:20px;${contentStyles.body}">${item.details.map((detail) => `<li>${escapeHtml(detail)}</li>`).join('')}</ul>` : ''}
                ${(item.relatedTermIds || []).length ? `<p style="margin:10px 0 0;${contentStyles.muted}"><strong>Термины:</strong> ${item.relatedTermIds.map((termId) => `<a href="/marketing-glossary/#term-${escapeStructuredId(termId)}">${escapeHtml(termId)}</a>`).join(' · ')}</p>` : ''}
              </details>`;
          }).join('')}
        </section>`;
    })
    .join('');
}

function renderGlossaryListHtml(terms = [], sections = [], sources = []) {
  const sectionById = new Map(sections.map((section) => [section.id, section]));
  const sourceById = new Map(sources.map((source) => [source.id, source]));

  return sections
    .map((section) => {
      const sectionTerms = terms.filter((term) => term.primarySection === section.id);
      if (!sectionTerms.length) return '';
      return `
        <section aria-labelledby="glossary-section-${escapeStructuredId(section.id)}" style="margin-bottom:32px">
          <h2 id="glossary-section-${escapeStructuredId(section.id)}" style="margin:0 0 12px;font-size:21px;font-weight:800">${escapeHtml(section.label)}</h2>
          <div style="display:grid;gap:12px">
            ${sectionTerms.map((term) => {
              const termSources = (term.sourceIds || []).map((sourceId) => sourceById.get(sourceId)).filter(Boolean);
              return `
                <details id="term-${escapeStructuredId(term.id)}" style="${contentStyles.cardBox};scroll-margin-top:96px">
                  <summary style="cursor:pointer;font-weight:700;font-size:15px">
                    <h3 style="margin:0;display:inline;font-size:15px;font-weight:700">${escapeHtml(glossaryTermLabel(term))}</h3>
                    <span style="font-weight:400;${contentStyles.muted}"> · ${escapeHtml(sectionById.get(term.primarySection)?.label || term.primarySection)} · ${escapeHtml(term.category)}</span>
                  </summary>
                  ${term.disambiguation ? `<p style="margin:10px 0 0;${contentStyles.muted}"><strong>Не путать:</strong> ${escapeHtml(term.disambiguation)}</p>` : ''}
                  <p style="margin:10px 0 0;${contentStyles.body}">${escapeHtml(term.definition)}</p>
                  ${term.simple ? `<p style="margin-top:6px;${contentStyles.body}"><strong>Просто:</strong> ${escapeHtml(term.simple)}</p>` : ''}
                  ${term.formula ? `<p style="margin-top:6px;${contentStyles.muted}"><strong>Формула:</strong> <code>${escapeHtml(term.formula)}</code></p>` : ''}
                  ${term.useWhen ? `<p style="margin-top:6px;${contentStyles.muted}"><strong>Практика:</strong> ${escapeHtml(term.useWhen)}</p>` : ''}
                  ${(term.caveats || []).length ? `<ul style="margin:8px 0 0;padding-left:20px;${contentStyles.muted}">${term.caveats.map((caveat) => `<li>${escapeHtml(caveat)}</li>`).join('')}</ul>` : ''}
                  ${(term.aliases || []).length ? `<p style="margin-top:6px;${contentStyles.muted}"><strong>Также ищут:</strong> ${term.aliases.map((alias) => escapeHtml(`${alias.value}${alias.scope ? ` (${alias.scope})` : ''}`)).join(', ')}</p>` : ''}
                  ${(term.relatedIds || []).length ? `<p style="margin-top:6px;${contentStyles.muted}"><strong>Связанные:</strong> ${term.relatedIds.map((relatedId) => `<a href="#term-${escapeStructuredId(relatedId)}">${escapeHtml(relatedId)}</a>`).join(' · ')}</p>` : ''}
                  ${termSources.length ? `<p style="margin-top:8px;${contentStyles.muted}"><strong>Официальные источники:</strong> ${termSources.map((source) => `<a href="${escapeHtml(source.url)}" rel="noopener noreferrer">${escapeHtml(source.publisher)}</a>`).join(' · ')} · проверено ${escapeHtml(term.reviewedAt)}</p>` : ''}
                </details>`;
            }).join('')}
          </div>
        </section>`;
    })
    .join('');
}

function renderServicePageSections(config, applyLandingLayout) {
  const testimonialContent = config.service === 'meta-apps'
    ? config.metaAppsTestimonials
    : config.defaultTestimonials;
  const hidden = config.hiddenSections || [];
  const sections = [
    { heading: null, bodyHtml: renderHeroBodyHtml(config.hero, hidden) },
    {
      layoutSection: 'services',
      heading: config.services.titlePrefix ? `${config.services.titlePrefix} ${config.services.titleAccent}` : 'Что входит',
      bodyHtml: `${renderBadgeHtml(config.services.badge)}<p style="${contentStyles.body};margin-bottom:14px">${escapeHtml(config.services.description)}</p>${renderServiceCardsHtml(config.services.cards)}`,
    },
    {
      layoutSection: 'cases',
      heading: config.cases.titlePrefix ? `${config.cases.titlePrefix} ${config.cases.titleAccent}` : 'Кейсы',
      bodyHtml: `${renderBadgeHtml(config.cases.badge)}<p style="${contentStyles.body};margin-bottom:14px">${escapeHtml(config.cases.description)}</p>${renderCaseItemsHtml(config.cases.items)}`,
    },
    {
      layoutSection: 'cta',
      heading: config.cta.title,
      bodyHtml: `${renderBadgeHtml(config.cta.badge)}<p style="${contentStyles.body}">${escapeHtml(config.cta.description)}</p>${hidden.includes('contact') ? '' : renderActionLabelsHtml([config.cta.button])}`,
    },
    {
      layoutSection: 'testimonials',
      heading: [testimonialContent.titlePrefix, testimonialContent.titleAccent].filter(Boolean).join(' ') || 'Отзывы клиентов',
      bodyHtml: renderTestimonialsSection({ ...testimonialContent, stats: config.defaultTestimonialsStats }, config.testimonialItems),
    },
    {
      layoutSection: 'contact',
      heading: [config.contact.titlePrefix, config.contact.titleAccent].filter(Boolean).join(' ') || 'Обсудить задачу',
      bodyHtml: `${renderBadgeHtml(config.contact.badge)}<p style="${contentStyles.body};margin-bottom:10px">${escapeHtml(config.contact.description)}</p><ul style="margin:0;padding-left:20px;${contentStyles.body}">${config.contact.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join('')}</ul>`,
    },
  ];
  // Полоса полезных ссылок стоит после формы заявки и перед подвалом, как в
  // ServiceLandingPage, и несёт ровно тот текст, что видит человек.
  const practice = {
    heading: config.practice.title,
    bodyHtml: `<ul>${config.practice.links.map(({ href, label }) => `<li><a href="${escapeHtml(href)}">${escapeHtml(label)}</a></li>`).join('')}</ul>`,
  };
  return [...applyLandingLayout(sections.map((section) => [section.layoutSection ?? null, section]), config), practice];
}

function renderHomeSections(content, latestArticles, layout, applyLandingLayout) {
  const sections = [
    {
      id: 'services',
      layoutSection: 'services',
      heading: [content.services.titlePrefix, content.services.titleAccent].filter(Boolean).join(' ') || 'Услуги',
      bodyHtml: `${renderBadgeHtml(content.services.badge)}<p style="${contentStyles.body};margin-bottom:14px">${escapeHtml(content.services.description)}</p>${renderServiceCardsHtml(content.services.cards)}`,
    },
    {
      heading: [content.cases.titlePrefix, content.cases.titleAccent].filter(Boolean).join(' ') || 'Кейсы',
      id: 'cases',
      layoutSection: 'cases',
      bodyHtml: `${renderBadgeHtml(content.cases.badge)}<p style="${contentStyles.body};margin-bottom:14px">${escapeHtml(content.cases.description)}</p>${renderCaseItemsHtml(content.cases.items)}`,
    },
    {
      layoutSection: 'cta',
      heading: content.callToAction.title,
      bodyHtml: `${renderBadgeHtml(content.callToAction.badge)}<p style="${contentStyles.body}">${escapeHtml(content.callToAction.description)}</p>${layout.hiddenSections?.includes('contact') ? '' : renderActionLabelsHtml([content.callToAction.button])}`,
    },
    {
      heading: [content.testimonials.titlePrefix, content.testimonials.titleAccent].filter(Boolean).join(' ') || 'Отзывы клиентов',
      id: 'about',
      layoutSection: 'testimonials',
      bodyHtml: renderTestimonialsSection(content.testimonials, content.testimonialItems),
    },
  ];

  if (latestArticles.length) {
    sections.push({
      heading: 'Последние статьи блога',
      id: 'blog',
      bodyHtml: `<div style="display:grid;gap:10px">${latestArticles
        .slice(0, 6)
        .map((a) => `<a href="${getArticlePath(a)}" style="display:block;${contentStyles.cardBox};color:#f8fafc;text-decoration:none">${escapeHtml(a.title)}</a>`)
        .join('')}</div>`,
    });
  }

  sections.push({
    id: 'contact',
    layoutSection: 'contact',
    heading: [content.contact.titlePrefix, content.contact.titleAccent].filter(Boolean).join(' '),
    bodyHtml: `${renderBadgeHtml(content.contact.badge)}<p style="${contentStyles.body}">${escapeHtml(content.contact.description)}</p>${renderBenefitsHtml(content.contact.benefits)}`,
  });

  return applyLandingLayout(sections.map((section) => [section.layoutSection ?? null, section]), layout);
}

function renderLegalSection(reactComponent) {
  const innerHtml = ReactDOMServer.renderToStaticMarkup(React.createElement(reactComponent));
  return [
    {
      heading: null,
      bodyHtml: `<div style="color:rgba(226,232,240,.85);line-height:1.75">${innerHtml}</div><style>h2{margin:22px 0 10px;font-size:18px} ul,ol{padding-left:20px} table{border-collapse:collapse;width:100%} th,td{border:1px solid rgba(255,255,255,.14);padding:8px 10px;text-align:left;font-size:13px} code{background:rgba(255,255,255,.08);padding:1px 5px;border-radius:4px}</style>`,
    },
  ];
}

function documentTitle(title) {
  const normalized = String(title || '').trim();
  if (!normalized || normalized === 'Whale Wizard') return normalized || 'Whale Wizard';
  return `${normalized} | Whale Wizard`;
}

// Поясняющая строка («supporting») в <h1> не входит — в живой странице она
// стоит отдельным абзацем под заголовком; в статике попадает в лид.
function heroHeading(hero = {}) {
  if (Array.isArray(hero.titleLines) && hero.titleLines.length > 0) {
    const lines = hero.titleLines
      .filter((line) => line?.tone !== 'supporting')
      .map((line) => String(line?.text || '').trim())
      .filter(Boolean);
    if (lines.length > 0) return lines.join(' ');
  }
  return [hero.titlePrefix, hero.titleAccent].map((part) => String(part || '').trim()).filter(Boolean).join(' ');
}

function heroSupportingText(hero = {}) {
  if (!Array.isArray(hero.titleLines)) return '';
  return hero.titleLines
    .filter((line) => line?.tone === 'supporting')
    .map((line) => String(line?.text || '').trim())
    .filter(Boolean)
    .join(' ');
}

// Названия услуг — на языке запросов, а не внутренних терминов: по ним
// поиск и ИИ-ответы сопоставляют страницу с тем, что печатает клиент.
const SERVICE_TYPE_LABELS = {
  'meta-ads': 'Таргетированная реклама в Instagram и Facebook (Meta Ads)',
  'meta-apps': 'Продвижение мобильных приложений в Meta Ads (iOS и Android)',
  'online-schools': 'Продвижение онлайн-школ в Meta Ads и Google Ads',
  'google-ads': 'Контекстная реклама в Google Ads',
  consult: 'Консультация по рекламе и аудит рекламного кабинета',
};

// Кому адресована услуга и что она стоит — для Service JSON-LD. Цена есть
// только у консультации: у ведения она зависит от бюджета и объёма работ,
// а выдуманная «от …» нарушила бы правило сайта не придумывать числа.
const SERVICE_SCHEMA_DETAILS = {
  'meta-ads': { audience: 'Бизнес, e-commerce, инфобизнес и B2B, которым нужны заявки и продажи из Instagram и Facebook' },
  'meta-apps': { audience: 'Команды iOS- и Android-приложений, которым нужны платящие пользователи, а не дешёвые установки' },
  'online-schools': { audience: 'Онлайн-школы, авторы курсов и EdTech-проекты, которым нужны окупаемые регистрации и оплаты по CRM' },
  'google-ads': { audience: 'Услуги, B2B и интернет-магазины, которых уже ищут в Google' },
  consult: {
    audience: 'Владельцы бизнеса, специалисты, ведущие рекламу сами, и таргетологи',
    offer: { price: '70', priceCurrency: 'USD', description: 'Консультация 60–90 минут: аудит рекламного кабинета или разбор одного главного вопроса' },
  },
};

const BREADCRUMB_LABELS = {
  '/blog': 'Блог',
  '/cases': 'Кейсы',
  '/about': 'Обо мне',
  '/faq': 'Вопросы и ответы',
  '/marketing-glossary': 'Словарь маркетинга',
  '/calculator': 'Калькулятор бюджета',
  '/roi-calculator': 'Калькулятор ROI',
  '/privacy-policy': 'Политика конфиденциальности',
  '/offer': 'Публичная оферта',
  '/cookie-policy': 'Политика cookie',
};

async function renderStaticPages(baseHtml, { content, latestArticles, publishedContent = {} }) {
  // Маршруты, первый экран которых рисуют настоящие компоненты, а браузер
  // гидратирует. Список живёт в scripts/ssr-entry.tsx рядом с рендером.
  const ssrRoutes = new Set(content.SSR_ROUTES || []);
  // Главная показывает не весь блог, а закреплённые владельцем (или 15
  // последних) — тем же правилом, что и живая карусель в Blog.tsx.
  const homeArticles = content.selectHomeArticles(latestArticles);
  const serviceStaticPage = (service) => {
    const sourceConfig = content.pageConfigs[service];
    if (!sourceConfig) throw new Error(`Missing page config for ${service}`);
    const contentKey = `service:${service}`;
    const publishedOverride = publishedContent[contentKey] ?? null;
    const config = {
      ...mergePublishedContent(sourceConfig, publishedOverride),
      service,
      practice: content.serviceSearchContent[service],
      defaultTestimonials: content.defaultTestimonialsContent,
      defaultTestimonialsStats: content.defaultTestimonialsStats,
      metaAppsTestimonials: content.META_APPS_TESTIMONIAL_CONTENT,
      testimonialItems: content.testimonialsData,
    };

    const route = `/${service}`;
    const serviceName = String(config.seo.title || '').trim() || heroHeading(config.hero);

    return {
      route,
      title: documentTitle(config.seo.title),
      description: config.seo.description,
      h1: heroHeading(config.hero),
      hero: config.hero,
      lead: config.hero.paragraphs.map((paragraph) => String(paragraph)).filter(Boolean).join(' '),
      sections: renderServicePageSections(config, content.applyLandingLayout),
      siteContentSeed: { key: contentKey, content: publishedOverride },
      breadcrumbName: serviceName,
      extraJsonLd: [
        buildServiceJsonLd(route, {
          name: serviceName,
          description: config.seo.description,
          serviceType: SERVICE_TYPE_LABELS[service] || serviceName,
          ...(SERVICE_SCHEMA_DETAILS[service] || {}),
        }),
      ],
    };
  };

  const homeOverride = publishedContent['site:home'];
  const aboutOverride = publishedContent['site:about'];
  const about = mergePublishedContent(content.ABOUT_DEFAULTS, aboutOverride);
  const homeContent = {
    hero: mergePublishedContent(content.defaultHeroContent, homeOverride?.hero),
    services: mergePublishedContent(content.defaultServicesContent, homeOverride?.services),
    cases: mergePublishedContent(content.defaultCasesContent, homeOverride?.cases),
    callToAction: mergePublishedContent(content.defaultCallToActionContent, homeOverride?.callToAction),
    testimonials: mergePublishedContent({
      ...content.defaultTestimonialsContent,
      stats: content.defaultTestimonialsStats,
    }, homeOverride?.testimonials),
    testimonialItems: content.testimonialsData,
    contact: mergePublishedContent(content.defaultContactContent, homeOverride?.contact),
  };
  // Тот же дефолт, что в Home.tsx и AdminContentControl.tsx (HOME_SEO).
  // Заголовок главной собирается по общему правилу «текст | Whale Wizard»:
  // отдельный формат «Whale Wizard — …» прятал поисковую фразу за брендом.
  const homeSeo = mergePublishedContent({
    title: 'Таргетолог Meta Ads и Google Ads — реклама',
    description: 'Настраиваю и веду рекламу в Instagram, Facebook и Google для бизнеса и мобильных приложений: заявки, продажи, установки. Pixel, Conversions API, GA4 и данные CRM. Удалённо, по всему миру.',
  }, homeOverride?.seo);
  const homeDocumentTitle = documentTitle(homeSeo.title);

  const faqOverride = publishedContent['site:faq'];
  const faqItems = Array.isArray(faqOverride?.items) && faqOverride.items.length > 0
    ? faqOverride.items
    : content.faqs;
  const faqSeo = mergePublishedContent({
    title: content.FAQ_SEO.title,
    description: content.FAQ_SEO.description,
  }, faqOverride?.seo);

  const staticPages = [
    {
      route: '/',
      title: homeDocumentTitle,
      description: homeSeo.description,
      h1: heroHeading(homeContent.hero),
      hero: homeContent.hero,
      lead: homeContent.hero.paragraphs.map((paragraph) => String(paragraph)).join(' '),
      sections: renderHomeSections(homeContent, homeArticles, homeOverride ?? {}, content.applyLandingLayout),
      siteContentSeed: { key: 'site:home', content: homeOverride ?? null },
      articleSeed: homeArticles,
    },
    // Тексты повторяют `PAGE_COPY` и `<SEO>` в компонентах страниц: боту без
    // JavaScript и браузеру с ним должна доставаться одна и та же страница.
    // Две страницы калькулятора нарочно разведены по темам — бюджет и
    // окупаемость — иначе поиск считал их дубликатами и держал в выдаче одну.
    {
      route: '/calculator',
      title: documentTitle('Калькулятор бюджета рекламы Google и Meta'),
      description: 'Посчитайте, сколько нужно бюджета на рекламу в Instagram, Facebook и Google, сколько заявок и продаж он даст в трёх сценариях и сколько стоит ведение. По вашим цифрам, а не по средним по рынку.',
      h1: 'Калькулятор рекламного бюджета',
      lead: 'Укажите медиабюджет, площадки и задачу — калькулятор даст ориентир по стоимости ведения Google Ads и Meta Ads, а вкладка «Прогноз» покажет, сколько заявок и продаж принесёт бюджет в осторожном, базовом и сильном сценарии.',
      extraJsonLd: [buildFaqJsonLd(content.CALCULATOR_GUIDE_FAQS?.budget || [], '/calculator')],
    },
    {
      route: '/roi-calculator',
      title: documentTitle('Калькулятор ROI, ROMI и ROAS рекламы'),
      description: 'Калькулятор ROI, ROMI и ROAS рекламы: рассчитайте окупаемость и точку безубыточности с учётом ведения, креативов, сервисов, налогов и комиссий — по своим цифрам, а не по средним по рынку.',
      h1: 'Калькулятор окупаемости ROI и ROMI',
      lead: 'Подставьте расход рекламных кабинетов, выручку, средний чек и маржу, добавьте ведение, креативы, сервисы и налоги — калькулятор покажет ROAS, полный ROMI и точку безубыточности по вашим цифрам, а не по средним по рынку.',
      extraJsonLd: [buildFaqJsonLd(content.CALCULATOR_GUIDE_FAQS?.roi || [], '/roi-calculator')],
    },
    serviceStaticPage('meta-ads'),
    serviceStaticPage('meta-apps'),
    serviceStaticPage('online-schools'),
    serviceStaticPage('google-ads'),
    serviceStaticPage('consult'),
    {
      route: '/about',
      title: documentTitle(about.seo.title),
      description: about.seo.description,
      h1: about.aboutIntro.title,
      lead: about.aboutIntro.lead,
      siteContentSeed: { key: 'site:about', content: aboutOverride ?? null },
    },
    {
      route: '/faq',
      title: documentTitle(faqSeo.title),
      description: faqSeo.description,
      h1: content.FAQ_SEO.h1,
      lead: content.FAQ_SEO.lead,
      sections: [{ heading: null, bodyHtml: renderFaqListHtml(faqItems, content.FAQ_CATEGORIES) }],
      siteContentSeed: { key: 'site:faq', content: faqOverride ?? null },
      extraJsonLd: [buildFaqJsonLd(faqItems)],
    },
    {
      route: '/marketing-glossary',
      title: documentTitle(content.MARKETING_GLOSSARY_SEO.title),
      description: content.MARKETING_GLOSSARY_SEO.description,
      h1: content.MARKETING_GLOSSARY_SEO.h1,
      lead: content.MARKETING_GLOSSARY_SEO.lead,
      sections: [{
        heading: null,
        bodyHtml: renderGlossaryListHtml(content.marketingGlossary, content.GLOSSARY_SECTIONS, content.glossarySources),
      }],
      extraJsonLd: [buildGlossaryJsonLd(content.marketingGlossary)],
    },
    {
      route: '/privacy-policy',
      title: 'Политика конфиденциальности | Whale Wizard',
      description: 'Порядок обработки персональных данных, cookie, аналитики и заявок на сайте Whale Wizard: какие данные собираются, зачем и как их удалить.',
      h1: 'Политика конфиденциальности и обработки персональных данных',
      lead: `Условия обработки персональных данных. Редакция от ${content.LEGAL_UPDATED_AT}`,
      sections: renderLegalSection(content.PrivacyPolicyContent),
    },
    {
      route: '/offer',
      title: 'Публичная оферта | Whale Wizard',
      description: 'Условия оказания услуг по настройке и ведению рекламы: порядок оплаты, сроки, ответственность сторон и права на рекламные материалы.',
      h1: 'Публичная оферта',
      lead: `Официальные условия оказания услуг. Редакция от ${content.LEGAL_UPDATED_AT}`,
      sections: renderLegalSection(content.OfferContent),
    },
    {
      route: '/cookie-policy',
      title: 'Политика использования cookie | Whale Wizard',
      description: 'Какие cookie, пиксели и счётчики использует сайт, зачем они нужны и как в один клик изменить своё согласие на их использование.',
      h1: 'Политика использования файлов cookie',
      lead: `Правила использования cookie и аналитических технологий. Редакция от ${content.LEGAL_UPDATED_AT}`,
      sections: renderLegalSection(content.CookiePolicyContent),
    },
    {
      route: '/thank-you',
      title: 'Спасибо за заявку | Whale Wizard',
      description: 'Страница подтверждения отправки заявки.',
      h1: 'Спасибо за заявку',
      lead: 'Заявка отправлена. Эта служебная страница закрыта от индексации.',
      noIndex: true,
    },
    {
      route: '/admin',
      title: 'Admin | Whale Wizard',
      description: 'Служебная панель управления контентом.',
      h1: 'Admin',
      lead: 'Служебная панель управления контентом. Эта страница закрыта от индексации.',
      noIndex: true,
    },
    {
      // Кадр точного предпросмотра редактора страниц. Без своего каталога
      // iframe получал бы в production 404: SPA-фолбэка в _redirects нет.
      route: '/admin/content-preview',
      title: 'Предпросмотр редактора | Whale Wizard',
      description: 'Служебный предпросмотр редактора страниц.',
      h1: 'Предпросмотр редактора',
      lead: 'Служебный кадр предпросмотра. Эта страница закрыта от индексации.',
      noIndex: true,
    },
  ];

  for (const page of staticPages) {
    const breadcrumbName = page.breadcrumbName || BREADCRUMB_LABELS[page.route];
    const pageJsonLd = [
      ...(page.extraJsonLd || []),
      ...(!page.noIndex && breadcrumbName
        ? [buildStaticBreadcrumbJsonLd(page.route, breadcrumbName)]
        : []),
    ];

    const hydratable = ssrRoutes.has(page.route);
    let bodyHtml;
    if (page.route === '/admin/content-preview') {
      bodyHtml = `    <h1 style="position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0">${escapeHtml(page.h1)}</h1>`;
    } else if (hydratable) {
      bodyHtml = await content.renderRoute(page.route, {
        siteContent: page.siteContentSeed || null,
        articleSeed: page.articleSeed ? page.articleSeed.map(toInlineArticleSummary) : null,
      });
      if (bodyHtml.includes(SSR_ASSET_PLACEHOLDER)) {
        throw new Error(`Server-rendered ${page.route} references a bundled image; its URL would differ from the browser build and break hydration.`);
      }
      const MARKETING_HERO_ROUTES = new Set(['/', '/meta-ads', '/meta-apps', '/online-schools', '/google-ads', '/consult']);
      if (MARKETING_HERO_ROUTES.has(page.route) && !bodyHtml.includes('id="hero"')) {
        throw new Error(`Server-rendered ${page.route} has no hero: the generated first screen is incomplete.`);
      }
      if (!/<h1[\s>]/.test(bodyHtml)) {
        throw new Error(`Server-rendered ${page.route} has no h1: the generated first screen is incomplete.`);
      }
    } else {
      bodyHtml = renderGeneratedShell({
        title: page.h1,
        lead: page.lead,
        hero: page.hero,
        eyebrow: page.noIndex ? 'Служебная страница' : 'Whale Wizard',
        sections: page.sections || [],
        currentRoute: page.route,
      });
    }

    writeRoute(
      page.route,
      htmlTemplate({
        title: page.title,
        description: page.description,
        canonicalPath: page.route,
        noIndex: Boolean(page.noIndex),
        extraJsonLd: pageJsonLd,
        headExtra: [
          page.siteContentSeed
            ? renderSiteContentSeed(page.siteContentSeed.key, page.siteContentSeed.content)
            : '',
          page.articleSeed
            ? renderArticleSeed(page.articleSeed.map(toInlineArticleSummary))
            : '',
        ].filter(Boolean).join('\n'),
        imagePreloads: HERO_PRELOADS[page.route] || [],
        fontPreloads: (() => {
          const heroPreloads = resolveHeroFontPreloads(page.hero);
          const routePreloads = ROUTE_FONT_PRELOADS[page.route] || [];
          return [...new Set([...routePreloads, ...heroPreloads])];
        })(),
        heroFontCss: resolveHeroFontFaceCss(page.hero, (() => {
          const heroPreloads = resolveHeroFontPreloads(page.hero);
          const routePreloads = ROUTE_FONT_PRELOADS[page.route] || [];
          return [...new Set([...routePreloads, ...heroPreloads])];
        })()),
        baseHtml,
        bodyHtml,
        hydratable,
        afterRootHtml: hydratable
          ? renderStaticShellAfterRoot({
              // Маршруты, чьё полное содержимое уже целиком отрисовано SSR внутри #root
              // (без отложенных DeferredSection), не дублируют гигантский текст во второй раз
              // в #ww-static-shell (-216 КБ HTML на /marketing-glossary/ и -63 КБ на /faq/).
              sections: ['/faq', '/marketing-glossary', '/privacy-policy', '/offer', '/cookie-policy', '/about', '/calculator', '/roi-calculator'].includes(page.route)
                ? []
                : (page.sections || []),
              currentRoute: page.route,
            })
          : '',
        // Маркеры читает main.tsx: какой маршрут гидратировать и что петли
        // первого экрана стоят на паузе до первого коммита React.
        htmlAttributes: hydratable ? { 'data-ww-first-screen': page.route, 'data-ww-prehydrate': '1' } : null,
      }),
    );
  }

  return staticPages;
}

async function renderArticleListPage({ articles, seedArticles = articles, route, title, description, h1, lead, eyebrow, emptyText }, baseHtml, content) {
  const seedSummaries = seedArticles.map(toInlineArticleSummary);
  const bodyHtml = await content.renderRoute(route, { articleSeed: seedSummaries });
  if (bodyHtml.includes(SSR_ASSET_PLACEHOLDER)) {
    throw new Error(`Server-rendered ${route} references a bundled image; its URL would differ from the browser build and break hydration.`);
  }
  if (!/<h1[\s>]/.test(bodyHtml)) {
    throw new Error(`Server-rendered ${route} has no h1: the generated first screen is incomplete.`);
  }

  const collectionUrl = `${SITE_URL}${withTrailingSlashIfStaticRoute(route)}`;
  const collectionJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: title.replace(/\s*\|\s*Whale Wizard$/i, ''),
    description,
    url: collectionUrl,
    inLanguage: 'ru',
    isPartOf: {
      '@type': 'WebSite',
      '@id': `${SITE_URL}/#website`,
    },
    publisher: {
      '@type': 'Organization',
      '@id': `${SITE_URL}/#organization`,
      name: 'Whale Wizard',
    },
    mainEntity: {
      '@type': 'ItemList',
      numberOfItems: articles.length,
      itemListElement: seedArticles.map((article, index) => ({
        '@type': 'ListItem',
        position: index + 1,
        url: `${SITE_URL}${getArticlePath(article)}`,
        name: article.title,
      })),
    },
  };

  writeRoute(
    route,
    htmlTemplate({
      title,
      description,
      canonicalPath: route,
      extraJsonLd: [buildStaticBreadcrumbJsonLd(route, BREADCRUMB_LABELS[route] || h1), collectionJsonLd],
      // The generated list and React's first frame use the same build snapshot.
      // Runtime summaries then revalidate it silently after mount.
      headExtra: renderArticleSeed(seedSummaries),
      baseHtml,
      bodyHtml,
      hydratable: true,
      afterRootHtml: renderStaticShellAfterRoot({ sections: [], currentRoute: route }),
      htmlAttributes: {
        'data-ww-first-screen': route,
        'data-ww-prehydrate': '1',
      },
    }),
  );
}

async function renderArticlePages(articles, baseHtml, content) {
  for (const article of articles) {
    const path = getArticlePath(article);
    const articleTitle = `${article.seoTitle || article.title} | Whale Wizard`;
    const articleDescription = article.seoDescription || article.description;
    const isCase = isCaseArticle(article);
    const articleFaqJsonLd = isCase ? null : buildFaqJsonLd(article.faq || [], path);
    const coverPreload = resolveArticleCoverPreload(article);
    // Ровно та статья, что уедет в <script id="ww-article-seed">: сервер
    // рендерит из неё, браузер читает её же — после JSON, чтобы undefined и
    // прочие несериализуемые мелочи не отличали разметку сборки от браузера.
    const seedArticle = JSON.parse(JSON.stringify(article));

    // Страница статьи рендерится настоящим BlogPage и гидратируется, как и
    // маркетинговые страницы: раньше до React читатель видел общую карточку
    // «Загружаем…», а текст появлялся через несколько секунд.
    const bodyHtml = await content.renderRoute(path, { articleSeed: seedArticle });
    if (bodyHtml.includes(SSR_ASSET_PLACEHOLDER)) {
      throw new Error(`Server-rendered ${path} references a bundled image; its URL would differ from the browser build and break hydration.`);
    }
    if (!/<h1[\s>]/.test(bodyHtml) || !/blog-page--article|case-article-page/.test(bodyHtml)) {
      throw new Error(`Server-rendered ${path} has no article markup: the generated first screen is incomplete.`);
    }
    if (bodyHtml.includes('<script')) {
      throw new Error(`Server-rendered ${path} carries a <script> tag: the article sanitizer did not run.`);
    }

    writeRoute(
      path,
      htmlTemplate({
        title: articleTitle,
        description: articleDescription,
        canonicalPath: path,
        ogType: 'article',
        // og:image остаётся исходным адресом: превью в мессенджерах и соцсетях
        // уже закэшированы по нему, а вес там не критичен.
        ogImage: article.image,
        imagePreloads: coverPreload ? [coverPreload] : [],
        articlePublishedTime: toIsoDate(article.publishedAt) || toIsoDate(article.date),
        articleModifiedTime: effectiveArticleModified(article),
        articleSection: article.category,
        extraJsonLd: [
          buildArticleJsonLd(article),
          buildBreadcrumbJsonLd(article),
          articleFaqJsonLd,
        ].filter(Boolean),
        // Данные самой статьи едут вместе со страницей. Раньше приложение
        // рисовало текст только после ответа /api/articles — лишний запрос
        // стоял ровно посреди пути к первой отрисовке.
        headExtra: renderArticleSeed(isCase ? toInlineCaseSeed(seedArticle) : seedArticle),
        baseHtml,
        bodyHtml,
        hydratable: true,
        afterRootHtml: renderStaticShellAfterRoot({ sections: [], currentRoute: path }),
        // Версия статьи в разметке: сервер (article-page.ts) подменяет
        // встроенную статью живой, и если владелец правил её после сборки,
        // main.tsx строит страницу заново вместо гидратации старого текста.
        htmlAttributes: {
          'data-ww-first-screen': path,
          'data-ww-prehydrate': '1',
          'data-ww-article-version': String(content.articleVersion(seedArticle)),
        },
      }),
    );
  }
}

// Встроенный список каждой страницы — ровно то, что она показывает первым
// экраном: блогу первые BLOG_PAGE_SIZE статей, кейсам — кейсы. Остальное
// догружается в фоне кратким списком из API. Список ссылок для роботов в
// статической оболочке остаётся полным.
function listSeeds(articles, blogPageSize) {
  return {
    '/blog': articles.filter((article) => !isCaseArticle(article)).slice(0, blogPageSize),
    '/cases': articles.filter(isCaseArticle),
  };
}

async function renderBlogPages(articles, baseHtml, content) {
  const blogPageSize = content.BLOG_PAGE_SIZE;
  const blogArticles = articles.filter((article) => !isCaseArticle(article));
  const caseArticles = articles.filter(isCaseArticle);
  const seeds = listSeeds(articles, blogPageSize);

  await renderArticleListPage({
    articles: blogArticles,
    seedArticles: seeds['/blog'],
    route: '/blog',
    title: 'Блог о таргете Meta Ads и Google Ads | Whale Wizard',
    description: 'Статьи о рекламе в Instagram, Facebook и Google Ads: запуск, снижение цены заявки, аналитика, продвижение мобильных приложений. Практика без воды и обещаний.',
    h1: 'Решения для реальных задач',
    lead: 'Выберите, что нужно решить. Покажу разборы, которые помогают принять решение, а не пересказывают справку рекламного кабинета.',
    eyebrow: 'Практический блог',
    emptyText: 'Статьи скоро появятся.',
  }, baseHtml, content);

  await renderArticleListPage({
    articles: caseArticles,
    seedArticles: seeds['/cases'],
    route: '/cases',
    title: 'Кейсы по таргету Meta Ads и Google Ads | Whale Wizard',
    description: 'Кейсы рекламы в Instagram, Facebook и Google: задача, бюджет, цена заявки, ROI и что сработало. Премиум-услуги, e-commerce, инфобизнес, B2C, мобильные приложения.',
    h1: 'Найдите кейс, похожий на ваш проект',
    lead: 'Фильтруйте по нише и каналу. В карточках указаны только опубликованные показатели проекта.',
    eyebrow: 'Кейсы Whale Wizard',
    emptyText: 'Кейсы скоро появятся.',
  }, baseHtml, content);

  await renderArticlePages(articles, baseHtml, content);
}

/**
 * Ранние подсказки (Early Hints, 103) для первого кадра.
 *
 * Cloudflare собирает заголовок Link из тегов modulepreload в HTML сам, но
 * таблицы стилей и картинку первого экрана в него не берёт — а именно они
 * нужны первому кадру раньше любого JavaScript. Здесь в dist/_headers для
 * каждой готовой страницы дописывается правило Link с preload главного CSS,
 * таблиц маршрута и картинок первого экрана без медиа-условий (условные
 * пары «телефон/десктоп» в заголовке не выразить — телефон скачал бы обе).
 * Имена файлов с хешами известны только после сборки, поэтому правила пишет
 * генератор, а не public/_headers. Предел Cloudflare — 2000 символов на
 * строку заголовка, стережёт generated-seo.test.js.
 */
function writeEarlyHints(staticPages, baseHtml) {
  const headersPath = join(DIST_DIR, '_headers');
  if (!existsSync(headersPath)) return;
  const globalCss = baseHtml.match(/<link[^>]+rel="stylesheet"[^>]+href="(\/assets\/[^"]+\.css)"/i)?.[1];
  const blocks = [];
  for (const page of staticPages) {
    if (page.noIndex) continue;
    const routeCss = collectRouteManifestItems(page.route)
      .flatMap((item) => (Array.isArray(item.css) ? item.css : []))
      .map((file) => `/${file}`);
    const stylesheets = [...new Set([globalCss, ...routeCss].filter(Boolean))];
    // Только картинки без медиа-условий: заголовок не умеет выбирать по ширине
    // экрана, и телефон скачал бы десктопную пару.
    const rawImages = (HERO_PRELOADS[page.route] || []);
    const images = rawImages
      .filter((preload) => !preload.media)
      .map((preload) => preload.href);
    const hints = [
      ...stylesheets.map((href) => `<${href}>; rel=preload; as=style; crossorigin`),
      ...images.map((href) => `<${href}>; rel=preload; as=image`),
    ];
    if (!hints.length) continue;
    const line = `  Link: ${hints.join(', ')}`;
    if (line.length > 1900) continue;
    blocks.push(`${withTrailingSlashIfStaticRoute(page.route)}\n${line}`);
  }
  if (!blocks.length) return;
  const current = readFileSync(headersPath, 'utf8').replace(/\s+$/, '');
  const note = '# Ранние подсказки первого кадра — пишет scripts/generate-pages.js на сборке.';
  writeFileSync(headersPath, `${current}\n\n${note}\n${blocks.join('\n\n')}\n`, 'utf8');
}

function writeRobots() {
  // `/admin` закрыт от индексации заголовком `noindex` в самой разметке, а не
  // запретом обхода. Причина та же, по которой так же поступили с `/api/*`:
  // запрещённую в robots.txt страницу робот не скачивает и потому не видит
  // `noindex` — и адрес может попасть в выдачу пустым, если на него откуда-то
  // сошлётся ссылка. Разрешённый обход служебной страницы безвреден: там
  // статическая оболочка, а `noindex` робот прочитает и выполнит.
  // Помощники на основе ИИ названы поимённо намеренно. Раньше они попадали под
  // общее `User-agent: *` и обходили сайт «по умолчанию»: ни разрешить
  // осознанно, ни закрыть отдельного робота было нельзя. Сейчас доступ открыт
  // всем перечисленным — чтобы ответы про рекламу ссылались на этот сайт, — и
  // каждому явно показан путь к машинному описанию.
  const aiAgents = ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-SearchBot', 'Claude-User',
    'PerplexityBot', 'Perplexity-User', 'Google-Extended', 'Applebot-Extended', 'CCBot',
    'Bytespider', 'meta-externalagent', 'Amazonbot', 'YandexAdditional', 'DuckAssistBot', 'MistralAI-User'];

  const robots = `User-agent: *
Allow: /
Sitemap: ${SITE_URL}/sitemap.xml

# AI assistants: machine-readable site context and content index
# ${SITE_URL}/llms.txt
# ${SITE_URL}/llms-full.txt
${aiAgents.map((agent) => `
User-agent: ${agent}
Allow: /`).join('')}
`;

  writeFileSync(join(DIST_DIR, 'robots.txt'), robots, 'utf8');
}

function routeIndexPath(route) {
  return route === '/' ? join(DIST_DIR, 'index.html') : join(DIST_DIR, route.replace(/^\//, ''), 'index.html');
}

function assertFileContains(pathname, markers, label) {
  if (!existsSync(pathname)) throw new Error(`${label} is missing at ${pathname}`);
  // Неразрывные пробелы ставит типографика при выводе («в Meta», «20 %»):
  // для проверки текста они равны обычным, иначе маркер заголовка не находится.
  const plain = (value) => String(value).replace(/ |&nbsp;|&#160;/g, ' ');
  const html = plain(readFileSync(pathname, 'utf8'));
  const missing = markers.filter((marker) => !html.includes(plain(marker)));
  if (missing.length > 0) {
    throw new Error(`${label} is missing required markers: ${missing.join(', ')}`);
  }
}

function validateGeneratedOutput(staticPages = [], latestArticles = [], homeArticles = latestArticles, blogPageSize = latestArticles.length) {
  assertFileContains(routeIndexPath('/'), [
    'facebook-domain-verification',
    'feed.xml',
    'googletagmanager.com',
    'mc.yandex.ru',
    'connect.facebook.net',
    '<div id="root"',
    'type="module"',
    'application/ld+json',
    '"@type":"Organization"',
    '"@type":"WebSite"',
    // Первый экран гидратируется: маркеры для main.tsx и настоящий хиро в #root.
    'data-ww-first-screen="/"',
    'data-ww-prehydrate="1"',
    'id="hero"',
    'id="ww-static-shell"',
  ], 'Generated home HTML');

  const metaAppsPage = staticPages.find((page) => page.route === '/meta-apps');
  assertFileContains(routeIndexPath('/meta-apps'), [
    escapeHtml(metaAppsPage?.h1 || ''),
    escapeHtml(metaAppsPage?.description || ''),
    `${SITE_URL}/meta-apps/`,
  ], 'Generated /meta-apps HTML');

  const onlineSchoolsPage = staticPages.find((page) => page.route === '/online-schools');
  assertFileContains(routeIndexPath('/online-schools'), [
    escapeHtml(onlineSchoolsPage?.h1 || ''),
    escapeHtml(onlineSchoolsPage?.description || ''),
    `${SITE_URL}/online-schools/`,
  ], 'Generated /online-schools HTML');

  assertFileContains(routeIndexPath('/faq'), [
    'application/ld+json',
    '"@type":"FAQPage"',
  ], 'Generated /faq HTML');

  for (const page of staticPages.filter((candidate) => candidate.siteContentSeed)) {
    const html = readFileSync(routeIndexPath(page.route), 'utf8');
    const seeds = [...html.matchAll(/<script\b[^>]*\bid=["']ww-site-content-seed["'][^>]*>([\s\S]*?)<\/script>/gi)];
    if (seeds.length !== 1) {
      throw new Error(`Generated ${page.route} HTML must contain exactly one site-content seed; found ${seeds.length}.`);
    }

    let seed;
    try {
      seed = JSON.parse(seeds[0][1]);
    } catch {
      throw new Error(`Generated ${page.route} HTML contains an invalid site-content seed.`);
    }
    if (seed?.schemaVersion !== 1 || seed?.key !== page.siteContentSeed.key) {
      throw new Error(`Generated ${page.route} HTML contains a mismatched site-content seed.`);
    }
  }

  assertFileContains(routeIndexPath('/marketing-glossary'), [
    'application/ld+json',
    'id="ld-marketing-glossary"',
    '"@type":"DefinedTermSet"',
    'id="term-meta-app-event-optimization"',
    'id="term-app-tracking-transparency"',
  ], 'Generated /marketing-glossary HTML');

  assertFileContains(routeIndexPath('/cases'), [
    `${SITE_URL}/cases/`,
    'Найдите кейс, похожий',
  ], 'Generated /cases HTML');

  const seeds = listSeeds(latestArticles, blogPageSize);
  const expectedSeedSlugs = {
    '/': homeArticles.map((article) => article.slug),
    '/blog': seeds['/blog'].map((article) => article.slug),
    '/cases': seeds['/cases'].map((article) => article.slug),
  };
  for (const route of ['/', '/blog', '/cases']) {
    const html = readFileSync(routeIndexPath(route), 'utf8');
    const seeds = [...html.matchAll(/<script\b[^>]*\bid=["']ww-article-seed["'][^>]*>([\s\S]*?)<\/script>/gi)];
    if (seeds.length !== 1) {
      throw new Error(`Generated ${route} HTML must contain exactly one article seed; found ${seeds.length}.`);
    }

    let seed;
    try {
      seed = JSON.parse(seeds[0][1]);
    } catch {
      throw new Error(`Generated ${route} HTML contains an invalid article seed.`);
    }

    if (!Array.isArray(seed) || seed.length !== expectedSeedSlugs[route].length) {
      throw new Error(`Generated ${route} HTML contains an incomplete article-list seed.`);
    }
    if (seed.some((article) => (
      article?._summary !== true
      || article?.content !== ''
      || Object.keys(article || {}).some((key) => !INLINE_ARTICLE_SUMMARY_KEYS.has(key))
    ))) {
      throw new Error(`Generated ${route} HTML article-list seed must contain summaries only.`);
    }
    if (seed.map((article) => article.slug).join('\n') !== expectedSeedSlugs[route].join('\n')) {
      throw new Error(`Generated ${route} HTML article-list seed is not synchronized with published articles.`);
    }
  }

  for (const article of latestArticles) {
    const route = getArticlePath(article);
    const html = readFileSync(routeIndexPath(route), 'utf8');
    const seeds = [...html.matchAll(/<script\b[^>]*\bid=["']ww-article-seed["'][^>]*>([\s\S]*?)<\/script>/gi)];
    if (seeds.length !== 1) {
      throw new Error(`Generated ${route} HTML must contain exactly one article seed; found ${seeds.length}.`);
    }
    const seed = JSON.parse(seeds[0][1]);
    if (Array.isArray(seed) || seed?.slug !== article.slug || seed?._summary === true) {
      throw new Error(`Generated ${route} HTML contains a mismatched article detail seed.`);
    }
  }

  assertFileContains(routeIndexPath('/thank-you'), [
    'noindex, nofollow, noarchive',
    `${SITE_URL}/thank-you/`,
  ], 'Generated /thank-you HTML');

  assertFileContains(routeIndexPath('/admin'), [
    'noindex, nofollow, noarchive',
    `${SITE_URL}/admin/`,
  ], 'Generated /admin HTML');

  // Имя файла версионируем: Telegram/соцсети кэшируют превью по URL, и без
  // смены адреса они месяцами показывают старую картинку.
  if (!existsSync(join(DIST_DIR, 'og-image-v2.jpg'))) {
    throw new Error('dist/og-image-v2.jpg is missing. OG image is unavailable.');
  }
}

/**
 * Полный текстовый свод для ИИ-ассистентов: dist/llms-full.txt.
 *
 * `llms.txt` — это оглавление: адреса и краткие описания. Ассистенту, который
 * отвечает на вопрос про рекламу, нужен сам текст, а обходить два десятка
 * страниц он обычно не станет. По соглашению рядом с оглавлением кладут полный
 * свод, и раньше этот адрес отвечал ошибкой, хотя в robots.txt на него ссылка.
 */
function toIsoDateTashkent(value) {
  if (!value) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  if (raw.length <= 10 && /^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const direct = new Date(raw);
  if (!Number.isNaN(direct.getTime())) {
    try {
      return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent' }).format(direct);
    } catch {
      return direct.toISOString().slice(0, 10);
    }
  }
  const ddmmyyyy = raw.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  if (ddmmyyyy) {
    const [, dd, mm, yyyy] = ddmmyyyy;
    return `${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`;
  }
  return null;
}

function htmlToPlainText(html) {
  if (!html) return '';
  return html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, '')
    .replace(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi, '\n\n### $1\n\n')
    .replace(/<h3\b[^>]*>([\s\S]*?)<\/h3>/gi, '\n\n#### $1\n\n')
    .replace(/<h[4-6]\b[^>]*>([\s\S]*?)<\/h[4-6]>/gi, '\n\n##### $1\n\n')
    .replace(/\s*<li\b[^>]*>([\s\S]*?)<\/li>/gi, '\n- $1')
    .replace(/<\/t[hd]>\s*<t[hd]\b[^>]*>/gi, ' | ')
    .replace(/<\/tr>/gi, '\n')
    .replace(/<\/(p|blockquote|ul|ol|figure|table)>/gi, '\n\n')
    .replace(/<hr\b[^>]*\/?>/gi, '\n\n')
    .replace(/<br\b[^>]*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(?:nbsp|amp|lt|gt|quot|#39|mdash|ndash|laquo|raquo|hellip);/g, (entity) => ({
      '&nbsp;': ' ',
      '&amp;': '&',
      '&lt;': '<',
      '&gt;': '>',
      '&quot;': '"',
      '&#39;': "'",
      '&mdash;': '—',
      '&ndash;': '–',
      '&laquo;': '«',
      '&raquo;': '»',
      '&hellip;': '…',
    }[entity] || entity))
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function writeLlmsFull(articles) {
  const llmsPath = join(DIST_DIR, 'llms.txt');
  const header = existsSync(llmsPath) ? readFileSync(llmsPath, 'utf8').trimEnd() : '';

  const parts = [header, '', '---', '', '# Full content (auto-generated at build)', ''];
  for (const article of articles) {
    const url = `${SITE_URL}${getArticlePath(article)}`;
    const kind = isCaseArticle(article) ? 'Case study' : 'Blog article';
    const title = article.seoTitle || article.title;
    const summary = article.seoDescription || article.description || '';
    const dateStr = toIsoDateTashkent(article.publishedAt) || toIsoDateTashkent(article.date) || '';

    const articleParts = [
      `## ${title}`,
      '',
      `URL: ${url}`,
      `Type: ${kind}`,
      `Category: ${article.category || ''}`,
      `Published: ${dateStr}`,
      `Summary: ${summary}`,
    ];

    if (article.summary && article.summary.trim()) {
      articleParts.push(`Short answer: ${article.summary.trim()}`);
    }

    if (Array.isArray(article.keyTakeaways) && article.keyTakeaways.length > 0) {
      const takeaways = article.keyTakeaways.filter(Boolean);
      if (takeaways.length > 0) {
        articleParts.push('', 'Key takeaways:');
        for (const t of takeaways) {
          articleParts.push(`- ${t}`);
        }
      }
    }

    const plainText = htmlToPlainText(article.content || '');
    if (plainText) {
      articleParts.push('', plainText);
    }

    if (Array.isArray(article.faq) && article.faq.length > 0) {
      const validFaq = supplementaryArticleFaq(article.content, article.faq);
      if (validFaq.length > 0) {
        articleParts.push('', 'FAQ:');
        for (const q of validFaq) {
          articleParts.push(`Q: ${q.question}`, `A: ${q.answer}`, '');
        }
      }
    }

    parts.push(articleParts.join('\n').trimEnd(), '');
  }

  writeFileSync(join(DIST_DIR, 'llms-full.txt'), `${parts.join('\n').trimEnd()}\n`, 'utf8');
}

// Дописывает в dist/llms.txt автогенерируемый индекс всех статей и кейсов,
// чтобы ИИ-ассистенты видели полное оглавление контента без обхода сайта.
function appendLlmsContentIndex(articles) {
  const llmsPath = join(DIST_DIR, 'llms.txt');
  if (!existsSync(llmsPath)) return;

  const lines = [
    '',
    '## 14) Content index (auto-generated at build)',
    '',
    `Generated: ${BUILD_DATE}. Total published items: ${articles.length}.`,
    '',
  ];

  const blogArticles = articles.filter((article) => !isCaseArticle(article));
  const caseArticles = articles.filter((article) => isCaseArticle(article));

  lines.push('### Blog articles');
  for (const article of blogArticles) {
    lines.push(`- ${SITE_URL}${getArticlePath(article)} — ${article.seoTitle || article.title}: ${article.seoDescription || article.description}`);
  }

  if (caseArticles.length > 0) {
    lines.push('', '### Case studies');
    for (const article of caseArticles) {
      lines.push(`- ${SITE_URL}${getArticlePath(article)} — ${article.seoTitle || article.title}: ${article.seoDescription || article.description}`);
    }
  }

  const marker = '## 14) Content index (auto-generated at build)';
  const existing = readFileSync(llmsPath, 'utf8').split(marker)[0].trimEnd();
  writeFileSync(llmsPath, `${existing.trimEnd()}\n${lines.join('\n')}\n`, 'utf8');
}

async function main() {
  ensureDir(DIST_DIR);

  const baseHtml = readViteIndexHtml();
  titlePrefitScript = await buildTitlePrefitScript();
  const content = await loadSiteContent();
  const articles = normalizeArticles(loadArticles())
    .filter((article) => isPublishedArticle(article))
    .map(content.correctLegacyArticleSeo);
  const publishedContent = await loadPublishedSiteContent({
    endpoint: PUBLIC_SITE_CONTENT_URL,
    snapshotPath: BUILD_SITE_CONTENT_PATH,
    timeoutMs: SITE_CONTENT_FETCH_TIMEOUT_MS,
    strict: STRICT_SITE_CONTENT,
  });

  // Для блока «Последние статьи блога» — действительно последние по дате,
  // а не первые по порядку массива из админки.
  const latestArticles = [...articles].sort(compareByPublication);

  const staticPages = await renderStaticPages(baseHtml, { content, latestArticles, publishedContent });
  await renderBlogPages(latestArticles, baseHtml, content);
  writeNotFoundPage(baseHtml);

  const articleRoutes = articles.map((article) => getArticlePath(article));
  const allRoutes = [...new Set([...STATIC_ROUTES, ...articleRoutes])];

  const articleDates = Object.fromEntries(articles.map((article) => [
    getArticlePath(article), effectiveArticleModified(article) || '',
  ]));
  writeFileSync(join(DIST_DIR, 'sitemap.xml'), content.renderSitemapXml(SITE_URL, allRoutes, articleDates), 'utf8');
  writeEarlyHints(staticPages, baseHtml);
  writeRobots();
  appendLlmsContentIndex(articles);
  writeLlmsFull(articles);
  validateGeneratedOutput(staticPages, latestArticles, content.selectHomeArticles(latestArticles), content.BLOG_PAGE_SIZE);

  if (process.env.CF_PAGES === '1' && process.env.CF_PAGES_URL) {
    const deployment = new URL(process.env.CF_PAGES_URL).hostname;
    writeFileSync(join(SCRIPTS_DIR, '../functions/_lib/static-cache-release.generated.ts'),
      `// Generated by scripts/generate-pages.js for this Cloudflare Pages deployment.\nexport const STATIC_CACHE_RELEASE: string = ${JSON.stringify(deployment)};\n`, 'utf8');
  }

  console.log(`✅ Generated ${allRoutes.length} static routes`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
