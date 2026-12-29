import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { build, transform } from 'esbuild';

// Обработчики админки проходят через ограничитель частоты, который в Cloudflare
// живёт на глобальном `caches`. В Node его нет — подставляем пустой кеш.
globalThis.caches ??= { default: { match: async () => undefined, put: async () => {} } };

// `fresh` даёт модулю уникальный текст, поэтому import() отдаёт новый экземпляр,
// а не закешированный. Нужно там, где модуль держит собственный кеш состояния
// схемы: иначе колонки первой тестовой базы утекли бы в следующую.
async function importTypeScript(path, { fresh = false } = {}) {
  const compiled = await build({entryPoints:[path],bundle:true,platform:'node',format:'esm',target:'es2022',write:false});
  const text = compiled.outputFiles[0].text;
  const code = fresh ? text+'\n//'+randomUUID() : text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

class D1StatementAdapter {
  constructor(database, sql, values = []) {
    this.database = database;
    this.sql = sql;
    this.values = values;
  }

  bind(...values) {
    return new D1StatementAdapter(this.database, this.sql, values);
  }

  async first() {
    return this.database.prepare(this.sql).get(...this.values) ?? null;
  }

  async all() {
    return { success: true, results: this.database.prepare(this.sql).all(...this.values) };
  }

  async run() {
    const result = this.database.prepare(this.sql).run(...this.values);
    return {
      success: true,
      meta: {
        changes: Number(result.changes || 0),
        last_row_id: Number(result.lastInsertRowid || 0),
      },
    };
  }
}

class D1DatabaseAdapter {
  constructor(database) {
    this.database = database;
  }

  prepare(sql) {
    return new D1StatementAdapter(this.database, sql);
  }

  async batch(statements) {
    this.database.exec('BEGIN IMMEDIATE');
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      this.database.exec('COMMIT');
      return results;
    } catch (error) {
      this.database.exec('ROLLBACK');
      throw error;
    }
  }
}

function createLeadDatabase({ softDelete = true } = {}) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  const migrations = [
    'migrations/0005_meta_outbox.sql',
    'migrations/0008_leads_and_page_stats.sql',
    'migrations/0009_leads_dedupe_quality.sql',
    'migrations/0010_leads_meta_quality.sql',
    'migrations/0011_leads_utm.sql',
    'migrations/0012_admin_control_center.sql',
    'migrations/0014_crm_workspace.sql',
    'migrations/0015_lead_consent_receipts.sql',
    'migrations/0017_crm_correctness.sql',
    'migrations/0019_lead_ingestion_idempotency.sql',
  ];
  if (softDelete) migrations.push('migrations/0020_leads_soft_delete.sql');
  for (const migration of migrations) {
    sqlite.exec(readFileSync(migration, 'utf8'));
  }
  return { sqlite, d1: new D1DatabaseAdapter(sqlite) };
}

// Полная схема, как в production: все миграции по порядку, ничего не пропущено.
// Отдельно от createLeadDatabase, который намеренно останавливается на 0020 и
// проверяет работу до поздних миграций. Нужна потому, что приём заявки ведёт
// себя по-разному в зависимости от набора колонок, и путь «все миграции
// применены» — это ровно тот, что работает у посетителей.
function createProductionLeadDatabase() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  const files = readdirSync('migrations').filter((name) => name.endsWith('.sql')).sort();
  for (const file of files) sqlite.exec(readFileSync(`migrations/${file}`, 'utf8'));
  return { sqlite, d1: new D1DatabaseAdapter(sqlite) };
}

