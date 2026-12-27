import { leadPhoneIdentity } from '../../shared/lead-phone';
import type { Env } from './types';

/**
 * Часовой пояс владельца для дат, которые пишутся в текст (а не в колонку
 * со временем). Совпадает с `OWNER_UTC_OFFSET_MINUTES` в
 * `src/app/utils/publishSchedule.ts`; тянуть модуль из `src/` в Functions
 * незачем. Workers и Node считают Intl с полным ICU.
 */
export const OWNER_TIME_ZONE = 'Asia/Tashkent';

// Поля заявки, которые сохраняются в D1 и уходят в Telegram.
// Это подмножество нормализованного payload из api/lead.ts.
export interface LeadRecord {
  event_id?: string;
  name?: string;
  email?: string;
  phone?: string;
  telegramUsername?: string;
  contactMethod?: 'telegram' | 'whatsapp';
  budget?: string;
  message?: string;
  service?: string;
  page_path?: string;
  google_organic_landing_path?: string;
  // Какая форма принесла заявку (миграция 0022). Внутренние идентификаторы
  // форм сайта — не персональные данные и не рекламные метки.
  form_id?: string;
  form_variant?: string;
  // Страна (код из CF-IPCountry) и тип устройства (миграция 0026).
  // Ни IP, ни полный user-agent не сохраняются.
  country?: string;
  device?: string;
  // Контекст для последующих событий качества лида в Meta (миграция 0010)
  fbp?: string;
  fbc?: string;
  page_url?: string;
  external_id?: string;
  session_id?: string;
  marketing_consent?: boolean;
  // Durable receipt for delayed CRM -> Meta quality events (migration 0015).
  consent_version?: number;
  consent_source?: string;
  consent_region?: string;
  consent_timestamp?: number;
  // Источник лида (миграция 0011)
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_content?: string;
  utm_term?: string;
  // Клиентские идентификаторы аналитики и кликовые метки (миграция 0053)
  analytics_consent?: boolean;
  ga_client_id?: string;
  yandex_client_id?: string;
  utm_id?: string;
  gclid?: string;
  wbraid?: string;
  gbraid?: string;
  yclid?: string;
  fbclid?: string;
}

// Колонки таблицы leads зависят от применённых миграций (0008/0009/0010).
// Проверяем фактический состав, чтобы код работал при любом их сочетании.
const leadSchemaCache = new WeakMap<D1Database, Map<string, { columns: Set<string>; expiresAt: number }>>();

export function getLeadsColumns(db: D1Database): Promise<Set<string>> {
  return getTableColumns(db, 'leads');
}

// Мягкое удаление заявок (миграция 0020): запись остаётся в базе, но исчезает
// из списков, счётчиков и дедупликации. Пока колонки нет — фильтровать нечего,
// поэтому каждый запрос строит условие по фактической схеме, а не вслепую.
export async function hasLeadSoftDelete(db: D1Database): Promise<boolean> {
  return (await getLeadsColumns(db)).has('deleted_at');
}

function hasLeadsTableError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /no such table/i.test(message);
}

export interface StoreLeadResult {
  durable: boolean;
  duplicate: boolean;
  repeat: boolean;
  submissionsCount: number;
  eventId: string;
  leadId?: number;
}

export class LeadStorageError extends Error {
  readonly code = 'lead_storage_failed';
  readonly retryable = true;

  constructor(message: string) {
    super(message);
    this.name = 'LeadStorageError';
  }
}

// Полный телефон проверяется одинаково при приёме заявки и в списке дублей CRM.
function contactKeys(email?: string, phone?: string, telegram?: string) {
  return {
    email: String(email || '').trim().toLowerCase(),
    phone: leadPhoneIdentity(phone),
    telegram: String(telegram || '').trim().toLowerCase().replace(/^@/, ''),
  };
}

function normalizeConsentVersion(value: number | undefined): number | null {
  return Number.isInteger(value) && Number(value) > 0 ? Number(value) : null;
}

function normalizeConsentTimestamp(value: number | undefined): number | null {
  if (!Number.isFinite(value) || Number(value) <= 0) return null;
  return Math.trunc(Number(value));
}

function normalizeConsentSource(value: string | undefined): string {
  const normalized = String(value || '').trim().toLowerCase();
  return normalized === 'user' || normalized === 'region_auto' ? normalized : '';
}

function normalizeConsentRegion(value: string | undefined): string {
  return String(value || '').trim().toUpperCase().slice(0, 40);
}

function buildLeadExternalIdSeed(lead: LeadRecord): string {
  if (lead.external_id) return lead.external_id;
  const seed = lead.session_id || lead.fbp || lead.email || lead.phone || '';
  return seed ? `anon:${seed}` : '';
}

async function getTableColumns(db: D1Database, table: string): Promise<Set<string>> {
  if (!/^[a-zA-Z0-9_]+$/.test(table)) throw new Error(`Invalid table name: ${table}`);
  const now = Date.now();
  let schema = leadSchemaCache.get(db);
  const entry = schema?.get(table);
  if (entry && entry.expiresAt > now) return entry.columns;
  const result = await db.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>();
  const columns = new Set((result.results || []).map((column) => column.name).filter(Boolean));
  if (columns.size) {
    if (!schema) { schema = new Map(); leadSchemaCache.set(db, schema); }
    schema.set(table, { columns, expiresAt: now + 60_000 });
  }
  return columns;
}

function changedRows(result: unknown): number {
  const value = (result as { meta?: { changes?: number } } | undefined)?.meta?.changes;
  return Number.isFinite(Number(value)) ? Number(value) : 0;
}

