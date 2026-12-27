import { buildSeoCacheTargets, invalidateSeoCaches, purgeCloudflareEdgeCache } from './article-cache';
import { persistD1ArticlesSnapshot } from './articles';
import { writeScheduleToD1 } from './d1';
import { isMissingSchemaError } from './migration-guard';
import type { InventoryUrlItem } from './seo-indexing';
import type { Article, Env } from './types';
import { ownerTomorrow, planSchedule, type ScheduledItem } from '../../src/app/utils/publishSchedule';

export type AutopilotMode = 'pause' | 'steady' | 'boost';

export const AUTOPILOT_MIGRATION = '0050_adaptive_publishing.sql';
export const AUTOPILOT_HYSTERESIS_MS = 72 * 3600_000;
/** Статьи, отложенные дальше 240 дней (например, парковка на 2027 год), автопилот не трогает. */
export const PARKED_HORIZON_MS = 240 * 86_400_000;
export const PROTECTED_ARTICLE_SLUG = 'kak-meta-ads-i-google-ads-sozdayut-effektivnuyu-voronku-prodazh';
const TITLE_SUFFIX_LEN = ' | Whale Wizard'.length;
const GATE_MAX_FULL_TITLE_LEN = 65;
const GATE_MIN_WORDS = 800;
const PAUSE_HOLD_DAYS = 7;

export interface EditorialAutopilotSettings {
  autopilotEnabled: boolean;
  minPerDay: number;
  boostPerDay: number;
  boostThresholdPct: number;
  pauseThresholdPct: number;
  prepublishSeoGate: boolean;
  currentMode: AutopilotMode;
  lastModeChangeAt: string | null;
  lastEvaluatedAt: string | null;
}

export interface EditorialAutopilotEvaluation {
  totalPublished: number;
  checkedPublished: number;
  indexedPublished: number;
  coveragePct: number;
  overallIndexRatePct: number | null;
  recentCheckedCount: number;
  recentIndexedCount: number;
  recentIndexRate14dPct: number | null;
  staleNotIndexedCount: number;
  recommendedMode: AutopilotMode;
  effectiveMode: AutopilotMode;
  targetPerDay: number;
  hysteresisBlocked: boolean;
  hysteresisHoursLeft: number;
  reason: string;
}

export interface ArticleSeoGateItem {
  slug: string;
  title: string;
  publishedAt: string;
  pass: boolean;
  reasons: string[];
  fullTitleLen: number;
  wordCount: number;
  internalLinksCount: number;
}

export interface QueueReadinessSummary {
  activeQueueCount: number;
  parkedCount: number;
  passedCount: number;
  blockedCount: number;
  blockedItems: ArticleSeoGateItem[];
  nextScheduledAt: string | null;
}

export interface EditorialAutopilotLogRow {
  id: number;
  triggerSource: string;
  previousMode: AutopilotMode;
  nextMode: AutopilotMode;
  overallIndexRatePct: number | null;
  recentIndexRatePct: number | null;
  checkedCount: number;
  rescheduledCount: number;
  blockedGateCount: number;
  summary: string;
  details: Record<string, unknown> | null;
  createdAt: string;
}

export interface EditorialAutopilotSnapshot {
  migrationRequired: string | null;
  settings: EditorialAutopilotSettings;
  evaluation: EditorialAutopilotEvaluation;
  queueReadiness: QueueReadinessSummary;
  log: EditorialAutopilotLogRow[];
}

export function defaultAutopilotSettings(): EditorialAutopilotSettings {
  return {
    autopilotEnabled: false,
    minPerDay: 2,
    boostPerDay: 4,
    boostThresholdPct: 90,
    pauseThresholdPct: 75,
    prepublishSeoGate: true,
    currentMode: 'steady',
    lastModeChangeAt: null,
    lastEvaluatedAt: null,
  };
}

function normalizeMode(raw: unknown): AutopilotMode {
  return raw === 'pause' || raw === 'boost' || raw === 'steady' ? raw : 'steady';
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(num)));
}

function roundPct(num: number, den: number): number | null {
  if (den <= 0) return null;
  return Math.round((num / den) * 1000) / 10;
}

function parseTsMs(raw: string | null | undefined): number {
  if (!raw) return NaN;
  const trimmed = String(raw).trim();
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(trimmed)
    ? `${trimmed.replace(' ', 'T')}Z`
    : trimmed;
  return Date.parse(normalized);
}

