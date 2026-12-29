import { BRAND_YEAR, RUSLAN_BIO } from '../../shared/career.mjs';
import { effectiveArticleModified } from '../../shared/article-modified.mjs';
import type { Article } from './types';
import { sanitizeArticleHtml } from './sanitize';
import { getArticleServiceLink } from '../../src/app/data/articleServiceLink';
import {
  CASES_OVERVIEW_BLOCKS,
  CASES_OVERVIEW_INTRO,
  CASES_OVERVIEW_TITLE,
} from '../../src/app/data/casesOverview';
import { categoryDisplayLabel, sectionOfArticle } from '../../src/app/data/blogSections';
import { supplementaryArticleFaq } from '../../shared/article-faq.js';
import { resolveArticleImage } from '../../src/app/utils/articleImages';
import { hasCustomCover } from '../../src/app/utils/articleCover';

// Google обходит сайт не только под именем Googlebot. Проверка URL и запрос
// индексирования в Search Console ходят под Google-InspectionTool, а качество
// посадочных для Google Ads проверяет AdsBot — оба присылают Mozilla/5.0 и без
// явного упоминания здесь считались бы обычным браузером.
const BOT_UA_PATTERN = /(googlebot|googleother|google-extended|google-inspectiontool|adsbot-google|mediapartners-google|storebot-google|feedfetcher-google|apis-google|google-safety|google-site-verification|googleweblight|bingbot|bingpreview|msnbot|adidxbot|yandex(?:bot|images|accessibilitybot|metrika|mobilebot|renderresourcesbot|additional|direct|news|video|media|blogs|favicons|webmaster|turbo|sitelinks|searchbot)|yadirectfetcher|duckduckbot|baiduspider|petalbot|slurp|facebot|facebookexternalhit|meta-externalagent|meta-externalfetcher|twitterbot|rogerbot|linkedinbot|embedly|quora\slink\spreview|slackbot|discordbot|telegrambot|skypeuripreview|vkshare|mail\.ru_bot|pinterestbot|redditbot|tiktokspider|applebot|ia_archiver|archive\.org_bot|gptbot|chatgpt-user|oai-searchbot|ccbot|claudebot|claude-(?:web|searchbot|user)|anthropic-ai|perplexitybot|perplexity-user|youbot|bytespider|cohere-ai|cohere-training-data-crawler|amazonbot|diffbot|timpibot|omgili|omgilibot|webzio-extended|semrushbot|ahrefsbot|mj12bot|dotbot|seekportbot|imagesiftbot|grokbot|xai-|mistralai-user|bravebot|bravesearch|duckassistbot|meta-webindexer)/i;

// У большинства настоящих браузеров в User-Agent есть "Mozilla/5.0" — простые HTTP-клиенты,
// SDK и многие ИИ-агенты (в т.ч. ещё не внесённые в список выше) его не подделывают.
const LOOKS_LIKE_BROWSER = /mozilla\/5\.0/i;

export function isBotRequest(request: Request): boolean {
  const userAgent = request.headers.get('user-agent') || '';
  if (!userAgent) return true;
  if (BOT_UA_PATTERN.test(userAgent)) return true;
  return !LOOKS_LIKE_BROWSER.test(userAgent);
}

function escapeHtml(value = ''): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function xmlEscape(value = ''): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function toAbsoluteUrl(siteUrl: string, path: string): string {
  if (path.startsWith('http://') || path.startsWith('https://')) return path;
  if (path.startsWith('/')) return `${siteUrl}${path}`;
  return `${siteUrl}/${path}`;
}

export function isCaseArticle(article: Article): boolean {
  return String(article.category || '').trim().toLowerCase() === 'кейсы';
}

export function getArticleSectionPath(article: Article): '/blog' | '/cases' {
  return isCaseArticle(article) ? '/cases' : '/blog';
}

export function getArticlePath(article: Article): string {
  return `${getArticleSectionPath(article)}/${article.slug}`;
}

function getSectionLabel(sectionPath: '/blog' | '/cases'): string {
  return sectionPath === '/cases' ? 'Кейсы' : 'Блог';
}

