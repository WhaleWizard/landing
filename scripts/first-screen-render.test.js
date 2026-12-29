import test from 'node:test';
import assert from 'node:assert/strict';
import { build, transform } from 'esbuild';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { parseHTML } from 'linkedom';
import sharp from 'sharp';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SSR_ASSET_PLACEHOLDER, ssrBuildOptions } from './ssr-bundle.js';

/**
 * Первый экран маркетинговых страниц рендерится на сборке настоящими
 * компонентами и гидратируется в браузере. Эти тесты стерегут контракт
 * серверной разметки: текст виден без JavaScript, нет «появлений» с
 * opacity:0, нет адресов из бандла, которые разошлись бы с браузером.
 */
const compiled = await build(ssrBuildOptions({
  entryPoints: ['scripts/ssr-entry.tsx'], format: 'cjs', write: false,
}));
const module = { exports: {} };
new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports);
const { renderRoute, SSR_ROUTES } = module.exports;

const { readFileSync, existsSync } = await import('node:fs');
const ARTICLE_FIXTURE = existsSync('data/articles.build.json') ? 'data/articles.build.json' : 'data/articles.local.json';
const seedFile = JSON.parse(readFileSync(ARTICLE_FIXTURE, 'utf8'));
const ARTICLES = (Array.isArray(seedFile) ? seedFile : seedFile.articles || []).filter((article) => article.content);
function toInlineArticleSummary(article) {
  return {
    _summary: true,
    content: '',
    slug: String(article.slug || ''),
    title: String(article.title || ''),
    category: String(article.category || ''),
    readTime: String(article.readTime || ''),
    date: String(article.date || ''),
    description: String(article.description || ''),
    image: String(article.image || ''),
    ...(article.id !== undefined ? { id: article.id } : {}),
    ...(Array.isArray(article.tags) ? { tags: article.tags } : {}),
    ...(article.caseData ? { caseData: article.caseData } : {}),
    ...(article.publishedAt ? { publishedAt: article.publishedAt } : {}),
    ...(article.updatedAt ? { updatedAt: article.updatedAt } : {}),
  };
}

const homeOverride = {
  hero: {
    badge: 'Реклама для бизнеса', titlePrefix: 'Первый экран', titleAccent: 'без мигания',
    paragraphs: ['Сохранённый владельцем текст'], primaryButton: 'Обсудить', secondaryButton: 'Кейсы',
    stats: [{ value: '1', label: 'Первый' }, { value: '2', label: 'Второй' }, { value: '3', label: 'Третий' }],
    titleAnimation: { effect: 'typewriter', speed: 'slow' },
  },
};

const renderHome = () => renderRoute('/', { siteContent: { key: 'site:home', content: homeOverride } });

test('server-rendered home shows the real hero, published text and visible, link-driven calls to action', async () => {
  const html = await renderHome();
  const { document } = parseHTML(html);
  assert.equal(document.querySelectorAll('h1').length, 1);
  assert.match(document.querySelector('h1').textContent, /Первый экран.*без\sмигания/);
  const cover = document.querySelector('#hero .book-art');
  assert.ok(document.querySelector('.imprint.centered h1'));
  assert.equal(cover.getAttribute('fetchpriority'), 'high');
  assert.equal(cover.getAttribute('sizes'), '100vw');
  assert.equal(document.querySelectorAll('.cabinet .pick[role=tab]').length, 7);
  assert.equal(document.querySelectorAll('.leaf.selected .file + [role=tabpanel]').length, 1);
  assert.equal(document.querySelectorAll('.leaf .exhibit').length, 3);
  for (const [i, img] of [...document.querySelectorAll('.leaf .die')].entries()) {
    assert.equal(img.getAttribute('src'), '/images/ww-book-1/edges/cotton-' + i + '.webp');
    assert.ok((img.getAttribute('srcSet') || img.getAttribute('srcset'))?.startsWith('/images/ww-book-1/small/cotton-' + i + '.webp 540w,'));
  }
  // Live hero does not force settled so title effects can play
  assert.equal(document.querySelector('#hero')?.hasAttribute('data-hero-effects'), false);
  // Пауза петель до гидратации живёт на <html> (ставит генератор), а не в
  // атрибуте секции: атрибут из рендера разошёлся бы с разметкой у тех, кто
  // просит меньше движения, и React перестроил бы первый экран.
  assert.equal(document.querySelector('#hero')?.hasAttribute('data-hero-ambient'), false);
  assert.ok(document.querySelector('a[href="#contact"]'));
  assert.ok(document.querySelector('a[href="#cases"]'));
  assert.match(html, /Сохранённый владельцем текст/);
  assert.doesNotMatch(html, /Загружаем интерактивную/);
  // Отложенные секции — заглушки своей высоты: их код не грузится на сборке,
  // а браузер в первом кадре рисует ровно то же.
  assert.ok(document.querySelectorAll('[data-home-placeholder]').length >= 6);
});

