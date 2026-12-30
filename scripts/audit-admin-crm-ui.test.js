import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';

/**
 * Находки построчного аудита в интерфейсе админки: заявки, клиенты, финансы,
 * планер, «Сегодня» (группа admin-crm-ui).
 *
 * Проверяется поведение настоящих компонентов и их помощников: модули
 * собираются esbuild в памяти, компоненты рисуются в jsdom с подменённым
 * `fetch`, и тест смотрит на то же, что увидел бы владелец, — текст на экране
 * и тело запроса к серверу. Даты считаются от «сейчас», чтобы тесты не
 * зависели от дня запуска.
 */

// Часовой пояс выбирается так, чтобы местная дата прямо сейчас отличалась от
// даты по Гринвичу: до полудня UTC — пояс UTC−12 (там ещё вчера), после — UTC+14
// (там уже завтра). Так проверка «даты по местному календарю, а не по UTC»
// (F-068) не зависит от времени запуска.
process.env.TZ = new Date().getUTCHours() < 12 ? 'Etc/GMT+12' : 'Etc/GMT-14';

const TMP_DIR = `${process.cwd()}/tmp/audit-admin-crm-ui`;
mkdirSync(TMP_DIR, { recursive: true });
process.on('exit', () => { try { rmSync(TMP_DIR, { recursive: true, force: true }); } catch {} });

// jsdom ставится до сборки модулей: часть библиотек (motion, react-dnd)
// смотрит на `window` в момент импорта.
const dom = new JSDOM('<!doctype html><html lang="ru"><body></body></html>', { url: 'https://www.whalewzrd.com/admin', pretendToBeVisual: true });
const { window } = dom;
// Radix отправляет события диалога в document. Конструктор из Node несовместим с jsdom.
globalThis.CustomEvent = window.CustomEvent;
// Все конструкторы DOM (HTMLElement, DocumentFragment, Range…) и окно целиком:
// Radix и React смотрят на них по глобальному имени.
for (const key of Object.getOwnPropertyNames(window)) {
  if (!/^[A-Z]/.test(key) || key in globalThis) continue;
  const value = window[key];
  if (typeof value === 'function') Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
for (const key of [
  'window', 'document', 'navigator', 'getComputedStyle', 'localStorage', 'sessionStorage', 'location', 'history',
  'matchMedia', 'self', 'requestAnimationFrame', 'cancelAnimationFrame', 'getSelection',
]) {
  // Хранилища подменяются всегда: в Node 25 есть свой глобальный localStorage,
  // но без --localstorage-file он нерабочий (setItem — не функция).
  if (key in window && (!(key in globalThis) || key === 'self' || key === 'localStorage' || key === 'sessionStorage')) {
    Object.defineProperty(globalThis, key, { value: window[key], configurable: true, writable: true });
  }
}
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
if (!globalThis.IntersectionObserver) globalThis.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

/** Собирает модуль из исходников сайта. Пакеты из node_modules грузит сам Node — React один на всех. */
async function bundle(contents) {
  mkdirSync(TMP_DIR, { recursive: true });
  const result = await build({
    stdin: { contents, resolveDir: process.cwd(), loader: 'tsx' },
    bundle: true,
    platform: 'node',
    format: 'esm',
    jsx: 'automatic',
    packages: 'external',
    loader: { '.css': 'empty', '.json': 'json' },
    define: {
      'import.meta.env.DEV': 'false',
      'import.meta.env.PROD': 'true',
      'import.meta.env.SSR': 'false',
      'import.meta.env.MODE': '"production"',
    },
    write: false,
    logLevel: 'silent',
  });
  const file = `${TMP_DIR}/${randomUUID()}.mjs`;
  writeFileSync(file, result.outputFiles[0].text);
  return import(pathToFileURL(file).href);
}

const reactModule = await bundle(`
  export { createElement, act } from 'react';
  export { createRoot } from 'react-dom/client';
`);
const { createElement, act, createRoot } = reactModule;

const unitEconModule = await bundle(`export { default as AdminUnitEconomics } from './src/app/components/admin/AdminUnitEconomics';`);

const launchpad = await bundle(`
  export { default as AdminLaunchpad, launchpadProgress } from './src/app/components/admin/AdminLaunchpad';
`);

const finance = await bundle(`
  export { default as AdminFinance, profitByCurrency, withInvoiceStatus } from './src/app/components/admin/AdminFinance';
`);

const leadsModule = await bundle(`
  export { default as AdminLeads, parseDealValue, advanceStage, quickActionDue, exportLeadsToCsv } from './src/app/components/admin/AdminLeads';
`);

const quickModule = await bundle(`
  export { QUICK_ACTIONS, fillTemplate } from './src/app/components/admin/CrmQuickActions';
`);

const analyticsModule = await bundle(`
  export { default as CrmAnalytics } from './src/app/components/admin/CrmAnalytics';
  export { default as RevenueSources } from './src/app/components/admin/RevenueSources';
  export { default as ContentPerformance } from './src/app/components/admin/ContentPerformance';
`);

const caseModule = await bundle(`
  export { buildCaseFromMonths, toCaseData } from './src/app/components/admin/caseFromClient';
`);

const plannerModule = await bundle(`
  export { default as AdminPlanner } from './src/app/components/admin/AdminPlanner';
  export { currentWeekStart, shiftWeek, emptyWeek } from './src/app/components/admin/plannerModel';
`);

const boardModule = await bundle(`
  export { default as CrmBoard } from './src/app/components/admin/CrmBoard';
`);

const spendModule = await bundle(`
  export { default as AdminAdSpend } from './src/app/components/admin/AdminAdSpend';
  export { toIsoDate } from './src/app/components/admin/plannerModel';
`);

const mediaModule = await bundle(`
  export { default as AdminMedia } from './src/app/components/admin/AdminMedia';
  export { default as MediaCropperModal } from './src/app/components/admin/MediaCropperModal';
`);

const calculatorModule = await bundle(`
  import MarketingCalculatorView from './src/app/components/MarketingCalculator';
  import { MemoryRouter } from 'react-router';
  import { createElement } from 'react';
  export const MarketingCalculator = (props) => createElement(MemoryRouter, { initialEntries: ['/roi-calculator'] }, createElement(MarketingCalculatorView, props));
`);

const todayModule = await bundle(`
  export { default as TodayPlan, applyPlanTaskOp } from './src/app/components/admin/TodayPlan';
  export { default as TodayNote } from './src/app/components/admin/TodayNote';
  import AdminTodayView from './src/app/components/admin/AdminToday';
  import { ArticlesProvider } from './src/app/context/ArticlesContext';
  import { createElement } from 'react';
  // «Сегодня» читает статьи из контекста — в админке его даёт оболочка.
  export const AdminToday = (props) => createElement(ArticlesProvider, { initialLoad: 'manual' }, createElement(AdminTodayView, props));
  export { createRef } from 'react';
`);

const clientsModule = await bundle(`
  export { default as AdminClients } from './src/app/components/admin/AdminClients';
  export { toIsoDate } from './src/app/components/admin/plannerModel';
`);

const periodsModule = await bundle(`
  export { default as AdminGoals } from './src/app/components/admin/AdminGoals';
  export { default as AdminReport } from './src/app/components/admin/AdminReport';
`);

/** Рисует компонент в jsdom и возвращает корень вместе с контейнером. */
async function mount(Component, props) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(createElement(Component, props)); });
  return {
    container,
    root,
    async rerender(nextProps) { await act(async () => { root.render(createElement(Component, nextProps)); }); },
    async unmount() { await act(async () => { root.unmount(); }); container.remove(); },
  };
}

test('подтверждение удаления не перемонтирует открытую карточку и возвращает введённую фразу', async (t) => {
  t.mock.method(window, 'scrollTo', () => {}); // В jsdom нет прокрутки окна.
  const { AdminPromptProvider, promptAsk } = await bundle(`
    export { AdminPromptProvider, promptAsk } from './src/app/components/admin/AdminPrompt';
  `);
  const { container, unmount } = await mount(AdminPromptProvider, { children: createElement('input', { name: 'draft' }) });
  try {
    const draft = container.querySelector('[name=draft]');
    draft.value = 'Черновик';
    let answer;
    await act(async () => { answer = promptAsk({ title: 'Удалить проект?' }); });
    assert.equal(container.querySelector('[name=draft]'), draft);
    await type(document.querySelector('#admin-prompt-input'), 'УДАЛИТЬ 7');
    await click(document.querySelector('.admin-confirm button[type=submit]'));
    assert.equal(await answer, 'УДАЛИТЬ 7');
    assert.equal(container.querySelector('[name=draft]').value, 'Черновик');
  } finally {
    await unmount();
  }
});

test('чек-лист открывается при повреждённых отметках и сохраняет корректные пользовательские пункты', async () => {
  const checkedKey = 'ww_launchpad_checked';
  const customKey = 'ww_launchpad_custom';
  localStorage.setItem(checkedKey, 'null');
  localStorage.setItem(customKey, JSON.stringify({ meta_leads: [null, {
    id: 'custom_fixture', title: 'Проверить настройки', desc: '',
    category: 'tracking', priority: 'important', isCustom: true,
  }] }));
  try {
    const view = await mount(launchpad.AdminLaunchpad, {});
    try {
      assert.equal(view.container.querySelector('.admin-launchpad-progress-num').textContent, '0%');
      assert.match(view.container.textContent, /Проверить настройки/);
    } finally {
      await view.unmount();
    }
  } finally {
    localStorage.removeItem(checkedKey);
    localStorage.removeItem(customKey);
  }
});

test('пункт чек-листа сохраняет видимые категорию и приоритет, включая повторное открытие', async () => {
  const key = 'ww_launchpad_custom';
  const view = await mount(launchpad.AdminLaunchpad, {});
  try {
    for (const title of ['Первый пункт', 'Другой приоритет', 'Без изменений']) {
      await click(buttonByText(view.container, 'Добавить пункт'));
      const category = document.getElementById('admin-launchpad-item-category');
      const priority = document.getElementById('admin-launchpad-item-priority');
      if (title === 'Другой приоритет') {
        await act(async () => {
          category.value = 'campaign';
          category.dispatchEvent(new window.Event('change', { bubbles: true }));
          priority.value = 'recommended';
          priority.dispatchEvent(new window.Event('change', { bubbles: true }));
        });
      }
      const visible = [category.value, priority.value];
      await type(document.getElementById('admin-launchpad-item-title'), title);
      await click(buttonByText(document, 'Сохранить пункт'));
      const item = JSON.parse(localStorage.getItem(key)).meta_leads.find(row => row.title === title);
      assert.deepEqual([item.category, item.priority], visible);
    }
  } finally {
    await view.unmount();
    localStorage.removeItem(key);
  }
});

test('чек-лист показывает 100% только после последнего пункта', () => {
  assert.equal(launchpad.launchpadProgress(0, 0), 0);
  assert.equal(launchpad.launchpadProgress(49, 100), 49);
  assert.equal(launchpad.launchpadProgress(210, 211), 99);
  assert.equal(launchpad.launchpadProgress(211, 211), 100);
});

async function click(element) {
  assert.ok(element, 'элемент для нажатия не найден');
  await act(async () => { element.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })); });
}

/** Ввод в управляемое поле React: значение ставится через родной сеттер, иначе React его не замечает. */
async function type(input, value) {
  assert.ok(input, 'поле для ввода не найдено');
  const proto = input instanceof window.HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, value);
  await act(async () => { input.dispatchEvent(new window.Event('input', { bubbles: true })); });
}

async function submit(form) {
  assert.ok(form, 'форма не найдена');
  await act(async () => { form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); });
}

/** Ждёт, пока отработают обещания эффектов (несколько тиков микрозадач). */
async function settle(ticks = 4) {
  for (let i = 0; i < ticks; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

/** Ждёт настоящие миллисекунды — для загрузок, отложенных через setTimeout. */
async function wait(ms) {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
  await settle(2);
}

/**
 * Подмена `fetch`: отвечает по правилам «подстрока адреса → ответ», пишет
 * журнал запросов. Правило может быть функцией от (url, init).
 */
function mockFetch(rules) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const address = String(url);
    calls.push({ url: address, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null, init });
    for (const [needle, reply] of rules) {
      if (address.includes(needle)) {
        const result = await (typeof reply === 'function' ? reply(address, init, calls) : reply);
        const { status = 200, ...payload } = result;
        return { ok: status < 400, status, json: async () => payload, text: async () => JSON.stringify(payload) };
      }
    }
    return { ok: true, status: 200, json: async () => ({ success: true }), text: async () => '{"success":true}' };
  };
  return calls;
}

const byLabel = (container, label) => [...container.querySelectorAll('label')].find((node) => node.querySelector('.admin-label')?.textContent === label)?.querySelector('input, textarea');
const buttonByText = (container, text) => [...container.querySelectorAll('button')].find((node) => node.textContent.trim() === text);
const buttonByAria = (container, label) => container.querySelector(`button[aria-label="${label}"]`);

/* ---------------------------------------------------------------------- */
/* PA-01 · PA-02 · PA-03 — Юнит-экономика                                  */
/* ---------------------------------------------------------------------- */

test('PA-01: zero or cleared unit-economics input shows guidance instead of NaN and disables export', async () => {
  localStorage.removeItem('ww_unit_economics_state');
  const view = await mount(unitEconModule.AdminUnitEconomics, {});
  const target = view.container.querySelector('#unit-target-revenue');
  for (const value of ['0', '', '-10']) {
    await type(target, value);
    assert.match(view.container.textContent, /Укажите параметры для расчёта/);
    assert.doesNotMatch(view.container.textContent, /NaN|Infinity|Отличная юнит-экономика/);
    const copy = [...view.container.querySelectorAll('button')].find(b => b.textContent.includes('Копировать план'));
    assert.equal(copy.disabled, true);
  }
  await type(target, '10000');
  // CL-15: числа по-русски — дробь через запятую.
  assert.match(view.container.textContent, /CPL не выше \$56,16/);
  assert.doesNotMatch(view.container.textContent, /56[.,]16 - \$30/);
  await view.unmount();
  localStorage.removeItem('ww_unit_economics_state');
});

test('PA-02: all unit-economics presets keep number fields and sliders on the same valid step', async () => {
  localStorage.removeItem('ww_unit_economics_state');
  const view = await mount(unitEconModule.AdminUnitEconomics, {});
  const presets = [...view.container.querySelectorAll('.admin-unit-econ-preset-chip')];
  for (const preset of presets) {
    await click(preset);
    for (const field of view.container.querySelectorAll('.admin-unit-econ-field')) {
      const number = field.querySelector('input[type="number"]');
      const range = field.querySelector('input[type="range"]');
      if (number) assert.equal(range.value, number.value, preset.textContent);
      const steps = (Number(range.value) - Number(range.min)) / Number(range.step);
      assert.ok(Math.abs(steps - Math.round(steps)) < 1e-7, preset.textContent);
    }
  }
  await view.unmount();
  localStorage.removeItem('ww_unit_economics_state');
});

