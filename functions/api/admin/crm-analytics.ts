import { verifyAdminPassword } from '../../_lib/auth';
import { CACHE_CONTROL } from '../../_lib/cache';
import {
  ADMIN_CRM_STAGES,
  adminCrmMigrationResponse,
  assertAdminCrmSchema,
  isAdminCrmMigrationError,
} from '../../_lib/admin-crm';
import { json } from '../../_lib/http';
import { getLeadsColumns, hasLeadSoftDelete } from '../../_lib/leads';
import { enforceRateLimit } from '../../_lib/rate-limit';
import type { Env } from '../../_lib/types';
import type { ResponseGroup, StalledLead } from '../../../shared/attribution-insights';

const noStore = { 'Cache-Control': CACHE_CONTROL.noStore };
/** Сделка без движения дольше этого срока считается «подвисшей». */
const STALE_DAYS = 14;
const OPEN_STAGES = "('new','contacted','discovery','proposal')";

function number(value: unknown): number {
  const parsed = Number(value || 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function round(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/**
 * Валюта отчёта — та, в которой заведено больше всего сделок. Разные валюты
 * не складываются: курсов в системе нет, а «примерно» здесь недопустимо.
 */
async function detectCurrency(db: D1Database, activeCond: string): Promise<{ currency: string; others: string[] }> {
  const rows = await db.prepare(`
    SELECT deal_currency AS currency, COUNT(*) AS deals
    FROM leads
    WHERE ${activeCond} AND deal_value IS NOT NULL AND deal_value > 0
    GROUP BY deal_currency ORDER BY deals DESC LIMIT 10
  `).all<{ currency: string; deals: number }>();
  const list = (rows.results || []).map((row) => String(row.currency || 'USD'));
  return { currency: list[0] || 'USD', others: list.slice(1) };
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const rateLimited = await enforceRateLimit(request, 'admin');
  if (rateLimited) return rateLimited;
  if (!verifyAdminPassword(request.headers.get('X-Admin-Password') || '', env)) {
    return json({ success: false, error: 'Unauthorized' }, { status: 401, headers: noStore });
  }
  if (!env.DB) {
    return json({ success: false, code: 'D1_NOT_CONFIGURED', error: 'CRM-аналитика читается из D1 и доступна на production.' }, { status: 503, headers: noStore });
  }

  const db = env.DB;
  // Часовой пояс владельца — как в crm-leads: «сегодня» на всех экранах
  // админки должно означать один и тот же день. getTimezoneOffset() в JS
  // равен «UTC минус местное», поэтому знак у модификатора обратный.
  const rawOffset = Number(new URL(request.url).searchParams.get('timezone_offset'));
  const timezoneOffset = Number.isFinite(rawOffset) && Math.abs(rawOffset) <= 840 ? Math.trunc(rawOffset) : 0;
  const localTimeModifier = `${-timezoneOffset >= 0 ? '+' : ''}${-timezoneOffset} minutes`;

  try {
    await assertAdminCrmSchema(db, 'workspace');
    const columns = await getLeadsColumns(db);
    const activeCond = (await hasLeadSoftDelete(db)) ? 'deleted_at IS NULL' : '1=1';
    const { currency, others } = await detectCurrency(db, activeCond);
    const hasClosedAt = columns.has('closed_at');
    const hasFirstResponse = columns.has('first_response_at');
    const hasPipelineChangedAt = columns.has('pipeline_changed_at');

    const staleFilter = `pipeline_stage IN ${OPEN_STAGES} AND datetime(pipeline_changed_at) < datetime('now', '-${STALE_DAYS} day')`;
    const [stageRows, health, tasks, cycle, revenueRows, lossRows, sourceRows, responseRow, qualityRows, stalled, speed] = await Promise.all([
      // `priced` — сделки с заполненной суммой в валюте отчёта: только по ним
      // честно считаются «Средний чек», «Выиграно» и «В работе». Сделка без
      // суммы — это «сумма неизвестна», а не ноль.
      db.prepare(`
        SELECT pipeline_stage,
          COUNT(*) AS count,
          SUM(CASE WHEN deal_currency = ? THEN COALESCE(deal_value, 0) ELSE 0 END) AS value,
          SUM(CASE WHEN deal_value IS NOT NULL AND deal_currency != ? THEN 1 ELSE 0 END) AS other_currency,
          -- Явный 0 — это указанная сумма, а пустая — неизвестная (DA-07).
          SUM(CASE WHEN deal_currency = ? AND deal_value IS NOT NULL THEN 1 ELSE 0 END) AS priced
        FROM leads WHERE ${activeCond}
        GROUP BY pipeline_stage
      `).bind(currency, currency, currency).all<{ pipeline_stage: string; count: number; value: number; other_currency: number; priced: number }>(),

      // Просрочено и «на сегодня» — только по открытым сделкам: у выигранной
      // или проигранной срок шага остаётся как история, но вечно красным
      // гореть не должен, а счётчик обязан совпадать с «Сегодня».
      db.prepare(`
        SELECT
          SUM(CASE WHEN next_action_at IS NOT NULL AND datetime(next_action_at) < datetime('now') AND pipeline_stage IN ${OPEN_STAGES} THEN 1 ELSE 0 END) AS overdue,
          SUM(CASE WHEN next_action_at IS NOT NULL AND date(next_action_at, ?) = date('now', ?) AND pipeline_stage IN ${OPEN_STAGES} THEN 1 ELSE 0 END) AS today,
          SUM(CASE WHEN next_action_at IS NULL AND pipeline_stage IN ${OPEN_STAGES} THEN 1 ELSE 0 END) AS without_next_action,
          ${hasPipelineChangedAt
            ? `SUM(CASE WHEN ${staleFilter} THEN 1 ELSE 0 END)`
            : 'NULL'} AS stale,
          SUM(CASE WHEN pipeline_stage IN ${OPEN_STAGES} THEN 1 ELSE 0 END) AS open_deals
        FROM leads WHERE ${activeCond}
      `).bind(localTimeModifier, localTimeModifier).first<{ overdue: number; today: number; without_next_action: number; stale: number | null; open_deals: number }>(),

      db.prepare(`
        SELECT
          SUM(CASE WHEN t.status = 'open' THEN 1 ELSE 0 END) AS open,
          SUM(CASE WHEN t.status = 'open' AND t.due_at IS NOT NULL AND datetime(t.due_at) < datetime('now') THEN 1 ELSE 0 END) AS overdue,
          SUM(CASE WHEN t.status = 'completed' AND date(t.completed_at, ?) >= date('now', ?, '-30 day') THEN 1 ELSE 0 END) AS completed_30d
        FROM crm_tasks t INNER JOIN leads l ON l.id = t.lead_id
        WHERE ${activeCond.replace(/deleted_at/g, 'l.deleted_at')}
      `).bind(localTimeModifier, localTimeModifier).first<{ open: number; overdue: number; completed_30d: number }>(),

      hasClosedAt
        ? db.prepare(`
            SELECT
              AVG(julianday(closed_at) - julianday(created_at)) AS avg_days,
              COUNT(*) AS deals
            FROM leads
            WHERE ${activeCond} AND pipeline_stage = 'won' AND closed_at IS NOT NULL
          `).first<{ avg_days: number | null; deals: number }>()
        : Promise.resolve(null),

      // Месяц выигрыша — по местному времени владельца, как в «Целях» и
      // «Отчёте»: дата закрытия хранится по Гринвичу, и сделка, выигранная
      // первого числа до пяти утра, иначе уезжала в прошлый месяц.
      // Порядок модификаторов: сначала 'start of month', потом '-11 months'.
      // Наоборот 31-го числа «минус 11 месяцев» переезжало в следующий
      // месяц, и самый старый из двенадцати столбиков пропадал.
      db.prepare(`
        SELECT strftime('%Y-%m', ${hasClosedAt ? "COALESCE(closed_at, updated_at)" : 'updated_at'}, ?) AS month,
          COUNT(*) AS deals,
          SUM(CASE WHEN deal_currency = ? THEN COALESCE(deal_value, 0) ELSE 0 END) AS value,
          SUM(CASE WHEN deal_currency = ? AND deal_value IS NOT NULL THEN 1 ELSE 0 END) AS priced
        FROM leads
        WHERE ${activeCond} AND pipeline_stage = 'won'
          AND date(${hasClosedAt ? "COALESCE(closed_at, updated_at)" : 'updated_at'}, ?) >= date('now', ?, 'start of month', '-11 months')
        GROUP BY month ORDER BY month ASC
      `).bind(localTimeModifier, currency, currency, localTimeModifier, localTimeModifier).all<{ month: string; deals: number; value: number; priced: number }>(),

      db.prepare(`
        SELECT TRIM(loss_reason) AS reason, COUNT(*) AS count
        FROM leads
        WHERE ${activeCond} AND pipeline_stage = 'lost' AND TRIM(COALESCE(loss_reason, '')) != ''
        GROUP BY reason ORDER BY count DESC LIMIT 8
      `).all<{ reason: string; count: number }>(),

      db.prepare(`
        SELECT
          CASE WHEN TRIM(COALESCE(${columns.has('utm_source') ? 'utm_source' : "''"}, '')) = ''
            THEN COALESCE(NULLIF(TRIM(service), ''), 'Без источника')
            ELSE LOWER(TRIM(${columns.has('utm_source') ? 'utm_source' : "''"})) END AS source,
          COUNT(*) AS deals,
          SUM(CASE WHEN deal_currency = ? THEN COALESCE(deal_value, 0) ELSE 0 END) AS value,
          SUM(CASE WHEN deal_value IS NOT NULL AND deal_currency != ? THEN 1 ELSE 0 END) AS other_currency,
          SUM(CASE WHEN deal_currency = ? AND deal_value IS NOT NULL THEN 1 ELSE 0 END) AS priced
        FROM leads
        WHERE ${activeCond} AND pipeline_stage = 'won'
        GROUP BY source ORDER BY value DESC, deals DESC LIMIT 8
      `).bind(currency, currency, currency).all<{ source: string; deals: number; value: number; other_currency: number; priced: number }>(),

      hasFirstResponse
        ? db.prepare(`
            SELECT
              AVG((julianday(first_response_at) - julianday(created_at)) * 24 * 60) AS avg_minutes,
              COUNT(*) AS answered
            FROM leads
            WHERE ${activeCond} AND datetime(first_response_at) BETWEEN datetime(created_at) AND datetime('now')
          `).first<{ avg_minutes: number | null; answered: number }>()
        : Promise.resolve(null),

      columns.has('quality')
        ? db.prepare(`
            SELECT
              SUM(CASE WHEN quality = 'target' THEN 1 ELSE 0 END) AS target,
              SUM(CASE WHEN quality = 'nontarget' THEN 1 ELSE 0 END) AS nontarget,
              SUM(CASE WHEN COALESCE(quality, '') = '' THEN 1 ELSE 0 END) AS unrated
            FROM leads WHERE ${activeCond}
          `).first<{ target: number; nontarget: number; unrated: number }>()
        : Promise.resolve(null),

      hasPipelineChangedAt && columns.has('name')
        ? db.prepare(`
            SELECT id,name,pipeline_stage AS stage,
              CAST(julianday('now') - julianday(pipeline_changed_at) AS INTEGER) AS days,
              date(next_action_at, ?) AS next,
              CASE WHEN datetime(next_action_at) < datetime('now') THEN 1 ELSE 0 END AS overdue
            FROM leads WHERE ${activeCond} AND ${staleFilter}
            ORDER BY overdue DESC, next IS NULL DESC, datetime(pipeline_changed_at), id LIMIT 8
          `).bind(localTimeModifier).all<StalledLead>()
        : null,

      // first_response_at is a CRM stage transition, not verified message delivery.
      // Use a single intake cohort; open deals never enter the success denominator.
      hasFirstResponse
        ? db.prepare(`
            WITH cohort AS (
              SELECT pipeline_stage, CASE WHEN datetime(first_response_at) BETWEEN datetime(created_at) AND datetime('now')
                THEN strftime('%s',first_response_at) - strftime('%s',created_at) END AS elapsed
              FROM leads WHERE ${activeCond} AND pipeline_stage != 'archived'
                AND date(created_at, ?) BETWEEN date('now', ?, '-90 days') AND date('now', ?, '-1 day')
            )
            SELECT CASE WHEN elapsed IS NULL THEN -1 WHEN elapsed <= 900 THEN 0 WHEN elapsed <= 3600 THEN 1 ELSE 2 END AS bucket,
              count(*) AS total, sum(pipeline_stage = 'won') AS won, sum(pipeline_stage IN ('won','lost')) AS closed
            FROM cohort GROUP BY bucket ORDER BY bucket
          `).bind(localTimeModifier,localTimeModifier,localTimeModifier).all<ResponseGroup>()
        : null,
    ]);

    const stageMap = new Map((stageRows.results || []).map((row) => [String(row.pipeline_stage), row]));
    const stages = ADMIN_CRM_STAGES.map((stage) => {
      const row = stageMap.get(stage);
      return {
        stage,
        count: number(row?.count),
        value: round(number(row?.value)),
        otherCurrencyDeals: number(row?.other_currency),
        pricedDeals: number(row?.priced),
      };
    });

    const totalLeads = stages.reduce((sum, stage) => sum + stage.count, 0);
    const wonStage = stages.find((stage) => stage.stage === 'won');
    const wonCount = wonStage?.count || 0;
    const lostCount = stages.find((stage) => stage.stage === 'lost')?.count || 0;
    const closedCount = wonCount + lostCount;

    // Деньги считаются только по сделкам с суммой. Пять выигранных, из них
    // две с суммой по 1000 $, — это средний чек 1000 $, а не 400 $; а без
    // единой суммы «Выиграно 0 USD» было бы выдуманным числом. Сколько сделок
    // осталось без суммы, уезжает в ответ, чтобы интерфейс назвал это словами.
    const wonPriced = wonStage?.pricedDeals || 0;
    const wonWithoutValue = Math.max(0, wonCount - wonPriced - (wonStage?.otherCurrencyDeals || 0));
    const openStages = stages.filter((stage) => ['new', 'contacted', 'discovery', 'proposal'].includes(stage.stage));
    const openCount = openStages.reduce((sum, stage) => sum + stage.count, 0);
    const openPriced = openStages.reduce((sum, stage) => sum + stage.pricedDeals, 0);
    const openWithoutValue = Math.max(0, openCount - openPriced - openStages.reduce((sum, stage) => sum + stage.otherCurrencyDeals, 0));

    const funnelProgression = [
      { stage: 'new', label: 'Новые', count: stages.filter((s) => ['new', 'contacted', 'discovery', 'proposal', 'won', 'lost'].includes(s.stage)).reduce((acc, s) => acc + s.count, 0) },
      { stage: 'contacted', label: 'В работе', count: stages.filter((s) => ['contacted', 'discovery', 'proposal', 'won'].includes(s.stage)).reduce((acc, s) => acc + s.count, 0) },
      { stage: 'discovery', label: 'Квалификация', count: stages.filter((s) => ['discovery', 'proposal', 'won'].includes(s.stage)).reduce((acc, s) => acc + s.count, 0) },
      { stage: 'proposal', label: 'Предложение', count: stages.filter((s) => ['proposal', 'won'].includes(s.stage)).reduce((acc, s) => acc + s.count, 0) },
      { stage: 'won', label: 'Выиграны', count: wonCount },
    ];
    const funnel = funnelProgression.map((step, idx, arr) => {
      const prevCount = idx > 0 ? arr[idx - 1].count : null;
      const stageCr = prevCount && prevCount > 0 ? round((step.count / prevCount) * 100, 1) : null;
      const totalCr = arr[0].count > 0 ? round((step.count / arr[0].count) * 100, 1) : null;
      return {
        stage: step.stage,
        label: step.label,
        count: step.count,
        stageCr,
        totalCr,
      };
    });

    return json({
      success: true,
      checkedAt: new Date().toISOString(),
      stalled: stalled?.results ?? null,
      speed: speed?.results ?? null,
      currency,
      otherCurrencies: others,
      stages,
      funnel,
      totals: {
        leads: totalLeads,
        open: number(health?.open_deals),
        won: wonCount,
        lost: lostCount,
        // Доля выигранных среди закрытых — единственная честная «конверсия»
        // без журнала переходов: открытые сделки исход ещё не определили.
        winRate: closedCount > 0 ? round((wonCount / closedCount) * 100, 1) : null,
        openValue: openPriced > 0 ? round(openStages.reduce((sum, stage) => sum + stage.value, 0)) : null,
        wonValue: wonPriced > 0 ? round(wonStage?.value || 0) : null,
        averageDeal: wonPriced > 0 ? round((wonStage?.value || 0) / wonPriced) : null,
        wonPriced,
        wonWithoutValue,
        openPriced,
        openWithoutValue,
      },
      health: {
        overdue: number(health?.overdue),
        today: number(health?.today),
        withoutNextAction: number(health?.without_next_action),
        stale: health?.stale === null || health?.stale === undefined ? null : number(health.stale),
        staleDays: STALE_DAYS,
      },
      tasks: {
        open: number(tasks?.open),
        overdue: number(tasks?.overdue),
        completed30d: number(tasks?.completed_30d),
      },
      firstResponse: responseRow
        ? {
            averageMinutes: responseRow.avg_minutes === null || responseRow.avg_minutes === undefined
              ? null
              : round(number(responseRow.avg_minutes), 1),
            answered: number(responseRow.answered),
            available: true,
          }
        : { averageMinutes: null, answered: 0, available: false },
      cycle: {
        averageDays: cycle?.avg_days === null || cycle?.avg_days === undefined ? null : round(number(cycle.avg_days), 1),
        deals: number(cycle?.deals),
        available: Boolean(hasClosedAt),
      },
      quality: qualityRows
        ? { target: number(qualityRows.target), nontarget: number(qualityRows.nontarget), unrated: number(qualityRows.unrated) }
        : null,
      // `value: null` — в месяце нет ни одной сделки с указанной суммой:
      // это «неизвестно», а не ноль (DA-07). `withoutValue` — сколько таких.
      revenueByMonth: (revenueRows.results || []).map((row) => ({
        month: String(row.month),
        deals: number(row.deals),
        value: number(row.priced) > 0 ? round(number(row.value)) : null,
        priced: number(row.priced),
        withoutValue: Math.max(0, number(row.deals) - number(row.priced)),
      })),
      lossReasons: (lossRows.results || []).map((row) => ({ reason: String(row.reason), count: number(row.count) })),
      wonBySource: (sourceRows.results || []).map((row) => ({
        source: String(row.source || 'Без источника'),
        deals: number(row.deals),
        value: number(row.priced) > 0 ? round(number(row.value)) : null,
        priced: number(row.priced),
        // Сделки с суммой в другой валюте: в `value` их нет, курсов в системе нет.
        otherCurrencyDeals: number(row.other_currency),
      })),
      notes: [
        `Деньги показаны в ${currency}. Сделки в других валютах не приводятся к ней — курсов в системе нет.`,
        'Этапы — текущее состояние сделок, а не число переходов за период.',
        hasClosedAt
          ? `Цикл сделки — среднее число дней от заявки до закрытия среди выигранных (${number(cycle?.deals)} шт.).`
          : 'Цикл сделки не считается: в схеме нет даты закрытия.',
        hasFirstResponse
          ? 'Первая отметка в CRM фиксируется при переходе к контакту, обсуждению или предложению. Время отправки сообщения неизвестно.'
          : 'Для расчёта времени до первой отметки нужна миграция 0025.',
        ...(others.length ? [`Также встречаются валюты: ${others.join(', ')}.`] : []),
      ],
    }, { headers: noStore });
  } catch (error) {
    if (isAdminCrmMigrationError(error)) {
      return json(adminCrmMigrationResponse(error as never), { status: 503, headers: noStore });
    }
    return json({
      success: false,
      error: error instanceof Error ? error.message : 'Не удалось собрать CRM-аналитику',
    }, { status: 500, headers: noStore });
  }
};
