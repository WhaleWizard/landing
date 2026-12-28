import { AUTHOR_BYLINE, RUSLAN_BIO } from '../../../shared/career.mjs';
import { catalogTokens, matchesCatalogQuery } from '../../../shared/catalog-search';
import { effectiveArticleModified } from '../../../shared/article-modified.mjs';
// src/app/pages/BlogPage.tsx
import { renamedArticleSlug } from '../../../shared/article-redirects';
import { AnimatePresence, m } from 'motion/react';
import { getArticleServiceLink } from '../data/articleServiceLink';
import ArticleServiceCard from '../components/ArticleServiceCard';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Calendar,
  ChevronDown,
  Clock,
  Download,
  Handshake,
  ListTree,
  Megaphone,
  Search,
  Smartphone,
  Sparkles,
  Store,
  TrendingUp,
  X,
} from 'lucide-react';
import { useParams, useNavigate, useLocation, useNavigationType, Link} from 'react-router';
import { useEffect, useState, useDeferredValue, useRef, useCallback, useMemo, memo, lazy, Suspense, type Ref, type SyntheticEvent } from 'react';
import SEO from '../components/SEO';
import Navbar from '../components/Navbar';
import PageNav from '../components/PageNav';
import { isCaseArticle } from '../utils/articleCategory';
import { BLOG_PAGE_SIZE, blogArticleOrder, blogArticleTimestamp, parseBlogPage } from '../utils/blogListing';
import { BLOG_SECTIONS, categoryDisplayLabel, normalizeTopicId, sectionOfArticle } from '../data/blogSections';
import { articleVersion, useArticles } from '../context/ArticlesContext';
import type { Article } from '../components/hooks/useArticlesApi';
import RouteSkeleton from '../components/RouteSkeleton';
import { sanitizeHtml, sanitizeHtmlToBody } from '../utils/sanitizeHtml';
import { hasCustomCover } from '../utils/articleCover';
import { supplementaryArticleFaq } from '../../../shared/article-faq.js';
import { ARTICLE_IMAGE_SIZES, articleImageAttributes, resolveArticleImage } from '../utils/articleImages';
import { formatReadTime } from '../utils/articleMeta';
import { useAmbientVisibility } from '../components/hooks/useAmbientVisibility';
import DeferredImage from '../components/DeferredImage';
import { optimizeArticleContentImages } from '../utils/articleContentImages';
import ArticlesLoadError from '../components/ArticlesLoadError';
import { useManagedTitleFit } from '../utils/contentTypography';
import { smartTitleBreaks } from '../utils/smartTitle';
import { typographHeadingText, typographHtml, typographText } from '../utils/typography';
import { useReturnTo, withReturnTo } from '../utils/siteNavigation';
import { useDialogFocus, useDialogScrollLock } from '../components/hooks/useDialogFocus';
import { articleDisplayDate } from '../utils/articleDate';
import { useIsomorphicLayoutEffect } from '../utils/isomorphicLayoutEffect';
import { hasGeneratedFirstScreen, isInitialEntry } from '../utils/firstScreen';
import { useIsHydrating } from '../hooks/useIsHydrating';
import { preloadable } from '../utils/preloadable';
import { loadCaseArticleView } from '../utils/caseArticlePreload';
import ClientOnly from '../components/ClientOnly';
import DeferredFooter from '../components/DeferredFooter';
import AccentTitle from '../components/AccentTitle';
import '../../styles/article-extras.css';

const PlexusBackdrop = lazy(() => import('../components/PlexusBackdrop'));
// Разметка кейса тянет за собой cases-finder.css (~36 КБ). Статический импорт
// грузил его и на списке статей, где ни одного .case-article-* нет. Модуль
// готовится вместе с маршрутом (routePreload), поэтому рисуется в первом
// же коммите — и на сборке, и при гидратации страницы кейса.
const CaseArticleView = preloadable(loadCaseArticleView);
const SITE_URL = 'https://www.whalewzrd.com';

// Потолок строк в заголовках. Заголовки статей приходят из CMS и бывают
// сколь угодно длинными: без потолка самый длинный разъезжался на семь строк.
// Кегль подбирается вниз от заданного в вёрстке, вверх заголовок не растёт.
const ARTICLE_TITLE_LINES = { titleMaxLinesDesktop: 2, titleMaxLinesMobile: 3 };

type BlogTopic = {
  id: string;
  label: string;
  description: string;
  icon: typeof BarChart3;
  count: number;
};

// Иконки разделов. Сами разделы — в data/blogSections.ts: их же предлагает
// редактор статьи, и фильтр не может разойтись с тем, что выбирает автор.
const SECTION_ICONS: Record<string, typeof BarChart3> = {
  meta: Megaphone,
  apps: Smartphone,
  google: Search,
  niches: Store,
  money: TrendingUp,
  analytics: BarChart3,
  contractor: Handshake,
};

// Подписи короткие: рядом стоит слово «Сначала», и «Сначала: Сначала новые»
// читалось как ошибка, а на узком экране занимало три строки.
const BLOG_SORTS = [
  { id: 'new', label: 'новые' },
  { id: 'old', label: 'старые' },
  { id: 'short', label: 'короткие' },
] as const;

type BlogSort = (typeof BLOG_SORTS)[number]['id'];

/**
 * Раздел статьи для фильтра. У статьи ровно один раздел: раньше тема
 * угадывалась по словам, и одна статья числилась сразу в четырёх темах.
 * Статья, которая не подошла ни к одному разделу, попадает в плитку своей
 * категории — так ни одна не остаётся недоступной.
 */
function topicIdOf(article: Article): string {
  const section = sectionOfArticle(article);
  if (section) return section.id;
  return article.category ? `category:${article.category}` : '';
}

function buildBlogTopics(articles: Article[]): BlogTopic[] {
  const counts = new Map<string, number>();
  articles.forEach((article) => {
    const id = topicIdOf(article);
    if (id) counts.set(id, (counts.get(id) || 0) + 1);
  });

  const topics: BlogTopic[] = BLOG_SECTIONS
    .filter((section) => counts.has(section.id))
    .map((section) => ({
      id: section.id,
      label: section.short,
      description: section.description,
      icon: SECTION_ICONS[section.id] ?? Sparkles,
      count: counts.get(section.id) || 0,
    }));

  Array.from(counts.entries())
    .filter(([id]) => id.startsWith('category:'))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ru'))
    .forEach(([id, count]) => {
      topics.push({ id, label: id.slice('category:'.length), description: 'Отдельная тема', icon: Sparkles, count });
    });

  return topics;
}

function articleReadMinutes(article: Article): number {
  const match = String(article.readTime || '').match(/\d+/);
  return match ? Number(match[0]) : Number.POSITIVE_INFINITY;
}

// Сеть следит за собой сама, поэтому обёртке нечего хранить в состоянии.
// Прежний useInView возвращал значение в React, и страница блога
// перерисовывалась на каждом пересечении границы экрана.
function InViewPlexus({ viewportBound = false }: { viewportBound?: boolean }) {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0">
      <div className={viewportBound ? 'sticky top-0 h-[100svh] w-full' : 'absolute inset-0'}>
        <ClientOnly>
          <Suspense fallback={null}>
            <PlexusBackdrop className="absolute inset-0 h-full w-full" />
          </Suspense>
        </ClientOnly>
      </div>
    </div>
  );
}

function ArticleHeroBackdrop() {
  const ref = useRef<HTMLDivElement>(null);
  // Пятна ставит на паузу CSS по атрибуту на этой же обёртке.
  useAmbientVisibility(ref);
  return (
    <div ref={ref} aria-hidden="true" className="pointer-events-none absolute inset-0">
      {/* Пульсация — на обёртке, размытие — на неподвижном пятне внутри: размытие рисуется один раз, а не на каждом кадре прокрутки (рывки на iPhone). Вид тот же. */}
      <div className="ww-ambient-motion absolute top-0 left-1/4 w-48 h-48 md:w-96 md:h-96 animate-pulse" style={{ willChange: 'opacity' }}>
        <div className="h-full w-full rounded-full bg-primary/20 blur-[128px]" />
      </div>
      <div className="ww-ambient-motion absolute bottom-0 right-1/4 w-48 h-48 md:w-96 md:h-96 animate-pulse" style={{ animationDelay: '1s' }}>
        <div className="h-full w-full rounded-full bg-accent/20 blur-[128px]" />
      </div>
      <ClientOnly>
        <Suspense fallback={null}>
          <PlexusBackdrop className="absolute inset-0 h-full w-full" />
        </Suspense>
      </ClientOnly>
    </div>
  );
}

function normalizeTokens(value = '') {
  return String(value)
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter((token) => token.length > 2);
}

function russianCountLabel(count: number, forms: [string, string, string]) {
  const mod100 = Math.abs(count) % 100;
  const mod10 = mod100 % 10;
  const form = mod100 >= 11 && mod100 <= 14
    ? forms[2]
    : mod10 === 1
      ? forms[0]
      : mod10 >= 2 && mod10 <= 4
        ? forms[1]
        : forms[2];
  return `${count} ${form}`;
}

function buildArticleSeoTitle(article: Article | null | undefined) {
  if (article?.seoTitle?.trim()) return article.seoTitle.trim();
  return `${article?.title || 'Статья'} — ${article?.category || 'Маркетинг'}`;
}

function buildArticleSeoDescription(article: Article | null | undefined) {
  if (article?.seoDescription?.trim()) return article.seoDescription.trim();
  if (article?.summary?.trim()) return article.summary.trim();
  return article?.description || 'Практическая статья о рекламе и маркетинге.';
}


