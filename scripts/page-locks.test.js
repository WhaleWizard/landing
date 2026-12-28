import { strict as assert } from 'node:assert';
import { readFileSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { STATIC_ROUTES } from './config.js';

/**
 * Контракт «Доступа к страницам».
 *
 * Проверка блокировки живёт на сервере, а знание о ней — ещё и в браузере.
 * Два списка обязаны совпадать, иначе меню и заглушка разъедутся. Плюс здесь
 * закреплено то, что нельзя ломать никогда: закрыть админку или приём заявок,
 * протащить разметку в текст заглушки и увести кнопку на чужой адрес.
 */

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

async function importModule(relativePath, suffix) {
  const esbuild = await import('esbuild');
  const outfile = join(ROOT, 'scripts', `.page-locks.test.${suffix}.${process.pid}.mjs`);
  await esbuild.build({
    entryPoints: [join(ROOT, relativePath)],
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile,
    packages: 'external',
    logLevel: 'silent',
  });
  try {
    return await import(`${pathToFileURL(outfile).href}?t=${Date.now()}`);
  } finally {
    try { unlinkSync(outfile); } catch { /* временный файл */ }
  }
}

const server = await importModule('functions/_lib/page-locks.ts', 'server');
const page = await importModule('functions/_lib/page-lock-page.ts', 'page');
const client = await importModule('src/app/utils/pageLocks.ts', 'client');

const catalogPaths = server.PAGE_LOCK_ROUTES.map((route) => route.path);

test('в форме заглушки открываются актуальные документы без скриптов и отправки формы', async () => {
  const { generateDocuments, target } = await import('./build-page-lock-docs.js');
  assert.equal(readFileSync(target, 'utf8').replaceAll('\r\n', '\n'), await generateDocuments(), 'Запустите node scripts/build-page-lock-docs.js');
  const html = page.renderPageLockHtml({
    lock: server.emptyLock('/blog'), path: '/blog', formState: 'idle', formStamp: 'stamp',
  });
  for (const key of ['privacy', 'cookie']) {
    assert.match(html, new RegExp(`type="button" popovertarget="lock-${key}" tabindex="0"`));
    assert.ok(html.includes('commandfor="lock-' + key + '" command="show-modal"'));
    assert.ok(html.includes('commandfor="lock-' + key + '" command="close"'));
    assert.ok(html.includes(`popover id="lock-${key}" role="dialog"`));
  }
  assert.doesNotMatch(html, /<script|<iframe/);
});

test('последняя блокировка из памяти переживает одновременный сбой D1 и Cache API', async (t) => {
  const originalCaches = globalThis.caches;
  const originalNow = Date.now;
  let now = 1_000_000;
  let dbUnavailable = false;
  Date.now = () => now;
  globalThis.caches = { default: {
    match: async () => { throw new Error('Cache API unavailable'); },
    put: async () => { throw new Error('Cache API unavailable'); },
    delete: async () => false,
  } };
  await server.invalidatePageLockCache();
  t.after(async () => {
    await server.invalidatePageLockCache();
    globalThis.caches = originalCaches;
    Date.now = originalNow;
  });
  const env = { DB: { prepare: () => ({ all: async () => {
    if (dbUnavailable) throw new Error('D1 unavailable');
    return { results: [{
      path: '/blog', include_children: 1, preset: 'update', title: 'Обновляем блог',
      message: '', eta: null, hide_in_nav: 1, show_subscribe: 0, cta_path: '', updated_at: '',
    }] };
  } }) } };

  const fresh = await server.readPageLockSnapshot(env);
  assert.equal(fresh.source, 'db');
  assert.equal(fresh.locks[0].path, '/blog');
  dbUnavailable = true;
  now += 31_000;
  const fallback = await server.readPageLockSnapshot(env);
  assert.equal(fallback.source, 'stale');
  assert.deepEqual(fallback.locks, fresh.locks);
  assert.equal(fallback.savedAt, fresh.savedAt);

  now += 11_000;
  const missingBinding = await server.readPageLockSnapshot({});
  assert.deepEqual(missingBinding.locks, fresh.locks);
  assert.equal(missingBinding.source, 'stale');
});

test('каталог страниц совпадает с картой разделов сайта', () => {
  const source = readFileSync(join(ROOT, 'src/app/utils/siteNavigation.ts'), 'utf8');
  const start = source.indexOf('export const ROUTE_LABELS');
  assert.ok(start >= 0, 'в siteNavigation.ts нет ROUTE_LABELS');
  const block = source.slice(start, source.indexOf('};', start));
  const routes = [...block.matchAll(/'(\/[^']*)':/g)].map((match) => match[1]);

  assert.deepEqual(
    [...catalogPaths].sort(),
    [...routes].sort(),
    'PAGE_LOCK_ROUTES и ROUTE_LABELS разошлись: страница либо не закрывается, либо закрывается несуществующая',
  );
});

test('все предрендеренные страницы есть в каталоге', () => {
  for (const route of STATIC_ROUTES) {
    assert.ok(catalogPaths.includes(route), `маршрут ${route} собирается в статику, но им нельзя управлять`);
  }
});

test('админку, API и служебные файлы закрыть нельзя', () => {
  for (const path of ['/admin', '/admin/content-preview', '/api/lead', '/api/page-locks', '/sitemap.xml', '/feed.xml', '/robots.txt', '/llms.txt', '/llms-full.txt']) {
    assert.equal(server.isLockablePath(path), false, `${path} не должен поддаваться блокировке`);
  }
  for (const path of ['/blog', '/google-ads', '/']) {
    assert.equal(server.isLockablePath(path), true, `${path} должен закрываться`);
  }
  assert.equal(server.isLockablePath('/whatever'), false, 'неизвестный адрес не должен записываться в блокировки');
});

test('раздел закрывается вместе с вложенными адресами, главная — нет', () => {
  const blog = { ...server.emptyLock('/blog'), includeChildren: true };
  assert.ok(server.findPageLock([blog], '/blog'));
  assert.ok(server.findPageLock([blog], '/blog/kak-schitat-cpl'));
  assert.equal(server.findPageLock([blog], '/cases'), null);

  const home = { ...server.emptyLock('/'), includeChildren: true };
  assert.ok(server.findPageLock([home], '/'));
  assert.equal(server.findPageLock([home], '/google-ads'), null, 'блокировка главной не должна гасить весь сайт');
});

test('список для разметки читается браузером без потерь', () => {
  const locks = [
    { ...server.emptyLock('/blog'), includeChildren: true, hideInNav: true },
    { ...server.emptyLock('/google-ads'), includeChildren: false, hideInNav: false },
  ];
  const serialized = server.serializeLockPaths(locks);
  assert.equal(serialized, '/blog/* ~/google-ads');

  const parsed = client.parseLockList(serialized);
  assert.deepEqual(parsed, [
    { path: '/blog', includeChildren: true, hideInNav: true },
    { path: '/google-ads', includeChildren: false, hideInNav: false },
  ]);
});

test('тексты заглушки остаются простым текстом', () => {
  const dirty = '<script>alert(1)</script> Скоро    откроем';
  const clean = server.sanitizeLockText(dirty, server.LOCK_TITLE_MAX);
  assert.ok(!clean.includes('<'), 'разметка обязана вырезаться');
  assert.ok(!clean.includes('>'), 'разметка обязана вырезаться');
  assert.equal(clean, 'scriptalert(1)/script Скоро откроем');
  assert.equal(server.sanitizeLockText('a'.repeat(500), server.LOCK_TITLE_MAX).length, server.LOCK_TITLE_MAX);
});

test('кнопки ведут только внутрь сайта и не больше трёх', () => {
  assert.deepEqual(server.normalizeCtaPaths('https://example.com/phish'), []);
  assert.deepEqual(server.normalizeCtaPaths('//example.com'), []);
  assert.deepEqual(server.normalizeCtaPaths('/nope'), []);
  assert.deepEqual(server.normalizeCtaPaths(['/consult', '/consult', '/cases']), ['/consult', '/cases']);
  assert.equal(server.normalizeCtaPaths(['/consult', '/cases', '/blog', '/faq']).length, server.MAX_CTA_PATHS);
  // Старое одиночное значение из колонки читается по-прежнему.
  assert.deepEqual(server.normalizeCtaPaths('/consult'), ['/consult']);
});

test('подсказки не ведут на закрытую страницу и на саму себя', () => {
  const googleAds = { ...server.emptyLock('/google-ads') };
  const cases = { ...server.emptyLock('/cases') };
  const locks = [googleAds, cases];

  const suggestions = server.resolveLockSuggestions(googleAds, locks).map((item) => item.path);
  assert.ok(!suggestions.includes('/google-ads'), 'нельзя предлагать ту же самую страницу');
  assert.ok(!suggestions.includes('/cases'), 'нельзя предлагать вторую закрытую страницу');
  assert.ok(suggestions.length > 0 && suggestions.length <= 3);
  assert.ok(!suggestions.includes('/'), 'главная живёт отдельной ссылкой внизу карточки');

  // Закреплённая владельцем кнопка идёт первой.
  const pinned = { ...googleAds, ctaPaths: ['/consult'] };
  assert.equal(server.resolveLockSuggestions(pinned, locks)[0].path, '/consult');
});

test('у каждой страницы каталога есть куда увести человека', () => {
  for (const route of server.PAGE_LOCK_ROUTES) {
    const lock = server.emptyLock(route.path);
    const suggestions = server.resolveLockSuggestions(lock, [lock]);
    assert.ok(suggestions.length > 0, `для ${route.path} нет ни одной подсказки`);
    for (const item of suggestions) {
      assert.notEqual(item.path, route.path, `${route.path} предлагает сам себя`);
      assert.ok(server.isLockablePath(item.path), `${item.path} — не страница сайта`);
    }
  }
});

test('заглушка отдаётся кодом 503 и не индексируется', async () => {
  const lock = { ...server.emptyLock('/blog'), title: 'Тест "кавычки" & <b>', message: 'Текст' };
  const response = page.renderPageLockResponse({ lock, path: '/blog', formState: 'idle', formStamp: '' });

  assert.equal(response.status, 503, 'закрытая страница обязана отвечать «временно недоступна», а не 404 и не 200');
  assert.equal(response.headers.get('X-Robots-Tag'), 'noindex, nofollow');
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.ok(response.headers.get('Retry-After'));

  const html = await response.text();
  assert.ok(!html.includes('<b>'), 'текст владельца обязан экранироваться');
  assert.ok(html.includes('&lt;b&gt;'));
  assert.ok(html.includes('name="robots" content="noindex, nofollow"'));
  assert.ok(!/<script/i.test(html), 'заглушка не должна содержать скриптов');
});

test('форма на заглушке появляется только когда её включили', () => {
  const base = server.emptyLock('/blog');
  const withForm = page.renderPageLockHtml({ lock: base, path: '/blog', formState: 'idle', formStamp: 'stamp' });
  assert.ok(withForm.includes('/api/page-lock-notify'));

  const withoutForm = page.renderPageLockHtml({
    lock: { ...base, showSubscribe: false },
    path: '/blog',
    formState: 'idle',
    formStamp: '',
  });
  assert.ok(!withoutForm.includes('/api/page-lock-notify'));
});

test('на заглушке есть обе политики, а согласие называет Meta', () => {
  const base = server.emptyLock('/blog');
  const html = page.renderPageLockHtml({
    lock: base,
    path: '/blog',
    formState: 'idle',
    formStamp: 'stamp',
    fields: { phone: true, telegram: true, marketing: true },
  });

  // Рядом с галочкой согласия обязаны быть документы, на которые она ссылается.
  assert.ok(html.includes('href="/privacy-policy"'), 'нет политики конфиденциальности и ПД');
  assert.ok(html.includes('href="/cookie-policy"'), 'нет политики Cookie');
  assert.ok(html.includes('href="/offer"'), 'нет оферты');

  // Meta требует, чтобы согласие называло передачу данных именно ей.
  const marketingBlock = html.slice(html.indexOf('name="marketing"'));
  assert.ok(/Meta/.test(marketingBlock.slice(0, 500)), 'галочка маркетинга обязана называть Meta');

  // Никаких скриптов и никаких сторонних адресов на заглушке.
  assert.ok(!/<script/i.test(html));
  assert.ok(!/https?:\/\/(?!www\.w3\.org)/i.test(html), 'заглушка не должна ходить наружу');
});

test('телефон, телеграм и согласие на маркетинг появляются только с миграцией', () => {
  const base = server.emptyLock('/blog');
  const options = { lock: base, path: '/blog', formState: 'idle', formStamp: 'stamp' };

  const withoutMigration = page.renderPageLockHtml(options);
  assert.ok(!withoutMigration.includes('name="phone"'), 'до миграции телефона в форме быть не должно');
  assert.ok(!withoutMigration.includes('name="telegram"'));
  assert.ok(!withoutMigration.includes('name="marketing"'));

  const withMigration = page.renderPageLockHtml({
    ...options,
    fields: { phone: true, telegram: true, marketing: true },
  });
  assert.ok(withMigration.includes('name="phone"'));
  assert.ok(withMigration.includes('name="telegram"'));
  assert.ok(withMigration.includes('name="marketing"'));
  // Согласие на маркетинг обязано быть снятым по умолчанию.
  assert.ok(!/name="marketing"[^>]*checked/.test(withMigration));
  // Обязательна только галочка обработки данных, поля контактов — нет.
  assert.ok(withMigration.includes('name="consent" value="1" required'));
  assert.ok(!/name="email"[^>]*required/.test(withMigration));
});

test('сохранение или снятие блокировки сбрасывает кэш sitemap, feed, llms и /api/page-locks', async (t) => {
  const originalCaches = globalThis.caches;
  const deletedUrls = [];
  globalThis.caches = { default: {
    match: async () => undefined,
    put: async () => undefined,
    delete: async (req) => {
      deletedUrls.push(typeof req === 'string' ? req : req.url);
      return true;
    },
  } };
  const adminPageLocks = await importModule('functions/api/admin/page-locks.ts', 'adminLocks');
  t.after(() => {
    globalThis.caches = originalCaches;
  });

  const tasks = [];
  const res = await adminPageLocks.onRequestPost({
    request: new Request('https://www.whalewzrd.com/api/admin/page-locks', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Password': 'secret',
      },
      body: JSON.stringify({ action: 'unlock_all' }),
    }),
    env: {
      ADMIN_PASSWORD: 'secret',
      SITE_URL: 'https://www.whalewzrd.com',
      DB: {
        prepare: () => ({
          bind: () => ({ run: async () => ({ meta: { changes: 1 } }) }),
          all: async () => ({ results: [{ path: '/faq' }] }),
        }),
      },
    },
    waitUntil: (promise) => tasks.push(promise),
  });
  await Promise.allSettled(tasks);

  assert.equal(res.status, 200);
  for (const dependentUrl of [
    'https://www.whalewzrd.com/api/page-locks',
    'https://www.whalewzrd.com/sitemap.xml',
    'https://www.whalewzrd.com/feed.xml',
    'https://www.whalewzrd.com/llms.txt',
    'https://www.whalewzrd.com/llms-full.txt',
  ]) {
    assert.ok(deletedUrls.includes(dependentUrl), `должен очищаться кэш ${dependentUrl}`);
  }
});