function toIsoDate(value?: string): string | null {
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
 * Дата публикации для RSS.
 *
 * Именно публикации, а не правки: `pubDate` в RSS означает «когда материал
 * вышел». Раньше первым стоял `updatedAt`, и отредактированная старая статья
 * всплывала у подписчиков как новая.
 */
function resolveArticleDate(article: Article): string | null {
  return (
    toIsoDate(article.publishedAt) ||
    toIsoDate(article.date) ||
    toIsoDate(article.updatedAt)
  );
}

/**
 * Дата в бот-версии статьи — та же, что в разметке JSON-LD: точная
 * `publishedAt`, а не свободный текст из CMS («апрель 2026 г.»). Раньше
 * поисковик видел на одной странице две разные даты.
 */
function articleDateLabel(article: Article): string {
  const iso = toIsoDate(article.publishedAt);
  if (!iso) return article.date || '';
  const [year, month, day] = iso.split('-');
  return `${day}.${month}.${year}`;
}

function formatReadTime(value = ''): string {
  const raw = String(value || '').trim();
  if (!raw) return '';
  return /^\d+$/.test(raw) ? `${raw} мин` : raw;
}

export function buildSeoTitle(article: Article): string {
  if (article.seoTitle?.trim()) return article.seoTitle.trim();
  return `${article.title} — ${article.category || 'Маркетинг'}`;
}

export function buildSeoDescription(article: Article): string {
  if (article.seoDescription?.trim()) return article.seoDescription.trim();
  if (article.summary?.trim()) return article.summary.trim();
  return article.description || 'Практическая статья о маркетинге и рекламе.';
}

// JSON-LD is embedded in an HTML <script> element. Escaping markup-significant
// characters prevents an article title/FAQ value such as "</script>" from
// terminating the element while preserving the exact JSON value for parsers.
function safeJsonLd(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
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

export function organizationJsonLd(siteUrl: string): string {
  return safeJsonLd({
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': `${siteUrl}/#organization`,
    name: 'Whale Wizard',
    url: siteUrl,
    foundingDate: BRAND_YEAR,
    logo: {
      '@type': 'ImageObject',
      url: `${siteUrl}/images/brand/whale-wizard.png`,
    },
    image: `${siteUrl}/og-image-v2.jpg`,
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
      '@id': `${siteUrl}/about/#ruslan`,
      name: 'Руслан',
      alternateName: 'Whale Wizard',
      jobTitle: 'Таргетолог и performance-маркетолог',
      description: RUSLAN_BIO,
      url: `${siteUrl}/about/`,
    },
    sameAs: ['https://t.me/white_rsh', 'https://instagram.com/whalewzrd'],
  });
}

export function websiteJsonLd(siteUrl: string): string {
  return safeJsonLd({
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': `${siteUrl}/#website`,
    name: 'Whale Wizard',
    url: siteUrl,
    inLanguage: 'ru',
    publisher: {
      '@type': 'Organization',
      '@id': `${siteUrl}/#organization`,
    },
    potentialAction: {
      '@type': 'SearchAction',
      target: {
        '@type': 'EntryPoint',
        urlTemplate: `${siteUrl}/blog/?search={search_term_string}`,
      },
      'query-input': 'required name=search_term_string',
    },
  });
}

export function articleJsonLd(siteUrl: string, article: Article, sectionPath = getArticleSectionPath(article)): string {
  const canonical = `${siteUrl}${sectionPath}/${article.slug}`;
  const image = toAbsoluteUrl(siteUrl, resolveArticleImage(article.image)?.src || article.image || '/og-image-v2.jpg');
  // datePublished должен оставаться датой первой публикации,
  // а dateModified — двигаться при правках.
  const publishedDate = toIsoDate(article.publishedAt) || toIsoDate(article.date);
  const modifiedDate = effectiveArticleModified(article);
  const wordCount = countArticleWords(article.content || '');

  return safeJsonLd(
    {
      '@context': 'https://schema.org',
      '@type': isCaseArticle(article) ? 'Article' : 'BlogPosting',
      headline: buildSeoTitle(article),
      description: buildSeoDescription(article),
      inLanguage: 'ru',
      image: [image],
      ...(publishedDate ? { datePublished: publishedDate } : {}),
      ...(modifiedDate ? { dateModified: modifiedDate } : {}),
      ...(wordCount > 0 ? { wordCount } : {}),
      mainEntityOfPage: {
        '@type': 'WebPage',
        '@id': canonical,
      },
      isPartOf: {
        '@type': 'WebSite',
        '@id': `${siteUrl}/#website`,
      },
      author: {
        '@type': 'Person',
        '@id': `${siteUrl}/about/#ruslan`,
        name: 'Руслан (Whale Wizard)',
        jobTitle: 'Таргетолог и performance-маркетолог',
        description: RUSLAN_BIO,
        url: `${siteUrl}/about/`,
        sameAs: ['https://t.me/white_rsh', 'https://instagram.com/whalewzrd'],
      },
      publisher: {
        '@type': 'Organization',
        '@id': `${siteUrl}/#organization`,
        name: 'Whale Wizard',
        logo: {
          '@type': 'ImageObject',
          url: `${siteUrl}/images/brand/whale-wizard.png`,
        },
      },
      speakable: {
        '@type': 'SpeakableSpecification',
        cssSelector: article.summary?.trim() ? ['h1', '.ww-article-summary'] : ['h1'],
      },
      keywords: article.tags || [],
      ...(isCaseArticle(article) && article.caseData?.niche ? { about: { '@type': 'Thing', name: article.caseData.niche } } : {}),
      articleSection: article.category,
    },
  );
}

export function breadcrumbJsonLd(siteUrl: string, article: Article, sectionPath = getArticleSectionPath(article)): string {
  const sectionLabel = getSectionLabel(sectionPath);

  return safeJsonLd(
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        {
          '@type': 'ListItem',
          position: 1,
          name: 'Главная',
          item: `${siteUrl}/`,
        },
        {
          '@type': 'ListItem',
          position: 2,
          name: sectionLabel,
          item: `${siteUrl}${sectionPath}/`,
        },
        {
          '@type': 'ListItem',
          position: 3,
          name: article.title,
          item: `${siteUrl}${sectionPath}/${article.slug}`,
        },
      ],
    },
  );
}