// Обработчики Pages Functions импортируют соседние модули по относительным
// путям, которые из data:-URL не резолвятся. Поэтому их собираем целиком.
async function bundleTypeScript(path) {
  const result = await build({
    entryPoints: [path],
    bundle: true,
    format: 'esm',
    target: 'es2022',
    platform: 'neutral',
    write: false,
  });
  const code = `${result.outputFiles[0].text}\n//${randomUUID()}`;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

const TRASH_ENV_PASSWORD = 'trash-test-password';

// Execute the actual submit callback with browser dependencies replaced. This
// isolates failure handling from animation/layout and sends no live lead.
/** Ответ API, подтверждающий запись заявки в базу (DA-40). */
function confirmedLeadResponse() {
  return new Response(JSON.stringify({ success: true, durable: true }), { headers: { 'Content-Type': 'application/json' } });
}

async function makeBrowserFormSubmit(file, overrides = {}) {
  const { readLeadConfirmation } = await bundleTypeScript('src/app/utils/leadRetryQueue.ts');
  const source = readFileSync(file, 'utf8');
  const start = source.indexOf('  const handleSubmit = useCallback(');
  const end = source.indexOf('\n  const ', start + 1);
  assert.ok(start >= 0 && end > start, 'the form submit callback must be present');
  const calls = { submitting: [], notices: [], formResets: [], queued: [], tracked: [], timers: [] };
  const dependencies = {
    useCallback: (callback) => callback,
    setNotice: (notice) => calls.notices.push(notice),
    agreed: true,
    submittingRef: { current: false },
    submitFormRef: { current: null },
    restoreSubmitFocus: { current: false },
    document: { getElementById: () => null, referrer: '' },
    window: {
      location: { pathname: '/meta-ads', href: 'https://www.whalewzrd.com/meta-ads' },
      setTimeout: (callback) => { calls.timers.push(callback); return calls.timers.length; },
    },
    crypto: { randomUUID: () => 'form-event-id' },
    createEventId: () => 'form-event-id',
    scheduleLeadRetry: () => {},
    readLeadRetryAfter: () => undefined,
    console: { error: () => {}, warn: () => {} },
    setIsSubmitting: (value) => calls.submitting.push(value),
    getTurnstileToken: async () => 'test-token',
    setVerificationFailed: () => {},
    getMetaBrowserContext: () => ({ marketing_consent: true }),
    getLeadEntryPath: () => undefined,
    getAnalyticsClientIds: async () => ({}),
    // Повторяет настоящую функцию: старые поля согласия убираются, текущие кладутся заново.
    refreshLeadConsentContext: (payload, captured) => {
      for (const key of Object.keys(captured)) delete payload[key];
      const current = (overrides.currentConsentContext ?? (() => ({ marketing_consent: true })))();
      Object.assign(payload, current);
      return current;
    },
    buildFullPhone: () => '+998901234567',
    phoneCode: '+998',
    formData: { name: 'Test', email: 'test@example.com', phone: '901234567', budget: '', message: '', contact: '@test', website: '', experience: '', problem: '' },
    contactMethod: 'telegram',
    telegramUsername: '@test',
    hpTrap: '',
    service: 'meta-ads',
    reelsStyle: undefined,
    serviceLabels: { 'meta-ads': 'Meta Ads', reels: 'Создание Reels с ИИ' },
    normalizeContactForLead: () => ({ contactMethod: 'telegram', telegramUsername: '@test' }),
    extractWebsiteDomain: () => '',
    fetch: async () => confirmedLeadResponse(),
    API_ROUTES: { lead: '/api/lead' },
    setIsSubmitted: () => {},
    rememberMetaLeadIdentifiers: async () => {},
    setFormData: (data) => calls.formResets.push(data),
    setTelegramUsername: () => {},
    setHpTrap: () => {},
    setContactMethod: () => {},
    setAgreed: () => {},
    trackLead: (...args) => calls.tracked.push(args),
    saveLeadContext: () => {},
    resetTimerRef: {},
    redirectTimerRef: {},
    navigate: () => {},
    isRetryableLeadStatus: (status) => status === 408 || status === 429 || status >= 500,
    readLeadConfirmation,
    queueLeadForRetry: (...args) => { calls.queued.push(args); return true; },
    ...overrides,
  };
  const compiled = await transform(
    `export function create(dependencies) {
      const { ${Object.keys(dependencies).join(', ')} } = dependencies;
      ${source.slice(start, end)}
      return handleSubmit;
    }`,
    { loader: 'tsx', format: 'esm', target: 'es2022' },
  );
  const module = await import(`data:text/javascript;base64,${Buffer.from(compiled.code).toString('base64')}`);
  return { submit: module.create(dependencies), calls };
}

test('Reels lead keeps the selected style, service and fixed package without ad spend', async () => {
  let payload;
  const { submit, calls } = await makeBrowserFormSubmit('src/app/components/LandingForm.tsx', {
    service: 'reels',
    reelsStyle: 'Коллаж',
    fetch: async (_url, init) => {
      payload = JSON.parse(init.body);
      return confirmedLeadResponse();
    },
  });
  await submit({preventDefault() {}});
  assert.equal(payload.service_slug, 'reels');
  assert.equal(payload.service, 'Создание Reels с ИИ');
  assert.equal(payload.budget, '');
  assert.equal(payload.message, '10 Reels за $100\nСтиль «Коллаж»');
  assert.equal(calls.tracked.length, 1);
  assert.equal(calls.queued.length, 0);
});

for (const form of ['ContactForm', 'LandingForm']) {
  const file = `src/app/components/${form}.tsx`;

  test(`${form}: concurrent submits start one verification and one request`, async () => {
    let checks = 0;
    let posts = 0;
    let release;
    const verification = new Promise((resolve) => { release = resolve; });
    const { submit, calls } = await makeBrowserFormSubmit(file, {
      getTurnstileToken: () => { checks++; return verification; },
      fetch: async () => { posts++; return confirmedLeadResponse(); },
    });
    const event = { preventDefault() {} };
    const first = submit(event);
    const second = submit(event);
    release('test-token');
    await Promise.all([first, second]);
    assert.equal(checks, 1);
    assert.equal(posts, 1);
    assert.deepEqual(calls.submitting, [true, false]);
  });

  test(`${form}: ignored honeypot answers never identify a visitor or record a Lead`, async () => {
    let identifiers = 0;
    const { submit, calls } = await makeBrowserFormSubmit(file, {
      fetch: async () => Response.json({ success: true, durable: false, ignored: true }),
      rememberMetaLeadIdentifiers: async () => { identifiers++; },
    });
    await submit({ preventDefault() {} });
    assert.equal(calls.tracked.length, 0);
    assert.equal(identifiers, 0);
    assert.equal(calls.queued.length, 0);
    assert.equal(calls.formResets.length, 1);
    assert.equal(calls.timers.length, 2);
  });

  test(`${form}: preparation failure unlocks submission and preserves entered fields`, async () => {
    const { submit, calls } = await makeBrowserFormSubmit(file, {
      getTurnstileToken: async () => { throw new TypeError('script blocked'); },
    });
    await submit({ preventDefault() {} });
    assert.equal(calls.submitting.at(-1), false);
    assert.equal(calls.formResets.length, 0);
    assert.equal(calls.queued.length, 0, 'an incomplete, unverified payload must not enter the queue');
    assert.equal(calls.notices.at(-1)?.tone, 'error');
  });

  test(`${form}: failed local persistence retains the form instead of claiming the lead was saved`, async () => {
    const { submit, calls } = await makeBrowserFormSubmit(file, {
      fetch: async () => { throw new TypeError('offline'); },
      queueLeadForRetry: () => false,
    });
    await submit({ preventDefault() {} });
    assert.equal(calls.submitting.at(-1), false);
    assert.equal(calls.formResets.length, 0);
    assert.equal(calls.notices.at(-1)?.tone, 'error');
    assert.match(calls.notices.at(-1)?.text, /Данные остались в форме/);
  });

  test(`${form}: durable offline queue preserves the event id and confirms local saving`, async () => {
    const { submit, calls } = await makeBrowserFormSubmit(file, {
      fetch: async () => { throw new TypeError('offline'); },
    });
    await submit({ preventDefault() {} });
    assert.equal(calls.queued.length, 1);
    assert.equal(calls.queued[0][1].event_id, 'form-event-id');
    assert.equal(calls.queued[0][1].marketing_consent, true);
    assert.equal(calls.formResets.length, 1);
    assert.equal(calls.notices.at(-1)?.tone, 'info');
    assert.equal(calls.submitting.at(-1), false);
  });

  test(`${form}: DA-54 — consent revoked during verification reaches neither the request nor the Lead pixel`, async () => {
    const bodies = [];
    const { submit, calls } = await makeBrowserFormSubmit(file, {
      getMetaBrowserContext: () => ({ marketing_consent: true, fbp: 'fb.1.1.1', external_id: 'stale' }),
      currentConsentContext: () => ({ marketing_consent: false }),
      fetch: async (_url, init) => { bodies.push(JSON.parse(init.body)); return confirmedLeadResponse(); },
    });
    await submit({ preventDefault() {} });
    assert.equal(bodies.length, 1);
    assert.equal(bodies[0].marketing_consent, false, 'the request carries the choice at send time');
    assert.equal(bodies[0].fbp, undefined, 'marketing identifiers from the click are dropped');
    assert.equal(bodies[0].external_id, undefined);
    assert.equal(calls.tracked.at(-1)?.[1]?.marketing_consent, false, 'the browser Lead sees the revoked choice');
  });

  for (const [label, response] of [
    ['HTML 200', () => new Response('<!doctype html><title>Whale Wizard</title>', { headers: { 'Content-Type': 'text/html' } })],
    ['success:false', () => new Response(JSON.stringify({ success: false, durable: false }), { headers: { 'Content-Type': 'application/json' } })],
  ]) {
    test(`${form}: DA-40 — an unconfirmed ${label} keeps the lead and does not thank the visitor`, async () => {
      const { submit, calls } = await makeBrowserFormSubmit(file, { fetch: async () => response() });
      await submit({ preventDefault() {} });
      assert.equal(calls.queued.length, 1, 'the lead goes to the retry queue instead of being dropped');
      assert.equal(calls.tracked.length, 0, 'no Lead conversion without a durable save');
      assert.notEqual(calls.notices.at(-1)?.tone, undefined, 'the visitor is told what happened');
    });
  }

  test(`${form}: browser analytics errors never requeue a server-confirmed lead`, async () => {
    const { submit, calls } = await makeBrowserFormSubmit(file, {
      rememberMetaLeadIdentifiers: async () => { throw new TypeError('crypto unavailable'); },
      trackLead: () => { throw new TypeError('third-party SDK failure'); },
    });
    await submit({ preventDefault() {} });
    assert.equal(calls.queued.length, 0);
    assert.equal(calls.formResets.length, 1);
    assert.equal(calls.timers.length, 2, 'success reset and thank-you navigation still run');
    assert.equal(calls.notices.filter(Boolean).length, 0);
    assert.equal(calls.submitting.at(-1), false);
  });
}

test('browser retry queue reports failed storage and confirms only a persisted payload', async (t) => {
  const { queueLeadForRetry, readLeadRetryAfter } = await bundleTypeScript('src/app/utils/leadRetryQueue.ts');
  const originalStorage = globalThis.localStorage;
  const stored = new Map();
  globalThis.localStorage = {
    getItem: (key) => stored.get(key) ?? null,
    setItem: () => { throw new DOMException('Storage full', 'QuotaExceededError'); },
  };
  t.after(() => { globalThis.localStorage = originalStorage; });
  assert.equal(await queueLeadForRetry('/api/lead', { event_id: 'queued-lead' }), false);
  assert.equal(stored.size, 0);
  globalThis.localStorage.setItem = (key, value) => stored.set(key, value);
  assert.equal(await queueLeadForRetry('/api/lead', { event_id: 'queued-lead' }), true);
  const [record] = JSON.parse(stored.get('ww_lead_retry_queue_v1'));
  assert.equal(record.payload.event_id, 'queued-lead');

  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-12T12:00:00Z') });
  assert.equal(readLeadRetryAfter('5'), Date.now() + 5_000);
  assert.equal(readLeadRetryAfter('Thu, 12 Nov 2026 12:01:00 GMT'), Date.now() + 60_000);
  assert.equal(readLeadRetryAfter('invalid'), undefined);
  const retryAt = Date.now() + 60_000;
  assert.equal(await queueLeadForRetry('/api/lead', { event_id: 'another-lead' }, retryAt), true);
  const persisted = JSON.parse(stored.get('ww_lead_retry_queue_v1'));
  assert.deepEqual(persisted.map((item) => item.retryAt), [retryAt, retryAt]);
  assert.equal(persisted.length, 2);
});

test('a full browser queue preserves all pending leads and reclaims only expired entries', async (t) => {
  const { queueLeadForRetry } = await bundleTypeScript('src/app/utils/leadRetryQueue.ts');
  const originalStorage = globalThis.localStorage;
  const queue = Array.from({ length: 10 }, (_, index) => ({
    id: String(index), endpoint: '/api/lead', payload: { event_id: String(index) }, queuedAt: Date.now(),
  }));
  let value = JSON.stringify(queue);
  globalThis.localStorage = { getItem: () => value, setItem: (_key, next) => { value = next; } };
  t.after(() => { globalThis.localStorage = originalStorage; });
  assert.equal(await queueLeadForRetry('/api/lead', { event_id: 'new' }), false);
  assert.deepEqual(JSON.parse(value), queue);
  queue[0].queuedAt -= 4 * 24 * 60 * 60 * 1000;
  value = JSON.stringify(queue);
  assert.equal(await queueLeadForRetry('/api/lead', { event_id: 'new' }), true);
  assert.deepEqual(JSON.parse(value).map((item) => item.payload.event_id), [...queue.slice(1).map((item) => item.id), 'new']);
});

function trashRequest(body) {
  return new Request('https://example.com/api/admin/lead-trash', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Password': TRASH_ENV_PASSWORD },
    body: JSON.stringify(body),
  });
}

