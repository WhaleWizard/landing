import { catalogTokens, matchesCatalogQuery } from '../../shared/catalog-search';
import { BLOG_SECTIONS, normalizeTopicId, sectionOfArticle } from '../../src/app/data/blogSections';
import { BLOG_PAGE_SIZE, blogArticleOrder, blogArticleTimestamp, parseBlogPage } from '../../src/app/utils/blogListing';
import { articleCollectionCacheControl, CACHE_CONTROL, matchCache, putCache } from './cache';
import { fetchArticleSummariesWithFallback, filterVisibleArticles } from './articles';
import { findPageLock, readPageLockSnapshot } from './page-locks';
import { getArticlePath, isBotRequest, isCaseArticle, renderArticleCatalogHtml } from './seo';
import type { Article, Env } from './types';

type SectionPath = '/blog' | '/cases';

function getSiteUrl(env: Env, request: Request): string {
  if (env.SITE_URL) return env.SITE_URL.replace(/\/$/, '');
  return new URL(request.url).origin.replace(/\/$/, '');
}

function htmlResponse(html: string, status: number, cacheControl: string): Response {
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': cacheControl,
      Vary: 'User-Agent',
    },
  });
}


function articleReadMinutes(article: Article): number {
  const match = String(article.readTime || '').match(/\d+/);
  return match ? Number(match[0]) : Number.POSITIVE_INFINITY;
}

function buildTopics(articles: Article[]): Array<{ id: string; label: string; count: number }> {
  const counts = new Map<string, number>();
  for (const article of articles) {
    const section = sectionOfArticle(article);
    if (section) counts.set(section.id, (counts.get(section.id) || 0) + 1);
  }
  return BLOG_SECTIONS
    .filter((section) => counts.has(section.id))
    .map((section) => ({
      id: section.id,
      label: section.short,
      count: counts.get(section.id) || 0,
    }));
}

function buildCatalogCacheKey(requestUrl: URL, sectionPath: SectionPath, topic: string, sort: string, page: number): Request {
  const cleanUrl = new URL(`${sectionPath}/`, requestUrl.origin);
  if (topic) cleanUrl.searchParams.set('topic', topic);
  if (sort !== 'new') cleanUrl.searchParams.set('sort', sort);
  if (page > 1) cleanUrl.searchParams.set('page', String(page));
  return new Request(cleanUrl.toString(), { method: 'GET' });
}

/**
 * Серверный обработчик каталогов `/blog/` и `/cases/` для поисковых и AI-ботов.
 * Обычный браузер идёт дальше в `next()` на гидратируемую статику SPA,
 * а робот получает свежий список из D1 со всеми ссылками и HTML-пагинацией.
 */