export function faqJsonLd(article: Article): string | null {
  const items = (article.faq || [])
    .filter((item) => item?.question && item?.answer)
    .map((item) => ({
      '@type': 'Question',
      name: item.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: item.answer,
      },
    }));

  if (items.length === 0) return null;

  return safeJsonLd(
    {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: items,
    },
  );
}

export function buildArticleMeta(siteUrl: string, article: Article, sectionPath = getArticleSectionPath(article)) {
  return {
    canonical: `${siteUrl}${sectionPath}/${article.slug}`,
    title: `${buildSeoTitle(article)} | Whale Wizard`,
    description: buildSeoDescription(article),
    image: toAbsoluteUrl(siteUrl, resolveArticleImage(article.image)?.src || article.image || '/og-image-v2.jpg'),
    publishedTime: toIsoDate(article.publishedAt) || toIsoDate(article.date),
    modifiedTime: effectiveArticleModified(article),
    section: article.category || '',
  };
}

export interface BotArticleRenderOptions {
  relatedArticles?: Article[];
  freshArticles?: Article[];
}

function normalizeSeoTokens(value = ''): string[] {
  return String(value)
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter((token) => token.length > 2);
}

/**
 * Подбирает 3 похожие статьи из того же раздела/кластера для HTML-версии бота,
 * чтобы перелинковка внутри тематических кластеров работала и без JavaScript.
 */
export function selectBotRelatedArticles(
  allArticles: Article[],
  currentArticle: Article,
  limit = 3,
): Article[] {
  const currentIsCase = isCaseArticle(currentArticle);
  const currentSectionId = sectionOfArticle(currentArticle)?.id;
  const currentTags = new Set((currentArticle.tags || []).map((tag) => String(tag).toLowerCase()));
  const currentTokens = new Set(normalizeSeoTokens(`${currentArticle.title} ${currentArticle.description}`));

  return allArticles
    .filter((article) => (
      article.slug !== currentArticle.slug
      && isCaseArticle(article) === currentIsCase
    ))
    .map((article) => {
      const articleSectionId = sectionOfArticle(article)?.id;
      const sameSection = currentSectionId && articleSectionId
        ? Number(currentSectionId === articleSectionId) * 3
        : Number(article.category === currentArticle.category) * 3;
      const tagsScore = (article.tags || []).reduce(
        (acc, tag) => acc + Number(currentTags.has(String(tag).toLowerCase())),
        0,
      );
      const articleTokens = normalizeSeoTokens(`${article.title} ${article.description}`);
      const tokenScore = articleTokens.reduce((acc, token) => acc + Number(currentTokens.has(token)), 0);
      return { article, score: sameSection + tagsScore * 2 + tokenScore };
    })
    .sort((a, b) => (b.score - a.score) || (feedPublicationTime(b.article) - feedPublicationTime(a.article)))
    .slice(0, limit)
    .map(({ article }) => article);
}

/**
 * Подбирает свежайшие опубликованные материалы, не вошедшие в текущий и похожие,
 * чтобы старые проиндексированные страницы передавали краулинговый вес новым статьям.
 */
export function selectBotFreshArticles(
  allArticles: Article[],
  excludedSlugs: Set<string>,
  limit = 3,
): Article[] {
  return [...allArticles]
    .filter((article) => article.slug && !excludedSlugs.has(article.slug))
    .sort((a, b) => (
      feedPublicationTime(b) - feedPublicationTime(a)
      || (Date.parse(b.updatedAt || '') || 0) - (Date.parse(a.updatedAt || '') || 0)
      || Number(b.id || 0) - Number(a.id || 0)
    ))
    .slice(0, limit);
}