async function callTrash(handlers, d1, body) {
  const response = await handlers.onRequestPost({
    request: trashRequest(body),
    env: { DB: d1, ADMIN_PASSWORD: TRASH_ENV_PASSWORD },
  });
  return { status: response.status, payload: await response.json() };
}

test('lead storage is durable, event-id idempotent and resets CRM on a real repeat', async () => {
  const { storeLead } = await importTypeScript('functions/_lib/leads.ts');
  const { sqlite, d1 } = createLeadDatabase();
  const receipt = {
    consent_version: 1,
    consent_source: 'user',
    consent_region: 'UZ',
    consent_timestamp: Date.now(),
  };

  const first = await storeLead({ DB: d1 }, {
    event_id: 'lead-event-1',
    name: 'Test Lead',
    email: 'lead@example.com',
    phone: '+998 90 123 45 67',
    service: 'Meta Ads',
    page_path: '/meta-ads',
    page_url: 'https://www.whalewzrd.com/meta-ads/',
    message: 'First request',
    marketing_consent: true,
    fbp: 'fb.1.first',
    fbc: 'fb.1.click',
    external_id: 'external-first',
    utm_source: 'meta',
    utm_campaign: 'first-campaign',
    ...receipt,
  });
  assert.deepEqual(
    { durable: first.durable, duplicate: first.duplicate, repeat: first.repeat, count: first.submissionsCount },
    { durable: true, duplicate: false, repeat: false, count: 1 },
  );

  const exactRetry = await storeLead({ DB: d1 }, {
    event_id: 'lead-event-1',
    name: 'Test Lead',
    email: 'lead@example.com',
    marketing_consent: true,
    ...receipt,
  });
  assert.equal(exactRetry.duplicate, true);
  assert.equal(sqlite.prepare('SELECT submissions_count FROM leads').get().submissions_count, 1);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS count FROM lead_activity').get().count, 0);

  sqlite.exec(`
    UPDATE leads SET
      status = 'closed',
      quality = 'target',
      pipeline_stage = 'proposal',
      next_action_at = '2030-01-01 12:00:00',
      next_action_text = 'Old next action',
      loss_reason = 'Old reason',
      closed_at = '2026-01-01 00:00:00',
      last_contacted_at = '2026-01-01 00:00:00',
      crm_revision = 7,
      crm_action_id = 'old-crm-action',
      quality_revision = 3,
      quality_action_id = 'old-quality-action',
      quality_processing = 1,
      fbp = 'stale-fbp',
      fbc = 'stale-fbc',
      event_source_url = 'https://stale.example/',
      external_id = 'stale-external',
      utm_source = 'stale-source',
      utm_campaign = 'stale-campaign'
  `);

  const repeat = await storeLead({ DB: d1 }, {
    event_id: 'lead-event-2',
    name: 'Test Lead',
    email: 'lead@example.com',
    phone: '+998901234567',
    service: 'Consult',
    page_path: '',
    page_url: 'https://should-not-remain.example/',
    message: 'Second request',
    marketing_consent: false,
    fbp: 'must-be-cleared',
    fbc: 'must-be-cleared',
    external_id: 'must-be-cleared',
    utm_source: 'must-be-cleared',
    utm_campaign: 'must-be-cleared',
    ...receipt,
  });
  assert.deepEqual(
    { durable: repeat.durable, duplicate: repeat.duplicate, repeat: repeat.repeat, count: repeat.submissionsCount },
    { durable: true, duplicate: false, repeat: true, count: 2 },
  );

  const row = sqlite.prepare('SELECT * FROM leads').get();
  assert.equal(row.status, 'new');
  assert.equal(row.quality, '');
  assert.equal(row.pipeline_stage, 'new');
  assert.equal(row.next_action_at, null);
  assert.equal(row.next_action_text, '');
  assert.equal(row.loss_reason, '');
  assert.equal(row.closed_at, null);
  assert.equal(row.last_contacted_at, null);
  assert.equal(row.crm_revision, 8);
  assert.equal(row.crm_action_id, 'lead-resubmitted:lead-event-2');
  assert.equal(row.quality_revision, 4);
  assert.ok(row.quality_updated_at);
  assert.equal(row.quality_action_id, '');
  assert.equal(row.quality_processing, 0);
  assert.ok(row.pipeline_changed_at);
  for (const field of ['fbp', 'fbc', 'event_source_url', 'external_id', 'utm_source', 'utm_campaign']) {
    assert.equal(row[field], '', `${field} must be cleared after marketing consent downgrade`);
  }
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM lead_activity WHERE type = 'lead_resubmitted'").get().count, 1);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS count FROM lead_ingestions').get().count, 2);

  const repeatRetry = await storeLead({ DB: d1 }, {
    event_id: 'lead-event-2',
    name: 'Test Lead',
    email: 'lead@example.com',
    marketing_consent: false,
    ...receipt,
  });
  assert.equal(repeatRetry.duplicate, true);
  assert.equal(sqlite.prepare('SELECT submissions_count FROM leads').get().submissions_count, 2);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM lead_activity WHERE type = 'lead_resubmitted'").get().count, 1);
});

test('lead storage rejects a missing binding and configured D1 failures as retryable', async () => {
  const { LeadStorageError, storeLead } = await importTypeScript('functions/_lib/leads.ts');
  await assert.rejects(
    () => storeLead({}, { event_id: 'missing-db-event' }),
    (error) => error instanceof LeadStorageError && error.retryable === true,
  );

  const brokenDb = { prepare() { throw new Error('simulated D1 outage'); } };
  await assert.rejects(
    () => storeLead({ DB: brokenDb }, { event_id: 'broken-event' }),
    (error) => error instanceof LeadStorageError && error.retryable === true,
  );
});