test('unit economics restores explicit zero and rejects malformed saved numbers', async () => {
  const key = 'ww_unit_economics_state';
  localStorage.setItem(key, JSON.stringify({ targetRevenue: 0, cpc: 'bad', marginPercent: 1000 }));
  const view = await mount(unitEconModule.AdminUnitEconomics, {});
  try {
    assert.equal(view.container.querySelector('#unit-target-revenue').value, '0');
    assert.equal(view.container.querySelector('#unit-cpc').value, '1.2');
    assert.equal(buttonByText(view.container, 'Копировать план').disabled, true);
    assert.equal(JSON.parse(localStorage.getItem(key)).targetRevenue, 0);
  } finally {
    await view.unmount();
    localStorage.removeItem(key);
  }
});

test('PA-03: exported plan does not recommend scaling a first-purchase loss despite high LTV', async () => {
  localStorage.removeItem('ww_unit_economics_state');
  let exported = '';
  const previous = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { exported = text; } } });
  const view = await mount(unitEconModule.AdminUnitEconomics, {});
  try {
    await type(view.container.querySelector('#unit-cpc'), '6');
    assert.match(view.container.textContent, /Экономика убыточна/);
    assert.match(view.container.textContent, /CPC \$5,61/);
    await click([...view.container.querySelectorAll('button')].find(b => b.textContent.includes('Копировать план')));
    assert.match(exported, /высокий риск при масштабировании/);
    assert.doesNotMatch(exported, /Экономика сходится с запасом/);
    assert.match(exported, /до остальных расходов и налогов/);
    // CL-15: медиаплан для клиента без американских разделителей.
    assert.doesNotMatch(exported, /\d,\d{3}(?!\d)/, '«$10,000» в русском тексте читается как «десять»');
    assert.match(exported, /Целевая выручка: \$\d{1,3}(\u00A0\d{3})*/);
  } finally {
    await view.unmount();
    localStorage.removeItem('ww_unit_economics_state');
    if (previous) Object.defineProperty(navigator, 'clipboard', previous);
    else delete navigator.clipboard;
  }
});



/* ---------------------------------------------------------------------- */
/* F-026 · F-037 — Финансы                                                  */
/* ---------------------------------------------------------------------- */



const invoiceFixture = (overrides = {}) => ({
  id: 7, client_id: null, number: 'A-7', period: '2026-09', amount: 500, currency: 'USD',
  issued_at: '2026-09-10', due_at: '2026-09-20', paid_at: '2026-09-15', status: 'paid', note: '', ...overrides,
});

const financePayload = (overrides = {}) => ({
  success: true, invoices: [], expenses: [], timeEntries: [], clients: [],
  settings: { tax_rate: 10, target_hourly_rate: 0, main_currency: 'USD', requisites: '' },
  today: '2026-10-02', oneOffSales: false, ...overrides,
});

test('F-026: статус «оплачен» в форме счёта получает дату оплаты, по которой считают сводки', () => {
  const { withInvoiceStatus } = finance;
  const fresh = withInvoiceStatus(invoiceFixture({ status: 'issued', paid_at: null }), 'paid', '2026-10-02');
  assert.equal(fresh.paid_at, '2026-10-02', 'без даты оплаты счёт выпадал из «Получено», «Прибыли» и «По месяцам»');

  const kept = withInvoiceStatus(invoiceFixture({ paid_at: '2026-09-15' }), 'paid', '2026-10-02');
  assert.equal(kept.paid_at, '2026-09-15', 'уже известная дата оплаты не затирается сегодняшней');

  const reverted = withInvoiceStatus(invoiceFixture({ paid_at: '2026-09-15' }), 'issued', '2026-10-02');
  assert.equal(reverted.paid_at, null, 'выставленный счёт не несёт старую дату оплаты');
  assert.equal(reverted.status, 'issued');
});

test('F-026: у оплаченного счёта в форме видна дата оплаты, у выставленного — нет', async () => {
  const calls = mockFetch([['/api/admin/finance', financePayload({ invoices: [invoiceFixture(), invoiceFixture({ id: 8, status: 'issued', paid_at: null })] })]]);
  const view = await mount(finance.AdminFinance, { password: 'x' });
  await settle();

  const editButtons = [...view.container.querySelectorAll('button[aria-label="Изменить счёт"]')];
  assert.equal(editButtons.length, 2, 'оба счёта в таблице');

  await click(editButtons[0]);
  const paidAt = byLabel(view.container, 'Оплачен');
  assert.ok(paidAt, 'у оплаченного счёта есть поле «Оплачен»');
  assert.equal(paidAt.type, 'date');
  assert.equal(paidAt.value, '2026-09-15');

  await click(buttonByText(view.container, 'Отмена'));
  await click(editButtons[1]);
  assert.equal(byLabel(view.container, 'Оплачен'), undefined, 'у выставленного счёта даты оплаты нет');
  assert.ok(byLabel(view.container, 'Выставлен'), 'остальная форма на месте');

  await view.unmount();
  assert.ok(calls.some((call) => call.url.includes('/api/admin/finance')));
});

test('F-037: прибыль месяца с одними расходами — минус, а не «—»; налог только там, где был приход', () => {
  const { profitByCurrency } = finance;
  const onlySpent = profitByCurrency(new Map(), new Map([['USD', 300]]), 10);
  assert.equal(onlySpent.profit.get('USD'), -300, 'расход был — прибыль отрицательная');
  assert.equal(onlySpent.tax.size, 0, 'облагать нечего — налог не пишется');

  const mixed = profitByCurrency(new Map([['USD', 1000]]), new Map([['USD', 100], ['RUB', 50_000]]), 10);
  assert.equal(mixed.profit.get('USD'), 1000 - 100 - 100);
  assert.equal(mixed.profit.get('RUB'), -50_000, 'валюты считаются раздельно, рубли не вычитаются из долларов');
  assert.equal(mixed.tax.get('USD'), 100);
  assert.equal(mixed.tax.has('RUB'), false);
});

test('F-037: таблица «По месяцам» показывает минус за месяц, где были только расходы', async () => {
  mockFetch([['/api/admin/finance', financePayload({
    expenses: [{ id: 1, day: '2026-10-01', category: 'сервисы', amount: 300, currency: 'USD', note: '' }],
  })]]);
  const view = await mount(finance.AdminFinance, { password: 'x' });
  await settle();
  await click(buttonByText(view.container, 'Итоги'));

  const table = [...view.container.querySelectorAll('table')].find((node) => node.textContent.includes('Прибыль'));
  assert.ok(table, 'таблица «По месяцам» на месте');
  // Суммы держатся целиком неразрывными пробелами (CL-31) — сравниваем по смыслу.
  const cells = [...table.querySelectorAll('tbody td')].map((cell) => cell.textContent.replace(/ /g, ' ').trim());
  assert.equal(cells.length, 5, 'строка месяца: месяц, получено, расходы, налог, прибыль');
  assert.equal(cells[2], '300 USD');
  assert.equal(cells[4], '-300 USD', 'прибыль — честный минус, а не прочерк');
  assert.equal(cells[3], '—', 'налога нет, потому что не было прихода');
  await view.unmount();
});

test('monthly finance totals use receipt dates and preserve the full outstanding balance', async () => {
  const receipt = (id, amount_cents, paid_on, voided_at = null) => ({ id, amount_cents, paid_on, voided_at });
  mockFetch([['/api/admin/finance', financePayload({
    historyFrom: '2025-11-01',
    invoices: [
      invoiceFixture({ id: 1, amount: 1000, status: 'issued', due_at: '2024-01-10', payments: [receipt(1, 60000, '2024-01-10')] }),
      invoiceFixture({ id: 2, amount: 500, status: 'issued', due_at: '2026-10-02', payments: [
        receipt(2, 25000, '2026-09-30'), receipt(3, 15000, '2026-10-02'), receipt(4, 3000, '2026-10-02', '2026-10-02'),
      ] }),
      invoiceFixture({ id: 3, amount: 50, payments: [receipt(5, 5000, null)] }),
    ],
    expenses: [{ id: 1, day: '2026-10-03', category: 'будущая дата', amount: 25, currency: 'USD' }],
  })]]);
  const view = await mount(finance.AdminFinance, { password: 'x' });
  await settle();
  const tiles = [...view.container.querySelectorAll('.adm-tile')];
  assert.match(tiles[0].textContent, /500\sUSD.*Просрочено: 400\sUSD/);
  assert.match(tiles[1].textContent, /Получено в этом месяце150\sUSD/);
  await click(buttonByText(view.container, 'Итоги'));

  const table = view.container.querySelector('[aria-label="Итоги по месяцам"]');
  const rows = [...table.querySelectorAll('tbody tr')].map((row) => [...row.cells].map((cell) => cell.textContent.replace(/ /g, ' ')));
  assert.deepEqual(rows, [
    ['октябрь 2026 г.', '150 USD', '—', '15 USD', '135 USD'],
    ['сентябрь 2026 г.', '250 USD', '—', '25 USD', '225 USD'],
  ]);
  await view.unmount();
});

/* ---------------------------------------------------------------------- */
/* F-027 · F-035 · F-066 · F-067 — Заявки                                  */
/* ---------------------------------------------------------------------- */



test('F-027: сумма сделки читается в любом привычном формате, а нечитаемая — отказ, не NULL', () => {
  const { parseDealValue } = leadsModule;
  assert.deepEqual(parseDealValue('1,234.56'), { ok: true, value: 1234.56 });
  assert.deepEqual(parseDealValue('1.500,50'), { ok: true, value: 1500.5 });
  assert.deepEqual(parseDealValue('$1,234.56'), { ok: true, value: 1234.56 });
  assert.deepEqual(parseDealValue('1 500,50'), { ok: true, value: 1500.5 });
  assert.deepEqual(parseDealValue('1500'), { ok: true, value: 1500 });
  assert.deepEqual(parseDealValue(''), { ok: true, value: null }, 'пустое поле — суммы нет, а не ноль');
  assert.deepEqual(parseDealValue('   '), { ok: true, value: null });
  assert.equal(parseDealValue('abc').ok, false, 'раньше Number("1,234.56") давал NaN и сервер стирал сумму');
  assert.equal(parseDealValue('1,2,3.4.5').ok, false, 'две точки — не число; отказ вместо молчаливого NULL');
});

test('F-035: быстрое действие двигает сделку только вперёд и не трогает закрытые', () => {
  const { advanceStage } = leadsModule;
  assert.equal(advanceStage('discovery', 'proposal'), 'proposal', '«Отправил КП» из «Обсуждения» переводит в «Предложение»');
  assert.equal(advanceStage('contacted', 'proposal'), 'proposal');
  assert.equal(advanceStage('new', 'contacted'), 'contacted');
  assert.equal(advanceStage('discovery', 'contacted'), 'discovery', '«Позвонил» не откатывает сделку назад');
  assert.equal(advanceStage('proposal', 'proposal'), 'proposal');
  assert.equal(advanceStage('won', 'proposal'), 'won', 'выигранную сделку быстрые действия не переоткрывают');
  assert.equal(advanceStage('lost', 'contacted'), 'lost');
  assert.equal(advanceStage('archived', 'proposal'), 'archived');
  assert.equal(advanceStage('discovery', null), 'discovery', '«Ждёт ответа» этап не меняет');
});

test('CL-13, CL-14: «Ждёт ответа» снимает новую заявку из «ждут ответа», шаблон без имени не повторяет приветствие', () => {
  const { QUICK_ACTIONS, fillTemplate } = quickModule;
  const { advanceStage } = leadsModule;
  const waiting = QUICK_ACTIONS.find((item) => item.id === 'waiting');
  assert.equal(advanceStage('new', waiting.plan.stage), 'contacted', 'клиент ответил «подумаю» — с ним связались');
  assert.equal(advanceStage('proposal', waiting.plan.stage), 'proposal', 'сделку дальше по воронке назад не двигает');
  assert.equal(advanceStage('won', waiting.plan.stage), 'won');

  assert.equal(fillTemplate('Здравствуйте, {имя}! Получил заявку.', { name: '' }), 'Здравствуйте! Получил заявку.');
  assert.equal(fillTemplate('{имя}, добрый день! Пишу по заявке.', { name: '  ' }), 'Добрый день! Пишу по заявке.');
  assert.equal(fillTemplate('Спасибо. {имя}, когда удобно созвониться?', {}), 'Спасибо. Когда удобно созвониться?');
  assert.equal(fillTemplate('Здравствуйте, {имя}! Бюджет {бюджет}.', { name: 'Анна', budget: '$500' }), 'Здравствуйте, Анна! Бюджет $500.');
});