test('published section layout controls SSR order and removes links to hidden targets', async () => {
  for (const [route, key] of [['/', 'site:home'], ['/meta-ads', 'service:meta-ads'], ['/consult', 'service:consult']]) {
    const html = await renderRoute(route, {
      siteContent: {
        key,
        content: {
          hero: homeOverride.hero,
          sectionOrder: ['testimonials', 'services'],
          hiddenSections: ['cases', 'contact'],
        },
      },
    });
    const { document } = parseHTML(html);
    assert.equal(document.querySelectorAll('h1').length, 1, route);
    const anchors = [...document.querySelectorAll('main [id]')].map((node) => node.id);
    assert.ok(anchors.indexOf('about') >= 0 && anchors.indexOf('about') < anchors.indexOf('services'), route);
    assert.equal(document.querySelector('#cases, #contact, a[href="#cases"], a[href="#contact"]'), null, route);
    assert.doesNotMatch(document.querySelector('#hero').textContent, /Обсудить|Кейсы/, route);
  }
});

test('every marketing route renders a visible hero without entrance styles or bundled asset URLs', async () => {
  const marketingRoutes = ['/', '/meta-ads', '/meta-apps', '/online-schools', '/reels', '/google-ads', '/consult'];
  for (const route of marketingRoutes) {
    const key = route === '/' ? 'site:home' : `service:${route.slice(1)}`;
    const html = await renderRoute(route, { siteContent: { key, content: null } });
    const { document } = parseHTML(html);
    assert.ok(document.querySelector('#hero'), `${route}: hero is missing`);
    assert.ok(document.querySelector(route === '/' ? '#hero nav#menu' : 'nav.ww-public-navbar'), `${route}: navbar is missing`);
    assert.equal(document.querySelectorAll('h1').length, 1, `${route}: exactly one h1`);
    // Live hero does not force settled so title effects can play
    assert.equal(document.querySelector('#hero')?.hasAttribute('data-hero-effects'), false, `${route}: hero title effects enabled`);
    for (const node of document.querySelectorAll('[style]')) {
      assert.doesNotMatch(node.getAttribute('style'), /(?:^|;)opacity:\s*0(?:;|$)/, `${route}: SSR must not hide content pending JS`);
    }
    assert.doesNotMatch(html, new RegExp(SSR_ASSET_PLACEHOLDER.replace(/[/]/g, '\\/')), `${route}: bundled asset URL leaked into markup`);
    assert.doesNotMatch(html, /Загружаем интерактивную/);
    assert.ok(/--home-deferred-mobile|--deferred-height-mobile/.test(html), `${route}: deferred sections must stay placeholders`);
  }
});

