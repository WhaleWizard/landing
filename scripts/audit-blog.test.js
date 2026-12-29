import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

test('главная сохраняет порядок при одинаковых датах в HTML и в публичном API', async () => {
  const bundle = await build({
    entryPoints: ['src/app/utils/homeArticles.ts'],
    bundle: true,
    format: 'esm',
    write: false,
  });
  const { selectHomeArticles } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`);
  const articles = [
    { slug: 'earlier', date: '04.05.2026' },
    { slug: 'b', date: '05.05.2026' },
    { slug: 'a', date: '05.05.2026' },
    { slug: 'edited', date: '05.05.2026', updatedAt: '2026-05-07T01:00:00Z' },
    { slug: 'pinned', featuredOrder: 1 },
    { slug: 'case', category: ' Кейсы ', featuredOrder: 1 },
  ];
  const expected = ['pinned', 'edited', 'a', 'b', 'earlier'];
  assert.deepEqual(selectHomeArticles(articles).map((item) => item.slug), expected);
  assert.deepEqual(selectHomeArticles([...articles].reverse()).map((item) => item.slug), expected);
  const more = Array.from({ length: 15 }, (_, i) => ({ slug: 'extra-' + i }));
  const carousel = selectHomeArticles([...articles, ...more]);
  assert.equal(carousel.length, 12);
  assert.deepEqual(carousel.slice(0, expected.length).map(a => a.slug), expected);
  assert.ok(!carousel.some(a => a.slug === 'case'));
});

test('F-010: seed consumed after initial read in ArticlesContext', () => {
  const code = readFileSync('src/app/context/ArticlesContext.tsx', 'utf8');
  assert.match(code, /consumeArticleSeed\(\)/);
  assert.match(code, /seedConsumed/);
  assert.match(code, /if \(seedConsumed\) return missing;/);
});

test('F-013: ё normalization, prefix matching, short queries, and browser/edge parity', async () => {
  const blogCode = readFileSync('src/app/pages/BlogPage.tsx', 'utf8');
  assert.match(blogCode, /\.replace\(\/ё\/g, 'е'\)/);
  const edgeCode = readFileSync('functions/_lib/blog-list-page.ts', 'utf8');
  for (const code of [blogCode, edgeCode]) {
    assert.match(code, /matchesCatalogQuery\(/);
    assert.match(code, /import.*shared\/catalog-search/);
  }
  const compiled = await build({entryPoints:['shared/catalog-search.ts'],bundle:true,write:false,format:'esm',platform:'node'});
  const {catalogTokens, matchesCatalogQuery} = await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].text).toString('base64'));
  const words = catalogTokens('ИИ и GA: расчёт стоимости. A/B тест');
  for (const q of ['ии','GA','расчет','стоим','A/B']) assert.equal(matchesCatalogQuery(catalogTokens(q), words),true,q);
  assert.equal(matchesCatalogQuery(catalogTokens('GA'),catalogTokens('game')),false);


  const casesCode = readFileSync('src/app/pages/CasesPage.tsx', 'utf8');
  assert.match(casesCode, /\.replace\(\/ё\/g, 'е'\)/);
  assert.match(casesCode, /word\.startsWith\(token\)/);
});

test('F-014 & F-046: extractRelatedArticles matches by section first, sorts by score', () => {
  const code = readFileSync('src/app/pages/BlogPage.tsx', 'utf8');
  assert.match(code, /articleSectionId/);
  assert.match(code, /const sameSection = currentSectionId && articleSectionId/);
  assert.match(code, /const byScore = b\.score - a\.score;/);
});

test('F-043: useDragScroll prevents default on dragstart', () => {
  const code = readFileSync('src/app/hooks/useDragScroll.ts', 'utf8');
  assert.match(code, /node\.addEventListener\('dragstart', handleDragStart\)/);
  assert.match(code, /node\.removeEventListener\('dragstart', handleDragStart\)/);
});

test('F-045: breadcrumbs preserved and updated when leaving article in BlogPage', () => {
  const code = readFileSync('src/app/pages/BlogPage.tsx', 'utf8');
  assert.match(code, /listBreadcrumbPayload/);
  assert.match(code, /'@type': 'BreadcrumbList'/);
});

test('F-048: absoluteArticleImage preserves full URLs and prepends site url', () => {
  const code = readFileSync('src/app/pages/BlogPage.tsx', 'utf8');
  assert.match(code, /\/\^https\?:\\\/\\\//i);
});

test('F-049: listPathname uses trailing slash to match static build', () => {
  const blogCode = readFileSync('src/app/pages/BlogPage.tsx', 'utf8');
  assert.match(blogCode, /const listPathname = '\/blog\/';/);
  const casesCode = readFileSync('src/app/pages/CasesPage.tsx', 'utf8');
  assert.match(casesCode, /const listPathname = '\/cases\/';/);
});

test('F-050: mobile topics limit is 3, desktop is 4', () => {
  const code = readFileSync('src/app/pages/BlogPage.tsx', 'utf8');
  assert.match(code, /const visibleLimit = isMobile \? 3 : 4;/);
  assert.match(code, /hiddenIndex >= visibleLimit/);
});

test('F-130: article date formatting uses Asia/Tashkent timezone', () => {
  const articleDateCode = readFileSync('src/app/utils/articleDate.ts', 'utf8');
  assert.match(articleDateCode, /timeZone: 'Asia\/Tashkent'/);

  const seoCode = readFileSync('functions/_lib/seo.ts', 'utf8');
  assert.match(seoCode, /timeZone: 'Asia\/Tashkent'/);

  const genCode = readFileSync('scripts/generate-pages.js', 'utf8');
  assert.match(genCode, /timeZone: 'Asia\/Tashkent'/);

  const calCode = readFileSync('src/app/components/admin/ArticleCalendar.tsx', 'utf8');
  assert.match(calCode, /ownerToday\(Date\.parse/);
});

test('DA-150: known aliases are acyclic and links in the versioned emergency snapshot resolve', async () => {
  const { inspectArticleLinks } = await import('./article-link-integrity.js');
  const bundle = await build({ entryPoints: ['shared/article-redirects.ts'], bundle: true, format: 'esm', platform: 'node', write: false });
  const { RENAMED_ARTICLE_SLUGS } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`);
  const seed = JSON.parse(readFileSync('public/articles.seed.json', 'utf8'));
  const { brokenLinks, invalidAliases } = inspectArticleLinks(seed.articles || seed, RENAMED_ARTICLE_SLUGS);
  assert.deepEqual(brokenLinks, []);
  assert.deepEqual(invalidAliases, []);
  const fixture = [{ slug: 'a', content: '<a href="/blog/old">alias</a><a href="/blog/missing">missing</a>' }, { slug: 'b' }];
  const result = inspectArticleLinks(fixture, { old: 'b', other: 'unpublished' });
  assert.deepEqual(result.brokenLinks, ['a → missing']);
  assert.deepEqual(result.missingAliasTargets, ['other → unpublished']);
});