async function duplicateLeadResult(db: D1Database, eventId: string, hasDedupe: boolean): Promise<StoreLeadResult> {
  const countExpression = hasDedupe ? 'COALESCE(l.submissions_count, 1)' : '1';
  const row = await db.prepare(
    `SELECT li.lead_id, li.submission_kind, ${countExpression} AS submissions_count
     FROM lead_ingestions li
     LEFT JOIN leads l ON l.id = li.lead_id
     WHERE li.event_id = ? LIMIT 1`,
  ).bind(eventId).first<{ lead_id: number | null; submission_kind: string; submissions_count: number }>();
  return {
    durable: true,
    duplicate: true,
    repeat: row?.submission_kind === 'repeat',
    submissionsCount: Number(row?.submissions_count || 1),
    eventId,
    leadId: row?.lead_id || undefined,
  };
}

// Сохранение заявки в D1 с дедупликацией: если контакт (email / телефон /
// telegram) уже оставлял заявку — не создаём дубль, а «поднимаем» старую:
// счётчик +1, статус снова «новая», новое сообщение дописывается к истории.
// Реальную заявку подтверждаем только после устойчивой записи в D1. Если DB
// binding пропал, клиент получает retryable 503 и сохраняет заявку в своей
// офлайн-очереди вместо ложного успеха без записи в CRM.
/**
 * `attempt` — номер попытки приёма. Поиск карточки контакта и запись идут
 * разными запросами, и между ними карточку могут убрать в корзину (DA-38) или
 * параллельная заявка того же человека успевает создать свою (DA-39). Сама
 * запись проверяет оба случая атомарно; если условие не выполнилось, приём
 * повторяется один раз с новым поиском — и попадает в правильную карточку.
 */