export function renderArticleHtml(
  siteUrl: string,
  article: Article,
  sectionPath = getArticleSectionPath(article),
  options: BotArticleRenderOptions = {},
): string {
  const canonical = `${siteUrl}${sectionPath}/${article.slug}`;
  const sectionLabel = getSectionLabel(sectionPath);
  const ogImage = toAbsoluteUrl(siteUrl, resolveArticleImage(article.image)?.src || article.image || '/og-image-v2.jpg');
  const title = `${buildSeoTitle(article)} | Whale Wizard`;
  const description = buildSeoDescription(article);
  const faqJson = faqJsonLd(article);
  const publishedTime = toIsoDate(article.publishedAt) || toIsoDate(article.date);
  const modifiedTime = effectiveArticleModified(article);
  const keyTakeaways = (article.keyTakeaways || []).filter(Boolean);
  const safeContent = sanitizeArticleHtml(article.content || '');
  const faqItems = supplementaryArticleFaq(safeContent, article.faq);
  const serviceLink = getArticleServiceLink(article.slug, article.category);
  const relatedArticles = (options.relatedArticles || []).filter((item) => item?.slug && item.slug !== article.slug);
  const freshArticles = (options.freshArticles || []).filter((item) => item?.slug && item.slug !== article.slug);
  const hasCover = typeof hasCustomCover === 'function'
    ? hasCustomCover(article.image)
    : Boolean(article.image && article.image !== '/og-image-v2.jpg');

  return `<!doctype html>
<html lang="ru">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}" />
  <meta name="robots" content="index, follow" />
  <meta property="og:title" content="${escapeHtml(title)}" />
  <meta property="og:description" content="${escapeHtml(description)}" />
  <meta property="og:type" content="article" />
  <meta property="og:url" content="${escapeHtml(canonical)}" />
  <meta property="og:image" content="${escapeHtml(ogImage)}" />
  <meta property="og:site_name" content="Whale Wizard" />
  <meta property="og:locale" content="ru_RU" />
  ${publishedTime ? `<meta property="article:published_time" content="${escapeHtml(publishedTime)}" />` : ''}
  ${modifiedTime ? `<meta property="article:modified_time" content="${escapeHtml(modifiedTime)}" />` : ''}
  ${article.category ? `<meta property="article:section" content="${escapeHtml(article.category)}" />` : ''}
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escapeHtml(title)}" />
  <meta name="twitter:description" content="${escapeHtml(description)}" />
  <meta name="twitter:image" content="${escapeHtml(ogImage)}" />
  <meta name="twitter:url" content="${escapeHtml(canonical)}" />
  <link rel="canonical" href="${escapeHtml(canonical)}" />
  <link rel="alternate" type="application/rss+xml" title="Whale Wizard Blog Feed" href="/feed.xml" />
  <link rel="alternate" type="text/plain" title="Whale Wizard LLMs Context" href="${escapeHtml(`${siteUrl}/llms.txt`)}" />
  <link rel="alternate" hreflang="ru" href="${escapeHtml(canonical)}" />
  <link rel="alternate" hreflang="x-default" href="${escapeHtml(canonical)}" />
  <script id="ld-organization" type="application/ld+json">${organizationJsonLd(siteUrl)}</script>
  <script id="ld-website" type="application/ld+json">${websiteJsonLd(siteUrl)}</script>
  <script id="ld-article" type="application/ld+json">${articleJsonLd(siteUrl, article, sectionPath)}</script>
  <script id="ld-breadcrumbs" type="application/ld+json">${breadcrumbJsonLd(siteUrl, article, sectionPath)}</script>
  ${faqJson ? `<script id="ld-faq-page" type="application/ld+json">${faqJson}</script>` : ''}
</head>
<body>
  <main>
    <nav aria-label="breadcrumb">
      <a href="/">Главная</a> › <a href="${sectionPath}/">${sectionLabel}</a> › <span>${escapeHtml(article.title)}</span>
    </nav>
    <article>
      <header>
        <h1>${escapeHtml(article.title)}</h1>
        <p>${escapeHtml(description)}</p>
        <p><strong>Категория:</strong> ${escapeHtml(article.category)} | <strong>Дата:</strong> ${escapeHtml(articleDateLabel(article))}${article.readTime ? ` | <strong>Время чтения:</strong> ${escapeHtml(formatReadTime(article.readTime))}` : ''}</p>
        ${hasCover ? `<figure><img src="${escapeHtml(ogImage)}" alt="${escapeHtml(article.title)}" loading="eager" /></figure>` : ''}
      </header>
      ${article.summary ? `<aside class="ww-article-summary"><h2>Краткий ответ</h2><p>${escapeHtml(article.summary)}</p></aside>` : ''}
      ${keyTakeaways.length > 0 ? `<section><h2>Ключевые тезисы</h2><ul>${keyTakeaways.map((point) => `<li>${escapeHtml(point)}</li>`).join('')}</ul></section>` : ''}
      <section>
${safeContent}
      </section>
      ${serviceLink ? `<p><a href="${escapeHtml(serviceLink.href)}">${escapeHtml(serviceLink.label)}</a></p>` : ''}
      ${faqItems.length > 0 ? `<section><h2>FAQ</h2>${faqItems.map((item) => `<details><summary>${escapeHtml(item.question)}</summary><p>${escapeHtml(item.answer)}</p></details>`).join('')}</section>` : ''}
      ${relatedArticles.length > 0 ? `<section aria-label="${sectionPath === '/cases' ? 'Похожие кейсы' : 'Похожие статьи'}"><h2>${sectionPath === '/cases' ? 'Похожие кейсы' : 'Похожие статьи'}</h2><ul>${relatedArticles.map((item) => `<li><a href="${escapeHtml(getArticlePath(item))}">${escapeHtml(item.title)}</a>${item.description ? ` — ${escapeHtml(item.description)}` : ''}</li>`).join('')}</ul></section>` : ''}
      ${freshArticles.length > 0 ? `<section aria-label="Свежие материалы"><h2>Свежие материалы</h2><ul>${freshArticles.map((item) => `<li><a href="${escapeHtml(getArticlePath(item))}">${escapeHtml(item.title)}</a>${item.publishedAt || item.date ? ` (${escapeHtml(articleDateLabel(item))})` : ''}</li>`).join('')}</ul></section>` : ''}
      <footer style="margin-top:40px;padding-top:20px;border-top:1px solid #eee">
        <h2>Услуги performance-маркетинга и аналитика</h2>
        <nav aria-label="Связанные услуги и материалы">
          <ul>
            <li><a href="/">Главная</a></li>
            <li><a href="/blog/">Все статьи блога</a></li>
            <li><a href="/meta-ads/">Таргетированная реклама в Instagram и Facebook (Meta Ads)</a></li>
            <li><a href="/meta-apps/">Продвижение мобильных приложений в Meta Ads под ключ</a></li>
            <li><a href="/reels/">Создание Reels с ИИ</a></li>
          <li><a href="/online-schools/">Продвижение онлайн-школ, экспертов и блогеров в Instagram и Facebook</a></li>
            <li><a href="/google-ads/">Контекстная реклама в Google Ads: Поиск, PMax, Ремаркетинг</a></li>
            <li><a href="/consult/">Разовая консультация маркетолога и аудит рекламы ($70)</a></li>
            <li><a href="/marketing-glossary/">Глоссарий терминов performance-маркетинга и формулы</a></li>
            <li><a href="/cases/">Все кейсы и результаты клиентов с подтверждёнными бюджетами</a></li>
            <li><a href="/about/">Обо мне</a></li>
            <li><a href="/privacy-policy/">Политика конфиденциальности</a></li>
            <li><a href="/offer/">Публичная оферта</a></li>
            <li><a href="/cookie-policy/">Политика использования cookie</a></li>
          </ul>
        </nav>
      </footer>
    </article>
  </main>
</body>
</html>`;
}

