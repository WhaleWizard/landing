import { BRAND_YEAR, RUSLAN_BIO } from '../../../shared/career.mjs';
import { useEffect } from 'react';

interface SEOProps {
  title?: string;
  description?: string;
  image?: string;
  url?: string;
  type?: 'website' | 'article';
  noIndex?: boolean;
  articlePublishedTime?: string;
  articleModifiedTime?: string;
  articleSection?: string;
  jsonLd?: Record<string, unknown> | Array<Record<string, unknown>>;
}

const SITE_URL = 'https://www.whalewzrd.com';

const normalizeRoutePath = (rawPath: string): string => {
  const clean = (rawPath || '/').split(/[?#]/, 1)[0].replace(/\/{2,}/g, '/');
  return clean !== '/' && clean.endsWith('/') ? clean.slice(0, -1) : (clean || '/');
};

const INITIAL_SSR_PATH = typeof window !== 'undefined' ? normalizeRoutePath(window.location.pathname) : null;
let lastSchemaPath = INITIAL_SSR_PATH;
const SERVICE_ROUTES = new Set(['/meta-ads','/google-ads','/meta-apps','/online-schools', '/reels','/consult']);

const toAbsoluteUrl = (path: string): string => {
  if (!path) return SITE_URL;
  if (path.startsWith('http://') || path.startsWith('https://')) return path;
  return path.startsWith('/') ? `${SITE_URL}${path}` : `${SITE_URL}/${path}`;
};

export const toCanonicalUrl = (path: string): string => {
  let candidate: URL;
  try { candidate = new URL(toAbsoluteUrl(path)); } catch { candidate = new URL(SITE_URL); }
  // The caller supplies a site route, not an external origin.
  const url = new URL(SITE_URL);
  url.pathname = candidate.pathname;
  url.search = '';
  url.hash = '';
  let pathname = url.pathname.replace(/\/{2,}/g, '/');
  if (/^\/(blog|cases)\/[^/]+\/$/.test(pathname)) {
    pathname = pathname.slice(0, -1);
  }
  const isFile = /\.[a-z0-9]+$/i.test(pathname);
  const isArticle = /^\/(blog|cases)\/[^/]+$/.test(pathname);

  if (pathname !== '/' && !isFile && !isArticle && !pathname.endsWith('/')) {
    url.pathname = `${pathname}/`;
  } else {
    url.pathname = pathname;
  }

  return url.toString();
};

export default function SEO({
  title = 'Performance-маркетинг в Google Ads и Meta Ads',
  description = 'Настраиваю и веду рекламу в Google Ads и Meta Ads: аналитика, события, креативы и оптимизация по заявкам и продажам. Работаю с бизнесом, e-commerce и мобильными приложениями.',
  image = '/og-image-v2.jpg',
  url = '/',
  type = 'website',
  noIndex = false,
  articlePublishedTime,
  articleModifiedTime,
  articleSection,
  jsonLd,
}: SEOProps) {
  const siteTitle = 'Whale Wizard';
  const fullTitle = title === siteTitle ? title : `${title} | ${siteTitle}`;

  const absoluteUrl = toCanonicalUrl(url);
  const absoluteImage = toAbsoluteUrl(image);

  useEffect(() => {
    document.title = fullTitle;

    // На исходном SSR-маршруте серверные JSON-LD схемы (Service, FAQPage, BreadcrumbList)
    // принадлежат текущей странице и сохраняются для Googlebot WRS. Как только
    // пользователь уходит по SPA на другой маршрут, старые SSR-схемы очищаются (F-MP03-009).
    const currentNormalizedPath = normalizeRoutePath(window.location.pathname);
    const changed = currentNormalizedPath !== lastSchemaPath;
    const isArticleRoute = /^\/(?:blog|cases)\/[^/]+$/.test(currentNormalizedPath);
    if (changed) {
      for (const node of document.head.querySelectorAll('script[type="application/ld+json"]')) {
        if (node.id === 'ld-organization' || node.id === 'ld-website') continue;
        node.remove();
      }
      lastSchemaPath = currentNormalizedPath;
    }
    const putSchema = (id: string, value: Record<string, unknown>) => {
      let script = document.getElementById(id) as HTMLScriptElement | null;
      if (!script) { script = document.createElement('script'); script.id = id; script.type = 'application/ld+json'; document.head.appendChild(script); }
      script.textContent = JSON.stringify(value);
    };
    if (!noIndex && !isArticleRoute && currentNormalizedPath !== '/' && (changed || !document.getElementById('ld-breadcrumbs'))) {
      putSchema('ld-breadcrumbs', { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Главная', item: SITE_URL + '/' },
        { '@type': 'ListItem', position: 2, name: title, item: absoluteUrl },
      ] });
    }
    if (!noIndex && SERVICE_ROUTES.has(currentNormalizedPath) && (changed || !document.getElementById('ld-service'))) {
      putSchema('ld-service', { '@context': 'https://schema.org', '@type': 'Service', name: title, description, url: absoluteUrl, provider: { '@id': SITE_URL + '/#organization' } });
    }
    if (!noIndex && ['/blog', '/cases'].includes(currentNormalizedPath) && ![...document.head.querySelectorAll('script[type="application/ld+json"]')].some(n => n.textContent?.includes('"CollectionPage"'))) {
      putSchema('ld-collection', {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: title,
        url: absoluteUrl,
        inLanguage: 'ru',
        isPartOf: { '@type': 'WebSite', '@id': `${SITE_URL}/#website` },
        publisher: { '@type': 'Organization', '@id': `${SITE_URL}/#organization` },
      });
    }
    if (jsonLd) (Array.isArray(jsonLd) ? jsonLd : [jsonLd]).forEach((entry, i) => putSchema(entry['@type'] === 'FAQPage' ? 'ld-faq-page' : 'ld-route-' + i, entry));

    const setMeta = (name: string, content: string, isProperty = false) => {
      const selector = isProperty ? `meta[property="${name}"]` : `meta[name="${name}"]`;
      let meta = document.querySelector(selector);
      if (!meta) {
        meta = document.createElement('meta');
        if (isProperty) meta.setAttribute('property', name);
        else meta.setAttribute('name', name);
        document.head.appendChild(meta);
      }
      meta.setAttribute('content', content);
    };

    setMeta('description', description);
    setMeta('robots', noIndex ? 'noindex, nofollow, noarchive' : 'index, follow');

    setMeta('og:title', fullTitle, true);
    setMeta('og:description', description, true);
    setMeta('og:image', absoluteImage, true);
    setMeta('og:url', absoluteUrl, true);
    setMeta('og:type', type, true);
    setMeta('og:site_name', siteTitle, true);
    setMeta('og:locale', 'ru_RU', true);

    const setOptionalProperty = (name: string, content?: string) => {
      const selector = `meta[property="${name}"]`;
      const existing = document.querySelector(selector);
      if (!content) {
        existing?.remove();
        return;
      }
      setMeta(name, content, true);
    };
    setOptionalProperty('article:published_time', type === 'article' ? articlePublishedTime : undefined);
    setOptionalProperty('article:modified_time', type === 'article' ? articleModifiedTime : undefined);
    setOptionalProperty('article:section', type === 'article' ? articleSection : undefined);

    setMeta('twitter:card', 'summary_large_image');
    setMeta('twitter:title', fullTitle);
    setMeta('twitter:description', description);
    setMeta('twitter:image', absoluteImage);
    setMeta('twitter:url', absoluteUrl);

    const setAlternate = (hrefLang: string, href: string) => {
      const selector = `link[rel="alternate"][hreflang="${hrefLang}"]`;
      let link = document.querySelector(selector) as HTMLLinkElement | null;
      if (!link) {
        link = document.createElement('link');
        link.setAttribute('rel', 'alternate');
        link.setAttribute('hreflang', hrefLang);
        document.head.appendChild(link);
      }
      link.setAttribute('href', href);
    };

    let canonical = document.querySelector('link[rel="canonical"]');
    if (!canonical) {
      canonical = document.createElement('link');
      canonical.setAttribute('rel', 'canonical');
      document.head.appendChild(canonical);
    }
    canonical.setAttribute('href', absoluteUrl);
    setAlternate('ru', absoluteUrl);
    setAlternate('x-default', absoluteUrl);

    const upsertJsonLd = (id: string, payload: Record<string, unknown>) => {
      let script = document.getElementById(id) as HTMLScriptElement | null;
      if (!script) {
        script = document.createElement('script');
        script.id = id;
        script.type = 'application/ld+json';
        document.head.appendChild(script);
      }
      script.textContent = JSON.stringify(payload);
    };

    upsertJsonLd('ld-organization', {
      '@context': 'https://schema.org',
      '@type': 'Organization',
      '@id': `${SITE_URL}/#organization`,
      name: siteTitle,
      url: SITE_URL,
      foundingDate: BRAND_YEAR,
      logo: {
        '@type': 'ImageObject',
        url: `${SITE_URL}/images/brand/whale-wizard.png`,
      },
      image: absoluteImage,
      description: 'Таргетолог Meta Ads и специалист по Google Ads: настройка и ведение рекламы в Instagram, Facebook и Google под заявки, продажи и установки приложений.',
      alternateName: ['WhaleWzrd', 'whalewzrd.com'],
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
        description: RUSLAN_BIO,
        url: `${SITE_URL}/about/`,
      },
      email: 'white@whalewzrd.com',
      contactPoint: {
        '@type': 'ContactPoint',
        email: 'white@whalewzrd.com',
        contactType: 'customer support',
        areaServed: 'Worldwide',
        availableLanguage: ['Russian'],
      },
      sameAs: ['https://t.me/white_rsh', 'https://instagram.com/whalewzrd'],
    });

    upsertJsonLd('ld-website', {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      '@id': `${SITE_URL}/#website`,
      name: siteTitle,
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
    });

    window.dispatchEvent(new CustomEvent('ww:seo-updated', {
      detail: { title: fullTitle, url: absoluteUrl },
    }));
  }, [title, fullTitle, description, absoluteImage, absoluteUrl, type, noIndex, articlePublishedTime, articleModifiedTime, articleSection, jsonLd]);

  return null;
}