export async function storeLead(env: Env, lead: LeadRecord, attempt = 0): Promise<StoreLeadResult> {
  const eventId = String(lead.event_id || crypto.randomUUID());
  if (!env.DB) throw new LeadStorageError('D1 DB binding is missing');

  const db = env.DB;
  try {
    const cols = await getLeadsColumns(db);
    if (cols.size === 0) throw new LeadStorageError('D1 leads table is missing; apply migration 0008');

    const ingestionColumns = await getTableColumns(db, 'lead_ingestions');
    const ingestionReady = ['event_id', 'claim_token', 'lead_id', 'submission_kind', 'received_at']
      .every((column) => ingestionColumns.has(column));
    if (!ingestionReady) {
      throw new LeadStorageError('D1 lead idempotency ledger is missing; apply migration 0019');
    }

    const hasDedupe = cols.has('submissions_count') && cols.has('last_submitted_at'); // 0009
    const hasMetaContext = cols.has('marketing_consent'); // 0010
    const hasUtm = cols.has('utm_source'); // 0011
    const hasOrganicLanding = cols.has('google_organic_landing_path'); // 0045
    const hasQuality = cols.has('quality'); // 0009
    const hasPipelineStage = cols.has('pipeline_stage'); // 0012
    const hasSoftDelete = cols.has('deleted_at'); // 0020
    const hasFormSource = cols.has('form_id') && cols.has('form_variant'); // 0022
    const hasGeoDevice = cols.has('country') && cols.has('device'); // 0026
    const hasAnalyticsIds = cols.has('ga_client_id') && cols.has('yandex_client_id'); // 0053
    const hasClickIds = cols.has('utm_id')
      && cols.has('gclid')
      && cols.has('wbraid')
      && cols.has('gbraid')
      && cols.has('yclid')
      && cols.has('fbclid'); // 0053
    // Приведённые ключи контакта с индексами (миграция 0039). Без них поиск
    // дублей остаётся перебором последних 500 заявок — см. ниже.
    const hasDedupeKeys = cols.has('dedupe_email') && cols.has('dedupe_phone') && cols.has('dedupe_telegram');
    const consentVersion = normalizeConsentVersion(lead.consent_version);
    const consentSource = normalizeConsentSource(lead.consent_source);
    const consentRegion = normalizeConsentRegion(lead.consent_region);
    const consentTimestamp = normalizeConsentTimestamp(lead.consent_timestamp);
    const analyticsAllowed = lead.analytics_consent === true;
    const marketingAllowed = lead.marketing_consent === true;
    const resolvedExternalId = marketingAllowed ? buildLeadExternalIdSeed(lead) : '';
    const organicLanding = marketingAllowed ? lead.google_organic_landing_path || '' : '';

    const alreadyIngested = await db.prepare('SELECT event_id FROM lead_ingestions WHERE event_id = ? LIMIT 1')
      .bind(eventId)
      .first<{ event_id: string }>();
    if (alreadyIngested) return duplicateLeadResult(db, eventId, hasDedupe);

    let existing: {
      id: number;
      submissions_count: number;
      pipeline_stage?: string;
    } | null = null;
    const keys = contactKeys(lead.email, lead.phone, lead.telegramUsername);
    if (hasDedupe && (keys.email || keys.phone || keys.telegram)) {
      // Заявка из корзины в дедупликации не участвует: иначе повторное
      // обращение того же человека молча подклеилось бы к скрытой записи и
      // не появилось бы в списке заявок.
      const activeOnly = hasSoftDelete ? 'deleted_at IS NULL AND ' : '';
      const stageColumn = hasPipelineStage ? ', pipeline_stage' : '';

      if (hasDedupeKeys) {
        // Поиск по индексу: находит контакт любой давности и читает ровно те
        // строки, которые подходят. Перебор ниже читал только пятьсот свежих —
        // человек, писавший год назад, создавал дубль.
        //
        // Пустой ключ не участвует в сравнении: иначе все заявки без телефона
        // совпали бы между собой.
        // The 0039 backfill and older writers stored only the last ten digits. The index
        // selects candidates; it is never proof that numbers from two countries match.
        const legacyPhoneIndex = keys.phone ? keys.phone.slice(1).slice(-10) : null;
        const candidates = await db.prepare(
          `SELECT id, email, phone, telegram_username, submissions_count${stageColumn}
           FROM leads
           WHERE ${activeOnly}(
             (?1 IS NOT NULL AND dedupe_email = ?1)
             OR (?2 IS NOT NULL AND dedupe_phone IN (?2, ?4))
             OR (?3 IS NOT NULL AND dedupe_telegram = ?3)
           )
           ORDER BY CASE WHEN dedupe_email = ?1 OR dedupe_telegram = ?3 OR dedupe_phone = ?2 THEN 0 ELSE 1 END,
                    id DESC LIMIT 64`,
        ).bind(keys.email || null, keys.phone || null, keys.telegram || null, legacyPhoneIndex)
          .all<{id:number;email?:string;phone?:string;telegram_username?:string;submissions_count:number;pipeline_stage?:string}>();
        const match = (candidates.results || []).find(row => {
          const saved = contactKeys(row.email, row.phone, row.telegram_username);
          return (keys.email && keys.email === saved.email) || (keys.telegram && keys.telegram === saved.telegram)
            || (keys.phone && keys.phone === saved.phone);
        });
        if (match) {
          existing = {
            id: match.id,
            submissions_count: Number(match.submissions_count || 1),
            pipeline_stage: match.pipeline_stage,
          };
        }
      } else {
        // Запасной путь до миграции 0039: перебор последних пятисот заявок.
        const recent = await db.prepare(
          `SELECT id, email, phone, telegram_username, submissions_count${stageColumn}
           FROM leads${hasSoftDelete ? ' WHERE deleted_at IS NULL' : ''} ORDER BY id DESC LIMIT 500`,
        ).all<{
          id: number;
          email: string;
          phone: string;
          telegram_username: string;
          submissions_count: number;
          pipeline_stage?: string;
        }>();
        for (const row of recent.results || []) {
          const rowKeys = contactKeys(row.email, row.phone, row.telegram_username);
          const sameEmail = Boolean(keys.email && rowKeys.email === keys.email);
          const samePhone = Boolean(keys.phone && rowKeys.phone === keys.phone);
          const sameTelegram = Boolean(keys.telegram && rowKeys.telegram === keys.telegram);
          if (sameEmail || samePhone || sameTelegram) {
            existing = {
              id: row.id,
              submissions_count: Number(row.submissions_count || 1),
              pipeline_stage: row.pipeline_stage,
            };
            break;
          }
        }
      }
    }

    const claimToken = crypto.randomUUID();
    const claimStatement = db.prepare(
      `INSERT OR IGNORE INTO lead_ingestions (event_id, claim_token, received_at)
       VALUES (?, ?, datetime('now'))`,
    ).bind(eventId, claimToken);

    if (existing) {
      // Дата по времени владельца, а не по Гринвичу: ночью по Ташкенту
      // «повторная заявка» иначе помечалась вчерашним числом, и этот текст
      // оставался в карточке навсегда.
      const dateLabel = new Date().toLocaleDateString('ru-RU', { timeZone: OWNER_TIME_ZONE });
      const addition = lead.message
        ? `— повторная заявка ${dateLabel}: ${lead.message}`
        : `— повторная заявка ${dateLabel}`;
      const set: string[] = [
        'submissions_count = submissions_count + 1',
        "last_submitted_at = datetime('now')",
        "updated_at = datetime('now')",
        "status = 'new'",
        'telegram_delivered = 0',
        'event_id = ?',
        "name = CASE WHEN ? != '' THEN ? ELSE name END",
        "email = CASE WHEN ? != '' THEN ? ELSE email END",
        "phone = CASE WHEN ? != '' THEN ? ELSE phone END",
        "telegram_username = CASE WHEN ? != '' THEN ? ELSE telegram_username END",
        'contact_method = ?',
        "budget = CASE WHEN ? != '' THEN ? ELSE budget END",
        "service = CASE WHEN ? != '' THEN ? ELSE service END",
        'page_path = ?',
        "message = substr(CASE WHEN message = '' THEN ? ELSE message || char(10) || ? END, -4000)",
      ];
      const values: Array<string | number | null> = [
        eventId,
        lead.name || '', lead.name || '',
        lead.email || '', lead.email || '',
        lead.phone || '', lead.phone || '',
        lead.telegramUsername || '', lead.telegramUsername || '',
        lead.contactMethod === 'whatsapp' ? 'whatsapp' : 'telegram',
        lead.budget || '', lead.budget || '',
        lead.service || '', lead.service || '',
        lead.page_path || '',
        addition, addition,
      ];
      if (hasOrganicLanding) {
        set.push('google_organic_landing_path = ?');
        values.push(organicLanding);
      }

      if (hasMetaContext) {
        set.push('fbp = ?', 'fbc = ?', 'event_source_url = ?', 'external_id = ?', 'marketing_consent = ?');
        values.push(
          marketingAllowed ? lead.fbp || '' : '',
          marketingAllowed ? lead.fbc || '' : '',
          marketingAllowed ? lead.page_url || '' : '',
          resolvedExternalId,
          marketingAllowed ? 1 : 0,
        );
      }
      if (cols.has('consent_version')) {
        set.push('consent_version = ?');
        values.push(consentVersion);
      }
      if (cols.has('consent_source')) {
        set.push('consent_source = ?');
        values.push(consentSource);
      }
      if (cols.has('consent_region')) {
        set.push('consent_region = ?');
        values.push(consentRegion);
      }
      if (cols.has('consent_timestamp')) {
        set.push('consent_timestamp = ?');
        values.push(consentTimestamp);
      }
      if (cols.has('consent_recorded_at')) set.push("consent_recorded_at = datetime('now')");
      if (hasDedupeKeys) {
        // Человек мог добавить контакт, которого раньше не было: оставлял
        // почту, теперь написал телефон. Ключ поиска обновляем ровно там, где
        // обновилось само поле, и не затираем пустым.
        set.push(
          'dedupe_email = CASE WHEN ? IS NOT NULL THEN ? ELSE dedupe_email END',
          // Обновлять ключ именно тогда, когда обновляется исходный телефон.
          // Если новый номер без явного кода страны, старый ключ должен стать NULL.
          "dedupe_phone = CASE WHEN ? != '' THEN ? ELSE dedupe_phone END",
          'dedupe_telegram = CASE WHEN ? IS NOT NULL THEN ? ELSE dedupe_telegram END',
        );
        // Значение дважды: остальной запрос собран на обычных '?', и смешивать
        // их с нумерованными параметрами в одном операторе нельзя.
        values.push(
          keys.email || null, keys.email || null,
          lead.phone || '', keys.phone || null,
          keys.telegram || null, keys.telegram || null,
        );
      }
      if (hasQuality) set.push("quality = ''");
      if (hasPipelineStage) set.push("pipeline_stage = 'new'");
      if (cols.has('next_action_at')) set.push('next_action_at = NULL');
      if (cols.has('next_action_text')) set.push("next_action_text = ''");
      if (cols.has('loss_reason')) set.push("loss_reason = ''");
      if (cols.has('closed_at')) set.push('closed_at = NULL');
      if (cols.has('last_contacted_at')) set.push('last_contacted_at = NULL');
      if (cols.has('pipeline_changed_at')) set.push("pipeline_changed_at = datetime('now')");
      if (cols.has('crm_revision')) set.push('crm_revision = crm_revision + 1');
      if (cols.has('crm_action_id')) {
        set.push('crm_action_id = ?');
        values.push(`lead-resubmitted:${eventId}`);
      }
      if (cols.has('quality_revision')) set.push('quality_revision = quality_revision + 1');
      if (cols.has('quality_updated_at')) set.push("quality_updated_at = datetime('now')");
      if (cols.has('quality_action_id')) set.push("quality_action_id = ''");
      if (cols.has('quality_processing')) set.push('quality_processing = 0');
      // Повторная заявка могла прийти с другой формы — сохраняем последнюю
      // известную, но не затираем её пустым значением.
      if (hasFormSource) {
        set.push(
          "form_id = CASE WHEN ? != '' THEN ? ELSE form_id END",
          "form_variant = CASE WHEN ? != '' THEN ? ELSE form_variant END",
        );
        values.push(
          lead.form_id || '', lead.form_id || '',
          lead.form_variant || '', lead.form_variant || '',
        );
      }
      // Повторная заявка могла прийти с другого устройства или из другой
      // страны — обновляем, но пустым значением не затираем.
      if (hasGeoDevice) {
        set.push(
          "country = CASE WHEN ? != '' THEN ? ELSE country END",
          "device = CASE WHEN ? != '' THEN ? ELSE device END",
        );
        values.push(
          lead.country || '', lead.country || '',
          lead.device || '', lead.device || '',
        );
      }
      // Рекламный источник первой заявки переживает повторную без UTM: человек
      // пришёл с рекламы, а через месяц написал напрямую — сделка не должна
      // переезжать в «не указан» и портить цену лида по источнику. UTM
      // обновляются только целым набором (новый visit с одним utm_source
      // стирает и старую кампанию — склейка двух визитов хуже пустоты).
      // Без согласия на маркетинг все пять полей по-прежнему очищаются.
      const incomingUtm = [lead.utm_source, lead.utm_medium, lead.utm_campaign, lead.utm_content, lead.utm_term]
        .some((value) => String(value || '').trim());
      if (hasUtm) {
        if (!marketingAllowed || incomingUtm) {
          set.push('utm_source = ?', 'utm_medium = ?', 'utm_campaign = ?', 'utm_content = ?', 'utm_term = ?');
          values.push(
            marketingAllowed ? lead.utm_source || '' : '',
            marketingAllowed ? lead.utm_medium || '' : '',
            marketingAllowed ? lead.utm_campaign || '' : '',
            marketingAllowed ? lead.utm_content || '' : '',
            marketingAllowed ? lead.utm_term || '' : '',
          );
        }
      }
      if (hasAnalyticsIds) {
        if (!analyticsAllowed) {
          set.push("ga_client_id = ''", "yandex_client_id = ''");
        } else {
          set.push(
            "ga_client_id = CASE WHEN ? != '' THEN ? ELSE ga_client_id END",
            "yandex_client_id = CASE WHEN ? != '' THEN ? ELSE yandex_client_id END",
          );
          values.push(
            lead.ga_client_id || '', lead.ga_client_id || '',
            lead.yandex_client_id || '', lead.yandex_client_id || '',
          );
        }
      }
      if (hasClickIds) {
        const incomingClickIds = [lead.utm_id, lead.gclid, lead.wbraid, lead.gbraid, lead.yclid, lead.fbclid]
          .some((value) => String(value || '').trim());
        if (!marketingAllowed || incomingUtm || incomingClickIds) {
          set.push('utm_id = ?', 'gclid = ?', 'wbraid = ?', 'gbraid = ?', 'yclid = ?', 'fbclid = ?');
          values.push(
            marketingAllowed ? lead.utm_id || '' : '',
            marketingAllowed ? lead.gclid || '' : '',
            marketingAllowed ? lead.wbraid || '' : '',
            marketingAllowed ? lead.gbraid || '' : '',
            marketingAllowed ? lead.yclid || '' : '',
            marketingAllowed ? lead.fbclid || '' : '',
          );
        }
      }

      values.push(existing.id, eventId, claimToken);
      // Карточку могли убрать в корзину после поиска: в скрытую запись
      // повторная заявка не пишется (DA-38).
      const updateStatement = db.prepare(
        `UPDATE leads SET ${set.join(', ')}
         WHERE id = ?${hasSoftDelete ? ' AND deleted_at IS NULL' : ''}
           AND EXISTS (
             SELECT 1 FROM lead_ingestions
             WHERE event_id = ? AND claim_token = ?
           )`,
      ).bind(...values);

      const statements: D1PreparedStatement[] = [claimStatement, updateStatement];
      if (hasPipelineStage) {
        const activityColumns = await getTableColumns(db, 'lead_activity');
        const activityReady = ['lead_id', 'type', 'from', 'to', 'note']
          .every((column) => activityColumns.has(column));
        if (!activityReady) throw new LeadStorageError('D1 CRM activity schema is incomplete; apply migration 0012');

        const auditColumns = ['lead_id', 'type', '"from"', '"to"', 'note'];
        const auditValues: Array<string | number> = [
          existing.id,
          'lead_resubmitted',
          existing.pipeline_stage || '',
          'new',
          `Повторная заявка сохранена (${eventId})`,
        ];
        if (activityColumns.has('actor')) {
          auditColumns.push('actor');
          auditValues.push('system');
        }
        if (activityColumns.has('entity_type')) {
          auditColumns.push('entity_type');
          auditValues.push('lead');
        }
        if (activityColumns.has('entity_id')) {
          auditColumns.push('entity_id');
          auditValues.push(existing.id);
        }
        if (activityColumns.has('action_id')) {
          auditColumns.push('action_id');
          auditValues.push(`lead-resubmitted:${eventId}`);
        }
        if (activityColumns.has('metadata_json')) {
          auditColumns.push('metadata_json');
          auditValues.push(JSON.stringify({
            event_id: eventId,
            previous_stage: existing.pipeline_stage || '',
            submissions_count: existing.submissions_count + 1,
          }));
        }
        const auditPlaceholders = auditColumns.map(() => '?').join(', ');
        statements.push(db.prepare(
          `INSERT INTO lead_activity (${auditColumns.join(', ')})
           SELECT ${auditPlaceholders}
           WHERE EXISTS (
             SELECT 1 FROM lead_ingestions
             WHERE event_id = ? AND claim_token = ?
           )
           AND EXISTS (
             SELECT 1 FROM leads WHERE id = ? AND event_id = ?
           )`,
        ).bind(...auditValues, eventId, claimToken, existing.id, eventId));
      }

      statements.push(db.prepare(
        `UPDATE lead_ingestions
         SET lead_id = ?, submission_kind = 'repeat'
         WHERE event_id = ? AND claim_token = ?
           AND EXISTS (SELECT 1 FROM leads WHERE id = ? AND event_id = ?)`,
      ).bind(existing.id, eventId, claimToken, existing.id, eventId));

      const results = await db.batch(statements);
      if (changedRows(results[0]) === 0) return duplicateLeadResult(db, eventId, hasDedupe);
      if (changedRows(results[1]) === 0) {
        await db.prepare('DELETE FROM lead_ingestions WHERE event_id = ? AND claim_token = ? AND lead_id IS NULL')
          .bind(eventId, claimToken)
          .run();
        // Карточка ушла в корзину между поиском и записью: ищем заново —
        // заявка станет новой карточкой или подклеится к другой активной.
        if (attempt === 0) return storeLead(env, lead, attempt + 1);
        throw new LeadStorageError('D1 repeat lead update was not committed');
      }

      const stored = await db.prepare('SELECT submissions_count FROM leads WHERE id = ?')
        .bind(existing.id)
        .first<{ submissions_count: number }>();
      return {
        durable: true,
        duplicate: false,
        repeat: true,
        submissionsCount: Number(stored?.submissions_count || existing.submissions_count + 1),
        eventId,
        leadId: existing.id,
      };
    }

    const insertCols = ['event_id', 'name', 'email', 'phone', 'telegram_username', 'contact_method', 'budget', 'message', 'service', 'page_path'];
    const insertVals: Array<string | number | null> = [
      eventId,
      lead.name || '',
      lead.email || '',
      lead.phone || '',
      lead.telegramUsername || '',
      lead.contactMethod === 'whatsapp' ? 'whatsapp' : 'telegram',
      lead.budget || '',
      lead.message || '',
      lead.service || '',
      lead.page_path || '',
    ];
    const placeholders = insertCols.map(() => '?');
    if (hasOrganicLanding) {
      insertCols.push('google_organic_landing_path');
      placeholders.push('?');
      insertVals.push(organicLanding);
    }
    if (hasDedupe) {
      insertCols.push('last_submitted_at');
      placeholders.push("datetime('now')");
    }
    if (hasMetaContext) {
      insertCols.push('fbp', 'fbc', 'event_source_url', 'external_id', 'marketing_consent');
      placeholders.push('?', '?', '?', '?', '?');
      insertVals.push(
        marketingAllowed ? lead.fbp || '' : '',
        marketingAllowed ? lead.fbc || '' : '',
        marketingAllowed ? lead.page_url || '' : '',
        resolvedExternalId,
        marketingAllowed ? 1 : 0,
      );
    }
    if (cols.has('consent_version')) {
      insertCols.push('consent_version');
      placeholders.push('?');
      insertVals.push(consentVersion);
    }
    if (cols.has('consent_source')) {
      insertCols.push('consent_source');
      placeholders.push('?');
      insertVals.push(consentSource);
    }
    if (cols.has('consent_region')) {
      insertCols.push('consent_region');
      placeholders.push('?');
      insertVals.push(consentRegion);
    }
    if (cols.has('consent_timestamp')) {
      insertCols.push('consent_timestamp');
      placeholders.push('?');
      insertVals.push(consentTimestamp);
    }
    if (cols.has('consent_recorded_at')) {
      insertCols.push('consent_recorded_at');
      placeholders.push("datetime('now')");
    }
    if (hasFormSource) {
      insertCols.push('form_id', 'form_variant');
      placeholders.push('?', '?');
      insertVals.push(lead.form_id || '', lead.form_variant || '');
    }
    if (hasGeoDevice) {
      insertCols.push('country', 'device');
      placeholders.push('?', '?');
      insertVals.push(lead.country || '', lead.device || '');
    }
    if (hasDedupeKeys) {
      // Пусто пишется как NULL: пустая строка склеила бы все заявки без
      // телефона в одного человека.
      insertCols.push('dedupe_email', 'dedupe_phone', 'dedupe_telegram');
      placeholders.push('?', '?', '?');
      insertVals.push(keys.email || null, keys.phone || null, keys.telegram || null);
    }
    if (hasUtm) {
      insertCols.push('utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term');
      placeholders.push('?', '?', '?', '?', '?');
      insertVals.push(
        marketingAllowed ? lead.utm_source || '' : '',
        marketingAllowed ? lead.utm_medium || '' : '',
        marketingAllowed ? lead.utm_campaign || '' : '',
        marketingAllowed ? lead.utm_content || '' : '',
        marketingAllowed ? lead.utm_term || '' : '',
      );
    }
    if (hasAnalyticsIds) {
      insertCols.push('ga_client_id', 'yandex_client_id');
      placeholders.push('?', '?');
      insertVals.push(
        analyticsAllowed ? lead.ga_client_id || '' : '',
        analyticsAllowed ? lead.yandex_client_id || '' : '',
      );
    }
    if (hasClickIds) {
      insertCols.push('utm_id', 'gclid', 'wbraid', 'gbraid', 'yclid', 'fbclid');
      placeholders.push('?', '?', '?', '?', '?', '?');
      insertVals.push(
        marketingAllowed ? lead.utm_id || '' : '',
        marketingAllowed ? lead.gclid || '' : '',
        marketingAllowed ? lead.wbraid || '' : '',
        marketingAllowed ? lead.gbraid || '' : '',
        marketingAllowed ? lead.yclid || '' : '',
        marketingAllowed ? lead.fbclid || '' : '',
      );
    }

    // Новая карточка создаётся, только если активной карточки этого контакта
    // всё ещё нет: две одновременные заявки одного человека иначе обе
    // проходили поиск впустую и создавали две карточки (DA-39). Проверка
    // внутри того же INSERT, то есть в одной транзакции с записью.
    const guardContact = hasDedupe && hasDedupeKeys && Boolean(keys.email || keys.phone || keys.telegram);
    const contactGuard = guardContact
      ? `
       AND NOT EXISTS (
         SELECT 1 FROM leads
         WHERE ${hasSoftDelete ? 'deleted_at IS NULL AND ' : ''}(
           (? IS NOT NULL AND dedupe_email = ?)
           OR (? IS NOT NULL AND dedupe_phone = ?)
           OR (? IS NOT NULL AND dedupe_telegram = ?)
         )
       )`
      : '';
    const contactGuardValues = guardContact
      ? [
        keys.email || null, keys.email || null,
        keys.phone || null, keys.phone || null,
        keys.telegram || null, keys.telegram || null,
      ]
      : [];
    const insertStatement = db.prepare(
      `INSERT INTO leads (${insertCols.join(', ')})
       SELECT ${placeholders.join(', ')}
       WHERE EXISTS (
         SELECT 1 FROM lead_ingestions WHERE event_id = ? AND claim_token = ?
       )${contactGuard}
       ON CONFLICT(event_id) DO NOTHING`,
    ).bind(...insertVals, eventId, claimToken, ...contactGuardValues);
    const linkStatement = db.prepare(
      `UPDATE lead_ingestions
       SET lead_id = (SELECT id FROM leads WHERE event_id = ? LIMIT 1),
           submission_kind = 'new'
       WHERE event_id = ? AND claim_token = ?`,
    ).bind(eventId, eventId, claimToken);

    const results = await db.batch([claimStatement, insertStatement, linkStatement]);
    if (changedRows(results[0]) === 0) return duplicateLeadResult(db, eventId, hasDedupe);
    if (changedRows(results[1]) === 0) {
      const legacy = await db.prepare('SELECT id FROM leads WHERE event_id = ? LIMIT 1')
        .bind(eventId)
        .first<{ id: number }>();
      if (legacy?.id) {
        await db.prepare(
          `UPDATE lead_ingestions SET lead_id = ?, submission_kind = 'legacy'
           WHERE event_id = ? AND claim_token = ?`,
        ).bind(legacy.id, eventId, claimToken).run();
        return duplicateLeadResult(db, eventId, hasDedupe);
      }
      await db.prepare('DELETE FROM lead_ingestions WHERE event_id = ? AND claim_token = ? AND lead_id IS NULL')
        .bind(eventId, claimToken)
        .run();
      // Параллельная заявка того же контакта успела создать карточку: ищем
      // заново, и эта заявка станет её повторным обращением.
      if (guardContact && attempt === 0) return storeLead(env, lead, attempt + 1);
      throw new LeadStorageError('D1 lead insert was not committed');
    }

    const stored = await db.prepare('SELECT id FROM leads WHERE event_id = ? LIMIT 1')
      .bind(eventId)
      .first<{ id: number }>();
    if (!stored?.id) throw new LeadStorageError('D1 lead insert could not be verified');
    return {
      durable: true,
      duplicate: false,
      repeat: false,
      submissionsCount: 1,
      eventId,
      leadId: stored.id,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('[Leads] Durable D1 storage failed:', message);
    if (error instanceof LeadStorageError) throw error;
    throw new LeadStorageError(message || 'Unknown D1 storage failure');
  }
}

/**
 * Право отправить уведомление об обращении — одно на обращение (DA-32).
 *
 * `telegram_delivered`: 0 — не доставлено, 1 — доставлено, 2 — отправляется.
 * Первая попытка и повтор той же заявки (браузер не получил ответ) больше не
 * шлют два сообщения: уведомление отправляет тот, кто перевёл 0 → 2. Неудача
 * возвращает 0 (`releaseLeadNotification`), и следующий повтор заявки
 * досылает уведомление. Отправка, зависшая дольше двух минут (воркер
 * прервался), снова становится доступной.
 */
export async function claimLeadNotification(env: Env, eventId: string | undefined): Promise<boolean> {
  if (!env.DB || !eventId) return false;
  try {
    const result = await env.DB.prepare(
      `UPDATE leads SET telegram_delivered = 2, updated_at = datetime('now')
       WHERE event_id = ?
         AND (telegram_delivered = 0
           OR (telegram_delivered = 2 AND updated_at < datetime('now', '-2 minutes')))`,
    ).bind(eventId).run();
    return Number(result.meta?.changes || 0) > 0;
  } catch {
    return false;
  }
}

export async function releaseLeadNotification(env: Env, eventId: string | undefined): Promise<void> {
  if (!env.DB || !eventId) return;
  try {
    await env.DB.prepare('UPDATE leads SET telegram_delivered = 0 WHERE event_id = ? AND telegram_delivered = 2')
      .bind(eventId)
      .run();
  } catch {
    // Не страшно: зависшая отметка освободится сама через две минуты.
  }
}

export async function markLeadTelegramDelivered(env: Env, eventId: string | undefined): Promise<void> {
  if (!env.DB || !eventId) return;
  try {
    await env.DB.prepare('UPDATE leads SET telegram_delivered = 1, updated_at = datetime(\'now\') WHERE event_id = ?')
      .bind(eventId)
      .run();
  } catch {
    // таблицы может не быть до миграции — не критично
  }
}

function escapeTelegramHtml(value: string): string {
  return String(value || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function cleanSingleLine(value: string | undefined): string {
  return String(value || '').replace(/[\r\n\t]+/g, ' ').trim();
}

/**
 * Telegram отклоняет сообщение длиннее 4096 знаков («message is too long»),
 * и считает он знаки уже после разбора разметки: `&amp;` — это один знак.
 * Подробный бриф на 4 000 знаков сохранялся в базе, а уведомление о нём —
 * обычно о самой горячей заявке — не приходило вовсе. Поэтому обрезается
 * только само сообщение, и ровно настолько, чтобы весь текст с остальными
 * полями поместился; полный текст остаётся в карточке заявки.
 */
export const TELEGRAM_MESSAGE_LIMIT = 4096;
const TELEGRAM_MESSAGE_LABEL = 'Сообщение: ';
const TELEGRAM_CUT_NOTE = '… (обрезано, полный текст — в карточке заявки в админке)';
// Запас на случай, если Telegram посчитает какой-то знак иначе, чем JS.
const TELEGRAM_LENGTH_RESERVE = 32;

/** Обрезает по границе кодовой точки, чтобы не разорвать эмодзи. Длина — в единицах UTF-16, как считает Telegram. */
function cutToUtf16Units(value: string, maxUnits: number): string {
  if (value.length <= maxUnits) return value;
  let result = '';
  for (const char of value) {
    if (result.length + char.length > maxUnits) break;
    result += char;
  }
  return result;
}

export function buildLeadTelegramText(lead: LeadRecord, stored?: StoreLeadResult): string {
  const head = [
    stored?.repeat ? `🔁 Повторная заявка (№${stored.submissionsCount} от этого контакта)` : '🚀 Новая заявка',
    `Имя: ${cleanSingleLine(lead.name) || 'не указано'}`,
    `Email: ${cleanSingleLine(lead.email) || 'не указан'}`,
    `Телефон: ${cleanSingleLine(lead.phone) || 'не указан'}`,
    `Бюджет: ${cleanSingleLine(lead.budget) || 'не указан'}`,
  ];
  const tail = [
    `Способ связи: ${lead.contactMethod === 'whatsapp' ? 'WhatsApp' : 'Telegram'}`,
  ];
  if (lead.contactMethod !== 'whatsapp' && lead.telegramUsername) {
    tail.push(`Telegram username: ${cleanSingleLine(lead.telegramUsername)}`);
  }
  if (lead.service) tail.push(`Услуга: ${cleanSingleLine(lead.service)}`);
  if (lead.page_path) tail.push(`Страница: ${cleanSingleLine(lead.page_path)}`);
  const utm = [lead.utm_source, lead.utm_medium, lead.utm_campaign].map(cleanSingleLine).filter(Boolean).join(' / ');
  if (utm) tail.push(`📍 Источник: ${utm}`);
  if (lead.utm_content) tail.push(`Объявление: ${cleanSingleLine(lead.utm_content)}`);

  // Бюджет на сообщение считается по неэкранированному тексту — так же, как
  // считает Telegram. Резать нужно ДО экранирования: разрез посреди `&amp;`
  // сломал бы разметку всего сообщения.
  const fixedLength = [...head, TELEGRAM_MESSAGE_LABEL, ...tail].join('\n').length;
  const budget = TELEGRAM_MESSAGE_LIMIT - fixedLength - TELEGRAM_CUT_NOTE.length - TELEGRAM_LENGTH_RESERVE;
  const message = lead.message || 'не указано';
  const shownMessage = message.length > budget
    ? `${cutToUtf16Units(message, Math.max(0, budget))}${TELEGRAM_CUT_NOTE}`
    : message;

  const lines = [...head, `${TELEGRAM_MESSAGE_LABEL}${shownMessage}`, ...tail];
  return lines.map(escapeTelegramHtml).join('\n');
}

/** Столько ждём Telegram. Дольше держать фоновую задачу незачем. */
const TELEGRAM_TIMEOUT_MS = 8_000;

export function isTelegramConfigured(env: Env): boolean {
  return Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID);
}

// Прямая отправка заявки в Telegram из Cloudflare (вместо Google Apps Script).
// Токен и chat_id живут в секретах Cloudflare Pages, не в коде.
export async function sendLeadToTelegram(env: Env, lead: LeadRecord, stored?: StoreLeadResult): Promise<{ ok: boolean; error?: string }> {
  const token = env.TELEGRAM_BOT_TOKEN;
  const chatId = env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    return { ok: false, error: 'telegram_not_configured' };
  }
  try {
    // Таймаут обязателен: без него зависший запрос к Telegram держит фоновую
    // задачу до лимита воркера. Заявка к этому моменту уже сохранена в базе,
    // и уведомление не должно её задерживать.
    const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: buildLeadTelegramText(lead, stored),
        parse_mode: 'HTML',
      }),
      signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
    });
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      return { ok: false, error: `telegram_http_${response.status}: ${body.slice(0, 200)}` };
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'telegram_network_error' };
  }
}