export interface BotCatalogRenderOptions {
  sectionPath: '/blog' | '/cases';
  articles: Article[];
  totalCount: number;
  allSectionCount?: number;
  page: number;
  totalPages: number;
  topic?: string;
  topicLabel?: string;
  topics?: Array<{ id: string; label: string; count: number }>;
  isSearchNoIndex?: boolean;
}

function buildCatalogPageUrl(siteUrl: string, sectionPath: '/blog' | '/cases', page: number, topic?: string): string {
  const params = new URLSearchParams();
  if (topic) params.set('topic', topic);
  if (page > 1) params.set('page', String(page));
  const query = params.toString();
  return `${siteUrl}${sectionPath}/${query ? `?${query}` : ''}`;
}

function buildCatalogPageHref(sectionPath: '/blog' | '/cases', page: number, topic?: string): string {
  const params = new URLSearchParams();
  if (topic) params.set('topic', topic);
  if (page > 1) params.set('page', String(page));
  const query = params.toString();
  return `${sectionPath}/${query ? `?${query}` : ''}`;
}

/**
 * Серверная HTML-версия каталога `/blog/` и `/cases/` для поисковых и AI-роботов.
 *
 * Статический `dist/blog/index.html` содержит лишь первые 24 статьи от даты
 * последнего деплоя, а пагинация в SPA выполнена кнопкой. Этот рендер отдаёт
 * ботам живой список из D1 со всеми вышедшими по расписанию статьями и
 * реальными HTML-ссылками пагинации (`?page=2`, `?page=3`...) и разделов.
 */