test('every secondary hydratable route renders a complete first screen without entrance styles or bundled asset URLs', async () => {
  const secondaryRoutes = [
    '/privacy-policy',
    '/offer',
    '/cookie-policy',
    '/calculator',
    '/roi-calculator',
    '/faq',
    '/marketing-glossary',
    '/cases',
    '/blog',
  ];
  for (const route of secondaryRoutes) {
    const isList = route === '/blog' || route === '/cases';
    const listSeed = isList ? ARTICLES.map(toInlineArticleSummary) : null;
    const key = route === '/faq' ? 'site:faq' : `service:${route.slice(1)}`;
    const html = await renderRoute(route, {
      siteContent: { key, content: null },
      articleSeed: listSeed,
    });
    const { document } = parseHTML(html);
    assert.ok(document.querySelector('nav.ww-public-navbar'), `${route}: navbar is missing`);
    assert.equal(document.querySelectorAll('h1').length, 1, `${route}: exactly one h1`);
    for (const node of document.querySelectorAll('[style]')) {
      assert.doesNotMatch(node.getAttribute('style'), /(?:^|;)opacity:\s*0(?:;|$)/, `${route}: SSR must not hide content pending JS`);
    }
    assert.doesNotMatch(html, new RegExp(SSR_ASSET_PLACEHOLDER.replace(/[/]/g, '\\/')), `${route}: bundled asset URL leaked into markup`);
    assert.doesNotMatch(html, /Загружаем интерактивную/);
  }
});

test('About distinguishes personal career start from the brand and keeps its verification link', async () => {
  const { document } = parseHTML(await renderRoute('/about', { siteContent: { key: 'site:about', content: null } }));
  const intro = document.querySelector('.about-hero-copy').textContent.replace(/\s+/gu, ' ');
  assert.match(intro, /digital-рекламе с 2020 года/);
  assert.match(intro, /В 2022 году создал бренд Whale Wizard/);
  assert.equal(document.querySelector('[data-techbehemoths-verification]')?.getAttribute('href'), 'https://techbehemoths.com/company/whale-wizard');
  const profile = JSON.parse(document.querySelector('script[type="application/ld+json"]').textContent);
  assert.match(profile.mainEntity.description, /с 2020 года.*2022 году.*бренд Whale Wizard/);
});

test('About renders the published block edits for clients without JavaScript', async () => {
  const html = await renderRoute('/about', { siteContent: { key: 'site:about', content: {
    seo: { title: 'Новый заголовок выдачи' },
    aboutIntro: { title: 'О Руслане' },
    aboutStory: { title: 'Моя история', paragraphs: ['Новый **абзац**.'] },
    aboutWork: { items: [] },
    aboutExtra: { items: [{ title: 'Новый раздел', text: 'Мой текст.' }] },
    hiddenSections: ['aboutFocus'],
    sectionOrder: ['aboutExtra', 'aboutStory'],
  } } });
  const { document } = parseHTML(html);
  // Неразрывный пробел после «О» ставит типографика (FX-12).
  assert.equal(document.querySelector('h1').textContent.replace(/ /g, ' '), 'О Руслане');
  assert.deepEqual([...document.querySelectorAll('.about-page h2')].slice(0, 2).map((el) => el.textContent), ['Новый раздел', 'Моя история']);
  assert.equal(document.querySelector('#about-story + p strong').textContent, 'абзац');
  assert.equal(document.querySelector('.about-work-steps'), null);
  assert.equal(document.querySelector('#about-focus'), null);
  assert.equal(JSON.parse(document.querySelector('script[type="application/ld+json"]').textContent).name, 'Новый заголовок выдачи');
});

test('a route outside the hydratable list is refused instead of rendered half-way', async () => {
  await assert.rejects(() => renderRoute('/admin'), /not server-rendered/);
});

async function renderCosmicFixture() {
  const bundle = await build(ssrBuildOptions({
    entryPoints: ['src/app/components/CosmicHeroScene.tsx'], format: 'cjs', write: false,
  }));
  const scene = { exports: {} };
  new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(createRequire(import.meta.url), scene, scene.exports);
  return renderToStaticMarkup(createElement(scene.exports.default, { hydrating: true }));
}