/** Припаркованные в далёкое будущее черновики (например, дек 2027) не входят в активную очередь. */
export function isParkedFutureArticle(publishedAt: string | null | undefined, nowMs = Date.now()): boolean {
  const ts = parseTsMs(publishedAt);
  if (!Number.isFinite(ts)) return false;
  return ts - nowMs > PARKED_HORIZON_MS;
}

/**
 * Проверка Pre-Publish SEO Gate для статьи из очереди:
 * 1) итоговый `<title>` с суффиксом ` | Whale Wizard` не длиннее 65 символов;
 * 2) объём текста (заголовок + саммари + тезисы + тело + FAQ) >= 800 слов;
 * 3) минимум 1 внутренняя ссылка в теле статьи (связь с услугой или хабом).
 */
export function evaluateArticleSeoGate(article: {
  slug: string;
  title?: string | null;
  seoTitle?: string | null;
  summary?: string | null;
  keyTakeaways?: string[] | null;
  content?: string | null;
  faq?: Array<{ question?: string; answer?: string }> | null;
  publishedAt?: string | null;
}): ArticleSeoGateItem {
  const baseTitle = String(article.seoTitle || article.title || '').trim();
  const fullTitleLen = baseTitle.length + TITLE_SUFFIX_LEN;
  const faqText = Array.isArray(article.faq)
    ? article.faq.map((entry) => `${entry?.question || ''} ${entry?.answer || ''}`).join(' ')
    : '';
  const takeawaysText = Array.isArray(article.keyTakeaways) ? article.keyTakeaways.join(' ') : '';
  const combinedText = `${article.title || ''} ${article.summary || ''} ${takeawaysText} ${article.content || ''} ${faqText}`
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const wordCount = combinedText ? combinedText.split(' ').filter(Boolean).length : 0;

  const content = String(article.content || '');
  const linkRegex = /(?:href\s*=\s*["']|\]\()(?:https?:\/\/(?:www\.)?whalewzrd\.com)?(\/[a-z0-9_/-]*)/gi;
  const uniqueLinks = new Set<string>();
  let match: RegExpExecArray | null;
  while ((match = linkRegex.exec(content)) !== null) {
    const rawPath = (match[1] || '').split(/[?#]/)[0];
    if (rawPath && rawPath !== `/blog/${article.slug}` && rawPath !== `/cases/${article.slug}`) {
      uniqueLinks.add(rawPath);
    }
  }
  const internalLinksCount = uniqueLinks.size;

  const reasons: string[] = [];
  if (!baseTitle) {
    reasons.push('Пустой SEO-заголовок');
  } else if (fullTitleLen > GATE_MAX_FULL_TITLE_LEN) {
    reasons.push(`Длинный <title> (${fullTitleLen} симв., лимит ${GATE_MAX_FULL_TITLE_LEN})`);
  }
  if (wordCount < GATE_MIN_WORDS) {
    reasons.push(`Короткий текст (${wordCount} слов, минимум ${GATE_MIN_WORDS})`);
  }
  if (internalLinksCount < 1) {
    reasons.push('Нет внутренних ссылок на услуги или статьи');
  }

  return {
    slug: article.slug,
    title: String(article.title || article.slug),
    publishedAt: String(article.publishedAt || ''),
    pass: reasons.length === 0,
    reasons,
    fullTitleLen,
    wordCount,
    internalLinksCount,
  };
}

/**
 * Расчёт целевого режима и темпа публикаций на основе реальных статусов Google URL Inspection
 * по опубликованным статьям и кейсам (исключая статические страницы).
 */
export function evaluateEditorialAutopilot(
  items: InventoryUrlItem[],
  settings: EditorialAutopilotSettings,
  nowMs = Date.now(),
): EditorialAutopilotEvaluation {
  const editorialItems = items.filter((item) => {
    if (item.kind === 'static') return false;
    // Search Console cannot be expected to have inspected a new URL within a
    // day. Do not slow publishing just because today's new pages added rows.
    if (item.state?.googleInspectedAt) return true;
    const published = parseTsMs(item.publishedAt);
    return !Number.isFinite(published) || nowMs - published >= 86_400_000;
  });
  const totalPublished = editorialItems.length;
  const checkedItems = editorialItems.filter(
    (item) => Boolean(item.state?.googleInspectedAt) && Boolean(item.state?.googleVerdict),
  );
  const checkedPublished = checkedItems.length;
  const indexedPublished = checkedItems.filter((item) => item.state?.googleVerdict === 'PASS').length;
  const coveragePct = roundPct(checkedPublished, totalPublished) ?? 0;
  const overallIndexRatePct = roundPct(indexedPublished, checkedPublished);

  // Свежее окно 3–17 дней: даёт Google 72 часа на первичный обход самых свежих статей
  const threeDaysMs = 3 * 86_400_000;
  const seventeenDaysMs = 17 * 86_400_000;
  const fourteenDaysMs = 14 * 86_400_000;

  const recentCheckedItems = checkedItems.filter((item) => {
    const pubMs = parseTsMs(item.publishedAt);
    if (!Number.isFinite(pubMs)) return false;
    const age = nowMs - pubMs;
    return age >= threeDaysMs && age <= seventeenDaysMs;
  });
  const recentCheckedCount = recentCheckedItems.length;
  const recentIndexedCount = recentCheckedItems.filter((item) => item.state?.googleVerdict === 'PASS').length;
  const recentIndexRate14dPct = roundPct(recentIndexedCount, recentCheckedCount);

  const staleNotIndexedCount = checkedItems.filter((item) => {
    if (item.state?.googleVerdict === 'PASS') return false;
    const pubMs = parseTsMs(item.publishedAt);
    return Number.isFinite(pubMs) && nowMs - pubMs >= fourteenDaysMs;
  }).length;

  let recommendedMode: AutopilotMode = 'steady';
  let reason = '';

  const lowOverall = checkedPublished >= 10
    && overallIndexRatePct !== null
    && overallIndexRatePct < settings.pauseThresholdPct;
  const lowRecent = recentCheckedCount >= 5
    && recentIndexRate14dPct !== null
    && recentIndexRate14dPct < 60;

  const canBoostCoverage = coveragePct >= 80 && checkedPublished >= 20;
  const meetsOverallBoost = overallIndexRatePct !== null && overallIndexRatePct >= settings.boostThresholdPct;
  const meetsRecentBoost = recentCheckedCount < 3 || (recentIndexRate14dPct !== null && recentIndexRate14dPct >= 85);

  if (lowOverall || lowRecent) {
    recommendedMode = 'pause';
    reason = lowOverall
      ? `Индексация Google упала до ${overallIndexRatePct}% (ниже порога паузы ${settings.pauseThresholdPct}%) — очередь нужно притормозить до восстановления обхода.`
      : `Свежие статьи (3–17 дней) индексируются лишь на ${recentIndexRate14dPct}% (< 60%) — ставим очередь на паузу, чтобы не копить хвост.`;
  } else if (canBoostCoverage && meetsOverallBoost && meetsRecentBoost) {
    recommendedMode = 'boost';
    reason = `В индексе Google ${overallIndexRatePct}% статей (порог ${settings.boostThresholdPct}% выполнен, проверено ${coveragePct}%) — можно ускорять до ${settings.boostPerDay} ст./день.`;
  } else {
    recommendedMode = 'steady';
    if (!canBoostCoverage) {
      recommendedMode = settings.currentMode;
      reason = `Проверено ${checkedPublished} из ${totalPublished} статей (${coveragePct}%). Выборки недостаточно, текущий темп не меняем.`;
    } else if (!meetsOverallBoost) {
      reason = `В индексе Google ${overallIndexRatePct ?? 0}% статей (цель для ускорения — ${settings.boostThresholdPct}%) — держим безопасный темп ${settings.minPerDay} ст./день.`;
    } else {
      reason = `Свежее окно 3–17 дней: ${recentIndexRate14dPct ?? 0}% (для ускорения нужно ≥85%) — держим базовый темп ${settings.minPerDay} ст./день.`;
    }
  }

  // Защита от дребезга (72 ч): сдерживает переключение steady <-> boost, но НЕ задерживает аварийный pause.
  let effectiveMode: AutopilotMode = recommendedMode;
  let hysteresisBlocked = false;
  let hysteresisHoursLeft = 0;

  if (recommendedMode !== settings.currentMode && recommendedMode !== 'pause' && settings.lastModeChangeAt) {
    const lastChangeMs = parseTsMs(settings.lastModeChangeAt);
    if (Number.isFinite(lastChangeMs)) {
      const elapsed = nowMs - lastChangeMs;
      if (elapsed >= 0 && elapsed < AUTOPILOT_HYSTERESIS_MS) {
        effectiveMode = settings.currentMode;
        hysteresisBlocked = true;
        hysteresisHoursLeft = Math.max(1, Math.ceil((AUTOPILOT_HYSTERESIS_MS - elapsed) / 3600_000));
        reason += ` Переключение режима сдержано защитой от дребезга (осталось ~${hysteresisHoursLeft} ч).`;
      }
    }
  }

  const targetPerDay = effectiveMode === 'pause'
    ? 0
    : effectiveMode === 'boost'
      ? settings.boostPerDay
      : settings.minPerDay;

  return {
    totalPublished,
    checkedPublished,
    indexedPublished,
    coveragePct,
    overallIndexRatePct,
    recentCheckedCount,
    recentIndexedCount,
    recentIndexRate14dPct,
    staleNotIndexedCount,
    recommendedMode,
    effectiveMode,
    targetPerDay,
    hysteresisBlocked,
    hysteresisHoursLeft,
    reason,
  };
}

/**
 * Раскладывает активную очередь (будущие статьи, кроме припаркованных >240 дн.)
 * под целевой режим автопилота без изменения текстов и без затрагивания вышедших статей.
 */
export function buildAutopilotReschedulePlan(
  activeQueue: Array<{ slug: string; publishedAt: string; seoGatePass: boolean }>,
  targetMode: AutopilotMode,
  settings: EditorialAutopilotSettings,
  nowMs = Date.now(),
  random?: () => number,
): {
  items: ScheduledItem[];
  blockedSlugs: string[];
  unchangedSlugs: string[];
  capacityBlocked?: boolean;
} {
  const ordered = [...activeQueue]
    .filter((entry) => entry.slug !== PROTECTED_ARTICLE_SLUG && !isParkedFutureArticle(entry.publishedAt, nowMs))
    .sort((a, b) => parseTsMs(a.publishedAt) - parseTsMs(b.publishedAt));

  const blockedSlugs: string[] = [];
  const eligible: Array<{ slug: string; publishedAt: string }> = [];
  for (const entry of ordered) {
    if (settings.prepublishSeoGate && !entry.seoGatePass) {
      blockedSlugs.push(entry.slug);
    } else {
      eligible.push({ slug: entry.slug, publishedAt: entry.publishedAt });
    }
  }

  if (eligible.length === 0) {
    return { items: [], blockedSlugs, unchangedSlugs: [] };
  }

  // Never accelerate beyond the configured cadence, pull parked items into
  // the active queue, or move only a prefix. All dates remain untouched if
  // the entire eligible queue will not fit inside the owner's active horizon.
  const activeDays = Math.floor(PARKED_HORIZON_MS / 86_400_000) - (targetMode === 'pause' ? PAUSE_HOLD_DAYS : 1);
  // В режиме pause держим 7-дневную паузу и затем выходим по 1 статье/день;
  // если активная очередь превышает activeDays (например, 400+ статей),
  // после 7-дневной паузы возвращаемся к базовому minPerDay, чтобы ни одна
  // статья не осталась на завтра и не улетела за горизонт парковки.
  const pausePerDay = eligible.length <= activeDays ? 1 : Math.max(1, settings.minPerDay);
  const perDay = targetMode === 'pause'
    ? pausePerDay
    : targetMode === 'boost'
      ? settings.boostPerDay
      : settings.minPerDay;
  const capacity = activeDays * perDay;
  if (eligible.length > capacity) return {
    items: [], blockedSlugs, unchangedSlugs: eligible.map(a => a.slug), capacityBlocked: true,
  };

  // В режиме pause безопасно сдвигаем ближайшие слоты вперёд на 7 дней, сохраняя порядок очереди.
  if (targetMode === 'pause') {
    const startMs = nowMs + PAUSE_HOLD_DAYS * 86_400_000;
    const startDate = ownerTomorrow(startMs - 86_400_000);
    const daysNeeded = Math.min(activeDays, Math.max(1, Math.ceil(eligible.length / pausePerDay)));
    const planned = planSchedule(
      eligible.map((item) => item.slug),
      {
        startDate,
        days: daysNeeded,
        perDay: pausePerDay,
        fromHour: 10,
        toHour: 20,
        shuffle: false,
        now: nowMs,
        ...(random ? { random } : {}),
      },
    );
    return { items: planned.items, blockedSlugs, unchangedSlugs: planned.overflow };
  }

  const daysNeeded = Math.min(activeDays, Math.max(1, Math.ceil(eligible.length / Math.max(1, perDay))));
  const planned = planSchedule(
    eligible.map((item) => item.slug),
    {
      startDate: ownerTomorrow(nowMs),
      days: daysNeeded,
      perDay,
      fromHour: 10,
      toHour: 20,
      shuffle: false,
      now: nowMs,
      ...(random ? { random } : {}),
    },
  );
  return { items: planned.items, blockedSlugs, unchangedSlugs: planned.overflow };
}

export async function readAutopilotSettingsSafe(db: D1Database): Promise<{
  migrationRequired: string | null;
  settings: EditorialAutopilotSettings;
}> {
  try {
    const row = await db
      .prepare('SELECT * FROM editorial_autopilot_settings WHERE id = 1 LIMIT 1')
      .first<Record<string, unknown>>();
    if (!row) return { migrationRequired: null, settings: defaultAutopilotSettings() };
    const def = defaultAutopilotSettings();
    return {
      migrationRequired: null,
      settings: {
        autopilotEnabled: Number(row.autopilot_enabled ?? 0) === 1,
        minPerDay: clampInt(row.min_per_day, 1, 3, def.minPerDay),
        boostPerDay: clampInt(row.boost_per_day, 3, 6, def.boostPerDay),
        boostThresholdPct: clampInt(row.boost_threshold_pct, 80, 98, def.boostThresholdPct),
        pauseThresholdPct: clampInt(row.pause_threshold_pct, 50, 85, def.pauseThresholdPct),
        prepublishSeoGate: Number(row.prepublish_seo_gate ?? 1) === 1,
        currentMode: normalizeMode(row.current_mode),
        lastModeChangeAt: row.last_mode_change_at ? String(row.last_mode_change_at) : null,
        lastEvaluatedAt: row.last_evaluated_at ? String(row.last_evaluated_at) : null,
      },
    };
  } catch (error) {
    if (isMissingSchemaError(error)) {
      return { migrationRequired: AUTOPILOT_MIGRATION, settings: defaultAutopilotSettings() };
    }
    throw error;
  }
}

export async function saveAutopilotSettings(
  db: D1Database,
  patch: Partial<Pick<
    EditorialAutopilotSettings,
    | 'autopilotEnabled'
    | 'minPerDay'
    | 'boostPerDay'
    | 'boostThresholdPct'
    | 'pauseThresholdPct'
    | 'prepublishSeoGate'
    | 'currentMode'
    | 'lastModeChangeAt'
    | 'lastEvaluatedAt'
  >>,
): Promise<EditorialAutopilotSettings> {
  const existing = await readAutopilotSettingsSafe(db);
  if (existing.migrationRequired) {
    throw new Error(`no such table: editorial_autopilot_settings`);
  }
  const cur = existing.settings;
  const minPerDay = patch.minPerDay !== undefined ? clampInt(patch.minPerDay, 1, 3, cur.minPerDay) : cur.minPerDay;
  const boostPerDay = Math.max(
    minPerDay + 1,
    patch.boostPerDay !== undefined ? clampInt(patch.boostPerDay, 3, 6, cur.boostPerDay) : cur.boostPerDay,
  );
  const pauseThresholdPct = patch.pauseThresholdPct !== undefined
    ? clampInt(patch.pauseThresholdPct, 50, 85, cur.pauseThresholdPct)
    : cur.pauseThresholdPct;
  const boostThresholdPct = Math.max(
    pauseThresholdPct + 5,
    patch.boostThresholdPct !== undefined ? clampInt(patch.boostThresholdPct, 80, 98, cur.boostThresholdPct) : cur.boostThresholdPct,
  );

  const next: EditorialAutopilotSettings = {
    autopilotEnabled: patch.autopilotEnabled !== undefined ? Boolean(patch.autopilotEnabled) : cur.autopilotEnabled,
    minPerDay,
    boostPerDay,
    boostThresholdPct,
    pauseThresholdPct,
    prepublishSeoGate: patch.prepublishSeoGate !== undefined ? Boolean(patch.prepublishSeoGate) : cur.prepublishSeoGate,
    currentMode: patch.currentMode !== undefined ? normalizeMode(patch.currentMode) : cur.currentMode,
    lastModeChangeAt: patch.lastModeChangeAt !== undefined ? patch.lastModeChangeAt : cur.lastModeChangeAt,
    lastEvaluatedAt: patch.lastEvaluatedAt !== undefined ? patch.lastEvaluatedAt : cur.lastEvaluatedAt,
  };

  await db.prepare(
    `INSERT INTO editorial_autopilot_settings (
      id, autopilot_enabled, min_per_day, boost_per_day, boost_threshold_pct, pause_threshold_pct,
      prepublish_seo_gate, current_mode, last_mode_change_at, last_evaluated_at, updated_at
    ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(id) DO UPDATE SET
      autopilot_enabled = excluded.autopilot_enabled,
      min_per_day = excluded.min_per_day,
      boost_per_day = excluded.boost_per_day,
      boost_threshold_pct = excluded.boost_threshold_pct,
      pause_threshold_pct = excluded.pause_threshold_pct,
      prepublish_seo_gate = excluded.prepublish_seo_gate,
      current_mode = excluded.current_mode,
      last_mode_change_at = excluded.last_mode_change_at,
      last_evaluated_at = excluded.last_evaluated_at,
      updated_at = datetime('now')`,
  ).bind(
    next.autopilotEnabled ? 1 : 0,
    next.minPerDay,
    next.boostPerDay,
    next.boostThresholdPct,
    next.pauseThresholdPct,
    next.prepublishSeoGate ? 1 : 0,
    next.currentMode,
    next.lastModeChangeAt,
    next.lastEvaluatedAt,
  ).run();

  return (await readAutopilotSettingsSafe(db)).settings;
}

export async function readAutopilotLogSafe(db: D1Database, limit = 15): Promise<EditorialAutopilotLogRow[]> {
  try {
    const res = await db
      .prepare('SELECT * FROM editorial_autopilot_log ORDER BY id DESC LIMIT ?')
      .bind(limit)
      .all<Record<string, unknown>>();
    return (res.results || []).map((row) => {
      let details: Record<string, unknown> | null = null;
      try {
        const parsed = row.details_json ? JSON.parse(String(row.details_json)) : null;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) details = parsed as Record<string, unknown>;
      } catch {
        details = null;
      }
      return {
        id: Number(row.id),
        triggerSource: String(row.trigger_source || 'manual'),
        previousMode: normalizeMode(row.previous_mode),
        nextMode: normalizeMode(row.next_mode),
        overallIndexRatePct: row.overall_index_rate_pct !== null && row.overall_index_rate_pct !== undefined
          ? Number(row.overall_index_rate_pct)
          : null,
        recentIndexRatePct: row.recent_index_rate_pct !== null && row.recent_index_rate_pct !== undefined
          ? Number(row.recent_index_rate_pct)
          : null,
        checkedCount: Number(row.checked_count || 0),
        rescheduledCount: Number(row.rescheduled_count || 0),
        blockedGateCount: Number(row.blocked_gate_count || 0),
        summary: String(row.summary || ''),
        details,
        createdAt: String(row.created_at || ''),
      };
    });
  } catch (error) {
    if (isMissingSchemaError(error)) return [];
    throw error;
  }
}

export async function recordAutopilotLog(
  db: D1Database,
  entry: {
    triggerSource: 'cron' | 'manual';
    previousMode: AutopilotMode;
    nextMode: AutopilotMode;
    overallIndexRatePct: number | null;
    recentIndexRatePct: number | null;
    checkedCount: number;
    rescheduledCount: number;
    blockedGateCount: number;
    summary: string;
    details?: Record<string, unknown>;
  },
): Promise<void> {
  await db.prepare(
    `INSERT INTO editorial_autopilot_log (
      trigger_source, previous_mode, next_mode, overall_index_rate_pct, recent_index_rate_pct,
      checked_count, rescheduled_count, blocked_gate_count, summary, details_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    entry.triggerSource,
    entry.previousMode,
    entry.nextMode,
    entry.overallIndexRatePct,
    entry.recentIndexRatePct,
    entry.checkedCount,
    entry.rescheduledCount,
    entry.blockedGateCount,
    entry.summary.slice(0, 500),
    entry.details ? JSON.stringify(entry.details).slice(0, 8000) : null,
  ).run();
}

export async function inspectActiveQueueReadiness(
  db: D1Database,
  allArticles: Article[],
  nowMs = Date.now(),
): Promise<{
  summary: QueueReadinessSummary;
  activeItems: Array<{ slug: string; publishedAt: string; seoGatePass: boolean; gate: ArticleSeoGateItem }>;
}> {
  const futureScheduled = allArticles.filter(
    (article) => article.status !== 'draft'
      && Boolean(article.publishedAt)
      && parseTsMs(article.publishedAt) > nowMs,
  );
  const activeSummaries = futureScheduled
    .filter((article) => !isParkedFutureArticle(article.publishedAt, nowMs))
    .sort((a, b) => parseTsMs(a.publishedAt) - parseTsMs(b.publishedAt));
  const parkedCount = futureScheduled.length - activeSummaries.length;

  if (activeSummaries.length === 0) {
    return {
      summary: {
        activeQueueCount: 0,
        parkedCount,
        passedCount: 0,
        blockedCount: 0,
        blockedItems: [],
        nextScheduledAt: null,
      },
      activeItems: [],
    };
  }

  // Читаем тексты только активной очереди (обычно 10–40 статей), а не все 315 записей.
  const activeItems: Array<{ slug: string; publishedAt: string; seoGatePass: boolean; gate: ArticleSeoGateItem }> = [];
  for (let offset = 0; offset < activeSummaries.length; offset += 80) {
    const chunkItems = activeSummaries.slice(offset, offset + 80);
    const chunk = chunkItems.map(item => item.slug);
    const fullBySlug = new Map<string, Record<string, unknown>>();
    const placeholders = chunk.map(() => '?').join(', ');
    try {
      const res = await db
        .prepare(
          `SELECT slug, title, seo_title, summary, key_takeaways_json, content, faq_json, published_at
           FROM articles WHERE slug IN (${placeholders})`,
        )
        .bind(...chunk)
        .all<Record<string, unknown>>();
      for (const row of res.results || []) {
        if (row.slug) fullBySlug.set(String(row.slug), row);
      }
    } catch {
      throw new Error('Не удалось проверить очередь публикаций. Расписание не изменено.');
    }
    for (const item of chunkItems) {
      const row = fullBySlug.get(item.slug);
      let keyTakeaways: string[] = [];
      let faq: Array<{ question?: string; answer?: string }> = [];
      try {
        const parsedTakeaways = row?.key_takeaways_json ? JSON.parse(String(row.key_takeaways_json)) : [];
        if (Array.isArray(parsedTakeaways)) keyTakeaways = parsedTakeaways.map(String);
      } catch {
        keyTakeaways = [];
      }
      try {
        const parsedFaq = row?.faq_json ? JSON.parse(String(row.faq_json)) : [];
        if (Array.isArray(parsedFaq)) faq = parsedFaq as Array<{ question?: string; answer?: string }>;
      } catch {
        faq = [];
      }
      const gate = evaluateArticleSeoGate({
        slug: item.slug,
        title: row?.title ? String(row.title) : item.title,
        seoTitle: row?.seo_title ? String(row.seo_title) : item.seoTitle,
        summary: row?.summary ? String(row.summary) : item.summary,
        keyTakeaways,
        content: row?.content ? String(row.content) : item.content,
        faq,
        publishedAt: item.publishedAt,
      });
      activeItems.push({
        slug: item.slug,
        publishedAt: String(item.publishedAt || ''),
        seoGatePass: gate.pass,
        gate,
      });
    }
  }

  const blockedItems = activeItems.filter((entry) => !entry.seoGatePass).map((entry) => entry.gate);
  return {
    summary: {
      activeQueueCount: activeItems.length,
      parkedCount,
      passedCount: activeItems.length - blockedItems.length,
      blockedCount: blockedItems.length,
      blockedItems: blockedItems.slice(0, 20),
      nextScheduledAt: activeItems[0]?.publishedAt || null,
    },
    activeItems,
  };
}

export async function buildEditorialAutopilotSnapshot(
  db: D1Database,
  items: InventoryUrlItem[],
  allArticles: Article[],
  nowMs = Date.now(),
): Promise<EditorialAutopilotSnapshot> {
  const [{ migrationRequired, settings }, log, queue] = await Promise.all([
    readAutopilotSettingsSafe(db),
    readAutopilotLogSafe(db, 12),
    inspectActiveQueueReadiness(db, allArticles, nowMs),
  ]);
  const evaluation = evaluateEditorialAutopilot(items, settings, nowMs);
  return {
    migrationRequired,
    settings,
    evaluation,
    queueReadiness: queue.summary,
    log,
  };
}

/**
 * Выполняет оценку и (при включённом автопилоте или ручном применении) пересчитывает
 * расписание активной очереди статей в D1, фиксируя решение в editorial_autopilot_log.
 */
export async function runEditorialAutopilotCycle(
  env: Env,
  db: D1Database,
  items: InventoryUrlItem[],
  allArticles: Article[],
  options: {
    triggerSource: 'cron' | 'manual';
    applySchedule?: boolean;
    waitUntil?: (promise: Promise<unknown>) => void;
    nowMs?: number;
  },
): Promise<{
  ran: boolean;
  migrationRequired: string | null;
  modeChanged: boolean;
  previousMode: AutopilotMode;
  nextMode: AutopilotMode;
  rescheduledCount: number;
  blockedGateCount: number;
  summary: string;
  evaluation: EditorialAutopilotEvaluation;
  plannedItems: ScheduledItem[];
}> {
  const nowMs = options.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const { migrationRequired, settings } = await readAutopilotSettingsSafe(db);
  const evaluation = evaluateEditorialAutopilot(items, settings, nowMs);
  const queue = await inspectActiveQueueReadiness(db, allArticles, nowMs);

  const previousMode = settings.currentMode;
  const nextMode = evaluation.effectiveMode;
  const modeChanged = nextMode !== previousMode;

  const shouldReschedule = Boolean(
    options.applySchedule
    || (options.triggerSource === 'cron' && settings.autopilotEnabled && modeChanged),
  );

  const plan = shouldReschedule
    ? buildAutopilotReschedulePlan(queue.activeItems, nextMode, settings, nowMs)
    : { items: [], blockedSlugs: queue.summary.blockedItems.map((b) => b.slug), unchangedSlugs: [] };

  let rescheduledCount = 0;
  let scheduleConflicts = 0;
  if (shouldReschedule && plan.items.length > 0) {
    const previousDates = new Map(queue.activeItems.map(item => [item.slug, item.publishedAt]));
    const result = await writeScheduleToD1(
      env,
      plan.items.map(({ slug, publishedAt }) => ({ slug, publishedAt, expectedStatus: 'published',
        expectedPublishedAt: previousDates.get(slug) ?? null })),
      nowIso,
      PROTECTED_ARTICLE_SLUG,
    );
    rescheduledCount = result.scheduled.length;
    scheduleConflicts = result.skipped.length;
    if (rescheduledCount > 0) {
      const siteUrl = (env.SITE_URL || 'https://www.whalewzrd.com').replace(/\/+$/, '');
      const targets = buildSeoCacheTargets(siteUrl, result.scheduled);
      const bgWork = Promise.allSettled([
        persistD1ArticlesSnapshot(env),
        invalidateSeoCaches(targets),
        purgeCloudflareEdgeCache(env, targets),
      ]);
      if (options.waitUntil) options.waitUntil(bgWork);
      else await bgWork;
    }
  }

  const shouldPersistModeChange = !plan.capacityBlocked && !scheduleConflicts && Boolean(
    options.applySchedule || (options.triggerSource === 'cron' && settings.autopilotEnabled),
  );
  const modeLabel = nextMode === 'boost'
    ? `Ускоренный (${settings.boostPerDay}/день)`
    : nextMode === 'pause'
      ? 'Пауза (сдвиг +7 дн.)'
      : `Базовый (${settings.minPerDay}/день)`;
  const summary = plan.capacityBlocked
    ? `Даты и режим не изменены: ${plan.unchangedSlugs.length} статей не помещаются в активное расписание с заданным темпом.`
    : scheduleConflicts
    ? `Перепланировано ${rescheduledCount}. Ещё ${scheduleConflicts} дат изменены в другой вкладке и сохранены; режим не переключён.`
    : rescheduledCount > 0
    ? `Темп «${modeLabel}» применён: перепланировано ${rescheduledCount} ст.${plan.blockedSlugs.length ? `, удержано SEO-фильтром: ${plan.blockedSlugs.length}` : ''}.`
    : modeChanged && shouldPersistModeChange
      ? `Режим обновлён: ${previousMode} → ${nextMode} (${modeLabel}).`
      : `Оценка автопилота: режим «${modeLabel}» актуален (${evaluation.overallIndexRatePct ?? 0}% в индексе Google).`;

  if (!migrationRequired) {
    await saveAutopilotSettings(db, {
      lastEvaluatedAt: nowIso,
      ...(shouldPersistModeChange ? { currentMode: nextMode } : {}),
      ...(shouldPersistModeChange && modeChanged ? { lastModeChangeAt: nowIso } : {}),
    });
    if (options.applySchedule || (shouldPersistModeChange && modeChanged)) {
      await recordAutopilotLog(db, {
        triggerSource: options.triggerSource,
        previousMode,
        nextMode,
        overallIndexRatePct: evaluation.overallIndexRatePct,
        recentIndexRatePct: evaluation.recentIndexRate14dPct,
        checkedCount: evaluation.checkedPublished,
        rescheduledCount,
        blockedGateCount: plan.blockedSlugs.length,
        summary,
        details: {
          coveragePct: evaluation.coveragePct,
          blockedSlugs: plan.blockedSlugs.slice(0, 20),
          reason: evaluation.reason, capacityBlocked: Boolean(plan.capacityBlocked), scheduleConflicts,
        },
      });
    }
  }

  return {
    ran: true,
    migrationRequired,
    modeChanged: modeChanged && shouldPersistModeChange,
    previousMode,
    nextMode: shouldPersistModeChange ? nextMode : previousMode,
    rescheduledCount,
    blockedGateCount: plan.blockedSlugs.length,
    summary,
    evaluation,
    plannedItems: plan.items,
  };
}