export function renderArticleCatalogHtml(siteUrl: string, options: BotCatalogRenderOptions): string {
  const {
    sectionPath,
    articles,
    totalCount,
    allSectionCount = totalCount,
    page,
    totalPages,
    topic = '',
    topicLabel = '',
    topics = [],
    isSearchNoIndex = false,
  } = options;
  const isCases = sectionPath === '/cases';
  const sectionLabel = getSectionLabel(sectionPath);
  const baseTitle = isCases
    ? 'Кейсы по таргету Meta Ads и Google Ads'
    : topicLabel
      ? `${topicLabel}: статьи о рекламе`
      : 'Блог о таргете Meta Ads и Google Ads';
  const pageSuffix = page > 1 ? ` — страница ${page}` : '';
  const title = `${baseTitle}${pageSuffix} | Whale Wizard`;
  const description = isCases
    ? 'Кейсы рекламы в Instagram, Facebook и Google: задача, бюджет, цена заявки, ROI и что сработало. Премиум-услуги, e-commerce, инфобизнес, B2C, мобильные приложения.'
    : 'Статьи о рекламе в Instagram, Facebook и Google Ads: запуск, снижение цены заявки, аналитика, продвижение мобильных приложений. Практика без воды и обещаний.';
  const canonical = isSearchNoIndex
    ? `${siteUrl}${sectionPath}/`
    : buildCatalogPageUrl(siteUrl, sectionPath, page, topic);
  const prevUrl = !isSearchNoIndex && page > 1 ? buildCatalogPageUrl(siteUrl, sectionPath, page - 1, topic) : '';
  const nextUrl = !isSearchNoIndex && page < totalPages ? buildCatalogPageUrl(siteUrl, sectionPath, page + 1, topic) : '';
  const h1 = isCases
    ? 'Найдите кейс, похожий на ваш проект'
    : topicLabel
      ? `Блог: ${topicLabel}`
      : 'Решения для реальных задач';
  const lead = isCases
    ? 'В каждом материале — исходная задача, принятые решения, цифры и ограничения результата.'
    : 'Разборы, которые помогают принять решение: запуск рекламы, снижение цены заявки, аналитика, продвижение приложений.';

  const breadcrumbJson = safeJsonLd({
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Главная', item: `${siteUrl}/` },
      { '@type': 'ListItem', position: 2, name: sectionLabel, item: `${siteUrl}${sectionPath}/` },
    ],
  });

  const collectionJson = safeJsonLd({
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: baseTitle,
    description,
    url: canonical,
    inLanguage: 'ru',
    isPartOf: {
      '@type': 'WebSite',
      '@id': `${siteUrl}/#website`,
    },
    publisher: {
      '@type': 'Organization',
      '@id': `${siteUrl}/#organization`,
      name: 'Whale Wizard',
    },
    mainEntity: {
      '@type': 'ItemList',
      numberOfItems: totalCount,
      itemListElement: articles.map((article, index) => ({
        '@type': 'ListItem',
        position: index + 1,
        url: `${siteUrl}${getArticlePath(article)}`,
        name: article.title,
      })),
    },
  });

  const pageNumbers = Array.from({ length: totalPages }, (_, index) => index + 1);

  return `<!doctype html>
<html lang="ru">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}" />
  <meta name="robots" content="${isSearchNoIndex ? 'noindex, follow, noarchive' : 'index, follow'}" />
  <meta property="og:title" content="${escapeHtml(title)}" />
  <meta property="og:description" content="${escapeHtml(description)}" />
  <meta property="og:type" content="website" />
  <meta property="og:url" content="${escapeHtml(canonical)}" />
  <meta property="og:image" content="${escapeHtml(`${siteUrl}/og-image-v2.jpg`)}" />
  <meta property="og:site_name" content="Whale Wizard" />
  <meta property="og:locale" content="ru_RU" />
  <link rel="canonical" href="${escapeHtml(canonical)}" />
  ${prevUrl ? `<link rel="prev" href="${escapeHtml(prevUrl)}" />` : ''}
  ${nextUrl ? `<link rel="next" href="${escapeHtml(nextUrl)}" />` : ''}
  <link rel="alternate" type="application/rss+xml" title="Whale Wizard Blog Feed" href="/feed.xml" />
  <link rel="alternate" type="text/plain" title="Whale Wizard LLMs Context" href="${escapeHtml(`${siteUrl}/llms.txt`)}" />
  <link rel="alternate" hreflang="ru" href="${escapeHtml(canonical)}" />
  <link rel="alternate" hreflang="x-default" href="${escapeHtml(canonical)}" />
  <script id="ld-organization" type="application/ld+json">${organizationJsonLd(siteUrl)}</script>
  <script id="ld-website" type="application/ld+json">${websiteJsonLd(siteUrl)}</script>
  <script id="ld-breadcrumbs" type="application/ld+json">${breadcrumbJson}</script>
  <script id="ld-collection" type="application/ld+json">${collectionJson}</script>
</head>
<body>
  <main>
    <nav aria-label="breadcrumb">
      <a href="/">Главная</a> › <span>${escapeHtml(sectionLabel)}</span>
    </nav>
    <header>
      <h1>${escapeHtml(h1)}${page > 1 ? ` — страница ${page}` : ''}</h1>
      <p>${escapeHtml(lead)} Всего материалов: ${totalCount}.</p>
    </header>
    ${!isCases && topics.length > 0 ? `<nav aria-label="Разделы блога">
      <ul>
        <li><a href="/blog/">Все темы (${allSectionCount})</a></li>
        ${topics.map((item) => `<li><a href="/blog/?topic=${encodeURIComponent(item.id)}">${escapeHtml(item.label)} (${item.count})</a></li>`).join('\n        ')}
      </ul>
    </nav>` : ''}
    <section aria-label="${escapeHtml(sectionLabel)}">
      ${articles.map((article) => {
        const href = getArticlePath(article);
        const label = categoryDisplayLabel(article.category);
        const readTime = formatReadTime(article.readTime);
        const dateLabel = articleDateLabel(article);
        const excerpt = buildSeoDescription(article);
        return `<article>
        <h2><a href="${escapeHtml(href)}">${escapeHtml(article.title)}</a></h2>
        <p>${escapeHtml([label, dateLabel, readTime].filter(Boolean).join(' · '))}</p>
        <p>${escapeHtml(excerpt)}</p>
      </article>`;
      }).join('\n      ')}
    </section>
    ${isCases && Array.isArray(CASES_OVERVIEW_BLOCKS) && CASES_OVERVIEW_BLOCKS.length > 0 ? `<section aria-label="${escapeHtml(CASES_OVERVIEW_TITLE || 'Направления работы')}">
      <h2>${escapeHtml(CASES_OVERVIEW_TITLE)}</h2>
      <p>${escapeHtml(CASES_OVERVIEW_INTRO)}</p>
      ${CASES_OVERVIEW_BLOCKS.map((block) => `<article>
        <h3>${escapeHtml(block.title)}</h3>
        <p>${escapeHtml(block.description)}</p>
        <p><a href="${escapeHtml(block.href)}">${escapeHtml(block.linkLabel)}</a></p>
      </article>`).join('\n      ')}
    </section>` : ''}
    ${totalPages > 1 ? `<nav aria-label="Страницы">
      <ul>
        ${pageNumbers.map((num) => `<li>${num === page ? `<strong>${num}</strong>` : `<a href="${escapeHtml(buildCatalogPageHref(sectionPath, num, topic))}">${num}</a>`}</li>`).join(' ')}
      </ul>
    </nav>` : ''}
    <footer style="margin-top:40px;padding-top:20px;border-top:1px solid #eee">
      <nav aria-label="Навигация по сайту">
        <ul>
          <li><a href="/">Главная</a></li>
          <li><a href="/meta-ads/">Таргетированная реклама Meta Ads</a></li>
          <li><a href="/meta-apps/">Продвижение мобильных приложений</a></li>
          <li><a href="/reels/">Создание Reels с ИИ</a></li>
          <li><a href="/online-schools/">Продвижение онлайн-школ</a></li>
          <li><a href="/google-ads/">Контекстная реклама Google Ads</a></li>
          <li><a href="/consult/">Консультация маркетолога ($70)</a></li>
          <li><a href="/blog/">Блог</a></li>
          <li><a href="/cases/">Кейсы</a></li>
          <li><a href="/faq/">Вопросы и ответы</a></li>
          <li><a href="/marketing-glossary/">Словарь метрик</a></li>
          <li><a href="/calculator/">Калькулятор бюджета</a></li>
          <li><a href="/roi-calculator/">Калькулятор окупаемости</a></li>
          <li><a href="/about/">Обо мне</a></li>
          <li><a href="/privacy-policy/">Политика конфиденциальности</a></li>
          <li><a href="/offer/">Публичная оферта</a></li>
          <li><a href="/cookie-policy/">Политика использования cookie</a></li>
          <li><a href="/sitemap.xml">Карта сайта (XML)</a></li>
          <li><a href="/feed.xml">RSS-лента</a></li>
        </ul>
      </nav>
    </footer>
  </main>
</body>
</html>`;
}

