import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';

/**
 * Проверка автопилота темпа публикаций и Pre-Publish SEO Gate (Фаза 6):
 * порогов 90% / 75%, 72-часового гистерезиса, защиты парковки 2027 и
 * защищённого слага, безопасного отсутствия миграции 0050 и перепланирования в D1.
 */

globalThis.caches ??= {
  default: {
    match: async () => undefined,
    put: async () => {},
    delete: async () => true,
  },
};

const PASSWORD = 'autopilot-test-password';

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

const [autopilotLib, adminIndexing] = await Promise.all([
  'functions/_lib/editorial-autopilot.ts',
  'functions/api/admin/indexing.ts',
].map(loadModule));

const ALL_MIGRATIONS = readdirSync('migrations')
  .filter((name) => name.endsWith('.sql'))
  .sort();

function createDb({ exclude0050 = false } = {}) {
  const sqlite = new DatabaseSync(':memory:');
  for (const file of ALL_MIGRATIONS) {
    if (exclude0050 && file === '0050_adaptive_publishing.sql') continue;
    sqlite.exec(readFileSync(`migrations/${file}`, 'utf8'));
  }
  return sqlite;
}

function makeLongHtml(linkPath = '/meta-ads/', words = 900) {
  const body = Array.from({ length: words }, (_, idx) => `маркетинг${idx}`).join(' ');
  const link = linkPath ? `<p>Подробнее на <a href="${linkPath}">странице услуги</a>.</p>` : '';
  return `<p>${body}</p>${link}`;
}

function seedArticle(sqlite, {
  id,
  slug,
  title,
  seoTitle = title,
  category = 'Meta Ads',
  publishedAt,
  status = 'published',
  content = makeLongHtml('/meta-ads/', 900),
}) {
  sqlite.prepare(`
    INSERT INTO articles (
      id, slug, title, category, read_time, date, description, content, image,
      seo_title, seo_description, tags_json, summary, key_takeaways_json,
      faq_json, case_data_json, status, published_at, updated_at
    ) VALUES (?, ?, ?, ?, '7 мин', 'декабрь 2026', ?, ?, 'https://cdn.example.test/cover.webp',
      ?, ?, '["Meta Ads"]', ?, '["Тезис 1"]', '[]', NULL, ?, ?, ?)
  `).run(
    id,
    slug,
    title,
    category,
    `Описание ${title}`,
    content,
    seoTitle,
    `SEO описание ${title}`,
    `Саммари ${title}`,
    status,
    publishedAt,
    publishedAt,
  );
}

function seedGoogleState(sqlite, url, path, verdict, inspectedAt = new Date().toISOString()) {
  sqlite.prepare(`
    INSERT INTO seo_indexing_urls (
      url, path, content_stamp, google_verdict, google_coverage_state, google_inspected_at, updated_at
    ) VALUES (?, ?, 'v1', ?, ?, ?, datetime('now'))
    ON CONFLICT(url) DO UPDATE SET
      google_verdict = excluded.google_verdict,
      google_coverage_state = excluded.google_coverage_state,
      google_inspected_at = excluded.google_inspected_at
  `).run(
    url,
    path,
    verdict,
    verdict === 'PASS' ? 'Страница отправлена и проиндексирована' : 'Просканирована, пока не проиндексирована',
    inspectedAt,
  );
}

function makeEnv(sqlite) {
  return {
    DB: new D1Database(sqlite),
    ADMIN_PASSWORD: PASSWORD,
    USE_D1_ARTICLES: 'true',
    SITE_URL: 'https://www.whalewzrd.com',
    GSC_PROPERTY: 'sc-domain:whalewzrd.com',
  };
}