test('retry consent can only downgrade and preserves the original receipt', async () => {
  const { applyConsentDowngrade } = await bundleTypeScript('src/app/utils/leadRetryConsent.ts');
  const original = {
    event_id: 'queued-event',
    name: 'Lead',
    email: 'lead@example.com',
    phone: '+998 90 123 45 67',
    telegramUsername: '@lead',
    message: 'Need a campaign audit',
    form_id: 'contact-main',
    form_variant: 'landing',
    service: 'Meta Ads',
    marketing_consent: true,
    consent_version: 1,
    consent_source: 'user',
    consent_region: 'UZ',
    consent_timestamp: 1_700_000_000_000,
    fbp: 'fbp',
    fbc: 'fbc',
    fbclid: 'click',
    external_id: 'external',
    utm_source: 'meta',
    ga_client_id: 'ga',
    yandex_client_id: 'ym',
    page_url: 'https://example.com/meta-ads/',
    lead_source_page: '/meta-ads/',
    referrer: 'https://facebook.com/',
    screen_width: 1440,
  };

  const legacy = applyConsentDowngrade({ ...original, page_path: '/meta-ads/?email=marker@example.test', entry_path: '/blog/marker%40example.test', lead_source_page: '/#marker', utm_source: 'marker@example.test'}, {categories:{marketing:true}});
  assert.equal(legacy.page_path, '/meta-ads/');
  assert.equal(legacy.entry_path, '/');
  assert.equal(legacy.lead_source_page, '/');
  assert.equal(legacy.utm_source, undefined);
  const stillGranted = applyConsentDowngrade(original, { categories: { marketing: true } });
  assert.equal(stillGranted.marketing_consent, true);
  assert.equal(stillGranted.consent_timestamp, original.consent_timestamp);
  assert.equal(stillGranted.fbp, 'fbp');

  const revoked = applyConsentDowngrade(original, null);
  assert.equal(revoked.marketing_consent, false);
  assert.equal(revoked.consent_timestamp, original.consent_timestamp);
  assert.equal(revoked.name, original.name);
  assert.equal(revoked.email, original.email);
  assert.equal(revoked.phone, original.phone);
  assert.equal(revoked.telegramUsername, original.telegramUsername);
  assert.equal(revoked.message, original.message);
  assert.equal(revoked.form_id, original.form_id);
  assert.equal(revoked.form_variant, original.form_variant);
  assert.equal(revoked.service, original.service);
  for (const field of ['fbp', 'fbc', 'fbclid', 'external_id', 'utm_source', 'ga_client_id', 'yandex_client_id', 'page_url', 'lead_source_page', 'referrer', 'screen_width']) {
    assert.equal(field in revoked, false, `${field} must be removed after downgrade`);
  }

  const originallyDenied = applyConsentDowngrade({ ...original, marketing_consent: false }, { categories: { marketing: true } });
  assert.equal(originallyDenied.marketing_consent, false, 'retry must never upgrade false to true');
  assert.equal('fbp' in originallyDenied, false);
  assert.equal(originallyDenied.consent_timestamp, original.consent_timestamp);
});

test('CRM correctness schema rejects duplicate actions and stale revisions', () => {
  const { sqlite } = createLeadDatabase();
  const leadId = Number(sqlite.prepare("INSERT INTO leads (event_id, name) VALUES ('crm-event-1', 'CRM Lead')").run().lastInsertRowid);

  const lead = sqlite.prepare('SELECT crm_revision, quality_revision, quality_processing FROM leads WHERE id = ?').get(leadId);
  assert.deepEqual(
    { crm_revision: lead.crm_revision, quality_revision: lead.quality_revision, quality_processing: lead.quality_processing },
    { crm_revision: 0, quality_revision: 0, quality_processing: 0 },
  );

  sqlite.prepare("INSERT INTO crm_notes (lead_id, body, action_id) VALUES (?, 'First', 'note-action-1')").run(leadId);
  assert.throws(
    () => sqlite.prepare("INSERT INTO crm_notes (lead_id, body, action_id) VALUES (?, 'Duplicate', 'note-action-1')").run(leadId),
    /UNIQUE constraint failed/,
  );

  const first = sqlite.prepare("UPDATE leads SET crm_revision = crm_revision + 1, crm_action_id = 'save-1' WHERE id = ? AND crm_revision = 0").run(leadId);
  const stale = sqlite.prepare("UPDATE leads SET crm_revision = crm_revision + 1, crm_action_id = 'save-stale' WHERE id = ? AND crm_revision = 0").run(leadId);
  assert.equal(first.changes, 1);
  assert.equal(stale.changes, 0);
  assert.equal(sqlite.prepare('SELECT crm_action_id FROM leads WHERE id = ?').get(leadId).crm_action_id, 'save-1');
});

test('quality action ids make reclassification signals unique and retries stable', async () => {
  // Через bundleTypeScript, а не importTypeScript: модуль импортирует соседний
  // `_lib/redact.ts`, а относительные пути из data:-URL не резолвятся.
  const { qualityEventId, qualityEventIds } = await bundleTypeScript('functions/_lib/admin-lead-quality-status.ts');
  const first = { id: 7, event_id: 'lead-event', quality_action_id: 'quality-action-1' };
  const retry = { ...first };
  const later = { ...first, quality_action_id: 'quality-action-2' };

  assert.equal(qualityEventId(first, 'target'), qualityEventId(retry, 'target'));
  assert.notEqual(qualityEventId(first, 'target'), qualityEventId(later, 'target'));
  assert.deepEqual(qualityEventIds(first, 'target'), [
    'lq:target:lead-event:a:quality-action-1',
    'lq:target:lead-event',
    'lq:target:7',
  ]);
});

test('legacy admin endpoint cannot partially persist a combined status and quality mutation', () => {
  const source = readFileSync('functions/api/admin/leads.ts', 'utf8');
  assert.match(source, /if \(hasStatus && hasQuality\)/);
  assert.match(source, /Статус и качество заявки меняются по отдельности/);
});

test('a trashed lead never absorbs a new submission from the same contact', async () => {
  const { storeLead } = await importTypeScript('functions/_lib/leads.ts', { fresh: true });
  const { sqlite, d1 } = createLeadDatabase();

  const first = await storeLead({ DB: d1 }, {
    event_id: 'trash-dedupe-1',
    name: 'Spam Bot',
    email: 'repeat@example.com',
  });
  assert.equal(first.repeat, false);

  sqlite.exec("UPDATE leads SET deleted_at = datetime('now') WHERE id = " + first.leadId);

  // Тот же контакт обращается снова. Заявка обязана появиться как новая:
  // иначе она подклеилась бы к скрытой записи и не попала бы в список.
  const afterTrash = await storeLead({ DB: d1 }, {
    event_id: 'trash-dedupe-2',
    name: 'Real Client',
    email: 'repeat@example.com',
  });
  assert.equal(afterTrash.repeat, false, 'new submission must not be treated as a repeat');
  assert.notEqual(afterTrash.leadId, first.leadId, 'new submission must get its own lead row');
  assert.equal(
    sqlite.prepare('SELECT COUNT(*) AS count FROM leads WHERE deleted_at IS NULL').get().count,
    1,
    'only the fresh lead stays visible',
  );
});

/** Выполняет `before` один раз перед первой транзакцией приёма — «между поиском и записью». */
function interleaveBeforeFirstBatch(d1, before) {
  let fired = false;
  return {
    prepare: (sql) => d1.prepare(sql),
    async batch(statements) {
      if (!fired) { fired = true; await before(); }
      return d1.batch(statements);
    },
  };
}

test('DA-38: a lead trashed between matching and writing never absorbs the new submission', async () => {
  const { storeLead } = await importTypeScript('functions/_lib/leads.ts', { fresh: true });
  const { sqlite, d1 } = createProductionLeadDatabase();
  const first = await storeLead({ DB: d1 }, { event_id: 'race-trash-1', name: 'Первый', email: 'race@example.com' });

  const racing = interleaveBeforeFirstBatch(d1, async () => {
    sqlite.exec(`UPDATE leads SET deleted_at = datetime('now') WHERE id = ${first.leadId}`);
  });
  const second = await storeLead({ DB: racing }, { event_id: 'race-trash-2', name: 'Второй', email: 'race@example.com' });

  assert.equal(second.durable, true);
  assert.equal(second.repeat, false, 'the submission becomes a fresh lead, not a hidden repeat');
  assert.notEqual(second.leadId, first.leadId);
  const trashed = sqlite.prepare('SELECT submissions_count, deleted_at FROM leads WHERE id = ?').get(first.leadId);
  assert.equal(trashed.submissions_count, 1, 'the trashed card is untouched');
  assert.ok(trashed.deleted_at);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM leads WHERE deleted_at IS NULL').get().n, 1);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM lead_ingestions WHERE event_id = 'race-trash-2' AND lead_id = ?").get(second.leadId).n, 1);
});

test('DA-39: two simultaneous submissions of one contact end in one active card', async () => {
  const { storeLead } = await importTypeScript('functions/_lib/leads.ts', { fresh: true });
  const { sqlite, d1 } = createProductionLeadDatabase();
  let parallel;
  const racing = interleaveBeforeFirstBatch(d1, async () => {
    // Вторая заявка того же человека проходит целиком, пока первая уже
    // выполнила пустой поиск и ещё не записала карточку.
    parallel = await storeLead({ DB: d1 }, { event_id: 'race-dup-2', name: 'Тот же', email: 'Same@Example.com' });
  });
  const first = await storeLead({ DB: racing }, { event_id: 'race-dup-1', name: 'Тот же', email: 'same@example.com' });

  assert.equal(parallel.repeat, false);
  assert.equal(first.durable, true);
  assert.equal(first.repeat, true, 'the later write joins the card created in parallel');
  assert.equal(first.leadId, parallel.leadId);
  const active = sqlite.prepare('SELECT id, submissions_count FROM leads WHERE deleted_at IS NULL').all();
  assert.equal(active.length, 1, 'one person, one active card');
  assert.equal(active[0].submissions_count, 2);
});