function isZipDownloadLink(href = '') {
  if (!href) return false;
  try {
    const url = new URL(href, window.location.href);
    return url.pathname.toLowerCase().endsWith('.zip');
  } catch {
    return String(href).split('?')[0].split('#')[0].toLowerCase().endsWith('.zip');
  }
}

function getDownloadFileName(href = '') {
  let pathname = 'archive.zip';
  try {
    const url = new URL(href, window.location.href);
    pathname = url.pathname.split('/').filter(Boolean).pop() || pathname;
  } catch {
    pathname = String(href).split('?')[0].split('#')[0].split('/').filter(Boolean).pop() || pathname;
  }
  // A literal percent sign in a valid file URL must not break the dialog.
  try { return decodeURIComponent(pathname); } catch { return pathname; }
}

function extractRelatedArticles(allArticles: Article[], currentArticle: Article | null | undefined) {
  if (!currentArticle) return [];
  const currentSectionId = sectionOfArticle(currentArticle)?.id;
  const currentTags = new Set((currentArticle.tags || []).map((tag) => String(tag).toLowerCase()));
  const currentTokens = new Set(normalizeTokens(`${currentArticle.title} ${currentArticle.description}`));

  return allArticles
    .filter((article) => article.slug !== currentArticle.slug)
    .map((article) => {
      const articleSectionId = sectionOfArticle(article)?.id;
      const sameSection = currentSectionId && articleSectionId
        ? Number(currentSectionId === articleSectionId) * 3
        : Number(article.category === currentArticle.category) * 3;
      const tagsScore = (article.tags || []).reduce((acc, tag) => acc + Number(currentTags.has(String(tag).toLowerCase())), 0);
      const articleTokens = normalizeTokens(`${article.title} ${article.description}`);
      const tokenScore = articleTokens.reduce((acc, token) => acc + Number(currentTokens.has(token)), 0);
      return { article, score: sameSection + tagsScore * 2 + tokenScore };
    })
    .sort((a, b) => {
      const byScore = b.score - a.score;
      if (byScore !== 0) return byScore;
      return a.article.title.localeCompare(b.article.title);
    })
    .slice(0, 3)
    .map(({ article }) => article);
}

function ArticleReadingProgress({ isCase = false }: { isCase?: boolean }) {
  const barRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const bar = barRef.current;
    if (!bar) return undefined;
    const supportsTimeline = typeof CSS !== 'undefined'
      && typeof CSS.supports === 'function'
      && CSS.supports('animation-timeline', 'scroll()');
    if (supportsTimeline) return undefined;

    let raf = 0;
    const root = document.documentElement;
    let cachedMax = Math.max(0, root.scrollHeight - window.innerHeight);
    const update = () => {
      raf = 0;
      const ratio = cachedMax > 0 ? Math.min(1, Math.max(0, window.scrollY / cachedMax)) : 0;
      bar.style.setProperty('--ww-reading-progress', ratio.toFixed(4));
    };
    const schedule = () => { if (!raf) raf = window.requestAnimationFrame(update); };
    const refresh = () => {
      cachedMax = Math.max(0, root.scrollHeight - window.innerHeight);
      schedule();
    };
    const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(refresh) : null;
    resizeObserver?.observe(root);
    update();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', refresh, { passive: true });
    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      resizeObserver?.disconnect();
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', refresh);
    };
  }, []);

  return (
    <div
      ref={barRef}
      aria-hidden="true"
      className={`ww-reading-progress fixed top-0 left-0 right-0 ${isCase ? 'z-[70]' : 'z-[60]'} h-1 origin-left bg-gradient-to-r from-primary via-accent to-secondary`}
    />
  );
}

function toIsoDate(value?: string): string | undefined {
  if (!value) return undefined;
  const raw = String(value).trim();
  if (!raw) return undefined;
  if (raw.length <= 10 && /^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const direct = new Date(raw);
  if (!Number.isNaN(direct.getTime())) {
    try {
      return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent' }).format(direct);
    } catch {
      return direct.toISOString().slice(0, 10);
    }
  }
  const match = raw.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  if (!match) return undefined;
  const [, day, month, year] = match;
  return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
}

/**
 * Картинка в разметке JSON-LD — та же, что в статической оболочке: локальный
 * WebP из манифеста, если он собран, иначе исходный адрес из CMS. Раньше
 * приложение отдавало внешний адрес, а статика — локальный файл, и Google
 * видел на одной странице две разные картинки статьи.
 */
function absoluteArticleImage(path = ''): string {
  const optimized = resolveArticleImage(path)?.src;
  if (optimized) {
    if (/^https?:\/\//i.test(optimized)) return optimized;
    return `${SITE_URL}${optimized.startsWith('/') ? optimized : `/${optimized}`}`;
  }
  if (/^https?:\/\//i.test(path)) return path;
  return `${SITE_URL}${path.startsWith('/') ? path : `/${path || 'og-image-v2.jpg'}`}`;
}



function countArticleWords(html = ''): number {
  const plain = String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .trim();
  return plain ? plain.split(/\s+/).filter(Boolean).length : 0;
}

function buildArticleStructuredData(article: Article, routeBase: '/blog' | '/cases') {
  const canonical = `${SITE_URL}${routeBase}/${article.slug}`;
  const publishedDate = toIsoDate(article.publishedAt) || toIsoDate(article.date);
  const modifiedDate = effectiveArticleModified(article);
  const wordCount = countArticleWords(article.content);
  const articleSchema = {
    '@context': 'https://schema.org',
    '@type': routeBase === '/cases' ? 'Article' : 'BlogPosting',
    headline: buildArticleSeoTitle(article),
    description: buildArticleSeoDescription(article),
    inLanguage: 'ru',
    image: [absoluteArticleImage(article.image)],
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
      description: RUSLAN_BIO,
      url: `${SITE_URL}/about/`,
      sameAs: ['https://t.me/white_rsh', 'https://instagram.com/whalewzrd'],
    },
    publisher: {
      '@type': 'Organization',
      '@id': `${SITE_URL}/#organization`,
      name: 'Whale Wizard',
      logo: { '@type': 'ImageObject', url: `${SITE_URL}/images/brand/whale-wizard.png` },
    },
    speakable: {
      '@type': 'SpeakableSpecification',
      cssSelector: article.summary?.trim() ? ['h1', '.ww-article-summary'] : ['h1'],
    },
    keywords: article.tags || [],
    articleSection: article.category,
  };
  const breadcrumbSchema = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Главная', item: `${SITE_URL}/` },
      { '@type': 'ListItem', position: 2, name: routeBase === '/cases' ? 'Кейсы' : 'Блог', item: `${SITE_URL}${routeBase}/` },
      { '@type': 'ListItem', position: 3, name: article.title, item: canonical },
    ],
  };
  const faqItems = (article.faq || []).filter((item) => item?.question && item?.answer);
  const faqSchema = faqItems.length > 0 ? {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqItems.map((item) => ({
      '@type': 'Question',
      name: item.question,
      acceptedAnswer: { '@type': 'Answer', text: item.answer },
    })),
  } : null;
  return { articleSchema, breadcrumbSchema, faqSchema };
}

interface ZipDownload {
  href: string;
  target: string;
  fileName: string;
}

function CaseZipWarning({ download, onClose, onConfirm, dialogRef }: {
  download: ZipDownload | null;
  onClose: () => void;
  onConfirm: () => void;
  dialogRef: Ref<HTMLDivElement>;
}) {
  return (
    <AnimatePresence>
      {download && (
        <>
          <m.div
            className="fixed inset-0 z-[1000] bg-black/75 backdrop-blur-sm"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
          />
          <m.div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="case-zip-download-warning-title"
            tabIndex={-1}
            className="fixed left-1/2 top-1/2 z-[1001] max-h-[calc(100dvh-24px)] w-[92vw] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-3xl border border-amber-400/40 bg-card shadow-2xl shadow-amber-500/10"
            initial={{ opacity: 0, scale: 0.92, y: 18 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.92, y: 18 }}
            transition={{ type: 'spring', stiffness: 320, damping: 28 }}
          >
            <div className="relative p-5 sm:p-6">
              <button type="button" onClick={onClose} className="absolute right-4 top-4 rounded-full p-2 text-muted-foreground transition-colors hover:bg-amber-400/10 hover:text-foreground" aria-label="Закрыть предупреждение">
                <X className="h-5 w-5" />
              </button>
              <div className="mb-5 flex items-start gap-4 pr-10">
                <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-amber-400/15 text-amber-300 ring-1 ring-amber-300/40">
                  <AlertTriangle className="h-8 w-8" aria-hidden="true" />
                </div>
                <div>
                  <h2 id="case-zip-download-warning-title" className="text-xl font-bold text-foreground">Проверьте ZIP-архив перед распаковкой</h2>
                  <p className="mt-1 break-words text-sm text-muted-foreground">Файл: <span className="font-medium text-foreground">{download.fileName}</span></p>
                </div>
              </div>
              <div className="rounded-2xl border border-amber-300/25 bg-amber-400/10 p-4 text-sm leading-relaxed text-foreground/90">
                <p>ZIP-архивы могут содержать разные файлы. Перед распаковкой проверьте содержимое архива.</p>
                <ul className="mt-3 list-disc space-y-1 pl-5 text-muted-foreground">
                  <li>Не открывайте файлы, которые не соответствуют описанию.</li>
                  <li>Не запускайте неизвестные установщики, скрипты или программы.</li>
                  <li>Сначала проверьте архив системной защитой.</li>
                </ul>
              </div>
              <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                <button type="button" onClick={onClose} className="rounded-xl border border-border px-5 py-3 text-sm font-medium text-foreground transition-colors hover:bg-muted/50">Отмена</button>
                <button type="button" onClick={onConfirm} className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-400 to-orange-500 px-5 py-3 text-sm font-bold text-black shadow-lg shadow-amber-500/20 transition-transform hover:scale-[1.02] active:scale-[0.98]">
                  <Download className="h-4 w-4" /> Всё понимаю, скачать ZIP
                </button>
              </div>
            </div>
          </m.div>
        </>
      )}
    </AnimatePresence>
  );
}

