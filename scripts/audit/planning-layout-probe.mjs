// Local-only browser smoke test: run with Vite already serving the admin entry.
// WW_AUDIT_URL overrides http://127.0.0.1:4296; WW_AUDIT_OUTPUT is an optional screenshot directory.
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
const origin = new URL(process.env.WW_AUDIT_URL || 'http://127.0.0.1:4296');
if (!['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname))
    throw Error('Local test server only.');
const data = { views: 200, visitors: 180, leads: 100, qualified: 70, won: 10, revenue: 1234567890, spend: 987654321, profit: 246913569, cpl: 35, romi: 200 };
const long = 'Партнёрская кампания / ' + 'мобильная-аудитория-'.repeat(5);
function fixture(u) {
    switch (u.pathname.split('/').at(-1)) {
        case 'auth': return { authenticated: true, success: true };
        case 'stats': return { success: true, totals: { views7: 200, views7Prev: 190, uniques7: 180, uniques7Prev: 170, leadsNew: 15, leadsTotal: 100, leads7: 18 }, topPages: [{ page_path: '/blog/an-example-of-a-long-article-title-with-numbers-2026/', views: 27 }] };
        case 'today': return { success: true, items: [], focus: [], sources: [{ source: long, leads: 65, currency: 'UZS', spend: 100000, costPerLead: 1538 }], countries: [{ country: 'UZ', leads: 4 }], summary: { tasksOpen: 12, tasksOverdue: 2 }, planner: { done: 0, total: 0, tasks: [], notes: [], weekStart: '2026-12-21', dayIndex: 3 } };
        case 'goals': {
            const period = u.searchParams.get('period');
            const goal = { period, leads_target: 200, qualified_target: 100, revenue_target: 10000000, spend_cap: 8000000, currency: 'UZS', note: '' };
            return { success: true, period, goal, hasGoal: true, fact: data, history: [{ period, currency: 'UZS', goal, fact: data }], notes: [] };
        }
        case 'report': return { success: true, period: u.searchParams.get('period') || u.searchParams.get('month'), isCurrentMonth: true, currency: 'UZS', current: data, previous: null, derived: data, sources: [{ source: long, leads: 125, qualified: 111 }], pages: [{ path: '/blog/' + long, views: 124 }], notes: [] };
        case 'attribution': return { success: true, days: 14, currency: 'UZS', summary: data, previous: data, series: [], dimensions: [], cohorts: [] };
        case 'articles': return { success: true, articles: [] };
        default: return { success: true };
    }
}
let missingStats = false;
const errors = [];
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
    const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ru-RU', reducedMotion: 'reduce', serviceWorkers: 'block' });
    await c.route('**/*', async (r) => { const u = new URL(r.request().url()); if (u.origin !== origin.origin)
        return r.abort(); if (missingStats && u.pathname === '/api/admin/stats')
        return r.fulfill({ json: { success: true, totals: {}, schemaGaps: [{ tables: ['page_stats_daily', 'leads'], migration: 'fixture' }] } }); if (u.pathname.startsWith('/api/'))
        return r.fulfill({ json: fixture(u) }); return r.continue(); });
    const page = await c.newPage();
    page.on('pageerror', e => errors.push(String(e)));
    await page.goto(new URL('/admin/', origin).href);
    await page.locator('.orbit-all').waitFor({ timeout: 90000 });
    const out = process.env.WW_AUDIT_OUTPUT;
    if (out)
        await mkdir(out, { recursive: true });
    for (const key of ['dashboard', 'planner', 'unit_econ', 'report', 'finance', 'attribution', 'goals']) {
        await page.setViewportSize({ width: 1440, height: 900 });
        if (key !== 'dashboard') {
            await page.locator('.orbit-all').click();
            await page.locator('[data-destination="' + key + '"]').click();
        }
        await page.waitForSelector('.admin-app[data-section="' + key + '"]');
        const target = { dashboard: '.today-trend', planner: '.planner-days', unit_econ: '.admin-unit-econ-main-grid', finance: '.finance', goals: '.goals', report: '.report__columns', attribution: '.adm-attribution' }[key];
        await page.locator(target).first().waitFor({ timeout: 20000 });
        for (const width of [1440, 1024, 768, 390, 320]) {
            await page.setViewportSize({ width, height: 900 });
            await page.evaluate(() => document.fonts.ready);
            assert.ok(await page.locator(target).first().isVisible(), key + ' not visible at ' + width);
            if (key === 'report') {
                const money = page.locator('.adm-tiles--money .adm-tile__value');
                for (const el of await money.all())
                    assert.ok(await el.evaluate(e => e.scrollWidth <= e.clientWidth + 1), 'Monthly report amount overflows');
            }
            if (out && [320, 1440].includes(width) && ['report', 'unit_econ', 'planner'].includes(key))
                await page.locator(key === 'report' ? '.report' : target).first().screenshot({ path: out + '/' + key + '-' + width + '.png', timeout: 8000 });
        }
        if (key === 'unit_econ') {
            const copy = page.getByRole('button', { name: 'Копировать план' });
            for (const [id, high] of [['unit-target-revenue', 10000001], ['unit-average-check', 1000001], ['unit-cpc', 10001]]) {
                const n = page.locator('#' + id);
                for (const invalid of ['', String(high)]) {
                    await n.fill(invalid);
                    {
                        assert.equal(await copy.isEnabled(), false, 'Invalid field must clear calculations');
                        assert.equal(await n.getAttribute('aria-invalid'), 'true');
                    }
                }
                await n.fill('1200');
                assert.equal(await copy.isEnabled(), true);
            }
        }
        if (key === 'goals') {
            const field = page.locator('.goals input[inputmode=numeric]').first();
            await field.fill('321');
            const prev = page.getByRole('button', { name: 'Предыдущий месяц', exact: true });
            await prev.click();
            const confirm = page.getByRole('button', { name: 'Закрыть форму' });
            await confirm.waitFor();
            await page.getByRole('button', { name: 'Отмена', exact: true }).click();
            assert.equal(await field.inputValue(), '321');
            await prev.click();
            await confirm.click();
            await page.waitForFunction(() => document.querySelector('.goals input[inputmode=numeric]')?.value === '200');
            const region = page.getByRole('region', { name: 'История целей по месяцам' });
            await region.focus();
            assert.ok(await region.evaluate(el => el === document.activeElement));
            const max = await region.evaluate(el => el.scrollWidth - el.clientWidth);
            if (max > 0) {
                await page.keyboard.press('End');
                await page.keyboard.down('ArrowRight');
                await new Promise(res => setTimeout(res, 200));
                await page.keyboard.up('ArrowRight');
                await page.waitForFunction(() => document.querySelector('.goals .adm-table-scroll')?.scrollLeft > 0);
            }
        }
        if (key === 'planner') {
            const pick = page.locator('.planner-week-trigger');
            await pick.click();
            const cal = page.locator('.planner-weekpick');
            await cal.waitFor();
            const box = await cal.boundingBox();
            assert.ok(box && box.x >= -1 && box.x + box.width <= 321, 'Week selector clipped on phone');
            await page.keyboard.press('Escape');
        }
    }
    missingStats = true;
    await page.reload();
    await page.getByText('Рейтинг недоступен: статистика страниц не подключена.', { exact: true }).waitFor();
    await page.getByText('Список заявок недоступен.', { exact: true }).waitFor();
    assert.deepEqual(errors, [], 'Browser runtime errors');
    console.log('PASS: seven admin sections at five widths; report geometry, invalid inputs, guarded navigation, keyboard scroll and week-picker bounds.');
    await c.close();
}
finally {
    await browser.close();
}
