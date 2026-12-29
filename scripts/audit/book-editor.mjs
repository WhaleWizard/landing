// After npm run build: node --test scripts/audit/book-editor.mjs
// For an existing Vite server on 127.0.0.1, set BOOK_EDITOR_PORT to its port.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { startStaticServer } from '../test-helpers/local-static-server.cjs';

test('book editor previews each home section without live forms or public CMS reads and preserves the book defaults', async t => {
  let port = Number(process.env.BOOK_EDITOR_PORT);
  if (!port) {
    const server = await startStaticServer('dist');
    t.after(() => server.close());
    port = server.address().port;
  }
  const origin = 'http://127.0.0.1:' + port;
  const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
  t.after(() => browser.close());
  const context = await browser.newContext({
    serviceWorkers: 'block', reducedMotion: 'reduce', locale: 'ru-RU', viewport: { width: 1536, height: 900 },
  });
  const errors = [];
  const writes = [];
  await context.route('**/*', route => {
    const request = route.request();
    const { origin: host, pathname } = new URL(request.url());
    const method = request.method();
    if (host !== origin || pathname === '/api/site-content') {
      errors.push(method + ' ' + host + pathname);
      return route.abort();
    }
    if (pathname === '/api/admin/site-sections' && method === 'POST') {
      const payload = request.postDataJSON();
      writes.push(payload);
      return route.fulfill({ json: { success: true, version: writes.length, content: payload.content } });
    }
    if (method !== 'GET' && !(method === 'POST' && pathname === '/api/admin/auth')) {
      errors.push(method + ' ' + pathname);
      return route.abort();
    }
    if (pathname.startsWith('/api/')) {
      return route.fulfill({ json: {
        success: true, authenticated: true, preview: true, section: null, versions: [], items: [],
        articles: [], clients: [], leads: [], sections: [], locks: [], data: [], total: 0,
      } });
    }
    return route.continue();
  });
  const page = await context.newPage();
  page.on('pageerror', err => errors.push(err.message));
  page.setDefaultTimeout(15000);
  await page.goto(origin + '/admin/', { waitUntil: 'domcontentloaded' });
  for (const label of ['Статьи', 'Редактор сайта']) {
    await page.getByText(label, { exact: true }).filter({ visible: true }).first().click();
  }
  const iframe = page.frameLocator('iframe[src*="content-preview"]');
  const select = label => page.locator('button.admin-block-nav__select').filter({ hasText: label }).first().click();
  const block = id => iframe.locator('main.ww-book[aria-busy=false][data-preview-section="' + id + '"]');
  await page.locator('#hero-prefix:enabled').fill('Мой маркетинг');
  await block('hero').locator('.imprint.centered h1').filter({ hasText: 'Мой маркетинг' }).waitFor();
  await block('hero').locator('.book-art').waitFor();

  await select('Услуги и офферы');
  await page.locator('#service-title-0').fill('Услуга для проверки');
  await block('services').getByText('Услуга для проверки', { exact: true }).waitFor();
  assert.equal(await block('services').locator('.pick[role=tab]').count(), 7);

  await select('Кейсы');
  const title = await page.locator('#case-title-0').inputValue();
  await block('cases').locator('#work h3').filter({ hasText: title }).waitFor();
  assert.equal(await block('cases').locator('.examples button').count(), 3);
  await select('CTA');
  const prompt = await page.locator('#cta-title').inputValue();
  await block('cta').locator('#complex .md-end').filter({ hasText: prompt }).waitFor();
  await select('Отзывы');
  await block('testimonials').locator('.quotations').waitFor();
  await select('Форма и контакт');
  await page.locator('#contact-badge').fill('Проверка письма');
  await block('contact').locator('.book-letter-badge').filter({ hasText: 'Проверка письма' }).waitFor();
  assert.equal(await block('contact').locator('form').count(), 0);
  assert.equal(writes.length, 0);

  const saved = page.waitForResponse(res =>
    res.url() === origin + '/api/admin/site-sections' && res.request().method() === 'POST');
  await page.locator('.admin-sticky-actions button').filter({ hasText: 'Сохранить черновик' }).first().click();
  await saved;
  assert.equal(writes.length, 1);
  const { key, action, expectedVersion, content } = writes[0];
  assert.deepEqual([key, action, expectedVersion], ['site:home', 'save', 0]);
  assert.equal(content.hero.titlePrefix, 'Мой маркетинг');
  assert.equal(content.services.cards[0].title, 'Услуга для проверки');
  assert.equal(content.contact.badge, 'Проверка письма');
  assert.equal(content.cases.items.length, 3);
  assert.equal(content.cases.items[0].title, title);
  assert.equal(content.callToAction.title, prompt);
  assert.deepEqual(errors, []);
});
