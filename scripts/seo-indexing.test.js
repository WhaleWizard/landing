import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';

/**
 * Проверка контура индексации, динамических бот-каталогов (/blog/, /cases/),
 * перелинковки в бот-HTML статей, дневного троттлинга и крона конца дня
 * (/api/admin/indexing и /api/seo-indexing-run) на настоящем SQLite со всеми миграциями.
 */

globalThis.caches ??= {
  default: {
    match: async () => undefined,
    put: async () => {},
    delete: async () => true,
  },
};

const PASSWORD = 'indexing-test-password';
const CRON_SECRET = 'indexing-cron-secret';

class D1Statement {
  constructor(db, sql, values = []) {
    this.db = db;
    this.sql = sql;
    this.values = values;
  }

  bind(...values) {
    return new D1Statement(this.db, this.sql, values);
  }

  async first() {
    return this.db.prepare(this.sql).get(...this.values) ?? null;
  }

  async all() {
    return { success: true, results: this.db.prepare(this.sql).all(...this.values) };
  }

  async run() {
    const info = this.db.prepare(this.sql).run(...this.values);
    return { success: true, meta: { changes: info.changes, last_row_id: info.lastInsertRowid } };
  }
}

class D1Database {
  constructor(db) {
    this.db = db;
  }

  prepare(sql) {
    return new D1Statement(this.db, sql);
  }

  async batch(statements) {
    return Promise.all(statements.map((statement) => statement.run()));
  }
}