function normalizeStatsPath(value: string | undefined): string {
  let raw = String(value || '').split('?')[0].split('#')[0].trim();
  if (/^https?:\/\//i.test(raw)) {
    try {
      raw = new URL(raw).pathname;
    } catch {
      raw = '/';
    }
  }
  if (!raw || !raw.startsWith('/')) return '/';
  const trimmed = raw.length > 1 ? raw.replace(/\/$/, '') : raw;
  return trimmed.slice(0, 200);
}

async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Первичная (first-party) статистика посещений без cookies и личных данных:
// дневные счётчики просмотров по страницам + уникальные за день по
// обезличенному «отпечатку дня» (IP + User-Agent + дата + соль).
// Сырые IP/UA нигде не сохраняются.
export async function recordPageStats(env: Env, pagePath: string | undefined, request: Request): Promise<void> {
  if (!env.DB) return;
  const day = new Date().toISOString().slice(0, 10);
  const path = normalizeStatsPath(pagePath);
  const ip = request.headers.get('CF-Connecting-IP') || request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || '';
  const userAgent = request.headers.get('User-Agent') || '';
  // Соль обязательна. Без неё отпечаток не обезличен: адресов IPv4 всего 2³²,
  // строк user-agent — считанные тысячи популярных, а запасная строка лежала
  // бы в открытом исходнике, то есть хеш подбирался бы перебором. Прежний
  // запасной вариант `'ww-stats'` давал именно это.
  //
  // Просмотры страниц при этом считаются всегда: в них нет ничего личного.
  // Пропускается только строка уникального посетителя.
  // Без TRACKING_HMAC_SECRET соль выводится из пароля админки односторонним
  // хешем, а не берётся как есть: пароль — не соль, смешивать секреты нельзя.
  const salt = env.TRACKING_HMAC_SECRET
    || (env.ADMIN_PASSWORD ? await sha256Hex(`visitor-salt:${env.ADMIN_PASSWORD}`) : '');
  const visitorHash = salt ? await sha256Hex(`${ip}|${userAgent}|${day}|${salt}`) : '';

  try {
    const statements = [
      env.DB.prepare(
        `INSERT INTO page_stats_daily (day, page_path, views) VALUES (?, ?, 1)
         ON CONFLICT(day, page_path) DO UPDATE SET views = views + 1`
      ).bind(day, path),
    ];
    if (visitorHash) {
      statements.push(env.DB.prepare(
        'INSERT OR IGNORE INTO visitor_hashes_daily (day, visitor_hash) VALUES (?, ?)'
      ).bind(day, visitorHash));
    }
    await env.DB.batch(statements);
    // Редкая фоновая чистка суточной статистики старше 90 дней (~1% запросов),
    // чтобы просмотры и уникальные посетители держали одно окно и не росли бесконечно.
    if (Math.random() < 0.01) {
      await env.DB.batch([
        env.DB.prepare("DELETE FROM visitor_hashes_daily WHERE day < date('now', '-90 day')"),
        env.DB.prepare("DELETE FROM page_stats_daily WHERE day < date('now', '-90 day')"),
      ]);
    }
  } catch (error) {
    if (!hasLeadsTableError(error)) {
      console.error('[Stats] Failed to record page stats:', error);
    }
  }
}