test('DA-39 control: different contacts submitted at the same time stay separate cards', async () => {
  const { storeLead } = await importTypeScript('functions/_lib/leads.ts', { fresh: true });
  const { sqlite, d1 } = createProductionLeadDatabase();
  const racing = interleaveBeforeFirstBatch(d1, async () => {
    await storeLead({ DB: d1 }, { event_id: 'race-other-2', name: 'Другой', email: 'other@example.com' });
  });
  const first = await storeLead({ DB: racing }, { event_id: 'race-other-1', name: 'Первый', email: 'first@example.com' });
  assert.equal(first.repeat, false);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM leads WHERE deleted_at IS NULL').get().n, 2);
});

test('trash hides a lead from active lists and a restore brings it back intact', async () => {
  const trash = await bundleTypeScript('functions/api/admin/lead-trash.ts');
  const { sqlite, d1 } = createLeadDatabase();
  const leadId = Number(
    sqlite.prepare("INSERT INTO leads (event_id, name, email) VALUES ('t-1', 'Client', 'c@example.com')").run().lastInsertRowid,
  );
  sqlite.prepare("INSERT INTO crm_notes (lead_id, body, action_id) VALUES (?, 'Important note', 'note-keep')").run(leadId);

  const moved = await callTrash(trash, d1, { action: 'delete', ids: [leadId], reason: 'спам' });
  assert.equal(moved.status, 200);
  assert.equal(moved.payload.moved, 1);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS count FROM leads WHERE deleted_at IS NULL').get().count, 0);
  assert.equal(sqlite.prepare('SELECT deleted_reason FROM leads WHERE id = ?').get(leadId).deleted_reason, 'спам');
  assert.equal(
    sqlite.prepare('SELECT COUNT(*) AS count FROM crm_notes WHERE lead_id = ?').get(leadId).count,
    1,
    'trashing must keep related records for a lossless restore',
  );

  const restored = await callTrash(trash, d1, { action: 'restore', ids: [leadId] });
  assert.equal(restored.payload.restored, 1);
  const row = sqlite.prepare('SELECT deleted_at, deleted_reason FROM leads WHERE id = ?').get(leadId);
  assert.equal(row.deleted_at, null);
  assert.equal(row.deleted_reason, '');
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS count FROM crm_notes WHERE lead_id = ?').get(leadId).count, 1);
});

