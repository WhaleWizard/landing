import assert from 'node:assert/strict';
import { resolveManifestImage } from './article-image-manifest.js';
import { STATIC_ROUTES } from './config.js';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import test from 'node:test';

const ROOT = process.cwd();
const DIST = join(ROOT, 'dist');
const SITE_URL = String(process.env.SITE_URL || 'https://www.whalewzrd.com').replace(/\/$/, '');
const NO_INDEX_ROUTES = new Set(['/admin', '/admin/content-preview', '/thank-you']);

/**
 * CSP живёт в двух местах: `functions/_middleware.ts` отдаёт её документам,
 * `public/_headers` — статике, которая проходит мимо Pages Functions.
 *
 * Раньше здесь лежала третья копия строки, и тест сравнивал `_headers`
 * сам с собой: правку во `frame-src` внесли только в middleware, а тест
 * остался зелёным. Теперь ожидание собирается из самого middleware, поэтому
 * разойтись молча они больше не могут.
 */
function readMiddlewareCsp() {
  const source = readFileSync(join(ROOT, 'functions', '_middleware.ts'), 'utf8');
  const start = source.indexOf('function buildCsp()');
  assert.ok(start >= 0, 'в functions/_middleware.ts нет buildCsp()');
  const arrayStart = source.indexOf('const directives = [', start);
  assert.ok(arrayStart >= 0, 'в buildCsp() нет массива directives');
  const arrayEnd = source.indexOf('\n  ];', arrayStart);
  assert.ok(arrayEnd > arrayStart, 'массив directives в buildCsp() не закрыт');

  const body = source.slice(arrayStart, arrayEnd);
  const directives = [...body.matchAll(/^\s*(['"])(.*?)\1,\s*$/gm)].map((match) => match[2]);
  assert.ok(directives.length >= 10, 'из buildCsp() вычитано подозрительно мало директив');
  return directives.join('; ');
}

const STATIC_SECURITY_HEADERS = new Map([
  ['x-content-type-options', 'nosniff'],
  ['x-frame-options', 'SAMEORIGIN'],
  ['referrer-policy', 'strict-origin-when-cross-origin'],
  ['permissions-policy', 'camera=(), microphone=(), geolocation=()'],
  ['cross-origin-opener-policy', 'same-origin-allow-popups'],
  ['content-security-policy', readMiddlewareCsp()],
  ['strict-transport-security', 'max-age=31536000; includeSubDomains; preload'],
]);

function parseHeadersFile(source) {
  const rules = new Map();
  let currentPattern = null;

  for (const rawLine of source.split(/\r?\n/)) {
    if (!rawLine.trim() || rawLine.trimStart().startsWith('#')) continue;
    if (!/^\s/.test(rawLine)) {
      currentPattern = rawLine.trim();
      rules.set(currentPattern, new Map());
      continue;
    }

    assert.ok(currentPattern, `_headers contains a header without a route: ${rawLine.trim()}`);
    // `! Header-Name` снимает заголовок, унаследованный от более общего
    // правила; Cloudflare Pages иначе склеивает оба значения через запятую.
    const detach = rawLine.trim().match(/^!\s*(\S+)$/);
    if (detach) {
      rules.get(currentPattern).set(`!${detach[1].toLowerCase()}`, true);
      continue;
    }
    const separator = rawLine.indexOf(':');
    assert.ok(separator > 0, `_headers contains an invalid header: ${rawLine.trim()}`);
    const name = rawLine.slice(0, separator).trim().toLowerCase();
    const value = rawLine.slice(separator + 1).trim();
    rules.get(currentPattern).set(name, value);
  }

  return rules;
}

function routePatternMatches(pattern, pathname) {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*');
  return new RegExp(`^${escaped}$`).test(pathname);
}

function invokesFunction(config, pathname) {
  return config.include.some((pattern) => routePatternMatches(pattern, pathname))
    && !config.exclude.some((pattern) => routePatternMatches(pattern, pathname));
}

function walkIndexFiles(directory) {
  const files = [];
  for (const entry of readdirSync(directory)) {
    const pathname = join(directory, entry);
    if (statSync(pathname).isDirectory()) files.push(...walkIndexFiles(pathname));
    else if (entry === 'index.html') files.push(pathname);
  }
  return files;
}

function routeFromFile(pathname) {
  const rel = relative(DIST, pathname).split(sep).join('/');
  if (rel === 'index.html') return '/';
  return `/${rel.replace(/\/index\.html$/, '')}`;
}

function canonicalForRoute(route) {
  if (route === '/') return `${SITE_URL}/`;
  if (/^\/(blog|cases)\/[^/]+$/.test(route)) return `${SITE_URL}${route}`;
  return `${SITE_URL}${route}/`;
}

function tags(source, name) {
  return [...source.matchAll(new RegExp(`<${name}\\b[^>]*>`, 'gi'))].map((match) => match[0]);
}

function attribute(tag, name) {
  const match = tag.match(new RegExp(`\\b${name}=["']([^"']*)["']`, 'i'));
  return match?.[1] ?? null;
}

function meta(head, attributeName, attributeValue) {
  return tags(head, 'meta').filter((tag) => attribute(tag, attributeName)?.toLowerCase() === attributeValue.toLowerCase());
}

function links(head, rel) {
  return tags(head, 'link').filter((tag) => attribute(tag, 'rel')?.toLowerCase() === rel.toLowerCase());
}

function findManifestEntry(manifest, sourcePath) {
  const normalizedSource = sourcePath.replace(/\\/g, '/');
  const expectedName = normalizedSource.split('/').pop().replace(/\.[^.]+$/, '');
  return Object.entries(manifest)
    .map(([key, item]) => {
      const source = String(item?.src || '').replace(/\\/g, '/');
      const file = String(item?.file || '');
      const fileStem = file.split('/').pop()?.replace(/\.[^.]+$/, '') || '';
      let score = 0;
      if (key === normalizedSource) score = 100;
      else if (source === normalizedSource) score = 90;
      else if (item?.name === expectedName) score = 70;
      else if (file.endsWith('.js') && (fileStem === expectedName || fileStem.startsWith(`${expectedName}-`))) score = 60;
      return { key, item, score };
    })
    .filter(({ score }) => score > 0)
    .sort((left, right) => right.score - left.score)
    .map(({ key, item }) => [key, item])[0];
}

function parseJsonLd(head, route) {
  const result = [];
  const scripts = [...head.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  for (const [, attrs, content] of scripts) {
    if (attribute(`<script ${attrs}>`, 'type') !== 'application/ld+json') continue;
    assert.doesNotMatch(content, /<\/script/i, `${route}: JSON-LD must not contain a raw closing script tag`);
    assert.doesNotThrow(() => JSON.parse(content), `${route}: JSON-LD must be valid JSON`);
    result.push({ id: attribute(`<script ${attrs}>`, 'id'), value: JSON.parse(content) });
  }
  return result;
}

test('every generated HTML route has one coherent SEO contract', () => {
  assert.ok(existsSync(DIST), 'dist/ is missing; run the production build first');
  const files = walkIndexFiles(DIST);
  assert.ok(files.length >= 10, 'expected generated HTML routes');

  const indexableCanonicals = new Set();
  for (const pathname of files) {
    const route = routeFromFile(pathname);
    const html = readFileSync(pathname, 'utf8');
    const head = html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)?.[1] || '';
    const expectedCanonical = canonicalForRoute(route);
    const noIndex = NO_INDEX_ROUTES.has(route);

    assert.match(html, /<html\b[^>]*\blang=["']ru["']/i, `${route}: html lang must be ru`);
    const titles = [...head.matchAll(/<title\b[^>]*>([\s\S]*?)<\/title>/gi)];
    assert.equal(titles.length, 1, `${route}: expected exactly one title`);
    assert.ok(titles[0][1].trim().length > 0, `${route}: title must not be empty`);
    assert.doesNotMatch(titles[0][1], /\| Whale Wizard\s*\| Whale Wizard/i, `${route}: duplicated site-name suffix`);

    const descriptions = meta(head, 'name', 'description');
    assert.equal(descriptions.length, 1, `${route}: expected exactly one meta description`);
    assert.ok((attribute(descriptions[0], 'content') || '').trim().length >= 20, `${route}: description is too short`);

    const canonicalLinks = links(head, 'canonical');
    assert.equal(canonicalLinks.length, 1, `${route}: expected exactly one canonical`);
    assert.equal(attribute(canonicalLinks[0], 'href'), expectedCanonical, `${route}: canonical mismatch`);

    const robots = meta(head, 'name', 'robots');
    assert.equal(robots.length, 1, `${route}: expected exactly one robots meta`);
    assert.equal(
      attribute(robots[0], 'content'),
      noIndex ? 'noindex, nofollow, noarchive' : 'index, follow',
      `${route}: robots directive mismatch`,
    );

    const alternates = links(head, 'alternate');
    for (const language of ['ru', 'x-default']) {
      const matches = alternates.filter((tag) => attribute(tag, 'hreflang') === language);
      assert.equal(matches.length, 1, `${route}: expected one ${language} alternate`);
      assert.equal(attribute(matches[0], 'href'), expectedCanonical, `${route}: ${language} alternate mismatch`);
    }

    const ogUrls = meta(head, 'property', 'og:url');
    const twitterUrls = meta(head, 'name', 'twitter:url');
    assert.equal(ogUrls.length, 1, `${route}: expected one og:url`);
    assert.equal(twitterUrls.length, 1, `${route}: expected one twitter:url`);
    assert.equal(attribute(ogUrls[0], 'content'), expectedCanonical, `${route}: og:url mismatch`);
    assert.equal(attribute(twitterUrls[0], 'content'), expectedCanonical, `${route}: twitter:url mismatch`);

    assert.equal((html.match(/<h1\b/gi) || []).length, 1, `${route}: expected exactly one H1`);
    const h1Match = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
    const h1PlainText = (h1Match?.[1] || '').replace(/<[^>]+>/g, '').replace(/&nbsp;|&#160;|\u00A0/g, ' ').replace(/\s+/g, ' ').trim();
    assert.doesNotMatch(
      h1PlainText,
      /(?::[А-Яа-яЁёA-Za-z]|[а-яё][А-ЯЁ])/,
      `${route}: H1 contains glued words between lines: "${h1PlainText}"`,
    );
    assert.doesNotMatch(html, /\bPROBE\b/, `${route}: probe marker leaked into generated HTML`);

    const llmsAlternates = alternates.filter(
      (tag) => attribute(tag, 'type') === 'text/plain' && attribute(tag, 'href') === `${SITE_URL}/llms.txt`,
    );
    assert.equal(llmsAlternates.length, 1, `${route}: expected one llms.txt alternate discovery link`);

    const jsonLd = parseJsonLd(head, route);
    const ids = jsonLd.map((item) => item.id).filter(Boolean);
    assert.equal(new Set(ids).size, ids.length, `${route}: duplicate JSON-LD ids`);
    const types = jsonLd.map((item) => item.value?.['@type']);
    if (noIndex) {
      assert.equal(jsonLd.length, 0, `${route}: noindex utility page must not carry indexable JSON-LD`);
    } else {
      assert.ok(types.includes('Organization'), `${route}: missing organization schema`);
      assert.ok(types.includes('WebSite'), `${route}: missing website schema`);
      const website = jsonLd.find((item) => item.value?.['@type'] === 'WebSite')?.value;
      assert.equal(website?.['@id'], `${SITE_URL}/#website`, `${route}: WebSite must carry canonical @id`);
      assert.equal(website?.publisher?.['@id'], `${SITE_URL}/#organization`, `${route}: WebSite must reference Organization @id`);
      indexableCanonicals.add(expectedCanonical);
    }

    if (/^\/(blog|cases)\/[^/]+$/.test(route)) {
      const articleLd = jsonLd.filter((item) => item.id === 'ld-article');
      assert.equal(articleLd.length, 1, `${route}: expected one article schema`);
      assert.equal(articleLd[0].value?.author?.['@id'], `${SITE_URL}/about/#ruslan`, `${route}: article author must link to /about/#ruslan`);
      assert.equal(articleLd[0].value?.isPartOf?.['@id'], `${SITE_URL}/#website`, `${route}: article must link isPartOf to /#website`);
      assert.ok(articleLd[0].value?.wordCount > 0, `${route}: article schema must include positive wordCount`);
      assert.equal(articleLd[0].value?.speakable?.['@type'], 'SpeakableSpecification', `${route}: article schema must include speakable`);
      assert.equal(jsonLd.filter((item) => item.id === 'ld-breadcrumbs').length, 1, `${route}: expected one breadcrumb schema`);
      assert.equal(meta(head, 'property', 'og:type').map((tag) => attribute(tag, 'content'))[0], 'article', `${route}: og:type must be article`);
      assert.equal(meta(head, 'property', 'article:published_time').length, 1, `${route}: missing published time`);
    }
    if (route === '/blog' || route === '/cases') {
      const collection = jsonLd.find((item) => item.value?.['@type'] === 'CollectionPage')?.value;
      assert.ok(collection, `${route}: static catalog HTML must include CollectionPage schema`);
      assert.equal(collection?.isPartOf?.['@id'], `${SITE_URL}/#website`, `${route}: CollectionPage must link isPartOf`);
      assert.equal(collection?.publisher?.['@id'], `${SITE_URL}/#organization`, `${route}: CollectionPage must link publisher`);
    }
    const articleSeeds = [...head.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
      .filter(([, attrs]) => attribute(`<script ${attrs}>`, 'id') === 'ww-article-seed')
      .map(([, , content]) => content);
    if (route === '/' || route === '/blog' || route === '/cases') {
      assert.equal(articleSeeds.length, 1, `${route}: expected exactly one article-list seed`);
      const seed = JSON.parse(articleSeeds[0]);
      assert.ok(Array.isArray(seed), `${route}: article-list seed must be an array`);
      assert.ok(seed.every((article) => article?._summary === true && article?.content === ''), `${route}: seed must contain summaries only`);
    } else if (/^\/(blog|cases)\/[^/]+$/.test(route)) {
      assert.equal(articleSeeds.length, 1, `${route}: expected exactly one article detail seed`);
      const seed = JSON.parse(articleSeeds[0]);
      assert.ok(!Array.isArray(seed) && seed?._summary !== true, `${route}: detail seed must stay complete`);
    }
    if (route === '/faq') assert.ok(types.includes('FAQPage'), '/faq: missing FAQPage schema');
    if (route === '/marketing-glossary') assert.ok(types.includes('DefinedTermSet'), '/marketing-glossary: missing DefinedTermSet schema');
    if (route === '/about') {
      const profile = parseJsonLd(html, route).find(({ value }) => value?.['@type'] === 'ProfilePage');
      assert.equal(profile?.value.mainEntity.name, 'Руслан');
      assert.equal(profile?.value.mainEntity.alternateName, 'Whale Wizard');
      assert.equal(profile?.value.mainEntity.worksFor?.['@id'], `${SITE_URL}/#organization`);
      assert.equal(profile?.value.isPartOf?.['@id'], `${SITE_URL}/#website`);
      assert.doesNotMatch(String(profile?.value.name || ''), /\u00A0/);
      assert.match(html, /data-ww-first-screen="\/about"/);
      assert.match(head, /"key":"site:about"/);
    }
  }

  const sitemap = readFileSync(join(DIST, 'sitemap.xml'), 'utf8');
  const sitemapUrls = new Set([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1].replace(/&amp;/g, '&')));
  assert.deepEqual(sitemapUrls, indexableCanonicals, 'sitemap must contain exactly the indexable canonical HTML routes');
  assert.ok(!sitemap.includes('/feed.xml</loc>'), 'feed.xml must not be listed as an indexable page');
  assert.ok(!sitemap.includes('/llms.txt</loc>'), 'llms.txt must not be listed as an indexable page');
});

test('discovery files are present and robots points to the canonical sitemap', () => {
  for (const filename of ['llms.txt', 'robots.txt', 'sitemap.xml']) {
    assert.ok(existsSync(join(DIST, filename)), `${filename} is missing`);
  }
  const dynamicFeedPath = join(ROOT, 'functions', 'feed.xml.ts');
  const dynamicSitemapPath = join(ROOT, 'functions', 'sitemap.xml.ts');
  assert.ok(existsSync(dynamicFeedPath), 'dynamic feed.xml function is missing');
  assert.ok(existsSync(dynamicSitemapPath), 'dynamic sitemap.xml function is missing');
  const dynamicSitemap = readFileSync(dynamicSitemapPath, 'utf8');
  assert.doesNotMatch(dynamicSitemap, /['"]\/feed\.xml['"]/, 'dynamic sitemap must not index feed.xml');
  assert.doesNotMatch(dynamicSitemap, /['"]\/llms\.txt['"]/, 'dynamic sitemap must not index llms.txt');

  const staticRoutesMatch = dynamicSitemap.match(/const STATIC_ROUTES = \[([^\]]*)\]/);
  assert.ok(staticRoutesMatch, 'STATIC_ROUTES must be present in functions/sitemap.xml.ts');
  const routesInDynamicSitemap = staticRoutesMatch[1]
    .split(',')
    .map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
    .filter(Boolean);
  assert.deepEqual(
    new Set(routesInDynamicSitemap),
    new Set(STATIC_ROUTES),
    'functions/sitemap.xml.ts and scripts/config.js STATIC_ROUTES must stay in sync',
  );
  const robots = readFileSync(join(DIST, 'robots.txt'), 'utf8');
  assert.match(robots, new RegExp(`Sitemap: ${SITE_URL.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/sitemap\\.xml`));
  // Служебные страницы закрыты заголовком `noindex`, а не запретом обхода:
  // запрещённую в robots.txt страницу робот не скачивает и потому `noindex` не
  // видит. Тот же довод уже применён к `/api/*`. Проверяем обе половины
  // правила: запрета здесь нет, а `noindex` в разметке админки есть.
  assert.doesNotMatch(robots, /^Disallow: \/admin$/m);
  const adminHtml = readFileSync(join(DIST, 'admin', 'index.html'), 'utf8');
  assert.match(adminHtml, /content="noindex, nofollow, noarchive"/);
});

test('commercial pages expose links in their visible SSR content and use truthful sitemap dates', () => {
  const sitemap = readFileSync(join(DIST, 'sitemap.xml'), 'utf8');
  const indexableUrls = new Set([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, url]) => url));
  for (const route of ['meta-ads', 'meta-apps', 'online-schools', 'google-ads', 'consult']) {
    const html = readFileSync(join(DIST, route, 'index.html'), 'utf8');
    const section = html.match(/<section aria-labelledby="service-practice-title"[^>]*>[\s\S]*?<\/section>/)?.[0];
    assert.ok(section, route + ' needs the commercial search section in SSR');
    const targets = [...section.matchAll(/<a\b[^>]*href="([^"]+)"/g)].map(([, href]) => href);
    assert.equal(targets.length, 2, route + ' must have two contextual links');
    for (const target of targets) {
      assert.ok(indexableUrls.has(SITE_URL + target), 'non-canonical or missing target ' + target);
    }
  }
  for (const [, url, tail] of sitemap.matchAll(/<url><loc>([^<]+)<\/loc>(.*?)<\/url>/g)) {
    if (STATIC_ROUTES.some((route) => canonicalForRoute(route) === url)) {
      assert.doesNotMatch(tail, /<lastmod>/, 'a static route must not be dated by the build');
    }
  }
});

test('article routes are served with their own meta, not the home page shell', () => {
  // Раньше страница статьи отдавала обычному браузеру корневой index.html:
  // Google видел на каждом материале canonical главной и не индексировал их.
  const handler = readFileSync(join(ROOT, 'functions', '_lib', 'article-page.ts'), 'utf8');

  for (const section of ['blog', 'cases']) {
    const route = readFileSync(join(ROOT, 'functions', section, '[slug].ts'), 'utf8');
    assert.match(route, /createArticlePageHandler/, `functions/${section}/[slug].ts must use the shared handler`);
    assert.doesNotMatch(
      route,
      /new URL\('\/index\.html'/,
      `functions/${section}/[slug].ts must not swap the article for the home shell`,
    );
  }

  assert.match(handler, /applyArticleMeta/, 'handler must rewrite the shell meta tags');
  assert.match(handler, /link\[rel="canonical"\]/, 'handler must rewrite the canonical link');
  assert.match(handler, /return articleRedirect\(requestUrl, siteUrl, `\$\{sectionPath\}\/\$\{slug\}`\)/, 'trailing-slash article URLs must redirect to the canonical form');
  assert.match(handler, /target\.search = requestUrl\.search/, 'article redirects must preserve UTM and click-id query parameters');
  assert.match(handler, /status: 404/, 'a missing article must answer 404, not 200');
});

test('FX-09: home, blog and cases start the app with a bounded idle wait', () => {
  for (const route of ['/', '/blog/', '/cases/']) {
    const html = readFileSync(join(DIST, route.slice(1), 'index.html'), 'utf8');
    const boot = html.match(/<script type="module">\(function\(\)\{var u='(\/assets\/[^']+\.js)'[\s\S]*?<\/script>/);
    assert.ok(boot, `${route}: missing executable app bootstrap`);
    assert.match(boot[0], /\bimport\(/, `${route}: bootstrap must load the app entry`);
    assert.ok(existsSync(join(DIST, boot[1].slice(1))), `${route}: bootstrap points at a missing app entry`);
    assert.match(boot[0], /requestIdleCallback\(go,\{timeout:1500\}\)/, `${route}: idle wait must have a timeout`);
    assert.doesNotMatch(boot[0], /requestIdleCallback\|\|/);
  }
});

test('blog and article HTML preload the private BlogPage route chunk', () => {
  const manifestPath = join(DIST, '.vite', 'manifest.json');
  assert.ok(existsSync(manifestPath), 'Vite manifest is missing');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const resolved = findManifestEntry(manifest, 'src/app/pages/BlogPage.tsx');
  assert.ok(resolved, 'BlogPage entry is missing from the Vite manifest');

  const [, blogEntry] = resolved;
  assert.ok(blogEntry.file, 'BlogPage manifest entry must name its output file');

  const articleFile = walkIndexFiles(DIST).find((pathname) => (
    /^\/(blog|cases)\/[^/]+$/.test(routeFromFile(pathname))
  ));
  assert.ok(articleFile, 'expected at least one generated article page');

  const routes = [
    { route: '/blog', pathname: join(DIST, 'blog', 'index.html') },
    { route: routeFromFile(articleFile), pathname: articleFile },
  ];
  const expectedFiles = [
    blogEntry.file,
    ...(blogEntry.imports || [])
      .filter((reference) => reference !== 'index.html')
      .map((reference) => manifest[reference]?.file)
      .filter(Boolean),
  ];

  for (const { route, pathname } of routes) {
    const html = readFileSync(pathname, 'utf8');
    const head = html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)?.[1] || '';
    const preloads = new Set(links(head, 'modulepreload').map((tag) => attribute(tag, 'href')));
    for (const file of expectedFiles) {
      assert.ok(preloads.has(`/${file}`), `${route}: missing modulepreload for ${file}`);
    }
  }
});

test('legal and confirmation HTML preload only their own static dependency graph', () => {
  const manifest = JSON.parse(readFileSync(join(DIST, '.vite', 'manifest.json'), 'utf8'));
  const routes = [
    ['/privacy-policy', 'src/app/pages/PrivacyPolicy.tsx'],
    ['/offer', 'src/app/pages/Offer.tsx'],
    ['/cookie-policy', 'src/app/pages/CookiePolicy.tsx'],
    ['/thank-you', 'src/app/pages/ThankYou.tsx'],
  ];

  for (const [route, source] of routes) {
    const resolved = findManifestEntry(manifest, source);
    assert.ok(resolved, `${route}: route entry is missing from the Vite manifest`);
    const [routeKey] = resolved;
    const graph = new Map();
    const collect = (key) => {
      if (graph.has(key)) return;
      const item = manifest[key];
      assert.ok(item, `${route}: unresolved static dependency ${key}`);
      graph.set(key, item);
      for (const imported of item.imports || []) collect(imported);
    };
    collect('index.html');
    collect(routeKey);

    const html = readFileSync(join(DIST, route.slice(1), 'index.html'), 'utf8');
    const head = html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)?.[1] || '';
    const preloads = links(head, 'modulepreload').map((tag) => attribute(tag, 'href'));
    const stylesheets = new Set(links(head, 'stylesheet').map((tag) => attribute(tag, 'href')));
    const scripts = new Set(tags(head, 'script').map((tag) => attribute(tag, 'src')));
    const expectedModules = new Set([...graph.values()].map((item) => `/${item.file}`));

    assert.equal(preloads.length, new Set(preloads).size, `${route}: duplicate modulepreload`);
    for (const href of preloads) {
      assert.ok(expectedModules.has(href), `${route}: unrelated or deferred module was preloaded: ${href}`);
    }
    for (const item of graph.values()) {
      assert.ok(
        preloads.includes(`/${item.file}`) || scripts.has(`/${item.file}`),
        `${route}: static dependency ${item.file} waits for JavaScript discovery`,
      );
      for (const css of item.css || []) {
        assert.ok(stylesheets.has(`/${css}`), `${route}: route CSS ${css} waits for JavaScript discovery`);
      }
    }
  }
});

test('service HTML links route stylesheets before its lazy route executes', () => {
  const manifestPath = join(DIST, '.vite', 'manifest.json');
  assert.ok(existsSync(manifestPath), 'Vite manifest is missing');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const resolved = findManifestEntry(manifest, 'src/app/pages/ServiceLandingPage.tsx');
  assert.ok(resolved, 'ServiceLandingPage entry is missing from the Vite manifest');

  const [, serviceEntry] = resolved;
  const expectedCss = new Set([
    ...(serviceEntry.css || []),
    ...(serviceEntry.imports || []).flatMap((reference) => manifest[reference]?.css || []),
  ]);
  assert.ok(expectedCss.size > 0, 'ServiceLandingPage manifest entry must expose route CSS');

  for (const route of ['/google-ads', '/meta-ads', '/meta-apps', '/online-schools']) {
    const html = readFileSync(join(DIST, route.slice(1), 'index.html'), 'utf8');
    const head = html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)?.[1] || '';
    const stylesheets = new Set(links(head, 'stylesheet').map((tag) => attribute(tag, 'href')));
    for (const file of expectedCss) {
      assert.ok(stylesheets.has(`/${file}`), `${route}: missing route stylesheet ${file}`);
    }
  }
});

test('consultation image preloads match the responsive desk actually rendered by its hero', () => {
  const html = readFileSync(join(DIST, 'consult', 'index.html'), 'utf8');
  const head = html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)?.[1] || '';
  const images = links(head, 'preload').filter((tag) => attribute(tag, 'as') === 'image');
  const sceneCss = readFileSync(join(ROOT, 'src', 'styles', 'consult-desk-scene.css'), 'utf8');
  const expected = [
    ['/images/consult-proof/desk-v-800.webp', '(max-width: 1023px)'],
    ['/images/consult-proof/desk-h.webp', 'not all and (max-width: 1023px)'],
  ];
  for (const [href, media] of expected) {
    assert.ok(sceneCss.includes(`url('${href}')`), `preload ${href} must be consumed by the actual scene CSS`);
    assert.ok(existsSync(join(DIST, href.slice(1))), `missing built desk image ${href}`);
    const matches = images.filter((tag) => attribute(tag, 'href') === href);
    assert.equal(matches.length, 1, `the first HTML response must discover ${href} exactly once`);
    assert.equal(attribute(matches[0], 'media'), media, `do not preload both desk orientations on one device`);
    assert.equal(attribute(matches[0], 'fetchpriority'), 'high');
  }
  // Телефон получает вариант под плотность экрана теми же дескрипторами, что
  // и image-set в CSS: иначе preload и CSS выбрали бы разные файлы и картинка
  // скачивалась бы дважды.
  const mobileDesk = images.find((tag) => attribute(tag, 'href') === '/images/consult-proof/desk-v-800.webp');
  const mobileSrcSet = '/images/consult-proof/desk-v-800.webp 2x, /images/consult-proof/desk-v.webp 3x';
  assert.equal(attribute(mobileDesk, 'imagesrcset'), mobileSrcSet, 'mobile desk preload must carry the density set');
  assert.ok(sceneCss.includes(`image-set(url('/images/consult-proof/desk-v-800.webp') 2x, url('/images/consult-proof/desk-v.webp') 3x)`), 'scene CSS must select the same density set');
  assert.ok(existsSync(join(DIST, 'images', 'consult-proof', 'desk-v.webp')), 'the 3x desk original must stay built');
  // Крупные предметы сцены объявлены из HTML: React рисует их после загрузки
  // чанка хиро, и без preload ноутбук (LCP телефона) обнаруживался на 6–7-й секунде.
  for (const href of ['/images/consult-proof/scene/laptop.webp', '/images/consult-proof/scene/notebook.webp']) {
    assert.equal(images.filter((tag) => attribute(tag, 'href') === href).length, 1, `${href} must be preloaded exactly once`);
    assert.ok(existsSync(join(DIST, href.slice(1))), `missing built scene object ${href}`);
  }
  const fontPreloads = links(head, 'preload').filter((tag) => attribute(tag, 'as') === 'font').map((tag) => attribute(tag, 'href'));
  assert.deepEqual(
    fontPreloads.filter((href) => href.includes('/commissioner-')),
    [],
    'consult uses unified site typography without separate Commissioner font preload',
  );
  assert.ok(
    images.every((tag) => !attribute(tag, 'href')?.includes('/workspace-')),
    'the retired workspace photo must not compete with the live desk on the network',
  );
});

test('critical lazy route visuals are linked before React discovers them', () => {
  const manifestPath = join(DIST, '.vite', 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const casesArticle = walkIndexFiles(DIST).find((pathname) => /^\/cases\/[^/]+$/.test(routeFromFile(pathname)));
  const routes = [
    ['/consult', join(DIST, 'consult', 'index.html'), 'src/app/components/service-heroes/ConsultStudioHero.tsx'],
    ['/meta-apps', join(DIST, 'meta-apps', 'index.html'), 'src/app/components/MetaAppsHeroVisual.tsx'],
    ...(casesArticle ? [[routeFromFile(casesArticle), casesArticle, 'src/app/components/CaseArticleView.tsx']] : []),
  ];

  for (const [route, pathname, source] of routes) {
    const resolved = findManifestEntry(manifest, source);
    assert.ok(resolved, `${route}: ${source} is missing from manifest`);
    const [, entry] = resolved;
    const html = readFileSync(pathname, 'utf8');
    const head = html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)?.[1] || '';
    const preloads = new Set(links(head, 'modulepreload').map((tag) => attribute(tag, 'href')));
    const stylesheets = new Set(links(head, 'stylesheet').map((tag) => attribute(tag, 'href')));
    assert.ok(preloads.has(`/${entry.file}`), `${route}: missing modulepreload for ${entry.file}`);
    for (const css of entry.css || []) {
      assert.ok(stylesheets.has(`/${css}`), `${route}: missing stylesheet ${css}`);
    }
  }
});

test('404 preloads its own route instead of the full Home hero', () => {
  const manifestPath = join(DIST, '.vite', 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const notFound = findManifestEntry(manifest, 'src/app/pages/NotFound.tsx');
  const home = findManifestEntry(manifest, 'src/app/pages/Home.tsx');
  const cosmic = findManifestEntry(manifest, 'src/app/components/CosmicHeroScene.tsx');
  assert.ok(notFound, 'NotFound entry is missing from the Vite manifest');
  assert.ok(home, 'Home entry is missing from the Vite manifest');
  assert.ok(cosmic, 'CosmicHeroScene entry is missing from the Vite manifest');

  const html = readFileSync(join(DIST, '404.html'), 'utf8');
  const head = html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)?.[1] || '';
  const preloads = new Set(links(head, 'modulepreload').map((tag) => attribute(tag, 'href')));
  const stylesheets = new Set(links(head, 'stylesheet').map((tag) => attribute(tag, 'href')));
  const [, notFoundEntry] = notFound;
  const [, homeEntry] = home;
  const [, cosmicEntry] = cosmic;

  assert.ok(preloads.has(`/${notFoundEntry.file}`), '404 must preload the NotFound route chunk');
  for (const css of notFoundEntry.css || []) {
    assert.ok(stylesheets.has(`/${css}`), `404 must load its route stylesheet ${css}`);
  }
  assert.ok(!preloads.has(`/${homeEntry.file}`), '404 must not preload Home');
  assert.ok(!preloads.has(`/${cosmicEntry.file}`), '404 must not preload CosmicHeroScene');
});

test('the page generator refuses an already generated root shell', () => {
  const source = readFileSync(join(ROOT, 'scripts', 'generate-pages.js'), 'utf8');
  assert.match(source, /dist\/index\.html is already generated/);
  assert.match(source, /<div id="root"><\\\/div>/);
});

test('crawlers that verify indexing are recognised as bots', () => {
  const seoSource = readFileSync(join(ROOT, 'functions', '_lib', 'seo.ts'), 'utf8');
  const patternMatch = seoSource.match(/const BOT_UA_PATTERN = (\/.+\/i);/);
  assert.ok(patternMatch, 'BOT_UA_PATTERN must stay a single-line regexp literal');
  const pattern = new RegExp(patternMatch[1].slice(1, -2), 'i');

  const mustMatch = [
    'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    'Mozilla/5.0 (compatible; Google-InspectionTool/1.0;)',
    'AdsBot-Google (+http://www.google.com/adsbot.html)',
    'Mozilla/5.0 (compatible; YandexBot/3.0; +http://yandex.com/bots)',
    'Mozilla/5.0 (compatible; YandexMobileBot/3.0; +http://yandex.com/bots)',
    'Mozilla/5.0 (compatible; Mail.RU_Bot/2.0; +http://go.mail.ru/help/robots)',
    'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
    'Mozilla/5.0 (compatible; GPTBot/1.1; +https://openai.com/gptbot)',
    'Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)',
    'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-User/1.0; +Claude-User@anthropic.com)',
    'Mozilla/5.0 (compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)',
    'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
  ];
  for (const userAgent of mustMatch) {
    assert.ok(pattern.test(userAgent), `must be treated as a bot: ${userAgent}`);
  }

  const mustNotMatch = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
    'Mozilla/5.0 (Linux; arm_64; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 YaApp_Android/24.10.1 YandexSearch/24.10.1 Mobile Safari/537.36',
    'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 WhatsApp/2.24.24.78',
  ];
  for (const userAgent of mustNotMatch) {
    assert.ok(!pattern.test(userAgent), `must be treated as a visitor: ${userAgent}`);
  }

  const indexHtml = readFileSync(join(DIST, 'index.html'), 'utf8');
  assert.ok(indexHtml.includes('ww_boot_reload_v1:'), 'bootstrapScript must use bounded timestamp cooldown');
  assert.ok(indexHtml.includes("next.searchParams.set('_v',stamp)"), 'bootstrapScript must bypass static edge cache with _v');
});

test('unknown addresses answer with a noindex 404 page', () => {
  // Без этого файла Cloudflare Pages отвечал на любой несуществующий адрес
  // кодом 200 с разметкой главной — Google засчитывал soft 404.
  const notFoundPath = join(DIST, '404.html');
  assert.ok(existsSync(notFoundPath), 'dist/404.html is missing');
  const html = readFileSync(notFoundPath, 'utf8');
  const head = html.slice(0, html.indexOf('</head>'));

  assert.equal(links(head, 'canonical').length, 0, '404 page must not claim a canonical URL');
  const robots = meta(head, 'name', 'robots').map((tag) => attribute(tag, 'content'));
  assert.deepEqual(robots, ['noindex, nofollow, noarchive'], '404 page must be closed from indexing');
  assert.equal((html.match(/<h1\b/gi) || []).length, 1, '404 page needs exactly one H1');
});

test('only static asset directories bypass Pages Functions', () => {
  const sourcePath = join(ROOT, 'public', '_routes.json');
  const outputPath = join(DIST, '_routes.json');
  assert.ok(existsSync(sourcePath), 'public/_routes.json is missing');
  assert.ok(existsSync(outputPath), 'dist/_routes.json is missing; Vite must publish the routing contract');

  const source = readFileSync(sourcePath, 'utf8');
  assert.equal(readFileSync(outputPath, 'utf8'), source, 'build output must keep the reviewed routing contract unchanged');

  const config = JSON.parse(source);
  assert.deepEqual(config, {
    version: 1,
    include: ['/*'],
    exclude: ['/assets/*', '/fonts/*', '/images/*'],
  });

  for (const pathname of [
    '/assets/index-B7H3P.js',
    '/assets/index-C4K2A.css',
    '/fonts/library/onest-400-normal-cyrillic.woff2',
    '/images/meta-proof/paper-stack.png',
  ]) {
    assert.equal(invokesFunction(config, pathname), false, `${pathname} must be served as a free static request`);
  }

  for (const pathname of [
    '/',
    '/google-ads',
    '/admin',
    '/admin/content-preview',
    '/api/articles',
    '/api/admin/articles',
    '/blog',
    '/blog/article-slug',
    '/cases/case-slug',
    '/sitemap.xml',
    '/feed.xml',
    '/robots.txt',
    '/llms.txt',
    '/articles.seed.json',
    '/definitely-missing',
  ]) {
    assert.equal(invokesFunction(config, pathname), true, `${pathname} must keep its Function/middleware coverage`);
  }
});

test('bypassed static assets retain security and cache headers', () => {
  const sourcePath = join(ROOT, 'public', '_headers');
  const outputPath = join(DIST, '_headers');
  assert.ok(existsSync(outputPath), 'dist/_headers is missing');

  const source = readFileSync(sourcePath, 'utf8');
  // Генератор дописывает в dist/_headers ранние подсказки первого кадра
  // (Link: preload CSS и картинок) — всё до этой отметки обязано совпадать с
  // public/_headers побайтово, а сам хвост проверяется ниже.
  const output = readFileSync(outputPath, 'utf8');
  const marker = '# Ранние подсказки первого кадра';
  const markerAt = output.indexOf(marker);
  assert.ok(markerAt > 0, 'dist/_headers must carry the early-hint rules written by generate-pages');
  assert.equal(output.slice(0, markerAt).trimEnd(), source.trimEnd(), 'build output must keep the static header contract unchanged');
  for (const line of output.split(/\r?\n/)) {
    assert.ok(line.length <= 2_000, `_headers line exceeds the Cloudflare Pages 2,000-character limit`);
  }
  const hintRules = parseHeadersFile(output.slice(markerAt));
  for (const route of ['/', '/meta-ads/', '/meta-apps/', '/online-schools/', '/google-ads/', '/consult/']) {
    const link = hintRules.get(route)?.get('link') || '';
    assert.match(link, /<\/assets\/index-[^>]+\.css>; rel=preload; as=style; crossorigin/, `${route}: early hints must preload the global stylesheet`);
  }
  assert.match(hintRules.get('/')?.get('link') || '', /whale\.webp>; rel=preload; as=image/, 'home early hints must preload the whale (LCP image)');
  for (const [, headers] of hintRules) {
    assert.ok(!/media=/.test(headers.get('link') || ''), 'early hints cannot carry media conditions');
  }

  const rules = parseHeadersFile(source);
  const globalHeaders = rules.get('/*');
  assert.ok(globalHeaders, 'static responses need a global security-header rule');
  for (const [name, value] of STATIC_SECURITY_HEADERS) {
    assert.equal(globalHeaders.get(name), value, `static ${name} must match the Function security policy`);
  }

  assert.equal(
    rules.get('/assets/*')?.get('cache-control'),
    'public, max-age=31536000, immutable',
    'hashed Vite assets need immutable browser caching',
  );
  for (const pattern of ['/images/*', '/fonts/*']) {
    assert.equal(
      rules.get(pattern)?.get('cache-control'),
      'public, max-age=604800, stale-while-revalidate=86400',
      `${pattern} needs bounded caching because its filenames are not content hashes`,
    );
  }
  // Живой production отдавал `max-age=0, must-revalidate, …, max-age=31536000,
  // immutable`: общее правило `/*` не заменяется узким, а склеивается с ним,
  // и браузер перепроверял каждый чанк при каждом заходе.
  for (const pattern of ['/assets/*', '/images/*', '/fonts/*']) {
    assert.equal(
      rules.get(pattern)?.get('!cache-control'),
      true,
      `${pattern} must detach the global Cache-Control before setting its own`,
    );
  }

  const middleware = readFileSync(join(ROOT, 'functions', '_middleware.ts'), 'utf8');
  for (const [name, value] of STATIC_SECURITY_HEADERS) {
    if (name === 'content-security-policy') {
      for (const directive of value.split('; ')) {
        assert.ok(middleware.includes(directive), `Function CSP is missing: ${directive}`);
      }
      continue;
    }
    assert.ok(middleware.includes(value), `Function security headers are missing the static value: ${value}`);
  }
});

test('article HTML preloads its optimized cover and never ships heavy originals eagerly', () => {
  const manifestPath = join(ROOT, 'public', 'images', 'articles', 'manifest.json');
  assert.ok(existsSync(manifestPath), 'public/images/articles/manifest.json is missing');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')).images || {};
  const knownOriginals = Object.keys(manifest);
  assert.ok(knownOriginals.length > 0, 'the image manifest must not be empty');

  let coverPreloads = 0;
  for (const file of walkIndexFiles(DIST)) {
    const route = routeFromFile(file);
    if (!/^\/(blog|cases)\/[^/]+$/.test(route)) continue;
    const html = readFileSync(file, 'utf8');
    const head = html.slice(0, html.indexOf('</head>'));
    const body = html.slice(html.indexOf('<body'));

    // Оригиналы из CMS могут остаться только в og:image, JSON-LD и в seed
    // статьи; в разметке `<img>` их быть не должно.
    for (const original of knownOriginals) {
      assert.ok(
        !body.includes(`src="${original}"`),
        `${route}: shell still renders the heavy original ${original}`,
      );
    }

    const seedMatch = html.match(/<script\b[^>]*\bid=["']ww-article-seed["'][^>]*>([\s\S]*?)<\/script>/i);
    assert.ok(seedMatch, `${route}: article seed is missing`);
    const seed = JSON.parse(seedMatch[1]);
    const rawCover = String(seed.image || '').trim();
    const cover = manifest[rawCover];
    const resolvedCover = resolveManifestImage(manifest, rawCover);
    if (resolvedCover) {
      assert.ok(
        !body.includes(`src="${rawCover}"`),
        `${route}: shell still renders the heavy original ${rawCover}`,
      );
    }

    // Страница статьи теперь приходит настоящей разметкой BlogPage: сразу
    // грузятся только обложка (LCP, с высоким приоритетом) и мелкие знаки
    // бренда в шапке; картинки в тексте и похожих материалах — лениво.
    let eagerCovers = 0;
    for (const tag of tags(body, 'img')) {
      const src = attribute(tag, 'src') || '';
      const isCover = attribute(tag, 'fetchpriority') === 'high';
      if (isCover) {
        eagerCovers += 1;
        if (resolvedCover) {
          assert.equal(src, resolvedCover.src, `${route}: the eager cover must be the optimized variant: ${tag.slice(0, 120)}`);
        }
      } else if (!src.startsWith('/images/brand/')) {
        assert.equal(attribute(tag, 'loading'), 'lazy', `${route}: images other than the cover must be lazy: ${tag.slice(0, 120)}`);
      }
      if (src.startsWith('/images/articles/') || (isCover && resolvedCover)) {
        assert.ok(attribute(tag, 'srcset'), `${route}: optimized image needs srcset: ${tag.slice(0, 120)}`);
        assert.ok(attribute(tag, 'width') && attribute(tag, 'height'), `${route}: optimized image needs intrinsic size`);
      }
    }
    assert.ok(eagerCovers <= 1, `${route}: only the cover itself may load eagerly`);

    const imagePreloads = links(head, 'preload').filter((tag) => attribute(tag, 'as') === 'image');
    if (resolvedCover) {
      const preload = imagePreloads.find((tag) => {
        const href = attribute(tag, 'href') || '';
        return cover ? href.startsWith(`/images/articles/${cover.id}-`) : href === resolvedCover.src;
      });
      assert.ok(preload, `${route}: optimized cover must be preloaded from HTML`);
      assert.ok(attribute(preload, 'imagesrcset'), `${route}: cover preload needs imagesrcset`);
      assert.ok(attribute(preload, 'imagesizes'), `${route}: cover preload needs imagesizes`);
      assert.equal(attribute(preload, 'fetchpriority'), 'high', `${route}: the cover is the LCP frame`);
      coverPreloads += 1;
    } else {
      assert.equal(imagePreloads.length, 0, `${route}: an unknown cover must not be preloaded as a heavy original`);
    }
  }

  assert.ok(coverPreloads > 0, 'at least one article should preload an optimized cover');
});