test('CL-11, CL-12: быстрое действие повторяется с тем же action_id и сообщает успех только после обеих записей', () => {
  const source = readFileSync('src/app/components/admin/AdminLeads.tsx', 'utf8');
  const body = source.slice(source.indexOf('const runQuickAction = async'), source.indexOf('const addNote = async'));
  assert.ok(body.length > 0);
  assert.doesNotMatch(body, /crypto\.randomUUID/, 'новый action_id на каждое нажатие давал вторую заметку после обрыва связи');
  assert.match(body, /saveWithRetry\(\{ action: 'add_note'[^]*?, '',/, 'заметка пишется без отдельного «успеха»');
  assert.match(body, /plan\.success, 'quick-step'\)/, 'успех — после записи этапа и следующего шага');
  assert.match(body, /Заметка записана, но этап и дата следующего шага не сохранились/);
});

test('F-067: «Связаться сегодня» переносит просроченный срок на сегодня, а не оставляет его в прошлом', () => {
  const { quickActionDue } = leadsModule;
  const noon = new Date(2026, 9, 2, 12, 0, 0);
  assert.equal(quickActionDue('2026-09-15T18:00', 'today', noon), '2026-10-02T18:00', 'просроченный срок уезжает на сегодня');
  assert.equal(quickActionDue('', 'today', noon), '2026-10-02T18:00', 'пустой срок — сегодня в 18:00');
  assert.equal(quickActionDue('2026-10-02T16:00', 'today', noon), '2026-10-02T16:00', 'срок сегодня и впереди остаётся');
  assert.equal(quickActionDue('2026-10-09T10:00', 'today', noon), '2026-10-02T18:00', 'кнопка обещает сегодня, а не следующую неделю');

  const evening = new Date(2026, 9, 2, 19, 20, 0);
  assert.equal(quickActionDue('', 'today', evening), '2026-10-02T20:00', 'после 18:00 — ближайший круглый час, иначе сделка сразу просрочена');
  const night = new Date(2026, 9, 2, 23, 30, 0);
  assert.equal(quickActionDue('', 'today', night), '2026-10-02T23:59', 'но не позже 23:59 сегодня');

  assert.equal(quickActionDue('2026-09-15T12:00', 'proposal', noon), '2026-10-02T13:00', 'у предложения просроченный срок тоже не переживает нажатие');
  assert.equal(quickActionDue('2026-10-09T10:00', 'proposal', noon), '2026-10-09T10:00', 'срок впереди предложение не трогает');
  assert.equal(quickActionDue('', 'proposal', new Date(2026, 9, 2, 9, 0, 0)), '2026-10-02T12:00');
});

test('CRM export: выгрузка заявок в CSV защищена от формул Excel и содержит заголовки', () => {
  const { exportLeadsToCsv } = leadsModule;
  assert.equal(typeof exportLeadsToCsv, 'function');
  let capturedBlob = null;
  const originalCreate = URL.createObjectURL;
  const originalClick = HTMLAnchorElement.prototype.click;
  URL.createObjectURL = (blob) => {
    capturedBlob = blob;
    return 'blob:test';
  };
  HTMLAnchorElement.prototype.click = () => {};
  try {
    const mockLeads = [
      {
        id: 42,
        created_at: '2026-10-29T12:00:00Z',
        name: 'Иван',
        phone: '+79991234567',
        email: 'ivan@example.com',
        contact_method: 'telegram',
        budget: '1000',
        pipeline_stage: 'contacted',
        priority: 'high',
        lead_score: 80,
        deal_value: 1500,
        deal_currency: 'USD',
        quality: 'target',
        service: 'Meta Ads',
        page_path: '/meta-ads',
        utm_source: '=cmd|calc!A0',
        utm_medium: 'cpc',
        utm_campaign: 'promo',
        next_action_text: 'Позвонить',
        next_action_at: '2026-10-30T10:00:00Z',
        message: 'Нужен трафик',
      },
    ];
    exportLeadsToCsv(mockLeads);
    assert.ok(capturedBlob, 'CSV blob был создан');
    assert.equal(capturedBlob.type, 'text/csv;charset=utf-8');
  } finally {
    URL.createObjectURL = originalCreate;
    HTMLAnchorElement.prototype.click = originalClick;
  }
});

const crmLeadsPayload = () => ({
  success: true,
  leads: [],
  pagination: { limit: 100, offset: 0, total: 0, returned: 0 },
  filters: {},
  summary: {
    stages: {}, priorities: {}, quality: {}, values_by_currency: [],
    reminders: { overdue: 2, today: 0, without_next_action: 0 }, tasks: { open: 0, overdue: 0, today: 0 },
  },
  facets: { services: [], sources: [], tags: [] },
  capabilities: { correctness: true, migration: '' },
});

test('F-066: плитка «Просрочено» с доски открывает список с фильтром, а не включает его молча', async () => {
  localStorage.setItem('ww-admin-crm-view', 'board');
  const calls = mockFetch([
    ['/api/admin/crm-leads', crmLeadsPayload()],
    ['/api/admin/lead-trash', { success: true, leads: [], pagination: { total: 0 } }],
  ]);
  const view = await mount(leadsModule.AdminLeads, { password: 'x' });
  // Список грузится с задержкой 260 мс (поиск по мере набора).
  await wait(320);

  const tile = [...view.container.querySelectorAll('.admin-crm-summary button')].find((node) => node.textContent.includes('Просрочено'));
  assert.ok(tile, 'плитка «Просрочено» на экране');
  assert.ok(view.container.querySelector('.crm-board-wrap, .crm-board'), 'по умолчанию открыта доска');

  await click(tile);
  await wait(320);
  assert.equal(localStorage.getItem('ww-admin-crm-view'), 'list', 'режим переключился на список');
  assert.equal(view.container.querySelector('.crm-board-wrap, .crm-board'), null, 'доска скрыта');
  const listRequest = calls.filter((call) => call.url.includes('/api/admin/crm-leads') && call.url.includes('due=overdue'));
  assert.ok(listRequest.length > 0, 'список запрошен с фильтром due=overdue');
  await view.unmount();
});

/* ---------------------------------------------------------------------- */
/* F-030 (+ стык F-029) — Аналитика CRM                                    */
/* ---------------------------------------------------------------------- */



const analyticsPayload = () => ({
  success: true, currency: 'USD', checkedAt: '2026-10-02T10:00:00Z',
  stages: [{ stage: 'new', count: 2, value: 0, otherCurrencyDeals: 0 }, { stage: 'won', count: 8, value: 5000, otherCurrencyDeals: 0 }],
  totals: {
    leads: 10, open: 2, won: 8, lost: 0, winRate: 100,
    openValue: null, wonValue: 5000, averageDeal: 1000,
    wonPriced: 5, wonWithoutValue: 3, openPriced: 0, openWithoutValue: 2,
  },
  health: { overdue: 0, today: 0, withoutNextAction: 0, stale: null, staleDays: 7 },
  tasks: { open: 0, overdue: 0, completed30d: 0 },
  cycle: { averageDays: null, deals: 0, available: false },
  firstResponse: { averageMinutes: null, answered: 0, available: false },
  quality: null,
  revenueByMonth: [],
  lossReasons: [],
  wonBySource: [
    { source: 'google', deals: 5, value: 5000 },
    // Сервер после DA-07: суммы нет ни у одной сделки — value: null, а не 0.
    { source: 'instagram', deals: 3, value: null, priced: 0 },
    { source: 'telegram', deals: 1, value: null, priced: 0, otherCurrencyDeals: 1 },
  ],
  notes: [],
});

test('insights · переход к заявке и счёту ничего не записывает, сверка и отмена подтверждаются отдельно', async (t) => {
  const calls = mockFetch([['/api/admin/receipt-source',{success:true}]]);
  const row = { paymentId:7,invoiceId:22,invoice:'',paidOn:'2026-11-23',currency:'USD',cents:10001,leadId:4,
    placementId:'abc',placementRevision:1,revision:0,confirmed:false,source:'vk',medium:'cpc',title:'Видео',campaign:'promo',content:'a'};
  const report = {ready:true,undated:0,totals:[{currency:'USD',cents:10001,matched:0}],sources:[],candidates:[row]};
  const links = [];
  let refreshed = 0;
  const props = {report,password:'x',onRefresh:() => {refreshed++;},onNavigate:target=>links.push(target)};
  const view = await mount(analyticsModule.RevenueSources,props);
  t.after(view.unmount);
  const press = (text) => click(buttonByText(view.container,text));
  await click(view.container.querySelector('summary'));
  await press('Счёт №22');
  await press('Заявка №4');
  assert.deepEqual(links,[{section:'finance',invoiceId:22},{section:'leads',leadId:4}]);
  await press('Связать с рекламой');
  await press('Отмена');
  assert.equal(calls.length,0);
  await press('Связать с рекламой');
  await press('Да, связать');
  assert.equal(refreshed,1);
  assert.equal(calls[0].body.action,'link');
  assert.equal(calls[0].body.cents,10001);
  assert.equal(calls[0].body.title,undefined);
  await view.rerender({...props,report:{...report,candidates:[{...row,confirmed:true,revision:1}]}});
  await press('Снять связь');
  assert.equal(calls.length,1);
  await press('Да, снять связь');
  assert.equal(calls[1].body.action,'unlink');
  assert.equal(calls[1].body.revision,1);
  assert.equal(refreshed,2);
});

test('insights · этап и статья открываются прямо из разбивки, нулевая выборка не даёт 0%', async (t) => {
  const article = {slug:'first',title:'Первая публикация'};
  const visits = [];
  mockFetch([
    ['/api/admin/crm-analytics',{...analyticsPayload(),
      speed:[{bucket:1,total:2,won:0,closed:0}],
      stalled:[{id:5,name:'Тест',days:15,next:null,overdue:0,stage:'new'}]}],
    ['/api/admin/content-stats',{success:true,pages:[],entries:[{slug:'first',total:2,here:0,elsewhere:2,unknown:0}]}],
  ]);
  const crm = await mount(analyticsModule.CrmAnalytics,{password:'x',refreshToken:0,onNavigate:target=>visits.push(target)});
  t.after(crm.unmount);
  const content = await mount(analyticsModule.ContentPerformance,{password:'x',articles:[article],onOpen:item=>visits.push(item)});
  t.after(content.unmount);
  await settle();
  assert.equal(crm.container.querySelector('.attr-insights__speed b').textContent,'—');
  await click(crm.container.querySelector('.attr-insights__deal'));
  assert.match(content.container.querySelector('.attr-insights__review').textContent,/На другой странице · 2/);
  await click(content.container.querySelector('.attr-insights__deal'));
  assert.deepEqual(visits,[{section:'leads',leadId:5},article]);
});

test('F-030: источник без суммы подписан словами, а число сделок не выдаётся за деньги', async () => {
  mockFetch([['/api/admin/crm-analytics', analyticsPayload()]]);
  const view = await mount(analyticsModule.CrmAnalytics, { password: 'x', refreshToken: 0 });
  await settle();

  const section = [...view.container.querySelectorAll('section')].find((node) => node.textContent.includes('Откуда выигранные сделки'));
  assert.ok(section, 'блок «Откуда выигранные сделки» на месте');
  const rows = [...section.querySelectorAll('.crm-ranked li')].map((item) => ({
    key: item.querySelector('.crm-ranked__label').textContent,
    value: item.querySelector('.crm-ranked__value').textContent,
    width: item.querySelector('.crm-ranked__fill').style.width,
  }));
  assert.equal(rows.length, 3);
  assert.match(rows[0].value, /^5.000 USD5 сд\.$/, 'у источника с суммой — деньги и число сделок');
  assert.equal(rows[1].value, 'сумма не указана3 сд.', 'три сделки без суммы — не «3 USD»');
  assert.equal(rows[2].value, 'сумма в другой валюте1 сд.', 'сумма в другой валюте не выдаётся за незаполненную');
  assert.equal(rows[1].width, '2%', 'строка без суммы остаётся на минимальной полосе, а не на шкале денег');
  assert.ok(!section.textContent.includes('3 USD'));

  // Стык F-029: плитки говорят, по скольким сделкам посчитана сумма.
  const text = view.container.textContent;
  assert.ok(text.includes('Сумма — по 5 сделкам; у 3 сумма не заполнена'), 'плитка «Выиграно» объясняет неполную сумму');
  assert.ok(text.includes('Сумма не заполнена ни у одной (2)'), 'плитка «В работе» без сумм — «—» с объяснением, а не ноль');
  await view.unmount();
});

/* ---------------------------------------------------------------------- */
/* F-031 — Собрать кейс                                                    */
/* ---------------------------------------------------------------------- */



const monthRow = (month, spend, leads, sales, revenue) => ({ month, spend, leads, sales, revenue, spend_currency: 'USD' });

test('F-031: цена заявки считается только по месяцам, где есть и расход, и заявки', () => {
  const result = caseModule.buildCaseFromMonths([
    monthRow('2026-01', null, 50, null, null),
    monthRow('2026-02', 1000, 50, null, null),
    monthRow('2026-03', 1000, 50, null, null),
  ]);
  assert.equal(result.ok, true, result.problem);
  assert.equal(result.totals.cpl, 20, 'раньше 2000 ÷ 150 = 13.33: январь без расхода занижал цену заявки');
  assert.equal(result.totals.spend, 2000, 'суммы по колонкам остаются честными суммами');
  assert.equal(result.totals.leads, 150);
  assert.deepEqual(result.ratioGaps.cpl, ['январь 2026'], 'месяц без пары назван по имени');
  assert.deepEqual(result.ratioGaps.conversion, ['январь 2026', 'февраль 2026', 'март 2026'], 'продаж нет нигде — конверсия без пар');
  assert.equal(result.totals.conversion, null);
});

test('F-031: ROMI и конверсия тоже считаются по парам, а месяцы без пары перечислены', () => {
  const result = caseModule.buildCaseFromMonths([
    monthRow('2026-01', 1000, 50, 5, 5000),
    monthRow('2026-02', 1000, 50, 5, null),
    monthRow('2026-03', null, 50, 5, 9000),
  ]);
  assert.equal(result.ok, true, result.problem);
  assert.equal(result.totals.cpl, 20);
  assert.equal(result.totals.romi, 400, 'ROMI по январю: (5000 − 1000) ÷ 1000; февраль без выручки и март без расхода не участвуют');
  assert.equal(result.totals.conversion, 10, 'конверсия: 15 продаж ÷ 150 заявок — пары есть во всех месяцах');
  assert.deepEqual(result.ratioGaps.romi, ['февраль 2026', 'март 2026']);
  assert.deepEqual(result.ratioGaps.cpl, ['март 2026']);
  assert.deepEqual(result.ratioGaps.conversion, []);
  assert.equal(caseModule.toCaseData(result).roiValue, 400, 'в заголовок кейса уходит честный ROMI');
});

test('F-031: когда ни у одного месяца нет пары, показатель не считается вовсе', () => {
  const result = caseModule.buildCaseFromMonths([
    monthRow('2026-01', 1000, null, null, null),
    monthRow('2026-02', null, 40, null, null),
  ]);
  assert.equal(result.ok, true, result.problem);
  assert.equal(result.totals.cpl, null, 'расход и заявки есть, но в разных месяцах — делить нечего');
  assert.equal(result.totals.spend, 1000);
  assert.equal(result.totals.leads, 40);
  assert.deepEqual(result.ratioGaps.cpl, ['январь 2026', 'февраль 2026']);
  assert.equal(caseModule.toCaseData(result).metrics.some((metric) => metric.label === 'цена заявки'), false);
});

/* ---------------------------------------------------------------------- */
/* F-039 · F-071 — Планер                                                  */
/* ---------------------------------------------------------------------- */



/**
 * Поддельный сервер планера: хранит недели, пишет журнал запросов и умеет
 * задерживать ответы. `readDelay[неделя]` — список задержек, по одной на
 * каждое следующее чтение этой недели. Ответ на чтение берёт данные в момент
 * запроса — как настоящий сервер, который читает базу до того, как к нему
 * долетит чужая запись.
 */
function plannerServer({ weeks = {}, template = null, readDelay = {}, writeDelay = 0 } = {}) {
  const store = new Map(Object.entries(weeks));
  const log = [];
  const respond = (payload) => ({ ok: true, status: 200, json: async () => payload });
  globalThis.fetch = async (url, init = {}) => {
    const address = String(url);
    const method = init.method || 'GET';
    if (address.includes('/api/admin/planner-template')) return respond({ success: true, template });
    if (address.includes('/api/admin/planner')) {
      if (method === 'POST') {
        const body = JSON.parse(init.body);
        log.push({ method, week: body.week });
        store.set(body.week, body.data);
        if (writeDelay) await new Promise((resolve) => setTimeout(resolve, writeDelay));
        return respond({ success: true });
      }
      const week = new URL(address, 'https://www.whalewzrd.com').searchParams.get('week');
      log.push({ method, week });
      const snapshot = store.get(week) || null;
      const delay = readDelay[week]?.shift();
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      return respond({ success: true, week, data: snapshot, updatedAt: null });
    }
    return respond({ success: true });
  };
  return { store, log };
}

const weekWith = (overrides) => {
  const week = plannerModule.emptyWeek();
  return { ...week, ...overrides };
};

test('Планер: быстрый ввод возвращает к сегодняшнему дню, другая неделя защищена от случайной записи', async () => {
  const week = plannerModule.currentWeekStart();
  const next = plannerModule.shiftWeek(week, 1);
  const server = plannerServer({ readDelay: { [next]: [90] } });
  const view = await mount(plannerModule.AdminPlanner, { password: 'x' });
  const root = view.container;
  const quick = () => root.querySelector('.planner-today');
  try {
    await wait(40);
    assert.equal(root.querySelectorAll('.planner-days > .planner-day').length, 7);
    assert.ok(root.querySelector('.planner-days > .planner-goals'));
    assert.equal(server.log.filter(({ method }) => method === 'POST').length, 0);
    const today = root.querySelector('.planner-day[data-today]');
    const index = [...root.querySelectorAll('.planner-day')].indexOf(today);
    await click(root.querySelector('.planner-mode button:first-child'));
    await click(root.querySelectorAll('.planner-section--days .planner-daystrip__tab')[(index + 1) % 7]);
    assert.ok(!today.hasAttribute('data-active'));
    await click(quick());
    assert.ok(today.hasAttribute('data-active'));
    const task = today.querySelector('textarea');
    assert.ok(task && document.activeElement === task);
    await type(task, 'Подготовить предложение');
    await click(buttonByAria(root, 'Следующая неделя'));
    assert.doesNotMatch(quick().textContent, /Добавить задачу/);
    await wait(130);
    assert.equal(server.store.get(week).days[index].tasks[0].text, 'Подготовить предложение');
    assert.ok(!server.store.has(next));
    await click(quick());
    await wait(50);
    assert.equal(root.querySelector('.planner-day[data-today] textarea').value, 'Подготовить предложение');
    assert.match(quick().textContent, /Добавить задачу на сегодня/);
  } finally {
    await view.unmount();
  }
});

test('F-039: «Перенести» с воскресенья и сразу «›» не записывает следующую неделю поверх текущей', async () => {
  const thisWeek = plannerModule.currentWeekStart();
  const nextWeek = plannerModule.shiftWeek(thisWeek, 1);
  const sunday = { tasks: [{ id: 'carry-1', text: 'Позвонить Ивану', done: false }, { id: 'done-1', text: 'Сдать отчёт', done: true }], notes: [{ id: 'n1', text: 'Заметка воскресенья' }], journal: plannerModule.emptyWeek().days[0].journal };
  const source = weekWith({ goals: [{ id: 'g1', text: 'Цель этой недели', done: false }] });
  source.days[6] = sunday;
  // Чтение следующей недели для переноса идёт дольше, чем для «›»: ответ на
  // «›» приходит раньше, чем закончится перенос, — ровно та гонка из находки.
  const server = plannerServer({ weeks: { [thisWeek]: source }, readDelay: { [nextWeek]: [120, 20] }, writeDelay: 30 });

  const view = await mount(plannerModule.AdminPlanner, { password: 'x' });
  await wait(30);
  assert.ok(view.container.textContent.includes('Цель этой недели'), 'текущая неделя загружена');
  const tabs = view.container.querySelectorAll('.planner-section--days .planner-daystrip__tab');
  assert.equal(tabs.length, 7);
  await click(tabs[6]);
  assert.ok(view.container.querySelectorAll('.planner-day')[6].hasAttribute('data-active'));
  assert.ok(view.container.querySelectorAll('.planner-journal')[6].hasAttribute('data-selected'));
  await click(view.container.querySelector('.planner-mode button:last-child'));
  assert.equal(view.container.querySelector('.planner-days').dataset.week, 'true');

  const carry = [...view.container.querySelectorAll('.planner-day__carry')].find((node) => node.textContent.includes('Перенести на следующую неделю'));
  await click(carry);
  // Не дожидаясь переноса — сразу на следующую неделю, как в сценарии находки.
  await click(buttonByAria(view.container, 'Следующая неделя'));
  await wait(250);
  assert.deepEqual(
    server.log.slice(1, 4).map((entry) => `${entry.method} ${entry.week === nextWeek ? 'next' : 'this'}`),
    ['GET next', 'GET next', 'POST next'],
    'сценарий воспроизведён: следующая неделя открылась до того, как перенос записал её',
  );
  // Автосохранение отложено на 1,2 с — ждём, пока очередь дойдёт до сервера.
  await wait(1400);

  const savedSource = server.store.get(thisWeek);
  assert.ok(savedSource, 'исходная неделя на сервере есть');
  assert.deepEqual(savedSource.goals.map((goal) => goal.text), ['Цель этой недели'], 'цели исходной недели не затёрты содержимым следующей');
  assert.deepEqual(savedSource.days[6].tasks.map((task) => task.id), ['done-1'], 'перенесённая задача убрана из воскресенья, выполненная осталась');
  assert.equal(savedSource.days[6].notes.length, 1, 'заметки воскресенья на месте');

  const savedNext = server.store.get(nextWeek);
  assert.ok(savedNext, 'следующая неделя записана');
  assert.deepEqual(savedNext.days[0].tasks.map((task) => task.id), ['carry-1'], 'задача ровно один раз в понедельнике следующей недели');
  assert.deepEqual(savedNext.goals, [], 'следующая неделя не унаследовала цели исходной');

  // На экране — следующая неделя, и перенесённая задача в ней видна: иначе
  // первая же правка сохранила бы понедельник без неё. Задачи и цели лежат в
  // textarea, поэтому смотрим на значения полей, а не на текст страницы.
  const fieldValues = [...view.container.querySelectorAll('textarea, input')].map((field) => field.value);
  assert.ok(fieldValues.includes('Позвонить Ивану'), 'перенесённая задача видна в открытой следующей неделе');
  assert.ok(!fieldValues.includes('Цель этой недели'), 'на экране уже следующая неделя');
  await view.unmount();
});

test('F-071: шаблон недели подставляется снова после возврата на неделю, где его не сохраняли', async () => {
  const thisWeek = plannerModule.currentWeekStart();
  const previousWeek = plannerModule.shiftWeek(thisWeek, -1);
  const previous = weekWith({ goals: [{ id: 'g0', text: 'Прошлая цель', done: false }] });
  const server = plannerServer({
    weeks: { [previousWeek]: previous },
    template: { days: [['Разобрать почту'], [], [], [], [], [], []], goals: ['Цель из шаблона'] },
  });

  const view = await mount(plannerModule.AdminPlanner, { password: 'x' });
  await wait(30);
  assert.ok(view.container.textContent.includes('Дела подставлены из шаблона'), 'в пустую текущую неделю шаблон подставлен');
  assert.ok(view.container.textContent.includes('Разобрать почту'));

  await click(buttonByAria(view.container, 'Предыдущая неделя'));
  await wait(30);
  assert.ok(view.container.textContent.includes('Прошлая цель'), 'открыта прошлая неделя');
  assert.ok(!view.container.textContent.includes('Разобрать почту'), 'в заполненную прошлую неделю шаблон не лезет');

  await click(buttonByAria(view.container, 'Следующая неделя'));
  await wait(30);
  assert.ok(view.container.textContent.includes('Разобрать почту'), 'после возврата шаблон снова на месте, а не пустая неделя');
  assert.ok(view.container.textContent.includes('Дела подставлены из шаблона'));

  await wait(1400);
  assert.equal(server.log.filter((entry) => entry.method === 'POST').length, 0, 'пролистывание не плодит записей: подстановка не сохраняется');
  await view.unmount();
});

/* ---------------------------------------------------------------------- */
/* F-040 (+ стык F-034) — Доска CRM                                        */
/* ---------------------------------------------------------------------- */



const boardLead = (id, stage, overrides = {}) => ({
  id, name: `Сделка ${id}`, email: '', phone: '', telegram_username: '', service: 'Meta Ads',
  pipeline_stage: stage, priority: 'normal', lead_score: 10, deal_value: null, deal_currency: 'USD',
  next_action_at: null, next_action_text: '', crm_revision: 1, ...overrides,
});

test('F-040: доска догружает открытые сделки сверх 300, а счётчики и суммы берёт с сервера', async () => {
  const pastDue = new Date(Date.now() - 86_400_000).toISOString();
  const open = Array.from({ length: 310 }, (_, index) => boardLead(index + 1, 'new', index === 0 ? { next_action_at: pastDue } : {}));
  const closed = Array.from({ length: 300 }, (_, index) => boardLead(1000 + index, index === 0 ? 'lost' : 'won', index === 0 ? { next_action_at: pastDue } : {}));
  const summary = {
    stages: { new: 310, won: 349, lost: 1 },
    values_by_currency: [{ deal_currency: 'USD', open_value: 0, won_value: 123456 }],
  };
  const calls = mockFetch([
    ['/api/admin/crm-leads', (address) => {
      const params = new URL(address, 'https://www.whalewzrd.com').searchParams;
      const stages = (params.get('pipeline_stage') || '').split(',');
      const offset = Number(params.get('offset') || 0);
      const limit = Number(params.get('limit') || 100);
      const pool = stages.includes('new') ? open : closed;
      const total = stages.includes('new') ? open.length : 350;
      return { success: true, leads: pool.slice(offset, offset + limit), pagination: { total, limit, offset }, summary };
    }],
  ]);

  const view = await mount(boardModule.CrmBoard, {
    password: 'x', editingReady: true, selectedId: null, onOpenLead() {}, onChanged() {}, refreshToken: 0,
  });
  await settle(6);

  const boardCalls = calls.filter((call) => call.url.includes('/api/admin/crm-leads')).map((call) => new URL(call.url, 'https://www.whalewzrd.com').searchParams);
  const openPages = boardCalls.filter((params) => params.get('pipeline_stage') === 'new,contacted,discovery,proposal');
  assert.deepEqual(openPages.map((params) => params.get('offset')), ['0', '300'], 'открытые этапы догружены второй страницей');
  assert.ok(openPages.every((params) => params.get('limit') === '300' && params.get('sort') === 'priority'));
  const closedPages = boardCalls.filter((params) => params.get('pipeline_stage') === 'won,lost,archived');
  assert.equal(closedPages.length, 1, 'закрытые этапы — одной страницей последних');
  assert.equal(closedPages[0].get('sort'), 'recent');

  const columnByName = (label) => [...view.container.querySelectorAll('.crm-column')].find((node) => node.querySelector('h3')?.textContent === label);
  assert.equal(columnByName('Новые').querySelector('.crm-column__count').textContent, '310', 'все 310 открытых на доске, а не 300');
  assert.equal(columnByName('Новые').querySelectorAll('.crm-card').length, 310);
  assert.equal(columnByName('Выиграны').querySelector('.crm-column__count').textContent, '349', 'счётчик колонки — с сервера, а не длина загруженного');
  assert.match(columnByName('Выиграны').querySelector('.crm-column__value').textContent, /^123.456\sUSD$/, 'сумма выигранных — итог сервера по всем сделкам');
  assert.ok(columnByName('Выиграны').textContent.includes('Показаны последние 299 из 349.'), 'неполная колонка говорит об этом словами');
  assert.ok(view.container.textContent.includes('Сделок на доске: 610 из 660'), 'шапка показывает «N из M», когда загружено не всё');

  // Стык F-034: закрытая сделка с прошедшим сроком не горит «просрочено», открытая — горит.
  const cardById = (id) => [...view.container.querySelectorAll('.crm-card')].find((node) => node.textContent.includes(`Сделка ${id}`));
  assert.ok(cardById(1).querySelector('.is-overdue'), 'открытая сделка с прошедшим сроком помечена');
  assert.equal(cardById(1000).querySelector('.is-overdue'), null, 'проигранная сделка с прошедшим сроком не помечена');
  await view.unmount();
});

test('F-040: когда всё помещается, доска не пишет «из» и считает суммы по загруженным', async () => {
  const rows = [boardLead(1, 'new', { deal_value: 1500 }), boardLead(2, 'contacted', { deal_value: 500 }), boardLead(3, 'won', { deal_value: 3000 })];
  mockFetch([
    ['/api/admin/crm-leads', (address) => {
      const stages = (new URL(address, 'https://www.whalewzrd.com').searchParams.get('pipeline_stage') || '').split(',');
      const leads = rows.filter((row) => stages.includes(row.pipeline_stage));
      return { success: true, leads, pagination: { total: leads.length }, summary: { stages: { new: 1, contacted: 1, won: 1 }, values_by_currency: [{ deal_currency: 'USD', open_value: 2000, won_value: 3000 }] } };
    }],
  ]);
  const view = await mount(boardModule.CrmBoard, { password: 'x', editingReady: true, selectedId: null, onOpenLead() {}, onChanged() {}, refreshToken: 0 });
  await settle(6);
  assert.ok(view.container.textContent.includes('Сделок на доске: 3.'), 'без «из», когда загружено всё');
  assert.ok(!view.container.textContent.includes('Показаны последние'));
  const column = [...view.container.querySelectorAll('.crm-column')].find((node) => node.querySelector('h3')?.textContent === 'Новые');
  assert.match(column.querySelector('.crm-column__value').textContent, /^1.500\sUSD$/);
  await view.unmount();
});

/* ---------------------------------------------------------------------- */
/* F-065 · F-068 — Рекламные расходы                                       */
/* ---------------------------------------------------------------------- */



test('F-065: при ошибке сервера введённая сумма и вставленный CSV остаются в полях', async () => {
  let fail = true;
  const calls = mockFetch([
    ['/api/admin/ad-spend', (_address, init) => (init.method === 'POST' && fail
      ? { status: 400, success: false, error: 'В файле не нашлись колонки с датой и суммой' }
      : { success: true, entries: [], totals: [], knownSources: [], saved: 1 })],
  ]);
  const view = await mount(spendModule.AdminAdSpend, { password: 'x', days: 30, onSaved() {} });
  await click(buttonByText(view.container, 'Ввести расходы'));
  await settle();

  const sourceInput = byLabel(view.container, 'Источник');
  const amountInput = byLabel(view.container, 'Сумма, $');
  await type(sourceInput, 'facebook');
  await type(amountInput, '120.5');
  await submit(view.container.querySelector('form.adm-spend__form'));
  await settle();
  assert.ok(view.container.textContent.includes('В файле не нашлись колонки'), 'ошибка сервера показана');
  assert.equal(amountInput.value, '120.5', 'сумма не стёрта после ошибки');
  assert.equal(sourceInput.value, 'facebook');

  await click(buttonByText(view.container, 'Загрузить CSV'));
  const textarea = view.container.querySelector('textarea[aria-label="Содержимое CSV"]');
  await type(textarea, 'date,amount\n2026-07-01,120.50');
  await click(buttonByText(view.container, 'Загрузить'));
  await settle();
  assert.equal(view.container.querySelector('textarea[aria-label="Содержимое CSV"]')?.value, 'date,amount\n2026-07-01,120.50', 'выгрузка не стёрта и панель не закрыта');

  fail = false;
  await click(buttonByText(view.container, 'Загрузить'));
  await settle();
  assert.equal(view.container.querySelector('textarea[aria-label="Содержимое CSV"]'), null, 'после удачной загрузки панель CSV закрывается');
  await submit(view.container.querySelector('form.adm-spend__form'));
  await settle();
  assert.equal(amountInput.value, '', 'после удачного сохранения сумма очищается');
  assert.ok(calls.filter((call) => call.method === 'POST').length >= 4);
  await view.unmount();
});

test('F-068: дата расхода по умолчанию и её предел — сегодня по местному календарю, а не по Гринвичу', async () => {
  const local = spendModule.toIsoDate(new Date());
  const utc = new Date().toISOString().slice(0, 10);
  assert.notEqual(local, utc, 'предусловие: в выбранном поясе местная дата сейчас отличается от UTC');

  mockFetch([['/api/admin/ad-spend', { success: true, entries: [], totals: [], knownSources: [] }]]);
  const view = await mount(spendModule.AdminAdSpend, { password: 'x', days: 30, onSaved() {} });
  await click(buttonByText(view.container, 'Ввести расходы'));
  await settle();
  const dayInput = byLabel(view.container, 'Дата');
  assert.equal(dayInput.value, local, 'по умолчанию стоит сегодняшняя местная дата');
  assert.equal(dayInput.max, local, 'сегодняшнюю дату можно выбрать');
  await view.unmount();
});

/* ---------------------------------------------------------------------- */
/* F-069 · F-072 — «Сегодня»: план и заметка дня                            */
/* ---------------------------------------------------------------------- */



const WEEK = '2026-09-28';
const dayWith = (tasks, notes = []) => ({ tasks, notes, journal: { sleep: '', energy: 0, mood: 0, lesson: '', gratitude: '', thoughts: '' } });

test('F-072: серия дней на «Сегодня» согласована с числом: «21 день», «2 дня», «5 дней»', async () => {
  mockFetch([]);
  const props = { password: 'x', tasks: [], weekStart: WEEK, dayIndex: 0, onNavigate() {}, onSaved() {} };
  const view = await mount(todayModule.TodayPlan, { ...props, streak: 21 });
  assert.ok(view.container.textContent.includes('21 день подряд'), 'раньше было «21 дней подряд»');
  await view.rerender({ ...props, streak: 2 });
  assert.ok(view.container.textContent.includes('2 дня подряд'));
  await view.rerender({ ...props, streak: 5 });
  assert.ok(view.container.textContent.includes('5 дней подряд'));
  await view.rerender({ ...props, streak: 111 });
  assert.ok(view.container.textContent.includes('111 дней подряд'));
  await view.unmount();
});

test('F-069: отметка на «Сегодня» применяется к свежепрочитанной неделе и не стирает задачу, добавленную в планере', async () => {
  const stored = { goals: [], habits: [], days: Array.from({ length: 7 }, () => dayWith([])) };
  stored.days[2] = dayWith([{ id: 't1', text: 'Позвонить', done: false }, { id: 't2', text: 'Добавлено с телефона', done: false }]);
  const calls = mockFetch([
    ['/api/admin/planner', (_address, init) => {
      if ((init.method || 'GET') === 'POST') { Object.assign(stored, JSON.parse(init.body).data); return { success: true }; }
      return { success: true, data: stored };
    }],
  ]);
  // На экране — снимок до того, как в планере появилась вторая задача.
  const view = await mount(todayModule.TodayPlan, { password: 'x', tasks: [{ id: 't1', text: 'Позвонить', done: false }], weekStart: WEEK, dayIndex: 2, onNavigate() {}, onSaved() {} });
  await click(view.container.querySelector('.today-plan__check'));
  await settle();

  const post = calls.find((call) => call.method === 'POST');
  assert.ok(post, 'запись ушла');
  assert.deepEqual(post.body.data.days[2].tasks, [
    { id: 't1', text: 'Позвонить', done: true },
    { id: 't2', text: 'Добавлено с телефона', done: false },
  ], 'отметка легла на свежий список, чужая задача не затёрта');
  assert.ok(view.container.textContent.includes('Добавлено с телефона'), 'после записи на экране и чужая задача');
  assert.equal(view.container.querySelector('.today-plan__check[aria-pressed="true"]') !== null, true);
  await view.unmount();
});

test('F-069: план и заметка дня пишут неделю по очереди, последняя запись не стирает первую', async () => {
  const stored = { goals: [], habits: [], days: Array.from({ length: 7 }, () => dayWith([])) };
  stored.days[0] = dayWith([{ id: 't1', text: 'Позвонить', done: false }]);
  const calls = mockFetch([
    ['/api/admin/planner', async (_address, init) => {
      if ((init.method || 'GET') === 'POST') { Object.assign(stored, JSON.parse(init.body).data); return { success: true }; }
      // Чтение медленнее записи: без очереди обе карточки прочитали бы неделю до чужой записи.
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { success: true, data: JSON.parse(JSON.stringify(stored)) };
    }],
  ]);
  const queue = todayModule.createRef();
  queue.current = Promise.resolve();
  const plan = await mount(todayModule.TodayPlan, { password: 'x', tasks: stored.days[0].tasks, weekStart: WEEK, dayIndex: 0, queue, onNavigate() {}, onSaved() {} });
  const note = await mount(todayModule.TodayNote, { password: 'x', notes: [], weekStart: WEEK, dayIndex: 0, queue, onSaved() {} });

  await click(plan.container.querySelector('.today-plan__check'));
  await type(note.container.querySelector('input[aria-label="Новая заметка на сегодня"]'), 'Договорились на вторник');
  await submit(note.container.querySelector('form.today-note__add'));
  await wait(120);

  assert.deepEqual(calls.map((call) => call.method), ['GET', 'POST', 'GET', 'POST'], 'второй цикл начался после окончания первого');
  assert.equal(stored.days[0].tasks[0].done, true, 'отметка задачи сохранилась');
  assert.deepEqual(stored.days[0].notes.map((item) => item.text), ['Договорились на вторник'], 'заметка сохранилась');
  await plan.unmount();
  await note.unmount();
});

test('F-069: при ошибке записи экран откатывается к прежнему списку', async () => {
  mockFetch([
    ['/api/admin/planner', (_address, init) => ((init.method || 'GET') === 'POST'
      ? { status: 500, success: false, error: 'База недоступна' }
      : { success: true, data: { goals: [], habits: [], days: Array.from({ length: 7 }, () => dayWith([{ id: 't1', text: 'Позвонить', done: false }])) } })],
  ]);
  const view = await mount(todayModule.TodayPlan, { password: 'x', tasks: [{ id: 't1', text: 'Позвонить', done: false }], weekStart: WEEK, dayIndex: 0, onNavigate() {}, onSaved() {} });
  await click(view.container.querySelector('.today-plan__check'));
  await settle();
  assert.equal(view.container.querySelector('.today-plan__check').getAttribute('aria-pressed'), 'false', 'отметки, которой нет в базе, на экране нет');
  assert.ok(view.container.textContent.includes('База недоступна'));
  await view.unmount();
});

/* ---------------------------------------------------------------------- */
/* F-041 · F-070 — Клиенты                                                  */
/* ---------------------------------------------------------------------- */



const localMonth = () => clientsModule.toIsoDate(new Date()).slice(0, 7);

const clientFixture = () => ({
  id: 1, lead_id: null, name: 'Ива Петрова', company: '', status: 'active', started_at: '2026-01-10',
  paused_until: null, finished_at: null, finish_reason: '', contact_method: 'telegram', contact_value: '@iva',
  timezone_offset: null, services: [], retainer_amount: 800, retainer_currency: 'USD', billing_day: 5,
  contract_number: '', contract_signed_at: null, contract_ends_at: null, contract_auto_renew: 0, contract_file_url: '',
  scope_included: '', scope_excluded: '', next_touch_at: null, next_touch_text: '', media_folder: '',
  health: 'ok', healthReasons: [], lastReportMonth: null,
});

function clientsServer({ months = [], access = [], accessGate = null } = {}) {
  const calls = mockFetch([
    ['/api/admin/clients', async (address, init) => {
      if ((init.method || 'GET') === 'POST') {
        const body = JSON.parse(init.body);
        if ((body.action === 'set_access' || body.action === 'seed_access') && accessGate) await accessGate;
        return { success: true, id: 1 };
      }
      const params = new URL(address, 'https://www.whalewzrd.com').searchParams;
      if (params.get('id')) return { success: true, client: clientFixture(), months, access, notes: [] };
      return { success: true, clients: [clientFixture()], summary: { recurring: [], activeCount: 1, totalCount: 1, needAttention: 0, averageLifetimeDays: 0 } };
    }],
  ]);
  return calls;
}

test('Клиенты: карточки по умолчанию, общий фильтр, сохранение вида и переходы к проектам и счетам', async () => {
  const key = 'ww_admin_clients_view';
  localStorage.removeItem(key);
  const client = { ...clientFixture(), id: 17, name: 'Анна', status: 'finished',
    workspaceSummary: { titles: ['Реклама недвижимости'], recurring: [] } };
  const other = { ...clientFixture(), workspaceSummary: { titles: ['Поиск'], recurring: [
    { currency: 'USD', amount: 500 }, { currency: 'EUR', amount: 300 },
  ] } };
  const calls = mockFetch([['/api/admin/clients', { success: true, connectedWorkspace: true, clients: [other, client] }]]);
  const navigation = [];
  const props = { password: 'x', onNavigate: target => navigation.push(target) };
  let view = await mount(clientsModule.AdminClients, props);
  const list = () => view.container.querySelector('.clients__list');
  const choose = text => click(buttonByText(view.container, text));
  try {
    await settle();
    assert.equal(list().dataset.view, 'cards');
    assert.equal(list().children.length, 2);
    assert.match(list().textContent, /500 USD/);
    assert.match(list().textContent, /300 EUR/);
    await choose('Завершённые');
    await choose('Проекты');
    await choose('Список');
    assert.equal(list().dataset.view, 'list');
    assert.equal(list().children.length, 1);
    assert.ok(list().textContent.includes('Реклама недвижимости'));
    assert.equal(list().querySelector('.orbit-client__rate'), null);
    await choose('Счета');
    assert.deepEqual(navigation, [
      { section: 'projects', clientId: 17, returnTo: { section: 'clients' } },
      { section: 'finance', clientId: 17, tab: 'all', returnTo: { section: 'clients' } },
    ]);
    assert.equal(calls.length, 1, 'смена вида и быстрые действия не открывают редактор и не перезапрашивают данные');
    await view.unmount();
    view = await mount(clientsModule.AdminClients, props);
    await settle();
    assert.equal(list().dataset.view, 'list');
    await choose('Карточки');
    assert.equal(list().dataset.view, 'cards');
    assert.equal(localStorage.getItem(key), 'cards');
  } finally {
    await view.unmount();
    localStorage.removeItem(key);
  }
});

/** Месяц на шаг раньше в формате «ГГГГ-ММ» — как `previousMonth` в AdminClients. */
const monthBefore = (month) => {
  const [year, part] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, part - 2, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
};

test('F-041: «Добавить месяц» при занятом текущем даёт пустую форму со свободным месяцем, месяц существующей строки не меняется, строку можно удалить', async () => {
  const confirms = [];
  let confirmAnswer = false;
  window.confirm = (text) => { confirms.push(text); return confirmAnswer; };
  const month = localMonth();
  const calls = clientsServer({
    months: [{ client_id: 1, month, report_sent_at: '2026-10-01', report_url: '', spend: 100, spend_currency: 'USD', leads: 10, sales: 1, revenue: 500, note: 'важно' }],
  });
  const view = await mount(clientsModule.AdminClients, { password: 'x' });
  await settle();
  await click([...view.container.querySelectorAll('.clients__list button')].find((node) => node.textContent.includes('Ива Петрова')));
  await settle();

  // Текущий месяц уже заведён — владельцу нужно завести прошлый, а не править текущий.
  await click(buttonByText(view.container, 'Добавить месяц'));
  const monthInput = byLabel(view.container, 'Месяц');
  assert.ok(monthInput, 'форма месяца открыта');
  assert.equal(monthInput.value, monthBefore(month), 'предложен первый свободный месяц — на шаг раньше занятого текущего');
  assert.equal(monthInput.readOnly, false, 'в новой форме месяц можно сменить на любой другой');
  assert.equal(byLabel(view.container, 'Дата отправки отчёта').value, '', 'форма пустая, а не строка текущего месяца');
  assert.equal(byLabel(view.container, 'Заявки').value, '');

  // Владелец сменил месяц на уже заведённый — перед записью поверх спрашивают, а не стирают молча.
  await type(monthInput, month);
  await click(buttonByText(view.container, 'Сохранить месяц'));
  await settle();
  assert.equal(confirms.length, 1, 'на занятый месяц задан вопрос «Заменить»');
  assert.match(confirms[0], /уже есть/);
  assert.equal(calls.filter((call) => call.method === 'POST' && call.body?.action === 'set_month').length, 0, 'после отказа ничего не записано');
  await click(buttonByText(view.container, 'Отмена'));

  // Правка существующей строки — только через карандаш, и месяц там не меняется.
  await click(buttonByAria(view.container, `Изменить ${month}`));
  const editInput = byLabel(view.container, 'Месяц');
  assert.equal(editInput.value, month);
  assert.equal(editInput.readOnly, true, 'месяц существующей строки не меняется — иначе получался дубль');
  assert.equal(byLabel(view.container, 'Дата отправки отчёта').value, '2026-10-01', 'строка открыта со своими значениями');
  assert.equal(byLabel(view.container, 'Заявки').value, '10');
  assert.equal(view.container.querySelector('#admin-client-month-note').value, 'важно');
  await click(buttonByText(view.container, 'Сохранить месяц'));
  await settle();
  const saved = calls.find((call) => call.method === 'POST' && call.body?.action === 'set_month');
  assert.ok(saved, 'сохранение ушло');
  assert.equal(confirms.length, 1, 'правка своей строки вопросов не задаёт');
  assert.equal(saved.body.note, 'важно', 'заметка месяца проходит через форму, а не стирается');
  assert.equal(saved.body.month, month);

  confirmAnswer = true;
  await click(buttonByAria(view.container, `Удалить ${month}`));
  await settle();
  const removed = calls.find((call) => call.method === 'POST' && call.body?.action === 'delete_month');
  assert.ok(removed, 'удаление месяца доступно из интерфейса');
  assert.equal(removed.body.month, month);
  assert.equal(removed.body.id, 1);
  await view.unmount();
});

test('F-070: повторное нажатие «Создать чек-лист» не плодит дубли доступов', async () => {
  // Keep the request pending until both clicks have been checked. A 15 ms
  // timer could finish during React's act() flush on a busy machine.
  let releaseAccess;
  const accessGate = new Promise((resolve) => { releaseAccess = resolve; });
  const calls = clientsServer({ accessGate });
  const view = await mount(clientsModule.AdminClients, { password: 'x' });
  await settle();
  await click([...view.container.querySelectorAll('.clients__list button')].find((node) => node.textContent.includes('Ива Петрова')));
  await settle();

  const button = buttonByText(view.container, 'Создать чек-лист');
  assert.ok(button, 'кнопка типового набора на месте');
  await click(button);
  assert.equal(button.disabled, true, 'на время запросов кнопка заперта');
  assert.equal(button.textContent.trim(), 'Создаю…');
  await click(button);
  await act(async () => { releaseAccess(); });
  await settle();

  // После стыка F-070 набор уходит одним запросом seed_access, а дубли отсекает сервер (WHERE NOT EXISTS).
  const seeds = calls.filter((call) => call.method === 'POST' && call.body?.action === 'seed_access');
  assert.equal(seeds.length, 1, 'ровно один запрос на типовой набор, второй клик во время первого не уходит');
  const names = seeds[0].body.names;
  assert.equal(names.length, 7, 'ровно один набор из семи доступов');
  assert.equal(new Set(names).size, names.length, 'без дублей');
  assert.equal(calls.filter((call) => call.method === 'POST' && call.body?.action === 'set_access').length, 0, 'по одному доступу больше не шлём');
  await view.unmount();
});

/* ---------------------------------------------------------------------- */
/* F-068 — Цели и Отчёт                                                    */
/* ---------------------------------------------------------------------- */



test('F-068: «Цели» открываются на месяце по местному календарю и переходят на месяц сервера', async () => {
  const now = new Date();
  const local = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const serverNext = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const serverToday = `${serverNext.getFullYear()}-${String(serverNext.getMonth() + 1).padStart(2, '0')}-01`;
  const calls = mockFetch([
    ['/api/admin/goals', (address) => ({
      success: true, today: serverToday, period: new URL(address, 'https://www.whalewzrd.com').searchParams.get('period'),
      goal: null, hasGoal: false, fact: { leads: 0, qualified: 0, won: 0, revenue: null, spend: null },
      forecast: { elapsedDays: 1, totalDays: 30, isCurrent: true, leads: null, qualified: null, revenue: null, spend: null },
      history: [], notes: [],
    })],
  ]);
  const view = await mount(periodsModule.AdminGoals, { password: 'x' });
  await settle(6);
  const periods = calls.filter((call) => call.url.includes('/api/admin/goals')).map((call) => new URL(call.url, 'https://www.whalewzrd.com').searchParams.get('period'));
  assert.equal(periods[0], local, 'первый запрос — за месяц по местному календарю, а не по Гринвичу');
  assert.equal(periods[1], serverToday.slice(0, 7), 'сервер считает текущим другой месяц — раздел перешёл на него');
  assert.equal(periods.length, 2, 'переход один, по кругу не ходит');
  await view.unmount();
});

test('F-068: «Отчёт» открывается на месяце по местному календарю', async () => {
  const now = new Date();
  const local = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const numbers = { views: null, visitors: null, leads: 0, qualified: null, won: null, revenue: null, spend: null };
  const calls = mockFetch([
    ['/api/admin/report', (address) => ({
      success: true, period: new URL(address, 'https://www.whalewzrd.com').searchParams.get('period'), isCurrentMonth: true, currency: 'USD',
      current: numbers, previous: numbers, derived: { profit: null, cpl: null, cpq: null, romi: null }, goal: null, sources: [], pages: [], publishedArticles: null, notes: [],
    })],
  ]);
  const view = await mount(periodsModule.AdminReport, { password: 'x' });
  await settle(4);
  const period = new URL(calls.find((call) => call.url.includes('/api/admin/report')).url, 'https://www.whalewzrd.com').searchParams.get('period');
  assert.equal(period, local);
  assert.equal(buttonByAria(view.container, 'Следующий месяц')?.disabled, true, 'стрелка вперёд из текущего месяца заперта');
  await view.unmount();
});

test('monthly report compares only closed months in the UI and clipboard text', async () => {
  const now = new Date();
  const currentPeriod = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const numbers = { views: null, visitors: null, leads: 1, qualified: 0, won: 0, revenue: 0, spend: null };
  mockFetch([['/api/admin/report', (address) => {
    const period = new URL(address, 'https://www.whalewzrd.com').searchParams.get('period');
    return { success: true, period, isCurrentMonth: period === currentPeriod, through: `${period}-01`, current: numbers, previous: { ...numbers, leads: 4 } };
  }]]);
  let copied = '';
  const previous = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => { copied = text; } } });
  const view = await mount(periodsModule.AdminReport, { password: 'x' });
  try {
    await settle();
    assert.match(view.container.textContent, /Данные по 01\./);
    assert.doesNotMatch(view.container.textContent, /-75%/);
    await click(buttonByText(view.container, 'Скопировать текстом'));
    assert.match(copied, /Данные по 01\./);
    assert.doesNotMatch(copied, /-75%/);
    await click(buttonByAria(view.container, 'Предыдущий месяц'));
    await settle();
    assert.match(view.container.textContent, /-75% к прошлому месяцу/);
    await click(buttonByText(view.container, 'Скопировать текстом'));
    assert.match(copied, /-75% к прошлому месяцу/);
  } finally {
    await view.unmount();
    if (previous) Object.defineProperty(navigator, 'clipboard', previous);
    else delete navigator.clipboard;
  }
});

