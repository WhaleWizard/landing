import test from 'node:test';
import {securityStore,isSecurityQuery} from './test-helpers/security-store.js';
import assert from 'node:assert/strict';
import { randomUUID, webcrypto } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';
import { parseHTML } from 'linkedom';

/**
 * Находки построчного аудита в публичной части сервера: заявки и Telegram,
 * Meta CAPI, аудит подписи, страницы статей, RSS, карта сайта и /api/articles.
 *
 * Всё проверяется поведением — настоящий обработчик, настоящий SQLite с
 * настоящими миграциями, — а не поиском строк в исходниках.
 */

globalThis.crypto ??= webcrypto;

const ALL_MIGRATIONS = readdirSync('migrations').filter((name) => name.endsWith('.sql')).sort();
const SITE = 'https://www.whalewzrd.com';
const BROWSER_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const GOOGLEBOT_UA = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
const ADMIN_PASSWORD = 'server-public-test-secret-with-enough-entropy';

/** Каждый вызов — свежий модуль: состояние в памяти воркера не переезжает между тестами. */
async function loadModule(entry) {
  const result = await build({
    entryPoints: [entry],
    bundle: true,
    format: 'esm',
    target: 'es2022',
    platform: 'node',
    write: false,
    logLevel: 'silent',
  });
  const code = `${result.outputFiles[0].text}\n//${randomUUID()}`;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

// ---------------------------------------------------------------------------
// Cache API воркера: общий на все ключи, как `caches.default` в дата-центре.
// ---------------------------------------------------------------------------
const cacheStore = new Map();
globalThis.caches = {
  default: {
    match: async (request) => {
      const hit = cacheStore.get(typeof request === 'string' ? request : request.url);
      return hit ? hit.clone() : undefined;
    },
    put: async (request, response) => {
      cacheStore.set(typeof request === 'string' ? request : request.url, response.clone());
    },
    delete: async (request) => cacheStore.delete(typeof request === 'string' ? request : request.url),
  },
};

// ---------------------------------------------------------------------------
// HTMLRewriter воркера поверх linkedom: ровно те методы, что использует код.
// ---------------------------------------------------------------------------
class TestHTMLRewriter {
  constructor() { this.handlers = []; }

  on(selector, handlers) {
    this.handlers.push({ selector, handlers });
    return this;
  }

  transform(response) {
    const registered = this.handlers;
    const body = new ReadableStream({
      async start(controller) {
        try {
          const { document } = parseHTML(await response.text());
          for (const { selector, handlers } of registered) {
            for (const node of document.querySelectorAll(selector)) {
              const element = {
                setAttribute(name, value) { node.setAttribute(name, value); return element; },
                removeAttribute(name) { node.removeAttribute(name); return element; },
                getAttribute(name) { return node.getAttribute(name); },
                setInnerContent(content, options) {
                  if (options?.html) node.innerHTML = content; else node.textContent = content;
                  return element;
                },
                replace(content, options) {
                  if (options?.html) node.outerHTML = content;
                  else node.replaceWith(document.createTextNode(content));
                  return element;
                },
                append(content, options) {
                  if (options?.html) node.insertAdjacentHTML('beforeend', content);
                  else node.append(document.createTextNode(content));
                  return element;
                },
                remove() { node.remove(); return element; },
              };
              await handlers.element?.(element);
            }
          }
          controller.enqueue(new TextEncoder().encode(`<!doctype html>${document.documentElement.outerHTML}`));
          controller.close();
        } catch (error) {
          controller.error(error);
        }
      },
    });
    return new Response(body, { status: response.status, headers: response.headers });
  }
}
globalThis.HTMLRewriter = TestHTMLRewriter;

// ---------------------------------------------------------------------------
// D1 поверх настоящего SQLite — для заявок и аудита подписи.
// ---------------------------------------------------------------------------
class D1Statement {
  constructor(db, sql, values = []) { this.db = db; this.sql = sql; this.values = values; }
  bind(...values) { return new D1Statement(this.db, this.sql, values); }
  async first() { return this.db.prepare(this.sql).get(...this.values) ?? null; }
  async all() { return { success: true, results: this.db.prepare(this.sql).all(...this.values) }; }
  async run() {
    const info = this.db.prepare(this.sql).run(...this.values);
    return { success: true, meta: { changes: info.changes, last_row_id: info.lastInsertRowid } };
  }
}

class D1Database {
  constructor(db) { this.db = db; }
  prepare(sql) { return new D1Statement(this.db, sql); }
  async batch(statements) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      this.db.exec('COMMIT');
      return results;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
}

function freshDatabase(migrations = ALL_MIGRATIONS) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  for (const file of migrations) sqlite.exec(readFileSync(`migrations/${file}`, 'utf8'));
  return { sqlite, d1: new D1Database(sqlite) };
}

// ---------------------------------------------------------------------------
// D1 статей — в памяти, как в scripts/articles-runtime.test.js. Остальные
// таблицы (замки страниц) отвечают пустым результатом.
// ---------------------------------------------------------------------------
class FakeArticlesD1 {
  constructor(rows = [], security = securityStore()) { this.rows = rows; this.reads = 0; this.security = security; }

  prepare(sql) {
    if (isSecurityQuery(sql)) return this.security.prepare(sql);
    if (/PRAGMA table_info\(articles\)/i.test(sql)) {
      return { all: async () => ({ results: Object.keys(this.rows[0] || d1Row('schema')).map((name) => ({ name })) }) };
    }
    const isArticles = /FROM articles/i.test(sql);
    const query = { bindings: [] };
    const statement = {
      bind: (...bindings) => { query.bindings = bindings; return statement; },
      first: async () => null,
      run: async () => ({ success: true, meta: { changes: 0 } }),
      all: async () => {
        if (!isArticles) return { results: [] };
        this.reads += 1;
        if (!/\bWHERE\b/i.test(sql)) {
          const summary = /''\s+AS\s+content/i.test(sql);
          return { results: summary ? this.rows.map((row) => ({ ...row, content: '' })) : this.rows };
        }
        const [slug, prefixStart] = query.bindings;
        const exactOnly = query.bindings.length === 1;
        return {
          results: this.rows.filter((row) => row.slug === slug || (!exactOnly && row.slug.startsWith(String(prefixStart || '')))),
        };
      },
    };
    return statement;
  }
}

class FakeBucket {
  constructor() { this.objects = new Map(); }
  async put(key, value) { this.objects.set(key, String(value)); }
  async get(key) {
    const stored = this.objects.get(key);
    if (!stored) return null;
    const bytes = new TextEncoder().encode(stored);
    return { key, size: bytes.byteLength, uploaded: new Date(), arrayBuffer: async () => bytes.buffer };
  }
}

function d1Row(slug, overrides = {}) {
  return {
    id: 1,
    slug,
    title: `Title ${slug}`,
    category: 'Blog',
    read_time: '5 min',
    date: '2026-08-09',
    description: `Description ${slug}`,
    content: `<p>${slug}</p>`,
    image: '/og-image-v2.jpg',
    seo_title: null,
    seo_description: null,
    published_at: '2026-08-09T10:00:00.000Z',
    updated_at: '2026-08-09T10:00:00.000Z',
    tags_json: '[]',
    summary: '',
    key_takeaways_json: '[]',
    faq_json: '[]',
    status: 'published',
    case_data_json: null,
    ...overrides,
  };
}

function articlesEnv(db, bucket = new FakeBucket()) {
  return {
    DB: db,
    BUCKET: bucket,
    ADMIN_PASSWORD,
    SITE_URL: SITE,
    USE_D1_ARTICLES: 'true',
    ALLOW_EMERGENCY_ARTICLE_SEED: 'false',
  };
}

function makeWaitUntil() {
  const pending = [];
  return {
    waitUntil: (promise) => pending.push(promise),
    flush: async () => { await Promise.all(pending.splice(0)); },
    pending,
  };
}

function sectionShellHtml() {
  return `<!doctype html><html lang="ru"><head>
    <title>Блог — статьи о рекламе | Whale Wizard</title>
    <meta name="description" content="Section description">
    <meta name="robots" content="index, follow">
    <link rel="canonical" href="${SITE}/blog/">
    <link rel="alternate" hreflang="ru" href="${SITE}/blog/">
    <link rel="modulepreload" href="/assets/BlogPage-test.js">
    <script id="ld-organization" type="application/ld+json">{"@type":"Organization"}</script>
    <script id="ld-breadcrumbs" type="application/ld+json">{"@type":"BreadcrumbList"}</script>
  </head><body>
    <div id="root"><ul data-marker="section-list"><li>list</li></ul></div>
    <div id="ww-static-shell"><h1>Блог</h1><p>Section text</p></div>
    <script type="module">requestIdleCallback(() => import('/assets/index-test.js'), { timeout: 1500 });</script>
  </body></html>`;
}

function homeShellHtml() {
  return `<!doctype html><html lang="ru"><head>
    <title>Whale Wizard — таргетолог и реклама в Google | главная</title>
    <meta name="robots" content="index, follow">
    <link rel="canonical" href="${SITE}/">
    <link rel="preload" as="image" href="/images/cosmic/sky-1600.webp" fetchpriority="high">
    <link rel="modulepreload" href="/assets/Home-test.js">
  </head><body><div id="root" data-marker="home-shell"><section>hero</section></div></body></html>`;
}

function htmlAsset(html, status = 200) {
  return new Response(html, { status, headers: { 'content-type': 'text/html; charset=utf-8' } });
}