test('desktop-only SSR decoration provides a non-network mobile source', async () => {
  const { document } = parseHTML(await renderCosmicFixture());
  const sources = [...document.querySelectorAll('picture source[media="(max-width: 900px)"]')]
    .filter((source) => (source.getAttribute('srcSet') || source.getAttribute('srcset')).startsWith('data:image/'));
  assert.equal(sources.length, 6);
  for (const source of sources) assert.match(source.getAttribute('srcSet') || source.getAttribute('srcset'), /^data:image\//);
});

test('compact cosmic decoration preserves transparent 3x assets without competing with the hero', async () => {
  const config = JSON.parse(await readFile('src/app/data/cosmicCompactImages.json', 'utf8'));
  const { document } = parseHTML(await renderCosmicFixture());
  const sources = [...document.querySelectorAll('picture source')]
    .filter((source) => (source.getAttribute('srcSet') || source.getAttribute('srcset')).endsWith('-compact.webp'));
  assert.equal(sources.length, Object.keys(config.widths).length);
  const css = await readFile('src/styles/cosmic-hero.css', 'utf8');
  for (const source of sources) {
    const img = source.parentElement.querySelector('img');
    const href = source.getAttribute('srcSet') || source.getAttribute('srcset');
    const name = href.split('/').at(-1).replace('-compact.webp', '');
    const variant = await readFile(`public${href}`);
    const original = await readFile(`public/images/cosmic/${name}.webp`);
    const meta = await sharp(variant).metadata();
    const originalMeta = await sharp(original).metadata();
    const className = [...img.classList].find((value) => /^cosmic-[mc]\d+$/.test(value));
    const cap = Number(css.match(new RegExp(`\\.${className}\\s*\\{[^}]*width:\\s*min\\([^,]+,\\s*(\\d+)px\\)`))?.[1]);
    assert.ok(cap > 0, `${name}: missing compact CSS size cap`);
    assert.equal(meta.width, config.widths[name]);
    assert.ok(meta.width >= cap * 3, `${name}: variant must cover an iPhone DPR 3 display`);
    assert.equal(meta.hasAlpha, true);
    assert.ok(Math.abs(meta.height - originalMeta.height * meta.width / originalMeta.width) <= 1, `${name}: preserve aspect ratio`);
    assert.ok(variant.length < original.length, `${name}: compact file must save network bytes`);
    assert.equal(img.getAttribute('loading'), 'eager', 'transformed decorations must still load reliably');
    assert.equal(img.getAttribute('fetchpriority'), 'low');
    assert.equal(source.getAttribute('media'), `(max-width: ${config.maxViewportWidth}px)`);
  }
  assert.equal(document.querySelector('.cosmic-whale img').getAttribute('fetchpriority'), 'high');
});

test('first client render gives detached images the correct viewport fallback before picture is attached', async () => {
  const compiledScene = await build(ssrBuildOptions({
    entryPoints: ['src/app/components/CosmicHeroScene.tsx'], format: 'cjs', write: false,
  }));
  for (const width of [375, 430, 896, 932, 1440]) {
    const sceneModule = { exports: {} };
    const window = { matchMedia: () => ({ matches: width <= 900 }) };
    // Обычный переход внутри сайта (не гидратация): телефон сразу получает
    // компактную сцену, иначе WebKit запрашивал бы и оригиналы, и копии.
    const document = { documentElement: { dataset: {} } };
    new Function('require', 'module', 'exports', 'window', 'document', compiledScene.outputFiles[0].text)(
      createRequire(import.meta.url), sceneModule, sceneModule.exports, window, document,
    );
    const { document: rendered } = parseHTML(renderToStaticMarkup(createElement(sceneModule.exports.default)));
    const decorations = [...rendered.querySelectorAll('.cosmic-moon,.cosmic-shard')];
    assert.equal(decorations.length, width <= 900 ? 6 : 12);
    for (const image of decorations) {
      assert.equal(image.getAttribute('src').endsWith('-compact.webp'), width <= 900,
        `width ${width}: detached img must not start an unnecessary original request`);
    }
    assert.equal(rendered.querySelector('.cosmic-whale img').getAttribute('src'), '/images/cosmic/whale.webp');
  }

  // Гидратация первого экрана из HTML: первый рендер совпадает с серверным
  // (полный набор), компактный набор включает эффект после монтирования.
  const sceneModule = { exports: {} };
  const window = { matchMedia: () => ({ matches: true }) };
  const document = { documentElement: { dataset: {} } };
  new Function('require', 'module', 'exports', 'window', 'document', compiledScene.outputFiles[0].text)(
    createRequire(import.meta.url), sceneModule, sceneModule.exports, window, document,
  );
  const { document: hydrating } = parseHTML(renderToStaticMarkup(createElement(sceneModule.exports.default, { hydrating: true })));
  assert.equal(hydrating.querySelectorAll('.cosmic-moon,.cosmic-shard').length, 12);

  const { document: server } = parseHTML(await renderCosmicFixture());
  assert.equal([...server.querySelectorAll('.cosmic-moon,.cosmic-shard')]
    .every(image => !image.getAttribute('src').endsWith('-compact.webp')), true,
  'SSR retains desktop fallbacks; media sources choose compact before JavaScript');
});

test('first-screen handoff recognises a reloaded history entry without suppressing later SPA entrances', async () => {
  const source = await readFile('src/app/utils/firstScreen.ts', 'utf8');
  const compiled = await transform(source, { loader: 'ts', format: 'cjs' });
  for (const key of ['default', 'existing-home-entry']) {
    const module = { exports: {} };
    const document = { documentElement: { dataset: { wwFirstScreen: '/' } } };
    new Function('module', 'exports', 'document', 'window', compiled.code)(module, module.exports, document, { history: { state: { key } } });
    assert.equal(module.exports.hasGeneratedFirstScreen('/', key), true);
    assert.equal(module.exports.hasGeneratedFirstScreen('/', 'another-entry'), false);
    assert.equal(module.exports.hasGeneratedFirstScreen('/admin/content-preview', key), false);
    assert.equal(module.exports.generatedFirstScreenRoute(), '/');
  }
  // Адрес со слешем и без — один маршрут.
  const module = { exports: {} };
  const document = { documentElement: { dataset: { wwFirstScreen: '/meta-ads' } } };
  new Function('module', 'exports', 'document', 'window', compiled.code)(module, module.exports, document, { history: { state: null } });
  assert.equal(module.exports.hasGeneratedFirstScreen('/meta-ads/', 'default'), true);
  assert.equal(module.exports.hasGeneratedFirstScreen('/', 'default'), false);
});

test('article pages render from their seed through the real sanitizer, without entrance styles', async () => {
  const { readFileSync, existsSync } = await import('node:fs');
  // Снимок сборки появляется только после fetch:articles; на свежей копии — закоммиченный снимок.
  const fixture = existsSync('data/articles.build.json') ? 'data/articles.build.json' : 'data/articles.local.json';
  const seedFile = JSON.parse(readFileSync(fixture, 'utf8'));
  const articles = (Array.isArray(seedFile) ? seedFile : seedFile.articles || []).filter((article) => article.content);
  const isCase = (article) => String(article.category || '').trim().toLowerCase() === 'кейсы';
  const article = articles.find((item) => !isCase(item));
  const caseArticle = articles.find(isCase);
  assert.ok(article && caseArticle, 'fixture needs a blog article and a case with content');

  // Текст статьи проходит через тот же санитайзер, что и в браузере: скрипт и
  // обработчик обязаны исчезнуть из серверной разметки, а не уехать в HTML.
  const dirty = {
    ...article,
    content: `${article.content}<p onclick="alert(1)">хвост</p><script>alert(2)</script><iframe src="https://evil.example/x"></iframe>`,
  };
  const html = await renderRoute(`/blog/${article.slug}`, { articleSeed: dirty });
  assert.match(html, /blog-page--article/, 'страница статьи должна быть отрисована настоящим BlogPage');
  assert.match(html, /<h1[\s>]/);
  assert.match(html, /blog-article-content/);
  assert.match(html, /В digital-рекламе с 2020 года/);
  assert.ok(html.includes('хвост'), 'очищенный текст остаётся');
  assert.doesNotMatch(html, /<script|onclick|evil\.example/i, 'санитайзер на сборке обязан вырезать опасное');
  assert.doesNotMatch(html, /opacity:\s*0[;"]/, 'появления через motion не должны прятать текст в HTML');
  assert.doesNotMatch(html, /Загружаем интерактивную/, 'общей карточки-заглушки на странице статьи больше нет');

  const caseHtml = await renderRoute(`/cases/${caseArticle.slug}`, { articleSeed: caseArticle });
  assert.match(caseHtml, /case-article-page/, 'страница кейса рисуется настоящим CaseArticleView');
  assert.match(caseHtml, /<h1[\s>]/);

  await assert.rejects(() => renderRoute(`/blog/${article.slug}`), /articleSeed/);
  await assert.rejects(() => renderRoute(`/cases/${article.slug}`, { articleSeed: article }), /disagree/);
  await assert.rejects(() => renderRoute(`/blog/${article.slug}`, { articleSeed: caseArticle }), /instead of/);
});

test('DA-152, DA-153: заголовок из одних поясняющих строк не оставляет H1 пустым, все поясняющие строки видны', async () => {
  const onlySupporting = { ...homeOverride.hero, titleLines: [{ text: 'Первая подпись', tone: 'supporting' }, { text: 'Вторая подпись', tone: 'supporting' }] };
  for (const [route, key] of [['/', 'site:home'], ['/google-ads', 'service:google-ads'], ['/meta-apps', 'service:meta-apps']]) {
    const { document } = parseHTML(await renderRoute(route, { siteContent: { key, content: { hero: onlySupporting } } }));
    assert.match(document.querySelector('h1').textContent, /Первая подпись/, `${route}: у страницы есть видимый заголовок`);
  }
  const twoNotes = { ...homeOverride.hero, titleLines: [{ text: 'Проверка заголовка' }, { text: 'Первая подпись', tone: 'supporting' }, { text: 'Вторая подпись', tone: 'supporting' }] };
  for (const [route, key] of [['/meta-ads', 'service:meta-ads'], ['/consult', 'service:consult']]) {
    const { document } = parseHTML(await renderRoute(route, { siteContent: { key, content: { hero: twoNotes } } }));
    const hero = document.querySelector('#hero').textContent;
    assert.match(document.querySelector('h1').textContent, /Проверка заголовка/, route);
    assert.ok(hero.includes('Первая подпись') && hero.includes('Вторая подпись'), `${route}: обе поясняющие строки на месте`);
    assert.doesNotMatch(document.querySelector('h1').textContent, /подпись/, `${route}: поясняющие — под заголовком, а не в нём`);
  }
});

test('Phase 7 GEO/AEO: multiline hero H1 separates block spans with whitespace across all hero components', async () => {
  const multilineHero = {
    ...homeOverride.hero,
    titleLines: [
      { text: 'Продвижение онлайн-школ' },
      { text: 'в Instagram и Google Ads', tone: 'accent' },
    ],
  };
  for (const [route, key] of [
    ['/online-schools', 'service:online-schools'],
    ['/meta-ads', 'service:meta-ads'],
    ['/meta-apps', 'service:meta-apps'],
    ['/consult', 'service:consult'],
  ]) {
    const { document } = parseHTML(await renderRoute(route, { siteContent: { key, content: { hero: multilineHero } } }));
    const h1Text = document.querySelector('h1').textContent.replace(/\u00A0/g, ' ').replace(/\s+/g, ' ').trim();
    assert.equal(h1Text, 'Продвижение онлайн-школ в Instagram и Google Ads', `${route}: multiline H1 lines must be space-separated for crawlers`);
  }
});