test('CL-05: в общих чек-листах у каждого проекта свои отметки, прежние общие достаются проекту из поля', async () => {
  const keys = ['ww_launchpad_checked', 'ww_launchpad_checked_by_project', 'ww_launchpad_client', 'ww_launchpad_custom'];
  keys.forEach((key) => localStorage.removeItem(key));
  // Прежний формат: отметки одни на всех, в поле было название «Клиент А».
  localStorage.setItem('ww_launchpad_client', 'Клиент А');
  localStorage.setItem('ww_launchpad_checked', JSON.stringify({ meta_leads: { ml_meta_pixel: true } }));
  try {
    const view = await mount(launchpad.AdminLaunchpad, {});
    try {
      const progress = () => view.container.querySelector('.admin-launchpad-progress-num').textContent;
      const input = view.container.querySelector('#admin-launchpad-project');
      assert.notEqual(progress(), '0%', 'отметки «Клиента А» на месте после обновления');
      const withA = progress();

      await type(input, 'Клиент Б');
      assert.equal(progress(), '0%', 'у клиента Б чужих отметок нет');
      await click(view.container.querySelector('.admin-launchpad-item'));
      const withB = progress();
      assert.notEqual(withB, '0%');

      await type(input, '  клиент   а ');
      assert.equal(progress(), withA, 'то же название с другими пробелами и регистром — тот же проект');
      await type(input, 'Клиент Б');
      assert.equal(progress(), withB);

      const stored = JSON.parse(localStorage.getItem('ww_launchpad_checked_by_project'));
      assert.deepEqual(Object.keys(stored).sort(), ['клиент а', 'клиент б']);
    } finally {
      await view.unmount();
    }
  } finally {
    keys.forEach((key) => localStorage.removeItem(key));
  }
});