async function loadModule(entryPath) {
  const result = await build({
    entryPoints: [entryPath],
    bundle: true,
    format: 'esm',
    target: 'es2022',
    platform: 'node',
    write: false,
  });
  const code = `${result.outputFiles[0].text}\n//${randomUUID()}`;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

const [
  adminIndexing,
  cronIndexing,
  blogIndex,
  casesIndex,
  blogSlug,
  sitemapEndpoint,
  seoIndexingLib,
] = await Promise.all([
  'functions/api/admin/indexing.ts',
  'functions/api/seo-indexing-run.ts',
  'functions/blog/index.ts',
  'functions/cases/index.ts',
  'functions/blog/[slug].ts',
  'functions/sitemap.xml.ts',
  'functions/_lib/seo-indexing.ts',
].map(loadModule));

const ALL_MIGRATIONS = readdirSync('migrations')
  .filter((name) => name.endsWith('.sql'))
  .sort();

function createDb({ exclude0049 = false } = {}) {
  const sqlite = new DatabaseSync(':memory:');
  for (const file of ALL_MIGRATIONS) {
    if (exclude0049 && file === '0049_seo_indexing.sql') continue;
    sqlite.exec(readFileSync(`migrations/${file}`, 'utf8'));
  }
  return sqlite;
}

function seedArticle(sqlite, {
  id,
  slug,
  title,
  category = 'Google Ads',
  publishedAt,
  updatedAt = publishedAt,
  status = 'published',
  tagsJson = '["Google Ads","масштабирование"]',
  image = 'https://cdn.example.test/cover.webp',
  content,
}) {
  sqlite.prepare(`
    INSERT INTO articles (
      id, slug, title, category, read_time, date, description, content, image,
      seo_title, seo_description, tags_json, summary, key_takeaways_json,
      faq_json, case_data_json, status, published_at, updated_at
    ) VALUES (?, ?, ?, ?, '6 мин', 'декабрь 2026', ?, ?, ?, ?, ?, ?, ?, '["Тезис"]', '[]', NULL, ?, ?, ?)
  `).run(
    id,
    slug,
    title,
    category,
    `Описание: ${title}`,
    content || `<p>Текст статьи ${title}.</p><h2>Раздел</h2><p>Подробности.</p>`,
    image,
    title,
    `SEO описание: ${title}`,
    tagsJson,
    `Кратко о ${title}`,
    status,
    publishedAt,
    updatedAt,
  );
}

function createTestServiceAccountJson() {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pkcs8 = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  return JSON.stringify({
    type: 'service_account',
    client_email: 'seo-bot@whale-test.iam.gserviceaccount.com',
    private_key: pkcs8,
  });
}

function makeEnv(sqlite, extra = {}) {
  return {
    DB: new D1Database(sqlite),
    ADMIN_PASSWORD: PASSWORD,
    META_CAPI_DEBUG_SECRET: CRON_SECRET,
    USE_D1_ARTICLES: 'true',
    SITE_URL: 'https://www.whalewzrd.com',
    GSC_PROPERTY: 'sc-domain:whalewzrd.com',
    ...extra,
  };
}

function adminRequest(url, { method = 'GET', password = PASSWORD, body } = {}) {
  const headers = {};
  if (password) headers['X-Admin-Password'] = password;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  return new Request(url, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

test('бот-каталоги /blog/ и /cases/ отдают свежие статьи из D1, пагинацию и редирект на слэш', async () => {
  const sqlite = createDb();
  const baseMs = Date.UTC(2026, 11, 1, 9, 0, 0);
  for (let i = 1; i <= 26; i += 1) {
    seedArticle(sqlite, {
      id: i,
      slug: `article-${String(i).padStart(2, '0')}`,
      title: `Статья номер ${i}`,
      category: i % 2 === 0 ? 'Google Ads' : 'Meta Ads',
      publishedAt: new Date(baseMs + i * 3600_000).toISOString(),
    });
  }
  seedArticle(sqlite, {
    id: 27,
    slug: 'case-fintech-growth',
    title: 'Кейс роста финтех-приложения',
    category: 'Кейсы',
    publishedAt: new Date(baseMs + 27 * 3600_000).toISOString(),
  });
  seedArticle(sqlite, {
    id: 28,
    slug: 'future-scheduled-post',
    title: 'Будущая запланированная статья',
    publishedAt: '2099-01-01T10:00:00.000Z',
    status: 'scheduled',
  });

  const env = makeEnv(sqlite);
  const noopWait = () => {};

  // Обычный браузер пробрасывается в next()
  let nextCalled = false;
  await blogIndex.onRequestGet({
    request: new Request('https://www.whalewzrd.com/blog/', { headers: { 'User-Agent': 'Mozilla/5.0 Chrome/120.0' } }),
    env,
    waitUntil: noopWait,
    next: async () => {
      nextCalled = true;
      return new Response('<html>SPA</html>');
    },
  });
  assert.equal(nextCalled, true);

  // Бот без trailing slash получает 301
  const redirectRes = await blogIndex.onRequestGet({
    request: new Request('https://www.whalewzrd.com/blog?page=2', { headers: { 'User-Agent': 'Googlebot/2.1' } }),
    env,
    waitUntil: noopWait,
    next: async () => new Response('SPA'),
  });
  assert.equal(redirectRes.status, 301);
  assert.equal(redirectRes.headers.get('Location'), 'https://www.whalewzrd.com/blog/?page=2');

  // Страница 1 для Googlebot
  const page1Res = await blogIndex.onRequestGet({
    request: new Request('https://www.whalewzrd.com/blog/', { headers: { 'User-Agent': 'Googlebot/2.1' } }),
    env,
    waitUntil: noopWait,
    next: async () => new Response('SPA'),
  });
  assert.equal(page1Res.status, 200);
  assert.equal(page1Res.headers.get('Vary'), 'User-Agent');
  const html1 = await page1Res.text();
  assert.match(html1, /href="\/blog\/article-26"/);
  assert.match(html1, /href="\/blog\/\?page=2"/);
  assert.match(html1, /rel="next" href="https:\/\/www\.whalewzrd\.com\/blog\/\?page=2"/);
  assert.doesNotMatch(html1, /future-scheduled-post/);
  assert.doesNotMatch(html1, /href="\/blog"/);

  // Страница 2 содержит старые статьи 01 и 02 + rel="prev" + self canonical
  const page2Res = await blogIndex.onRequestGet({
    request: new Request('https://www.whalewzrd.com/blog/?page=2', { headers: { 'User-Agent': 'Googlebot/2.1' } }),
    env,
    waitUntil: noopWait,
    next: async () => new Response('SPA'),
  });
  assert.equal(page2Res.status, 200);
  const html2 = await page2Res.text();
  assert.match(html2, /href="\/blog\/article-01"/);
  assert.match(html2, /rel="canonical" href="https:\/\/www\.whalewzrd\.com\/blog\/\?page=2"/);
  assert.match(html2, /rel="prev" href="https:\/\/www\.whalewzrd\.com\/blog\/"/);

  // Поисковая выдача помечена noindex, несуществующая страница -> 404
  const searchRes = await blogIndex.onRequestGet({
    request: new Request('https://www.whalewzrd.com/blog/?search=google', { headers: { 'User-Agent': 'Googlebot/2.1' } }),
    env,
    waitUntil: noopWait,
    next: async () => new Response('SPA'),
  });
  assert.equal(searchRes.status, 200);
  assert.match(await searchRes.text(), /content="noindex, follow/);

  const oobRes = await blogIndex.onRequestGet({
    request: new Request('https://www.whalewzrd.com/blog/?page=99', { headers: { 'User-Agent': 'Googlebot/2.1' } }),
    env,
    waitUntil: noopWait,
    next: async () => new Response('SPA'),
  });
  assert.equal(oobRes.status, 404);

  // /cases/ отдает только кейсы
  const casesRes = await casesIndex.onRequestGet({
    request: new Request('https://www.whalewzrd.com/cases/', { headers: { 'User-Agent': 'Bingbot/2.0' } }),
    env,
    waitUntil: noopWait,
    next: async () => new Response('SPA'),
  });
  assert.equal(casesRes.status, 200);
  const casesHtml = await casesRes.text();
  assert.match(casesHtml, /href="\/cases\/case-fintech-growth"/);
  assert.doesNotMatch(casesHtml, /article-26/);
});

test('бот-HTML статьи включает обложку, перелинковку на похожие/свежие статьи и сортировку sitemap.xml', async () => {
  const sqlite = createDb();
  seedArticle(sqlite, {
    id: 1,
    slug: 'older-google-post',
    title: 'Ранняя статья по Google Ads',
    category: 'Google Ads',
    publishedAt: '2026-11-28T09:00:00.000Z',
  });
  seedArticle(sqlite, {
    id: 2,
    slug: 'fresh-meta-post',
    title: 'Свежая статья по Meta Ads',
    category: 'Meta Ads',
    publishedAt: '2026-12-05T10:00:00.000Z',
  });
  seedArticle(sqlite, {
    id: 3,
    slug: 'target-google-post',
    title: 'Целевая статья по Google Ads',
    category: 'Google Ads',
    publishedAt: '2026-12-06T10:00:00.000Z',
  });

  const env = makeEnv(sqlite);
  const noopWait = () => {};

  const articleRes = await blogSlug.onRequestGet({
    request: new Request('https://www.whalewzrd.com/blog/target-google-post', {
      headers: { 'User-Agent': 'Googlebot/2.1' },
    }),
    params: { slug: 'target-google-post' },
    env,
    waitUntil: noopWait,
    next: async () => new Response('SPA'),
  });
  assert.equal(articleRes.status, 200);
  const articleHtml = await articleRes.text();
  assert.match(articleHtml, /<figure><img src="https:\/\/cdn\.example\.test\/cover\.webp"/);
  assert.match(articleHtml, /href="\/blog\/older-google-post"/);
  assert.match(articleHtml, /href="\/blog\/fresh-meta-post"/);
  assert.match(articleHtml, /href="\/feed\.xml"/);
  assert.doesNotMatch(articleHtml, /href="\/blog"/);

  const sitemapRes = await sitemapEndpoint.onRequestGet({
    request: new Request('https://www.whalewzrd.com/sitemap.xml'),
    env,
    waitUntil: noopWait,
  });
  assert.equal(sitemapRes.status, 200);
  const xml = await sitemapRes.text();
  const idxTarget = xml.indexOf('/blog/target-google-post<');
  const idxFresh = xml.indexOf('/blog/fresh-meta-post<');
  const idxOlder = xml.indexOf('/blog/older-google-post<');
  assert.ok(idxTarget > 0 && idxFresh > idxTarget && idxOlder > idxFresh);
});

test('admin/indexing и cron защищены авторизацией и корректно сообщают об отсутствующей миграции 0049', async () => {
  const sqliteNo49 = createDb({ exclude0049: true });
  const envNo49 = makeEnv(sqliteNo49);

  const unauthGet = await adminIndexing.onRequestGet({
    request: adminRequest('https://www.whalewzrd.com/api/admin/indexing', { password: 'wrong' }),
    env: envNo49,
    waitUntil: () => {},
  });
  assert.equal(unauthGet.status, 401);

  const badCron = await cronIndexing.onRequestPost({
    request: new Request('https://www.whalewzrd.com/api/seo-indexing-run', { method: 'POST' }),
    env: envNo49,
    waitUntil: () => {},
  });
  assert.equal(badCron.status, 403);

  const missingMigRes = await adminIndexing.onRequestGet({
    request: adminRequest('https://www.whalewzrd.com/api/admin/indexing?gsc=0'),
    env: envNo49,
    waitUntil: () => {},
  });
  assert.equal(missingMigRes.status, 503);
  const missingBody = await missingMigRes.json();
  assert.equal(missingBody.code, 'MIGRATION_REQUIRED');
  assert.equal(missingBody.migration, '0049_seo_indexing.sql');
});

test('троттлинг, отправка в IndexNow/Google/Bing/Яндекс, проверка URL и крон конца дня работают без повторного спама', async (t) => {
  const sqlite = createDb();
  const nowClock = seoIndexingLib.tashkentClock(new Date());
  const todayIso = new Date().toISOString();
  const olderIso = '2026-11-20T09:00:00.000Z';

  seedArticle(sqlite, {
    id: 1,
    slug: 'older-post-1',
    title: 'Старая статья 1',
    publishedAt: olderIso,
  });
  seedArticle(sqlite, {
    id: 2,
    slug: 'older-post-2',
    title: 'Старая статья 2',
    publishedAt: '2026-11-25T09:00:00.000Z',
  });
  seedArticle(sqlite, {
    id: 3,
    slug: 'today-post-1',
    title: 'Сегодняшняя статья 1',
    publishedAt: todayIso,
  });
  seedArticle(sqlite, {
    id: 4,
    slug: 'future-post-1',
    title: 'Завтрашняя статья',
    publishedAt: '2099-02-01T10:00:00.000Z',
    status: 'scheduled',
  });

  const serviceJson = createTestServiceAccountJson();
  const env = makeEnv(sqlite, {
    GSC_SERVICE_ACCOUNT_JSON: serviceJson,
    BING_WEBMASTER_API_KEY: 'bing-key-test',
    YANDEX_WEBMASTER_TOKEN: 'yandex-token-test',
  });

  const calls = [];
  let gscPutStatus = 403;
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const method = (init.method || 'GET').toUpperCase();
    const rawBody = typeof init.body === 'string' ? init.body : '';
    calls.push({ url, method, body: rawBody });

    if (url === 'https://oauth2.googleapis.com/token') {
      return new Response(JSON.stringify({ access_token: 'mock-google-token' }), { status: 200 });
    }
    if (url.includes('/webmasters/v3/') && url.includes('/sitemaps/') && method === 'PUT') {
      if (gscPutStatus !== 200) {
        return new Response('Caller does not have owner permission', { status: gscPutStatus });
      }
      return new Response(null, { status: 204 });
    }
    if (url.includes('/webmasters/v3/') && url.endsWith('/sitemaps') && method === 'GET') {
      return new Response(JSON.stringify({
        sitemap: [{
          path: 'https://www.whalewzrd.com/sitemap.xml',
          lastSubmitted: '2026-12-06T12:00:00Z',
          lastDownloaded: '2026-12-06T13:00:00Z',
          isPending: false,
          errors: 0,
          warnings: 0,
          contents: [{ type: 'web', submitted: '20', indexed: '18' }],
        }],
      }), { status: 200 });
    }
    if (url === 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect') {
      const payload = JSON.parse(rawBody);
      return new Response(JSON.stringify({
        inspectionResult: {
          indexStatusResult: {
            verdict: payload.inspectionUrl.includes('today-post-1') ? 'NEUTRAL' : 'PASS',
            coverageState: payload.inspectionUrl.includes('today-post-1')
              ? 'Обнаружена, не проиндексирована'
              : 'Страница проиндексирована',
            indexingState: 'INDEXING_ALLOWED',
            lastCrawlTime: '2026-12-06T11:00:00Z',
            googleCanonical: payload.inspectionUrl,
          },
        },
      }), { status: 200 });
    }
    if (url.startsWith('https://api.indexnow.org/')) {
      return new Response('', { status: 202 });
    }
    if (url.startsWith('https://ssl.bing.com/webmaster/api.svc/json/SubmitUrlbatch')) {
      return new Response(JSON.stringify({ d: null }), { status: 200 });
    }
    if (url === 'https://api.webmaster.yandex.net/v4/user') {
      return new Response(JSON.stringify({ user_id: 777 }), { status: 200 });
    }
    if (url === 'https://api.webmaster.yandex.net/v4/user/777/hosts') {
      return new Response(JSON.stringify({
        hosts: [{ host_id: 'https:www.whalewzrd.com:443', unicode_host_url: 'https://www.whalewzrd.com' }],
      }), { status: 200 });
    }
    if (url.includes('/recrawl/quota')) {
      return new Response(JSON.stringify({ quota_remainder: 5 }), { status: 200 });
    }
    if (url.includes('/recrawl/queue')) {
      return new Response(JSON.stringify({ task_id: 'task-1' }), { status: 202 });
    }
    throw new Error(`Unexpected fetch in test: ${method} ${url}`);
  };

  // 1. Сохраняем лимит 2 URL в день и время 23:59 (если сейчас уже 23:59 — 23:59 всё равно проверяем для будущего времени)
  const settingsRes = await adminIndexing.onRequestPost({
    request: adminRequest('https://www.whalewzrd.com/api/admin/indexing', {
      method: 'POST',
      body: {
        action: 'save_settings',
        settings: {
          autoEnabled: true,
          scheduleHour: Math.min(23, nowClock.hour + 1),
          scheduleMinute: nowClock.minute,
          dailyLimit: 2,
          pingIndexNow: true,
          pingGscSitemap: true,
          pingBingApi: true,
          pingYandexApi: true,
        },
      },
    }),
    env,
    waitUntil: () => {},
  });
  assert.equal(settingsRes.status, 200);

  // 2. Ранний cron до расписания (если не 23:xx по Ташкенту) не отправляет
  if (nowClock.hour < 23) {
    const earlyCron = await cronIndexing.onRequestPost({
      request: new Request('https://www.whalewzrd.com/api/seo-indexing-run', {
        method: 'POST',
        headers: { 'x-meta-debug-secret': CRON_SECRET },
      }),
      env,
      waitUntil: () => {},
    });
    const earlyJson = await earlyCron.json();
    assert.equal(earlyJson.executed, false);
    assert.equal(earlyJson.reason, 'before_schedule');
  }

  // 3. Google Sitemaps PUT при правах меньше Owner даёт понятную подсказку с client_email
  const gsc403 = await adminIndexing.onRequestPost({
    request: adminRequest('https://www.whalewzrd.com/api/admin/indexing', {
      method: 'POST',
      body: { action: 'submit_gsc_sitemap' },
    }),
    env,
    waitUntil: () => {},
  });
  assert.equal(gsc403.status, 403);
  const gsc403Json = await gsc403.json();
  assert.match(gsc403Json.hint, /Владелец/);
  assert.match(gsc403Json.hint, /seo-bot@whale-test\.iam\.gserviceaccount\.com/);

  // 4. При выданных правах Владельца переотправка Sitemap проходит
  gscPutStatus = 200;
  const gsc200 = await adminIndexing.onRequestPost({
    request: adminRequest('https://www.whalewzrd.com/api/admin/indexing', {
      method: 'POST',
      body: { action: 'submit_gsc_sitemap' },
    }),
    env,
    waitUntil: () => {},
  });
  assert.equal(gsc200.status, 200);

  // 5. Инспекция URL в Google сохраняет статус каждой страницы в D1
  const inspectRes = await adminIndexing.onRequestPost({
    request: adminRequest('https://www.whalewzrd.com/api/admin/indexing', {
      method: 'POST',
      body: {
        action: 'inspect_google',
        urls: [
          'https://www.whalewzrd.com/blog/today-post-1',
          'https://www.whalewzrd.com/blog/older-post-1',
        ],
      },
    }),
    env,
    waitUntil: () => {},
  });
  assert.equal(inspectRes.status, 200);
  const inspectJson = await inspectRes.json();
  assert.equal(inspectJson.inspected.length, 2);

  // 6. Ставим время расписания = 00:00 (уже наступило сегодня) и запускаем крон
  await adminIndexing.onRequestPost({
    request: adminRequest('https://www.whalewzrd.com/api/admin/indexing', {
      method: 'POST',
      body: {
        action: 'save_settings',
        settings: { scheduleHour: 0, scheduleMinute: 0, dailyLimit: 2 },
      },
    }),
    env,
    waitUntil: () => {},
  });

  const cronRun1 = await cronIndexing.onRequestPost({
    request: new Request('https://www.whalewzrd.com/api/seo-indexing-run', {
      method: 'POST',
      headers: { 'x-meta-debug-secret': CRON_SECRET },
    }),
    env,
    waitUntil: () => {},
  });
  assert.equal(cronRun1.status, 200);
  const run1Json = await cronRun1.json();
  assert.equal(run1Json.executed, true);
  // Лимит 2 соблюдён, сегодняшняя статья и /blog/ в приоритете
  assert.equal(run1Json.selectedUrls.length, 2);
  assert.equal(run1Json.selectedUrls[0], 'https://www.whalewzrd.com/blog/today-post-1');

  // Повторный запуск крона в те же сутки ничего не шлёт (защита от дублей)
  const cronRun2 = await cronIndexing.onRequestPost({
    request: new Request('https://www.whalewzrd.com/api/seo-indexing-run', {
      method: 'POST',
      headers: { 'x-meta-debug-secret': CRON_SECRET },
    }),
    env,
    waitUntil: () => {},
  });
  const run2Json = await cronRun2.json();
  assert.equal(run2Json.executed, false);
  assert.equal(run2Json.reason, 'already_ran_today');

  // 7. GET /api/admin/indexing возвращает обновлённую сводку, статусы Google и журнал запусков
  const dashboardRes = await adminIndexing.onRequestGet({
    request: adminRequest('https://www.whalewzrd.com/api/admin/indexing'),
    env,
    waitUntil: () => {},
  });
  assert.equal(dashboardRes.status, 200);
  const dash = await dashboardRes.json();
  assert.equal(dash.stats.publishedTodayCount, 1);
  assert.equal(dash.stats.scheduledFutureCount, 1);
  assert.equal(dash.stats.googleInspectedCount, 2);
  assert.equal(dash.stats.googleIndexedCount, 1);
  assert.equal(dash.stats.googleNotIndexedCount, 1);
  assert.equal(dash.gscSitemap.sitemapFound, true);
  assert.ok(dash.runs.length >= 3);
  assert.ok(calls.some((c) => c.url.startsWith('https://api.indexnow.org/')));
  assert.ok(calls.some((c) => c.url.startsWith('https://ssl.bing.com/webmaster/')));
  assert.ok(calls.some((c) => c.url.includes('/recrawl/queue')));
});

test('сброс кэша и run_daily_now укладываются с запасом в 50 subrequests Cloudflare даже с purge и Deploy Hook', async (t) => {
  const sqlite = createDb();
  const todayIso = new Date().toISOString();
  for (let i = 1; i <= 25; i += 1) {
    seedArticle(sqlite, {
      id: i,
      slug: `today-batch-${i}`,
      title: `Статья ${i}`,
      publishedAt: todayIso,
    });
  }

  const serviceJson = createTestServiceAccountJson();
  const env = makeEnv(sqlite, {
    GSC_SERVICE_ACCOUNT_JSON: serviceJson,
    CF_ZONE_ID: 'zone-test-123',
    CF_CACHE_PURGE_TOKEN: 'purge-token-test',
    CF_PAGES_DEPLOY_HOOK_URL: 'https://api.cloudflare.com/client/v4/pages/webhooks/deploy_hooks/test-hook',
  });

  let cacheOps = 0;
  let fetchOps = 0;
  const origCache = globalThis.caches.default;
  const origFetch = globalThis.fetch;
  t.after(() => {
    globalThis.caches.default = origCache;
    globalThis.fetch = origFetch;
  });

  globalThis.caches.default = {
    match: async () => { cacheOps += 1; return undefined; },
    put: async () => { cacheOps += 1; },
    delete: async () => { cacheOps += 1; return true; },
  };
  globalThis.fetch = async (input, init = {}) => {
    fetchOps += 1;
    const url = typeof input === 'string' ? input : input.url;
    if (url === 'https://oauth2.googleapis.com/token') {
      return new Response(JSON.stringify({ access_token: 'mock-token' }), { status: 200 });
    }
    if (url.includes('/purge_cache')) {
      const payload = JSON.parse(String(init.body || '{}'));
      assert.ok(Array.isArray(payload.files) && payload.files.length <= 30);
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    }
    if (url.startsWith('https://api.indexnow.org/')) return new Response(null, { status: 202 });
    if (url.includes('/sitemaps/')) return new Response(null, { status: 204 });
    if (url.includes('/deploy_hooks/')) return new Response(JSON.stringify({ success: true }), { status: 200 });
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const res = await adminIndexing.onRequestPost({
    request: adminRequest('https://www.whalewzrd.com/api/admin/indexing', {
      method: 'POST',
      body: { action: 'run_daily_now' },
    }),
    env,
    waitUntil: () => {},
  });
  assert.equal(res.status, 200);
  const totalSubrequests = cacheOps + fetchOps;
  assert.ok(totalSubrequests < 30, `Ожидалось < 30 subrequests, фактически: ${totalSubrequests} (cache=${cacheOps}, fetch=${fetchOps})`);
});

test('ручной запуск не сжигает ночной cron, таймаут проверки Google не искажает счётчик и крон пишет heartbeat в KV', async (t) => {
  const sqlite = createDb();
  const todayIso = new Date().toISOString();
  seedArticle(sqlite, { id: 1, slug: 'post-ok', title: 'Индексируемая статья', publishedAt: todayIso });
  seedArticle(sqlite, { id: 2, slug: 'post-timeout', title: 'Статья с таймаутом', publishedAt: todayIso });

  const kvStore = new Map();
  const diagKv = {
    async put(key, value) { kvStore.set(key, String(value)); },
    async get(key, type) {
      const val = kvStore.get(key);
      if (val === undefined) return null;
      return type === 'json' ? JSON.parse(val) : val;
    },
  };
  const serviceJson = createTestServiceAccountJson();
  const env = makeEnv(sqlite, {
    GSC_SERVICE_ACCOUNT_JSON: serviceJson,
    META_CAPI_DIAGNOSTICS: diagKv,
  });

  let failTimeoutPost = true;
  const inspectedOrder = [];
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });

  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url === 'https://oauth2.googleapis.com/token') {
      return new Response(JSON.stringify({ access_token: 'mock-token' }), { status: 200 });
    }
    if (url.includes('/webmasters/v3/') && url.endsWith('/sitemaps') && (init.method || 'GET') === 'GET') {
      return new Response(JSON.stringify({ sitemap: [] }), { status: 200 });
    }
    if (url.includes('/webmasters/v3/') && url.includes('/sitemaps/')) {
      return new Response(null, { status: 204 });
    }
    if (url.startsWith('https://api.indexnow.org/')) return new Response('', { status: 202 });
    if (url === 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect') {
      const payload = JSON.parse(String(init.body || '{}'));
      inspectedOrder.push(payload.inspectionUrl);
      if (failTimeoutPost && payload.inspectionUrl.endsWith('/post-timeout')) {
        throw new Error('The operation was aborted due to timeout');
      }
      return new Response(JSON.stringify({
        inspectionResult: {
          indexStatusResult: {
            verdict: 'PASS',
            coverageState: 'Страница отправлена и проиндексирована',
            indexingState: 'INDEXING_ALLOWED',
          },
        },
      }), { status: 200 });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  // 1. Ставим время расписания 00:00 (уже наступило) и запускаем сначала ВРУЧНУЮ.
  await adminIndexing.onRequestPost({
    request: adminRequest('https://www.whalewzrd.com/api/admin/indexing', {
      method: 'POST',
      body: { action: 'save_settings', settings: { autoEnabled: true, scheduleHour: 0, scheduleMinute: 0 } },
    }),
    env,
    waitUntil: () => {},
  });

  const manualRes = await adminIndexing.onRequestPost({
    request: adminRequest('https://www.whalewzrd.com/api/admin/indexing', {
      method: 'POST',
      body: { action: 'run_daily_now' },
    }),
    env,
    waitUntil: () => {},
  });
  assert.equal(manualRes.status, 200);

  // 2. Публикуется ещё одна статья после ручного клика -> плановый cron ОБЯЗАН отработать!
  seedArticle(sqlite, { id: 3, slug: 'post-after-manual', title: 'Статья после ручного клика', publishedAt: todayIso });
  const pendingCron = [];
  const cronRes = await cronIndexing.onRequestPost({
    request: new Request('https://www.whalewzrd.com/api/seo-indexing-run', {
      method: 'POST',
      headers: { 'x-meta-debug-secret': CRON_SECRET },
    }),
    env,
    waitUntil: (p) => pendingCron.push(p),
  });
  await Promise.allSettled(pendingCron);
  const cronJson = await cronRes.json();
  assert.equal(cronJson.executed, true, 'ручной запуск не должен блокировать плановый cron');
  assert.ok(cronJson.selectedUrls.some((u) => u.endsWith('/post-after-manual')));
  assert.ok(kvStore.has('seo:indexing_cron_heartbeat'), 'cron обязан записывать heartbeat в KV');

  // 3. Ошибка таймаута в inspect_google не попадает в googleInspectedCount и попадает в googleErrorCount
  const inspectErrRes = await adminIndexing.onRequestPost({
    request: adminRequest('https://www.whalewzrd.com/api/admin/indexing', {
      method: 'POST',
      body: { action: 'inspect_google', urls: ['https://www.whalewzrd.com/blog/post-ok', 'https://www.whalewzrd.com/blog/post-timeout'] },
    }),
    env,
    waitUntil: () => {},
  });
  assert.equal(inspectErrRes.status, 200);

  const dashAfterErr = await (await adminIndexing.onRequestGet({
    request: adminRequest('https://www.whalewzrd.com/api/admin/indexing'),
    env,
    waitUntil: () => {},
  })).json();
  assert.equal(dashAfterErr.stats.googleInspectedCount, 1);
  assert.equal(dashAfterErr.stats.googleIndexedCount, 1);
  assert.equal(dashAfterErr.stats.googleNotIndexedCount, 0);
  assert.equal(dashAfterErr.stats.googleErrorCount, 1);
  assert.ok(dashAfterErr.cronHeartbeat?.at);
  assert.ok(dashAfterErr.lastCronRunAt);
  assert.ok(dashAfterErr.lastManualRunAt);

  // 4. При следующей автовыборке inspect_google URL с ошибкой таймаута берётся повторно в приоритете
  failTimeoutPost = false;
  inspectedOrder.length = 0;
  await adminIndexing.onRequestPost({
    request: adminRequest('https://www.whalewzrd.com/api/admin/indexing', {
      method: 'POST',
      body: { action: 'inspect_google', limit: 1 },
    }),
    env,
    waitUntil: () => {},
  });
  assert.equal(inspectedOrder[0], 'https://www.whalewzrd.com/blog/post-timeout');
});

test('автоповтор таймаутов Google, перелинковка, staleAfterUpdate, mode:errors, refresh_and_submit и фоновое самолечение в cron', async (t) => {
  const sqlite = createDb();
  const pastPub = '2026-12-01T10:00:00.000Z';
  const freshUpdate = '2026-12-06T12:00:00.000Z';

  seedArticle(sqlite, {
    id: 1,
    slug: 'hub-article',
    title: 'Обзорная статья',
    publishedAt: pastPub,
    content: '<p>Смотрите разбор: <a href="/blog/target-linked">целевая статья</a>.</p>',
  });
  seedArticle(sqlite, {
    id: 2,
    slug: 'target-linked',
    title: 'Целевая статья',
    publishedAt: pastPub,
    updatedAt: freshUpdate,
  });
  seedArticle(sqlite, {
    id: 3,
    slug: 'orphan-post',
    title: 'Статья без входящих ссылок',
    publishedAt: pastPub,
  });

  // Засеваем 1 проиндексированную (но обновившуюся после обхода) и 1 старую ошибку (> 40 мин назад)
  sqlite.prepare(`
    INSERT INTO seo_indexing_urls (
      url, path, content_stamp, google_verdict, google_coverage_state,
      google_last_crawl_at, google_inspected_at, google_error
    ) VALUES (?, ?, 'v1', 'PASS', 'Страница проиндексирована', '2026-12-05T10:00:00.000Z', datetime('now', '-2 hours'), NULL)
  `).run('https://www.whalewzrd.com/blog/target-linked', '/blog/target-linked');

  sqlite.prepare(`
    INSERT INTO seo_indexing_urls (
      url, path, content_stamp, google_verdict, google_coverage_state,
      google_inspected_at, google_error
    ) VALUES (?, ?, 'v1', NULL, NULL, datetime('now', '-45 minutes'), 'Старый таймаут')
  `).run('https://www.whalewzrd.com/blog/orphan-post', '/blog/orphan-post');

  const env = makeEnv(sqlite, {
    GSC_SERVICE_ACCOUNT_JSON: createTestServiceAccountJson(),
    BING_WEBMASTER_API_KEY: 'bing-key-test',
  });

  const inspectCalls = new Map();
  let modeFlag = 'flaky_once_plus_dead';
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });

  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url === 'https://oauth2.googleapis.com/token') {
      return new Response(JSON.stringify({ access_token: 'mock-token' }), { status: 200 });
    }
    if (url.includes('/webmasters/v3/') && url.endsWith('/sitemaps') && (init.method || 'GET') === 'GET') {
      return new Response(JSON.stringify({ sitemap: [] }), { status: 200 });
    }
    if (url.includes('/webmasters/v3/') && url.includes('/sitemaps/')) {
      return new Response(null, { status: 204 });
    }
    if (url.startsWith('https://api.indexnow.org/')) return new Response('', { status: 202 });
    if (url.startsWith('https://ssl.bing.com/webmaster/')) return new Response(JSON.stringify({ d: null }), { status: modeFlag === 'bing_down' ? 503 : 200 });
    if (url === 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect') {
      const payload = JSON.parse(String(init.body || '{}'));
      const count = (inspectCalls.get(payload.inspectionUrl) || 0) + 1;
      inspectCalls.set(payload.inspectionUrl, count);

      // Первый запрос к hub-article падает с таймаутом, повтор (retry) внутри inspectGoogleUrls успешен
      if (modeFlag === 'flaky_once_plus_dead' && payload.inspectionUrl.endsWith('/hub-article') && count === 1) {
        throw new Error('The operation was aborted due to timeout');
      }
      // target-linked всегда падает для проверки русской нормализации ошибки
      if (modeFlag === 'flaky_once_plus_dead' && payload.inspectionUrl.endsWith('/target-linked')) {
        throw new Error('The operation was aborted due to timeout');
      }
      return new Response(JSON.stringify({
        inspectionResult: {
          inspectionResultLink: 'https://search.google.com/search-console/inspect?resource_id=sc-domain%3Awhalewzrd.com&id=MockToken1234567890&utm_medium=link',
          indexStatusResult: {
            verdict: 'PASS',
            coverageState: 'Страница проиндексирована',
            indexingState: 'INDEXING_ALLOWED',
            lastCrawlTime: '2026-12-06T15:00:00Z',
            googleCanonical: payload.inspectionUrl,
          },
        },
      }), { status: 200 });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  // 1. GET диагностика: входящие ссылки, orphanArticlesCount и staleAfterUpdate
  const dash1 = await (await adminIndexing.onRequestGet({
    request: adminRequest('https://www.whalewzrd.com/api/admin/indexing'),
    env,
    waitUntil: () => {},
  })).json();
  const linkedItem = dash1.items.find((item) => item.path === '/blog/target-linked');
  const orphanItem = dash1.items.find((item) => item.path === '/blog/orphan-post');
  assert.equal(linkedItem.inboundLinksCount, 1);
  assert.equal(orphanItem.inboundLinksCount, 0);
  assert.equal(linkedItem.staleAfterUpdate, true);
  assert.ok(dash1.stats.orphanArticlesCount >= 2);
  assert.equal(dash1.stats.staleCrawlCount, 1);

  // 2. Автоповтор в inspectGoogleUrls: hub-article спасается на 2-й попытке, а неуспешная ошибка нормализуется на русском
  const retryRes = await (await adminIndexing.onRequestPost({
    request: adminRequest('https://www.whalewzrd.com/api/admin/indexing', {
      method: 'POST',
      body: {
        action: 'inspect_google',
        urls: ['https://www.whalewzrd.com/blog/hub-article', 'https://www.whalewzrd.com/blog/target-linked'],
      },
    }),
    env,
    waitUntil: () => {},
  })).json();
  assert.equal(retryRes.ok, true);
  const hubEntry = retryRes.inspected.find((e) => e.url.endsWith('/hub-article'));
  const deadEntry = retryRes.inspected.find((e) => e.url.endsWith('/target-linked'));
  assert.equal(hubEntry.ok, true);
  assert.equal(
    hubEntry.inspectionResultLink,
    'https://search.google.com/search-console/inspect?resource_id=sc-domain%3Awhalewzrd.com&id=MockToken1234567890&utm_medium=link',
  );
  assert.equal(inspectCalls.get('https://www.whalewzrd.com/blog/hub-article'), 2);
  assert.equal(deadEntry.ok, false);
  assert.match(deadEntry.error, /Таймаут ответа Google/);

  // 3. Фоновое самолечение в cron (before_schedule): лечит старую ошибку orphan-post (>30 мин)
  modeFlag = 'all_ok';
  const healResult = await seoIndexingLib.runCronBackgroundGoogleMaintenance(
    env,
    env.DB,
    { reason: 'before_schedule' },
  );
  assert.equal(healResult.ran, true);
  assert.equal(healResult.checkedCount, 1);

  // 4. action: 'refresh_and_submit' с включённым Bing сбрасывает кэш и отправляет во все активные каналы
  await adminIndexing.onRequestPost({
    request: adminRequest('https://www.whalewzrd.com/api/admin/indexing', {
      method: 'POST',
      body: { action: 'save_settings', settings: { pingBingApi: true } },
    }),
    env,
    waitUntil: () => {},
  });
  const refreshRes = await adminIndexing.onRequestPost({
    request: adminRequest('https://www.whalewzrd.com/api/admin/indexing', {
      method: 'POST',
      body: { action: 'refresh_and_submit', urls: ['https://www.whalewzrd.com/blog/orphan-post'] },
    }),
    env,
    waitUntil: () => {},
  });
  assert.equal(refreshRes.status, 200);
  const refreshJson = await refreshRes.json();
  assert.match(refreshJson.summary, /IndexNow: 1/);
  assert.match(refreshJson.summary, /Bing: 1/);

  // Explicit empty/stale selections must not fall back to submitting an unrelated batch.
  for (const action of ['send_indexnow','inspect_google','refresh_and_submit','send_bing','send_yandex']) {
    for (const urls of [[], ['/no-such-route']]) {
      const response = await adminIndexing.onRequestPost({
        request: adminRequest('https://www.whalewzrd.com/api/admin/indexing', { method: 'POST', body: { action, urls } }),
        env, waitUntil: () => {},
      });
      const result = await response.json();
      assert.equal(response.status, 200, action);
      assert.deepEqual(result.urls ?? result.inspected, [], action + ': explicit selection cannot broaden');
    }
  }

  modeFlag = 'bing_down';
  const partialRes = await adminIndexing.onRequestPost({
    request: adminRequest('https://www.whalewzrd.com/api/admin/indexing', { method: 'POST', body: { action: 'refresh_and_submit', urls: ['/blog/orphan-post'] } }),
    env, waitUntil: () => {},
  });
  const partial = await partialRes.json();
  assert.equal(partialRes.status, 207);
  assert.equal(partial.success, false);
  assert.equal(partial.partial, true);
  assert.equal(partial.status, 'partial');
  assert.match(partial.error, /Bing/);
  modeFlag = 'all_ok';

  // 5. inspect_google с mode:'errors' возвращает ровный статус, когда ошибок больше нет (после исцеления orphan-post)
  const noErrRes = await (await adminIndexing.onRequestPost({
    request: adminRequest('https://www.whalewzrd.com/api/admin/indexing', {
      method: 'POST',
      body: { action: 'inspect_google', mode: 'errors', limit: 10 },
    }),
    env,
    waitUntil: () => {},
  })).json();
  assert.equal(noErrRes.success, true);

  // 6. Яндекс Переобход находит зеркало без www (https://whalewzrd.com) и поясняет пустой список сайтов
  const bareYandexRes = await (async () => {
    const yaCalls = [];
    const savedFetch = globalThis.fetch;
    globalThis.fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.url;
      yaCalls.push(url);
      if (url === 'https://api.webmaster.yandex.net/v4/user') {
        return new Response(JSON.stringify({ user_id: 999 }), { status: 200 });
      }
      if (url === 'https://api.webmaster.yandex.net/v4/user/999/hosts') {
        return new Response(JSON.stringify({
          hosts: [{ host_id: 'https:whalewzrd.com:443', unicode_host_url: 'https://whalewzrd.com' }],
        }), { status: 200 });
      }
      if (url.includes('/recrawl/quota')) return new Response(JSON.stringify({ quota_remainder: 3 }), { status: 200 });
      if (url.includes('/recrawl/queue')) return new Response(JSON.stringify({ task_id: 'ya-ok' }), { status: 202 });
      throw new Error(`Unexpected Yandex fetch: ${url}`);
    };
    try {
      return await seoIndexingLib.submitToYandexWebmaster(
        { YANDEX_WEBMASTER_TOKEN: 'test-ya-token' },
        'https://www.whalewzrd.com',
        ['https://www.whalewzrd.com/blog/orphan-post'],
      );
    } finally {
      globalThis.fetch = savedFetch;
    }
  })();
  assert.equal(bareYandexRes.ok, true);
  assert.equal(bareYandexRes.acceptedCount, 1);
});
