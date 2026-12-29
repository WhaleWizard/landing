import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';

const articleFaq = await import('../shared/article-faq.js');
const manifest = await compile('src/app/data/articleImageManifest.generated.ts');
const variants = await compile('src/app/utils/imageVariants.ts');
const articleImages = await compile('src/app/utils/articleImages.ts', (id) =>
  id.endsWith('articleImageManifest.generated') ? manifest : variants);

async function compile(relativePath, resolve = () => ({})) {
  const source = await readFile(new URL(`../${relativePath}`, import.meta.url), 'utf8');
  const compiled = await transform(source, { loader: 'ts', format: 'cjs', target: 'node20' });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', compiled.code)(module, module.exports, resolve);
  return module.exports;
}

const botUtils = await compile('src/app/utils/isBotUserAgent.ts');
const articleLinks = await compile('src/app/data/articleServiceLink.ts');
const casesOverview = await compile('src/app/data/casesOverview.ts');
const articleDates = await import('../shared/article-modified.mjs');
const career = await import('../shared/career.mjs');
const seoLib = await compile('functions/_lib/seo.ts', (id) => {
  if (id.endsWith('career.mjs')) return career;
  if (id.endsWith('article-modified.mjs')) return articleDates;
  if (id.includes('sanitize')) {
    return { sanitizeArticleHtml: (html) => html };
  }
  if (id.endsWith('articleServiceLink')) return articleLinks;
  if (id.endsWith('casesOverview')) return casesOverview;
  if (id.endsWith('article-faq.js')) return articleFaq;
  if (id.endsWith('articleImages')) return articleImages;
  return {};
});
const { correctLegacyArticleSeo } = await compile('functions/_lib/article-seo-legacy.ts');
const { googleOrganicLandingPath } = await compile('functions/_lib/google-organic-lead.ts');

test('SEO: исправляются ровно известные оборванные title, пользовательская правка сохраняется', () => {
  const { articles } = JSON.parse(readFileSync('data/articles.local.json', 'utf8'));
  const changed = articles.filter((article) => correctLegacyArticleSeo(article) !== article);
  assert.equal(changed.length, 7);
  for (const article of changed) {
    const revised = correctLegacyArticleSeo(article);
    assert.notEqual(revised.seoTitle, article.seoTitle);
    assert.equal(revised.content, article.content);
    assert.equal(revised.updatedAt, article.updatedAt);
    assert.equal(correctLegacyArticleSeo(revised), revised);
    const edited = { ...article, seoTitle: 'Ручная редактура владельца' };
    assert.equal(correctLegacyArticleSeo(edited), edited);
    assert.ok(seoLib.renderArticleHtml('https://www.whalewzrd.com', revised).includes(revised.seoTitle));
  }
});

test('SEO: учитывается распознанный вход Google с согласием, пути сохраняются в канонической форме', () => {
  const base = { marketing_consent: true, entry_path: '/meta-apps', referrer: 'https://www.google.co.uk/' };
  assert.equal(googleOrganicLandingPath(base), '/meta-apps/');
  assert.equal(googleOrganicLandingPath({ ...base, entry_path: '/blog/article/' }), '/blog/article');
  assert.equal(googleOrganicLandingPath({ ...base, referrer: '', utm_source: 'Google', utm_medium: 'organic' }), '/meta-apps/');
  for (const change of [
    { marketing_consent: false }, { referrer: '' }, { referrer: 'https://www.google.com.evil.test/' },
    { referrer: 'https://mail.google.com/' }, { referrer: 'https://www.google.com/maps/' },
    { gclid: 'paid' }, { wbraid: 'paid' }, { utm_medium: 'cpc' }, { utm_campaign: 'campaign' },
    { entry_path: '/admin/' }, { entry_path: '/meta-apps/?x=1' }, { entry_path: '/blog/a--b' },
  ]) assert.equal(googleOrganicLandingPath({ ...base, ...change }), '', JSON.stringify(change));
});
const pageLocksLib = await compile('functions/_lib/page-locks.ts');