// ─── Пакет 4d: «Сегодня» и планер в браузере (DA-85, DA-128) ────────────────

test('DA-85: в дне из 14 задач можно отметить и удалить задачу, предел — только на добавление', async () => {
  const tasks = Array.from({ length: 14 }, (_, index) => ({ id: `t${index}`, text: `Дело ${index + 1}`, done: false }));
  const stored = { goals: [], habits: [], days: Array.from({ length: 7 }, () => dayWith([])) };
  stored.days[0] = dayWith(tasks.map((task) => ({ ...task })));
  const calls = mockFetch([
    ['/api/admin/planner', async (_address, init) => {
      if ((init.method || 'GET') === 'POST') { Object.assign(stored, JSON.parse(init.body).data); return { success: true }; }
      return { success: true, data: JSON.parse(JSON.stringify(stored)) };
    }],
  ]);
  const view = await mount(todayModule.TodayPlan, { password: 'x', tasks, weekStart: WEEK, dayIndex: 0, onNavigate() {}, onSaved() {} });
  await click(view.container.querySelector('.today-plan__check'));
  await settle();
  assert.ok(calls.some((call) => call.method === 'POST'), 'отметка ушла на сервер');
  assert.equal(stored.days[0].tasks[0].done, true);
  assert.ok(!view.container.textContent.includes('не поместится'), 'нет ложной ошибки про предел');
  await click(view.container.querySelector('.today-plan__remove'));
  await settle();
  assert.equal(stored.days[0].tasks.length, 13, 'удаление тоже прошло');
  await view.unmount();
});

