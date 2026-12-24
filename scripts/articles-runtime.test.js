import assert from 'node:assert/strict';
import { randomUUID, webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {securityStore,isSecurityQuery} from './test-helpers/security-store.js';
import { build } from 'esbuild';
import { parseHTML } from 'linkedom';

globalThis.crypto ??= webcrypto;

async function bundleTypeScript(path) {
  const result = await build({
    entryPoints: [path],
    bundle: true,
    format: 'esm',
    target: 'es2022',
    platform: 'node',
    write: false,
  });
  const code = `${result.outputFiles[0].text}\n//${randomUUID()}`;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

class FakeD1 {
  #security = securityStore();
  constructor(rows = []) {
    this.rows = rows;
    this.error = null;
    this.queries = [];
  }

  prepare(sql) {
    if (isSecurityQuery(sql)) return this.#security.prepare(sql);
    if (/PRAGMA table_info\(articles\)/i.test(sql)) {
      return {
        all: async () => ({
          results: Object.keys(this.rows[0] || d1Row('schema')).map((name) => ({ name })),
        }),
      };
    }

    assert.match(sql, /SELECT[\s\S]+FROM articles/i);
    const query = { sql, bindings: [] };
    this.queries.push(query);
    const statement = {
      bind: (...bindings) => {
        query.bindings = bindings;
        return statement;
      },
      all: async () => {
        if (this.error) throw this.error;
        if (!/\bWHERE\b/i.test(sql)) {
          const isSummaryQuery = /''\s+AS\s+content/i.test(sql);
          const schemaHasStatus = this.rows.length === 0
            || Object.prototype.hasOwnProperty.call(this.rows[0], 'status');
          if (isSummaryQuery && !schemaHasStatus && /faq_json\s*,\s*status\b/i.test(sql)) {
            throw new Error('D1_ERROR: no such column: status');
          }

          const rows = isSummaryQuery
            ? this.rows.map((row) => ({ ...row, content: '' }))
            : this.rows;
          if (/['"]published['"]\s+AS\s+status/i.test(sql)) {
            return { results: rows.map((row) => ({ ...row, status: 'published' })) };
          }
          return { results: rows };
        }

        const [slug, prefixStart] = query.bindings;
        const exactOnly = query.bindings.length === 1;
        return {
          results: this.rows.filter((row) => (
            row.slug === slug || (!exactOnly && row.slug.startsWith(String(prefixStart || '')))
          )),
        };
      },
    };
    return statement;
  }
}

class FakeBucket {
  constructor() {
    this.objects = new Map();
    this.etag = 0;
    /** Задержка записи по содержимому: так тест упорядочивает «запоздавшую» запись. */
    this.delayPut = null;
  }

  async put(key, value, options) {
    if (this.delayPut) await this.delayPut(String(value));
    const current = this.objects.get(key);
    const condition = options?.onlyIf;
    if (condition?.etagMatches !== undefined && current?.etag !== condition.etagMatches) return null;
    const etag = `e${++this.etag}`;
    this.objects.set(key, { value: String(value), options, etag });
    return { key, etag };
  }

  async head(key) {
    const stored = this.objects.get(key);
    return stored ? { key, etag: stored.etag, customMetadata: stored.options?.customMetadata || {} } : null;
  }

  async get(key) {
    const stored = this.objects.get(key);
    if (!stored) return null;
    const bytes = new TextEncoder().encode(stored.value);
    return {
      key,
      size: bytes.byteLength,
      uploaded: new Date(),
      arrayBuffer: async () => bytes.buffer,
    };
  }
}

function d1Row(slug, id = 1) {
  return {
    id,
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
  };
}

function seedArticle(slug, id = 1) {
  return {
    id,
    slug,
    title: `Seed ${slug}`,
    category: 'Blog',
    readTime: '5 min',
    date: '2026-08-09',
    description: `Description ${slug}`,
    content: `<p>${slug}</p>`,
    image: '/og-image-v2.jpg',
    status: 'published',
  };
}

function makeEnv({ db, bucket = new FakeBucket(), emergency = false } = {}) {
  return {
    DB: db,
    BUCKET: bucket,
    ADMIN_PASSWORD: 'runtime-article-test-secret-with-enough-entropy',
    SITE_URL: 'https://www.whalewzrd.com',
    USE_D1_ARTICLES: 'true',
    ALLOW_EMERGENCY_ARTICLE_SEED: emergency ? 'true' : 'false',
    JSONBIN_BIN_ID: 'must-not-be-read',
    JSONBIN_MASTER_KEY: 'must-not-be-read',
  };
}

function makeWaitUntil() {
  const pending = [];
  return {
    waitUntil: (promise) => pending.push(promise),
    flush: async () => {
      await Promise.all(pending.splice(0));
    },
    pending,
  };
}

function blockNetwork(t) {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input) => {
    calls.push(String(input));
    throw new Error('unexpected network access');
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  return calls;
}

class TestHTMLRewriter {
  constructor() {
    this.handlers = [];
  }

  on(selector, handlers) {
    this.handlers.push({ selector, handlers });
    return this;
  }

  transform(response) {
    const registeredHandlers = this.handlers;
    const body = new ReadableStream({
      async start(controller) {
        try {
          const source = await response.text();
          const { document } = parseHTML(source);

          for (const { selector, handlers } of registeredHandlers) {
            for (const node of document.querySelectorAll(selector)) {
              const element = {
                removeAttribute(name) { node.removeAttribute(name); return element; },
                setAttribute(name, value) {
                  node.setAttribute(name, value);
                  return element;
                },
                getAttribute(name) {
                  return node.getAttribute(name);
                },
                setInnerContent(content, options) {
                  if (options?.html) node.innerHTML = content;
                  else node.textContent = content;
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
                remove() {
                  node.remove();
                  return element;
                },
              };
              await handlers.element?.(element);
            }
          }

          const output = `<!doctype html>${document.documentElement.outerHTML}`;
          controller.enqueue(new TextEncoder().encode(output));
          controller.close();
        } catch (error) {
          controller.error(error);
        }
      },
    });

    return new Response(body, {
      status: response.status,
      headers: response.headers,
    });
  }
}

globalThis.HTMLRewriter = TestHTMLRewriter;

const {
  fetchArticleWithFallback,
  fetchArticleCandidatesWithFallback,
  fetchArticleSummariesWithFallback,
  fetchArticlesWithFallback,
  scheduleD1ArticlesSnapshot,
  shouldUseD1Articles,
} = await bundleTypeScript('functions/_lib/articles.ts');
const { createArticlePageHandler } = await bundleTypeScript('functions/_lib/article-page.ts');
const { onRequestGet: getPublicArticles } = await bundleTypeScript('functions/api/articles.ts');
const adminSession = await bundleTypeScript('functions/_lib/admin-session.ts');
const request = new Request('https://www.whalewzrd.com/api/articles');

function articleShell(seed = null, marker = 'article-shell') {
  const seedScript = seed === null
    ? ''
    : `<script type="application/json" id="ww-article-seed">${JSON.stringify(seed)}</script>`;
  return `<!doctype html><html><head>
    <title>Build-time title</title>
    <meta name="description" content="Build-time description">
    <meta name="robots" content="index, follow">
    <meta property="og:title" content="Build-time title">
    <meta property="og:description" content="Build-time description">
    <meta property="og:type" content="article">
    <meta property="og:url" content="https://www.whalewzrd.com/old">
    <meta property="og:image" content="/old.jpg">
    <meta name="twitter:title" content="Build-time title">
    <meta name="twitter:description" content="Build-time description">
    <meta name="twitter:image" content="/old.jpg">
    <meta name="twitter:url" content="https://www.whalewzrd.com/old">
    <link rel="canonical" href="https://www.whalewzrd.com/old">
    <link rel="alternate" hreflang="ru" href="https://www.whalewzrd.com/old">
    ${seedScript}
  </head><body><div id="root" data-marker="${marker}"></div></body></html>`;
}

function runArticleHandler({ slug, url, db, next }) {
  const handler = createArticlePageHandler('/blog');
  return handler({
    request: new Request(url, { headers: { 'user-agent': 'Mozilla/5.0 Test Browser' } }),
    params: { slug },
    env: makeEnv({ db }),
    next,
    waitUntil: () => {},
    data: {},
  });
}

test('successful empty D1 is authoritative and its snapshot does not resurrect a deleted article', { concurrency: false }, async (t) => {
  const networkCalls = blockNetwork(t);
  const db = new FakeD1([d1Row('to-delete')]);
  const bucket = new FakeBucket();
  const env = makeEnv({ db, bucket });

  const firstBackground = makeWaitUntil();
  const first = await fetchArticlesWithFallback(env, request, firstBackground.waitUntil);
  assert.deepEqual(first.map((article) => article.slug), ['to-delete']);
  assert.equal(firstBackground.pending.length, 1, 'snapshot write must be scheduled, not awaited by the response');
  await firstBackground.flush();

  db.rows = [];
  const deletionBackground = makeWaitUntil();
  assert.deepEqual(await fetchArticlesWithFallback(env, request, deletionBackground.waitUntil), []);
  await deletionBackground.flush();

  db.error = new Error('D1 outage');
  assert.deepEqual(await fetchArticlesWithFallback(env, request), []);
  assert.equal(networkCalls.length, 0);
});

test('D1 outage reads the last successful D1 snapshot from a system R2 key', { concurrency: false }, async (t) => {
  const networkCalls = blockNetwork(t);
  const db = new FakeD1([d1Row('last-known-good')]);
  const bucket = new FakeBucket();
  const env = makeEnv({ db, bucket });
  const background = makeWaitUntil();

  await fetchArticlesWithFallback(env, request, background.waitUntil);
  await background.flush();
  assert.equal(bucket.objects.size, 1);
  const [snapshotKey] = bucket.objects.keys();
  assert.match(snapshotKey, /^_system\/article-snapshots\/[a-f0-9]{64}\.json$/);
  assert.equal(snapshotKey.startsWith('uploads/'), false);

  db.error = new Error('D1 outage');
  const recovered = await fetchArticlesWithFallback(env, request);
  assert.deepEqual(recovered.map((article) => article.slug), ['last-known-good']);
  assert.equal(networkCalls.length, 0);
});

test('D1 mode with no binding or snapshot never reads JSONBin and fails closed', { concurrency: false }, async (t) => {
  const networkCalls = blockNetwork(t);
  const env = makeEnv();

  assert.equal(shouldUseD1Articles(env), true);
  await assert.rejects(
    fetchArticlesWithFallback(env, request),
    /D1 articles are unavailable and no last-known-good D1 snapshot can be read/,
  );
  assert.equal(networkCalls.length, 0);
});

test('a corrupt R2 snapshot is rejected instead of becoming canonical or reaching JSONBin', { concurrency: false }, async (t) => {
  const networkCalls = blockNetwork(t);
  const db = new FakeD1([d1Row('before-corruption')]);
  const bucket = new FakeBucket();
  const env = makeEnv({ db, bucket });
  const background = makeWaitUntil();

  await fetchArticlesWithFallback(env, request, background.waitUntil);
  await background.flush();
  const [snapshotKey] = bucket.objects.keys();
  bucket.objects.set(snapshotKey, { value: '{not-valid-json', options: {} });
  db.error = new Error('D1 outage');

  await assert.rejects(fetchArticlesWithFallback(env, request), /D1 articles are unavailable/);
  assert.equal(networkCalls.length, 0);
});

test('the static seed is read only with explicit emergency opt-in', { concurrency: false }, async (t) => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    if (url === 'https://www.whalewzrd.com/articles.seed.json') {
      return Response.json({ articles: [seedArticle('emergency-seed')] });
    }
    throw new Error(`unexpected URL: ${url}`);
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const db = new FakeD1();
  db.error = new Error('D1 outage');
  const recovered = await fetchArticlesWithFallback(makeEnv({ db, emergency: true }), request);

  assert.deepEqual(recovered.map((article) => article.slug), ['emergency-seed']);
  assert.deepEqual(calls, ['https://www.whalewzrd.com/articles.seed.json']);
  assert.equal(calls.some((url) => url.includes('jsonbin')), false);
});

test('article route reads only exact and legacy-prefix D1 candidates without replacing the R2 snapshot', { concurrency: false }, async (t) => {
  const networkCalls = blockNetwork(t);
  const db = new FakeD1([
    d1Row('exact-slug', 1),
    d1Row('exact-slug-expanded', 2),
    d1Row('unrelated-article', 3),
  ]);
  const bucket = new FakeBucket();
  const env = makeEnv({ db, bucket });

  const resolved = await fetchArticleCandidatesWithFallback(env, request, 'exact-slug');

  assert.deepEqual(resolved.map((article) => article.slug), ['exact-slug', 'exact-slug-expanded']);
  assert.equal(db.queries.length, 1);
  assert.match(db.queries[0].sql, /\bWHERE\b/i, 'article request must not select the whole table');
  assert.deepEqual(db.queries[0].bindings, ['exact-slug', 'exact-slug-', 'exact-slug.']);
  assert.equal(bucket.objects.size, 0, 'a partial route read must never overwrite the full R2 snapshot');
  assert.equal(networkCalls.length, 0);
});

test('public article detail reads only the exact D1 row and never replaces the R2 snapshot', { concurrency: false }, async (t) => {
  const networkCalls = blockNetwork(t);
  const db = new FakeD1([
    d1Row('exact-slug', 1),
    d1Row('exact-slug-expanded', 2),
    d1Row('unrelated-article', 3),
  ]);
  const bucket = new FakeBucket();
  const env = makeEnv({ db, bucket });

  const resolved = await fetchArticleWithFallback(env, request, 'exact-slug');

  assert.equal(resolved?.slug, 'exact-slug');
  assert.equal(db.queries.length, 1);
  assert.match(db.queries[0].sql, /WHERE\s+slug\s*=\s*\?/i);
  assert.match(db.queries[0].sql, /LIMIT\s+1/i);
  assert.deepEqual(db.queries[0].bindings, ['exact-slug']);
  assert.equal(bucket.objects.size, 0, 'an exact detail read must never overwrite the full R2 snapshot');
  assert.equal(networkCalls.length, 0);
});

test('public detail API does not turn a shortened slug into a prefix match', { concurrency: false }, async (t) => {
  const networkCalls = blockNetwork(t);
  const db = new FakeD1([d1Row('short-expanded', 1)]);
  const bucket = new FakeBucket();
  const response = await getPublicArticles({
    request: new Request('https://www.whalewzrd.com/api/articles?slug=short&_=test'),
    env: makeEnv({ db, bucket }),
    waitUntil: () => {},
    params: {},
    data: {},
    next: async () => { throw new Error('public API must not request a page asset'); },
    functionPath: '/api/articles',
  });

  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: 'Article not found' });
  assert.equal(db.queries.length, 1);
  assert.deepEqual(db.queries[0].bindings, ['short']);
  assert.equal(bucket.objects.size, 0);
  assert.equal(networkCalls.length, 0);
});

test('public API shares canonical cache entries despite ignored query parameters', { concurrency: false }, async (t) => {
  blockNetwork(t);
  const originalCaches = globalThis.caches;
  const matches = [];
  const writes = [];
  const entries = new Map();
  globalThis.caches = { default: {
    match: async (key) => {
      matches.push(key.url);
      return entries.get(key.url)?.clone();
    },
    put: async (key, response) => {
      writes.push(key.url);
      entries.set(key.url, response.clone());
    },
  } };
  t.after(() => { globalThis.caches = originalCaches; });
  const db = new FakeD1([d1Row('cached-article')]);
  const background = makeWaitUntil();
  const env = makeEnv({ db });
  const origin = 'https://www.whalewzrd.com';
  const read = async (query) => {
    const response = await getPublicArticles({
      request: new Request(`${origin}/api/articles${query}`),
      env,
      waitUntil: background.waitUntil,
    });
    assert.equal(response.status, 200);
    await background.flush();
    return response.json();
  };

  const first = await read('?view=summary&_=1&utm_source=test');
  const second = await read('?_=2&view=summary');
  assert.deepEqual(second, first);
  assert.equal(first.articles[0]._summary, true);
  assert.equal(db.queries.length, 1, 'ignored parameters must not force another D1 read');
  assert.deepEqual(matches, Array(2).fill(`${origin}/api/articles?view=summary`));
  assert.deepEqual(writes, [`${origin}/api/articles?view=summary`]);

  const detail = await read('?view=summary&slug=cached-article&_=3');
  const sameDetail = await read('?slug=cached-article&utm_campaign=another');
  assert.deepEqual(sameDetail, detail);
  assert.equal(detail.article.content, '<p>cached-article</p>');
  assert.equal(db.queries.length, 2, 'detail view ignores summary and reuses its canonical entry');
  assert.equal(writes.at(-1), `${origin}/api/articles?slug=cached-article`);
});

test('fresh build and authenticated admin API reads remain private from intermediary caches', { concurrency: false }, async (t) => {
  blockNetwork(t);
  const originalCaches = globalThis.caches;
  globalThis.caches = { default: {
    match: async () => { assert.fail('fresh reads must skip Cache API lookup'); },
    put: async () => { assert.fail('fresh reads must skip Cache API writes'); },
  } };
  t.after(() => { globalThis.caches = originalCaches; });
  const env = makeEnv({ db: new FakeD1([d1Row('fresh-article')]) });
  const background = makeWaitUntil();
  // Обход кэша `?_=` — только по сессии админки (CL-16), а не по паролю в заголовке.
  const sessionCookie = `${adminSession.ADMIN_SESSION_COOKIE}=${await adminSession.createAdminSessionToken(env)}`;
  for (const query of ['?cache=no-store', '?cache=no-store&slug=fresh-article', '?_=refresh']) {
    const response = await getPublicArticles({
      request: new Request(`https://www.whalewzrd.com/api/articles${query}`, {
        headers: { Cookie: sessionCookie },
      }),
      env,
      waitUntil: background.waitUntil,
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    await background.flush();
  }
});

test('an empty exact detail query is authoritative and does not revive a prefix or snapshot match', { concurrency: false }, async (t) => {
  const networkCalls = blockNetwork(t);
  const db = new FakeD1([
    d1Row('short-expanded', 1),
    d1Row('saved-exact', 2),
  ]);
  const bucket = new FakeBucket();
  const env = makeEnv({ db, bucket });
  const background = makeWaitUntil();

  await fetchArticlesWithFallback(env, request, background.waitUntil);
  await background.flush();
  assert.equal(bucket.objects.size, 1, 'test setup must create a full snapshot');

  db.rows = [d1Row('short-expanded', 1)];
  const resolved = await fetchArticleWithFallback(env, request, 'short');

  assert.equal(resolved, null);
  assert.deepEqual(db.queries.at(-1).bindings, ['short']);
  assert.equal(bucket.objects.size, 1);
  assert.equal(networkCalls.length, 0);
});

test('exact detail fallback reads only the exact slug from the last good snapshot', { concurrency: false }, async (t) => {
  const networkCalls = blockNetwork(t);
  const db = new FakeD1([d1Row('short-expanded', 1)]);
  const bucket = new FakeBucket();
  const env = makeEnv({ db, bucket });
  const background = makeWaitUntil();

  await fetchArticlesWithFallback(env, request, background.waitUntil);
  await background.flush();
  db.error = new Error('D1 outage');

  assert.equal(await fetchArticleWithFallback(env, request, 'short'), null);
  assert.equal((await fetchArticleWithFallback(env, request, 'short-expanded'))?.slug, 'short-expanded');
  assert.equal(bucket.objects.size, 1);
  assert.equal(networkCalls.length, 0);
});

test('public summaries treat pre-0006 article rows without status as published', { concurrency: false }, async () => {
  const { fetchArticleSummariesFromD1 } = await bundleTypeScript('functions/_lib/d1.ts');
  const legacyRow = d1Row('legacy-published');
  delete legacyRow.status;
  delete legacyRow.case_data_json;
  const db = new FakeD1([legacyRow]);

  const summaries = await fetchArticleSummariesFromD1({ DB: db });

  assert.equal(summaries.length, 1);
  assert.equal(summaries[0].slug, 'legacy-published');
  assert.equal(summaries[0].status, 'published');
  assert.equal(summaries[0].content, '');
  assert.match(db.queries[0].sql, /['"]published['"]\s+AS\s+status/i);
  assert.doesNotMatch(db.queries[0].sql, /faq_json\s*,\s*status\b/i);
});

test('public article summaries omit D1 content without overwriting the full R2 snapshot', { concurrency: false }, async (t) => {
  const networkCalls = blockNetwork(t);
  const db = new FakeD1([d1Row('summary-only')]);
  const bucket = new FakeBucket();
  const env = makeEnv({ db, bucket });

  const summaries = await fetchArticleSummariesWithFallback(env, request);

  assert.equal(summaries.length, 1);
  assert.equal(summaries[0].slug, 'summary-only');
  assert.equal(summaries[0].content, '');
  const select = db.queries.find((query) => /FROM articles/i.test(query.sql));
  assert.ok(select, 'summary read must execute a D1 SELECT');
  assert.match(select.sql, /''\s+AS\s+content/i);
  assert.doesNotMatch(select.sql, /SELECT\s+\*/i);
  assert.equal(bucket.objects.size, 0, 'a summary read must never replace the full snapshot');
  assert.equal(networkCalls.length, 0);
});

test('an empty article-candidate query is authoritative and does not resurrect an R2 match', { concurrency: false }, async (t) => {
  const networkCalls = blockNetwork(t);
  const db = new FakeD1([d1Row('deleted-slug')]);
  const bucket = new FakeBucket();
  const env = makeEnv({ db, bucket });
  const background = makeWaitUntil();

  await fetchArticlesWithFallback(env, request, background.waitUntil);
  await background.flush();
  assert.equal(bucket.objects.size, 1, 'test setup must create a last-known-good snapshot');

  db.rows = [];
  const resolved = await fetchArticleCandidatesWithFallback(env, request, 'deleted-slug');
  assert.deepEqual(resolved, []);
  assert.equal(bucket.objects.size, 1);
  assert.equal(networkCalls.length, 0);
});

test('article-candidate read falls back to the matching part of R2 only after a D1 error', { concurrency: false }, async (t) => {
  const networkCalls = blockNetwork(t);
  const db = new FakeD1([
    d1Row('wanted-slug', 1),
    d1Row('wanted-slug-expanded', 2),
    d1Row('unrelated-article', 3),
  ]);
  const bucket = new FakeBucket();
  const env = makeEnv({ db, bucket });
  const background = makeWaitUntil();

  await fetchArticlesWithFallback(env, request, background.waitUntil);
  await background.flush();
  db.error = new Error('D1 outage');

  const resolved = await fetchArticleCandidatesWithFallback(env, request, 'wanted-slug');
  assert.deepEqual(resolved.map((article) => article.slug), ['wanted-slug', 'wanted-slug-expanded']);
  assert.equal(networkCalls.length, 0);
});

test('human article HTML replaces a stale build seed with one safely serialized live article', { concurrency: false }, async () => {
  const liveRow = d1Row('live-article');
  liveRow.content = '<p>Live</p></script><script id="injected">owned</script>\u2028';
  liveRow.image = '/new-cover.webp';
  const db = new FakeD1([liveRow, d1Row('unrelated-article', 2)]);
  const staleSeed = seedArticle('stale-build-article');
  const shell = articleShell(staleSeed).replace('</head>', `
    <link rel="preload" as="image" href="/old-480.webp" data-ww-article-cover="/old-cover.webp">
    <link rel="preload" as="image" href="/new-480.webp" data-ww-article-cover="/new-cover.webp">
    <link rel="preload" as="image" href="/unrelated.webp">
  </head>`);

  const response = await runArticleHandler({
    slug: 'live-article',
    url: 'https://www.whalewzrd.com/blog/live-article',
    db,
    next: async () => new Response(shell, {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    }),
  });
  const html = await response.text();
  const { document } = parseHTML(html);
  const seeds = document.querySelectorAll('#ww-article-seed');

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(seeds.length, 1, 'the stale static seed must be removed, not duplicated');
  assert.equal(document.querySelector('#injected'), null, 'article JSON must not break out of its script element');
  assert.equal(JSON.parse(seeds[0].textContent).slug, 'live-article');
  assert.equal(JSON.parse(seeds[0].textContent).content, liveRow.content);
  assert.equal(document.querySelector('link[href="/old-480.webp"]'), null);
  assert.ok(document.querySelector('link[href="/new-480.webp"]'));
  assert.ok(document.querySelector('link[href="/unrelated.webp"]'));
  assert.match(html, /\\u003c\/script\\u003e/, 'markup-significant JSON characters must stay escaped');
  assert.match(db.queries[0].sql, /\bWHERE\b/i, 'human article HTML must use a targeted D1 query');
});

test('a live article without a generated directory keeps the neutral section shell and its BlogPage preload', { concurrency: false }, async () => {
  const db = new FakeD1([d1Row('just-published')]);
  const requestedAssets = [];
  const sectionHead = `
    <link rel="modulepreload" href="/assets/BlogPage-test.js">
    <link rel="stylesheet" href="/assets/BlogPage-test.css">
    <script id="ld-organization" type="application/ld+json">{"@type":"Organization","name":"Whale Wizard"}</script>
    <script id="ld-breadcrumbs" type="application/ld+json">{"@type":"BreadcrumbList","name":"Blog index"}</script>
  `;
  const homeHead = `
    <link rel="modulepreload" href="/assets/Home-test.js">
    <link rel="preload" as="image" href="/images/hero-portrait.jpg" fetchpriority="high">
  `;
  const response = await runArticleHandler({
    slug: 'just-published',
    url: 'https://www.whalewzrd.com/blog/just-published',
    db,
    next: async (asset) => {
      const pathname = new URL(asset.url).pathname;
      requestedAssets.push(pathname);
      if (pathname === '/blog/just-published/index.html') {
        return new Response(articleShell(null, '404-shell'), {
          status: 404,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      }
      if (pathname === '/blog/index.html') {
        return new Response(
          articleShell(null, 'section-shell').replace('</head>', `${sectionHead}</head>`),
          {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' },
          },
        );
      }
      return new Response(articleShell(null, 'root-shell').replace('</head>', `${homeHead}</head>`), {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
    },
  });
  const html = await response.text();
  const { document } = parseHTML(html);

  assert.equal(response.status, 200);
  assert.deepEqual(requestedAssets, ['/blog/just-published/index.html', '/blog/index.html']);
  assert.ok(document.querySelector('#root'));
  assert.equal(document.querySelector('#root').textContent, '');
  assert.equal(document.querySelector('[data-marker="section-shell"]'), null);
  assert.equal(document.querySelector('[data-marker="root-shell"]'), null);
  assert.equal(document.querySelector('[data-marker="404-shell"]'), null);
  assert.ok(document.querySelector('link[href="/assets/BlogPage-test.js"]'));
  assert.ok(document.querySelector('link[href="/assets/BlogPage-test.css"]'));
  assert.equal(document.querySelector('link[href="/assets/Home-test.js"]'), null);
  assert.equal(document.querySelector('link[href="/images/hero-portrait.jpg"]'), null);
  // Strip the catalog's breadcrumb, then render one authoritative breadcrumb for the article.
  // Compare scalar values: printing an entire DOM node on failure can exhaust memory in Node.
  assert.equal(document.querySelectorAll('#ld-breadcrumbs').length, 1);
  const crumbs = JSON.parse(document.querySelector('#ld-breadcrumbs').textContent);
  assert.equal(crumbs['@type'], 'BreadcrumbList');
  assert.equal(crumbs.itemListElement.at(-1).item, 'https://www.whalewzrd.com/blog/just-published');
  assert.equal(crumbs.itemListElement.at(-1).name, 'Title just-published');
  assert.ok(!Array.from(document.querySelectorAll('script[type="application/ld+json"]')).some(node => node.textContent.includes('Blog index')));
  assert.ok(document.querySelector('#ld-organization'), 'global organization schema must remain');
  assert.equal(document.title, 'Title just-published — Blog | Whale Wizard');
  assert.equal(document.querySelector('link[rel="canonical"]').getAttribute('href'), 'https://www.whalewzrd.com/blog/just-published');
  assert.equal(document.querySelector('meta[name="description"]').getAttribute('content'), 'Description just-published');
  assert.equal(JSON.parse(document.querySelector('#ww-article-seed').textContent).slug, 'just-published');
});

test('article canonical redirects preserve the original query string', { concurrency: false }, async () => {
  const db = new FakeD1([d1Row('short-full-slug')]);

  const trailing = await runArticleHandler({
    slug: 'short-full-slug',
    url: 'https://www.whalewzrd.com/blog/short-full-slug/?utm_source=meta&gclid=a%2Bb',
    db,
    next: async () => { throw new Error('redirect must not request an asset'); },
  });
  assert.equal(trailing.status, 301);
  assert.equal(
    trailing.headers.get('location'),
    'https://www.whalewzrd.com/blog/short-full-slug?utm_source=meta&gclid=a%2Bb',
  );

  const prefix = await runArticleHandler({
    slug: 'short',
    url: 'https://www.whalewzrd.com/blog/short?utm_campaign=launch&fbclid=abc',
    db,
    next: async () => { throw new Error('redirect must not request an asset'); },
  });
  assert.equal(prefix.status, 301);
  assert.equal(
    prefix.headers.get('location'),
    'https://www.whalewzrd.com/blog/short-full-slug?utm_campaign=launch&fbclid=abc',
  );
});

test('article HTML preserves asset errors and never turns a broken build into a 200', { concurrency: false }, async () => {
  for (const status of [500, 503]) {
    const response = await runArticleHandler({
      slug: 'available-in-cms',
      url: 'https://www.whalewzrd.com/blog/available-in-cms',
      db: new FakeD1([d1Row('available-in-cms')]),
      next: async () => new Response('<html><body>Asset service unavailable</body></html>', {
        status, headers: { 'content-type': 'text/html' },
      }),
    });
    assert.equal(response.status, status);
    assert.doesNotMatch(await response.text(), /ww-article-seed/);
  }
});

test('a known CMS article with missing article and section assets reports a temporary failure', { concurrency: false }, async () => {
  const response = await runArticleHandler({
    slug: 'available-in-cms',
    url: 'https://www.whalewzrd.com/blog/available-in-cms',
    db: new FakeD1([d1Row('available-in-cms')]),
    next: async () => new Response('<html><body>Missing asset</body></html>', {
      status: 404, headers: { 'content-type': 'text/html' },
    }),
  });
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal(response.headers.get('Retry-After'), '60');
  assert.doesNotMatch(await response.text(), /ww-article-seed/);
});

test('wrong MIME on an article or fallback shell is temporary failure, never false 404 or successful text', { concurrency: false }, async () => {
  for (const articleMissing of [false, true]) {
    const response = await runArticleHandler({
      slug: 'available-in-cms',
      url: 'https://www.whalewzrd.com/blog/available-in-cms',
      db: new FakeD1([d1Row('available-in-cms')]),
      next: async (asset) => new Response('Invalid build asset', {
        status: articleMissing && new URL(asset.url).pathname.includes('/available-in-cms/') ? 404 : 200,
        headers: { 'content-type': 'text/plain' },
      }),
    });
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.equal(response.headers.get('Retry-After'), '60');
  }
});

test('bot article read survives Cache API outages and caches only the canonical URL', { concurrency: false }, async (t) => {
  blockNetwork(t);
  const originalCaches = globalThis.caches;
  const cacheKeys = [];
  globalThis.caches = { default: {
    match: async (key) => { cacheKeys.push(key.url); throw new Error('cache unavailable'); },
    put: async (key) => { cacheKeys.push(key.url); throw new Error('cache unavailable'); },
  } };
  t.after(() => { globalThis.caches = originalCaches; });
  const background = makeWaitUntil();
  const response = await createArticlePageHandler('/blog')({
    request: new Request('https://www.whalewzrd.com/blog/live-article?utm_source=search', {
      headers: { 'User-Agent': 'Googlebot' },
    }),
    params: { slug: 'live-article' },
    env: makeEnv({ db: new FakeD1([d1Row('live-article')]) }),
    next: async () => { throw new Error('bot HTML must come from the live article'); },
    waitUntil: background.waitUntil,
  });
  assert.equal(response.status, 200);
  assert.match(await response.text(), /<p>live-article<\/p>/);
  await background.flush();
  assert.deepEqual(cacheKeys.filter(key => new URL(key).hostname === 'www.whalewzrd.com'), Array(2).fill('https://www.whalewzrd.com/blog/live-article'));
});

test('дата публикации из админки применяется, а нетронутая сохраняется', async () => {
  const { applyFreshnessMetadata } = await bundleTypeScript('functions/_lib/jsonbin.ts');

  const previous = [{
    slug: 'post',
    title: 'Статья',
    publishedAt: '2026-01-10T00:00:00.000Z',
    updatedAt: '2026-05-01T00:00:00.000Z',
  }];

  // 1. Владелец задал новую дату — она обязана победить.
  // Раньше выигрывала сохранённая, и отложенная публикация не работала:
  // поле в редакторе есть, подпись «запланирована на …» есть, а дата
  // молча откатывалась на прежнюю.
  const [rescheduled] = applyFreshnessMetadata(
    [{ slug: 'post', title: 'Статья', publishedAt: '2026-09-01T09:00:00.000Z' }],
    previous,
  );
  assert.equal(
    rescheduled.publishedAt,
    '2026-09-01T09:00:00.000Z',
    'введённая дата публикации должна сохраняться',
  );

  // 2. Дату не трогали — остаётся прежняя, а не сегодняшняя.
  const [untouched] = applyFreshnessMetadata(
    [{ slug: 'post', title: 'Статья', publishedAt: undefined }],
    previous,
  );
  assert.equal(
    untouched.publishedAt,
    '2026-01-10T00:00:00.000Z',
    'без новой даты должна остаться прежняя',
  );

  // 3. Пустая строка из редактора — это тоже «не трогали».
  const [cleared] = applyFreshnessMetadata(
    [{ slug: 'post', title: 'Статья', publishedAt: '' }],
    previous,
  );
  assert.equal(cleared.publishedAt, '2026-01-10T00:00:00.000Z');

  // 4. У старой статьи без даты публикации она по-прежнему выводится
  //    из времени правки, а не прыгает на сегодня.
  const [legacy] = applyFreshnessMetadata(
    [{ slug: 'post', title: 'Статья' }],
    [{ slug: 'post', title: 'Статья', updatedAt: '2026-05-01T00:00:00.000Z' }],
  );
  assert.equal(legacy.publishedAt, '2026-05-01T00:00:00.000Z');
});

test('SQL сохранения статей не блокирует новую дату публикации', async () => {
  const source = readFileSync('functions/_lib/d1.ts', 'utf8');
  assert.match(
    source,
    /published_at = COALESCE\(excluded\.published_at, articles\.published_at\)/,
    'входящая дата должна побеждать сохранённую, а NULL — не обнулять её',
  );
  assert.doesNotMatch(
    source,
    /COALESCE\(articles\.published_at, excluded\.published_at\)/,
    'прежний порядок COALESCE отменял правку даты публикации',
  );
});

/** Полноценная статья в форме, как её пишет снимок. */
function snapshotArticle(slug, id) {
  return {
    id, slug, title: `Title ${slug}`, category: 'Blog', readTime: '5 min', date: '2026-08-09',
    description: `Description ${slug}`, content: `<p>${slug}</p>`, image: '/og-image-v2.jpg',
    publishedAt: '2026-08-09T10:00:00.000Z', updatedAt: '2026-08-09T10:00:00.000Z', status: 'published',
  };
}

test('DA-43: a delayed older snapshot never overwrites a newer one, so a deleted article stays deleted', { concurrency: false }, async (t) => {
  blockNetwork(t);
  const bucket = new FakeBucket();
  const env = makeEnv({ db: new FakeD1([d1Row('kept', 1)]), bucket });
  let releaseOld;
  const oldHeld = new Promise((resolve) => { releaseOld = resolve; });
  // Старый снимок (ещё со статьёй, которую потом удалили) задерживается на записи.
  bucket.delayPut = async (value) => { if (value.includes('"removed"')) await oldHeld; };
  const pending = [];
  const waitUntil = (promise) => pending.push(promise);
  // На сайте снимок уже существует: гонка идёт за перезапись прежнего.
  const initial = [];
  scheduleD1ArticlesSnapshot(env, [snapshotArticle('kept', 1), snapshotArticle('removed', 2), snapshotArticle('older', 3)], (promise) => initial.push(promise));
  bucket.delayPut = null;
  await Promise.all(initial);
  bucket.delayPut = async (value) => { if (value.includes('"removed"')) await oldHeld; };
  await new Promise((resolve) => setTimeout(resolve, 2));

  scheduleD1ArticlesSnapshot(env, [snapshotArticle('kept', 1), snapshotArticle('removed', 2)], waitUntil);
  await new Promise((resolve) => setTimeout(resolve, 5));
  scheduleD1ArticlesSnapshot(env, [snapshotArticle('kept', 1)], waitUntil);
  await new Promise((resolve) => setTimeout(resolve, 20));
  releaseOld();
  await Promise.allSettled(pending);

  const [stored] = [...bucket.objects.values()];
  const snapshot = JSON.parse(stored.value);
  assert.deepEqual(snapshot.articles.map((article) => article.slug), ['kept'], 'the newer snapshot without the deleted article wins');

  // База недоступна — сайт читает снимок, и удалённой статьи там нет.
  const failingDb = { prepare: () => ({ bind() { return this; }, all: async () => { throw new Error('D1 down'); }, first: async () => { throw new Error('D1 down'); } }) };
  const fallback = await fetchArticlesWithFallback({ ...env, DB: failingDb }, request);
  assert.deepEqual(fallback.map((article) => article.slug), ['kept']);
});

test('G-28: смена ADMIN_PASSWORD и ротация D1_SNAPSHOT_KEY_SECRET сохраняют доступность R2-снимка статей', { concurrency: false }, async (t) => {
  blockNetwork(t);
  const bucket = new FakeBucket();
  const failingDb = {
    prepare: () => ({
      bind() { return this; },
      all: async () => { throw new Error('D1 down'); },
      first: async () => { throw new Error('D1 down'); },
    }),
  };

  // 1. Старый снимок был записан по старому ADMIN_PASSWORD (без выделенного ключа).
  const initialEnv = makeEnv({ db: new FakeD1([d1Row('kept', 1)]), bucket });
  const initialWait = [];
  scheduleD1ArticlesSnapshot(initialEnv, [snapshotArticle('kept', 1)], (p) => initialWait.push(p));
  await Promise.all(initialWait);

  // Владелец перешёл на выделенный D1_SNAPSHOT_KEY_SECRET + сменил ADMIN_PASSWORD, оставив _PREVIOUS.
  const migratedFallback = await fetchArticlesWithFallback(
    {
      ...initialEnv,
      DB: failingDb,
      ADMIN_PASSWORD: 'new-password',
      D1_SNAPSHOT_KEY_SECRET: 'snap-secret-v2',
      D1_SNAPSHOT_KEY_SECRET_PREVIOUS: initialEnv.ADMIN_PASSWORD,
    },
    new Request('https://www.whalewzrd.com/api/articles'),
  );
  assert.deepEqual(migratedFallback.map((a) => a.slug), ['kept']);

  // 2. Новый снимок записывается уже под snap-secret-v2 и переживает следующую ротацию через _PREVIOUS.
  const pending = [];
  scheduleD1ArticlesSnapshot(
    { ...initialEnv, ADMIN_PASSWORD: 'new-password', D1_SNAPSHOT_KEY_SECRET: 'snap-secret-v2' },
    [snapshotArticle('v2-article', 2)],
    (p) => pending.push(p),
  );
  await Promise.all(pending);

  const rotatedV3Fallback = await fetchArticlesWithFallback(
    {
      ...initialEnv,
      DB: failingDb,
      ADMIN_PASSWORD: 'newer-password',
      D1_SNAPSHOT_KEY_SECRET: 'snap-secret-v3',
      D1_SNAPSHOT_KEY_SECRET_PREVIOUS: 'snap-secret-v2',
    },
    new Request('https://www.whalewzrd.com/api/articles'),
  );
  assert.deepEqual(rotatedV3Fallback.map((a) => a.slug), ['v2-article']);
});