test('purging clears the lead with every related record and only from the trash', async () => {
  const trash = await bundleTypeScript('functions/api/admin/lead-trash.ts');
  const { sqlite, d1 } = createLeadDatabase();
  const leadId = Number(
    sqlite.prepare("INSERT INTO leads (event_id, name, email) VALUES ('p-1', 'Junk', 'junk@example.com')").run().lastInsertRowid,
  );
  const activeId = Number(
    sqlite.prepare("INSERT INTO leads (event_id, name, email) VALUES ('p-2', 'Active', 'active@example.com')").run().lastInsertRowid,
  );
  sqlite.prepare("INSERT INTO crm_notes (lead_id, body, action_id) VALUES (?, 'note', 'n-1')").run(leadId);
  sqlite.prepare("INSERT INTO crm_tasks (lead_id, title, action_id) VALUES (?, 'task', 't-1')").run(leadId);
  sqlite.prepare("INSERT INTO lead_activity (lead_id, type, \"from\", \"to\", note) VALUES (?, 'x', '', '', '')").run(leadId);
  sqlite.prepare("INSERT INTO lead_ingestions (event_id, claim_token, lead_id, submission_kind) VALUES ('p-1', 'claim-1', ?, 'new')").run(leadId);

  // Активную заявку окончательно удалить нельзя — сначала корзина.
  const refused = await callTrash(trash, d1, { action: 'purge', ids: [activeId] });
  assert.equal(refused.payload.purged, 0);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS count FROM leads WHERE id = ?').get(activeId).count, 1);

  await callTrash(trash, d1, { action: 'delete', ids: [leadId] });
  const purged = await callTrash(trash, d1, { action: 'purge', ids: [leadId] });
  assert.equal(purged.payload.purged, 1);

  for (const table of ['crm_notes', 'crm_tasks', 'lead_activity', 'lead_ingestions']) {
    assert.equal(
      sqlite.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE lead_id = ?`).get(leadId).count,
      0,
      `${table} must not keep orphans after a purge`,
    );
  }
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS count FROM leads').get().count, 1, 'the active lead survives');
});

test('queued quality events are cancelled when a lead goes to the trash, delivered ones are kept', async () => {
  const trash = await bundleTypeScript('functions/api/admin/lead-trash.ts');
  const { sqlite, d1 } = createLeadDatabase();
  const leadId = Number(
    sqlite.prepare("INSERT INTO leads (event_id, name, quality) VALUES ('q-1', 'Lead', 'target')").run().lastInsertRowid,
  );
  const insertOutbox = sqlite.prepare(
    "INSERT INTO meta_outbox (id, event_name, event_id, payload_json, status) VALUES (?, 'QualifiedLead', ?, '{}', ?)",
  );
  insertOutbox.run('lq:target:q-1', 'lq:target:q-1', 'pending');
  insertOutbox.run('lq:nontarget:q-1', 'lq:nontarget:q-1', 'sent');

  const moved = await callTrash(trash, d1, { action: 'delete', ids: [leadId] });
  assert.equal(moved.payload.cancelled_events, 1, 'only the not-yet-delivered event is cancelled');
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM meta_outbox WHERE status = 'pending'").get().count, 0);
  assert.equal(
    sqlite.prepare("SELECT COUNT(*) AS count FROM meta_outbox WHERE status = 'sent'").get().count,
    1,
    'an event already confirmed by Meta must stay in history',
  );
});

test('without migration 0020 the trash reports it clearly and lead intake keeps working', async () => {
  const trash = await bundleTypeScript('functions/api/admin/lead-trash.ts');
  const { storeLead } = await importTypeScript('functions/_lib/leads.ts', { fresh: true });
  const { sqlite, d1 } = createLeadDatabase({ softDelete: false });

  const refused = await callTrash(trash, d1, { action: 'delete', ids: [1] });
  assert.equal(refused.status, 503);
  assert.equal(refused.payload.code, 'LEAD_TRASH_MIGRATION_REQUIRED');
  assert.match(refused.payload.migration, /0020/);

  // Приём заявок не должен зависеть от корзины: код может уехать раньше миграции.
  const stored = await storeLead({ DB: d1 }, { event_id: 'no-0020', name: 'Lead', email: 'a@example.com' });
  assert.equal(stored.durable, true);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS count FROM leads').get().count, 1);
});

test('на полной production-схеме заявка принимается и ключи поиска заполняются', async () => {
  const { storeLead } = await importTypeScript('functions/_lib/leads.ts', { fresh: true });
  const { sqlite, d1 } = createProductionLeadDatabase();

  const stored = await storeLead({ DB: d1 }, {
    event_id: 'prod-schema-1',
    name: 'Пётр',
    email: 'Petr@Mail.RU',
    phone: '+998 90 123 45 67',
    telegramUsername: '@Petr',
    service: 'Meta Ads',
    page_path: '/meta-ads',
    marketing_consent: true,
    consent_version: 1,
    consent_source: 'user',
    consent_region: 'UZ',
    consent_timestamp: Date.now(),
  });

  assert.equal(stored.durable, true, 'заявка должна записаться');
  assert.equal(stored.duplicate, false);
  assert.equal(stored.repeat, false);

  const row = sqlite.prepare('SELECT dedupe_email, dedupe_phone, dedupe_telegram FROM leads').get();
  // Международный префикс участвует в идентичности контакта.
  assert.equal(row.dedupe_email, 'petr@mail.ru', 'почта приводится к нижнему регистру');
  assert.equal(row.dedupe_phone, '+998901234567', 'код страны сохраняется');
  assert.equal(row.dedupe_telegram, 'petr', 'у телеграма снимается собака и регистр');
});

test('заявка полугодовой давности поднимается, а не создаёт дубль', async () => {
  const { storeLead } = await importTypeScript('functions/_lib/leads.ts', { fresh: true });
  const { sqlite, d1 } = createProductionLeadDatabase();

  await storeLead({ DB: d1 }, {
    event_id: 'old-lead',
    name: 'Старый контакт',
    email: 'old@example.com',
    phone: '+998 90 000 00 01',
  });

  // Шестьсот чужих заявок сверху: старая уходит далеко за окно в пятьсот строк,
  // которым ограничивался прежний перебор. Ради этого случая делалась миграция.
  for (let i = 0; i < 600; i += 1) {
    await storeLead({ DB: d1 }, {
      event_id: `noise-${i}`,
      name: `Гость ${i}`,
      email: `guest-${i}@example.com`,
    });
  }
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS count FROM leads').get().count, 601);

  // Тот же человек, другое написание телефона и другой регистр почты.
  const repeat = await storeLead({ DB: d1 }, {
    event_id: 'old-lead-returns',
    name: 'Старый контакт',
    email: 'OLD@EXAMPLE.COM',
    phone: '8 (90) 000-00-01',
  });

  assert.equal(repeat.durable, true);
  assert.equal(repeat.repeat, true, 'повторное обращение должно распознаться');
  assert.equal(repeat.submissionsCount, 2, 'счётчик обращений растёт');
  assert.equal(
    sqlite.prepare('SELECT COUNT(*) AS count FROM leads').get().count,
    601,
    'новой карточки появиться не должно',
  );
  assert.equal(
    sqlite.prepare("SELECT submissions_count FROM leads WHERE dedupe_email = 'old@example.com'").get().submissions_count,
    2,
    'поднялась именно исходная заявка',
  );
});

test('Google Organic landing is written with consent and cleared on a repeat without consent', async () => {
  const { storeLead } = await importTypeScript('functions/_lib/leads.ts', { fresh: true });
  const { sqlite, d1 } = createLeadDatabase();
  sqlite.exec(readFileSync('migrations/0045_google_organic_landing.sql', 'utf8'));
  const contact = { name: 'SEO test', email: 'seo@example.com', google_organic_landing_path: '/meta-apps/' };
  await storeLead({ DB: d1 }, { ...contact, event_id: 'organic-first', marketing_consent: true });
  const path = () => sqlite.prepare('SELECT google_organic_landing_path FROM leads').get().google_organic_landing_path;
  assert.equal(path(), '/meta-apps/');
  const repeat = await storeLead({ DB: d1 }, { ...contact, event_id: 'organic-repeat', marketing_consent: false });
  assert.equal(repeat.repeat, true);
  assert.equal(path(), '');
});

test('DA-42: a stale tab cannot rate a trashed lead or send its quality event to Meta', async () => {
  const leadsApi = await bundleTypeScript('functions/api/admin/leads.ts');
  const originalFetch = globalThis.fetch;
  const graphCalls = [];
  globalThis.fetch = async (url) => {
    if (String(url).includes('graph.facebook.com')) graphCalls.push(String(url));
    return new Response(JSON.stringify({ events_received: 1, fbtrace_id: 't' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const rate = (env, id, extra = {}) => leadsApi.onRequestPost({
    request: new Request('https://www.whalewzrd.com/api/admin/leads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Password': TRASH_ENV_PASSWORD },
      body: JSON.stringify({ id, quality: 'target', expected_quality_revision: 0, action_id: randomUUID(), ...extra }),
    }),
    env,
    waitUntil: () => {},
  });
  try {
    for (const timing of ['before the request', 'between the read and the write']) {
      const { sqlite, d1 } = createProductionLeadDatabase();
      const leadId = Number(sqlite.prepare(
        "INSERT INTO leads (event_id, name, email, marketing_consent) VALUES (?, 'Оценка', 'rate@example.com', 1)",
      ).run(randomUUID()).lastInsertRowid);
      const trash = () => sqlite.prepare("UPDATE leads SET deleted_at = datetime('now'), crm_revision = crm_revision + 1 WHERE id = ?").run(leadId);
      let db = d1;
      if (timing === 'before the request') trash();
      else db = { prepare: (sql) => d1.prepare(sql), batch: async (statements) => { trash(); return d1.batch(statements); } };
      const env = { DB: db, ADMIN_PASSWORD: TRASH_ENV_PASSWORD, META_CAPI_ACCESS_TOKEN: 'test-token', VITE_META_PIXEL_ID: '1234567890' };
      const response = await rate(env, leadId);
      const payload = await response.json();
      assert.equal(response.status, 409, `${timing}: ${JSON.stringify(payload)}`);
      assert.equal(payload.code, 'LEAD_TRASHED', timing);
      assert.equal(sqlite.prepare('SELECT quality FROM leads WHERE id = ?').get(leadId).quality || '', '', `${timing}: quality untouched`);
      assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM meta_outbox WHERE event_name IN ('QualifiedLead','UnqualifiedLead')").get().n, 0, `${timing}: nothing queued for Meta`);
      sqlite.close();
    }
    assert.equal(graphCalls.length, 0, 'no quality event reached Meta');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('DA-63: a repeat submission keeps the quality event history of the earlier submission', async () => {
  const { storeLead } = await importTypeScript('functions/_lib/leads.ts', { fresh: true });
  const { attachAdminQualityDelivery } = await bundleTypeScript('functions/_lib/admin-lead-quality-status.ts');
  const { sqlite, d1 } = createProductionLeadDatabase();
  const first = await storeLead({ DB: d1 }, { event_id: 'history-1', name: 'История', email: 'history@example.com', marketing_consent: true });
  // Оценку поставили по первому обращению, событие ушло в очередь Meta.
  sqlite.prepare("UPDATE leads SET quality = 'target', quality_action_id = 'act-1' WHERE id = ?").run(first.leadId);
  sqlite.prepare(
    `INSERT INTO meta_outbox (id, event_name, event_id, payload_json, status, attempts, next_retry_at, created_at, updated_at)
     VALUES ('lq:target:history-1:a:act-1', 'QualifiedLead', 'lq:target:history-1:a:act-1', '{}', 'retry', 1, 0, strftime('%s','now'), strftime('%s','now'))`,
  ).run();
  // Посторонняя заявка с похожим началом ID не должна попасть в историю.
  sqlite.prepare(
    `INSERT INTO meta_outbox (id, event_name, event_id, payload_json, status, attempts, next_retry_at, created_at, updated_at)
     VALUES ('lq:target:history-10', 'QualifiedLead', 'lq:target:history-10', '{}', 'sent', 1, 0, strftime('%s','now'), strftime('%s','now'))`,
  ).run();

  const repeat = await storeLead({ DB: d1 }, { event_id: 'history-2', name: 'История', email: 'history@example.com', marketing_consent: true });
  assert.equal(repeat.repeat, true);
  const row = sqlite.prepare('SELECT * FROM leads WHERE id = ?').get(first.leadId);
  assert.equal(row.event_id, 'history-2');
  assert.equal(row.quality, '', 'the repeat resets the current rating as before');

  const [card] = await attachAdminQualityDelivery(d1, [row]);
  const ids = card.quality_meta_history.map((item) => item.event_id);
  assert.deepEqual(ids, ['lq:target:history-1:a:act-1'], 'the earlier QualifiedLead stays visible, the look-alike does not');
  assert.equal(card.quality_meta_history[0].previous_submission, true);
  assert.equal(card.quality_meta_history[0].current, false);
  assert.equal(card.quality_meta_event_id, undefined, 'there is no current rating after the repeat');
});

test('G-24: external_id anon seed is saved in leads only when marketing_consent is true', async () => {
  const { storeLead } = await importTypeScript('functions/_lib/leads.ts', { fresh: true });
  const leadEndpoint = await bundleTypeScript('functions/api/lead.ts');
  const { sqlite, d1 } = createProductionLeadDatabase();

  // Direct storeLead checks fallback anon seed calculation and repeat behavior.
  const consented = await storeLead({ DB: d1 }, {
    event_id: 'ext-1',
    name: 'Согласие',
    email: 'ExtUser@Example.COM',
    session_id: 'sess-123',
    marketing_consent: true,
  });
  assert.equal(consented.durable, true);
  const firstExternalId = sqlite.prepare('SELECT external_id FROM leads WHERE id = ?').get(consented.leadId).external_id;
  assert.equal(firstExternalId, 'anon:sess-123');

  const denied = await storeLead({ DB: d1 }, {
    event_id: 'ext-2',
    name: 'Отказ',
    email: 'NoConsent@Example.COM',
    session_id: 'sess-999',
    marketing_consent: false,
  });
  const secondExternalId = sqlite.prepare('SELECT external_id FROM leads WHERE id = ?').get(denied.leadId).external_id;
  assert.equal(secondExternalId || '', '');

  // End-to-end /api/lead with _fbp cookie writes consistent anon: external_id into leads.
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ events_received: 1, fbtrace_id: 't' }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
  try {
    const pending = [];
    const res = await leadEndpoint.onRequestPost({
      request: new Request('https://www.whalewzrd.com/api/lead', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Origin': 'https://www.whalewzrd.com',
          'Cookie': '_fbp=fb.1.1700000000.123456',
        },
        body: JSON.stringify({
          event_id: 'ext-api-1',
          name: 'API Лид',
          email: 'ApiLead@Example.com',
          marketing_consent: true,
          consent_version: 1,
          consent_source: 'user',
          consent_region: 'UZ',
        }),
      }),
      env: { DB: d1, SITE_URL: 'https://www.whalewzrd.com' },
      waitUntil: (p) => pending.push(p),
    });
    await Promise.allSettled(pending);
    assert.equal(res.status, 200);
    const apiExternalId = sqlite.prepare("SELECT external_id FROM leads WHERE event_id = 'ext-api-1'").get()?.external_id;
    assert.equal(apiExternalId, 'anon:fb.1.1700000000.123456');
  } finally {
    globalThis.fetch = originalFetch;
    sqlite.close();
  }
});

test('visible forms require a fresh intersection after consent and revoked lead URLs lose click IDs', async (t) => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<section><form></form></section>', {
    url: 'https://www.whalewzrd.com/consult/?utm_source=fixture&fbclid=mockClick',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const win = dom.window;
  t.after(() => win.close());
  const bundle = await build({
    entryPoints: ['src/app/consent/consent.ts'], bundle: true, platform: 'browser',
    format: 'iife', globalName: 'tracking', write: false, define: { 'import.meta.env': '{}' },
  });
  const api = win.eval(bundle.outputFiles[0].text + '\ntracking');
  const form = win.document.querySelector('form');
  let intersection;
  let observed;
  let views = 0;
  let top = 20;
  form.getBoundingClientRect = () => ({ top, bottom: top + 100, left: 0, right: 200, height: 100, width: 200 });
  win.IntersectionObserver = class {
    constructor(callback) { intersection = () => callback([{ isIntersecting: true }]); }
    observe(node) { observed = node; }
    takeRecords() { return []; }
    disconnect() { observed = null; }
  };
  const grant = () => win.dispatchEvent(new win.Event(api.TRACKING_CONSENT_GRANTED));
  const cleanup = api.observeLeadForm(form.parentElement, () => { views++; }, '0px');
  assert.equal(observed, null);
  grant();
  intersection();
  assert.equal(views, 0);
  api.saveConsent({ analytics: true, marketing: false }, 'DE', 'user');
  grant();
  assert.equal(observed, form);
  assert.equal(views, 0, 'do not replay earlier visibility');
  top = -500;
  intersection();
  assert.equal(views, 0, 'no stale intersection after scrolling away');
  top = 20;
  intersection();
  assert.equal(views, 1);
  api.saveConsent({ analytics: false, marketing: false }, 'DE', 'user');
  intersection();
  assert.equal(views, 1);
  const captured = { page_location: win.location.href, marketing_consent: true, fbclid: 'mockClick' };
  const payload = { ...captured, page_url: captured.page_location, ga_client_id: 'old', yandex_client_id: 'old' };
  api.refreshLeadConsentContext(payload, captured);
  assert.equal(payload.marketing_consent, false);
  assert.equal(payload.page_url, 'https://www.whalewzrd.com/consult/');
  assert.doesNotMatch(JSON.stringify(payload), /mockClick|utm_source|ga_client_id|yandex_client_id/);
  api.saveConsent({ analytics: false, marketing: true }, 'DE', 'user');
  win.history.pushState({}, '', '/reels/');
  grant();
  intersection();
  assert.equal(views, 1, 'never count the previous route');
  cleanup();
  assert.equal(observed, null);
});

test('G-70: queued lead fires browser trackLead on confirmed retry and skips pixel when server ignores honeypot', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
    url: 'https://www.whalewzrd.com/meta-ads',
  });

  const globals = ['window', 'document', 'localStorage', 'sessionStorage', 'Event', 'CustomEvent'];
  const saved = new Map(globals.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const originalFetch = globalThis.fetch;

  for (const k of globals) {
    Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: dom.window[k] });
  }
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    writable: true,
    value: { onLine: true, locks: undefined, userAgent: dom.window.navigator.userAgent },
  });

  const fbqCalls = [];
  dom.window.fbq = (...args) => fbqCalls.push(args);
  dom.window.dataLayer = [];
  dom.window.turnstile = {
    render(_container, opts) {
      setTimeout(() => opts.callback('mock-turnstile-token'), 0);
      return 'widget-1';
    },
    execute() {},
    remove() {},
  };

  let serverResponsePayload = { success: true, durable: true };
  globalThis.fetch = async (url) => {
    if (String(url).includes('/api/lead')) {
      return new Response(JSON.stringify(serverResponsePayload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('{}', { status: 200 });
  };

  try {
    const builtStorage = await build({
      entryPoints: ['src/app/consent/consentStorage.ts'],
      bundle: true,
      format: 'esm',
      target: 'es2022',
      platform: 'browser',
      define: { 'import.meta.env': JSON.stringify({ VITE_META_PIXEL_ID: '1234567890' }) },
      write: false,
    });
    const storageMod = await import(`data:text/javascript;base64,${Buffer.from(`${builtStorage.outputFiles[0].text}\n//${randomUUID()}`).toString('base64')}`);
    dom.window.localStorage.setItem(storageMod.CONSENT_KEY, JSON.stringify({
      version: 1,
      timestamp: Date.now(),
      expiresAt: Date.now() + 86400000,
      source: 'user',
      region: 'UZ',
      categories: { necessary: true, analytics: true, marketing: true },
    }));

    const builtQueue = await build({
      entryPoints: ['src/app/utils/leadRetryQueue.ts'],
      bundle: true,
      format: 'esm',
      target: 'es2022',
      platform: 'browser',
      define: { 'import.meta.env': JSON.stringify({ VITE_META_PIXEL_ID: '1234567890' }) },
      write: false,
    });
    const queueMod = await import(`data:text/javascript;base64,${Buffer.from(`${builtQueue.outputFiles[0].text}\n//${randomUUID()}`).toString('base64')}`);

    // 1. Обычное подтверждение сервером: браузерное событие Lead обязано дойти с тем же event_id.
    const confirmedId = randomUUID();
    await queueMod.queueLeadForRetry('/api/lead', {
      event_id: confirmedId,
      name: 'Retry Lead',
      email: 'retry@example.com',
      service: 'Meta Ads',
      contact_method: 'email',
      marketing_consent: true,
    });
    await queueMod.flushLeadQueue();
    const leadCalls = fbqCalls.filter((args) => args[0] === 'track' && args[1] === 'Lead');
    assert.equal(leadCalls.length, 1, 'confirmed retry must emit browser Lead pixel once');
    assert.equal(leadCalls[0][3]?.eventID, confirmedId, 'retry browser Lead keeps original event_id');
    assert.equal(JSON.parse(dom.window.localStorage.getItem('ww_lead_retry_queue_v1') || '[]').length, 0);

    // 2. Если сервер тихо отбросил honeypot (`{ success: true, ignored: true }`), pixel Lead не шлётся.
    serverResponsePayload = { success: true, ignored: true };
    const ignoredId = randomUUID();
    await queueMod.queueLeadForRetry('/api/lead', {
      event_id: ignoredId,
      name: 'Bot Lead',
      email: 'bot@example.com',
      marketing_consent: true,
    });
    await queueMod.flushLeadQueue();
    const leadCallsAfter = fbqCalls.filter((args) => args[0] === 'track' && args[1] === 'Lead');
    assert.equal(leadCallsAfter.length, 1, 'ignored submission must not emit browser Lead');
  } finally {
    globalThis.fetch = originalFetch;
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
    for (const k of globals) {
      const desc = saved.get(k);
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
    dom.window.close();
  }
});

test('audit remediation: retry grants can only downgrade per original purpose, URLs and external referrers are minimized', async () => {
  const {applyConsentDowngrade} = await bundleTypeScript('src/app/utils/leadRetryConsent.ts');
  const sample = {email:'person@example.test', analytics_consent:true, marketing_consent:true, ga_client_id:'123.456', yandex_client_id:'12345678', fbp:'fake-browser', page_url:'https://user:pass@example.test/page?utm_source=demo&arbitrary=PRIVATE#secret', referrer:'https://ref.test/private/path?token=PRIVATE'};
  for (const analytics of [true,false]) for (const marketing of [true,false]) {
    const value=applyConsentDowngrade(sample,{categories:{analytics,marketing}});
    assert.equal(value.analytics_consent,analytics);
    assert.equal(Boolean(value.ga_client_id),analytics);
    assert.equal(Boolean(value.yandex_client_id),analytics);
    assert.equal(Boolean(value.fbp),marketing);
    assert.equal(value.email,sample.email); // Necessary contact input still reaches CRM.
    if(marketing) {assert.equal(value.page_url, 'https://example.test/page?utm_source=demo');assert.equal(value.referrer,'https://ref.test/');}
    assert.ok(!JSON.stringify(value).includes('PRIVATE'));
    assert.equal(applyConsentDowngrade({...sample,analytics_consent:false}, {categories:{analytics,marketing}}).ga_client_id,undefined);
  }
});

test('audit remediation: public lead receipt does not disclose CRM contact history', async () => {
  const {onRequestPost} = await bundleTypeScript('functions/api/lead.ts');
  const {sqlite,d1} = createProductionLeadDatabase();
  try {
    for (const event_id of ['enum-first','enum-repeat','enum-repeat']) {
      const result = await onRequestPost({request: new Request('https://www.whalewzrd.com/api/lead', {method:'POST',headers:{origin:'https://www.whalewzrd.com','content-type':'application/json'},body:JSON.stringify({event_id,name:'Fixture',email:'enum@example.test',marketing_consent:false})}),env:{DB:d1},waitUntil:()=>{}});
      assert.equal(result.status,200);
      const body=await result.json();
      assert.equal(body.durable,true);
      assert.ok(!('submissions_count' in body) && !('repeat' in body));
    }
    assert.equal(sqlite.prepare("SELECT submissions_count FROM leads WHERE dedupe_email='enum@example.test'").get().submissions_count,2);
  } finally {sqlite.close();}
});

test('F-MP01-018: analytics and click IDs persist with consent, respect revocation, and degrade cleanly before 0053', async () => {
  const { storeLead } = await importTypeScript('functions/_lib/leads.ts', { fresh: true });
  const { sqlite, d1 } = createProductionLeadDatabase();
  try {
    await storeLead({ DB: d1 }, {
      event_id: 'ids-1',
      name: 'Алиса',
      email: 'alice-ids@example.test',
      analytics_consent: true,
      marketing_consent: true,
      ga_client_id: '123456.789012',
      yandex_client_id: '9876543210',
      utm_source: 'google',
      utm_id: 'cmp_42',
      gclid: 'GCLID_ALPHA',
      wbraid: 'WBRAID_1',
      gbraid: 'GBRAID_2',
      yclid: 'YCLID_3',
      fbclid: 'FBCLID_4',
    });
    let row = sqlite.prepare("SELECT ga_client_id, yandex_client_id, utm_id, gclid, wbraid, gbraid, yclid, fbclid FROM leads WHERE dedupe_email='alice-ids@example.test'").get();
    assert.deepEqual({ ...row }, {
      ga_client_id: '123456.789012',
      yandex_client_id: '9876543210',
      utm_id: 'cmp_42',
      gclid: 'GCLID_ALPHA',
      wbraid: 'WBRAID_1',
      gbraid: 'GBRAID_2',
      yclid: 'YCLID_3',
      fbclid: 'FBCLID_4',
    });

    // Direct repeat submission with consents still granted preserves initial click IDs and analytics IDs.
    await storeLead({ DB: d1 }, {
      event_id: 'ids-2',
      name: 'Алиса',
      email: 'alice-ids@example.test',
      analytics_consent: true,
      marketing_consent: true,
    });
    row = sqlite.prepare("SELECT ga_client_id, yandex_client_id, utm_id, gclid, fbclid FROM leads WHERE dedupe_email='alice-ids@example.test'").get();
    assert.equal(row.ga_client_id, '123456.789012');
    assert.equal(row.gclid, 'GCLID_ALPHA');
    assert.equal(row.fbclid, 'FBCLID_4');

    // Revoking both consents clears persisted analytics and marketing click IDs.
    await storeLead({ DB: d1 }, {
      event_id: 'ids-3',
      name: 'Алиса',
      email: 'alice-ids@example.test',
      analytics_consent: false,
      marketing_consent: false,
      ga_client_id: '999.999',
      gclid: 'SHOULD_NOT_SAVE',
    });
    row = sqlite.prepare("SELECT ga_client_id, yandex_client_id, utm_id, gclid, wbraid, gbraid, yclid, fbclid FROM leads WHERE dedupe_email='alice-ids@example.test'").get();
    assert.deepEqual({ ...row }, {
      ga_client_id: '',
      yandex_client_id: '',
      utm_id: '',
      gclid: '',
      wbraid: '',
      gbraid: '',
      yclid: '',
      fbclid: '',
    });
  } finally {
    sqlite.close();
  }

  // Schema before migration 0053 continues accepting leads without error.
  const pre = createLeadDatabase();
  try {
    const res = await storeLead({ DB: pre.d1 }, {
      event_id: 'ids-pre-0053',
      name: 'До миграции',
      email: 'pre0053@example.test',
      analytics_consent: true,
      marketing_consent: true,
      ga_client_id: '111.222',
      gclid: 'GCLID_PRE',
    });
    assert.equal(res.durable, true);
  } finally {
    pre.sqlite.close();
  }
});

test('F-MP01-023: recordPageStats trims both page_stats_daily and visitor_hashes_daily beyond 90 days', async () => {
  const { recordPageStats } = await importTypeScript('functions/_lib/leads.ts', { fresh: true });
  const { sqlite, d1 } = createProductionLeadDatabase();
  const originalRandom = Math.random;
  try {
    sqlite.prepare("INSERT INTO page_stats_daily (day, page_path, views) VALUES (date('now', '-120 day'), '/old', 5)").run();
    sqlite.prepare("INSERT INTO visitor_hashes_daily (day, visitor_hash) VALUES (date('now', '-120 day'), 'old-hash')").run();
    sqlite.prepare("INSERT INTO page_stats_daily (day, page_path, views) VALUES (date('now', '-10 day'), '/recent', 3)").run();
    Math.random = () => 0;
    await recordPageStats(
      { DB: d1, TRACKING_HMAC_SECRET: 'test-salt-only' },
      '/meta-ads',
      new Request('https://www.whalewzrd.com/api/pageview', { headers: { 'CF-Connecting-IP': '1.2.3.4', 'User-Agent': 'Test' } }),
    );
    assert.equal(sqlite.prepare("SELECT count(*) AS n FROM page_stats_daily WHERE page_path='/old'").get().n, 0);
    assert.equal(sqlite.prepare("SELECT count(*) AS n FROM visitor_hashes_daily WHERE visitor_hash='old-hash'").get().n, 0);
    assert.equal(sqlite.prepare("SELECT count(*) AS n FROM page_stats_daily WHERE page_path='/recent'").get().n, 1);
    assert.equal(sqlite.prepare("SELECT views FROM page_stats_daily WHERE page_path='/meta-ads'").get().views, 1);
  } finally {
    Math.random = originalRandom;
    sqlite.close();
  }
});
