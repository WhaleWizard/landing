/**
 * Кэш готовых страниц в дата-центре (functions/_middleware.ts, staticPage).
 *
 * Страницы со сборки шли через воркер при каждом заходе: TTFB 0,2–0,45 с из
 * Ташкента. Теперь ответ 200 статики минуту лежит в Cache API. Проверяется то,
 * что сломалось бы молча: второй запрос не ходит на диск Pages, ?utm не плодит
 * копий, браузер по-прежнему получает «всегда спроси сервер», а ответы
 * Functions (статьи, 404, бот-версии с Vary) в кэш не попадают. Cache API —
 * поддельный, в памяти; middleware настоящий.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { build } from 'esbuild';

const store = new Map();
globalThis.caches = { default: {
  match: async (req) => store.get(req.url) ? store.get(req.url).clone() : undefined,
  put: async (req, res) => { store.set(req.url, res); },
  delete: async (req) => store.delete(req.url),
} };

const result = await build({ entryPoints: ['functions/_middleware.ts'], bundle: true, format: 'esm', platform: 'node', write: false, target: 'es2022' });
const mod = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text + `\n//${randomUUID()}`).toString('base64')}`);

const html = (body, headers = {}) => new Response(body, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=0, must-revalidate', ...headers } });
const call = (url, nextImpl, method = 'GET') => mod.onRequest({ request: new Request(url, { method }), env: {}, next: nextImpl, waitUntil: (p) => p });

test('deployments use distinct HTML cache entries on the same production domain', async () => {
  store.clear();
  const url = 'https://www.whalewzrd.com/faq/';
  const makeDeployment = async (release) => {
    const result = await build({
      entryPoints: ['functions/_middleware.ts'], bundle: true, format: 'esm', platform: 'node', write: false,
      plugins: [{ name: 'release', setup(context) {
        context.onLoad({ filter: /static-cache-release\.generated\.ts$/ }, () => ({
          contents: `export const STATIC_CACHE_RELEASE = ${JSON.stringify(release)};`,
        }));
      } }],
    });
    return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);
  };
  const [oldDeploy, newDeploy] = await Promise.all(['old.pages.dev', 'new.pages.dev'].map(makeDeployment));
  const page = (deployment, body, path = url) => deployment.onRequest({
    request: new Request(path), env: {}, next: async () => html(body), waitUntil: (promise) => promise,
  });

  assert.equal(await (await page(oldDeploy, 'old HTML')).text(), 'old HTML');
  const firstNew = await page(newDeploy, 'new HTML');
  assert.equal(firstNew.headers.get('X-WW-Static-Cache'), 'miss');
  assert.equal(await firstNew.text(), 'new HTML');
  const hit = await page(newDeploy, 'unexpected', `${url}?utm_source=test&__ww_release=old.pages.dev`);
  assert.equal(hit.headers.get('X-WW-Static-Cache'), 'hit');
  assert.equal(await hit.text(), 'new HTML');
  assert.equal(store.size, 2);
});

test('статическая страница: первый запрос мимо кэша, второй — из кэша, параметры не плодят копии', async () => {
  let hits = 0;
  const next = async () => { hits += 1; return html('<html><head></head><body>v1</body></html>'); };
  const first = await call('https://www.whalewzrd.com/faq/', next);
  assert.equal(first.headers.get('X-WW-Static-Cache'), 'miss');
  assert.equal(await first.text(), '<html><head></head><body>v1</body></html>');
  const second = await call('https://www.whalewzrd.com/faq/?utm_source=x', next);
  assert.equal(second.headers.get('X-WW-Static-Cache'), 'hit');
  assert.equal(second.headers.get('Cache-Control'), 'public, max-age=0, must-revalidate');
  assert.equal(await second.text(), '<html><head></head><body>v1</body></html>');
  assert.equal(hits, 1, 'второй запрос не ходил в next()');
  assert.ok(second.headers.get('Content-Security-Policy'), 'заголовки безопасности на ответе из кэша');
});

test('ответы Functions (no-store, Vary, не 200) в кэш не попадают', async () => {
  store.clear();
  for (const res of [
    html('a', { 'Cache-Control': 'no-store' }),
    html('b', { 'Cache-Control': 'public, s-maxage=300', Vary: 'User-Agent' }),
    new Response('c', { status: 404, headers: { 'Content-Type': 'text/html', 'Cache-Control': 'public, max-age=0, must-revalidate' } }),
  ]) {
    const r = await call('https://www.whalewzrd.com/faq/', async () => res);
    assert.notEqual(r.headers.get('X-WW-Static-Cache'), 'stored');
  }
  assert.equal(store.size, 0);
});

test('chunk recovery bypasses stale HTML and refreshes the canonical cache for every query', async () => {
  store.clear();
  const url = 'https://www.whalewzrd.com/consult/';
  let reads = 0;
  const next = async () => html(++reads === 1 ? 'old build' : 'current build');
  assert.equal(await (await call(url, next)).text(), 'old build');
  const expired = await call(`${url}?_v=${Date.now() - 120_000}`, next);
  assert.equal(await expired.text(), 'old build');

  const recovery = await call(`${url}?utm_source=audit&_v=${Date.now()}`, next);
  assert.equal(await recovery.text(), 'current build');
  assert.equal(recovery.headers.get('X-WW-Static-Cache'), 'refresh');
  assert.equal(recovery.headers.get('Cache-Control'), 'public, max-age=0, must-revalidate');
  assert.equal(await (await call(url + '?utm_source=next', next)).text(), 'current build');
  assert.equal(reads, 2);
  assert.deepEqual([...store.keys()], [url]);
});

test('browser article routes never read a crawler response from the static cache', async () => {
  store.clear();
  for (const section of ['blog', 'cases']) {
    const url = `https://www.whalewzrd.com/${section}/article`;
    store.set(url, html('crawler HTML', { Vary: 'User-Agent', 'Cache-Control': 'public, s-maxage=300' }));
    const response = await call(url + '?utm_source=test', async () => html('browser HTML', { 'Cache-Control': 'no-store' }));
    assert.equal(await response.text(), 'browser HTML');
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.equal(response.headers.get('X-WW-Static-Cache'), null);
  }
});

test('HEAD не кэшируется и не читает кэш как GET', async () => {
  store.clear();
  const r = await call('https://www.whalewzrd.com/faq/', async () => html('h'), 'HEAD');
  assert.equal(r.headers.get('X-WW-Static-Cache'), null);
  assert.equal(store.size, 0);
});

test('Вебвизор разрешён только на публичных страницах, а админка и API заперты в SAMEORIGIN', async () => {
  store.clear();
  const publicRes = await call('https://www.whalewzrd.com/', async () => html('public'));
  const publicCsp = publicRes.headers.get('Content-Security-Policy') || '';
  assert.match(publicCsp, /frame-ancestors 'self' https:\/\/metrika\.yandex\.ru/);
  assert.match(publicCsp, /https:\/\/\*\.webvisor\.com/);
  assert.match(publicCsp, /child-src 'self' blob: https:\/\/mc\.yandex\.ru/);
  assert.match(publicCsp, /worker-src 'self' blob:/);
  assert.equal(publicRes.headers.get('X-Frame-Options'), 'SAMEORIGIN');

  const metrikaRefererRes = await mod.onRequest({
    request: new Request('https://www.whalewzrd.com/', {
      headers: { Referer: 'https://metrika.yandex.ru/108699980?tab=webvisor' },
    }),
    env: {},
    next: async () => html('public'),
    waitUntil: (p) => p,
  });
  assert.equal(metrikaRefererRes.headers.get('X-Frame-Options'), null);

  for (const restricted of ['https://www.whalewzrd.com/admin/', 'https://www.whalewzrd.com/api/admin/overview', 'https://www.whalewzrd.com/admin/content-preview/']) {
    const res = await mod.onRequest({
      request: new Request(restricted, {
        headers: { Referer: 'https://metrika.yandex.ru/' },
      }),
      env: {},
      next: async () => html('restricted'),
      waitUntil: (p) => p,
    });
    const preview = restricted.includes('content-preview');
    assert.equal(res.headers.get('X-Frame-Options'), preview ? 'SAMEORIGIN' : 'DENY');
    assert.match(res.headers.get('Content-Security-Policy') || '', preview ? /frame-ancestors 'self';/ : /frame-ancestors 'none';/);
    assert.equal(res.headers.get('X-Robots-Tag'), 'noindex, nofollow');
  }

  for (const verifyPath of ['https://www.whalewzrd.com/BingSiteAuth.xml', 'https://www.whalewzrd.com/61487b66d6dc49dabfbd628839b66215.txt']) {
    const res = await mod.onRequest({
      request: new Request(verifyPath),
      env: {},
      next: async () => html('unused'),
      waitUntil: (p) => p,
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.equal(res.headers.get('X-Frame-Options'), 'SAMEORIGIN');
  }
});