export function renderArticleNotFoundHtml(siteUrl: string, sectionPath: '/blog' | '/cases'): string {
  const sectionLabel = getSectionLabel(sectionPath);
  // Раздел канонизирован со слешем: без него ссылка ловит 308 и Google
  // считает такой canonical переадресацией, а не адресом раздела.
  const canonical = `${siteUrl}${sectionPath}/`;

  return `<!doctype html>
<html lang="ru">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Статья не найдена | Whale Wizard</title>
  <meta name="robots" content="noindex, follow, noarchive" />
  <link rel="canonical" href="${escapeHtml(canonical)}" />
</head>
<body>
  <main>
    <h1>Статья не найдена</h1>
    <p>Материал недоступен или URL был изменён.</p>
    <a href="${sectionPath}/">Вернуться в ${escapeHtml(sectionLabel)}</a>
  </main>
</body>
</html>`;
}

export function findArticleBySlugPrefix(articles: Article[], slug: string, sectionPath: '/blog' | '/cases'): Article | null {
  const normalizedSlug = String(slug || '').trim();
  if (!normalizedSlug) return null;

  const candidates = articles.filter((article) => (
    getArticleSectionPath(article) === sectionPath &&
    article.slug.startsWith(`${normalizedSlug}-`)
  ));

  return candidates.length === 1 ? candidates[0] : null;
}