function adminRequest(url, { method = 'GET', body } = {}) {
  const headers = { 'X-Admin-Password': PASSWORD };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  return new Request(url, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

function buildInventoryItems({ total, checked, indexed, recentTotal = 0, recentIndexed = 0, nowMs }) {
  const items = [];
  const oldPubIso = new Date(nowMs - 40 * 86_400_000).toISOString();
  const recentPubIso = new Date(nowMs - 8 * 86_400_000).toISOString();
  const inspectedAt = new Date(nowMs - 3600_000).toISOString();

  // Статическая страница не должна влиять на расчёт редакционной индексации
  items.push({
    url: 'https://www.whalewzrd.com/',
    path: '/',
    kind: 'static',
    title: 'Главная',
    state: { googleVerdict: 'NEUTRAL', googleInspectedAt: inspectedAt },
  });

  let remainIndexed = indexed;
  let remainRecent = recentTotal;
  let remainRecentIndexed = recentIndexed;

  for (let i = 1; i <= total; i += 1) {
    const isChecked = i <= checked;
    const isRecent = isChecked && remainRecent > 0;
    let verdict = null;
    if (isChecked) {
      if (isRecent) {
        remainRecent -= 1;
        if (remainRecentIndexed > 0) {
          verdict = 'PASS';
          remainRecentIndexed -= 1;
          remainIndexed -= 1;
        } else {
          verdict = 'NEUTRAL';
        }
      } else if (remainIndexed > 0) {
        verdict = 'PASS';
        remainIndexed -= 1;
      } else {
        verdict = 'NEUTRAL';
      }
    }
    items.push({
      url: `https://www.whalewzrd.com/blog/post-${i}`,
      path: `/blog/post-${i}`,
      kind: 'article',
      title: `Статья ${i}`,
      publishedAt: isRecent ? recentPubIso : oldPubIso,
      state: isChecked ? { googleVerdict: verdict, googleInspectedAt: inspectedAt } : null,
    });
  }
  return items;
}

test('evaluateEditorialAutopilot: пороги 90%/75%, выборка, свежее окно и 72ч гистерезис', () => {
  const nowMs = Date.UTC(2026, 11, 13, 15, 0, 0);
  const baseSettings = autopilotLib.defaultAutopilotSettings();

  // 1. >= 90% общая + >= 85% свежая + >= 80% охват + >= 20 проверенных -> boost (4/день)
  const boostItems = buildInventoryItems({ total: 30, checked: 30, indexed: 28, recentTotal: 7, recentIndexed: 6, nowMs });
  const boostEval = autopilotLib.evaluateEditorialAutopilot(boostItems, baseSettings, nowMs);
  assert.equal(boostEval.recommendedMode, 'boost');
  assert.equal(boostEval.effectiveMode, 'boost');
  assert.equal(boostEval.targetPerDay, 4);
  assert.equal(boostEval.hysteresisBlocked, false);

  // 2. 85% общая -> остаётся steady (2/день)
  const steadyItems = buildInventoryItems({ total: 40, checked: 40, indexed: 34, nowMs });
  const steadyEval = autopilotLib.evaluateEditorialAutopilot(steadyItems, baseSettings, nowMs);
  assert.equal(steadyEval.overallIndexRatePct, 85);
  assert.equal(steadyEval.effectiveMode, 'steady');
  assert.equal(steadyEval.targetPerDay, 2);

  // 3. Недостаточный охват (< 80% или < 20 проверенных) -> держит steady даже при 100% PASS
  const lowSampleItems = buildInventoryItems({ total: 15, checked: 15, indexed: 15, nowMs });
  const lowSampleEval = autopilotLib.evaluateEditorialAutopilot(lowSampleItems, baseSettings, nowMs);
  assert.equal(lowSampleEval.effectiveMode, 'steady');

  // 4. 72-часовой гистерезис сдерживает steady -> boost, если смена была 10 ч назад
  const recentChangeSettings = {
    ...baseSettings,
    currentMode: 'steady',
    lastModeChangeAt: new Date(nowMs - 10 * 3600_000).toISOString(),
  };
  const heldEval = autopilotLib.evaluateEditorialAutopilot(boostItems, recentChangeSettings, nowMs);
  assert.equal(heldEval.recommendedMode, 'boost');
  assert.equal(heldEval.effectiveMode, 'steady');
  assert.equal(heldEval.hysteresisBlocked, true);
  assert.ok(heldEval.hysteresisHoursLeft >= 60);

  // 5. Аварийный pause (< 75% общая) срабатывает НЕМЕДЛЕННО, игнорируя 72ч гистерезис
  const lowOverallItems = buildInventoryItems({ total: 25, checked: 25, indexed: 17, nowMs }); // 68%
  const pauseEval = autopilotLib.evaluateEditorialAutopilot(lowOverallItems, {
    ...baseSettings,
    currentMode: 'boost',
    lastModeChangeAt: new Date(nowMs - 4 * 3600_000).toISOString(),
  }, nowMs);
  assert.equal(pauseEval.overallIndexRatePct, 68);
  assert.equal(pauseEval.recommendedMode, 'pause');
  assert.equal(pauseEval.effectiveMode, 'pause');
  assert.equal(pauseEval.targetPerDay, 0);
  assert.equal(pauseEval.hysteresisBlocked, false);

  // 6. Просадка свежего окна 3-17 дн. < 60% также переводит в pause
  const badRecentItems = buildInventoryItems({ total: 30, checked: 30, indexed: 25, recentTotal: 6, recentIndexed: 2, nowMs });
  const badRecentEval = autopilotLib.evaluateEditorialAutopilot(badRecentItems, baseSettings, nowMs);
  assert.equal(badRecentEval.effectiveMode, 'pause');
});

test('evaluateArticleSeoGate: проверяет длину <title>, объём слов и внутренние ссылки', () => {
  const good = autopilotLib.evaluateArticleSeoGate({
    slug: 'targetolog-dlya-prilozheniy',
    title: 'Таргетолог для приложений в Meta Ads: как нанять',
    seoTitle: 'Таргетолог для приложений в Meta Ads: как нанять',
    content: makeLongHtml('/meta-apps/', 850),
  });
  assert.equal(good.pass, true);
  assert.equal(good.reasons.length, 0);
  assert.ok(good.fullTitleLen <= 65);
  assert.ok(good.wordCount >= 800);
  assert.equal(good.internalLinksCount, 1);

  const bad = autopilotLib.evaluateArticleSeoGate({
    slug: 'broken-draft',
    title: 'Очень длинный SEO-заголовок который гарантированно не поместится в выдачу Google никак',
    seoTitle: 'Очень длинный SEO-заголовок который гарантированно не поместится в выдачу Google никак',
    content: '<p>Короткий текст с <a href="/blog/broken-draft">самоссылкой</a> и всё.</p>',
  });
  assert.equal(bad.pass, false);
  assert.equal(bad.internalLinksCount, 0);
  assert.equal(bad.reasons.length, 3);
});

test('buildAutopilotReschedulePlan: не трогает парковку 2027, защищённый слаг и удерживает брак SEO-фильтра', () => {
  const nowMs = Date.UTC(2026, 11, 13, 12, 0, 0);
  const settings = autopilotLib.defaultAutopilotSettings();
  const queue = [
    ...Array.from({ length: 8 }, (_, idx) => ({
      slug: `wave-post-${idx + 1}`,
      publishedAt: new Date(nowMs + (idx + 1) * 86_400_000).toISOString(),
      seoGatePass: true,
    })),
    {
      slug: 'gate-failed-post',
      publishedAt: new Date(nowMs + 2 * 86_400_000).toISOString(),
      seoGatePass: false,
    },
    {
      slug: autopilotLib.PROTECTED_ARTICLE_SLUG,
      publishedAt: new Date(nowMs + 3 * 86_400_000).toISOString(),
      seoGatePass: true,
    },
    {
      slug: 'parked-2027-micro',
      publishedAt: '2027-12-15T10:00:00.000Z',
      seoGatePass: true,
    },
  ];

  // Boost: 4/день -> 8 статей за 2 дня, брак удержан, 2027 и защищённый не тронуты
  const boostPlan = autopilotLib.buildAutopilotReschedulePlan(queue, 'boost', settings, nowMs, () => 0.5);
  assert.equal(boostPlan.items.length, 8);
  assert.deepEqual(boostPlan.blockedSlugs, ['gate-failed-post']);
  assert.ok(!boostPlan.items.some((i) => i.slug === 'parked-2027-micro'));
  assert.ok(!boostPlan.items.some((i) => i.slug === autopilotLib.PROTECTED_ARTICLE_SLUG));
  assert.equal(new Set(boostPlan.items.map((i) => i.localDate)).size, 2);

  // Pause: сдвиг минимум на +7 дней вперёд по 1 статье/день
  const pausePlan = autopilotLib.buildAutopilotReschedulePlan(queue, 'pause', settings, nowMs, () => 0.5);
  assert.equal(pausePlan.items.length, 8);
  const firstPauseMs = Date.parse(pausePlan.items[0].publishedAt);
  assert.ok(firstPauseMs - nowMs >= 6.5 * 86_400_000, 'первый слот после паузы должен быть сдвинут примерно на +7 дней');
});

test('SQLite интеграция /api/admin/indexing: мягкий fallback без 0050 и полный цикл с 0050', async () => {
  // Часть A: без миграции 0050 GET отдаёт 200 с предупреждением, save_autopilot отдаёт 503 MIGRATION_REQUIRED
  const sqliteNo50 = createDb({ exclude0050: true });
  seedArticle(sqliteNo50, {
    id: 1,
    slug: 'live-article-1',
    title: 'Живая статья для проверки 0050',
    publishedAt: '2026-11-01T10:00:00.000Z',
  });
  const envNo50 = makeEnv(sqliteNo50);

  const getNo50 = await adminIndexing.onRequestGet({
    request: adminRequest('https://www.whalewzrd.com/api/admin/indexing?gsc=0'),
    env: envNo50,
    waitUntil: () => {},
  });
  assert.equal(getNo50.status, 200);
  const bodyNo50 = await getNo50.json();
  assert.equal(bodyNo50.success, true);
  assert.equal(bodyNo50.autopilot.migrationRequired, '0050_adaptive_publishing.sql');
  assert.equal(bodyNo50.autopilot.evaluation.effectiveMode, 'steady');

  const saveNo50 = await adminIndexing.onRequestPost({
    request: adminRequest('https://www.whalewzrd.com/api/admin/indexing', {
      method: 'POST',
      body: { action: 'save_autopilot', autopilot: { autopilotEnabled: true } },
    }),
    env: envNo50,
    waitUntil: () => {},
  });
  assert.equal(saveNo50.status, 503);
  const saveNo50Json = await saveNo50.json();
  assert.equal(saveNo50Json.code, 'MIGRATION_REQUIRED');
  assert.equal(saveNo50Json.migration, '0050_adaptive_publishing.sql');

  // Часть B: со всеми миграциями 0001..0050 (22 live-статьи, 21 PASS = 95.5% -> boost)
  const sqlite = createDb();
  const env = makeEnv(sqlite);
  const nowMs = Date.now();
  const oldPub = new Date(nowMs - 30 * 86_400_000).toISOString();

  for (let i = 1; i <= 22; i += 1) {
    const slug = `published-guide-${i}`;
    seedArticle(sqlite, { id: i, slug, title: `Руководство ${i}`, publishedAt: oldPub });
    seedGoogleState(
      sqlite,
      `https://www.whalewzrd.com/blog/${slug}`,
      `/blog/${slug}`,
      i <= 21 ? 'PASS' : 'NEUTRAL',
    );
  }

  // Активная очередь: 4 качественные статьи + 1 короткая без ссылок + 1 припаркованная на 2027
  const origFutureIso = new Date(nowMs + 5 * 86_400_000).toISOString();
  for (let j = 1; j <= 4; j += 1) {
    seedArticle(sqlite, {
      id: 100 + j,
      slug: `queued-guide-${j}`,
      title: `Новый SEO-гайд ${j}`,
      seoTitle: `Новый SEO-гайд ${j}: разбор`,
      publishedAt: new Date(nowMs + (j + 1) * 86_400_000).toISOString(),
      status: 'scheduled',
    });
  }
  seedArticle(sqlite, {
    id: 150,
    slug: 'queued-short-fail',
    title: 'Короткий черновик без ссылок',
    publishedAt: origFutureIso,
    status: 'scheduled',
    content: '<p>Слишком короткий текст.</p>',
  });
  const parkedIso = '2027-12-20T10:00:00.000Z';
  seedArticle(sqlite, {
    id: 151,
    slug: 'parked-2027-item',
    title: 'Припаркованная микротема 2027',
    publishedAt: parkedIso,
    status: 'scheduled',
  });

  // 1. Сохраняем настройки автопилота (autopilotEnabled: true, boostPerDay: 4)
  const saveRes = await adminIndexing.onRequestPost({
    request: adminRequest('https://www.whalewzrd.com/api/admin/indexing', {
      method: 'POST',
      body: {
        action: 'save_autopilot',
        autopilot: {
          autopilotEnabled: true,
          minPerDay: 2,
          boostPerDay: 4,
          boostThresholdPct: 90,
          pauseThresholdPct: 75,
          prepublishSeoGate: true,
        },
      },
    }),
    env,
    waitUntil: () => {},
  });
  assert.equal(saveRes.status, 200);
  const saveJson = await saveRes.json();
  assert.equal(saveJson.autopilotSettings.autopilotEnabled, true);

  // 2. Предпросмотр НЕ меняет даты в D1
  const beforeDates = sqlite
    .prepare("SELECT slug, published_at FROM articles WHERE slug LIKE 'queued-guide-%' ORDER BY slug")
    .all();
  const previewRes = await adminIndexing.onRequestPost({
    request: adminRequest('https://www.whalewzrd.com/api/admin/indexing', {
      method: 'POST',
      body: { action: 'preview_autopilot_schedule' },
    }),
    env,
    waitUntil: () => {},
  });
  assert.equal(previewRes.status, 200);
  const previewJson = await previewRes.json();
  assert.equal(previewJson.preview.mode, 'boost');
  assert.equal(previewJson.preview.targetPerDay, 4);
  assert.equal(previewJson.preview.plannedCount, 4);
  assert.deepEqual(previewJson.preview.blockedSlugs, ['queued-short-fail']);
  const afterPreviewDates = sqlite
    .prepare("SELECT slug, published_at FROM articles WHERE slug LIKE 'queued-guide-%' ORDER BY slug")
    .all();
  assert.deepEqual(afterPreviewDates, beforeDates);

  // 3. Применение перепланирует 4 статьи в boost (1 день), не трогает 2027 и брак, пишет лог
  const applyRes = await adminIndexing.onRequestPost({
    request: adminRequest('https://www.whalewzrd.com/api/admin/indexing', {
      method: 'POST',
      body: { action: 'apply_autopilot_schedule' },
    }),
    env,
    waitUntil: () => {},
  });
  assert.equal(applyRes.status, 200);
  const applyJson = await applyRes.json();
  assert.equal(applyJson.nextMode, 'boost');
  assert.equal(applyJson.rescheduledCount, 4);
  assert.equal(applyJson.blockedGateCount, 1);

  const parkedRow = sqlite.prepare("SELECT published_at FROM articles WHERE slug = 'parked-2027-item'").get();
  assert.equal(parkedRow.published_at, parkedIso, 'припаркованная статья 2027 не должна меняться');
  const blockedRow = sqlite.prepare("SELECT published_at FROM articles WHERE slug = 'queued-short-fail'").get();
  assert.equal(blockedRow.published_at, origFutureIso, 'статья, не прошедшая SEO-фильтр, не должна перепланироваться');

  // 4. GET возвращает сохранённый режим boost и запись в журнале решений
  const dashRes = await adminIndexing.onRequestGet({
    request: adminRequest('https://www.whalewzrd.com/api/admin/indexing?gsc=0'),
    env,
    waitUntil: () => {},
  });
  const dashJson = await dashRes.json();
  assert.equal(dashJson.autopilot.migrationRequired, null);
  assert.equal(dashJson.autopilot.settings.currentMode, 'boost');
  assert.equal(dashJson.autopilot.queueReadiness.activeQueueCount, 5);
  assert.equal(dashJson.autopilot.queueReadiness.parkedCount, 1);
  assert.equal(dashJson.autopilot.queueReadiness.blockedCount, 1);
  assert.ok(dashJson.autopilot.log.length >= 1);
  assert.equal(dashJson.autopilot.log[0].nextMode, 'boost');
  assert.equal(dashJson.autopilot.log[0].rescheduledCount, 4);

  // 5. Выключенный автопилот в cron НЕ меняет currentMode и НЕ перепланирует очередь
  await autopilotLib.saveAutopilotSettings(env.DB, {
    autopilotEnabled: false,
    currentMode: 'steady',
    lastModeChangeAt: null,
  });
  const cronOffCycle = await autopilotLib.runEditorialAutopilotCycle(
    env,
    env.DB,
    dashJson.items,
    [
      { slug: 'queued-guide-1', status: 'scheduled', publishedAt: new Date(nowMs + 2 * 86_400_000).toISOString() },
    ],
    { triggerSource: 'cron', applySchedule: false, nowMs },
  );
  assert.equal(cronOffCycle.rescheduledCount, 0);
  const afterOffSettings = await autopilotLib.readAutopilotSettingsSafe(env.DB);
  assert.equal(afterOffSettings.settings.currentMode, 'steady');
});

test('F-MP01-029: 425-article active queue fits boost/steady/pause within 240d horizon and invalidates SEO caches', async () => {
  const nowMs = Date.UTC(2026, 11, 27, 8, 0, 0);
  const settings = { ...autopilotLib.defaultAutopilotSettings(), minPerDay: 2, boostPerDay: 4 };
  const queue = Array.from({ length: 425 }, (_, idx) => ({
    slug: `deep-guide-${idx + 1}`,
    publishedAt: new Date(nowMs + (idx % 100 + 1) * 86_400_000).toISOString(),
    seoGatePass: true,
  }));
  queue.push({
    slug: 'parked-far-future',
    publishedAt: new Date(nowMs + 280 * 86_400_000).toISOString(),
    seoGatePass: true,
  });

  for (const mode of ['boost', 'steady', 'pause']) {
    const plan = autopilotLib.buildAutopilotReschedulePlan(queue, mode, settings, nowMs, () => 0.5);
    assert.notEqual(plan.capacityBlocked, true, `${mode} must fit 425 active articles`);
    assert.equal(plan.items.length, 425, `${mode} must place every active article`);
    assert.equal(plan.unchangedSlugs.length, 0, `${mode} must leave zero overflow`);
    assert.ok(!plan.items.some((item) => item.slug === 'parked-far-future'));
    const maxTs = Math.max(...plan.items.map((item) => Date.parse(item.publishedAt)));
    assert.ok(maxTs - nowMs <= autopilotLib.PARKED_HORIZON_MS, `${mode} must not push active articles past parked horizon`);
    if (mode === 'pause') {
      const minTs = Math.min(...plan.items.map((item) => Date.parse(item.publishedAt)));
      assert.ok(minTs - nowMs >= 6.5 * 86_400_000, 'pause must still hold publications for ~7 days');
    }
  }

  // Verify runEditorialAutopilotCycle invalidates SEO caches after rescheduling.
  const deletedUrls = [];
  const origDelete = globalThis.caches.default.delete;
  globalThis.caches.default.delete = async (req) => {
    deletedUrls.push(typeof req === 'string' ? req : req?.url || String(req));
    return true;
  };
  const sqlite = createDb();
  try {
    const env = makeEnv(sqlite);
    const livePub = new Date(nowMs - 30 * 86_400_000).toISOString();
    for (let i = 1; i <= 22; i += 1) {
      const slug = `cache-live-${i}`;
      seedArticle(sqlite, { id: i, slug, title: `Статья ${i}`, publishedAt: livePub });
      seedGoogleState(sqlite, `https://www.whalewzrd.com/blog/${slug}`, `/blog/${slug}`, 'PASS');
    }
    seedArticle(sqlite, {
      id: 201,
      slug: 'cache-queued-1',
      title: 'Запланированный гайд для сброса кэша',
      seoTitle: 'Запланированный гайд для сброса кэша',
      publishedAt: new Date(nowMs + 5 * 86_400_000).toISOString(),
      status: 'scheduled',
    });
    const dashRes = await adminIndexing.onRequestGet({
      request: adminRequest('https://www.whalewzrd.com/api/admin/indexing?gsc=0'),
      env,
      waitUntil: () => {},
    });
    const dashJson = await dashRes.json();
    const pendingBg = [];
    const cycle = await autopilotLib.runEditorialAutopilotCycle(
      env,
      env.DB,
      dashJson.items,
      [{
        id: 201,
        slug: 'cache-queued-1',
        title: 'Запланированный гайд для сброса кэша',
        category: 'Meta Ads',
        readTime: '7 мин',
        date: 'декабрь 2026',
        description: 'Описание',
        content: makeLongHtml('/meta-ads/', 900),
        image: 'https://cdn.example.test/cover.webp',
        status: 'scheduled',
        publishedAt: new Date(nowMs + 5 * 86_400_000).toISOString(),
      }],
      { triggerSource: 'manual', applySchedule: true, waitUntil: (p) => pendingBg.push(p), nowMs },
    );
    await Promise.all(pendingBg);
    assert.equal(cycle.rescheduledCount, 1);
    assert.ok(deletedUrls.some((u) => u.includes('/sitemap.xml')), 'sitemap cache must be invalidated');
    assert.ok(deletedUrls.some((u) => u.includes('/api/articles')), 'articles API cache must be invalidated');
  } finally {
    globalThis.caches.default.delete = origDelete;
    sqlite.close();
  }
});