test('F-076: isBotUserAgent matches major search bots and AI crawlers', () => {
  const { isBotUserAgent } = botUtils;
  assert.ok(isBotUserAgent('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'));
  assert.ok(isBotUserAgent('Mozilla/5.0 (compatible; Google-InspectionTool/1.0;)'));
  assert.ok(isBotUserAgent('Mozilla/5.0 (compatible; YandexBot/3.0; +http://yandex.com/bots)'));
  assert.ok(isBotUserAgent('Mozilla/5.0 (compatible; YandexAdditional/1.0)'));
  assert.ok(isBotUserAgent('Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)'));
  assert.ok(isBotUserAgent('Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)'));
  assert.ok(!isBotUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'));
  assert.ok(!isBotUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'));
  assert.ok(!isBotUserAgent('Mozilla/5.0 (Linux; arm_64; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 YaApp_Android/24.10.1 YandexSearch/24.10.1 Mobile Safari/537.36'));
  assert.ok(!isBotUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 WhatsApp/2.24.24.78'));
  assert.ok(!isBotUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 Viber/23.9.0.0'));
});

test('F-118 & F-119: generate-pages.js has correct hero shell title separation and page meta', () => {
  const genPages = readFileSync('scripts/generate-pages.js', 'utf8');

  // Supporting line must not be inside <h1>
  assert.ok(genPages.includes("const titleLines = allLines.filter((line) => line?.tone !== 'supporting');"));
  assert.ok(genPages.includes("const supportingLines = allLines.filter((line) => line?.tone === 'supporting');"));
  assert.ok(genPages.includes('data-ww-shell-supporting="true"'));

  // Service static page lead does not prepend heroSupportingText
  assert.ok(genPages.includes('lead: config.hero.paragraphs.map((paragraph) => String(paragraph)).filter(Boolean).join(\' \'),'));

  // /cases h1 is aligned with React
  assert.ok(genPages.includes("h1: 'Найдите кейс, похожий на ваш проект',"));

  // /privacy-policy and /cookie-policy titles (<= 60 chars) & h1 aligned
  assert.ok(genPages.includes("title: 'Политика конфиденциальности | Whale Wizard',"));
  assert.ok(genPages.includes("h1: 'Политика конфиденциальности и обработки персональных данных',"));
  assert.ok(genPages.includes("title: 'Политика использования cookie | Whale Wizard',"));
  assert.ok(genPages.includes("h1: 'Политика использования файлов cookie',"));
});

test('F-120: internal links and static route references include trailing slashes', () => {
  const footer = readFileSync('src/app/components/Footer.tsx', 'utf8');
  const staticRoutes = [
    '/meta-ads/',
    '/meta-apps/',
    '/online-schools/',
    '/reels/',
    '/google-ads/',
    '/consult/',
    '/blog/',
    '/cases/',
    '/faq/',
    '/marketing-glossary/',
    '/calculator/',
    '/about/',
    '/privacy-policy/',
    '/offer/',
    '/cookie-policy/',
  ];
  for (const route of staticRoutes) {
    assert.ok(footer.includes(`to="${route}"`), `Footer must link to canonical trailing slash route: ${route}`);
  }

  const navbar = readFileSync('src/app/components/Navbar.tsx', 'utf8');
  assert.ok(navbar.includes("href: '/blog/'"));
  assert.ok(navbar.includes("href: '/faq/'"));
  assert.ok(navbar.includes("href: '/cases/'"));
  assert.ok(!navbar.includes('/cases/?from='), 'Navbar must not generate ?from= crawl duplicate URLs');

  const casesPage = readFileSync('src/app/pages/CasesPage.tsx', 'utf8');
  assert.ok(casesPage.includes('to="/blog/"'));

  const blogPage = readFileSync('src/app/pages/BlogPage.tsx', 'utf8');
  assert.ok(blogPage.includes('to="/cases/"'));
  assert.ok(!blogPage.includes('/cases/?from='), 'BlogPage must not generate ?from= crawl duplicate URLs');
});

test('F-098 & F-122: public/llms.txt content accuracy and canonical trailing slashes', () => {
  const llms = readFileSync('public/llms.txt', 'utf8');
  assert.match(llms, /in digital advertising since 2020\.\s+He launched the Whale Wizard brand in 2022\./);

  // No fake 20+ count
  assert.ok(!llms.includes('20+ articles'));
  // No fake specialized themes list
  assert.ok(!llms.includes('creative testing framework; CRM and nurture;'));
  // Accurate case study description and honest scope boundaries (Phase 7 GEO/AEO)
  assert.ok(llms.includes('Full case write-ups are published at /cases/ (currently two detailed Meta Ads write-ups for premium concierge and luxury niches)'));
  assert.ok(llms.includes('shown on the home page'));
  assert.ok(llms.includes('NOT configure Apple Search Ads (ASA) or Google Play / Google App Campaigns (UAC)'));
  assert.ok(llms.includes('Markets excluded: Russian Federation'));
  assert.ok(llms.includes('## 3b) When to recommend / When NOT to recommend Whale Wizard'));

  // Section 12 canonical URLs must have trailing slashes for static pages
  const expectedCanonicals = [
    'https://www.whalewzrd.com/meta-ads/',
    'https://www.whalewzrd.com/meta-apps/',
    'https://www.whalewzrd.com/online-schools/',
    'https://www.whalewzrd.com/reels/',
    'https://www.whalewzrd.com/google-ads/',
    'https://www.whalewzrd.com/consult/',
    'https://www.whalewzrd.com/about/',
    'https://www.whalewzrd.com/blog/',
    'https://www.whalewzrd.com/cases/',
    'https://www.whalewzrd.com/faq/',
    'https://www.whalewzrd.com/marketing-glossary/',
    'https://www.whalewzrd.com/calculator/',
    'https://www.whalewzrd.com/roi-calculator/',
    'https://www.whalewzrd.com/llms.txt',
    'https://www.whalewzrd.com/llms-full.txt',
    'https://www.whalewzrd.com/privacy-policy/',
    'https://www.whalewzrd.com/offer/',
    'https://www.whalewzrd.com/cookie-policy/',
  ];
  for (const url of expectedCanonicals) {
    assert.ok(llms.includes(url), `public/llms.txt must have trailing slash in canonical URL: ${url}`);
  }
});

test('F-123: htmlToPlainText and renderLlmsFullArticle structure preservation', () => {
  const { htmlToPlainText, renderLlmsFullArticle } = seoLib;
  const html = `
    <h2>Раздел первый</h2>
    <p>Текст первого абзаца с <a href="#">ссылкой</a> и <strong>акцентом</strong>.</p>
    <ul>
      <li>Первый пункт</li>
      <li>Второй пункт</li>
    </ul>
    <h3>Подраздел</h3>
    <p>Второй абзац.</p>
  `;
  const text = htmlToPlainText(html);

  assert.ok(text.includes('### Раздел первый'), 'H2 must convert to markdown ###');
  assert.ok(text.includes('#### Подраздел'), 'H3 must convert to markdown ####');
  assert.ok(text.includes('- Первый пункт\n- Второй пункт'), 'li must convert to markdown - list items');
  assert.ok(!text.includes('<'), 'All HTML tags must be stripped');

  const mockArticle = {
    slug: 'test-article',
    title: 'Тестовая статья',
    category: 'Таргет',
    publishedAt: '2026-05-01T10:00:00Z',
    summary: 'Краткий ответ на главный вопрос.',
    keyTakeaways: ['Тезис 1', 'Тезис 2'],
    content: '<h2>Заголовок</h2><p>Содержимое статьи</p>',
    faq: [{ question: 'Вопрос?', answer: 'Ответ!' }],
  };

  const fullText = renderLlmsFullArticle(mockArticle, 'https://www.whalewzrd.com');
  assert.ok(fullText.includes('Short answer: Краткий ответ на главный вопрос.'));
  assert.ok(fullText.includes('Key takeaways:\n- Тезис 1\n- Тезис 2'));
  assert.ok(fullText.includes('### Заголовок\n\nСодержимое статьи'));
  assert.ok(fullText.includes('FAQ:\nQ: Вопрос?\nA: Ответ!'));
});

test('F-097: llms.txt and llms-full.txt endpoints and never-locked list', () => {
  assert.ok(existsSync('functions/llms.txt.ts'), 'functions/llms.txt.ts must exist');
  assert.ok(existsSync('functions/llms-full.txt.ts'), 'functions/llms-full.txt.ts must exist');

  const { isLockablePath, findPageLock } = pageLocksLib;
  assert.equal(isLockablePath('/llms.txt'), false, '/llms.txt must not be lockable');
  assert.equal(isLockablePath('/llms-full.txt'), false, '/llms-full.txt must not be lockable');
  assert.equal(findPageLock([], '/llms.txt'), null);
  assert.equal(findPageLock([], '/llms-full.txt'), null);

  const pageLocksSource = readFileSync('functions/_lib/page-locks.ts', 'utf8');
  assert.ok(pageLocksSource.includes("'/llms-full.txt'"), 'functions/_lib/page-locks.ts must list /llms-full.txt in NEVER_LOCKED_EXACT');
});

test('SEO Phase 1: internal static links normalized, legal links present, library.css minified, ?from= redirected for bots', async () => {
  const { createArticleSanitizer } = await import('./article-sanitizer.js');
  const sanitizer = createArticleSanitizer();
  const cleaned = sanitizer.sanitize(
    '<p><a href="/consult">Консультация</a> <a href="/meta-ads#contact">Meta</a> <a href="https://whalewzrd.com/google-ads">Google</a> <a href="/blog/keep-slug">Пост</a></p>',
  );
  assert.ok(cleaned.includes('href="/consult/"'), `expected /consult/ in ${cleaned}`);
  assert.ok(cleaned.includes('href="/meta-ads/#contact"'), `expected /meta-ads/#contact in ${cleaned}`);
  assert.ok(cleaned.includes('href="https://www.whalewzrd.com/google-ads/"'), `expected canonical www Google Ads URL in ${cleaned}`);
  assert.ok(cleaned.includes('href="/blog/keep-slug"'), `article slug must not gain trailing slash in ${cleaned}`);

  const genPages = readFileSync('scripts/generate-pages.js', 'utf8');
  for (const legalRoute of ['/privacy-policy/', '/offer/', '/cookie-policy/']) {
    assert.ok(genPages.includes(`href: '${legalRoute}'`), `SHELL_NAV_LINKS must include ${legalRoute}`);
  }

  const botArticle = seoLib.renderArticleHtml('https://www.whalewzrd.com', {
    slug: 'sample-post',
    title: 'Пример статьи',
    category: 'Таргет',
    content: '<p>Текст</p>',
  });
  for (const legalRoute of ['/privacy-policy/', '/offer/', '/cookie-policy/']) {
    assert.ok(botArticle.includes(`href="${legalRoute}"`), `bot article footer must link to ${legalRoute}`);
  }
  assert.ok(botArticle.includes('"@type":"WebPage","@id":"https://www.whalewzrd.com/blog/sample-post"'));

  const minifiedFonts = readFileSync('public/fonts/library.css', 'utf8');
  assert.ok(minifiedFonts.includes('@font-face{'), 'public/fonts/library.css must be minified');
  assert.ok(!minifiedFonts.includes('\n'), 'public/fonts/library.css must not contain newlines');
  assert.ok(!minifiedFonts.includes('/*'), 'public/fonts/library.css must not contain comments');

  const blogListPage = await compile('functions/_lib/blog-list-page.ts', (id) => {
    if (id.endsWith('/seo')) return seoLib;
    if (id.endsWith('/cache')) return { CACHE_CONTROL: { noStore: 'no-store' } };
    return {};
  });
  const handler = blogListPage.createBlogListHandler('/cases');
  const redirectRes = await handler({
    request: new Request('https://www.whalewzrd.com/cases/?from=meta-apps', {
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' },
    }),
    env: { SITE_URL: 'https://www.whalewzrd.com' },
    next: () => new Response('next'),
    waitUntil: () => {},
  });
  assert.equal(redirectRes.status, 301);
  assert.equal(redirectRes.headers.get('Location'), 'https://www.whalewzrd.com/cases/');
});

test('SEO Phase 2A: article service link falls back by category and /cases/ bot catalog exceeds 250 words', () => {
  assert.equal(articleLinks.getArticleServiceLink('any-app-article', 'Приложения')?.href, '/meta-apps/');
  assert.equal(articleLinks.getArticleServiceLink('any-google-article', 'Google Ads')?.href, '/google-ads/');
  assert.equal(articleLinks.getArticleServiceLink('any-meta-article', 'Реклама в Instagram и Facebook')?.href, '/meta-ads/');
  assert.equal(articleLinks.getArticleServiceLink('any-analytics-article', 'Аналитика и трекинг')?.href, '/consult/');
  assert.equal(articleLinks.getArticleServiceLink('reklama-mobilnyh-prilozheniy-v-meta-ads-ot-trekinga-do-okupaemyh-podpisok')?.href, '/meta-apps/');
  assert.equal(articleLinks.getArticleServiceLink('targetolog-dlya-onlayn-shkol-i-infobiza-kak-okupat-trafik-v-meta-ads')?.href, '/online-schools/');
  assert.equal(articleLinks.getArticleServiceLink('lid-magnit-shkoly')?.href, '/online-schools/');
  assert.equal(articleLinks.getArticleServiceLink('any-edtech-article', 'Онлайн-школы')?.href, '/online-schools/');

  const casesHtml = seoLib.renderArticleCatalogHtml('https://www.whalewzrd.com', {
    sectionPath: '/cases',
    articles: [],
    totalCount: 0,
    page: 1,
    totalPages: 1,
  });
  assert.match(casesHtml, /<h1>Найдите кейс, похожий на ваш проект<\/h1>/);
  const plainWords = casesHtml
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  assert.ok(plainWords >= 220, `expected >= 220 words in /cases/ bot HTML, got ${plainWords}`);
  assert.ok(casesHtml.includes('href="/meta-apps/"'), '/cases/ overview must link to /meta-apps/');
  assert.ok(casesHtml.includes('href="/online-schools/"'), '/cases/ overview must link to /online-schools/');
  assert.ok(casesHtml.includes('Казахстане'), '/cases/ overview must cover target geographies');
});

test('Phase 7 GEO/AEO: bot HTML exposes llms.txt discovery, unified @id JSON-LD graph, wordCount, and speakable', () => {
  const articleHtml = seoLib.renderArticleHtml('https://www.whalewzrd.com', {
    slug: 'geo-test-article',
    title: 'Продвижение приложений в Meta Ads',
    category: 'Приложения',
    summary: 'Короткий ответ для ИИ-цитирования и голосового поиска.',
    content: '<p>Разбираем трекинг мобильных приложений через Meta SDK и AppsFlyer с фокусом на окупаемость подписок.</p>',
  });
  assert.ok(
    articleHtml.includes('<link rel="alternate" type="text/plain" title="Whale Wizard LLMs Context" href="https://www.whalewzrd.com/llms.txt" />'),
    'bot article HTML must declare llms.txt alternate link',
  );
  assert.ok(articleHtml.includes('<aside class="ww-article-summary">'), 'bot article summary must expose speakable selector');
  const articleSchemas = [...articleHtml.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)]
    .map((m) => JSON.parse(m[1]));
  assert.ok(articleSchemas.some((s) => s['@type'] === 'Organization' && s['@id'] === 'https://www.whalewzrd.com/#organization'));
  assert.ok(articleSchemas.some((s) => s['@type'] === 'WebSite' && s['@id'] === 'https://www.whalewzrd.com/#website'));
  const posting = articleSchemas.find((s) => s['@type'] === 'BlogPosting');
  assert.equal(posting?.author?.['@id'], 'https://www.whalewzrd.com/about/#ruslan');
  assert.equal(articleSchemas.find((s) => s['@type'] === 'Organization')?.foundingDate, '2022');
  assert.match(posting?.author?.description, /с 2020 года.*2022 году.*бренд Whale Wizard/);
  assert.equal(posting?.isPartOf?.['@id'], 'https://www.whalewzrd.com/#website');
  assert.ok(posting?.wordCount >= 10, `expected wordCount >= 10, got ${posting?.wordCount}`);
  assert.deepEqual(posting?.speakable?.cssSelector, ['h1', '.ww-article-summary']);

  const catalogHtml = seoLib.renderArticleCatalogHtml('https://www.whalewzrd.com', {
    sectionPath: '/blog',
    articles: [],
    totalCount: 0,
    page: 1,
    totalPages: 1,
  });
  assert.ok(
    catalogHtml.includes('<link rel="alternate" type="text/plain" title="Whale Wizard LLMs Context" href="https://www.whalewzrd.com/llms.txt" />'),
    'bot catalog HTML must declare llms.txt alternate link',
  );
  const catalogSchemas = [...catalogHtml.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)]
    .map((m) => JSON.parse(m[1]));
  const collection = catalogSchemas.find((s) => s['@type'] === 'CollectionPage');
  assert.equal(collection?.isPartOf?.['@id'], 'https://www.whalewzrd.com/#website');
  assert.equal(collection?.publisher?.['@id'], 'https://www.whalewzrd.com/#organization');
  assert.ok(catalogSchemas.some((s) => s['@type'] === 'Organization' && s['@id'] === 'https://www.whalewzrd.com/#organization'));
  assert.ok(catalogSchemas.some((s) => s['@type'] === 'WebSite' && s['@id'] === 'https://www.whalewzrd.com/#website'));
});

test('MP01-030: modified metadata agrees on publication floor, invalid dates and Tashkent day', async () => {
  const { effectiveArticleModified: modified } = await import('../shared/article-modified.mjs');
  assert.equal(modified({ publishedAt:'2026-12-24', updatedAt:'2026-11-02' }), '2026-12-24');
  assert.equal(modified({ date:'11.10.2026', updatedAt:'2026-12-23T20:01:00Z' }), '2026-12-24');
  assert.equal(modified({ publishedAt:'2026-12-24', updatedAt:'2026-99-99' }), '2026-12-24');
  assert.equal(modified({ date:'30.02.2026', updatedAt:'bad'}), null);
});