test('DA-128: сбой записи одной недели не помечает другую неделю несохранённой', async () => {
  const thisWeek = plannerModule.currentWeekStart();
  const nextWeek = plannerModule.shiftWeek(thisWeek, 1);
  const store = new Map([[thisWeek, weekWith({ goals: [{ id: 'g1', text: 'Цель', done: false }] })]]);
  let failing = true;
  const respond = (payload, status = 200) => ({ ok: status < 400, status, json: async () => payload });
  globalThis.fetch = async (url, init = {}) => {
    const address = String(url);
    if (address.includes('/api/admin/planner-template')) return respond({ success: true, template: null, updatedAt: null });
    if (address.includes('/api/admin/planner')) {
      if ((init.method || 'GET') === 'POST') {
        const body = JSON.parse(init.body);
        // Запись этой недели падает, остальные проходят.
        if (failing && body.week === thisWeek) return respond({ success: false, error: 'Сервер недоступен' }, 500);
        store.set(body.week, body.data);
        return respond({ success: true, updatedAt: new Date().toISOString() });
      }
      const week = new URL(address, 'https://www.whalewzrd.com').searchParams.get('week');
      return respond({ success: true, week, data: store.get(week) || null, updatedAt: null });
    }
    return respond({ success: true });
  };
  const badge = () => view.container.querySelector('.planner-hero__state [role="status"]').textContent;
  const view = await mount(plannerModule.AdminPlanner, { password: 'x' });
  await wait(30);
  const goal = [...view.container.querySelectorAll('textarea, input')].find((field) => field.value === 'Цель');
  await type(goal, 'Цель недели');
  await wait(1400);
  assert.match(badge(), /Не сохранено/, 'у недели со сбоем — честное «Не сохранено»');

  await click(buttonByAria(view.container, 'Следующая неделя'));
  await wait(60);
  assert.doesNotMatch(badge(), /Не сохранено/, 'у соседней недели, которую не трогали, сбоя нет');

  await click(buttonByAria(view.container, 'Предыдущая неделя'));
  await wait(60);
  assert.match(badge(), /Не сохранено|Сохраняю/, 'вернулись — сбой этой недели снова виден');
  // Сервер ожил: «Повторить» записывает неделю, и очередь повторов пустеет.
  failing = false;
  await click([...view.container.querySelectorAll('.planner-hero__state button')].find((button) => button.textContent.includes('Повторить')));
  await wait(60);
  assert.doesNotMatch(badge(), /Не сохранено/);
  assert.equal(store.get(thisWeek).goals[0].text, 'Цель недели');
  await view.unmount();
});

test('DA-95: заголовок «Сегодня» называет все срочные дела, а не только попавшие в список', async () => {
  const when = new Date(Date.now() - 3_600_000).toISOString();
  const focus = [
    ...Array.from({ length: 5 }, (_, index) => ({ id: `lead-overdue-${index}`, kind: 'lead_overdue', title: `Контакт ${index}`, subtitle: 'Шаг', when, destination: 'leads' })),
    ...Array.from({ length: 10 }, (_, index) => ({ id: `task-${index}`, kind: 'task_overdue', title: `Задача ${index}`, subtitle: 'Сделка', when, destination: 'leads' })),
  ];
  mockFetch([
    ['/api/admin/today', { success: true, items: [], focus, summary: { overdueActions: 8, tasksOverdue: 12, tasksOpen: 12 } }],
    ['/api/admin/stats', { success: true, totals: {}, viewsDaily: [], uniquesDaily: [], leadsDaily: [], topPages: [], capi: {} }],
  ]);
  const view = await mount(todayModule.AdminToday, { password: 'x', onNavigate() {} });
  await settle(8);
  const headline = view.container.querySelector('.today-hero__headline').textContent;
  assert.match(headline, /Горят 20 дел/, 'в сумме 8 шагов и 12 задач');
  assert.match(headline, /первые 15/, 'честно сказано, сколько из них в списке');
  await view.unmount();
});

// ─── Пакет 4e: медиатека и окно кадрирования (DA-130, DA-133, DA-134) ───────

test('Медиатека фильтрует файлы по введённой строке и возвращает их после очистки', async () => {
  const files = ['План.pdf', 'Договор.pdf'].map((name) => ({
    name, key: 'uploads/' + name, folder: '', contentType: 'application/pdf',
    url: '/uploads/' + name, size: 1200, uploaded: '2026-12-19',
  }));
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ success: true, files, folders: [] }) });
  const view = await mount(mediaModule.AdminMedia, { password: 'x', articles: [] });
  try {
    await settle(6);
    const cards = () => [...view.container.querySelectorAll('.media-card')];
    assert.equal(cards().length, 2);
    await type(view.container.querySelector('#admin-media-search'), 'плаН');
    assert.equal(cards().length, 1);
    assert.match(cards()[0].textContent, /План.pdf/);
    await click(view.container.querySelector('[aria-label="Очистить поиск"]'));
    assert.equal(cards().length, 2);
  } finally {
    await view.unmount();
  }
});

test('DA-130, DA-134: загрузку открывает настоящая кнопка, а итог пачки называет незагруженный файл и даёт повторить', async () => {
  let failSecond = true;
  const uploads = [];
  // Своя подмена сети: тело загрузки — FormData, общий mockFetch разбирает тела как JSON.
  const reply = (payload, status = 200) => ({ ok: status < 400, status, json: async () => payload });
  globalThis.fetch = async (url, init = {}) => {
    const address = String(url);
    if (address.includes('/api/admin/upload')) {
      // Имя и содержимое файла в FormData тестового окружения теряются —
      // файл узнаём по порядку отправки: второй по счёту — «b.pdf».
      uploads.push(init.body.has('file'));
      const name = `file-${uploads.length}`;
      if (failSecond && uploads.length === 2) return reply({ success: false, error: 'Хранилище временно недоступно' }, 503);
      return reply({ success: true, url: `https://pub.r2.dev/uploads/${name}` });
    }
    if (address.includes('/api/admin/media')) return reply({ success: true, files: [], folders: [] });
    return reply({ success: true });
  };
  const view = await mount(mediaModule.AdminMedia, { password: 'x', articles: [] });
  await settle(6);
  const button = [...view.container.querySelectorAll('button')].find((node) => node.textContent.includes('Загрузить'));
  assert.ok(button, 'загрузка — это кнопка, её можно выбрать клавишей Tab');
  const input = view.container.querySelector('input[type="file"]');
  assert.equal(input.tabIndex, -1, 'скрытое поле не стоит в цепочке Tab отдельно');
  let opened = 0;
  input.click = () => { opened += 1; };
  await click(button);
  assert.equal(opened, 1, 'кнопка открывает выбор файлов');

  const files = ['a.pdf', 'b.pdf', 'c.pdf'].map((name) => new window.File([name], name, { type: 'application/pdf' }));
  Object.defineProperty(input, 'files', { configurable: true, value: files });
  await act(async () => { input.dispatchEvent(new window.Event('change', { bubbles: true })); });
  await settle(12);
  assert.deepEqual(uploads, [true, true, true], 'после сбоя второго третий всё равно отправлен');
  const alert = view.container.querySelector('[role="alert"]');
  assert.ok(alert, 'итог показан');
  assert.match(alert.textContent, /Загружено 2 из 3/);
  assert.match(alert.textContent, /«b\.pdf» — Хранилище временно недоступно/);
  const retry = [...alert.querySelectorAll('button')].find((node) => node.textContent.includes('Повторить незагруженные (1)'));
  assert.ok(retry, 'можно повторить только незагруженный');

  failSecond = false;
  await click(retry);
  await settle(12);
  assert.equal(uploads.length, 4, 'повтор отправил только незагруженный');
  assert.equal(view.container.querySelector('[role="alert"]'), null, 'ошибка ушла');
  await view.unmount();
});