export function createBlogListHandler(sectionPath: SectionPath): PagesFunction<Env> {
  return async ({ request, env, next, waitUntil }) => {
    const requestUrl = new URL(request.url);
    const isBot = isBotRequest(request);

    if (!requestUrl.pathname.endsWith('/')) {
      if (!isBot) return next();
      const siteUrl = getSiteUrl(env, request);
      const target = new URL(`${sectionPath}/`, `${siteUrl}/`);
      target.search = requestUrl.search;
      target.searchParams.delete('from');
      return new Response(null, {
        status: 301,
        headers: {
          Location: target.toString(),
          'Cache-Control': CACHE_CONTROL.noStore,
        },
      });
    }

    if (!isBot) {
      return next();
    }

    if (requestUrl.searchParams.has('from')) {
      const siteUrl = getSiteUrl(env, request);
      const target = new URL(`${sectionPath}/`, `${siteUrl}/`);
      target.search = requestUrl.search;
      target.searchParams.delete('from');
      return new Response(null, {
        status: 301,
        headers: {
          Location: target.toString(),
          'Cache-Control': CACHE_CONTROL.noStore,
        },
      });
    }

    const isCases = sectionPath === '/cases';
    const rawTopic = isCases ? '' : normalizeTopicId(requestUrl.searchParams.get('topic'));
    const rawSearch = isCases ? '' : String(requestUrl.searchParams.get('search') || '').trim();
    const rawSort = String(requestUrl.searchParams.get('sort') || 'new');
    const sort = !isCases && ['new', 'old', 'short'].includes(rawSort) ? rawSort : 'new';
    const page = parseBlogPage(requestUrl.searchParams.get('page'));
    const hasSearch = rawSearch.length > 0;
    const isNonDefaultSort = sort !== 'new';
    // Only canonical first pages are finite, known invalidation targets.
    // Arbitrary filters and pagination must not outlive a withdrawal or lock.
    const cacheKey = hasSearch || rawTopic || isNonDefaultSort || page > 1 ? null : buildCatalogCacheKey(requestUrl, sectionPath, rawTopic, sort, page);

    if (cacheKey) {
      try {
        const cached = await matchCache(cacheKey);
        if (cached) return cached;
      } catch {
        // Ошибка кэша не должна мешать отдаче каталога боту.
      }
    }

    try {
      const siteUrl = getSiteUrl(env, request);
      const [{ locks }, allArticles] = await Promise.all([
        readPageLockSnapshot(env, waitUntil),
        fetchArticleSummariesWithFallback(env, request),
      ]);
      const now = new Date();
      const visible = filterVisibleArticles(allArticles, now.toISOString())
        .filter((article) => !findPageLock(locks, getArticlePath(article)));

      const scoped = visible.filter((article) => (isCases ? isCaseArticle(article) : !isCaseArticle(article)));
      const topics = isCases ? [] : buildTopics(scoped);
      const activeTopicRule = rawTopic ? BLOG_SECTIONS.find((item) => item.id === rawTopic) || null : null;
      const activeTopic = activeTopicRule ? activeTopicRule.id : '';

      const queryTokens = catalogTokens(rawSearch);
      const filtered = scoped
        .filter((article) => {
          if (activeTopicRule && sectionOfArticle(article)?.id !== activeTopicRule.id) return false;
          if (queryTokens.length === 0) return true;
          const haystack = catalogTokens([
            article.title,
            article.description,
            article.category,
            sectionOfArticle(article)?.label || '',
            Array.isArray(article.tags) ? article.tags.join(' ') : '',
            article.summary || '',
          ].join(' '));
          return matchesCatalogQuery(queryTokens, haystack);
        })
        .sort((a, b) => {
          if (sort === 'short') return articleReadMinutes(a) - articleReadMinutes(b);
          const difference = blogArticleTimestamp(a) - blogArticleTimestamp(b);
          if (difference !== 0) return sort === 'old' ? difference : -difference;
          return blogArticleOrder(a) - blogArticleOrder(b);
        });

      const totalPages = Math.max(1, Math.ceil(filtered.length / BLOG_PAGE_SIZE));
      const outOfBounds = page > totalPages && filtered.length > 0;
      const safePage = outOfBounds ? totalPages : page;
      const start = (safePage - 1) * BLOG_PAGE_SIZE;
      const pageItems = filtered.slice(start, start + BLOG_PAGE_SIZE);

      const html = renderArticleCatalogHtml(siteUrl, {
        sectionPath,
        articles: pageItems,
        totalCount: filtered.length,
        allSectionCount: scoped.length,
        page: safePage,
        totalPages,
        topic: activeTopic,
        topicLabel: activeTopicRule?.label || '',
        topics,
        isSearchNoIndex: hasSearch || isNonDefaultSort || outOfBounds,
      });

      const cacheControl = !cacheKey || outOfBounds
        ? CACHE_CONTROL.noStore
        : articleCollectionCacheControl(CACHE_CONTROL.botArticle, allArticles, now.getTime());
      const response = htmlResponse(html, outOfBounds ? 404 : 200, cacheControl);

      if (cacheKey && cacheControl !== CACHE_CONTROL.noStore && !outOfBounds) {
        waitUntil(putCache(cacheKey, response).catch(() => undefined));
      }
      return response;
    } catch {
      return new Response('Temporarily unavailable', { status: 503, headers: {
        'Cache-Control': CACHE_CONTROL.noStore, 'Retry-After': '60', Vary: 'User-Agent',
      } });
    }
  };
}
