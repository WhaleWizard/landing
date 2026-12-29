// Run after npm run build: node --test scripts/audit/book-mobile.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import { startStaticServer } from '../test-helpers/local-static-server.cjs';

async function openBook(t, engine, width) {
  const server = await startStaticServer('dist');
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await engine.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({
    viewport: { width, height: 800 }, hasTouch: true, isMobile: true, serviceWorkers: 'block',
    reducedMotion: 'reduce',
  });
  const errors = [];
  await context.route('**/*', route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    if (req.method() !== 'GET') {
      errors.push(req.method() + ' ' + url.pathname);
      return route.abort();
    }
    if (!url.pathname.startsWith('/api/')) return route.continue();
    return route.fulfill({ json: { countryCode: 'DE', requiresConsent: true, sections: {}, lockedPaths: [], articles: [], total: 0 } });
  });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  page.setDefaultTimeout(6000);
  await page.addInitScript(() => {
    localStorage.setItem('ww_cookie_consent_v1', JSON.stringify({
      version: 1, source: 'user', timestamp: Date.now(), expiresAt: Date.now() + 86400000,
      region: 'DE', categories: { necessary: true, analytics: false, marketing: false },
    }));
  });
  await page.goto(origin + '/?utm_source=book-test', { waitUntil: 'domcontentloaded' });
  await page.locator('[data-cookie-settings-trigger]').waitFor();
  await page.evaluate(() => document.fonts.ready);
  return page;
}

for (const engine of [chromium, webkit]) {
  test(engine.name() + ' — mobile header returns, no stripe, stable section target', async t => {
    const page = await openBook(t, engine, 390);
    const mast = page.locator('.mast');
    assert.equal(await page.locator('.ww-scroll-trail:visible').count(), 0);
    await page.evaluate(() => scrollTo(0, 1600));
    await mast.waitFor({ state: 'hidden' });
    await page.evaluate(() => scrollBy(0, -150));
    await mast.waitFor({ state: 'visible' });
    assert.equal((await mast.boundingBox()).y, 0);
    await mast.locator('.hamb').tap();
    await mast.locator('a[href="#services"]').tap();
    await page.waitForURL('**/?utm_source=book-test#services');
    await page.waitForFunction(() => document.getElementById('services').getBoundingClientRect().top >= 0);
    const section = await page.locator('#services').boundingBox();
    assert.ok(section.y >= (await mast.boundingBox()).height && section.y < 120, 'services below the bar');
    assert.equal(await mast.locator('.hamb').getAttribute('aria-expanded'), 'false');
  });
}

test('touch swipes wrap in both directions without navigation or blocking vertical scroll', async t => {
  const page = await openBook(t, chromium, 320);
  const client = await page.context().newCDPSession(page);
  const deck = page.locator('.cabinet');
  await deck.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const touch = (type, x, y) => client.send('Input.dispatchTouchEvent', {
    type: 'touch' + type, touchPoints: x == null ? [] : [{ x, y }],
  });
  const read = () => page.evaluate(() => {
    const all = [...document.querySelectorAll('.cabinet [role=tab]')];
    const shown = all.filter(el => getComputedStyle(el).visibility === 'visible')
      .sort((a,b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
    return {
      selected: all.findIndex(el => el.getAttribute('aria-selected') === 'true'),
      slots: shown.map(el => all.indexOf(el)), y: scrollY, url: location.href, entries: history.length,
      panel: all.findIndex(el => el.getAttribute('aria-controls') === document.querySelector('.leaf.selected [role=tabpanel]').id),
    };
  });
  const start = await read();
  let active = start.selected;
  for (const dir of [1, -1]) {
    for (let i = 0; i < 21; i++) {
      const x = dir > 0 ? 319 : 1;
      await touch('Start', x, 400);
      await touch('Move', x - dir * 50, 403);
      await touch('Move', x - dir * 120, 405);
      await touch('End');
      active = (active + dir + 7) % 7;
      await page.waitForFunction(i => document.querySelectorAll('.cabinet [role=tab]')[i].ariaSelected === 'true', active);
      assert.deepEqual(await read(), { ...start, selected: active, panel: active, slots: [(active + 6) % 7, active, (active + 1) % 7] });
    }
  }
  await touch('Start', 160, 450);
  await touch('Move', 162, 410);
  await touch('Move', 164, 335);
  await touch('End');
  await page.waitForFunction(y => scrollY > y + 30, start.y);
  assert.equal((await read()).selected, start.selected);
});