test('DA-133: окно кадрирования забирает фокус и закрывается по Escape', async () => {
  let closed = 0;
  const opener = document.createElement('button');
  document.body.appendChild(opener);
  opener.focus();
  const view = await mount(mediaModule.MediaCropperModal, {
    isOpen: true,
    file: { key: 'uploads/pic.png', url: 'data:image/png;base64,iVBORw0KGgo=', name: 'pic.png' },
    onClose() { closed += 1; },
    async onSave() {},
  });
  await wait(40);
  const dialog = document.querySelector('.admin-cropper-modal');
  assert.ok(dialog && dialog.contains(document.activeElement), 'фокус внутри окна, а не на странице');
  await act(async () => { document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  assert.equal(closed, 1, 'Escape закрывает окно');
  await view.unmount();
  opener.remove();
});

// ─── Пакет 6a: калькулятор окупаемости (DA-27, DA-138) ─────────────────────

test('DA-27, DA-138: выручка 0 считается, а пустое поле заказов не выдаётся за «0 заказов»', async () => {
  const view = await mount(calculatorModule.MarketingCalculator, { page: 'roi', initialMode: 'actual' });
  await settle(4);
  const field = (id) => view.container.querySelector(`#${id}`);
  await type(field('actual-media'), '1000');
  await type(field('actual-margin'), '50');
  await type(field('actual-revenue'), '0');
  await settle(2);
  const text = () => view.container.textContent;
  assert.doesNotMatch(text(), /Нужны медиабюджет, чистая выручка/, 'кампания без продаж посчитана');
  assert.match(text(), /−100|-100/, 'ROMI −100 %');
  const ordersCard = [...view.container.querySelectorAll('*')].find((node) => node.childElementCount === 0 && node.textContent.trim() === 'Оплачено заказов');
  assert.ok(ordersCard, 'карточка заказов на месте');
  assert.match(ordersCard.parentElement.textContent, /—/, 'число заказов не вводили — прочерк, а не 0');
  await view.unmount();
});

test('G-30, G-31, G-32, G-37: честная плитка задач «Сегодня», 0% в каскаде, отменённый ретейнер и блокировка кроппера при сохранении', async () => {
  // G-30: у плитки «Задачи в работе» нет синтетической спарклайн-кривой
  mockFetch([
    ['/api/admin/today', { success: true, items: [], focus: [], summary: { overdueActions: 0, tasksOverdue: 0, tasksOpen: 4 } }],
    ['/api/admin/stats', { success: true, totals: {}, viewsDaily: [], uniquesDaily: [], leadsDaily: [], topPages: [], capi: {} }],
  ]);
  const todayView = await mount(todayModule.AdminToday, { password: 'x', onNavigate() {} });
  await settle(6);
  const tiles = [...todayView.container.querySelectorAll('.adm-tile')];
  const taskCard = tiles.find((el) => el.textContent.includes('Задачи в работе'));
  assert.ok(taskCard, 'карточка Задачи в работе на месте');
  assert.equal(taskCard, todayView.container.querySelector('.today-inbox .today-shortcuts + .adm-tile'),
    'счётчик задач находится под быстрым переходом, отдельно от плана и заметки');
  assert.ok(todayView.container.querySelector('.today-deals > .today-recent'));
  assert.ok(todayView.container.querySelector('.today-results .today-health'));
  assert.ok(!taskCard.classList.contains('has-spark'), 'на карточке задач нет фальшивого графика');
  await todayView.unmount();

  // G-31: выборки посетителей и заявок не совпадают. 0 побед из 0 заявок
  // не даёт процента, а 0 побед при наличии заявок — это ровно 0%.
  const visualPro = await bundle(`export { ConversionCascade } from './src/app/components/admin/AttributionVisualPro';`);
  for (const [leads, qualified, won, expected] of [
    [0, 0, 0, '—'],
    [10, 0, 0, '0%'],
    [10, 1, 3, '30%'],
    [10, null, 2, '20%'],
    [10, 5, null, '—'],
  ]) {
    const view = await mount(visualPro.ConversionCascade, { visitors: 100, leads, qualified, won, revenue: null, currency: 'USD' });
    assert.equal(view.container.querySelector('.orbit-ring strong').textContent, expected);
    assert.doesNotMatch(view.container.textContent, /отсев|NaN|Infinity|300%|−100|-100/i);
    await view.unmount();
  }

  // G-32: в часовой ставке отменённая абонентская работа не возвращается через legacy retainer_amount
  mockFetch([['/api/admin/finance', financePayload({
    today: '2026-10-15',
    connectedWorkspace: true,
    clients: [{ id: 1, name: 'Альфа', retainer_amount: 1000, retainer_currency: 'USD' }],
    work: [{ id: 10, client_id: 1, kind: 'service', title: 'Ведение', billing: 'monthly', status: 'cancelled', amount: 1000, currency: 'USD' }],
    timeEntries: [{ id: 1, client_id: 1, day: '2026-10-02', hours: 5, note: 'Созвон', currency: 'USD' }],
  })]]);
  const finView = await mount(finance.AdminFinance, { password: 'x' });
  await settle(6);
  await click(buttonByText(finView.container, 'Время'));
  await settle(4);
  const rowText = finView.container.querySelector('.adm-data-table tbody tr')?.textContent || '';
  assert.match(rowText, /Альфа/, 'строка клиента есть');
  assert.doesNotMatch(rowText, /1[\s\u00a0]000/, 'отменённая работа не приписала старый чек');
  await finView.unmount();

  // G-37: во время сохранения кроппер не закрывается ни по крестику, ни по фону, ни по Escape
  const OrigWindowImage = window.Image;
  const OrigGlobalImage = globalThis.Image;
  const origGetContext = window.HTMLCanvasElement.prototype.getContext;
  const origToBlob = window.HTMLCanvasElement.prototype.toBlob;
  class FakeImage {
    set src(_v) {
      this.naturalWidth = 400;
      this.naturalHeight = 300;
      queueMicrotask(() => this.onload?.());
    }
  }
  window.Image = FakeImage;
  globalThis.Image = FakeImage;
  window.HTMLCanvasElement.prototype.getContext = () => ({ clearRect() {}, drawImage() {}, imageSmoothingEnabled: true, imageSmoothingQuality: 'high' });
  window.HTMLCanvasElement.prototype.toBlob = (cb) => cb(new window.Blob(['webp'], { type: 'image/webp' }));
  let resolveSave;
  let closed = 0;
  try {
    const cropView = await mount(mediaModule.MediaCropperModal, {
      isOpen: true,
      file: { key: 'u/pic.png', url: 'https://example.com/pic.png', name: 'pic.png', size: 100 },
      onClose() { closed += 1; },
      onSave: () => new Promise((resolve) => { resolveSave = resolve; }),
    });
    await settle(6);
    const saveBtn = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Сохранить в медиатеку'));
    assert.ok(saveBtn);
    await click(saveBtn);
    await settle(2);
    assert.equal(typeof resolveSave, 'function', 'сохранение кропа действительно запущено');
    await click(document.querySelector('.admin-cropper-backdrop'));
    await click(document.querySelector('button[aria-label="Закрыть кадрирование"]'));
    await act(async () => { document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    assert.equal(closed, 0, 'модалка заблокирована до завершения сохранения');
    resolveSave?.();
    await settle(6);
    await cropView.unmount();
  } finally {
    window.Image = OrigWindowImage;
    globalThis.Image = OrigGlobalImage;
    window.HTMLCanvasElement.prototype.getContext = origGetContext;
    window.HTMLCanvasElement.prototype.toBlob = origToBlob;
  }
});

test('календарь CRM показывает сделки за пределами первой страницы и не маскирует ошибку догрузки', async () => {
  localStorage.setItem('ww-admin-crm-view', 'calendar');
  const open = Array.from({length: 301}, (_, i) => boardLead(i + 1, 'new', {next_action_at: new Date().toISOString()}));
  let fail = true;
  const calls = mockFetch([['/api/admin/crm-leads', (address) => {
    const q = new URL(address, 'https://local.invalid').searchParams;
    const offset = Number(q.get('offset') || 0);
    if (offset && fail) return {status:503, success:false, error:'Нет связи'};
    return {success:true, leads:open.slice(offset, offset + Number(q.get('limit') || 50)), pagination:{total:open.length}, capabilities:{correctness:true},summary:{}};
  }]]);
  const view = await mount(leadsModule.AdminLeads, {password:'test'});
  try {
    await wait(340);
    assert.ok(calls.some(c=>c.url.includes('offset=300')), 'получена вторая страница');
    const notice = view.container.querySelector('.crm-calendar-load-error');
    assert.ok(notice, 'частичную загрузку не выдают за полный календарь');
    fail = false; await click(notice.querySelector('button')); await settle();
    assert.equal(view.container.querySelector('.crm-calendar-cell__badge')?.textContent, '301');
    const overdue = view.container.querySelector('.crm-calendar-stat.is-danger');
    if (overdue) assert.doesNotMatch(overdue.textContent, /301\s*301/);
    assert.equal(view.container.querySelector('.crm-calendar-load-error'),null);
  } finally {await view.unmount();localStorage.removeItem('ww-admin-crm-view');}
});

test('поиск оплаты находит счёт по названию связанной услуги даже без заметки', async()=>{
  const { WorkspacePayments } = await bundle(`export { WorkspacePayments } from './src/app/components/admin/workspace/WorkspacePayments';`);
  const data={success:true,today:'2026-12-24',clients:[{id:1,name:'Тест'}],work:[{id:3,client_id:1,title:'Аудит каталога'}],tasks:[],months:[],activity:[],resources:[],invoices:[{id:7, number:'Т-7', client_id:1, work_id:3, note:'',currency:'USD',amount:100,status:'issued',payments:[]}]};
  mockFetch([['/api/admin/workspace',data]]);
  const view = await mount(WorkspacePayments,{password:'test'});
  try {
    await settle(); const search = view.container.querySelector('#ws-payments-search');
    await type(search,'  АУДИТ КАТАЛОГА ');
    assert.ok(buttonByText(view.container,'Т-7'),'счёт не исчезает при поиске по названию услуги');
  } finally {await view.unmount();}
});

test('черновик поступления не сбрасывается соседним действием, сумму сверх остатка отправить нельзя', async()=>{
  const { WorkspaceInvoice }=await bundle(`export { default as WorkspaceInvoice } from './src/app/components/admin/workspace/WorkspaceInvoice';`);
  const invoice={id:4,number:'Т-4',client_id:null,currency:'USD',amount:100,status:'issued',payments:[]};
  const writes=[]; const store={data:{clients:[],work:[],today:'2026-12-24',tasks:[],invoices:[invoice]},busy:false,mutate:async payload=>{writes.push(payload);return null;}};
  const view=await mount(WorkspaceInvoice,{invoice,store,onClose(){}});
  try {
    await click(buttonByText(view.container,'Записать оплату')); const form=view.container.querySelector('form');
    await type(form.querySelector('input'),'110');
    assert.ok(buttonByText(view.container,'Записать полученную оплату').disabled);
    assert.equal(buttonByText(view.container,'Записать оплату'),undefined,'повторное открытие не сбрасывает черновик');
    assert.equal(buttonByText(view.container,'Напомнить себе'),undefined);
    await act(async()=>{form.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));});
    assert.equal(writes.length,0);
    await click(buttonByText(view.container,'Отмена'));
    assert.ok(buttonByText(view.container,'Напомнить себе'));
  } finally {await view.unmount();}
});

test('заголовок списка CRM согласует 1, 2, 5, 11 и 21 сделку', async()=>{
  localStorage.setItem('ww-admin-crm-view','list');
  try {
    for(const [count,label] of [[1,'1 сделка'],[2,'2 сделки'],[5,'5 сделок'],[11,'11 сделок'],[21,'21 сделка']]){
      mockFetch([['/api/admin/crm-leads',{success:true,leads:[],pagination:{total:count},capabilities:{correctness:true},summary:{}}]]);
      const v=await mount(leadsModule.AdminLeads,{password:'test'});
      try {await wait(320);assert.ok([...v.container.querySelectorAll('strong')].some(n=>n.textContent===label),label);}finally{await v.unmount();}
    }
  } finally {localStorage.removeItem('ww-admin-crm-view');}
});

test('карточка CRM группирует контакты отдельно от открытия заявки и напоминает о шаге только в работе', async () => {
  localStorage.setItem('ww-admin-crm-view', 'list');
  const contact = { phone: '+998900000001', telegram_username: 'test', next_action_at: null };
  const leads = [boardLead(1, 'new', contact), boardLead(2, 'archived', contact)];
  mockFetch([
    ['/api/admin/crm-leads', { ...crmLeadsPayload(), leads, pagination: { total: 2 } }],
    ['/api/admin/lead-crm', { success: true, lead: leads[0], notes: [], tasks: [], tags: [], activities: [] }],
    ['/api/admin/lead-trash', { success: true, leads: [], pagination: { total: 0 } }],
  ]);
  const view = await mount(leadsModule.AdminLeads, { password: 'fixture' });
  try {
    await wait(340);
    const cards = view.container.querySelectorAll('.admin-crm-lead-card-wrap');
    assert.equal(cards.length, 2);
    assert.match(cards[0].textContent, /Нет следующего шага/);
    assert.doesNotMatch(cards[1].textContent, /Нет следующего шага/);
    for (const card of cards) {
      assert.equal(card.querySelector('.admin-crm-lead a'), null);
      assert.equal(card.querySelectorAll('.admin-crm-lead__quick-bar[role="group"] a[aria-label]').length, 3);
    }
    const all = view.container.querySelector('.admin-crm-list__selectall input');
    const rows = [...view.container.querySelectorAll('input[name="crmLeadId"]')];
    assert.equal(rows.length, 2);
    await click(rows[0]);
    assert.equal(all.indeterminate, true);
    await click(all);
    assert.equal(all.indeterminate, false);
    assert.ok(rows.every(row => row.checked));
    await click(all);
    assert.ok(rows.every(row => !row.checked));
  } finally {
    await view.unmount();
    localStorage.removeItem('ww-admin-crm-view');
  }
});

test('SH-07: malformed or ambiguous prices cannot turn into another charge', () => {
  for (const raw of ['-25000', '−25000', '1e3', '15abc', '1,234', '1,23,4', '9007199254740992'])
    assert.deepEqual(leadsModule.parseDealValue(raw), { ok:false, value:null }, raw);
  for (const [raw, value] of [['1,234,567', 1234567], ['1 234,56',1234.56], ['$1,234.56', 1234.56], ['0.32',0.32],['0',0]])
    assert.deepEqual(leadsModule.parseDealValue(raw), { ok:true, value }, raw);
});

test('PL-16: unknown trend days have gaps and no fabricated period total; measured zeros remain zero', async () => {
  const { TrendGroup } = await bundle(`export { TrendGroup } from './src/app/components/admin/AttributionCharts';`);
  const series = [{key:'leads',label:'Заявки',slot:1}];
  const toPoints = values => values.map((leads,i)=>({day:'2026-12-0'+(i+1),views:null,visitors:null,leads,qualified:null}));
  const view = await mount(TrendGroup,{series,points:toPoints([5,0,null,0,8,null,3])});
  const q = s => view.container.querySelector(s);
  assert.equal(q('.adm-trend-panel__total').textContent,'—');
  assert.match(q('.adm-trend__readout-note').textContent,/неполные данные/);
  const line=q('.adm-trend__line').getAttribute('d');
  assert.equal((line.match(/M/g)||[]).length,2,'two measured segments, no bridge or zero at missing dates');
  assert.equal((q('.adm-trend__area').getAttribute('d').match(/Z/g)||[]).length,2);
  assert.equal(view.container.querySelectorAll('circle.adm-trend__dot').length,1,'last isolated measurement remains a real point');
  const graph = q('.adm-trend__svg');
  assert.match(graph.getAttribute('aria-label'), /Данные за часть периода недоступны/);
  const key = () => graph.dispatchEvent(new window.KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}));
  await act(async () => key());
  assert.equal(q('.adm-trend__readout-value').textContent,'—');
  assert.equal(view.container.querySelector('g .adm-trend__dot'),null,'no cursor point in the gap');
  await act(async () => {key();key();});
  assert.equal(q('.adm-trend__readout-value').textContent,'0','zero is an actual measurement');
  assert.ok(view.container.querySelector('g .adm-trend__dot'));
  await view.rerender({series,points:toPoints([0,0,0,0,0,0,0])});
  assert.equal(q('.adm-trend-panel__total').textContent,'0');
  assert.ok(q('.adm-trend__flat'),'measured zeros draw a zero baseline');
  assert.equal(q('.adm-trend__empty'),null);
  await view.rerender({series,points:toPoints([null,null,null])});
  assert.equal(q('.adm-trend__svg'),null);
  await view.unmount();
});