function runArticleHandler(createArticlePageHandler, { section = '/blog', slug, url, db, next, userAgent = BROWSER_UA }) {
  const handler = createArticlePageHandler(section);
  return handler({
    request: new Request(url, { headers: { 'user-agent': userAgent } }),
    params: { slug },
    env: articlesEnv(db),
    next: next || (async () => { throw new Error('asset must not be requested'); }),
    waitUntil: () => {},
    data: {},
  });
}

function receipt() {
  return { consent_version: 1, consent_source: 'user', consent_region: 'UZ', consent_timestamp: Date.now() };
}

// ===========================================================================
// F-086 — город, регион и часовой пояс для Meta CAPI берутся из request.cf
// ===========================================================================

test('F-086: extractRequestContext falls back to request.cf when Cloudflare sends no location headers', async () => {
  const { extractRequestContext } = await loadModule('functions/_lib/meta-request.ts');

  const bare = new Request(`${SITE}/api/lead`, { headers: { 'CF-IPCountry': 'UZ' } });
  bare.cf = { city: 'Tashkent', region: 'Tashkent City', regionCode: 'TK', timezone: 'Asia/Tashkent', postalCode: '100000' };
  const fromCf = extractRequestContext(bare);
  assert.equal(fromCf.country, 'UZ');
  assert.equal(fromCf.city, 'Tashkent');
  assert.equal(fromCf.region, 'Tashkent City');
  assert.equal(fromCf.regionCode, 'TK');
  assert.equal(fromCf.timezone, 'Asia/Tashkent');
  assert.equal('postalCode' in fromCf, false, 'zp — новый сигнал, он здесь не добавляется');

  // Метаданные Worker имеют приоритет; стандартные CF-заголовки остаются запасным источником.
  const withHeaders = new Request(`${SITE}/api/lead`, {
    headers: { 'CF-IPCountry': 'DE', 'CF-IPCity': 'Berlin', 'CF-Region': 'Berlin', 'CF-Region-Code': 'BE', 'CF-Timezone': 'Europe/Berlin' },
  });
  withHeaders.cf = { city: 'Hamburg', region: 'Hamburg', regionCode: 'HH', timezone: 'Europe/Amsterdam' };
  const fromHeaders = extractRequestContext(withHeaders);
  assert.deepEqual(
    { city: fromHeaders.city, region: fromHeaders.region, regionCode: fromHeaders.regionCode, timezone: fromHeaders.timezone },
    { city: 'Hamburg', region: 'Hamburg', regionCode: 'HH', timezone: 'Europe/Amsterdam' },
  );

  // Пустые и нестроковые значения cf не превращаются в «город».
  const empty = new Request(`${SITE}/api/lead`);
  empty.cf = { city: '  ', region: 42, regionCode: null, timezone: undefined };
  const fromEmpty = extractRequestContext(empty);
  assert.equal(fromEmpty.city, undefined);
  assert.equal(fromEmpty.region, undefined);
  assert.equal(fromEmpty.regionCode, undefined);
  assert.equal(fromEmpty.timezone, undefined);

  // Без cf вовсе (локальный Vite) — как раньше.
  const none = extractRequestContext(new Request(`${SITE}/api/lead`));
  assert.equal(none.city, undefined);
  assert.equal(none.timezone, undefined);
});

// ===========================================================================
// F-087 — уведомление о заявке с длинным сообщением приходит в Telegram
// ===========================================================================