/**
 * Обложка не загрузилась — один раз показываем фирменную картинку (DA-148).
 * Если не загрузилась и она, останавливаемся: раньше обработчик назначал её
 * снова на каждую ошибку, и Chromium делал сотни запросов к заглушке.
 */
function showBrandCoverOnce(event: SyntheticEvent<HTMLImageElement>) {
  const image = event.currentTarget;
  if (image.dataset.wwCoverFallback) {
    // Не загрузилась и заглушка: прячем картинку, карточка остаётся с фоном.
    image.dataset.wwCoverFallback = 'failed';
    image.style.visibility = 'hidden';
    return;
  }
  image.dataset.wwCoverFallback = 'brand';
  // Набор вариантов сильнее `src`: без его снятия заглушка так и не показалась бы.
  image.removeAttribute('srcset');
  image.removeAttribute('sizes');
  image.src = '/images/brand/whale-wizard.webp';
}

const articleHtmlCache = new Map<string, { source: string; articleHtml: string; toc: { id: string; text: string }[] }>();

// Обложка в блоке «Похожие статьи»: копии нужной ширины, а без своей обложки
// или при ошибке загрузки — фирменная картинка, как в списке блога.
function RelatedCover({ image, sizes }: { image?: string | null; sizes: string }) {
  return (
    <span className="ww-arel__cover">
      <DeferredImage
        {...(image && hasCustomCover(image)
          ? articleImageAttributes(image, sizes)
          : { src: '/images/brand/whale-wizard.webp' })}
        alt=""
        loading="lazy"
        decoding="async"
        onError={showBrandCoverOnce}
      />
    </span>
  );
}