export function renderSitemapXml(siteUrl: string, routes: string[], articleDates: Record<string, string>): string {
  const uniqueRoutes = [...new Set(routes)];

  const canonicalRoute = (route: string): string => {
    if (route === '/' || /\.[a-z0-9]+$/i.test(route) || /^\/(blog|cases)\/[^/]+$/.test(route)) {
      return route;
    }
    return route.endsWith('/') ? route : `${route}/`;
  };

  const urls = uniqueRoutes
    .map((route) => {
      const loc = xmlEscape(`${siteUrl}${canonicalRoute(route)}`);
      const isArticle = /^\/(blog|cases)\/[^/]+$/.test(route);
      // `lastmod` ставится только там, где дата действительно известна, — то
      // есть у статей. Раньше остальным страницам подставлялась сегодняшняя
      // дата, и карта сайта каждый день заявляла, что изменились все страницы
      // сразу. Поисковик такому полю перестаёт доверять целиком, и оно
      // перестаёт работать даже там, где дата настоящая.
      const lastmod = toIsoDate(articleDates[route]);
      const priority = isArticle ? '0.8' : route === '/' ? '1.0' : '0.7';
      const changefreq = isArticle ? 'weekly' : route === '/' ? 'daily' : 'monthly';
      return `  <url><loc>${loc}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}<changefreq>${changefreq}</changefreq><priority>${priority}</priority></url>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>`;
}

/**
 * Порядок ленты — по дате публикации, тем же ключом, что и `pubDate`.
 *
 * Раньше лента сортировалась и отбирала первые 100 по `updatedAt`: правка
 * опечатки в апрельской статье ставила её первым элементом со старым
 * `pubDate` (боты «пост из RSS в Telegram» публиковали её заново), а при
 * сотне правок свежая статья по расписанию в ленту не попадала вовсе.
 * Основной ключ — полный `publishedAt` со временем, иначе статьи одного дня
 * вставали бы в случайном порядке; запасной — день из `resolveArticleDate`
 * (разбирает `date` в формате ДД.ММ.ГГГГ у старых статей); при равенстве —
 * `updatedAt`, затем id по убыванию.
 */
function feedPublicationTime(article: Article): number {
  const exact = Date.parse(article.publishedAt || '');
  if (Number.isFinite(exact)) return exact;
  const day = resolveArticleDate(article);
  const fallback = day ? Date.parse(`${day}T00:00:00Z`) : NaN;
  return Number.isFinite(fallback) ? fallback : 0;
}

export function renderFeedXml(siteUrl: string, articles: Article[]): string {
  const sorted = [...articles].sort((a, b) => (
    feedPublicationTime(b) - feedPublicationTime(a)
    || (Date.parse(b.updatedAt || '') || 0) - (Date.parse(a.updatedAt || '') || 0)
    || Number(b.id || 0) - Number(a.id || 0)
  ));

  const items = sorted
    .slice(0, 100)
    .map((article) => {
      const link = `${siteUrl}${getArticlePath(article)}`;
      const isoDate = resolveArticleDate(article);
      const pubDate = isoDate ? new Date(`${isoDate}T00:00:00Z`).toUTCString() : new Date().toUTCString();
      const description = buildSeoDescription(article);
      return `<item>
  <title>${xmlEscape(article.seoTitle || article.title)}</title>
  <link>${xmlEscape(link)}</link>
  <guid isPermaLink="true">${xmlEscape(link)}</guid>
  <pubDate>${xmlEscape(pubDate)}</pubDate>
  <description>${xmlEscape(description)}</description>
</item>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
<channel>
  <title>Whale Wizard — статьи и кейсы</title>
  <link>${xmlEscape(`${siteUrl}/blog/`)}</link>
  <description>Материалы о Google Ads, Meta Ads и аналитике: разборы, инструкции и кейсы с цифрами</description>
  <language>ru-RU</language>
${items}
</channel>
</rss>`;
}

export function htmlToPlainText(html: string): string {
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

export function renderLlmsFullArticle(article: Article, siteUrl: string): string {
  const url = `${siteUrl}${getArticlePath(article)}`;
  const kind = isCaseArticle(article) ? 'Case study' : 'Blog article';
  const title = article.seoTitle || article.title;
  const summary = article.seoDescription || article.description || '';
  const dateStr = toIsoDate(article.publishedAt) || toIsoDate(article.date) || '';

  const parts: string[] = [
    `## ${title}`,
    '',
    `URL: ${url}`,
    `Type: ${kind}`,
    `Category: ${article.category || ''}`,
    `Published: ${dateStr}`,
    `Summary: ${summary}`,
  ];

  if (article.summary && article.summary.trim()) {
    parts.push(`Short answer: ${article.summary.trim()}`);
  }

  if (Array.isArray(article.keyTakeaways) && article.keyTakeaways.length > 0) {
    const takeaways = article.keyTakeaways.filter(Boolean);
    if (takeaways.length > 0) {
      parts.push('', 'Key takeaways:');
      for (const t of takeaways) {
        parts.push(`- ${t}`);
      }
    }
  }

  const plainText = htmlToPlainText(article.content || '');
  if (plainText) {
    parts.push('', plainText);
  }

  if (Array.isArray(article.faq) && article.faq.length > 0) {
    const validFaq = supplementaryArticleFaq(article.content, article.faq);
    if (validFaq.length > 0) {
      parts.push('', 'FAQ:');
      for (const q of validFaq) {
        parts.push(`Q: ${q.question}`, `A: ${q.answer}`, '');
      }
    }
  }

  return parts.join('\n').trimEnd();
}

export function renderLlmsIndex(articles: Article[], siteUrl: string, generatedDate: string): string {
  const blogArticles = articles.filter((article) => !isCaseArticle(article));
  const caseArticles = articles.filter((article) => isCaseArticle(article));

  const lines = [
    '## 14) Content index (auto-generated at build)',
    '',
    `Generated: ${generatedDate}. Total published items: ${articles.length}.`,
    '',
    '### Blog articles',
  ];

  for (const article of blogArticles) {
    const title = article.seoTitle || article.title;
    const desc = article.seoDescription || article.description || '';
    lines.push(`- ${siteUrl}${getArticlePath(article)} — ${title}: ${desc}`);
  }

  if (caseArticles.length > 0) {
    lines.push('', '### Case studies');
    for (const article of caseArticles) {
      const title = article.seoTitle || article.title;
      const desc = article.seoDescription || article.description || '';
      lines.push(`- ${siteUrl}${getArticlePath(article)} — ${title}: ${desc}`);
    }
  }

  return lines.join('\n');
}

export function renderLlmsTxt(rawHeader: string, articles: Article[], siteUrl: string, generatedDate: string): string {
  const marker = '## 14) Content index (auto-generated at build)';
  const baseHeader = rawHeader.split(marker)[0].trimEnd();
  const index = renderLlmsIndex(articles, siteUrl, generatedDate);
  return `${baseHeader}\n\n${index}\n`;
}

export function renderLlmsFullTxt(rawHeader: string, articles: Article[], siteUrl: string): string {
  const marker = '---';
  const header = rawHeader.split(marker)[0].trimEnd();
  const parts = [
    header,
    '',
    '---',
    '',
    '# Full content (auto-generated at build)',
    '',
  ];
  for (const article of articles) {
    parts.push(renderLlmsFullArticle(article, siteUrl), '');
  }
  return `${parts.join('\n').trimEnd()}\n`;
}