function unescapeTelegram(text) {
  return text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

test('F-087: a 4000-character brief with every other field at its limit still fits the Telegram message limit', async () => {
  const { buildLeadTelegramText, TELEGRAM_MESSAGE_LIMIT } = await loadModule('functions/_lib/leads.ts');
  assert.equal(TELEGRAM_MESSAGE_LIMIT, 4096);

  const longMessage = `${'Бриф & детали <проекта> '.repeat(170)}😀`.slice(0, 3999).concat('😀');
  assert.ok(longMessage.length >= 4000);
  const lead = {
    name: 'И'.repeat(100),
    email: `${'e'.repeat(108)}@example.com`,
    phone: '+'.concat('9'.repeat(59)),
    budget: 'б'.repeat(40),
    message: longMessage,
    contactMethod: 'telegram',
    telegramUsername: '@'.concat('u'.repeat(119)),
    service: 'с'.repeat(80),
    page_path: '/'.concat('p'.repeat(511)),
    utm_source: 's'.repeat(200),
    utm_medium: 'm'.repeat(200),
    utm_campaign: 'c'.repeat(200),
    utm_content: 'k'.repeat(500),
  };

  const text = buildLeadTelegramText(lead, { repeat: true, submissionsCount: 3 });
  const parsed = unescapeTelegram(text);
  assert.ok(parsed.length <= TELEGRAM_MESSAGE_LIMIT, `after entity parsing: ${parsed.length} > ${TELEGRAM_MESSAGE_LIMIT}`);
  assert.match(parsed, /обрезано, полный текст — в карточке заявки в админке/);
  assert.match(parsed, /^Сообщение: Бриф & детали <проекта> /m, 'the beginning of the brief is kept');
  assert.doesNotMatch(parsed, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/, 'no half of a surrogate pair (broken emoji)');
  assert.doesNotMatch(parsed, /(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/, 'no orphan low surrogate');
  // Разрез не попал внутрь HTML-сущности: в отправляемом тексте нет «&am», «&l» без завершения.
  assert.doesNotMatch(text, /&(?!amp;|lt;|gt;)/, 'every & in the sent text is an escaped entity');
  // Остальные поля на месте — обрезается только сообщение.
  assert.match(parsed, new RegExp(`^Имя: ${'И'.repeat(100)}$`, 'm'));
  assert.match(parsed, new RegExp(`^Объявление: ${'k'.repeat(500)}$`, 'm'));
  assert.match(parsed, /^Telegram username: @u+$/m);
});

test('F-087: a short message is sent exactly as before, without any cut note', async () => {
  const { buildLeadTelegramText } = await loadModule('functions/_lib/leads.ts');
  const text = buildLeadTelegramText({
    name: 'Анна', email: 'anna@example.com', phone: '+998901234567', budget: '$500',
    message: 'Нужна реклама & аналитика <срочно>', contactMethod: 'whatsapp', service: 'Meta Ads',
    page_path: '/meta-ads', utm_source: 'meta', utm_medium: 'cpc', utm_campaign: 'spring', utm_content: 'ad-1',
  });
  assert.equal(text, [
    '🚀 Новая заявка',
    'Имя: Анна',
    'Email: anna@example.com',
    'Телефон: +998901234567',
    'Бюджет: $500',
    'Сообщение: Нужна реклама &amp; аналитика &lt;срочно&gt;',
    'Способ связи: WhatsApp',
    'Услуга: Meta Ads',
    'Страница: /meta-ads',
    '📍 Источник: meta / cpc / spring',
    'Объявление: ad-1',
  ].join('\n'));
});

// ===========================================================================
// F-088 — повторная заявка без UTM не стирает рекламный источник первой
// ===========================================================================

test('F-088: a repeat lead without UTM keeps the first ad source; a new source replaces the whole UTM set; no consent clears it', async () => {
  const { storeLead } = await loadModule('functions/_lib/leads.ts');
  const { sqlite, d1 } = freshDatabase();
  const base = { name: 'Repeat Lead', email: 'repeat@example.com', phone: '+998 90 111 22 33', contactMethod: 'telegram' };

  const first = await storeLead({ DB: d1 }, {
    ...base, event_id: 'utm-1', marketing_consent: true, message: 'first',
    utm_source: 'facebook', utm_medium: 'cpc', utm_campaign: 'spring', utm_content: 'ad-1', utm_term: 'kw', ...receipt(),
  });
  assert.equal(first.repeat, false);

  // Через месяц человек заходит напрямую: ни одного UTM в заявке.
  const direct = await storeLead({ DB: d1 }, {
    ...base, event_id: 'utm-2', marketing_consent: true, message: 'second', ...receipt(),
  });
  assert.equal(direct.repeat, true);
  let row = sqlite.prepare('SELECT utm_source, utm_medium, utm_campaign, utm_content, utm_term FROM leads').get();
  assert.deepEqual({ ...row }, { utm_source: 'facebook', utm_medium: 'cpc', utm_campaign: 'spring', utm_content: 'ad-1', utm_term: 'kw' });

  // Новый визит с рекламы Google без кампании: набор заменяется целиком,
  // старая кампания Meta не склеивается с новым источником.
  await storeLead({ DB: d1 }, {
    ...base, event_id: 'utm-3', marketing_consent: true, message: 'third', utm_source: 'google', ...receipt(),
  });
  row = sqlite.prepare('SELECT utm_source, utm_medium, utm_campaign, utm_content, utm_term FROM leads').get();
  assert.deepEqual({ ...row }, { utm_source: 'google', utm_medium: '', utm_campaign: '', utm_content: '', utm_term: '' });

  // Без согласия на маркетинг атрибуция по-прежнему стирается.
  await storeLead({ DB: d1 }, {
    ...base, event_id: 'utm-4', marketing_consent: false, message: 'fourth', utm_source: 'must-not-stay', ...receipt(),
  });
  row = sqlite.prepare('SELECT utm_source, utm_medium, utm_campaign, utm_content, utm_term FROM leads').get();
  assert.deepEqual({ ...row }, { utm_source: '', utm_medium: '', utm_campaign: '', utm_content: '', utm_term: '' });
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM leads').get().n, 1, 'still a single lead row');
});

// ===========================================================================
// F-131 — «повторная заявка ДАТА» по времени владельца, а не по Гринвичу
// ===========================================================================

test('F-131: the repeat-lead date label uses the owner timezone (Tashkent), not UTC', async () => {
  const { storeLead, OWNER_TIME_ZONE } = await loadModule('functions/_lib/leads.ts');
  assert.equal(OWNER_TIME_ZONE, 'Asia/Tashkent');
  const { sqlite, d1 } = freshDatabase();

  const RealDate = globalThis.Date;
  // 24.09.2026 21:30 UTC — это уже 25.09.2026 02:30 по Ташкенту.
  const fixed = RealDate.UTC(2026, 8, 24, 21, 30, 0);
  class FixedDate extends RealDate {
    constructor(...args) { super(...(args.length ? args : [fixed])); }
    static now() { return fixed; }
  }
  globalThis.Date = FixedDate;
  try {
    const base = { name: 'Night Lead', email: 'night@example.com', contactMethod: 'telegram', marketing_consent: true };
    await storeLead({ DB: d1 }, { ...base, event_id: 'night-1', message: 'first', ...receipt() });
    await storeLead({ DB: d1 }, { ...base, event_id: 'night-2', message: 'again', ...receipt() });
  } finally {
    globalThis.Date = RealDate;
  }

  const { message } = sqlite.prepare('SELECT message FROM leads').get();
  assert.match(message, /— повторная заявка 25\.09\.2026: again/);
  assert.doesNotMatch(message, /24\.09\.2026/);
});

// ===========================================================================
// F-104 — аудит подписи не пишет строку на каждый неподписанный запрос
// ===========================================================================

test('F-104: unsigned tracking requests and mode off write nothing; only signed attempts reach D1', async () => {
  const { recordTrackingSignatureAudit } = await loadModule('functions/_lib/tracking-signature.ts');
  const { sqlite, d1 } = freshDatabase(['0018_tracking_request_nonces.sql']);
  const env = { DB: d1 };
  const count = () => sqlite.prepare('SELECT COALESCE(SUM(count), 0) AS n FROM tracking_signature_daily').get().n;

  // Так выглядит каждый запрос с настоящего сайта: браузер подпись не ставит.
  for (const endpoint of ['lead', 'meta-event', 'pageview']) {
    await recordTrackingSignatureAudit(env, { endpoint, mode: 'monitor', verification: { ok: false, reason: 'missing_headers' } });
    await recordTrackingSignatureAudit(env, { endpoint, mode: 'enforce', verification: { ok: false, reason: 'missing_headers' } });
    await recordTrackingSignatureAudit(env, { endpoint, mode: 'monitor', verification: { ok: false, reason: 'signature_not_configured' } });
    await recordTrackingSignatureAudit(env, { endpoint, mode: 'off' });
    await recordTrackingSignatureAudit(env, { endpoint, mode: 'monitor' });
  }
  assert.equal(count(), 0, 'no D1 write for requests that carried no signature');

  await recordTrackingSignatureAudit(env, { endpoint: 'lead', mode: 'monitor', verification: { ok: true, replayProtection: 'd1' } });
  await recordTrackingSignatureAudit(env, { endpoint: 'pageview', mode: 'enforce', verification: { ok: false, reason: 'invalid_signature' } });
  await recordTrackingSignatureAudit(env, { endpoint: 'pageview', mode: 'enforce', verification: { ok: false, reason: 'replayed_nonce' } });
  await recordTrackingSignatureAudit(env, { endpoint: 'pageview', mode: 'enforce', verification: { ok: false, reason: 'replayed_nonce' } });
  const rows = sqlite.prepare('SELECT endpoint, mode, result, reason, count FROM tracking_signature_daily ORDER BY endpoint, reason').all().map((r) => ({ ...r }));
  assert.deepEqual(rows, [
    { endpoint: 'lead', mode: 'monitor', result: 'valid', reason: 'replay_protection_d1', count: 1 },
    { endpoint: 'pageview', mode: 'enforce', result: 'invalid', reason: 'invalid_signature', count: 1 },
    { endpoint: 'pageview', mode: 'enforce', result: 'invalid', reason: 'replayed_nonce', count: 2 },
  ]);
});

test('F-104: forged-signature floods are capped by a daily write budget and the day is marked incomplete', async () => {
  const { recordTrackingSignatureAudit, AUDIT_BUDGET_EXHAUSTED_REASON, AUDIT_BUDGET_MARKER_ENDPOINT } = await loadModule('functions/_lib/tracking-signature.ts');
  const { sqlite, d1 } = freshDatabase(['0018_tracking_request_nonces.sql']);
  const env = { DB: d1 };
  const day = new Date().toISOString().slice(0, 10);
  const budgetKey = `https://internal-tracking-signature.local/budget/${day}`;
  cacheStore.clear();

  const forged = { endpoint: 'meta-event', mode: 'monitor', verification: { ok: false, reason: 'invalid_signature' } };
  await recordTrackingSignatureAudit(env, forged);
  assert.equal(await (await caches.default.match(budgetKey)).text(), '1', 'each write spends the budget');

  // Бюджет на сегодня потрачен (200 записей).
  await caches.default.put(budgetKey, new Response('200'));
  await recordTrackingSignatureAudit(env, forged);
  await recordTrackingSignatureAudit(env, forged);
  await recordTrackingSignatureAudit(env, forged);

  const rows = sqlite.prepare('SELECT endpoint, result, reason, count FROM tracking_signature_daily ORDER BY reason').all().map((r) => ({ ...r }));
  assert.deepEqual(rows, [
    { endpoint: AUDIT_BUDGET_MARKER_ENDPOINT, result: 'disabled', reason: AUDIT_BUDGET_EXHAUSTED_REASON, count: 1 },
    { endpoint: 'meta-event', result: 'invalid', reason: 'invalid_signature', count: 1 },
  ], 'one marker row, no further counting once the budget is gone');
  assert.ok(!['lead', 'meta-event', 'pageview'].includes(AUDIT_BUDGET_MARKER_ENDPOINT), 'the shared budget is not attributed to one endpoint');

  // Так эту таблицу читает раздел «Проверка» (getTrackingSignatureAudit в
  // functions/api/admin/health.ts): суммы по result и по endpoint. Отметка
  // обязана попасть только в `disabled` — ни в счётчик точки, ни в valid/invalid.
  const aggregate = sqlite.prepare(
    `SELECT
       COALESCE(SUM(CASE WHEN result = 'valid' THEN count ELSE 0 END), 0) AS valid,
       COALESCE(SUM(CASE WHEN result = 'invalid' THEN count ELSE 0 END), 0) AS invalid,
       COALESCE(SUM(CASE WHEN result = 'disabled' THEN count ELSE 0 END), 0) AS disabled,
       COALESCE(SUM(CASE WHEN endpoint = 'lead' THEN count ELSE 0 END), 0) AS lead,
       COALESCE(SUM(CASE WHEN endpoint = 'meta-event' THEN count ELSE 0 END), 0) AS meta_event,
       COALESCE(SUM(CASE WHEN endpoint = 'pageview' THEN count ELSE 0 END), 0) AS pageview
     FROM tracking_signature_daily
     WHERE mode = ?
       AND updated_at >= strftime('%s','now','-1 day')`,
  ).get('monitor');
  assert.deepEqual({ ...aggregate }, { valid: 0, invalid: 1, disabled: 1, lead: 0, meta_event: 1, pageview: 0 },
    'the marker counts once as disabled and does not inflate the endpoint that happened to exhaust the budget');
  cacheStore.clear();
});

// ===========================================================================
// F-105 — статья, перенесённая между блогом и кейсами, отвечает 301
// ===========================================================================

test('F-105: an article moved to the other section redirects 301 to its new address and keeps the query', async () => {
  const { createArticlePageHandler } = await loadModule('functions/_lib/article-page.ts');

  const db = new FakeArticlesD1([d1Row('became-a-case', { category: 'Кейсы' })]);
  const asBlog = await runArticleHandler(createArticlePageHandler, {
    section: '/blog', slug: 'became-a-case', url: `${SITE}/blog/became-a-case?utm_source=tg&fbclid=abc`, db,
  });
  assert.equal(asBlog.status, 301);
  assert.equal(asBlog.headers.get('location'), `${SITE}/cases/became-a-case?utm_source=tg&fbclid=abc`);

  const asBot = await runArticleHandler(createArticlePageHandler, {
    section: '/blog', slug: 'became-a-case', url: `${SITE}/blog/became-a-case`, db, userAgent: GOOGLEBOT_UA,
  });
  assert.equal(asBot.status, 301, 'bots get the same permanent redirect');
  assert.equal(asBot.headers.get('location'), `${SITE}/cases/became-a-case`);

  const backToBlog = await runArticleHandler(createArticlePageHandler, {
    section: '/cases', slug: 'back-to-blog', url: `${SITE}/cases/back-to-blog`,
    db: new FakeArticlesD1([d1Row('back-to-blog', { category: 'Google Ads' })]),
  });
  assert.equal(backToBlog.status, 301);
  assert.equal(backToBlog.headers.get('location'), `${SITE}/blog/back-to-blog`);

  // Черновик в другом разделе через редирект не просачивается.
  const draft = await runArticleHandler(createArticlePageHandler, {
    section: '/blog', slug: 'hidden-case', url: `${SITE}/blog/hidden-case`, userAgent: GOOGLEBOT_UA,
    db: new FakeArticlesD1([d1Row('hidden-case', { category: 'Кейсы', status: 'draft' })]),
  });
  assert.equal(draft.status, 404);
});

// ===========================================================================
// F-113 / F-121 — несуществующая статья не отдаёт человеку оболочку главной
// ===========================================================================

test('F-113/F-121: a missing article answers 404 on the neutral section shell, never the home shell', async () => {
  const { createArticlePageHandler } = await loadModule('functions/_lib/article-page.ts');
  const requested = [];
  const response = await runArticleHandler(createArticlePageHandler, {
    slug: 'deleted-long-ago', url: `${SITE}/blog/deleted-long-ago`, db: new FakeArticlesD1([]),
    next: async (asset) => {
      const pathname = new URL(asset.url).pathname;
      requested.push(pathname);
      if (pathname === '/blog/index.html') return htmlAsset(sectionShellHtml());
      if (pathname === '/index.html') return htmlAsset(homeShellHtml());
      return htmlAsset('<html><body>missing</body></html>', 404);
    },
  });

  assert.equal(response.status, 404);
  assert.equal(response.headers.get('X-Robots-Tag'), 'noindex, follow');
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(requested, ['/blog/index.html'], 'the home shell is never even requested');

  const html = await response.text();
  const { document } = parseHTML(html);
  assert.doesNotMatch(html, /главная/i, 'no home title');
  assert.doesNotMatch(html, /\/images\/cosmic\//, 'no hero image preload');
  assert.equal(document.querySelector('link[href="/assets/Home-test.js"]'), null);
  assert.equal(document.querySelector('[data-marker="home-shell"]'), null);
  assert.equal(document.querySelector('[data-marker="section-list"]'), null, 'neutral shell: empty root');
  assert.equal(document.querySelector('#root')?.textContent, '');
  assert.equal(document.querySelector('#ww-static-shell'), null, 'the section fallback text is removed');
  assert.match(document.querySelector('body > script[type="module"]')?.textContent || '', /\/assets\/index-test\.js/,
    'the section shell keeps the app bootstrap');
  assert.equal(document.querySelector('link[rel="canonical"]'), null, 'markup must not contradict X-Robots-Tag');
  assert.equal(document.querySelector('link[rel="alternate"][hreflang]'), null);
  assert.equal(document.querySelector('meta[name="robots"]')?.getAttribute('content'), 'noindex, follow');
  assert.equal(document.querySelector('#ld-breadcrumbs'), null);
  assert.ok(document.querySelector('link[href="/assets/BlogPage-test.js"]'), 'section shell keeps the BlogPage preload');
  assert.ok(document.querySelector('#ld-organization'));
});

test('a visible CMS article without generated HTML keeps the section app bootstrap', async () => {
  const { createArticlePageHandler } = await loadModule('functions/_lib/article-page.ts');
  const slug = 'fresh-cms-article';
  const url = `${SITE}/blog/${slug}`;
  const article = d1Row(slug, {
    seo_title: 'Fresh CMS article',
    seo_description: 'The article was published after the latest site build.',
  });
  const requested = [];
  const response = await runArticleHandler(createArticlePageHandler, {
    slug, url, db: new FakeArticlesD1([article]),
    next: async (asset) => {
      const pathname = new URL(asset.url).pathname;
      requested.push(pathname);
      if (pathname === '/blog/index.html') return htmlAsset(sectionShellHtml());
      return htmlAsset('<html><body>missing</body></html>', 404);
    },
  });

  assert.equal(response.status, 200);
  assert.deepEqual(requested, [`/blog/${slug}/index.html`, '/blog/index.html']);

  const { document } = parseHTML(await response.text());
  assert.equal(document.title, 'Fresh CMS article | Whale Wizard');
  assert.equal(document.querySelector('meta[name="description"]')?.getAttribute('content'), article.seo_description);
  assert.equal(document.querySelector('meta[name="robots"]')?.getAttribute('content'), 'index, follow');
  assert.equal(document.querySelector('link[rel="canonical"]')?.getAttribute('href'), url);
  const seed = document.querySelectorAll('script#ww-article-seed');
  assert.equal(seed.length, 1);
  const { slug: seededSlug, title, content } = JSON.parse(seed[0].textContent);
  assert.deepEqual({ slug: seededSlug, title, content }, { slug, title: article.title, content: article.content });
  assert.equal(document.querySelector('#root')?.textContent, '');
  assert.equal(document.querySelector('[data-marker="section-list"]'), null);
  assert.equal(document.querySelector('#ww-static-shell'), null);
  assert.match(document.querySelector('body > script[type="module"]')?.textContent || '', /\/assets\/index-test\.js/,
    'the browser needs the bootstrap to render the CMS article from the seed');
});

test('F-113/F-121: without a usable section shell the person gets the plain not-found page, not the home shell', async () => {
  const { createArticlePageHandler } = await loadModule('functions/_lib/article-page.ts');
  const requested = [];
  const response = await runArticleHandler(createArticlePageHandler, {
    slug: 'gone', url: `${SITE}/cases/gone`, section: '/cases', db: new FakeArticlesD1([]),
    next: async (asset) => {
      requested.push(new URL(asset.url).pathname);
      return new Response('Missing', { status: 404, headers: { 'content-type': 'text/plain' } });
    },
  });
  assert.equal(response.status, 404);
  assert.equal(response.headers.get('X-Robots-Tag'), 'noindex, follow');
  assert.deepEqual(requested, ['/cases/index.html']);
  const html = await response.text();
  assert.match(html, /Статья не найдена/);
  assert.match(html, /href="\/cases\/"/);
});

// ===========================================================================
// F-106 — HEAD отвечает тем же, что GET
// ===========================================================================

test('F-106: HEAD on an article, a moved article, the feed and /api/articles mirrors GET status and headers with an empty body', async () => {
  const blog = await loadModule('functions/blog/[slug].ts');
  const cases = await loadModule('functions/cases/[slug].ts');
  const feed = await loadModule('functions/feed.xml.ts');
  const sitemap = await loadModule('functions/sitemap.xml.ts');
  const api = await loadModule('functions/api/articles.ts');
  cacheStore.clear();
  for (const module of [blog, cases, feed, sitemap, api]) {
    assert.equal(typeof module.onRequestHead, 'function', 'every public route exports onRequestHead');
  }

  const db = new FakeArticlesD1([d1Row('head-article')]);
  const context = (url, method, params = {}) => ({
    request: new Request(url, { method, headers: { 'user-agent': GOOGLEBOT_UA } }),
    params,
    env: articlesEnv(db),
    next: async () => { throw new Error('bot path must not request assets'); },
    waitUntil: () => {},
    data: {},
  });

  const articleGet = await blog.onRequestGet(context(`${SITE}/blog/head-article`, 'GET', { slug: 'head-article' }));
  cacheStore.clear();
  const articleHead = await blog.onRequestHead(context(`${SITE}/blog/head-article`, 'HEAD', { slug: 'head-article' }));
  assert.equal(articleGet.status, 200);
  assert.equal(articleHead.status, 200);
  assert.equal(articleHead.headers.get('content-type'), articleGet.headers.get('content-type'));
  assert.equal(articleHead.headers.get('cache-control'), articleGet.headers.get('cache-control'));
  assert.equal(articleHead.headers.get('vary'), 'User-Agent');
  assert.equal(await articleHead.text(), '');
  assert.ok((await articleGet.text()).length > 0);

  const movedHead = await cases.onRequestHead(context(`${SITE}/cases/head-article`, 'HEAD', { slug: 'head-article' }));
  assert.equal(movedHead.status, 301);
  assert.equal(movedHead.headers.get('location'), `${SITE}/blog/head-article`);
  assert.equal(await movedHead.text(), '');

  const slashHead = await blog.onRequestHead(context(`${SITE}/blog/head-article/`, 'HEAD', { slug: 'head-article' }));
  assert.equal(slashHead.status, 301, 'trailing slash: same permanent redirect as GET');
  assert.equal(slashHead.headers.get('location'), `${SITE}/blog/head-article`);

  for (const [module, url, type] of [
    [feed, `${SITE}/feed.xml`, 'application/xml'],
    [sitemap, `${SITE}/sitemap.xml`, 'application/xml'],
    [api, `${SITE}/api/articles?view=summary`, 'application/json'],
  ]) {
    cacheStore.clear();
    const head = await module.onRequestHead(context(url, 'HEAD'));
    assert.equal(head.status, 200, `${url} HEAD`);
    assert.match(head.headers.get('content-type') || '', new RegExp(type), url);
    assert.equal(await head.text(), '', `${url} HEAD carries no body`);
  }
  cacheStore.clear();
});

// ===========================================================================
// F-107 — ссылки на раздел в бот-версии ведут на канонический адрес со слешем
// ===========================================================================

test('F-107: section links in the bot article and the not-found page use the canonical trailing slash', async () => {
  const { renderArticleHtml, renderArticleNotFoundHtml } = await loadModule('functions/_lib/seo.ts');
  const article = { id: 1, slug: 'x', title: 'X', category: 'Google Ads', content: '<p>x</p>', publishedAt: '2026-08-09T10:00:00.000Z' };
  for (const section of ['/blog', '/cases']) {
    const html = renderArticleHtml(SITE, article, section);
    assert.doesNotMatch(html, /href="\/(?:blog|cases)"/, `${section}: no section link without the slash`);
    assert.match(html, new RegExp(`href="${section}/"`));
    const notFound = renderArticleNotFoundHtml(SITE, section);
    assert.doesNotMatch(notFound, /href="\/(?:blog|cases)"/);
    assert.match(notFound, new RegExp(`href="${section}/"`));
  }
});

// ===========================================================================
// F-108 / F-128 — RSS отбирает и сортирует по дате публикации
// ===========================================================================

function feedArticle(slug, publishedAt, updatedAt, id) {
  return { id, slug, title: `T ${slug}`, category: 'Blog', content: '<p>x</p>', description: 'd', publishedAt, updatedAt };
}

function feedLinks(xmlText) {
  return [...xmlText.matchAll(/<link>https:\/\/www\.whalewzrd\.com\/blog\/([^<]+)<\/link>/g)].map((m) => m[1]);
}

test('F-108/F-128: an edited old article does not jump to the top, and a fresh publication stays in a 100-item feed', async () => {
  const { renderFeedXml } = await loadModule('functions/_lib/seo.ts');
  const day = (offset) => new Date(Date.UTC(2026, 0, 1 + offset, 12, 0, 0)).toISOString();

  // 110 статей, все недавно правленные (массовое обновление), и одна свежая
  // по расписанию, которую с момента написания не трогали.
  const bulk = Array.from({ length: 110 }, (_, i) => feedArticle(`bulk-${i}`, day(i), day(300), i + 1));
  const fresh = feedArticle('fresh', day(250), day(200), 500);
  const oldEdited = feedArticle('old-edited', day(0), day(400), 501);
  const sameDayMorning = feedArticle('same-day-morning', day(250).replace('T12:00', 'T08:00'), day(200), 502);

  const links = feedLinks(renderFeedXml(SITE, [...bulk, oldEdited, fresh, sameDayMorning]));
  assert.equal(links.length, 100);
  assert.equal(links[0], 'fresh', 'the newest publication is first');
  assert.equal(links[1], 'same-day-morning', 'same day: later time first');
  assert.ok(!links.includes('old-edited'), 'a freshly edited old article is neither first nor in the 100 at all');
  assert.equal(links[2], 'bulk-109');
  assert.equal(links[99], 'bulk-12');
});

test('F-108/F-128: legacy articles with only a DD.MM.YYYY date still sort by publication date', async () => {
  const { renderFeedXml } = await loadModule('functions/_lib/seo.ts');
  const legacy = { id: 1, slug: 'legacy', title: 'L', category: 'Blog', content: '<p>x</p>', date: '20.04.2026', updatedAt: '2026-09-30T00:00:00.000Z' };
  const modern = feedArticle('modern', '2026-06-01T09:00:00.000Z', '2026-06-01T09:00:00.000Z', 2);
  assert.deepEqual(feedLinks(renderFeedXml(SITE, [legacy, modern])), ['modern', 'legacy']);
});

// ===========================================================================
// F-109 — каждый ИИ-агент из robots.txt распознаётся как бот
// ===========================================================================

test('F-109: Claude-User and every AI agent allowed in robots.txt receive the bot article version', async () => {
  const { isBotRequest } = await loadModule('functions/_lib/seo.ts');
  const asBot = (userAgent) => isBotRequest(new Request(`${SITE}/blog/x`, { headers: { 'user-agent': userAgent } }));

  assert.ok(asBot('Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-User/1.0; +Claude-User@anthropic.com)'));
  assert.ok(asBot('Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-SearchBot/1.0; +Claude-SearchBot@anthropic.com)'));

  const generator = readFileSync('scripts/generate-pages.js', 'utf8');
  const listMatch = generator.match(/const aiAgents = \[([\s\S]*?)\];/);
  assert.ok(listMatch, 'aiAgents list must stay in generate-pages.js');
  const agents = [...listMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.ok(agents.includes('Claude-User'));
  for (const agent of agents) {
    assert.ok(asBot(`Mozilla/5.0 (compatible; ${agent}/1.0; +https://example.com/bot)`), `allowed in robots.txt but served the empty shell: ${agent}`);
  }
  assert.ok(asBot('WhatsApp/2.24.24.78 A'));
  assert.ok(asBot('Viber/23.9.0.0'));
  assert.equal(asBot(BROWSER_UA), false);
  assert.equal(asBot('Mozilla/5.0 (Linux; arm_64; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 YaApp_Android/24.10.1 YandexSearch/24.10.1 Mobile Safari/537.36'), false);
  assert.equal(asBot('Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 WhatsApp/2.24.24.78'), false);
});

// ===========================================================================
// F-110 — защита кэша /api/articles, карты сайта и ленты
// ===========================================================================

test('F-110: a public cache bypass reads D1 without rewriting the R2 snapshot; only the admin bypass persists it', async () => {
  const { onRequestGet } = await loadModule('functions/api/articles.ts');
  cacheStore.clear();
  const sharedSecurity = securityStore();
  const call = async (url, headers = {}) => {
    const db = new FakeArticlesD1([d1Row('one')],sharedSecurity);
    const bucket = new FakeBucket();
    const background = makeWaitUntil();
    const response = await onRequestGet({
      request: new Request(url, { headers }),
      env: articlesEnv(db, bucket),
      waitUntil: background.waitUntil,
      params: {},
      data: {},
      next: async () => { throw new Error('no assets'); },
    });
    await background.flush();
    return { status: response.status, reads: db.reads, snapshots: bucket.objects.size };
  };

  const noStore = await call(`${SITE}/api/articles?cache=no-store`);
  assert.deepEqual(noStore, { status: 200, reads: 1, snapshots: 0 }, 'open bypass: live read, no snapshot write');

  const random = await call(`${SITE}/api/articles?_=${randomUUID()}`);
  assert.deepEqual(random, { status: 200, reads: 1, snapshots: 0 }, 'unauthenticated ?_= is a normal miss: no snapshot write');
  assert.ok(cacheStore.has(`${SITE}/api/articles`), 'cache key ignores the random parameter');

  cacheStore.clear();
  const session = await loadModule('functions/_lib/admin-session.ts');
  const token = await session.createAdminSessionToken(articlesEnv(new FakeArticlesD1([], sharedSecurity)));
  const admin = await call(`${SITE}/api/articles?_=1`, { Cookie: `${session.ADMIN_SESSION_COOKIE}=${token}` });
  assert.deepEqual(admin, { status: 200, reads: 1, snapshots: 1 }, 'admin bypass with a session still refreshes the snapshot');
  cacheStore.clear();
});

test('CL-16: the public articles endpoint is not a password oracle — a bare X-Admin-Password changes nothing', async () => {
  const { onRequestGet } = await loadModule('functions/api/articles.ts');
  const call = async (headers) => {
    cacheStore.clear();
    const bucket = new FakeBucket();
    const background = makeWaitUntil();
    const response = await onRequestGet({
      request: new Request(`${SITE}/api/articles?_=1`, { headers }),
      env: articlesEnv(new FakeArticlesD1([d1Row('one')]), bucket),
      waitUntil: background.waitUntil,
      params: {},
      data: {},
      next: async () => { throw new Error('no assets'); },
    });
    await background.flush();
    return { status: response.status, cacheControl: response.headers.get('Cache-Control'), snapshots: bucket.objects.size };
  };
  const right = await call({ 'X-Admin-Password': ADMIN_PASSWORD });
  const wrong = await call({ 'X-Admin-Password': 'definitely-not-the-password' });
  const none = await call({});
  assert.deepEqual(right, wrong, 'right and wrong password must be indistinguishable');
  assert.deepEqual(right, none, 'a password header must behave like no header at all');
  assert.equal(right.snapshots, 0, 'a bare password must not trigger the admin snapshot refresh');
  cacheStore.clear();
});

test('F-110: sitemap.xml and feed.xml cache by path only, so random parameters do not re-read D1', async () => {
  const sitemap = await loadModule('functions/sitemap.xml.ts');
  const feed = await loadModule('functions/feed.xml.ts');
  for (const [module, path] of [[sitemap, '/sitemap.xml'], [feed, '/feed.xml']]) {
    cacheStore.clear();
    const db = new FakeArticlesD1([d1Row('one')]);
    const call = async (url) => {
      const background = makeWaitUntil();
      const response = await module.onRequestGet({
        request: new Request(url), env: articlesEnv(db), waitUntil: background.waitUntil, params: {}, data: {},
        next: async () => { throw new Error('no assets'); },
      });
      await background.flush();
      return response;
    };
    assert.equal((await call(`${SITE}${path}?_=${randomUUID()}`)).status, 200);
    assert.ok(cacheStore.has(`${SITE}${path}`), `${path}: cache key is the bare path`);
    assert.equal((await call(`${SITE}${path}?cache=no-store&x=${randomUUID()}`)).status, 200);
    assert.equal(db.reads, 1, `${path}: the second request with different parameters is served from cache`);
    assert.equal([...cacheStore.keys()].filter((key) => key.includes(path)).length, 1, `${path}: a single cache entry`);
  }
  cacheStore.clear();
});

test('технический Pages-адрес закрыт от индексации, основной домен доступен', async () => {
  const { onRequest } = await loadModule('functions/_middleware.ts');
  async function headers(host) {
    const response = await onRequest({
      request: new Request('https://' + host + '/meta-apps/'),
      env: {},
      next: async () => new Response('<h1>Пример</h1>', { headers: { 'Content-Type': 'text/html' } }),
      waitUntil: () => {},
    });
    assert.equal(response.status, 200);
    return response.headers;
  }
  assert.equal((await headers('preview.example.pages.dev')).get('X-Robots-Tag'), 'noindex, nofollow');
  assert.equal((await headers('www.whalewzrd.com')).get('X-Robots-Tag'), null);
});

// ===========================================================================
// DA-150 — старый слаг кейса из ссылок в статьях ведёт на новый адрес
// ===========================================================================

test('DA-150: прежний адрес переименованного кейса отвечает 301 на актуальный, query сохраняется', async () => {
  const cases = await loadModule('functions/cases/[slug].ts');
  const { RENAMED_ARTICLE_SLUGS } = await loadModule('shared/article-redirects.ts');
  const [oldSlug, newSlug] = Object.entries(RENAMED_ARTICLE_SLUGS)[0];
  cacheStore.clear();
  const db = new FakeArticlesD1([d1Row(newSlug, { category: 'Кейсы' })]);
  for (const ua of [GOOGLEBOT_UA, 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0']) {
    const response = await cases.onRequestGet({
      request: new Request(`${SITE}/cases/${oldSlug}?utm_source=article`, { headers: { 'user-agent': ua } }),
      params: { slug: oldSlug },
      env: articlesEnv(db),
      next: async () => new Response('shell', { status: 200, headers: { 'content-type': 'text/html' } }),
      waitUntil: () => {},
      data: {},
    });
    assert.equal(response.status, 301, ua);
    assert.equal(response.headers.get('location'), `${SITE}/cases/${newSlug}?utm_source=article`);
  }
});

// ===========================================================================
// CL-25 — сбор скорости пишет отдельную строку только для страниц сайта
// ===========================================================================

test('CL-25: /api/vitals складывает чужие адреса в одну строку «прочее», страницы и статьи — отдельно', async () => {
  const vitals = await loadModule('functions/api/vitals.ts');
  const { normalizeVitalsPath, OTHER_PAGE_PATH } = vitals;
  assert.equal(normalizeVitalsPath('/meta-ads/'), '/meta-ads');
  assert.equal(normalizeVitalsPath('/'), '/');
  assert.equal(normalizeVitalsPath('/blog/kak-nastroit-capi?utm_source=fb#top'), '/blog/kak-nastroit-capi');
  assert.equal(normalizeVitalsPath('/cases/case-1'), '/cases/case-1');
  for (const junk of ['/wp-admin', '/random-123', '/blog/../admin', '/blog/Bad_Slug', '/admin', '/api/lead', `/${'a'.repeat(300)}`]) {
    assert.equal(normalizeVitalsPath(junk), OTHER_PAGE_PATH, junk);
  }

  const { sqlite, d1 } = freshDatabase();
  const post = (metrics) => vitals.onRequestPost({
    request: new Request(`${SITE}/api/vitals`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Origin': SITE,
        'User-Agent': BROWSER_UA,
        'CF-Connecting-IP': '198.51.100.77',
      },
      body: JSON.stringify({ metrics }),
    }),
    env: { DB: d1 },
  });
  const response = await post([
    { metric: 'LCP', value: 1800, path: '/wp-admin' },
    { metric: 'LCP', value: 2100, path: '/random-123' },
    { metric: 'LCP', value: 1500, path: '/meta-ads' },
    { metric: 'constructor', value: 1, path: '/' },
  ]);
  assert.equal(response.status, 200);
  const rows = sqlite.prepare('SELECT page_path, samples FROM web_vitals_daily ORDER BY page_path').all().map((row) => ({ ...row }));
  assert.deepEqual(rows, [{ page_path: '(other)', samples: 2 }, { page_path: '/meta-ads', samples: 1 }]);
});

// Edge remediation suite: no remote services or secret fixtures.
test('MP05: exports keep every public body at scale, preserve order and stop reading on cancellation', async () => {
  const { sqlite, d1 } = freshDatabase();
  const q = sqlite.prepare("INSERT INTO articles (id,slug,title,category,date,description,content,published_at,updated_at,status) VALUES (?,?,?,?,?,?,?,?,?,?)");
  const expected = [];
  sqlite.exec('BEGIN');
  for (let i = 1012; i > 0; i--) {
    const key = String(i).padStart(4, '0');
    const slug = 'fixture-' + key;
    const status = i === 1011 ? 'draft' : 'published';
    const published = i === 1012 ? '2099-01-01' : i % 8 ? '2020-01-01' : null;
    q.run(i,slug,'Fixture ' + i,'Blog','01.01.2020','Description',`<p>BODY_${key} ${'x'.repeat(2048)}</p>`,published,'2021-01-' + String(i % 28 + 1).padStart(2,'0'),status);
    if(i <= 1010) expected.unshift(key);
  }
  sqlite.exec('COMMIT');
  const tracked = [];
  const original = d1.prepare.bind(d1);
  d1.prepare = sql => { tracked.push(sql); return original(sql); };
  const env = articlesEnv(d1);
  const get = (url, mod) => mod.onRequestGet({ request: new Request(SITE + url), env, params: {}, data: {},
    waitUntil() {}, next: async () => new Response('# Editorial header\n---\nOUTDATED_BUILD_BODY') });
  try {
    const llms = await loadModule('functions/llms-full.txt.ts');
    const api = await loadModule('functions/api/articles.ts');
    const health = await loadModule('functions/api/health/content.ts');
    cacheStore.clear();
    const healthResponse = await get('/api/health/content', health);
    assert.equal((await healthResponse.json()).articlesCount, 1010);
    assert.ok(tracked.some(sql => /SELECT COUNT\(\*\) AS n FROM articles/i.test(sql)));
    assert.ok(!tracked.some(sql => /SELECT \* FROM articles/i.test(sql)));
    for (const [path, mod] of [['/llms-full.txt', llms], ['/api/articles', api]]) {
      tracked.length = 0; cacheStore.clear();
      const response = await get(path, mod);
      assert.equal(response.status, 200);
      const output = await response.text();
      const markers = [...output.matchAll(/BODY_(\d{4})/g)].map(m => m[1]);
      assert.deepEqual(markers, expected, path);
      assert.ok(!output.includes('OUTDATED_BUILD_BODY'));
      if (mod === api) assert.equal(JSON.parse(output).articles.length, expected.length);
      const bodyQueries = tracked.filter(sql => /SELECT \* FROM articles WHERE slug IN/i.test(sql));
      assert.equal(bodyQueries.length, Math.ceil(expected.length/64));
      assert.ok(bodyQueries.every(sql => (sql.match(/\?/g) || []).length <= 64));
      assert.ok(!tracked.some(sql => /SELECT \* FROM articles ORDER BY/i.test(sql)));
      tracked.length = 0;
      const short = await get(path, mod);
      const reader = short.body.getReader();
      await reader.read(); await reader.cancel();
      assert.ok(tracked.filter(sql => /SELECT \* FROM articles WHERE slug IN/i.test(sql)).length <= 2);
    }
  } finally { sqlite.close(); cacheStore.clear(); }
});

test('MP05-N03/N04: four SEO endpoints ignore cache failure; total authority outage is retryable with no static body', async () => {
  const prior = globalThis.caches;
  globalThis.caches = {default:{async match(){throw Error('cache unavailable')},async put(){throw Error('cache unavailable')}}};
  try {
    for (const path of ['feed.xml', 'sitemap.xml', 'llms.txt', 'llms-full.txt']) {
      const mod = await loadModule('functions/' + path + '.ts');
      const bg = makeWaitUntil();
      const context = {request:new Request(SITE+'/'+path),env:articlesEnv(new FakeArticlesD1([d1Row('current') ])),params:{},data:{},
        waitUntil:bg.waitUntil,next:async()=>new Response('# Header\n---\nSTALE_SHELL_MARKER')};
      for (const handler of [mod.onRequestGet,mod.onRequestHead]) {
        const response = await handler(context);
        assert.equal(response.status, 200, path + ' healthy authority');
        await response.text(); await bg.flush();
        const missing = await handler({...context,env:{...context.env,DB:undefined,BUCKET:undefined}});
        assert.equal(missing.status,503,path);
        assert.equal(missing.headers.get('Cache-Control'),'no-store');
        assert.ok(missing.headers.get('Retry-After'));
        assert.ok(!(await missing.text()).includes('STALE_SHELL_MARKER'));
      }
    }
    const article = await loadModule('functions/blog/[slug].ts');
    for(const ua of ['Browser','Googlebot']){
      const res = await article.onRequestGet({request:new Request(SITE+'/blog/withdrawn',{headers:{'User-Agent':ua}}),
        env:{USE_D1_ARTICLES:'true'},params:{slug:'withdrawn'},data:{},waitUntil(){},next:async()=>new Response('STALE_SHELL_MARKER')});
      assert.equal(res.status,503); assert.ok(!(await res.text()).includes('STALE_SHELL_MARKER'));
      assert.ok(res.headers.get('Retry-After'));
    }
  } finally { globalThis.caches = prior; }
});

test('MP05-N05/N06: noncanonical catalogs bypass shared cache; bulk report separates misses from skips',async()=>{
  const blog = await loadModule('functions/blog/index.ts');
  const cache = await loadModule('functions/_lib/article-cache.ts');
  const rows = Array.from({length:100},(_,n)=>d1Row('article-'+n,{id:n+1}));
  const bg=makeWaitUntil();
  cacheStore.clear();
  for(const query of ['?page=4','?sort=old','?topic=meta-ads']){
    const response=await blog.onRequestGet({request:new Request(SITE+'/blog/'+query,{headers:{'User-Agent':'Googlebot'}}),
      env:articlesEnv(new FakeArticlesD1(rows)),params:{},waitUntil:bg.waitUntil,data:{},next:async()=>new Response('old')});
    await response.text();await bg.flush();
    if(query !== '?topic=meta-ads') assert.equal(response.headers.get('Cache-Control'),'no-store',query);
    assert.ok(!cacheStore.has(SITE+'/blog/'+query),query);
  }
  const targets=cache.buildSeoCacheTargets(SITE,Array.from({length:200},(_,n)=>'post-'+n));
  const r=await cache.invalidateSeoCaches(targets);
  assert.equal(r.targets.length,new Set(targets).size);assert.ok(r.skipped.length>500);
  assert.equal(r.successful.length+r.absent.length+r.failed.length,9);
  const fetchOriginal = globalThis.fetch; const lengths = [];
  globalThis.fetch = async (_url, init) => { lengths.push(JSON.parse(init.body).files.length); return Response.json({success:true}); };
  try {
    const result = await cache.purgeCloudflareEdgeCache({CF_ZONE_ID:'fake',CF_CACHE_PURGE_TOKEN:'fake'}, targets);
    assert.equal(result.ok,true); assert.equal(result.purged,targets.length); assert.equal(result.remaining,0);
    assert.ok(lengths.length <= 24 && lengths.every(n=>n<=30)); lengths.length = 0;
    const large=Array.from({length:1501},(_,i)=>SITE+'/blog/post-'+i);
    const capped = await cache.purgeCloudflareEdgeCache({CF_ZONE_ID:'fake',CF_CACHE_PURGE_TOKEN:'fake'},large);
    assert.equal(capped.ok,false); assert.equal(capped.purged,720); assert.equal(capped.remaining,781);
    assert.equal(lengths.length,24);
  } finally { globalThis.fetch=fetchOriginal; }
});

test('MP05: schedule compare-and-swap preserves changed dates; parked and over-capacity queue remains untouched',async()=>{
  const {sqlite,d1}=freshDatabase();
  try {
    const lib=await loadModule('functions/_lib/d1.ts');
    const auto=await loadModule('functions/_lib/editorial-autopilot.ts');
    const now='2025-01-01T00:00:00.000Z',old='2025-01-04T00:00:00.000Z',next='2025-01-08T00:00:00.000Z';
    sqlite.prepare("INSERT INTO articles(id,slug,title,date,description,content,published_at,status) VALUES(1,'scheduled','T','D','D','Body',?,'published')").run(old);
    const guard={slug:'scheduled',publishedAt:next,expectedStatus:'published',expectedPublishedAt:old};
    const passed=await lib.writeScheduleToD1(articlesEnv(d1),[guard],now,'never');assert.deepEqual(passed.scheduled,['scheduled']);
    const stale=await lib.writeScheduleToD1(articlesEnv(d1),[{...guard,publishedAt:'2025-01-11T00:00:00.000Z'}],now,'never');
    assert.deepEqual(stale.skipped,['scheduled']); assert.equal(sqlite.prepare('SELECT published_at FROM articles').get().published_at,next);
    // Calendar labels can straddle UTC midnight; eligibility follows the instant, not the ISO text sort.
    const offset='2025-01-01T01:00:00+05:00';
    sqlite.prepare('UPDATE articles SET published_at=? WHERE slug=?').run(offset,'scheduled');
    assert.deepEqual((await lib.writeScheduleToD1(articlesEnv(d1),[{...guard,expectedPublishedAt:offset}],now,'never')).skipped,['scheduled']);
    const late='2024-12-31T23:00:00-05:00';
    sqlite.prepare('UPDATE articles SET published_at=? WHERE slug=?').run(late,'scheduled');
    assert.deepEqual((await lib.writeScheduleToD1(articlesEnv(d1),[{...guard,expectedPublishedAt:late}],now,'never')).scheduled,['scheduled']);
    const queue=Array.from({length:1000},(_,n)=>({slug:'q-'+n,publishedAt:old,seoGatePass:true}));
    queue.push({slug:'parked-260',publishedAt:new Date(Date.parse(now)+260*86400000).toISOString(),seoGatePass:true});
    for(const mode of ['pause','steady','boost']){
      const plan=auto.buildAutopilotReschedulePlan(queue,mode,{...auto.defaultAutopilotSettings(),minPerDay:2,boostPerDay:4},Date.parse(now),()=>0.5);
      assert.equal(plan.capacityBlocked,true); assert.equal(plan.items.length,0);
      assert.equal(plan.unchangedSlugs.length,1000); assert.ok(!plan.unchangedSlugs.includes('parked-260'));
    }
  } finally { sqlite.close(); }
});

test('MP05-N07/08: last article reference is not missed and alt enrichment respects decorative/custom/foreign sources', async () => {
  const {sqlite,d1}=freshDatabase(), key='uploads/audit/last.webp';
  const q=sqlite.prepare("INSERT INTO articles(id,slug,title,date,description,content,status,image) VALUES(?,?,?,?,?,?,?,?)");
  sqlite.exec('BEGIN');
  for(let i=1;i<=1000;i++) q.run(i,'ref-'+i,'Reference '+i,'01.01.2020','desc',
    i===1000?`<p><img src="https://pub-0c68f065a6a3442c97a55535ba03e377.r2.dev/${key}"><img src="/api/media/${key}" alt=""><img src="/api/media/${key}" alt="Own"><img src="https://outside.invalid/api/media/${key}"></p>`:'<p>'+('x'.repeat(1000))+'</p>','published','/cover.webp');
  sqlite.exec('COMMIT');
  const bucket={list:async()=>({objects:[{key,size:27,uploaded:'2020-01-01',httpMetadata:{contentType:'image/webp'}}],truncated:false})};
  const env={...articlesEnv(d1),BUCKET:bucket};
  sqlite.prepare('INSERT INTO media_alt(object_key,alt) VALUES(?,?)').run(key,'Stored caption');
  try {
    const media=await loadModule('functions/api/admin/media.ts');
    const scope={env,params:{},data:{},waitUntil(){},next:async()=>new Response('')};
    const list=await media.onRequestGet({...scope,request:new Request(SITE+'/api/admin/media',{headers:{'X-Admin-Password':ADMIN_PASSWORD}})});
    const output=await list.json();assert.equal(list.status,200);assert.equal(output.usageChecked,true);
    assert.deepEqual(output.files[0].usage,['Reference 1000']);assert.equal(output.files[0].alt,'Stored caption');
    const api=await loadModule('functions/api/articles.ts');cacheStore.clear();
    const detail=await api.onRequestGet({...scope,request:new Request(SITE+'/api/articles?slug=ref-1000')});
    assert.equal(detail.status,200);assert.equal(detail.headers.get('Cache-Control'),'no-store');
    const {article}=await detail.json();const parsed=parseHTML(article.content).document;
    const imgs=[...parsed.querySelectorAll('img')];
    assert.deepEqual(imgs.map(el=>el.getAttribute('alt')),['Stored caption','','Own',null]);
    const remove=await media.onRequestPost({...scope,request:new Request(SITE+'/api/admin/media',{method:'POST',headers:{'X-Admin-Password':ADMIN_PASSWORD,'Content-Type':'application/json'},body:JSON.stringify({action:'delete',key})})});
    assert.equal(remove.status,409);assert.equal((await remove.json()).code,'MEDIA_IN_USE');
  }finally{sqlite.close();cacheStore.clear();}
});

test('MP05: only private bucket receives draft/future snapshots; media bucket receives published rows only',async()=>{
  const backend=await loadModule('functions/_lib/articles.ts');
  for(const binding of ['public','private','same-bucket']){
    const isPrivate=binding==='private';
    const bucket=new FakeBucket(), privateBucket=new FakeBucket(), bg=makeWaitUntil();
    const env={BUCKET:bucket,ADMIN_PASSWORD, ...(isPrivate?{PRIVATE_DOCUMENTS:privateBucket}:binding==='same-bucket'?{PRIVATE_DOCUMENTS:bucket}:{})};
    const rows=['live','draft','future'].map((slug,i)=>({id:i+1,slug,title:slug,category:'Blog',readTime:'1 min',
      date:'2020-01-01',description:'d',content:'content-'+slug,image:'/cover.webp',status:slug==='draft'?'draft':'published',
      publishedAt:slug==='future'?'2099-01-01T00:00:00.000Z':'2020-01-01T00:00:00.000Z'}));
    backend.scheduleD1ArticlesSnapshot(env,rows,bg.waitUntil);await bg.flush();
    const store=isPrivate?privateBucket:bucket;
    const saved=JSON.parse([...store.objects.values()][0]);
    assert.deepEqual(saved.articles.map(a=>a.slug),isPrivate?['live','draft','future']:['live']);
    if(isPrivate) assert.equal(bucket.objects.size,0);
  }
});

test('MP05 copy fixes retain authored FAQ, available cover artwork and unambiguous local seeds', async () => {
  const { supplementaryArticleFaq } = await import('../shared/article-faq.js');
  const { buildArticleMeta, renderArticleHtml } = await loadModule('functions/_lib/seo.ts');
  const faq = [{ question: 'Первый?', answer: 'Ответ один.' }, { question: 'Первый?', answer: 'Ответ подробнее.' }];
  const section = '<h2>Часто задаваемые вопросы (FAQ)</h2><p><strong>Первый?</strong><br>Ответ один.</p>';
  assert.deepEqual(supplementaryArticleFaq(section, faq), [faq[1]]);
  assert.deepEqual(supplementaryArticleFaq(section.replace('<p>', '<p hidden>'), faq), faq);
  assert.deepEqual(supplementaryArticleFaq(section.replace('Часто задаваемые вопросы (FAQ)', 'История'), faq), faq);
  const seed = JSON.parse(readFileSync('public/articles.seed.json', 'utf8')).articles;
  const redirects = readFileSync('public/_redirects', 'utf8');
  for (const [file, id] of [['mobile-app-user-acquisition', '74ea3b30f33e'], ['meta-ads-infobiz-funnel', '9f473aeeedb5']]) {
    const oldCover = '/images/articles/' + file + '.jpg';
    const article = seed.find((item) => item.image?.endsWith(oldCover));
    assert.ok(article, file);
    const target = '/images/articles/' + id + '-1200.webp';
    assert.equal(readFileSync('public' + target).subarray(8, 12).toString(), 'WEBP');
    assert.ok(redirects.includes(oldCover + ' ' + target + ' 301'));
    const html = renderArticleHtml(SITE, { ...article, faq, content: section });
    const { document } = parseHTML(html);
    assert.equal(document.querySelector('meta[property="og:image"]').getAttribute('content'), SITE + target);
    assert.equal(document.querySelector('article figure img').getAttribute('src'), SITE + target);
    assert.equal(document.querySelectorAll('article details').length, 1);
    assert.equal(document.querySelector('article details p').textContent, faq[1].answer);
    const schema = [...document.querySelectorAll('script[type="application/ld+json"]')].map((node) => JSON.parse(node.textContent));
    assert.equal(schema.find((item) => item['@type'] === 'FAQPage').mainEntity.length, 2);
    assert.deepEqual(schema.find((item) => item['@type'] === 'BlogPosting' || item['@type'] === 'Article').image, [SITE + target]);
    assert.equal(buildArticleMeta(SITE, article).image, SITE + target);
  }
  for (const article of seed) {
    assert.doesNotMatch(article.content || '', /\*\*(MER \(Marketing Efficiency Ratio\)|максимум 9 кампаний на одно приложение)\*\*/);
    assert.doesNotMatch(article.content || '', /trafik-dlya-premialnyh-nish-i-lyuks-segmenta-kak-poluchat-zayavki-s-chekom-ot-10000/);
  }
});

test('MP05 outage: public article snapshot survives unavailable counters without authorizing drafts or bypassing limits', async (t) => {
  let now = Date.parse('2026-12-24T07:04:05Z');
  t.mock.method(Date, 'now', () => now);
  const logError = console.error;
  t.mock.method(console, 'error', (...args) => {
    // Outage is deliberately injected. Don't dump the entire bundled test
    // module into stderr via the data URL stack trace.
    if (!String(args[0]).startsWith('[articles]')) logError(...args);
  });
  const api = await loadModule('functions/api/articles.ts');
  const backend = await loadModule('functions/_lib/articles.ts');
  const limiter = await loadModule('functions/_lib/article-rate-limit.ts');
  const originalCache = globalThis.caches, privateBucket = new FakeBucket(), bg = makeWaitUntil();
  const db = { prepare() { throw Error('D1 unavailable in synthetic fixture'); } };
  const env = { ...articlesEnv(db), PRIVATE_DOCUMENTS:privateBucket };
  const saved = ['live', 'draft', 'future'].map((slug, index) => ({
    id:index+1, slug, title:slug, category:'Blog', readTime:'1 min', date:'2020-01-01',
    description:'test', content:'body-'+slug, image:'/cover.webp', status:slug==='draft'?'draft':'published',
    publishedAt:slug==='future'?'2099-01-01T00:00:00.000Z':'2020-01-01T00:00:00.000Z',
  }));
  backend.scheduleD1ArticlesSnapshot(env,saved,bg.waitUntil); await bg.flush();
  const context = (query, override = {}) => ({
    request:new Request(SITE+'/api/articles?'+query,{headers:{'CF-Connecting-IP':'192.0.2.1'}}),
    env, data:{}, params:{}, waitUntil:bg.waitUntil, next:async()=>new Response('not an authoritative article'), ...override,
  });
  try {
    cacheStore.clear();
    const live = await api.onRequestGet(context('slug=live')); assert.equal(live.status,200);
    assert.equal((await live.json()).article.content,'body-live');
    await bg.flush();
    for(const slug of ['draft','future']){
      const hidden = await api.onRequestGet(context('slug='+slug)); assert.equal(hidden.status,404);
    }
    const published = await api.onRequestGet(context('cache=no-store'));
    assert.equal(published.status,200); assert.equal(published.headers.get('Cache-Control'),'no-store');
    assert.deepEqual((await published.json()).articles.map(a=>a.slug),['live']);

    // Shared Cache API still protects a new isolate if it is available.
    const sharedReq = new Request(SITE+'/api/articles?cache=no-store',{headers:{'CF-Connecting-IP':'192.0.2.77'}});
    for (let i=0;i<20;i++) assert.equal(await limiter.enforcePublicArticleReadLimit(sharedReq,'articles_uncached',env),null);
    const anotherIsolate = await loadModule('functions/_lib/article-rate-limit.ts');
    assert.equal((await anotherIsolate.enforcePublicArticleReadLimit(sharedReq,'articles_uncached',env)).status,429);
    assert.equal(await anotherIsolate.enforcePublicArticleReadLimit(sharedReq,'articles_detail',env),null);

    globalThis.caches={default:{async match(){throw Error('Cache unavailable')},async put(){throw Error('Cache unavailable')}}};
    const offline = await api.onRequestGet(context('cache=no-store&_=1&slug=live'));
    assert.equal(offline.status,200); assert.equal(offline.headers.get('Cache-Control'),'no-store');
    assert.equal((await offline.json()).article.content,'body-live');
    const lostAuthority = await api.onRequestGet(context('cache=no-store&slug=live',{env:{...env,PRIVATE_DOCUMENTS:undefined,BUCKET:undefined}}));
    assert.equal(lostAuthority.status,503);
    assert.doesNotMatch(await lostAuthority.text(), /body-live|body-draft|body-future/);
    const noBinding = await api.onRequestGet(context('cache=no-store&slug=live',{env:{...env,DB:undefined}}));
    assert.equal(noBinding.status,200);
    assert.equal((await noBinding.json()).article.content,'body-live');

    // New minute resets the bounded local window before the burst.
    now += 60_000;
    const req = new Request(SITE+'/api/articles?cache=no-store',{headers:{'CF-Connecting-IP':'192.0.2.17'}});
    const concurrent = await Promise.all(Array.from({length:25},()=>limiter.enforcePublicArticleReadLimit(req,'articles_uncached',env)));
    assert.equal(concurrent.filter(r=>r===null).length,20);
    assert.equal(concurrent.filter(r=>r?.status===429).length,5);
    assert.ok(concurrent.filter(Boolean).every(r=>r.headers.get('Retry-After')==='55'));
    const protectedResult=await limiter.enforcePublicArticleReadLimit(req,'admin',env);
    assert.equal(protectedResult.status,503);
    // Aggregate emergency budget covers draws from many distinct clients.
    const acrossClients = await Promise.all(Array.from({length:85},(_,i)=>limiter.enforcePublicArticleReadLimit(
      new Request(SITE+'/api/articles?cache=no-store',{headers:{'CF-Connecting-IP':'198.51.100.'+(i+1)}}),'articles_uncached',env)));
    assert.equal(acrossClients.filter(r=>r===null).length,80);
    assert.equal(acrossClients.filter(r=>r?.status===429).length,5);
    const detail = await Promise.all(Array.from({length:95},()=>limiter.enforcePublicArticleReadLimit(req,'articles_detail',env)));
    assert.equal(detail.filter(r=>r===null).length,90);
    assert.equal(detail.filter(r=>r?.status===429).length,5);
    now += 60_000;
    assert.equal(await limiter.enforcePublicArticleReadLimit(req,'articles_uncached',env),null);

    const {sqlite,d1}=freshDatabase();
    try {
      const healthyReq = new Request(SITE+'/api/articles?cache=no-store',{headers:{'CF-Connecting-IP':'192.0.2.200'}});
      const healthy = await Promise.all(Array.from({length:21},()=>limiter.enforcePublicArticleReadLimit(healthyReq,'articles_uncached',{DB:d1})));
      assert.equal(healthy.filter(r=>r===null).length,20);
      assert.equal(healthy.filter(r=>r?.status===429).length,1); // No emergency bypass on a real quota denial.
      const sessionLib = await loadModule('functions/_lib/admin-session.ts');
      const token = await sessionLib.createAdminSessionToken({...env,DB:d1});
      assert.ok(token);
      const signed = new Request(SITE+'/api/articles?_=1&cache=no-store&slug=live',
        {headers:{'Cookie':sessionLib.ADMIN_SESSION_COOKIE+'='+token,'CF-Connecting-IP':'192.0.2.33'}});
      // A valid signed token requiring revocation lookup is not trusted
      // during D1 outage; the route serves the ordinary public view only.
      const anonymous = await api.onRequestGet(context('unused',{request:signed}));
      assert.equal(anonymous.status,200); assert.equal((await anonymous.json()).article.content,'body-live');
      const rejectedAdmin = await sessionLib.hasValidAdminSession(signed,env).catch(()=>false);
      assert.equal(rejectedAdmin,false);
    } finally { sqlite.close(); }
  } finally { globalThis.caches=originalCache; cacheStore.clear(); }
});