function BlogPageComponent() {
  const { slug } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const navigationType = useNavigationType();
  // Страница пришла готовой из HTML (сборка + гидратация): появления через
  // motion не играют, иначе текст уехал бы в разметку с opacity:0.
  const settledEntrance = isInitialEntry(location.key) || hasGeneratedFirstScreen(location.pathname, location.key);
  const isCasesRoute = location.pathname === '/cases' || location.pathname.startsWith('/cases/');
  const routeBase = isCasesRoute ? '/cases' : '/blog';
  const returnTo = useReturnTo(routeBase);
  const preservedCaseSearch = isCasesRoute ? location.search : '';
  const listBase = isCasesRoute ? '/cases/' : '/blog/';
  const listUrl = `${listBase}${preservedCaseSearch}`;
  const {
    articles: allArticles,
    loading,
    error: articlesError,
    refreshArticles,
    loadArticle,
    listStale,
  } = useArticles();
  const selectedArticle = useMemo(() => {
    if (!slug || loading) return null;
    return allArticles.find((article) => (
      article.slug === slug && (isCasesRoute ? isCaseArticle(article) : !isCaseArticle(article))
    )) ?? null;
  }, [allArticles, isCasesRoute, loading, slug]);
  // The generated list has no filters. Reconcile the actual URL after hydration.
  const initialSearch = useIsHydrating(!slug) ? '' : location.search;
  // Поддержка /blog?search=… — этот формат заявлен в JSON-LD SearchAction (SEO.tsx)
  const [searchQuery, setSearchQuery] = useState(() => new URLSearchParams(initialSearch).get('search') || '');
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [activeTopic, setActiveTopic] = useState(() => normalizeTopicId(new URLSearchParams(initialSearch).get('topic')));
  const [sort, setSort] = useState<BlogSort>(() => {
    const requested = new URLSearchParams(initialSearch).get('sort');
    return BLOG_SORTS.some((item) => item.id === requested) ? (requested as BlogSort) : 'new';
  });
  // Номер шага списка привязан к набору фильтров: сменили тему, поиск или
  // порядок — список снова начинается с первого шага, без отдельного эффекта.
  const [pageState, setPageState] = useState(() => {
    const params = new URLSearchParams(initialSearch);
    return {
      key: `${normalizeTopicId(params.get('topic'))}|${params.get('sort') || 'new'}|${(params.get('search') || '').trim()}`,
      page: parseBlogPage(params.get('page')),
    };
  });
  const [showAllTopics, setShowAllTopics] = useState(false);
  const internalSearchRef = useRef<string | null>(null);
  const hydratedSearchRef = useRef(initialSearch);
  const skipUrlWriteRef = useRef(false);
  const [urlSyncRevision, setUrlSyncRevision] = useState(0);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [pendingZipDownload, setPendingZipDownload] = useState<{ href: string; target: string; fileName: string } | null>(null);
  // The case view is lazy: its DOM can arrive after this page's first effect.
  // A callback ref lets the link handler attach when that content really mounts.
  const [contentNode, contentRef] = useState<HTMLDivElement | null>(null);
  const articleTitleRef = useRef<HTMLHeadingElement | null>(null);
  const articleTitleFit = useManagedTitleFit<HTMLHeadingElement>(ARTICLE_TITLE_LINES, { minFontSize: 17 });
  // Тот же элемент нужен и для подгонки кегля, и для переноса фокуса на
  // заголовок после открытия статьи.
  const setArticleTitleRef = useCallback((node: HTMLHeadingElement | null) => {
    articleTitleRef.current = node;
    articleTitleFit(node);
  }, [articleTitleFit]);
  // Санитизация + оглавление: проставляем id всем h2, чтобы работали якоря
  const { articleHtml, toc } = useMemo(() => {
    if (!selectedArticle || selectedArticle._summary) return { articleHtml: '', toc: [] };
    const content = selectedArticle.content || '';
    const cached = articleHtmlCache.get(selectedArticle.slug);
    if (cached?.source === content) return cached;

    // Fast-path for initial SSR hydration: if the server-rendered article content
    // already exists in the pre-hydrated DOM for this exact article, adopt it directly.
    // This avoids running two heavy DOMPurify sanitization passes and image AST queries during initial page boot.
    if (!cached && typeof document !== 'undefined') {
      const generatedVersion = document.documentElement.dataset.wwArticleVersion;
      if (hasGeneratedFirstScreen(location.pathname, location.key)
        && generatedVersion === String(articleVersion(selectedArticle))) {
        const existingContainer = document.querySelector('.case-article-content, .blog-article-content');
        if (existingContainer && existingContainer.innerHTML.length > 0) {
          const headings = Array.from(existingContainer.querySelectorAll('h2'));
          const items = headings.map((heading, index) => {
            const text = heading.textContent?.trim() || `Раздел ${index + 1}`;
            const id = heading.id || `razdel-${index + 1}`;
            return { id, text };
          });
          const result = { source: content, articleHtml: existingContainer.innerHTML, toc: items };
          articleHtmlCache.set(selectedArticle.slug, result);
          return result;
        }
      }
    }

    try {
      // Первый проход отдаёт уже очищенное дерево: лишний разбор строки через
      // DOMParser между двумя очистками стоил открытию статьи заметный кусок
      // главного потока на телефоне, а безопасности не добавлял.
      const body = sanitizeHtmlToBody(content);
      const headings = Array.from(body.querySelectorAll('h2'));
      const items = headings.map((heading, index) => {
        const text = heading.textContent?.trim() || `Раздел ${index + 1}`;
        const id = heading.id || `razdel-${index + 1}`;
        heading.id = id;
        return { id, text };
      });
      optimizeArticleContentImages(body);
      // Второй проход санитайзера — не перестраховка, а закрытие разрыва.
      // Между первой очисткой и вставкой в страницу разметка сериализуется и
      // разбирается заново, а DOMPurify прямо предупреждает: часть конструкций
      // переживает очистку и меняет смысл при повторном разборе. Здесь
      // санитайзер — последнее, что трогает строку перед вставкой.
      //
      // Подсказки загрузки картинок при этом не теряются: `decoding` и
      // `fetchpriority` внесены во все три списка разрешённых атрибутов.
      // Типографика — при выводе, а не в санитайзере: редактор работает с
      // исходником и не должен сохранять неразрывные пробелы в базу (CL-26, CL-30).
      return {
        articleHtml: typographHtml(sanitizeHtml(body.innerHTML)),
        toc: items.map((item) => ({ ...item, text: typographHeadingText(item.text) })),
      };
    } catch {
      return { articleHtml: typographHtml(sanitizeHtml(content)), toc: [] };
    }
  }, [location.key, location.pathname, selectedArticle]);

  // Предыдущий материал: наверх прокручивает только настоящая смена статьи
  // (открыли или закрыли), а не смена типа навигации. Раньше первое изменение
  // фильтра после возврата по истории (POP → REPLACE) прокручивало список
  // наверх ещё раз (аудит F-003/F-004).
  const previousSlugRef = useRef<{ slug: string | undefined; mounted: boolean }>({ slug, mounted: false });
  useIsomorphicLayoutEffect(() => {
    const previous = previousSlugRef.current;
    const slugChanged = previous.slug !== slug;
    const firstRender = !previous.mounted;
    previousSlugRef.current = { slug, mounted: true };
    // PUSH/REPLACE открывают новый материал с начала до первого кадра. При POP
    // позицию восстанавливает ScrollRestoration: без этой проверки возврат из
    // статьи всегда перебрасывал список наверх уже после восстановления.
    if (navigationType === 'POP') return;
    if (!firstRender && !slugChanged) return;
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [navigationType, slug]);

  useEffect(() => {
    document.body.dataset.blogRoute = slug ? 'article' : 'list';
    return () => {
      delete document.body.dataset.blogRoute;
    };
  }, [slug]);

  // Материал не найден. Переименованный уводит на новый адрес (DA-150), а
  // снятый с публикации больше не возвращает молча в список (DA-145): адрес
  // остаётся, страница говорит, что материал недоступен, и даёт ссылку к списку.
  const renamedTo = slug && !selectedArticle ? renamedArticleSlug(slug) : null;
  useEffect(() => {
    if (renamedTo && !loading) navigate(`${routeBase}/${renamedTo}${location.search}`, { replace: true });
  }, [location.search, loading, navigate, renamedTo, routeBase]);

  useEffect(() => {
    if (!slug || !selectedArticle?._summary) return;
    void loadArticle(slug).catch(() => undefined);
  }, [loadArticle, selectedArticle?._summary, slug]);

  useEffect(() => {
    if (!selectedArticle) return;
    articleTitleRef.current?.focus({ preventScroll: true });
  }, [contentNode, selectedArticle]);

  useEffect(() => {
    if (!contentNode) return undefined;
    const syncScrollableTables = () => {
      for (const table of contentNode.querySelectorAll('table')) {
        const overflows = table.scrollWidth > table.clientWidth + 1;
        if (overflows) {
          if (!table.hasAttribute('tabindex')) table.tabIndex = 0;
          if (!table.hasAttribute('aria-label') && !table.querySelector('caption')) {
            table.setAttribute('aria-label', 'Таблица');
          }
        } else if (table.getAttribute('tabindex') === '0') {
          table.removeAttribute('tabindex');
        }
      }
    };
    syncScrollableTables();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncScrollableTables) : null;
    observer?.observe(contentNode);
    window.addEventListener('resize', syncScrollableTables, { passive: true });
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', syncScrollableTables);
    };
  }, [articleHtml, contentNode]);

  useEffect(() => {
    if (!selectedArticle) {
      document.getElementById('ld-article')?.remove();
      document.getElementById('ld-faq-page')?.remove();
      const existingBreadcrumbs = document.getElementById('ld-breadcrumbs');
      const listBreadcrumbPayload = {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Главная', item: `${SITE_URL}/` },
          { '@type': 'ListItem', position: 2, name: routeBase === '/cases' ? 'Кейсы' : 'Блог', item: `${SITE_URL}${routeBase}/` },
        ],
      };
      if (existingBreadcrumbs instanceof HTMLScriptElement) {
        existingBreadcrumbs.textContent = JSON.stringify(listBreadcrumbPayload);
      } else {
        const script = document.createElement('script');
        script.id = 'ld-breadcrumbs';
        script.type = 'application/ld+json';
        script.textContent = JSON.stringify(listBreadcrumbPayload);
        document.head.appendChild(script);
      }
      return;
    }

    const { articleSchema, breadcrumbSchema, faqSchema } = buildArticleStructuredData(
      selectedArticle,
      routeBase as '/blog' | '/cases',
    );
    const entries = [
      ['ld-article', articleSchema],
      ['ld-breadcrumbs', breadcrumbSchema],
      ['ld-faq-page', faqSchema],
    ] as const;

    for (const [id, payload] of entries) {
      const existing = document.getElementById(id);
      if (!payload) {
        existing?.remove();
        continue;
      }
      const script = existing instanceof HTMLScriptElement ? existing : document.createElement('script');
      script.id = id;
      script.type = 'application/ld+json';
      script.textContent = JSON.stringify(payload);
      if (!script.isConnected) document.head.appendChild(script);
    }

    return () => {
      document.getElementById('ld-article')?.remove();
      document.getElementById('ld-faq-page')?.remove();
    };
  }, [selectedArticle, routeBase]);

  useEffect(() => {
    // Узел запоминается сразу: к моменту уборки ссылка в ref может быть уже
    // пустой, и слушатель снимался бы не с того элемента.
    const content = contentNode;
    if (!content || !selectedArticle) return;

    const handler = (event: MouseEvent) => {
      const target = event.target;
      const link = target instanceof Element ? target.closest('a') : null;
      const href = link?.getAttribute('href') || '';
      if (href === '/#contact') {
        event.preventDefault();
        // Хеш сохраняется, а не отбрасывается ради последующего поиска секции:
        // главная поднимает адресуемый блок сразу, и переход не зависит от
        // того, успел ли загрузиться её чанк.
        navigate('/#contact');
        return;
      }

      if (isZipDownloadLink(href)) {
        event.preventDefault();
        setPendingZipDownload({
          href: (link as HTMLAnchorElement | null)?.href || href,
          target: link?.getAttribute('target') || '_blank',
          fileName: getDownloadFileName(href),
        });
      }
    };

    content.addEventListener('click', handler);
    return () => content.removeEventListener('click', handler);
  }, [contentNode, selectedArticle, navigate]);

  const goToBlogList = useCallback(() => returnTo.goBack(), [returnTo]);

  const openRelatedArticle = useCallback((nextSlug: string) => {
    navigate(`${routeBase}/${nextSlug}${preservedCaseSearch}`, {
      state: withReturnTo(location),
    });
  }, [location, navigate, preservedCaseSearch, routeBase]);

  const goToContact = useCallback(() => {
    navigate('/#contact');
  }, [navigate]);

  const closeZipWarning = useCallback(() => {
    setPendingZipDownload(null);
  }, []);

  const confirmZipDownload = useCallback(() => {
    if (!pendingZipDownload?.href) return;
    const href = pendingZipDownload.href;
    const target = pendingZipDownload.target;
    setPendingZipDownload(null);
    if (target === '_blank') {
      window.open(href, '_blank', 'noopener,noreferrer');
      return;
    }
    window.location.href = href;
  }, [pendingZipDownload]);

  const zipDialogRef = useDialogFocus<HTMLDivElement>(Boolean(pendingZipDownload), closeZipWarning);
  useDialogScrollLock(Boolean(pendingZipDownload));

  // Сначала раздел (блог/кейсы), затем тема, затем поиск — раньше поиск
  // игнорировал раздел и на /cases находил статьи блога.
  const scopedArticles = useMemo(
    () => allArticles.filter((article) => (isCasesRoute ? isCaseArticle(article) : !isCaseArticle(article))),
    [allArticles, isCasesRoute],
  );
  const topics = useMemo(() => buildBlogTopics(scopedArticles), [scopedArticles]);
  const activeTopicRule = topics.find((topic) => topic.id === activeTopic) ?? null;
  const filteredArticles = useMemo(() => {
    const normalizedQueryTokens = catalogTokens(deferredSearchQuery);
    return scopedArticles
    .filter((article) => {
      if (activeTopicRule && topicIdOf(article) !== activeTopicRule.id) return false;
      if (normalizedQueryTokens.length === 0) return true;

      const haystack = catalogTokens([
        article.title,
        article.description,
        article.category,
        sectionOfArticle(article)?.label || '',
        Array.isArray(article.tags) ? article.tags.join(' ') : '',
        article.summary || '',
      ].join(' '));

      return matchesCatalogQuery(normalizedQueryTokens, haystack);
    })
    .sort((a, b) => {
      if (sort === 'short') return articleReadMinutes(a) - articleReadMinutes(b);
      // Та же дата и тот же порядок при равной дате, что у встроенного в
      // страницу списка (blogListing.selectBlogListSeed): иначе живой список
      // после загрузки переставил бы карточки готовой разметки.
      const difference = blogArticleTimestamp(a) - blogArticleTimestamp(b);
      if (difference !== 0) return sort === 'old' ? difference : -difference;
      return blogArticleOrder(a) - blogArticleOrder(b);
    });
  }, [activeTopicRule, deferredSearchQuery, scopedArticles, sort]);
  const relatedArticles = useMemo(
    () => extractRelatedArticles(scopedArticles, selectedArticle),
    [scopedArticles, selectedArticle],
  );
  const featuredArticle = !isCasesRoute ? filteredArticles[0] ?? null : null;
  const feedArticles = !isCasesRoute ? filteredArticles.slice(1) : filteredArticles;
  const filterKey = `${activeTopic}|${sort}|${deferredSearchQuery.trim()}`;
  const listPage = pageState.key === filterKey ? pageState.page : 1;
  // Первый шаг — главная карточка и ещё двадцать три, дальше по двадцать четыре.
  const visibleFeedCount = Math.max(0, listPage * BLOG_PAGE_SIZE - (featuredArticle ? 1 : 0));
  const visibleFeedArticles = feedArticles.slice(0, visibleFeedCount);
  const hiddenFeedCount = feedArticles.length - visibleFeedArticles.length;
  const showMoreArticles = () => setPageState({ key: filterKey, page: listPage + 1 });

  // Browser history and links can change only the query string without
  // remounting this page. Read those external changes before writing local
  // filters back, while preserving untrimmed text during the user's typing.
  useEffect(() => {
    if (slug || isCasesRoute || hydratedSearchRef.current === location.search) return;
    hydratedSearchRef.current = location.search;
    if (internalSearchRef.current === location.search) {
      internalSearchRef.current = null;
      return;
    }
    internalSearchRef.current = null;
    skipUrlWriteRef.current = true;
    const params = new URLSearchParams(location.search);
    const nextQuery = params.get('search') || '';
    const nextTopic = normalizeTopicId(params.get('topic'));
    const requestedSort = params.get('sort');
    const nextSort: BlogSort = BLOG_SORTS.some((item) => item.id === requestedSort) ? requestedSort as BlogSort : 'new';
    setSearchQuery(nextQuery);
    setActiveTopic(nextTopic);
    setSort(nextSort);
    setPageState({ key: `${nextTopic}|${nextSort}|${nextQuery.trim()}`, page: parseBlogPage(params.get('page')) });
  }, [isCasesRoute, location.search, slug]);

  // Тема, сортировка и поиск живут в адресе: такую ссылку можно отправить,
  // и она откроется с тем же набором статей. Чужие параметры (utm и прочие)
  // остаются нетронутыми.
  useEffect(() => {
    if (skipUrlWriteRef.current) {
      skipUrlWriteRef.current = false;
      setUrlSyncRevision((revision) => revision + 1);
      return;
    }
    if (slug || isCasesRoute || loading) return;

    const params = new URLSearchParams(location.search);
    const apply = (key: string, value: string) => {
      if (value) params.set(key, value);
      else params.delete(key);
    };

    apply('topic', activeTopicRule ? activeTopic : '');
    apply('sort', sort === 'new' ? '' : sort);
    apply('search', searchQuery.trim());
    apply('page', listPage > 1 ? String(listPage) : '');

    const query = params.toString();
    // Меняется только строка параметров, адрес остаётся как есть: сборка
    // отдаёт список по `/blog/`, и замена на `/blog` сразу после гидратации
    // была бы лишней навигацией (новая запись истории → прокрутка наверх при
    // перезагрузке и сброс признака «страница пришла готовой»).
    const listPathname = '/blog/';
    const nextUrl = `${listPathname}${query ? `?${query}` : ''}`;
    if (`${location.pathname}${location.search}` !== nextUrl) {
      internalSearchRef.current = query ? `?${query}` : '';
      navigate(nextUrl, { replace: true, preventScrollReset: true, state: location.state });
    }
  }, [activeTopic, activeTopicRule, isCasesRoute, listPage, loading, location.pathname, location.search, location.state, navigate, searchQuery, slug, sort, urlSyncRevision]);

  if (loading) return <RouteSkeleton />;

  if (slug && selectedArticle?._summary) {
    if (articlesError) {
      return <ArticlesLoadError onRetry={() => loadArticle(slug).then(() => undefined)} />;
    }
    return <RouteSkeleton />;
  }

  if (slug && !selectedArticle && !renamedTo) {
    if (articlesError) {
      return <ArticlesLoadError onRetry={() => loadArticle(slug).then(() => undefined)} />;
    }
    return (
      <>
        <Navbar variant="content" />
        <SEO title={`${isCasesRoute ? 'Кейс' : 'Статья'} недоступна`} url={`${routeBase}/${slug}`} noIndex />
        <section className="mx-auto max-w-2xl px-4 py-24 text-center" role="status">
          <h1 className="text-2xl font-bold text-foreground">{isCasesRoute ? 'Этот кейс недоступен' : 'Эта статья недоступна'}</h1>
          <p className="mt-3 text-muted-foreground">Возможно, материал сняли с публикации или переименовали.</p>
          <Link to={listUrl} className="mt-6 inline-flex rounded-xl border border-primary/40 bg-primary/10 px-5 py-2.5 text-sm font-semibold text-primary transition-colors hover:bg-primary/20">
            {isCasesRoute ? 'Все кейсы' : 'Все статьи блога'}
          </Link>
        </section>
        <DeferredFooter />
      </>
    );
  }

  if (selectedArticle) {
    const supplementaryFaq = supplementaryArticleFaq(articleHtml, selectedArticle.faq);
    const seoTitle = buildArticleSeoTitle(selectedArticle);
    const seoDescription = buildArticleSeoDescription(selectedArticle);
    const serviceLink = getArticleServiceLink(selectedArticle.slug, selectedArticle.category);

    if (isCasesRoute) {
      return (
        <>
          <SEO
            title={seoTitle}
            description={seoDescription}
            url={`/cases/${selectedArticle.slug}`}
            type="article"
            articlePublishedTime={toIsoDate(selectedArticle.publishedAt) || toIsoDate(selectedArticle.date)}
            articleModifiedTime={effectiveArticleModified(selectedArticle) || undefined}
            articleSection={selectedArticle.category}
          />
          <ArticleReadingProgress isCase />
          <Suspense fallback={<RouteSkeleton />}>
            <CaseArticleView
              article={selectedArticle}
              settledEntrance={settledEntrance}
              seoDescription={seoDescription}
              articleHtml={articleHtml}
              toc={toc}
              relatedArticles={relatedArticles}
              listHref={listUrl}
              relatedSearch={preservedCaseSearch}
              contentRef={contentRef}
              articleTitleRef={articleTitleRef}
              onBackToCases={goToBlogList}
              onContact={goToContact}
              onRelated={openRelatedArticle}
            />
          </Suspense>
          <CaseZipWarning
            download={pendingZipDownload}
            onClose={closeZipWarning}
            onConfirm={confirmZipDownload}
            dialogRef={zipDialogRef}
          />
        </>
      );
    }

    return (
      <>
        <Navbar variant="content" />
        <SEO
          title={seoTitle}
          description={seoDescription}
          url={`${routeBase}/${selectedArticle.slug}`}
          type="article"
          articlePublishedTime={toIsoDate(selectedArticle.publishedAt) || toIsoDate(selectedArticle.date)}
          articleModifiedTime={effectiveArticleModified(selectedArticle) || undefined}
          articleSection={selectedArticle.category}
        />
        {/* Прогресс чтения — поверх всего, тонкая градиентная полоса */}
        <ArticleReadingProgress />
        <main
          data-blog-ui="true"
          className="marketing-typography blog-page blog-page--article min-h-screen bg-background"
          style={{ contain: 'layout style paint' }}
        >
          <div className="relative overflow-hidden pb-12 pt-28 md:pb-20 md:pt-32">
            {/* Орбы + плексус только в шапке статьи — под текстом их нет, чтобы не мешать чтению */}
            <ArticleHeroBackdrop />
            <div className="relative max-w-6xl mx-auto px-4 sm:px-6">
              <PageNav
                crumbs={[
                  { label: 'Главная', to: '/' },
                  { label: 'Блог', to: '/blog/' },
                  { label: selectedArticle.title },
                ]}
                backFallback="/blog/"
                className="mb-6"
              />

              <m.div initial={settledEntrance ? false : { opacity: 0, y: 30 }} animate={settledEntrance ? undefined : { opacity: 1, y: 0 }} transition={settledEntrance ? undefined : { delay: 0.1 }} className="max-w-5xl space-y-5">
                <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm">
                  <span className="rounded-lg border border-primary/25 bg-primary/15 px-3 py-1.5 font-semibold uppercase tracking-[0.04em] text-primary">{selectedArticle.category}</span>
                  <div className="flex items-center gap-1.5 text-muted-foreground"><Clock className="h-4 w-4" /><span>{formatReadTime(selectedArticle.readTime)}</span></div>
                  <div className="flex items-center gap-1.5 text-muted-foreground"><Calendar className="h-4 w-4" /><span>{articleDisplayDate(selectedArticle)}</span></div>
                </div>
                <h1 ref={setArticleTitleRef} tabIndex={-1} data-ww-title-fit={`${ARTICLE_TITLE_LINES.titleMaxLinesMobile}/${ARTICLE_TITLE_LINES.titleMaxLinesDesktop}`} data-ww-title-fit-min="17" className="text-[clamp(1.7rem,6.8vw,2.45rem)] font-bold leading-[1.1] tracking-[-0.03em] text-foreground focus:outline-none md:max-w-4xl">{smartTitleBreaks(selectedArticle.title)}</h1>
                <p className="max-w-3xl text-pretty text-base leading-relaxed text-muted-foreground sm:text-lg md:text-xl">{typographText(seoDescription)}</p>
                <div className="flex items-center gap-3 border-t border-border/60 pt-5">
                  <img
                    src="/images/brand/whale-wizard-96.webp"
                    loading="lazy"
                    decoding="async"
                    alt=""
                    width="44"
                    height="44"
                    className="h-11 w-11 rounded-xl object-contain"
                  />
                  <div>
                    <Link to="/about/" className="text-sm font-semibold text-foreground underline-offset-4 hover:underline">Руслан · Whale Wizard</Link>
                    <p className="text-xs text-muted-foreground">{AUTHOR_BYLINE}</p>
                  </div>
                </div>
              </m.div>
            </div>
          </div>
          {hasCustomCover(selectedArticle.image) && (
            <div className="max-w-5xl mx-auto px-4 sm:px-6 mb-10">
              <div className="blog-hero-cover rounded-2xl overflow-hidden border border-border shadow-2xl">
                <img
                  {...articleImageAttributes(selectedArticle.image, ARTICLE_IMAGE_SIZES.cover)}
                  alt={selectedArticle.title}
                  loading="eager"
                  decoding="auto"
                  fetchpriority="high"
                  className="w-full h-auto object-cover max-h-[500px]"
                  onError={(event) => {
                    // Битая обложка — прячем весь блок, статья начинается с текста
                    const wrap = event.currentTarget.closest('.blog-hero-cover');
                    if (wrap instanceof HTMLElement) wrap.style.display = 'none';
                  }}
                />
              </div>
            </div>
          )}
          <m.div initial={settledEntrance ? false : { opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.3 }} className="blog-reading-wrap mx-auto max-w-6xl px-4 pb-20 sm:px-6">
            <div className="lg:grid lg:grid-cols-[minmax(0,760px)_minmax(230px,290px)] lg:items-start lg:justify-between lg:gap-12">
              <article className="min-w-0">
            {toc.length >= 3 && (
              <details className="blog-toc group mb-8 rounded-2xl border border-border bg-card/40 open:bg-card/60 transition-colors lg:hidden">
                <summary className="blog-touch-target flex cursor-pointer list-none items-center gap-2 px-5 py-4 font-semibold text-foreground">
                  <ListTree className="h-5 w-5 text-primary" aria-hidden="true" />
                  Содержание
                  <span className="ml-auto text-xs font-normal text-muted-foreground transition-transform group-open:rotate-180">▾</span>
                </summary>
                <nav aria-label="Оглавление статьи" className="px-5 pb-4">
                  <ol className="space-y-1.5 border-t border-border/60 pt-3">
                    {toc.map((item, index) => (
                      <li key={item.id}>
                        <a
                          href={`#${item.id}`}
                          className="blog-toc-link flex items-baseline gap-2.5 rounded-lg px-2 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary"
                        >
                          <span className="text-xs tabular-nums text-primary/70">{String(index + 1).padStart(2, '0')}</span>
                          <span>{item.text}</span>
                        </a>
                      </li>
                    ))}
                  </ol>
                </nav>
              </details>
            )}

            {selectedArticle.summary && (
              <aside className="ww-article-summary mb-8 rounded-2xl border border-primary/30 bg-primary/[0.08] p-5 sm:p-6">
                <p className="mb-2 text-xs font-semibold uppercase tracking-[0.1em] text-primary">Ключевой вывод</p>
                <p className="text-sm md:text-base text-foreground/90 leading-relaxed">{typographText(selectedArticle.summary)}</p>
              </aside>
            )}

            {Array.isArray(selectedArticle.keyTakeaways) && selectedArticle.keyTakeaways.length > 0 && (
              <section className="mb-8 rounded-2xl border border-border bg-card/30 p-5">
                <h2 className="text-lg font-semibold mb-3">Ключевые тезисы</h2>
                <ul className="space-y-2 list-disc pl-5 text-sm md:text-base text-muted-foreground">
                  {selectedArticle.keyTakeaways.map((point, index) => (
                    <li key={`${point}-${index}`}>{typographText(point)}</li>
                  ))}
                </ul>
              </section>
            )}

            <div
              ref={contentRef}
              className="blog-article-content max-w-none"
              dangerouslySetInnerHTML={{ __html: articleHtml }}
            />
            {serviceLink && <ArticleServiceCard serviceLink={serviceLink} />}

            {supplementaryFaq.length > 0 && (
              <section className="ww-afaq" aria-labelledby="article-faq-title">
                <div className="ww-afaq__grid">
                  <div>
                    <h2 id="article-faq-title" className="ww-afaq__title">
                      Частые <span className="ww-afaq__accent">вопросы</span>
                    </h2>
                    <p className="ww-afaq__lead">
                      Коротко о&nbsp;том, что чаще всего спрашивают после {isCasesRoute ? 'этого кейса' : 'этой статьи'}.
                    </p>
                  </div>
                  <div>
                    {supplementaryFaq.map((item, index) => (
                      <details key={`${item.question}-${index}`} className="ww-afaq__item">
                        <summary>
                          <span className="ww-afaq__num" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
                          <span>{typographText(item.question)}</span>
                          <span className="ww-afaq__toggle" aria-hidden="true">+</span>
                        </summary>
                        <p className="ww-afaq__answer">{typographText(item.answer)}</p>
                      </details>
                    ))}
                  </div>
                </div>
              </section>
            )}

            {relatedArticles.length > 0 && (() => {
              // Ссылки, а не кнопки: у кнопки нет адреса, поэтому её не видит
              // поисковик, её нельзя открыть в новой вкладке и нельзя скопировать.
              const [featured, ...rest] = relatedArticles;
              const hrefFor = (slug: string) => `${routeBase}/${slug}${preservedCaseSearch}`;
              return (
                <aside className="ww-arel" aria-labelledby="article-related-title">
                  <h2 id="article-related-title" className="ww-arel__title">{isCasesRoute ? 'Похожие кейсы' : 'Похожие статьи'}</h2>
                  <Link to={hrefFor(featured.slug)} state={withReturnTo(location)} className="ww-arel__feat">
                    <RelatedCover image={featured.image} sizes="(max-width: 699px) calc(100vw - 56px), 380px" />
                    <span>
                      <span className="ww-arel__chip">{categoryDisplayLabel(featured.category)}</span>
                      <span className="ww-arel__feat-title">{smartTitleBreaks(featured.title)}</span>
                      {featured.description && <span className="ww-arel__excerpt">{typographText(featured.description)}</span>}
                      <span className="ww-arel__meta">
                        {formatReadTime(featured.readTime)}
                        <span className="ww-arel__arrow" aria-hidden="true">→</span>
                      </span>
                    </span>
                  </Link>
                  {rest.length > 0 && (
                    <ul className="ww-arel__rows">
                      {rest.map((article) => (
                        <li key={article.slug}>
                          <Link to={hrefFor(article.slug)} state={withReturnTo(location)} className="ww-arel__row">
                            <RelatedCover image={article.image} sizes="72px" />
                            <span className="min-w-0">
                              <span className="ww-arel__row-title">{smartTitleBreaks(article.title)}</span>
                              <span className="ww-arel__meta">
                                {formatReadTime(article.readTime)}
                                <span className="ww-arel__arrow" aria-hidden="true">→</span>
                              </span>
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </aside>
              );
            })()}

            {/* Финальный CTA с плексус-сетью — после текста, чтению не мешает */}
            <div className="relative mt-12 overflow-hidden rounded-3xl border border-primary/25 bg-gradient-to-b from-primary/10 via-card/60 to-card/80 px-5 py-10 text-center sm:px-8 md:py-12">
              <InViewPlexus />
              <div className="relative z-10">
                <div className="mx-auto mb-4 inline-flex items-center gap-2 rounded-full border border-primary/30 bg-primary/10 px-4 py-1.5 text-xs font-medium text-primary">
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  Разбор по вашему проекту
                </div>
                <h2 className="text-balance text-xl font-bold text-foreground sm:text-2xl"><AccentTitle prefix="Нужно применить это к вашему проекту?" /></h2>
                <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground sm:text-base">
                  Пришлите ссылку и короткие вводные. Я посмотрю, с какого шага разумнее начать и какие данные подготовить.
                </p>
                <button
                  type="button"
                  onClick={goToContact}
                  className="blog-touch-target group relative mt-6 inline-flex items-center justify-center gap-3 overflow-hidden rounded-2xl bg-gradient-to-r from-primary to-accent px-7 py-3 font-semibold text-white shadow-xl shadow-primary/30 transition-all hover:scale-105 active:scale-95 cursor-pointer md:px-10 md:py-4"
                >
                  <span aria-hidden="true" className="block absolute inset-0 translate-x-[-120%] bg-gradient-to-r from-transparent via-white/20 to-transparent transition-transform duration-1000 group-hover:translate-x-[120%]" />
                  <span className="relative text-sm md:text-base">Обсудить проект</span>
                  <ArrowRight className="relative h-4 w-4 transition-transform group-hover:translate-x-1" aria-hidden="true" />
                </button>
              </div>
            </div>
              </article>

              {toc.length >= 3 && (
                <aside className="sticky top-24 hidden rounded-2xl border border-border/70 bg-card/35 p-4 lg:block">
                  <div className="mb-3 flex items-center gap-2 text-sm font-semibold">
                    <ListTree className="h-4 w-4 text-primary" aria-hidden="true" />
                    Содержание
                  </div>
                  <nav aria-label="Оглавление статьи">
                    <ol className="space-y-1">
                      {toc.map((item, index) => (
                        <li key={item.id}>
                          <a
                            href={`#${item.id}`}
                            className="blog-toc-link flex items-baseline gap-2 rounded-lg px-2 py-2 text-xs leading-relaxed text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary"
                          >
                            <span className="tabular-nums text-primary/70">{String(index + 1).padStart(2, '0')}</span>
                            <span>{item.text}</span>
                          </a>
                        </li>
                      ))}
                    </ol>
                  </nav>
                </aside>
              )}
            </div>
          </m.div>
        </main>
        <DeferredFooter />
        <AnimatePresence>
          {pendingZipDownload && (
            <>
              <m.div
                className="fixed inset-0 z-[1000] bg-black/75 backdrop-blur-sm"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={closeZipWarning}
              />
              <m.div
                ref={zipDialogRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby="zip-download-warning-title"
                tabIndex={-1}
                className="fixed left-1/2 top-1/2 z-[1001] max-h-[calc(100dvh-24px)] w-[92vw] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-3xl border border-amber-400/40 bg-card shadow-2xl shadow-amber-500/10"
                initial={{ opacity: 0, scale: 0.92, y: 18 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.92, y: 18 }}
                transition={{ type: 'spring', stiffness: 320, damping: 28 }}
              >
                <div className="relative p-5 sm:p-6">
                  <button
                    type="button"
                    onClick={closeZipWarning}
                    className="absolute right-4 top-4 rounded-full p-2 text-muted-foreground transition-colors hover:bg-amber-400/10 hover:text-foreground"
                    aria-label="Закрыть предупреждение"
                  >
                    <X className="h-5 w-5" />
                  </button>

                  <div className="mb-5 flex items-start gap-4 pr-10">
                    <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-amber-400/15 text-amber-300 ring-1 ring-amber-300/40">
                      <AlertTriangle className="h-8 w-8" aria-hidden="true" />
                    </div>
                    <div>
                      <h2 id="zip-download-warning-title" className="text-xl font-bold text-foreground">
                        Проверьте ZIP-архив перед распаковкой
                      </h2>
                      <p className="mt-1 text-sm text-muted-foreground break-words">
                        Файл: <span className="font-medium text-foreground">{pendingZipDownload.fileName}</span>
                      </p>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-amber-300/25 bg-amber-400/10 p-4 text-sm leading-relaxed text-foreground/90">
                    <p>
                      ZIP-архивы могут содержать разные файлы. Перед распаковкой всегда проверьте содержимое архива.
                    </p>
                    <ul className="mt-3 list-disc space-y-1 pl-5 text-muted-foreground">
                      <li>Если файлы внутри не соответствуют описанию в статье — не открывайте их.</li>
                      <li>Не запускайте установщики, скрипты или неизвестные программы из архива.</li>
                      <li>Сначала проверьте архив антивирусом или системной защитой.</li>
                    </ul>
                  </div>

                  <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                    <button
                      type="button"
                      onClick={closeZipWarning}
                      className="rounded-xl border border-border px-5 py-3 text-sm font-medium text-foreground transition-colors hover:bg-muted/50"
                    >
                      Отмена
                    </button>
                    <button
                      type="button"
                      onClick={confirmZipDownload}
                      className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-400 to-orange-500 px-5 py-3 text-sm font-bold text-black shadow-lg shadow-amber-500/20 transition-transform hover:scale-[1.02] active:scale-[0.98]"
                    >
                      <Download className="h-4 w-4" />
                      Всё понимаю, скачать ZIP
                    </button>
                  </div>
                </div>
              </m.div>
            </>
          )}
        </AnimatePresence>
      </>
    );
  }

  return (
    <>
      <Navbar variant="content" />
      <SEO
        title={isCasesRoute ? 'Кейсы по таргету Meta Ads и Google Ads' : 'Блог о таргете Meta Ads и Google Ads'}
        description={isCasesRoute ? 'Кейсы рекламы в Instagram, Facebook и Google: задача, бюджет, цена заявки, ROI и что сработало. Премиум-услуги, e-commerce, инфобизнес, B2C, мобильные приложения.' : 'Статьи о рекламе в Instagram, Facebook и Google Ads: запуск, снижение цены заявки, аналитика, продвижение мобильных приложений. Практика без воды и обещаний.'}
        url={isCasesRoute ? '/cases/' : '/blog/'}
      />
      <main
        data-blog-ui="true"
        className="marketing-typography blog-page blog-page--list relative min-h-screen overflow-x-clip bg-background px-3 pb-16 pt-28 sm:px-6 md:pb-20 md:pt-32"
        style={{ contain: 'layout style' }}
      >
        {/* Плексус-сеть на весь список: карточки почти непрозрачные, сеть видна в промежутках и не мешает чтению */}
        <InViewPlexus viewportBound />

        <div className="relative z-10 mx-auto max-w-7xl">
          <PageNav
            crumbs={[
              { label: 'Главная', to: '/' },
              { label: 'Блог' },
            ]}
            backFallback="/"
            className="mb-7"
          />
          <m.div initial={settledEntrance ? false : { opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className={isCasesRoute ? 'mb-10 text-center md:mb-14' : 'mb-8 max-w-3xl md:mb-10'}>
            <div className={`mb-4 inline-flex items-center gap-2 rounded-full border border-primary/30 bg-primary/10 px-4 py-1.5 text-xs font-medium text-primary ${isCasesRoute ? 'mx-auto' : ''}`}>
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              {isCasesRoute ? `Кейсы · ${scopedArticles.length}` : `Практический блог · ${russianCountLabel(scopedArticles.length, ['статья', 'статьи', 'статей'])}`}
            </div>
            <h1 className="text-balance text-[clamp(1.9rem,9.6vw,2.6rem)] font-bold leading-[1.14] tracking-[-0.038em] md:text-[3.25rem]">
              <AccentTitle
                prefix={isCasesRoute ? 'Кейсы и' : 'Решения для'}
                accent={isCasesRoute ? 'разборы' : 'реальных задач'}
                accentClassName="bg-gradient-to-r from-primary to-accent bg-clip-text text-transparent"
              />
            </h1>
            <p className={`mt-4 max-w-2xl text-pretty text-base leading-relaxed text-muted-foreground ${isCasesRoute ? 'mx-auto' : ''}`}>
              {isCasesRoute
                ? 'В каждом материале — исходная задача, принятые решения, цифры и ограничения результата.'
                : 'Выберите, что нужно решить. Покажу разборы, которые помогают принять решение, а не пересказывают справку рекламного кабинета.'}
            </p>
          </m.div>

          {!isCasesRoute && (
            <>
              <section aria-labelledby="blog-topic-heading" className="mb-7">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <h2 id="blog-topic-heading" className="text-sm font-semibold text-foreground">
                    О чём хотите почитать
                  </h2>
                  <button
                    type="button"
                    onClick={() => setMobileSearchOpen((open) => !open)}
                    aria-expanded={mobileSearchOpen}
                    aria-controls="blog-search-wrap"
                    className="blog-touch-target inline-flex h-10 w-10 items-center justify-center rounded-xl border border-border/80 bg-card/55 text-muted-foreground transition hover:border-primary/40 hover:text-primary sm:hidden"
                    aria-label={mobileSearchOpen ? 'Закрыть поиск' : 'Открыть поиск по статьям'}
                  >
                    <Search className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  {topics.map((topic, topicIndex) => {
                    const TopicIcon = topic.icon;
                    const isActive = activeTopic === topic.id;
                    // По умолчанию видно три темы на телефоне и четыре на планшете
                    // и выше; остальные раскрывает кнопка под списком.
                    const visibility = showAllTopics
                      ? 'flex'
                      : topicIndex < 3
                        ? 'flex'
                        : topicIndex === 3
                          ? 'hidden sm:flex'
                          : 'hidden';
                    return (
                      <button
                        key={topic.id}
                        type="button"
                        onClick={() => setActiveTopic(isActive ? '' : topic.id)}
                        aria-pressed={isActive}
                        className={`${visibility} blog-touch-target min-h-[68px] items-center gap-3 rounded-2xl border p-3.5 text-left transition ${
                          isActive
                            ? 'border-primary bg-gradient-to-r from-primary/25 to-accent/15 text-foreground shadow-lg shadow-primary/10'
                            : 'border-border/80 bg-card/55 text-muted-foreground hover:border-primary/40 hover:text-foreground'
                        }`}
                      >
                        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${isActive ? 'border-primary/40 bg-primary/15 text-primary' : 'border-border bg-background/50 text-muted-foreground'}`}>
                          <TopicIcon className="h-5 w-5" aria-hidden="true" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold">{topic.label}</span>
                          <span className="mt-0.5 block truncate text-[11px] leading-snug text-muted-foreground">{topic.description}</span>
                        </span>
                        <span className={`shrink-0 rounded-lg px-2 py-0.5 text-xs font-semibold tabular-nums ${isActive ? 'bg-primary/20 text-primary' : 'bg-background/60 text-muted-foreground'}`}>
                          {topic.count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {topics.length > 3 && (
                  <button
                    type="button"
                    onClick={() => {
                      const nextShown = !showAllTopics;
                      setShowAllTopics(nextShown);
                      // Свернули список — не оставляем активной тему, которую больше не видно.
                      if (!nextShown) {
                        const isMobile = typeof window !== 'undefined' && window.matchMedia('(max-width: 639px)').matches;
                        const visibleLimit = isMobile ? 3 : 4;
                        const hiddenIndex = topics.findIndex((topic) => topic.id === activeTopic);
                        if (hiddenIndex >= visibleLimit) setActiveTopic('');
                      }
                    }}
                    className={`blog-touch-target mt-3 inline-flex items-center gap-2 text-sm font-semibold text-primary ${topics.length > 4 ? '' : 'sm:hidden'}`}
                    aria-expanded={showAllTopics}
                  >
                    {showAllTopics ? 'Свернуть темы' : `Показать все темы · ${topics.length}`}
                    <ChevronDown className={`h-4 w-4 transition-transform ${showAllTopics ? 'rotate-180' : ''}`} aria-hidden="true" />
                  </button>
                )}

                {/* Порядок статей. Сделан кнопками, а не системным списком:
                    <select> выбивается из тёмного оформления сайта. */}
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium text-muted-foreground">Сначала:</span>
                  {BLOG_SORTS.map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      onClick={() => setSort(option.id)}
                      aria-pressed={sort === option.id}
                      className={`blog-touch-target inline-flex items-center rounded-full border px-3.5 text-xs font-medium transition ${
                        sort === option.id
                          ? 'border-primary bg-primary/15 text-primary'
                          : 'border-border/80 bg-card/55 text-muted-foreground hover:border-primary/40 hover:text-foreground'
                      }`}
                    >
                      {option.label}
                    </button>
                  ))}
                  {(activeTopic || searchQuery.trim()) && (
                    <button
                      type="button"
                      onClick={() => { setActiveTopic(''); setSearchQuery(''); }}
                      className="blog-touch-target inline-flex items-center gap-1.5 rounded-full border border-border/80 bg-card/55 px-3.5 text-xs font-medium text-muted-foreground transition hover:border-primary/40 hover:text-foreground"
                    >
                      Сбросить <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  )}
                  <span className="ml-auto text-xs text-muted-foreground" role="status" aria-live="polite">
                    {russianCountLabel(filteredArticles.length, ['материал', 'материала', 'материалов'])}
                  </span>
                </div>
              </section>

              <div id="blog-search-wrap" className={`relative mb-8 ${mobileSearchOpen ? 'block' : 'hidden sm:block'}`}>
                <label htmlFor="blog-search" className="sr-only">Поиск по статьям</label>
                <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <input
                  id="blog-search"
                  name="search"
                  type="search"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="Поиск по теме, каналу или метрике"
                  className="h-12 w-full rounded-2xl border border-border bg-card/70 pl-11 pr-4 text-sm outline-none backdrop-blur-sm focus:border-primary focus:ring-2 focus:ring-primary/15 md:text-base"
                />
              </div>

              {articlesError && scopedArticles.length === 0 ? (
                <ArticlesLoadError onRetry={refreshArticles} />
              ) : scopedArticles.length === 0 ? (
                <div className="rounded-2xl border border-border bg-card/70 p-8 text-center">
                  <h2 className="text-xl font-semibold">Раздел пока пуст</h2>
                  <p className="mt-2 text-muted-foreground">Расскажите о проекте — подскажу, с чего начать.</p>
                </div>
              ) : !featuredArticle ? (
                <div className="rounded-2xl border border-border bg-card/70 p-8 text-center">
                  <h2 className="text-xl font-semibold">По этой теме пока ничего нет</h2>
                  <p className="mt-2 text-muted-foreground">Снимите фильтр или попробуйте другое ключевое слово.</p>
                  {listStale && (
                    // Актуальный список не загрузился (DA-144): поиск шёл по
                    // сохранённой копии, и «ничего нет» может быть неправдой.
                    <p className="mt-3 text-sm text-amber-300">
                      Поиск шёл по сохранённой копии: актуальный список статей не загрузился.{' '}
                      <button type="button" onClick={() => { void refreshArticles().catch(() => undefined); }} className="font-semibold underline underline-offset-4">
                        Повторить загрузку
                      </button>
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={() => { setSearchQuery(''); setActiveTopic(''); }}
                    className="blog-touch-target mt-4 rounded-xl border border-primary/30 px-5 text-sm font-semibold text-primary hover:bg-primary/10"
                  >
                    Показать все статьи
                  </button>
                </div>
              ) : (
                <>
                  <article className="group overflow-hidden rounded-3xl border border-primary/25 bg-card/65 shadow-2xl shadow-primary/[0.06]">
                    <Link
                      to={`/blog/${featuredArticle.slug}`}
                      state={withReturnTo(location)}
                      className="grid w-full text-left md:grid-cols-[minmax(0,1.02fr)_minmax(320px,0.98fr)]"
                    >
                      <div className="relative min-h-[230px] overflow-hidden bg-background/50 sm:min-h-[300px]">
                        <DeferredImage
                          {...(hasCustomCover(featuredArticle.image)
                            ? articleImageAttributes(featuredArticle.image, ARTICLE_IMAGE_SIZES.featured)
                            : { src: '/images/brand/whale-wizard.webp' })}
                          alt=""
                          // Обложка ведущей статьи — самый крупный элемент первого
                          // экрана блога (DA-35). С ленивой загрузкой её адрес
                          // появлялся только после запуска React; теперь он есть
                          // в HTML сборки, и браузер качает её сразу.
                          loading="eager"
                          fetchPriority="high"
                          decoding="async"
                          className="absolute inset-0 h-full w-full object-cover transition duration-500 group-hover:scale-[1.025]"
                          onError={showBrandCoverOnce}
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/10 to-transparent md:bg-gradient-to-r md:from-transparent md:to-card/60" aria-hidden="true" />
                        <span className="absolute bottom-4 left-4 rounded-lg border border-white/15 bg-black/60 px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.05em] text-white backdrop-blur-sm">
                          Рекомендуем
                        </span>
                      </div>
                      <div className="flex min-w-0 flex-col justify-center p-5 sm:p-7 md:p-9">
                        <p className="text-xs font-semibold uppercase tracking-[0.08em] text-primary">{categoryDisplayLabel(featuredArticle.category)}</p>
                        <h2 className="mt-3 text-[19px] font-bold leading-[1.24] tracking-[-0.02em] text-foreground transition group-hover:text-primary sm:text-[25px] sm:leading-[1.22]">
                          {smartTitleBreaks(featuredArticle.title)}
                        </h2>
                        <p className="mt-3 line-clamp-3 text-sm leading-relaxed text-muted-foreground sm:text-base">
                          {typographText(featuredArticle.description)}
                        </p>
                        <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
                          <span className="inline-flex items-center gap-1.5"><Calendar className="h-3.5 w-3.5" />{articleDisplayDate(featuredArticle)}</span>
                          <span className="inline-flex items-center gap-1.5"><Clock className="h-3.5 w-3.5" />{formatReadTime(featuredArticle.readTime)}</span>
                        </div>
                        <span className="mt-6 inline-flex items-center gap-2 text-sm font-semibold text-primary">
                          Читать статью <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
                        </span>
                      </div>
                    </Link>
                  </article>

                  {feedArticles.length > 0 && (
                    <section className="mt-10" aria-labelledby="blog-feed-heading">
                      <div className="mb-4 flex items-end justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold uppercase tracking-[0.08em] text-primary">Ещё по теме</p>
                          <h2 id="blog-feed-heading" className="mt-1 whitespace-nowrap text-[17px] min-[375px]:text-[20px] sm:text-2xl font-bold leading-tight"><AccentTitle prefix="Практические разборы" /></h2>
                        </div>
                        <span className="shrink-0 whitespace-nowrap pb-[2px] text-xs font-medium text-muted-foreground">{russianCountLabel(feedArticles.length, ['материал', 'материала', 'материалов'])}</span>
                      </div>
                      <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 md:gap-4">
                        {visibleFeedArticles.map((article, index) => {
                          const leadInsight =
                            (Array.isArray(article.keyTakeaways)
                              ? article.keyTakeaways.find((item) => typeof item === 'string' && item.trim().length > 0)
                              : '')
                            || article.summary
                            || article.description;

                          return (
                            <m.article
                              key={article.slug}
                              initial={settledEntrance ? false : { opacity: 0, y: 12 }}
                              whileInView={{ opacity: 1, y: 0 }}
                              viewport={{ once: true }}
                              transition={{ delay: Math.min(index, 5) * 0.04 }}
                              className="group min-w-0"
                            >
                              <Link
                                to={`/blog/${article.slug}`}
                                state={withReturnTo(location)}
                                className="flex h-full flex-col justify-between gap-3 rounded-2xl border border-primary/25 bg-[linear-gradient(155deg,rgba(23,21,40,0.92)_0%,rgba(14,14,24,0.96)_100%)] px-3 py-3.5 text-left shadow-[0_12px_28px_-20px_rgba(0,0,0,0.7),inset_0_1px_0_rgba(255,255,255,0.06)] transition hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-[0_16px_34px_-20px_rgba(139,92,246,0.45)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:p-4"
                              >
                                <div className="grid grid-cols-[46px_minmax(0,1fr)] items-start gap-2.5 sm:grid-cols-[90px_minmax(0,1fr)] sm:items-center sm:gap-4">
                                  <div className="aspect-square w-full overflow-hidden rounded-xl border border-white/10 bg-background/60">
                                    <DeferredImage
                                      {...(hasCustomCover(article.image)
                                        ? articleImageAttributes(article.image, ARTICLE_IMAGE_SIZES.thumbnail)
                                        : { src: '/images/brand/whale-wizard.webp' })}
                                      alt=""
                                      loading="lazy"
                                      decoding="async"
                                      className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.035]"
                                      onError={showBrandCoverOnce}
                                    />
                                  </div>
                                  <div className="min-w-0">
                                    <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-primary/90">
                                      {categoryDisplayLabel(article.category)} · {formatReadTime(article.readTime)}
                                    </p>
                                    <h3 className="mt-1 text-[14.5px] font-bold leading-[1.26] text-foreground transition group-hover:text-primary sm:text-[17px] sm:leading-[1.3]">
                                      {smartTitleBreaks(article.title)}
                                    </h3>
                                  </div>
                                </div>
                                {leadInsight ? (
                                  <div className="rounded-[10px] border-l-[2.5px] border-l-primary bg-primary/[0.09] px-3 py-2">
                                    <p className="line-clamp-3 text-[12px] leading-[1.45] text-[#c7c9da] sm:text-[12.5px]">
                                      {typographText(leadInsight)}
                                    </p>
                                  </div>
                                ) : null}
                              </Link>
                            </m.article>
                          );
                        })}
                      </div>
                      {hiddenFeedCount > 0 && (
                        <div className="mt-4 flex justify-center">
                          <button
                            type="button"
                            onClick={showMoreArticles}
                            className="blog-touch-target rounded-xl border border-primary/30 px-5 text-sm font-semibold text-primary hover:bg-primary/10"
                          >
                            Показать ещё {Math.min(BLOG_PAGE_SIZE, hiddenFeedCount)}
                          </button>
                        </div>
                      )}
                    </section>
                  )}
                </>
              )}
            </>
          )}


          {/* Перекрёстная связь разделов: из блога — в кейсы, чтобы список
              материалов не был тупиком. */}
          <section className="mt-12 overflow-hidden rounded-3xl border border-primary/25 bg-gradient-to-r from-primary/10 via-card/60 to-accent/10 p-6 sm:p-8">
            <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-[0.08em] text-primary">Дальше по теме</p>
                <h2 className="mt-1.5 text-balance text-xl font-bold sm:text-2xl"><AccentTitle prefix="Как это выглядит на реальных проектах" /></h2>
                <p className="mt-2 max-w-xl text-pretty text-sm leading-relaxed text-muted-foreground">
                  В кейсах — те же принципы, но с бюджетами, сроками и цифрами конкретных проектов.
                </p>
              </div>
              <Link
                to="/cases/"
                state={withReturnTo(location)}
                className="group inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-primary to-accent px-6 font-semibold text-white shadow-lg shadow-primary/25 transition-transform hover:scale-[1.03] active:scale-95"
              >
                <span className="text-sm md:text-base">Смотреть кейсы</span>
                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" aria-hidden="true" />
              </Link>
            </div>
          </section>
        </div>
      </main>
      <DeferredFooter />
    </>
  );
}

export default memo(BlogPageComponent);