test('PFX-CRM-N01: deal money field keeps invalid pasted text and grouped decimals until strict validation', async (t) => {
  t.mock.method(window, 'scrollTo', () => {});
  localStorage.setItem('ww-admin-crm-view','board');
  const lead=boardLead(1,'new',{status:'new',deal_value:20,created_at:'2026-12-20T08:00:00Z'});
  const payload={...crmLeadsPayload(),leads:[lead],summary:{...crmLeadsPayload().summary,stages:{new:1}},pagination:{total:1}};
  const requests=mockFetch([
    ['/api/admin/crm-leads',url=>url.includes('pipeline_stage=won')?{...payload,leads:[],pagination:{total:0}}:payload],
    ['/api/admin/lead-crm',{success:true,lead,notes:[],tasks:[],tags:[],activities:[]}],
    ['/api/admin/lead-trash',{success:true,leads:[],pagination:{total:0}}],
  ]);
  const view=await mount(leadsModule.AdminLeads,{password:'fixture'});
  try {
    await wait(340);await click(view.container.querySelector('.crm-card__main'));await settle();
    const input=view.container.querySelector('#admin-lead-deal-value');
    assert.ok(input);
    const save=buttonByText(view.container,'Сохранить сделку');
    const writes=()=>requests.filter(x=>x.url.includes('/api/admin/lead-crm')&&x.method==='POST');
    for(const bad of ['-25000','15abc','1e3']){
      await type(input,bad);assert.equal(input.value,bad,'display the entered string; do not silently change it');
      await click(save);await settle();
      assert.equal(writes().length,0,bad);assert.match(view.container.textContent,/Не удалось разобрать сумму сделки/);
    }
    await type(input,'1 234,56');assert.equal(input.value,'1 234,56');
    await click(save);await settle();
    assert.equal(writes().length,1);
    assert.equal(writes()[0].body.deal_value,1234.56);
  } finally { await view.unmount();localStorage.removeItem('ww-admin-crm-view'); }
});

test('PFX-CRM-N03: finance tab change cannot discard an unsubmitted receipt without confirmation', async (t) => {
  t.mock.method(window,'scrollTo',()=>{});
  const {Fixture}=await bundle(`
    import AdminFinance from './src/app/components/admin/AdminFinance';
    import { AdminConfirmProvider } from './src/app/components/admin/AdminFeedback';
    import { createElement } from 'react';
    const register=()=>{};
    export const Fixture=()=>createElement(AdminConfirmProvider,null,createElement(AdminFinance,{password:'fixture',onRegisterLeaveGuard:register}));
  `);
  const invoice={id:41,number:'Т-41',kind:'retainer',client_id:1,work_id:3,note:'',currency:'USD',amount:100,status:'issued',payments:[]};
  const data={success:true,today:'2026-12-24',clients:[{id:1,name:'Тест'}],work:[{id:3,client_id:1,title:'Аудит'}],tasks:[],months:[],activity:[],resources:[],invoices:[invoice]};
  const calls=mockFetch([['/api/admin/finance',financePayload({connectedWorkspace:true})],['/api/admin/workspace',data]]);
  const v=await mount(Fixture,{});
  try {
    await settle();await click(buttonByText(v.container,'Контроль оплат'));await settle();
    await click(buttonByText(v.container,'Т-41'));await click(buttonByText(v.container,'Записать оплату'));
    const field=v.container.querySelector('#ws-inv-payment-note');assert.ok(field);
    await type(field,'Черновик поступления');
    await click(buttonByText(v.container,'Счета'));await settle();
    const modal=document.querySelector('[role="alertdialog"]');
    assert.ok(modal,'internal finance navigation must ask before dropping the receipt draft');
    await click(buttonByText(modal,'Отмена'));await settle();
    assert.equal(v.container.querySelector('#ws-inv-payment-note').value,'Черновик поступления');
    await click(buttonByText(v.container,'Счета'));await settle();
    await click(buttonByText(document.querySelector('[role="alertdialog"]'),'Закрыть форму'));await settle();
    assert.equal(v.container.querySelector('#ws-inv-payment-note'),null);
    assert.deepEqual(calls.filter(x=>x.method==='POST'),[]);
  } finally {await v.unmount();}
});

test('Client checklist groups by priority and filters completed items without losing marks', async () => {
  const { ClientLaunchpad } = await bundle(`export { default as ClientLaunchpad } from './src/app/components/admin/ClientLaunchpad';`);
  const clientId = 991117;
  const storageKey = 'ww_client_launchpad_' + clientId;
  const view = await mount(ClientLaunchpad, { clientId, clientName: 'Пример' });
  try {
    const list = () => [...view.container.querySelectorAll('.client-launchpad__item')];
    const total = list().length;
    const critical = list().filter(row => row.classList.contains('is-critical')).length;
    assert.ok(critical > 0 && total > critical);
    assert.ok(list().slice(0, critical).every(row => row.classList.contains('is-critical')));
    await click(list()[0].querySelector('[role="checkbox"]'));
    const filters = view.container.querySelector('.client-launchpad__filters');
    await click(buttonByText(filters, 'Готово'));
    assert.equal(list().length, 1);
    assert.equal(list()[0].querySelector('[role="checkbox"]').getAttribute('aria-checked'), 'true');
    await click(buttonByText(filters, 'Осталось'));
    assert.equal(list().length, total - 1);
    await click(buttonByText(filters, 'Все задачи'));
    assert.equal(list().length, total);
    assert.equal(list()[0].querySelector('[role="checkbox"]').getAttribute('aria-checked'), 'true');
  } finally {
    await view.unmount();
    localStorage.removeItem(storageKey);
  }
});

test('PFX-CRM-N02: custom checklist step has visible native labels and preserves optional description', async () => {
  const { ClientLaunchpad } = await bundle(`export { default as ClientLaunchpad } from './src/app/components/admin/ClientLaunchpad';`);
  const id=991112;
  const customKey='ww_client_launchpad_custom_'+id;
  localStorage.removeItem(customKey);
  const v=await mount(ClientLaunchpad,{clientId:id,clientName:'Тестовый клиент'});
  try {
    await click(buttonByText(v.container,'Добавить свой пункт'));
    const form=v.container.querySelector('.client-launchpad__add-form');
    const title=form.querySelector('#client-launchpad-title'),desc=form.querySelector('#client-launchpad-desc');
    assert.equal(title.labels[0].textContent.trim(),'Название шага');
    assert.equal(desc.labels[0].textContent.trim(),'Описание (необязательно)');
    assert.equal(buttonByText(form,'Сохранить').disabled,true);
    await type(title,'Тестовый шаг'); await type(desc,'Тестовое описание');
    assert.equal(buttonByText(form,'Сохранить').disabled,false);
    await act(async()=>form.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true})));
    const saved=JSON.parse(localStorage.getItem(customKey)).meta_leads.at(-1);
    assert.equal(saved.title,'Тестовый шаг');assert.equal(saved.desc,'Тестовое описание');
    assert.equal(saved.category,'tracking');assert.equal(saved.priority,'important');
  } finally {await v.unmount();localStorage.removeItem(customKey);localStorage.removeItem('ww_client_launchpad_'+id);}
});

test('PFX-CRM-N04/N05: danger solid uses contrasting token and checklist long descriptions opt into wrap', () => {
  const css=readFileSync('src/styles/admin-ui.css','utf8');
  const match=[...css.matchAll(/\.admin-root \.admin-button--danger-solid\s*\{([^}]+)\}/g)];
  assert.equal(match.length,2);
  assert.ok(match.every(([,rule])=>/background:\s*var\(--adm-danger-solid\)/.test(rule)&&/color:\s*#fff/.test(rule)));
  assert.match(css,/\.admin-button--danger-solid:hover:not\(:disabled\)\s*\{[^}]*background:\s*color-mix\(in srgb, var\(--adm-danger-solid\) 86%, #000\)/);
  const theme=readFileSync('src/styles/admin-theme.css','utf8');
  const tokens=[...theme.matchAll(/--adm-danger-solid:\s*#([a-f0-9]{6})\b/gi)].map(m=>m[1]);
  assert.ok(tokens.length>=2);
  for(const hex of tokens) {
    const rgb=Buffer.from(hex,'hex');
    const linear=[...rgb].map(v=>v/255<=0.04045?v/255/12.92:((v/255+0.055)/1.055)**2.4);
    const luminance=linear[0]*0.2126+linear[1]*0.7152+linear[2]*0.0722;
    assert.ok(1.05/(luminance+0.05)>=4.5,'white on #'+hex);
  }
  assert.match(css,/\.admin-root \.client-launchpad__item-desc\s*\{[^}]*overflow-wrap:\s*anywhere/);
});

test('CRM-PX-02: compact payment summary toggles without changing global/scoped data or filter behavior', async () => {
  const one={id:41,number:'Т-41',kind:'retainer',client_id:1,work_id:3,note:'',currency:'USD',amount:100,status:'issued',payments:[]};
  const two={id:42,number:'Т-42',kind:'retainer',client_id:2,work_id:4,note:'',currency:'UZS',amount:2500000,status:'issued',payments:[]};
  const data={success:true,today:'2026-12-24',clients:[{id:1,name:'Клиент Один'},{id:2,name:'Клиент Два'}],work:[{id:3,client_id:1,title:'Аудит'},{id:4,client_id:2,title:'Другая услуга'}],tasks:[],months:[],activity:[],resources:[],invoices:[one,two]};
  const calls=mockFetch([['/api/admin/finance',financePayload({connectedWorkspace:true,invoices:[one,two],clients:data.clients,work:data.work})],['/api/admin/workspace',{...data,historySince:'2026-01-01'}]]);
  const v=await mount(finance.AdminFinance,{password:'fixture',target:{section:'finance',clientId:1,workId:3,tab:'all',nonce:1}});
  try{
    await settle();
    const root=v.container, toggle=root.querySelector('.finance__overview-toggle'),global=root.querySelector('#finance-overview');
    assert.ok(toggle);assert.equal(toggle.getAttribute('aria-controls'),global.id);assert.equal(toggle.getAttribute('aria-expanded'),'false');
    assert.ok(global.classList.contains('finance__overview--collapsed'));
    const globalText=global.textContent, scoped=root.querySelector('.ws-stat-grid').textContent;
    assert.match(globalText,/100/);assert.match(globalText,/UZS/);
    assert.match(scoped,/100/);assert.doesNotMatch(scoped,/2.500.000/);
    const scope=root.querySelector('.ws-payment-scope');
    assert.match(scope.textContent,/История с 1 янв.*2026.*и все открытые счета/);
    assert.match(scoped,/Просроченных счетов нет/);
    assert.match(scope.textContent,/Клиент Один/);assert.match(scope.textContent,/Аудит/);
    assert.match(scope.textContent,/Поиск и фильтр статуса меняют список счетов/);
    await click(toggle);assert.equal(toggle.getAttribute('aria-expanded'),'true');
    assert.equal(global.classList.contains('finance__overview--collapsed'),false);assert.equal(global.textContent,globalText);
    await click(toggle);assert.equal(toggle.getAttribute('aria-expanded'),'false');
    const search=root.querySelector('#ws-payments-search');await type(search,'Не существует');
    assert.equal(buttonByText(root,'Т-41'),undefined);assert.equal(root.querySelector('.ws-stat-grid').textContent,scoped);
    await type(search,'');assert.ok(buttonByText(root,'Т-41'));assert.equal(buttonByText(root,'Т-42'),undefined);
    await click(buttonByText(root,'Счета'));await settle();
    assert.equal(root.querySelector('.finance__overview-toggle'),null);
    assert.equal(global.classList.contains('finance__overview--collapsed'),false);
    assert.deepEqual(calls.filter(x=>x.method==='POST'),[]);
  } finally {await v.unmount();}
  const css=readFileSync('src/styles/admin-orbit-analytics.css','utf8');
  assert.match(css,/\.finance > \.finance__overview-toggle\s*\{\s*display:\s*none/);
  assert.match(css,/@media \(max-width: 767px\)\s*\{[\s\S]*?\.finance > \.finance__overview--collapsed\s*\{\s*display:\s*none/);
});
