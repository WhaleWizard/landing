import { useWorkspaceNavigation, useWorkspaceGuard } from './workspace/useWorkspaceGuard';
import { useDialogFocus, useDialogScrollLock } from '../hooks/useDialogFocus';
import { LeadProject } from './workspace/QuickProject';
import { DeskActions } from './workspace/ClientDesk';
import { joinAmounts } from './AttributionCharts';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import AdminOverlay from './AdminOverlay';
import {
  AlertTriangle,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleDollarSign,
  Clock3,
  Download,
  Flame,
  Mail,
  MessageCircle,
  Phone,
  Plus,
  RefreshCw,
  Save,
  Search,
  SlidersHorizontal,
  Send,
  Tag,
  Target,
  Trash2,
  Undo2,
  UserPlus,
  UserRoundCheck,
  Users,
  X,
} from 'lucide-react';
import { AdminSelect, parseDecimalInput } from './AdminUI';
import { toIsoDate } from './plannerModel';
import { suggestLeadScore } from './leadScore';
import CrmBoard from './CrmBoard';
import type { WorkspaceTarget } from '../../../../shared/admin-workspace';
import CrmAnalytics from './CrmAnalytics';
import CrmCalendar from './CrmCalendar';
import PipelineStepper, { isDealStale } from './PipelineStepper';
import { confirmAsk, notify } from './AdminFeedback';
import { findDuplicateGroups } from './leadDuplicates';
import CrmQuickActions, { type QuickActionPlan } from './CrmQuickActions';
import { AdminDetailSkeleton, AdminSectionSkeleton } from './AdminFeedback';
import LeadCountryBadge from './LeadCountryBadge';
import { withPlural } from '../../utils/plural';


interface CrmCardFields {
  service: boolean;
  dealValue: boolean;
  utm: boolean;
  contact: boolean;
  createdAt: boolean;
  metaStatus: boolean;
  tags: boolean;
}

const DEFAULT_CARD_FIELDS: CrmCardFields = {
  service: true,
  dealValue: true,
  utm: true,
  contact: true,
  createdAt: true,
  metaStatus: true,
  tags: true,
};

function formatDealValue(value?: number | null, currency?: string): string {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '';
  const num = Number(value);
  return `${new Intl.NumberFormat('ru-RU').format(num)} ${currency || 'USD'}`;
}

function formatDateShort(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
  } catch {
    return iso;
  }
}

type PipelineStage = 'new' | 'contacted' | 'discovery' | 'proposal' | 'won' | 'lost' | 'archived';
type Priority = 'low' | 'normal' | 'high' | 'urgent';
type TaskKind = 'call' | 'message' | 'meeting' | 'proposal' | 'follow_up' | 'other';

interface CrmTag {
  id?: number;
  name: string;
  slug?: string;
  color?: string;
}

type QualityDeliveryStatus = 'queued' | 'sent' | 'skipped' | 'failed' | 'unknown';

interface QualityDeliveryItem {
  quality: 'target' | 'nontarget';
  event_name: 'QualifiedLead' | 'UnqualifiedLead';
  event_id: string;
  status: QualityDeliveryStatus;
  queue_status?: 'pending' | 'retry' | 'sending' | 'sent' | 'dead_letter';
  attempts?: number;
  reason?: string | null;
  sent_at?: number | null;
  updated_at?: string | null;
  current: boolean;
  previous_submission?: boolean;
}

export interface LeadRow {
  id: number;
  name: string;
  email: string;
  phone: string;
  telegram_username: string;
  contact_method: string;
  budget: string;
  message: string;
  service: string;
  page_path: string;
  country?: string;
  created_at: string;
  last_submitted_at?: string | null;
  submissions_count?: number;
  pipeline_stage: PipelineStage;
  priority: Priority;
  lead_score: number;
  next_action_at?: string | null;
  next_action_text?: string;
  deal_value?: number | null;
  deal_currency?: string;
  quality?: string;
  marketing_consent?: number;
  consent_version?: number | null;
  consent_source?: string | null;
  consent_region?: string | null;
  consent_timestamp?: number | null;
  consent_recorded_at?: string | null;
  quality_meta_status?: QualityDeliveryStatus;
  quality_meta_queue_status?: 'pending' | 'retry' | 'sending' | 'sent' | 'dead_letter';
  quality_meta_attempts?: number;
  quality_meta_error?: string | null;
  quality_meta_sent_at?: number | null;
  quality_meta_requires_confirmation?: boolean;
  quality_meta_change_blocked?: boolean;
  quality_meta_processing?: boolean;
  quality_meta_history?: QualityDeliveryItem[];
  quality_revision?: number;
  quality_action_id?: string;
  quality_processing?: number;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  open_tasks_count?: number;
  overdue_tasks_count?: number;
  crm_tags?: CrmTag[];
  crm_revision?: number;
  has_client?: number;
}

interface CrmLeadPatch {
  pipeline_stage: PipelineStage;
  priority: Priority;
  lead_score: number;
  next_action_at: string;
  next_action_text: string;
  deal_value: string;
  deal_currency: string;
  loss_reason: string;
  notes: string;
  crm_revision: number;
}

/** Поля карточки, которые владелец правит руками. Ревизия сюда не входит. */
const DRAFT_FIELDS = [
  'pipeline_stage', 'priority', 'lead_score', 'next_action_at', 'next_action_text',
  'deal_value', 'deal_currency', 'loss_reason', 'notes',
] as const satisfies ReadonlyArray<keyof CrmLeadPatch>;

interface CrmNote {
  id: number;
  body: string;
  pinned: number;
  created_at: string;
  updated_at: string;
  revision: number;
  action_id?: string;
}

interface CrmTask {
  id: number;
  title: string;
  kind: TaskKind;
  status: 'open' | 'completed' | 'cancelled';
  priority: Priority;
  due_at: string | null;
  created_at: string;
  updated_at: string;
  revision: number;
  action_id?: string;
}

interface CrmActivity {
  id: number;
  type: string;
  from: string | null;
  to: string | null;
  note: string;
  created_at: string;
  actor?: string;
}

interface WorkspaceResponse {
  success?: boolean;
  error?: string;
  code?: string;
  migration?: string;
  leads?: LeadRow[];
  pagination?: { total: number; returned: number; limit?: number; offset?: number };
  capabilities?: { correctness?: boolean; requiredMigration?: string | null };
  summary?: {
    stages?: Record<string, number>;
    priorities?: Record<string, number>;
    reminders?: { overdue?: number; today?: number; without_next_action?: number };
    tasks?: { open?: number; overdue?: number; today?: number };
    values_by_currency?: Array<{ deal_currency: string; open_value: number; won_value: number }>;
  };
  facets?: { services?: Array<{ value: string; count: number }>; utm_sources?: Array<{ value: string; count: number }>; tags?: Array<CrmTag & { count: number }> };
}

const PIPELINE_STAGES: Array<{ value: PipelineStage; label: string }> = [
  { value: 'new', label: 'Новая' },
  { value: 'contacted', label: 'Связался' },
  { value: 'discovery', label: 'Обсуждение' },
  { value: 'proposal', label: 'Предложение' },
  { value: 'won', label: 'Выиграна' },
  { value: 'lost', label: 'Проиграна' },
  { value: 'archived', label: 'Архив' },
];

const PRIORITIES: Array<{ value: Priority; label: string }> = [
  { value: 'urgent', label: 'Срочный' },
  { value: 'high', label: 'Высокий' },
  { value: 'normal', label: 'Обычный' },
  { value: 'low', label: 'Низкий' },
];

const TASK_KINDS: Array<{ value: TaskKind; label: string }> = [
  { value: 'call', label: 'Звонок' },
  { value: 'message', label: 'Сообщение' },
  { value: 'meeting', label: 'Встреча' },
  { value: 'proposal', label: 'Предложение' },
  { value: 'follow_up', label: 'Повторный контакт' },
  { value: 'other', label: 'Другое' },
];

const LOSS_REASONS = [
  'Дорого',
  'Выбрали другого подрядчика',
  'Отложили бюджет',
  'Нет ответа',
  'Не тот запрос',
  'Делают своими силами',
  'Не устроили сроки',
] as const;

const CRM_PAGE_SIZE = 50;
const CRM_VIEW_KEY = 'ww-admin-crm-view';

type CrmView = 'board' | 'list' | 'calendar' | 'analytics';

const CRM_VIEWS: Array<{ value: CrmView; label: string; hint: string }> = [
  { value: 'board', label: 'Доска', hint: 'Сделки по этапам, этап меняется перетаскиванием' },
  { value: 'list', label: 'Список', hint: 'Поиск, фильтры, сортировка и массовые действия' },
  { value: 'calendar', label: 'Календарь', hint: 'Расписание касаний, созвонов и сроков по сделкам' },
  { value: 'analytics', label: 'Аналитика', hint: 'Деньги, цикл сделки и здоровье пайплайна' },
];

function readStoredView(): CrmView {
  try {
    const stored = localStorage.getItem(CRM_VIEW_KEY);
    if (stored === 'board' || stored === 'list' || stored === 'calendar' || stored === 'analytics') return stored;
  } catch {
    // приватный режим браузера — просто открываем доску
  }
  return 'board';
}

const ACTIVITY_LABELS: Record<string, string> = {
  pipeline_stage_changed: 'Этап изменён',
  next_action_updated: 'Срок следующего действия изменён',
  next_action_text_updated: 'Следующее действие уточнено',
  loss_reason_updated: 'Причина проигрыша изменена',
  notes_updated: 'Сводная заметка изменена',
  deal_value_updated: 'Сумма сделки изменена',
  deal_currency_updated: 'Валюта изменена',
  priority_updated: 'Приоритет изменён',
  lead_score_updated: 'Оценка лида изменена',
  note_created: 'Добавлена заметка',
  note_updated: 'Заметка изменена',
  note_deleted: 'Заметка удалена',
  task_created: 'Создана задача',
  task_updated: 'Задача изменена',
  task_completed: 'Задача выполнена',
  task_cancelled: 'Задача отменена',
  task_deleted: 'Задача удалена',
  tags_updated: 'Теги обновлены',
  quality_changed: 'Качество лида изменено',
  lead_merged: 'Объединена с дублем',
};

function parseCrmDate(raw?: string | null): Date | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(trimmed)
    ? `${trimmed.replace(' ', 'T')}Z`
    : trimmed;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatDate(raw?: string | null): string {
  if (!raw) return '—';
  const date = parseCrmDate(raw);
  return !date ? raw : date.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function toDateTimeLocal(raw?: string | null): string {
  const date = parseCrmDate(raw);
  if (!date) return '';
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function toUtcIso(raw?: string | null): string | null {
  const date = parseCrmDate(raw);
  return date ? date.toISOString() : null;
}

function stageLabel(value: string): string {
  return PIPELINE_STAGES.find((item) => item.value === value)?.label || value;
}

function priorityLabel(value: string): string {
  return PRIORITIES.find((item) => item.value === value)?.label || value;
}

function isOverdue(raw?: string | null): boolean {
  const date = parseCrmDate(raw);
  return Boolean(date && date.getTime() < Date.now());
}

/** Закрытая сделка не «просрочена»: срок шага у неё — история, как и в счётчиках сервера. */
function isOpenStage(stage: PipelineStage): boolean {
  return !['won', 'lost', 'archived'].includes(stage);
}

function getNextPipelineStage(current: PipelineStage): PipelineStage | null {
  switch (current) {
    case 'new': return 'contacted';
    case 'contacted': return 'discovery';
    case 'discovery': return 'proposal';
    case 'proposal': return 'won';
    default: return null;
  }
}

function formatWhatsAppPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('8')) {
    return `7${digits.slice(1)}`;
  }
  return digits;
}

/**
 * Сумма сделки из поля карточки. Поле принимает «1,234.56», «1.500,50» и
 * «1 500» тем же правилом, что остальные денежные поля админки
 * (`parseDecimalInput`): последний разделитель — десятичный. Пустое поле —
 * «суммы нет», а не ноль. Нечитаемая строка — отказ, а не NULL: раньше
 * `Number('1,234.56')` давал NaN, сервер писал NULL, и прежняя сумма молча
 * пропадала с доски, из плитки «В работе» и из выручки.
 */
export function parseDealValue(raw: string): { ok: boolean; value: number | null } {
  if (String(raw ?? '').trim() === '') return { ok: true, value: null };
  const value = parseDecimalInput(raw);
  return value === null ? { ok: false, value: null } : { ok: true, value };
}

const DEAL_VALUE_ERROR = 'Не удалось разобрать сумму сделки — введите, например, 1234.56';

/** Порядок открытых этапов: быстрые действия двигают сделку только вперёд. */
const OPEN_STAGE_RANK: Partial<Record<PipelineStage, number>> = { new: 0, contacted: 1, discovery: 2, proposal: 3 };

/**
 * Этап после быстрого действия. «Отправил КП» переводит в «Предложение» из
 * любого открытого этапа раньше него, а «Позвонил» не откатывает сделку из
 * «Обсуждения» в «Связались». Закрытые сделки (won/lost/archived) в порядке
 * не участвуют и остаются как были. Раньше этап менялся только у «Новой»,
 * и КП, отправленное из «Обсуждения», на доске и в аналитике не появлялось.
 */
export function advanceStage(current: PipelineStage, target: PipelineStage | null | undefined): PipelineStage {
  if (!target) return current;
  const currentRank = OPEN_STAGE_RANK[current];
  const targetRank = OPEN_STAGE_RANK[target];
  return currentRank !== undefined && targetRank !== undefined && targetRank > currentRank ? target : current;
}

const pad2 = (value: number) => String(value).padStart(2, '0');

/**
 * Сегодняшний срок в формате поля datetime-local: `hour`:00 по местному
 * времени, а если этот час уже прошёл — ближайший круглый час, но не позже
 * 23:59 сегодня. Иначе кнопка «Связаться сегодня», нажатая вечером, ставила
 * бы срок в прошлом, и сделка тут же становилась просроченной.
 */
function todaySlot(now: Date, hour: number): string {
  const slot = new Date(now);
  slot.setHours(hour, 0, 0, 0);
  if (slot.getTime() <= now.getTime()) {
    slot.setTime(now.getTime());
    slot.setMinutes(0, 0, 0);
    slot.setHours(slot.getHours() + 1);
    if (toIsoDate(slot) !== toIsoDate(now)) {
      slot.setTime(now.getTime());
      slot.setHours(23, 59, 0, 0);
    }
  }
  return `${toIsoDate(slot)}T${pad2(slot.getHours())}:${pad2(slot.getMinutes())}`;
}

/**
 * Срок следующего шага для быстрых действий карточки.
 *
 * «Связаться сегодня» обещает сегодня: пустой, прошедший или назначенный на
 * другой день срок переносится на сегодня (18:00), а назначенный на сегодня
 * и ещё не наступивший остаётся. «Подготовить предложение» срок впереди не
 * трогает, но пустой или просроченный тоже заменяет сегодняшним (12:00).
 * Раньше обе кнопки оставляли просроченную дату как есть, и после «Связаться
 * сегодня» сделка по-прежнему горела «Просрочено».
 */
export function quickActionDue(current: string, kind: 'today' | 'proposal', now: Date = new Date()): string {
  const existing = current ? new Date(current) : null;
  const valid = existing !== null && !Number.isNaN(existing.getTime());
  const inFuture = valid && existing.getTime() > now.getTime();
  if (kind === 'proposal') return inFuture ? current : todaySlot(now, 12);
  return inFuture && toIsoDate(existing) === toIsoDate(now) ? current : todaySlot(now, 18);
}

function defuseLeadCsv(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = String(value).trim();
  if (!str) return '';
  const first = str[0];
  if (first === '-' && /^-?[\d\s.,]+%?$/.test(str)) return str;
  return '=+-@\t\r'.includes(first) ? `'${str}` : str;
}

function escapeCsvCell(value: unknown): string {
  const safe = defuseLeadCsv(value);
  return /[";\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function exportLeadsToCsv(rows: LeadRow[]): void {
  if (!rows.length) return;
  const headers = [
    'ID', 'Дата создания', 'Имя', 'Телефон', 'Email',
    'Способ связи', 'Бюджет', 'Этап', 'Приоритет', 'Оценка',
    'Сумма', 'Валюта', 'Качество', 'Услуга', 'Страница',
    'UTM Source', 'UTM Medium', 'UTM Campaign',
    'Следующий шаг', 'Дата шага', 'Сообщение'
  ];
  const headerLine = headers.map(escapeCsvCell).join(';');
  const dataLines = rows.map((lead) => [
    lead.id,
    lead.created_at || '',
    lead.name || '',
    lead.phone || '',
    lead.email || '',
    lead.contact_method || '',
    lead.budget || '',
    stageLabel(lead.pipeline_stage),
    priorityLabel(lead.priority),
    lead.lead_score || 0,
    lead.deal_value ?? '',
    lead.deal_currency || '',
    lead.quality || '',
    lead.service || '',
    lead.page_path || '',
    lead.utm_source || '',
    lead.utm_medium || '',
    lead.utm_campaign || '',
    lead.next_action_text || '',
    lead.next_action_at || '',
    lead.message || ''
  ].map(escapeCsvCell).join(';'));

  const csvContent = [headerLine, ...dataLines].join('\n');
  const blob = new Blob([`\uFEFF${csvContent}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `leads-${toIsoDate(new Date())}.csv`;
  try {
    link.click();
  } catch {
    // jsdom navigation stub
  }
  if (typeof URL.revokeObjectURL === 'function') {
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

const LEAD_QUALITY_CONSENT_MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000;

// Сырые коды из серверной диагностики → понятное объяснение для администратора.
const QUALITY_REASON_LABELS: Record<string, string> = {
  marketing_consent_not_granted: 'Посетитель не дал согласие на маркетинг — событие качества отправлять запрещено.',
  consent_receipt_missing: 'У заявки нет сохранённой квитанции согласия: она оставлена до обновления от 23.07.2026, которое начало их записывать.',
  consent_receipt_invalid: 'Сохранённая квитанция согласия некорректна — событие не отправлено.',
  consent_receipt_expired: 'Решению о согласии больше 180 дней — событие не отправлено.',
  no_match_keys: 'У заявки нет данных для сопоставления с Meta (email, телефон, fbp/fbc).',
  missing_token_or_pixel_id: 'Meta CAPI не настроен на сервере (нет токена или Pixel ID).',
  cancelled_before_delivery_by_admin: 'Отправка отменена администратором до доставки.',
};

function qualityReasonLabel(reason?: string | null): string | undefined {
  if (!reason) return undefined;
  return QUALITY_REASON_LABELS[reason.trim()] || reason;
}

function qualityConsentIssue(lead: LeadRow): 'missing' | 'invalid' | 'expired' | null {
  if (!lead.consent_version || !lead.consent_source || !lead.consent_region || !lead.consent_timestamp || !lead.consent_recorded_at) return 'missing';
  const rawTimestamp = Number(lead.consent_timestamp);
  const timestampMs = rawTimestamp >= 1_000_000_000_000 ? rawTimestamp : rawTimestamp >= 1_000_000_000 ? rawTimestamp * 1000 : Number.NaN;
  const version = Number(lead.consent_version);
  const source = String(lead.consent_source).trim().toLowerCase();
  const recordedAtRaw = String(lead.consent_recorded_at);
  const recordedAtMs = Date.parse(recordedAtRaw.includes('T') ? recordedAtRaw : `${recordedAtRaw.replace(' ', 'T')}Z`);
  if (
    !Number.isFinite(timestampMs)
    || !Number.isInteger(version)
    || version <= 0
    || !['user', 'region_auto'].includes(source)
    || !Number.isFinite(recordedAtMs)
    || timestampMs > Date.now() + 5 * 60 * 1000
    || recordedAtMs > Date.now() + 5 * 60 * 1000
  ) return 'invalid';
  return Date.now() - timestampMs > LEAD_QUALITY_CONSENT_MAX_AGE_MS ? 'expired' : null;
}

function qualityMetaState(lead: LeadRow): { label: string; tone: string; title: string } | null {
  if (lead.quality !== 'target' && lead.quality !== 'nontarget') return null;
  if (lead.quality_meta_status === 'sent') return { label: 'Meta: доставлено', tone: 'success', title: `Meta подтвердила событие${lead.quality_meta_sent_at ? ` · ${new Date(lead.quality_meta_sent_at * 1000).toLocaleString('ru-RU')}` : ''}` };
  if (lead.quality_meta_status === 'queued') {
    const label = lead.quality_meta_queue_status === 'retry'
      ? 'Meta: повтор'
      : lead.quality_meta_queue_status === 'sending' ? 'Meta: отправляется' : 'Meta: в очереди';
    return { label, tone: lead.quality_meta_queue_status === 'retry' ? 'warning' : 'info', title: qualityReasonLabel(lead.quality_meta_error) || 'Событие ожидает подтверждения Meta' };
  }
  if (lead.quality_meta_status === 'failed') return { label: 'Meta: ошибка', tone: 'danger', title: qualityReasonLabel(lead.quality_meta_error) || 'Событие не доставлено' };
  if (lead.quality_meta_status === 'skipped') return { label: 'Meta: пропущено', tone: 'warning', title: qualityReasonLabel(lead.quality_meta_error) || 'Событие не отправлялось' };
  if (lead.quality_meta_status === 'unknown') return { label: 'Meta: статус неизвестен', tone: 'warning', title: qualityReasonLabel(lead.quality_meta_error) || 'В журнале нет записи о доставке' };
  if (lead.marketing_consent !== 1) return { label: 'Meta: нет согласия', tone: 'warning', title: 'Событие качества не отправляется без согласия на маркетинг.' };
  const consentIssue = qualityConsentIssue(lead);
  if (consentIssue === 'expired') return { label: 'Meta: согласие истекло', tone: 'warning', title: 'Событие качества не отправлено: решению о согласии больше 180 дней.' };
  if (consentIssue === 'missing') return { label: 'Meta: нет квитанции', tone: 'warning', title: 'Событие качества не отправлено: у заявки нет полной сохранённой квитанции согласия.' };
  if (consentIssue === 'invalid') return { label: 'Meta: проверь согласие', tone: 'danger', title: 'Событие качества не отправлено: сохранённая квитанция согласия некорректна.' };
  return { label: 'Meta: нет записи', tone: 'warning', title: 'Метка сохранена, но запись о доставке не найдена.' };
}

function qualityHistoryState(item: QualityDeliveryItem): { label: string; tone: string } {
  if (item.status === 'sent') return { label: 'доставлено', tone: 'success' };
  if (item.status === 'queued') return { label: item.queue_status === 'retry' ? 'повтор' : item.queue_status === 'sending' ? 'отправляется' : 'в очереди', tone: item.queue_status === 'retry' ? 'warning' : 'info' };
  if (item.status === 'failed') return { label: 'ошибка', tone: 'danger' };
  if (item.status === 'skipped') return { label: 'пропущено', tone: 'warning' };
  return { label: 'неизвестно', tone: 'warning' };
}

function contactHref(lead: LeadRow): string | null {
  if (lead.contact_method === 'telegram' && lead.telegram_username) return `https://t.me/${lead.telegram_username.replace(/^@/, '')}`;
  if (lead.phone) return `https://wa.me/${formatWhatsAppPhone(lead.phone)}`;
  if (lead.email) return `mailto:${lead.email}`;
  return null;
}

interface TrashResult {
  moved?: number;
  restored?: number;
  purged?: number;
  cancelled_events?: number;
  /** Сколько заявок ещё осталось в корзине — по нему цикл очистки решает, делать ли следующий заход. */
  remaining?: number;
  warnings?: string[];
}

async function callTrashApi(password: string, body: Record<string, unknown>): Promise<TrashResult> {
  const response = await fetch('/api/admin/lead-trash', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Admin-Password': password },
    credentials: 'same-origin',
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => null) as (TrashResult & { success?: boolean; error?: string; migration?: string }) | null;
  if (!response.ok || !payload?.success) {
    throw new Error(payload?.migration
      ? `Примените миграцию ${payload.migration} — до неё корзина недоступна`
      : payload?.error || `HTTP ${response.status}`);
  }
  return payload;
}

function leadLabel(lead: { name?: string; email?: string; phone?: string; telegram_username?: string }): string {
  const name = String(lead.name || '').trim() || 'Без имени';
  const contact = String(lead.email || lead.phone || lead.telegram_username || '').trim();
  return contact ? `${name} · ${contact}` : name;
}

function LeadDetail({ lead, password, onChanged, editingReady, onOpenClients }: {
  lead: LeadRow;
  password: string;
  onChanged: () => void;
  editingReady: boolean;
  onOpenClients?: (leadId: number) => void;
}) {
  // Автооценка пересчитывается из самой заявки и ничего не перезаписывает:
  // ручной ползунок остаётся главным, кнопка «Применить» — предложением.
  const autoScore = useMemo(() => suggestLeadScore(lead), [lead]);
  const leaveProject = useWorkspaceNavigation();
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [clientLink, setClientLink] = useState<{ id: number; name: string } | null>(null);
  const [clientBusy, setClientBusy] = useState(false);
  const clientPending = useRef(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [draft, setDraft] = useState<CrmLeadPatch | null>(null);
  // Последняя карточка, пришедшая с сервера: по ней видно, правил ли владелец
  // поля руками с прошлой загрузки.
  const savedDraftRef = useRef<CrmLeadPatch | null>(null);
  const [notes, setNotes] = useState<CrmNote[]>([]);
  const [tasks, setTasks] = useState<CrmTask[]>([]);
  const [tags, setTags] = useState<CrmTag[]>([]);
  const [activities, setActivities] = useState<CrmActivity[]>([]);
  const [newNote, setNewNote] = useState('');
  const savedTags = useRef('');
  const [tagDraft, setTagDraft] = useState('');
  const [taskTitle, setTaskTitle] = useState('');
  const [taskKind, setTaskKind] = useState<TaskKind>('follow_up');
  const [taskPriority, setTaskPriority] = useState<Priority>('normal');
  const [taskDue, setTaskDue] = useState('');
  const [pendingQuality, setPendingQuality] = useState<'target' | 'nontarget' | '' | null>(null);
  const pendingWrites = useRef(new Map<string, { fingerprint: string; actionId: string }>());
  const [qualityActionId, setQualityActionId] = useState('');
  const dirtyLead = Boolean(draft && savedDraftRef.current && DRAFT_FIELDS.some((field) => draft[field] !== savedDraftRef.current![field]));
  useWorkspaceGuard(dirtyLead || Boolean(newNote.trim() || taskTitle.trim() || tagDraft !== tags.map((tag) => tag.name).join(', ') || pendingQuality));

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    setError('');
    try {
      const response = await fetch(`/api/admin/lead-crm?lead_id=${encodeURIComponent(lead.id)}`, {
        headers: { 'X-Admin-Password': password }, credentials: 'same-origin', cache: 'no-store',
      });
      const payload = await response.json().catch(() => null) as { success?: boolean; error?: string; lead?: Record<string, unknown>; notes?: CrmNote[]; tasks?: CrmTask[]; tags?: CrmTag[]; activities?: CrmActivity[] } | null;
      if (!response.ok || !payload?.success || !payload.lead) throw new Error(payload?.error || `HTTP ${response.status}`);
      const row = payload.lead;
      const fresh: CrmLeadPatch = {
        pipeline_stage: String(row.pipeline_stage || 'new') as PipelineStage,
        priority: String(row.priority || 'normal') as Priority,
        lead_score: Number(row.lead_score || 0),
        next_action_at: toDateTimeLocal(String(row.next_action_at || '')),
        next_action_text: String(row.next_action_text || ''),
        deal_value: row.deal_value === null || row.deal_value === undefined ? '' : String(row.deal_value),
        deal_currency: String(row.deal_currency || 'USD'),
        loss_reason: String(row.loss_reason || ''),
        notes: String(row.notes || ''),
        crm_revision: Number(row.crm_revision || 0),
      };
      const previousSaved = savedDraftRef.current;
      savedDraftRef.current = fresh;
      setDraft((current) => {
        // Заметка, задача и теги сохраняются отдельными запросами, и каждый из
        // них тихо перечитывает карточку. Без этой проверки набранный, но ещё
        // не сохранённый следующий шаг или сумма сделки молча заменялись бы
        // серверными значениями — владелец терял текст, ничего об этом не узнав.
        if (!quiet || !current || !previousSaved) return fresh;
        // Сливаем по полям: тронутое владельцем остаётся, остальное обновляется
        // с сервера. Ревизия всегда берётся свежая, иначе следующее сохранение
        // упрётся в «карточку изменили в другой вкладке».
        const merged: CrmLeadPatch = { ...fresh };
        for (const field of DRAFT_FIELDS) {
          if (current[field] !== previousSaved[field]) Object.assign(merged, { [field]: current[field] });
        }
        return merged;
      });
      setNotes(payload.notes || []);
      setTasks(payload.tasks || []);
      setTags(payload.tags || []);
      const oldTagText = savedTags.current;
      const freshTagText = (payload.tags || []).map((item) => item.name).join(', ');
      savedTags.current = freshTagText;
      setTagDraft((typed) => !quiet || typed === oldTagText ? freshTagText : typed);
      setActivities(payload.activities || []);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Не удалось открыть сделку');
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [lead.id, password]);

  useEffect(() => { void load(); }, [load]);

  const post = async (body: Record<string, unknown>, successMessage: string): Promise<boolean> => {
    setSaving(true);
    setError('');
    try {
      const response = await fetch('/api/admin/lead-crm', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Admin-Password': password }, credentials: 'same-origin',
        body: JSON.stringify({ lead_id: lead.id, ...body }),
      });
      const payload = await response.json().catch(() => null) as { success?: boolean; error?: string; code?: string } | null;
      if (!response.ok || !payload?.success) throw new Error(payload?.error || `HTTP ${response.status}`);
      setNotice(successMessage);
      await load(true);
      onChanged();
      return true;
    } catch (postError) {
      setError(postError instanceof Error ? postError.message : 'Не удалось сохранить');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const saveWithRetry = async (body: { action: string } & Record<string, unknown>, message: string, slot: string = body.action) => {
    const fingerprint = JSON.stringify({ leadId: lead.id, ...body });
    const pending = pendingWrites.current.get(slot);
    const actionId = pending?.fingerprint === fingerprint ? pending.actionId : crypto.randomUUID();
    pendingWrites.current.set(slot, { fingerprint, actionId });
    const saved = await post({ ...body, action_id: actionId }, message);
    if (saved) pendingWrites.current.delete(slot);
    return saved;
  };

  // Заведён ли уже клиент из этой сделки — чтобы вместо кнопки показать ссылку
  // на готовую карточку и не плодить дубли.
  useEffect(() => {
    let cancelled = false;
    setClientLink(null);
    void (async () => {
      try {
        const response = await fetch(`/api/admin/clients?lead_id=${lead.id}`, {
          headers: { 'X-Admin-Password': password },
          credentials: 'same-origin',
          cache: 'no-store',
        });
        const payload = await response.json().catch(() => null) as { success?: boolean; client?: { id: number; name: string } | null } | null;
        if (!cancelled && response.ok && payload?.success) setClientLink(payload.client || null);
      } catch {
        // Раздел «Клиенты» может быть без миграции — карточке сделки это не мешает.
      }
    })();
    return () => { cancelled = true; };
  }, [lead.id, password]);

  /**
   * «Стал клиентом»: из сделки вырастает карточка в разделе «Клиенты».
   * Имя и контакт переносятся, чек не угадывается — сумма сделки это разовые
   * деньги, а не ежемесячный платёж. Сделка при этом переходит в «Выиграны»:
   * клиент, который платит, по определению выигранная сделка.
   */
  const convertToClient = async () => {
    if (!draft || clientPending.current || saving) return;
    // Сумма сделки уйдёт в «Выиграны» вместе с клиентом: нечитаемую строку
    // лучше отклонить до того, как карточка клиента уже заведена.
    const dealValue = parseDealValue(draft.deal_value);
    if (!dealValue.ok) {
      notify.error('Сумма сделки не разобрана', DEAL_VALUE_ERROR);
      return;
    }
    clientPending.current = true;
    try {
      const confirmed = await confirmAsk({
        title: `Завести клиента из сделки «${lead.name || 'без имени'}»?`,
        description: 'Создам карточку в разделе «Клиенты», перенесу имя и контакт. Сделка перейдёт в «Выиграны». В этой же заявке можно будет начать проект и записать оплату.',
        confirmLabel: 'Завести клиента',
      });
      if (!confirmed) return;
      setClientBusy(true);
      const body = {
        action: 'convert_client', lead_id: lead.id, expected_revision: draft.crm_revision,
        priority: draft.priority, lead_score: draft.lead_score,
        next_action_at: toUtcIso(draft.next_action_at), next_action_text: draft.next_action_text,
        deal_value: dealValue.value, deal_currency: draft.deal_currency,
        loss_reason: draft.loss_reason, notes: draft.notes,
      };
      const fingerprint = JSON.stringify(body);
      const pending = pendingWrites.current.get(body.action);
      const actionId = pending?.fingerprint === fingerprint ? pending.actionId : crypto.randomUUID();
      pendingWrites.current.set(body.action, { fingerprint, actionId });
      const response = await fetch(`/api/admin/lead-crm?timezone_offset=${new Date().getTimezoneOffset()}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Password': password },
        credentials: 'same-origin',
        body: JSON.stringify({ ...body, action_id: actionId }),
      });
      const payload = await response.json().catch(() => null) as { success?: boolean; clientId?: number; error?: string } | null;
      if (!response.ok || !payload?.success) throw new Error(payload?.error || `HTTP ${response.status}`);
      if (!payload.clientId) throw new Error('Обновите сделку, чтобы проверить связь с клиентом.');
      pendingWrites.current.delete(body.action);
      setClientLink({ id: payload.clientId, name: lead.name });
      await load(true);
      onChanged();
      setPaymentOpen(true);
      notify.success('Клиент заведён', 'Здесь же можно начать проект и записать предоплату.');
    } catch (convertError) {
      notify.error('Не удалось завести клиента', convertError instanceof Error ? convertError.message : undefined);
    } finally {
      clientPending.current = false;
      setClientBusy(false);
    }
  };

  const saveLead = async () => {
    if (!draft) return;
    const dealValue = parseDealValue(draft.deal_value);
    if (!dealValue.ok) {
      // Запрос не отправляется: прежняя сумма в базе остаётся нетронутой.
      setError(DEAL_VALUE_ERROR);
      return;
    }
    await saveWithRetry({
      action: 'update_lead', expected_revision: draft.crm_revision,
      pipeline_stage: draft.pipeline_stage, priority: draft.priority, lead_score: draft.lead_score,
      next_action_at: toUtcIso(draft.next_action_at), next_action_text: draft.next_action_text,
      deal_value: dealValue.value, deal_currency: draft.deal_currency,
      loss_reason: draft.loss_reason, notes: draft.notes,
    }, 'Карточка сделки сохранена.');
  };

  const prepareQuickAction = (kind: 'start' | 'today' | 'proposal') => {
    if (!draft) return;
    const preset = kind === 'start'
      ? { pipeline_stage: draft.pipeline_stage === 'new' ? 'contacted' as PipelineStage : draft.pipeline_stage, next_action_text: draft.next_action_text || 'Связаться с клиентом и уточнить задачу' }
      : kind === 'today'
        ? { next_action_at: quickActionDue(draft.next_action_at, 'today'), next_action_text: draft.next_action_text || 'Связаться с клиентом сегодня' }
        : { pipeline_stage: 'proposal' as PipelineStage, next_action_at: quickActionDue(draft.next_action_at, 'proposal'), next_action_text: draft.next_action_text || 'Подготовить и отправить предложение' };
    setDraft({ ...draft, ...preset });
    setNotice('Проверьте следующий шаг и нажмите «Сохранить сделку».');
  };

  const setQuality = async (
    quality: 'target' | 'nontarget' | '',
    confirmPrevious = false,
    forcedActionId?: string,
  ): Promise<boolean> => {
    setSaving(true);
    setError('');
    const actionId = forcedActionId || qualityActionId || crypto.randomUUID();
    setQualityActionId(actionId);
    try {
      const response = await fetch('/api/admin/leads', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Admin-Password': password }, credentials: 'same-origin',
        body: JSON.stringify({
          id: lead.id,
          quality,
          action_id: actionId,
          expected_quality_revision: Number(lead.quality_revision || 0),
          confirm_previous_delivery: confirmPrevious,
        }),
      });
      const payload = await response.json().catch(() => null) as { success?: boolean; error?: string; code?: string; meta?: { status?: string; reason?: string; events_received?: number } } | null;
      if (!response.ok || !payload?.success) {
        if (payload?.code === 'QUALITY_CONFIRMATION_REQUIRED') setPendingQuality(quality);
        throw new Error(payload?.error || `HTTP ${response.status}`);
      }
      const eventName = quality === 'target' ? 'QualifiedLead' : quality === 'nontarget' ? 'UnqualifiedLead' : '';
      if (!eventName) setNotice('Классификация снята.');
      else if (payload.meta?.status === 'sent') setNotice(`Meta подтвердила ${eventName}${payload.meta.events_received ? ` · принято ${payload.meta.events_received}` : ''}.`);
      else if (payload.meta?.status === 'queued') setNotice(`${eventName} сохранено в очереди: ${payload.meta.reason || 'ожидает повтора'}.`);
      else setNotice(`${eventName}: ${payload.meta?.reason || 'статус будет обновлён после проверки очереди'}.`);
      setPendingQuality(null);
      setQualityActionId('');
      await load(true);
      onChanged();
      return true;
    } catch (qualityError) {
      setError(qualityError instanceof Error ? qualityError.message : 'Не удалось обновить качество лида');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const requestQuality = (quality: 'target' | 'nontarget') => {
    const next = lead.quality === quality ? '' : quality;
    const needsConfirmation = lead.quality_meta_requires_confirmation === true
      && (lead.quality === 'target' || lead.quality === 'nontarget');
    if (needsConfirmation && next !== lead.quality) {
      setQualityActionId(crypto.randomUUID());
      setPendingQuality(next);
    }
    else void setQuality(next);
  };

  const createTask = async () => {
    if (!taskTitle.trim()) return;
    const ok = await saveWithRetry({
      action: 'create_task',
      title: taskTitle.trim(),
      kind: taskKind,
      priority: taskPriority,
      due_at: toUtcIso(taskDue),
    }, 'Задача создана.');
    if (ok) {
      setTaskTitle('');
      setTaskDue('');
    }
  };

  /**
   * Быстрое действие: пишет заметку, при необходимости двигает этап и сразу
   * ставит дату следующего шага. Порядок важен — сначала заметка, потом
   * карточка: обновление карточки меняет ревизию, и повторно её слать нельзя.
   */
  const runQuickAction = async (plan: QuickActionPlan) => {
    if (!draft) return;
    // Повтор после обрыва связи идёт с тем же action_id — вторая заметка
    // «Позвонил клиенту.» не появляется (CL-11). Успех показывается один раз,
    // когда записаны и заметка, и следующий шаг (CL-12).
    const noteOk = await saveWithRetry({ action: 'add_note', body: plan.note }, '', `quick-note:${plan.note}`);
    if (!noteOk) return;

    const next = new Date();
    next.setDate(next.getDate() + plan.nextInDays);
    next.setHours(12, 0, 0, 0);

    // Этап двигается от сохранённого, а не от выбранного в форме: иначе
    // «Позвонил» молча записывал несохранённое «Выиграна» без суммы (CL-10).
    const saved = savedDraftRef.current ?? draft;
    const stepOk = await saveWithRetry({
      action: 'update_lead',
      expected_revision: saved.crm_revision,
      pipeline_stage: advanceStage(saved.pipeline_stage, plan.stage),
      next_action_at: next.toISOString(),
      next_action_text: plan.nextText,
    }, plan.success, 'quick-step');
    if (!stepOk) setNotice('Заметка записана, но этап и дата следующего шага не сохранились — повторите действие или поставьте их вручную.');
  };

  const addNote = async () => {
    if (!newNote.trim()) return;
    const ok = await saveWithRetry({ action: 'add_note', body: newNote.trim() }, 'Заметка добавлена.');
    if (ok) {
      setNewNote('');
    }
  };

  const saveTags = async () => {
    if (!draft) return;
    await saveWithRetry({
      action: 'set_tags',
      expected_revision: draft.crm_revision,
      tags: tagDraft.split(',').map((item) => item.trim()).filter(Boolean),
    }, 'Теги сохранены.');
  };

  if (loading) return <AdminDetailSkeleton />;
  if (error && !draft) return <div className="admin-crm-detail admin-panel"><div className="admin-notice admin-state--danger">{error}</div><button className="admin-button" type="button" onClick={() => void load()}><RefreshCw aria-hidden="true" /> Повторить</button></div>;
  if (!draft) return null;

  const metaState = qualityMetaState(lead);
  const directContact = contactHref(lead);
  const qualityHistory = lead.quality_meta_history || [];
  const qualityBlocked = lead.quality_meta_change_blocked === true;
  return (
    <section className="admin-crm-detail admin-panel" aria-label={`Сделка: ${lead.name || 'Без имени'}`}>
      <div className="admin-crm-detail__header">
        <div className="min-w-0"><p className="admin-eyebrow">Сделка #{lead.id}</p><h2>{lead.name || 'Без имени'}</h2><p>{lead.service || 'Услуга не указана'} · заявка {formatDate(lead.last_submitted_at || lead.created_at)}</p></div>
        <div className="admin-crm-contact-actions">
          {lead.email ? <a className="admin-icon-button" href={`mailto:${lead.email}`} title={lead.email} aria-label="Написать на email"><Mail aria-hidden="true" /></a> : null}
          {directContact ? <a className="admin-button admin-button--primary" href={directContact} target="_blank" rel="noopener noreferrer"><Send aria-hidden="true" /> Связаться</a> : null}
        </div>
      </div>

      <CrmQuickActions
        password={password}
        lead={{ id: lead.id, name: lead.name, service: lead.service, budget: lead.budget }}
        disabled={saving || !editingReady}
        onRun={runQuickAction}
      />

      {notice ? <div className="admin-notice admin-notice--success" role="status">{notice}</div> : null}
      {error ? <div className="admin-notice admin-notice--danger" role="alert">{error}</div> : null}

      <div className="admin-crm-detail__meta">
        {lead.email ? <a href={`mailto:${lead.email}`}>{lead.email}</a> : null}
        {lead.phone ? (
          <span className="inline-flex items-center gap-1.5">
            <a href={`tel:${lead.phone}`}>{lead.phone}</a>
            <a
              href={`https://wa.me/${formatWhatsAppPhone(lead.phone)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="admin-crm-quick-btn admin-crm-quick-btn--wa !w-5 !h-5"
              title="Написать в WhatsApp"
              aria-label="WhatsApp"
            >
              <MessageCircle className="w-3 h-3" aria-hidden="true" />
            </a>
          </span>
        ) : null}
        {lead.telegram_username ? (
          <span className="inline-flex items-center gap-1.5">
            <a href={`https://t.me/${lead.telegram_username.replace(/^@/, '')}`} target="_blank" rel="noopener noreferrer">
              @{lead.telegram_username.replace(/^@/, '')}
            </a>
            <a
              href={`https://t.me/${lead.telegram_username.replace(/^@/, '')}`}
              target="_blank"
              rel="noopener noreferrer"
              className="admin-crm-quick-btn admin-crm-quick-btn--tg !w-5 !h-5"
              title="Написать в Telegram"
              aria-label="Telegram"
            >
              <Send className="w-3 h-3" aria-hidden="true" />
            </a>
          </span>
        ) : null}
        <LeadCountryBadge country={lead.country} showCode />
        {lead.budget ? <span>Бюджет: {lead.budget}</span> : null}
        {lead.utm_source ? <span>{lead.utm_source}{lead.utm_medium ? ` / ${lead.utm_medium}` : ''}{lead.utm_campaign ? ` · ${lead.utm_campaign}` : ''}</span> : null}
      </div>
      {clientLink && <div className="cd-in-lead">
        <div className="cd-actions">
          <button type="button" className="cd-link" aria-label="Открыть карточку клиента" onClick={() => onOpenClients?.(lead.id)} disabled={!onOpenClients}>
            <Users aria-hidden="true"/>{clientLink.name}
          </button>
          <DeskActions key={clientLink.id} password={password} clientId={clientLink.id} label="Сводка и история" payment />
          <button type="button" className="admin-button" aria-expanded={paymentOpen}
            onClick={() => paymentOpen ? leaveProject(() => setPaymentOpen(false)) : setPaymentOpen(true)}>
            {paymentOpen ? 'Свернуть' : 'Проект и оплата'}
          </button>
        </div>
        {paymentOpen && <LeadProject key={clientLink.id} password={password} clientId={clientLink.id} />}
      </div>}
      {lead.message ? <blockquote className="admin-crm-message">{lead.message}</blockquote> : null}

      <div className="adm-inset flex flex-wrap items-center gap-2 p-3">
        <span className="mr-1 text-xs font-semibold text-[var(--adm-text-secondary)]">Заполнить следующий шаг</span>
        <button className="admin-button admin-button--quiet" type="button" disabled={saving || !editingReady} onClick={() => prepareQuickAction('start')}>Уточнить задачу</button>
        <button className="admin-button admin-button--quiet" type="button" disabled={saving || !editingReady} onClick={() => prepareQuickAction('today')}>Связаться сегодня</button>
        <button className="admin-button admin-button--quiet" type="button" disabled={saving || !editingReady} onClick={() => prepareQuickAction('proposal')}>Подготовить предложение</button>
      </div>

      <div className="admin-crm-quality">
        <div><strong>Качество лида и Meta CAPI</strong><span>Кнопка сохраняет классификацию и отправляет разрешённое событие качества в Meta.</span></div>
        <div className="admin-crm-quality__actions">
          <button type="button" aria-pressed={lead.quality === 'target'} onClick={() => requestQuality('target')} disabled={saving || qualityBlocked || !editingReady} className={`admin-quality-button is-target ${lead.quality === 'target' ? 'is-active' : ''}`}><UserRoundCheck aria-hidden="true" /> Целевой</button>
          <button type="button" aria-pressed={lead.quality === 'nontarget'} onClick={() => requestQuality('nontarget')} disabled={saving || qualityBlocked || !editingReady} className={`admin-quality-button is-nontarget ${lead.quality === 'nontarget' ? 'is-active' : ''}`}><Target aria-hidden="true" /> Нецелевой</button>
          {metaState ? <span className={`admin-state admin-state--${metaState.tone}`} title={metaState.title}>{metaState.label}</span> : <span className="admin-state">Не классифицирован</span>}
        </div>
        {lead.quality_meta_processing && (lead.quality === 'target' || lead.quality === 'nontarget') ? <div className="admin-confirm-inline admin-crm-quality__confirm" role="status"><span>Операция была прервана до фиксации результата. Безопасно повторите ту же отправку.</span><button className="admin-button admin-button--primary" type="button" onClick={() => void setQuality(lead.quality as 'target' | 'nontarget', false, lead.quality_action_id)} disabled={saving || !editingReady}>Повторить отправку</button></div> : null}
        {pendingQuality !== null ? <div className="admin-confirm-inline admin-crm-quality__confirm" role="alert"><span>{lead.quality_meta_status === 'sent' ? 'Предыдущее событие уже доставлено в Meta и не может быть отозвано.' : lead.quality_meta_status === 'unknown' ? 'У предыдущего события нет надёжно зафиксированного статуса.' : 'Предыдущее событие уже находится в очереди и ещё может быть доставлено в Meta.'} {pendingQuality ? 'Отправить новую классификацию?' : 'Снять метку только в CRM?'}</span><button className="admin-button admin-button--primary" type="button" onClick={() => void setQuality(pendingQuality, true)} disabled={saving || !editingReady}>{pendingQuality ? 'Да, изменить' : 'Да, снять'}</button><button type="button" className="admin-button admin-button--quiet" onClick={() => { setPendingQuality(null); setQualityActionId(''); }}>Отмена</button></div> : null}
        {qualityHistory.length ? <details className="admin-disclosure admin-quality-history"><summary><span>История сигналов Meta · {qualityHistory.length}</span><ChevronRight aria-hidden="true" /></summary><div className="admin-quality-history__list">{qualityHistory.map((item) => { const state = qualityHistoryState(item); return <div key={item.event_id}><span>{item.event_name}{item.current ? ' · текущая' : ''}{item.previous_submission ? ' · прошлое обращение' : ''}</span><span className={`admin-state admin-state--${state.tone}`}>{state.label}</span><small>{qualityReasonLabel(item.reason) || (item.sent_at ? formatDate(new Date(item.sent_at * 1000).toISOString()) : item.updated_at ? formatDate(item.updated_at) : 'Без дополнительной информации')}</small></div>; })}</div></details> : null}
      </div>

      {!clientLink && <div className="admin-crm-client">
        <div>
          <strong>Переход в клиенты</strong>
          <span>Перенесём контакты в карточку клиента и отметим сделку как выигранную.</span>
        </div>
        <button type="button" className="admin-button admin-button--primary" disabled={clientBusy || saving || !editingReady} onClick={() => void convertToClient()}>
          <UserPlus aria-hidden="true" /> {clientBusy ? 'Завожу…' : 'Стал клиентом'}
        </button>
      </div>}

      <div className="admin-crm-form-grid">
        <AdminSelect label="Этап сделки" value={draft.pipeline_stage} options={PIPELINE_STAGES} onValueChange={(value) => setDraft({ ...draft, pipeline_stage: value as PipelineStage })} />
        <AdminSelect label="Приоритет" value={draft.priority} options={PRIORITIES} onValueChange={(value) => setDraft({ ...draft, priority: value as Priority })} />
        <div className="admin-field admin-field--wide">
          <label className="admin-label-row" htmlFor="admin-lead-score"><span className="admin-label">Оценка лида</span><span className="admin-score-value">{draft.lead_score}/100</span></label>
          <input id="admin-lead-score" name="leadScore" type="range" min="0" max="100" step="5" value={draft.lead_score} onChange={(event) => setDraft({ ...draft, lead_score: Number(event.target.value) })} />
          <span className="lead-autoscore">
            <span className="lead-autoscore__row">
              <span>Автооценка <strong>{autoScore.score}</strong></span>
              {draft.lead_score !== autoScore.score && (
                <button
                  type="button"
                  className="admin-button admin-button--quiet admin-button--compact"
                  onClick={() => setDraft({ ...draft, lead_score: autoScore.score })}
                >
                  Применить
                </button>
              )}
            </span>
            <span className="lead-autoscore__why">
              {autoScore.reasons.length ? autoScore.reasons.join(' · ') : 'Сигналов в заявке нет — оценка нулевая.'}
            </span>
          </span>
        </div>
        <label className="admin-field"><span className="admin-label">Следующее действие · дата</span><input id="admin-lead-next-action-at" name="leadNextActionAt" className="admin-input" type="datetime-local" value={draft.next_action_at} onChange={(event) => setDraft({ ...draft, next_action_at: event.target.value })} /></label>
        <label className="admin-field"><span className="admin-label">Сумма сделки, $</span><input id="admin-lead-deal-value" name="leadDealValue" className="admin-input" inputMode="decimal" value={draft.deal_value} onChange={(event) => setDraft({ ...draft, deal_value: event.target.value })} placeholder="0" /></label>
        <label className="admin-field admin-field--wide admin-crm-next-action"><span className="admin-label">Что сделать следующим</span><textarea id="admin-lead-next-action-text" name="leadNextActionText" className="admin-input" rows={2} maxLength={240} value={draft.next_action_text} onChange={(event) => setDraft({ ...draft, next_action_text: event.target.value })} placeholder="Например: отправить медиаплан и согласовать созвон" /></label>
        {(draft.pipeline_stage === 'lost' || draft.loss_reason) ? (
          <div className="admin-field admin-field--wide">
            <span className="admin-label">Причина проигрыша</span>
            <div className="crm-loss-reasons" role="group" aria-label="Частые причины проигрыша">
              {LOSS_REASONS.map((reason) => (
                <button
                  key={reason}
                  type="button"
                  aria-pressed={draft.loss_reason.trim() === reason}
                  className={draft.loss_reason.trim() === reason ? 'is-active' : ''}
                  onClick={() => setDraft({ ...draft, loss_reason: draft.loss_reason.trim() === reason ? '' : reason })}
                >
                  {reason}
                </button>
              ))}
            </div>
            <textarea
              id="admin-lead-loss-reason"
              name="leadLossReason"
              aria-label="Причина проигрыша"
              className="admin-input"
              rows={2}
              maxLength={500}
              value={draft.loss_reason}
              placeholder="Или впишите свою причину"
              onChange={(event) => setDraft({ ...draft, loss_reason: event.target.value })}
            />
          </div>
        ) : null}
        <label className="admin-field admin-field--wide"><span className="admin-label">Краткая сводка по сделке</span><textarea id="admin-lead-notes" name="leadNotes" className="admin-input" rows={4} maxLength={5000} value={draft.notes} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} placeholder="Контекст, договорённости и важные ограничения" /></label>
      </div>
      <div className="admin-crm-save-row"><button className="admin-button admin-button--primary" type="button" onClick={() => void saveLead()} disabled={saving || !editingReady}><Save aria-hidden="true" /> {saving ? 'Сохраняю…' : 'Сохранить сделку'}</button></div>

      <div className="admin-crm-modules">
        <section className="admin-crm-module">
          <div className="admin-section-heading"><div><h3>Задачи</h3><p className="admin-meta">{tasks.filter((task) => task.status === 'open').length} открытых</p></div></div>
          <div className="admin-task-create">
            <input id="admin-lead-task-title" name="leadTaskTitle" className="admin-input" value={taskTitle} onChange={(event) => setTaskTitle(event.target.value)} maxLength={240} placeholder="Новая задача" aria-label="Название новой задачи" />
            <AdminSelect ariaLabel="Тип задачи" value={taskKind} options={TASK_KINDS} compact onValueChange={(value) => setTaskKind(value as TaskKind)} />
            <AdminSelect ariaLabel="Приоритет задачи" value={taskPriority} options={PRIORITIES} compact onValueChange={(value) => setTaskPriority(value as Priority)} />
            <input id="admin-lead-task-due" name="leadTaskDue" className="admin-input" type="datetime-local" value={taskDue} onChange={(event) => setTaskDue(event.target.value)} aria-label="Срок задачи" />
            <button className="admin-button admin-button--primary" type="button" disabled={saving || !editingReady || !taskTitle.trim()} onClick={() => void createTask()}><Plus aria-hidden="true" /> Добавить</button>
          </div>
          <div className="admin-task-list">{tasks.length ? tasks.map((task) => <div className={`admin-task-row ${task.status !== 'open' ? 'is-done' : ''}`} key={task.id}><button type="button" disabled={saving || !editingReady} className="admin-task-check" aria-label={task.status === 'open' ? 'Отметить выполненной' : 'Вернуть в работу'} onClick={() => void post({ action: 'update_task', action_id: crypto.randomUUID(), task_id: task.id, expected_revision: task.revision, status: task.status === 'open' ? 'completed' : 'open' }, task.status === 'open' ? 'Задача выполнена.' : 'Задача возвращена в работу.')}><Check aria-hidden="true" /></button><div><strong>{task.title}</strong><span>{TASK_KINDS.find((item) => item.value === task.kind)?.label || task.kind} · {priorityLabel(task.priority)}{task.due_at ? ` · ${formatDate(task.due_at)}` : ''}</span></div><button type="button" disabled={saving || !editingReady} className="admin-icon-button admin-icon-button--danger" aria-label="Удалить задачу" onClick={() => void post({ action: 'delete_task', action_id: crypto.randomUUID(), task_id: task.id, expected_revision: task.revision }, 'Задача удалена.')}><Trash2 aria-hidden="true" /></button></div>) : <p className="admin-muted">Задач пока нет.</p>}</div>
        </section>

        <section className="admin-crm-module">
          <div className="admin-section-heading"><div><h3>Заметки</h3><p className="admin-meta">Отдельные записи с датой и историей</p></div></div>
          <div className="admin-note-create"><textarea id="admin-lead-new-note" name="leadNewNote" aria-label="Новая заметка по сделке" className="admin-input" rows={3} maxLength={10000} value={newNote} onChange={(event) => setNewNote(event.target.value)} placeholder="Итог звонка, возражение или договорённость" /><button className="admin-button admin-button--primary" type="button" disabled={saving || !editingReady || !newNote.trim()} onClick={() => void addNote()}><MessageCircle aria-hidden="true" /> Добавить заметку</button></div>
          <div className="admin-note-list">{notes.length ? notes.map((note) => <article key={note.id} className="admin-note"><div><span>{note.pinned ? 'Закреплено · ' : ''}{formatDate(note.updated_at || note.created_at)}</span><button type="button" disabled={saving || !editingReady} className="admin-button admin-button--quiet" onClick={() => void post({ action: 'update_note', action_id: crypto.randomUUID(), note_id: note.id, expected_revision: note.revision, pinned: !note.pinned }, note.pinned ? 'Заметка откреплена.' : 'Заметка закреплена.')}>{note.pinned ? 'Открепить' : 'Закрепить'}</button></div><p>{note.body}</p></article>) : <p className="admin-muted">Заметок пока нет.</p>}</div>
        </section>
      </div>

      <section className="admin-crm-module">
        <div className="admin-section-heading"><div><h3>Теги</h3><p className="admin-meta">Через запятую; новые теги создаются автоматически</p></div></div>
        <div className="admin-tags-editor"><input id="admin-lead-tags" name="leadTags" aria-label="Теги сделки" className="admin-input" value={tagDraft} onChange={(event) => setTagDraft(event.target.value)} placeholder="VIP, срочно, e-commerce" /><button className="admin-button" type="button" disabled={saving || !editingReady} onClick={() => void saveTags()}><Tag aria-hidden="true" /> Сохранить теги</button></div>
        {tags.length ? <div className="admin-tag-list">{tags.map((item) => <span key={item.slug || item.name} style={{ '--tag-color': item.color || '#8b5cf6' } as CSSProperties}>{item.name}</span>)}</div> : null}
      </section>

      <details className="admin-disclosure admin-crm-history"><summary><span>История изменений · {activities.length}</span><ChevronRight aria-hidden="true" /></summary><div className="admin-crm-timeline">{activities.length ? activities.map((activity) => <div key={activity.id}><span /><div><strong>{ACTIVITY_LABELS[activity.type] || activity.type}</strong><p>{activity.note || [activity.from, activity.to].filter(Boolean).join(' → ') || 'Изменение сохранено'}</p><time>{formatDate(activity.created_at)}{activity.actor ? ` · ${activity.actor}` : ''}</time></div></div>) : <p className="admin-muted">История появится после первого изменения.</p>}</div></details>

      <div className="admin-crm-danger">
        <div><strong>Убрать заявку</strong><span>Заявка уедет в корзину: исчезнет из списков и отчётов, но её можно вернуть. Уже отправленные в Meta события не отзываются.</span></div>
        <button
          className="admin-button admin-button--danger"
          type="button"
          disabled={saving}
          onClick={async () => {
            const confirmed = await confirmAsk({
              title: `Убрать «${leadLabel(lead)}» в корзину?`,
              description: 'Заявка пропадёт из списка и статистики. Восстановить можно в разделе «Корзина».',
              confirmLabel: 'В корзину',
              tone: 'danger',
            });
            if (!confirmed) return;
            setSaving(true);
            setError('');
            callTrashApi(password, { action: 'delete', ids: [lead.id] })
              .then(() => onChanged())
              .catch((trashError) => setError(trashError instanceof Error ? trashError.message : 'Не удалось убрать заявку'))
              .finally(() => setSaving(false));
          }}
        >
          <Trash2 aria-hidden="true" /> В корзину
        </button>
      </div>
    </section>
  );
}

interface TrashedLead {
  id: number;
  name?: string;
  email?: string;
  phone?: string;
  telegram_username?: string;
  service?: string;
  created_at?: string;
  deleted_at?: string;
  deleted_reason?: string;
}

interface TrashListResponse {
  success?: boolean;
  error?: string;
  migration?: string;
  leads?: TrashedLead[];
  total?: number;
  matched?: number;
}

const TRASH_PAGE_SIZE = 25;
// Сервер принимает не больше 200 id за раз, а сам режет их на части для D1.
// Держим запас: массовое действие уходит пачками по 100.
const TRASH_IDS_PER_REQUEST = 100;

type TrashConfirm = { kind: 'purge_selected'; ids: number[]; count: number } | { kind: 'purge_all'; count: number };

function TrashPanel({ password, onChanged, refreshToken, inspectLead }: {
  password: string;
  onChanged: () => void;
  refreshToken: number;
  inspectLead?: { query: string; nonce: number } | null;
}) {
  const [open, setOpen] = useState(false);
  const [leads, setLeads] = useState<TrashedLead[]>([]);
  const [total, setTotal] = useState(0);
  const [matched, setMatched] = useState(0);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busy, setBusy] = useState('');
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [checkedIds, setCheckedIds] = useState<number[]>([]);
  const requestVersion = useRef(0);
  const workingRef = useRef(false);

  const [confirming, setConfirming] = useState<TrashConfirm | null>(null);

  useEffect(() => {
    if (!inspectLead) return;
    requestVersion.current += 1;
    setOpen(true);
    setConfirming(null);
    setQuery(inspectLead.query);
  }, [inspectLead]);

  const fetchPage = useCallback(async (offset: number): Promise<TrashListResponse> => {
    const params = new URLSearchParams({ limit: String(TRASH_PAGE_SIZE), offset: String(offset) });
    if (query.trim()) params.set('q', query.trim());
    const response = await fetch(`/api/admin/lead-trash?${params.toString()}`, {
      headers: { 'X-Admin-Password': password }, credentials: 'same-origin', cache: 'no-store',
    });
    const payload = await response.json().catch(() => null) as TrashListResponse | null;
    if (!response.ok || !payload?.success) {
      throw new Error(payload?.migration
        ? `Примените миграцию ${payload.migration} — до неё корзина недоступна`
        : payload?.error || `HTTP ${response.status}`);
    }
    return payload;
  }, [password, query]);

  const load = useCallback(async () => {
    const version = ++requestVersion.current;
    setLoading(true);
    setLoadingMore(false);
    setError('');
    try {
      const payload = await fetchPage(0);
      if (version !== requestVersion.current) return;
      const nextLeads = payload.leads || [];
      setLeads(nextLeads);
      setTotal(Number(payload.total || 0));
      setMatched(Number(payload.matched ?? payload.total ?? 0));
      // Отметки живут только для видимых строк: иначе после поиска или
      // перезагрузки действие задело бы заявки, которых на экране уже нет.
      setCheckedIds((current) => current.filter((id) => nextLeads.some((item) => item.id === id)));
    } catch (loadError) {
      if (version !== requestVersion.current) return;
      setError(loadError instanceof Error ? loadError.message : 'Не удалось открыть корзину');
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  }, [fetchPage]);

  // refreshToken меняется, когда заявку убрали из списка или из карточки:
  // открытая корзина подхватывает её сама, не закрываясь. Поиск с задержкой,
  // чтобы не слать запрос на каждую букву.
  useEffect(() => {
    if (!open) return undefined;
    const timer = window.setTimeout(() => void load(), 240);
    return () => window.clearTimeout(timer);
  }, [load, open, refreshToken]);

  // Счётчик рядом с заголовком нужен и у закрытой корзины: администратор
  // должен видеть, что там что-то лежит, не открывая раздел.
  useEffect(() => {
    if (open) return undefined;
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch('/api/admin/lead-trash?limit=1', {
          headers: { 'X-Admin-Password': password }, credentials: 'same-origin', cache: 'no-store',
        });
        const payload = await response.json().catch(() => null) as TrashListResponse | null;
        if (!cancelled && payload?.success) setTotal(Number(payload.total || 0));
      } catch {
        // Счётчик не критичен: ошибку показываем только при открытой корзине.
      }
    })();
    return () => { cancelled = true; };
  }, [open, password, refreshToken]);

  const loadMore = async () => {
    const version = ++requestVersion.current;
    setLoadingMore(true);
    setError('');
    try {
      const payload = await fetchPage(leads.length);
      if (version !== requestVersion.current) return;
      const more = payload.leads || [];
      setLeads((current) => {
        const seen = new Set(current.map((item) => item.id));
        return [...current, ...more.filter((item) => !seen.has(item.id))];
      });
      setTotal(Number(payload.total || 0));
      setMatched(Number(payload.matched ?? payload.total ?? 0));
    } catch (moreError) {
      if (version !== requestVersion.current) return;
      setError(moreError instanceof Error ? moreError.message : 'Не удалось загрузить ещё');
    } finally {
      if (version === requestVersion.current) setLoadingMore(false);
    }
  };

  const finish = async (message: string, details: string[] = []) => {
    setCheckedIds([]);
    setConfirming(null);
    await load();
    setNotice(message);
    if (details.length) setError([...new Set(details)].join(' '));
    onChanged();
  };

  const runBulk = async (action: 'restore' | 'purge', ids: number[]) => {
    if (!ids.length || workingRef.current) return;
    workingRef.current = true;
    setBusy(action);
    setError('');
    setNotice('');
    let done = 0;
    const warnings: string[] = [];
    try {
      for (let index = 0; index < ids.length; index += TRASH_IDS_PER_REQUEST) {
        const part = ids.slice(index, index + TRASH_IDS_PER_REQUEST);
        const payload = await callTrashApi(password, { action, ids: part });
        warnings.push(...(payload.warnings || []));
        done += Number((action === 'restore' ? payload.restored : payload.purged) || 0);
        if (ids.length > TRASH_IDS_PER_REQUEST) {
          setProgress(`Обработано ${Math.min(index + part.length, ids.length)} из ${ids.length}…`);
        }
      }
      await finish(action === 'restore'
        ? `Восстановлено заявок: ${done}`
        : `Удалено навсегда: ${done}`, warnings);
    } catch (actionError) {
      await finish(done ? `Подтверждено обработанных заявок: ${done}` : '', [
        ...warnings, actionError instanceof Error ? actionError.message : 'Не удалось подтвердить действие',
      ]);
    } finally {
      workingRef.current = false;
      setBusy('');
      setProgress('');
    }
  };

  // Полная очистка идёт порциями на сервере: повторяем запрос, пока корзина
  // не опустеет, и показываем остаток, чтобы не выглядело зависанием.
  const purgeAll = async () => {
    if (workingRef.current) return;
    workingRef.current = true;
    setBusy('purge_all');
    setError('');
    setNotice('');
    let removed = 0;
    let remaining: number | undefined;
    const warnings: string[] = [];
    try {
      for (let round = 0; round < 100; round += 1) {
        const payload = await callTrashApi(password, { action: 'purge_all' });
        const purged = Number(payload.purged || 0);
        remaining = payload.remaining;
        warnings.push(...(payload.warnings || []));
        removed += purged;
        if (remaining === undefined || remaining <= 0 || purged === 0) break;
        setProgress(`Удалено ${removed}, осталось ${remaining}…`);
      }
      if (remaining === 0) await finish(`Корзина очищена · удалено заявок: ${removed}`, warnings);
      else await finish(removed ? `Удалено заявок: ${removed}` : '', [
        ...warnings, remaining === undefined ? 'Сервер не сообщил, сколько заявок осталось.'
          : `Корзина очищена частично. Осталось заявок: ${remaining}.`,
      ]);
    } catch (purgeError) {
      await finish(removed ? `Подтверждено удалённых заявок: ${removed}` : '', [
        ...warnings, purgeError instanceof Error ? purgeError.message : 'Не удалось подтвердить очистку корзины',
      ]);
    } finally {
      workingRef.current = false;
      setBusy('');
      setProgress('');
    }
  };

  const working = Boolean(busy);
  const allChecked = leads.length > 0 && checkedIds.length === leads.length;
  const someChecked = checkedIds.length > 0 && !allChecked;
  const searching = Boolean(query.trim());

  return (
    <section className="admin-panel admin-trash" data-expanded={open} aria-label="Корзина заявок">
      <div className="admin-trash__header">
        <div className="admin-trash__title">
          <h3><span>Корзина</span><span id="crm-trash-total" className={`admin-trash__count ${total ? 'is-filled' : ''}`}>{total}</span></h3>
          <p className="admin-meta">Убранные заявки не видны в списке, счётчиках и отчётах по источникам. Пока они здесь — их можно вернуть.</p>
        </div>
        <button className="admin-button" type="button" disabled={working} onClick={() => { requestVersion.current += 1; setConfirming(null); setOpen(!open); }} aria-expanded={open} aria-describedby="crm-trash-total">
          <Trash2 aria-hidden="true" /> {open ? 'Свернуть' : 'Открыть корзину'}
        </button>
      </div>

      {open ? (
        <div className="admin-trash__body">
          {/* Поиск не нужен, пока корзина пуста и ничего не искали. */}
          {total > 0 || searching ? (
          <div className="admin-trash__toolbar">
            <label className="admin-trash__search">
              <Search aria-hidden="true" />
              <input
                id="admin-trash-search"
                name="trashSearch"
                value={query}
                onChange={(event) => { requestVersion.current += 1; setQuery(event.target.value); }}
                placeholder="Имя, контакт, услуга или причина"
                aria-label="Поиск по корзине"
              />
              {searching ? (
                <button type="button" className="admin-trash__search-clear" disabled={working || Boolean(confirming)} aria-label="Очистить поиск" onClick={() => { requestVersion.current += 1; setQuery(''); }}><X aria-hidden="true" /></button>
              ) : null}
            </label>
            <button className="admin-button admin-button--quiet" type="button" onClick={() => void load()} disabled={loading || working}>
              <RefreshCw className={loading ? 'animate-spin' : ''} aria-hidden="true" /> Обновить корзину
            </button>
          </div>
          ) : null}

          {error ? <div className="admin-notice admin-notice--danger" role="alert">{error}</div> : null}
          {notice ? <div className="admin-notice admin-notice--success" role="status">{notice}</div> : null}
          {progress ? <div className="admin-notice" role="status">{progress}</div> : null}

          {confirming ? (
            <div className="admin-trash__confirm" role="alertdialog" aria-label="Подтверждение удаления">
              <AlertTriangle aria-hidden="true" />
              <div className="admin-trash__confirm-text">
                <strong>
                  {confirming.kind === 'purge_all'
                    ? `Очистить корзину полностью — ${confirming.count} заявок?`
                    : `Удалить навсегда выбранные заявки — ${confirming.count}?`}
                </strong>
                <span>Заявки и вся их история исчезнут без возможности восстановления. Уже отправленные в Meta события не отзываются.</span>
              </div>
              <div className="admin-trash__confirm-actions">
                <button className="admin-button admin-button--quiet" type="button" onClick={() => setConfirming(null)} disabled={working}>Отмена</button>
                <button
                  className="admin-button admin-button--danger-solid"
                  type="button"
                  disabled={working}
                  onClick={() => {
                    if (confirming.kind === 'purge_all') void purgeAll();
                    else void runBulk('purge', confirming.ids);
                  }}
                >
                  <Trash2 aria-hidden="true" /> Да, удалить
                </button>
              </div>
            </div>
          ) : null}

          {loading && !leads.length ? <p className="admin-muted" role="status">Загружаю корзину…</p> : null}

          {!loading && !leads.length && !error ? (
            <div className="admin-empty">
              <div>
                <strong>{searching ? 'Ничего не найдено' : 'Корзина пуста'}</strong>
                <p>{searching ? 'Измените поисковый запрос.' : 'Убранные заявки появятся здесь и будут ждать восстановления или окончательного удаления.'}</p>
              </div>
            </div>
          ) : null}

          {leads.length ? (
            <>
              <div className="admin-trash__bulk">
                <label className="admin-trash__selectall">
                  <input
                    id="admin-trash-select-all"
                    name="trashSelectAll"
                    checked={allChecked}
                    type="checkbox"
                    ref={(node) => { if (node) node.indeterminate = someChecked; }}
                    aria-label="Выбрать все заявки на экране"
                    disabled={working}
                    onChange={(event) => setCheckedIds(event.target.checked ? leads.map((item) => item.id) : [])}
                  />
                  <span>{checkedIds.length ? `Выбрано: ${checkedIds.length}` : `Выбрать все на экране (${leads.length})`}</span>
                </label>
                <div className="admin-trash__bulk-actions">
                  <button
                    className="admin-button"
                    type="button"
                    disabled={working || !checkedIds.length}
                    onClick={() => void runBulk('restore', checkedIds)}
                  >
                    <Undo2 aria-hidden="true" /> {busy === 'restore' ? 'Восстанавливаю…' : 'Восстановить'}
                  </button>
                  <button
                    className="admin-button admin-button--danger"
                    type="button"
                    disabled={working || !checkedIds.length}
                    onClick={() => setConfirming({ kind: 'purge_selected', ids: checkedIds, count: checkedIds.length })}
                  >
                    <Trash2 aria-hidden="true" /> {busy === 'purge' ? 'Удаляю…' : 'Удалить навсегда'}
                  </button>
                  {checkedIds.length ? (
                    <button className="admin-button admin-button--quiet" type="button" disabled={working} onClick={() => setCheckedIds([])}>Снять</button>
                  ) : null}
                </div>
              </div>

              <div className="admin-trash__list">
                {leads.map((lead) => {
                  const checked = checkedIds.includes(lead.id);
                  const contacts = [lead.email, lead.phone, lead.telegram_username ? `@${lead.telegram_username.replace(/^@/, '')}` : ''].filter(Boolean);
                  return (
                    <article className={`admin-trash__row ${checked ? 'is-checked' : ''}`} key={lead.id}>
                      <label className="admin-trash__row-check">
                        <input
                          name="trashLeadId"
                    checked={checkedIds.includes(lead.id)}
                          type="checkbox"
                          aria-label={`Выбрать заявку ${leadLabel(lead)}`}
                          onChange={(event) => setCheckedIds((current) => event.target.checked
                            ? [...current, lead.id]
                            : current.filter((id) => id !== lead.id))}
                        />
                      </label>
                      <div className="admin-trash__row-body">
                        <div className="admin-trash__row-head">
                          <strong>{lead.name?.trim() || 'Без имени'}</strong>
                          {lead.service ? <span className="admin-trash__chip">{lead.service}</span> : null}
                        </div>
                        {contacts.length ? <p className="admin-trash__row-contacts">{contacts.join(' · ')}</p> : null}
                        <p className="admin-trash__row-meta">
                          <span>Убрана {lead.deleted_at ? formatDate(lead.deleted_at) : 'недавно'}</span>
                          {lead.created_at ? <span>Заявка от {formatDate(lead.created_at)}</span> : null}
                          {lead.deleted_reason ? <span>Причина: {lead.deleted_reason}</span> : null}
                        </p>
                      </div>
                      <div className="admin-trash__row-actions">
                        <button className="admin-button admin-button--quiet" type="button" disabled={working} onClick={() => void runBulk('restore', [lead.id])}>
                          <Undo2 aria-hidden="true" /> Восстановить
                        </button>
                        <button
                          className="admin-icon-button admin-icon-button--danger"
                          type="button"
                          disabled={working}
                          aria-label={`Удалить навсегда заявку ${leadLabel(lead)}`}
                          title="Удалить навсегда"
                          onClick={() => { setCheckedIds([lead.id]); setConfirming({ kind: 'purge_selected', ids: [lead.id], count: 1 }); }}
                        >
                          <Trash2 aria-hidden="true" />
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>

              <div className="admin-trash__footer">
                <span className="admin-meta">
                  Показано {leads.length} из {matched}
                  {searching && matched !== total ? ` (всего в корзине ${total})` : ''}
                </span>
                <div className="admin-trash__footer-actions">
                  {leads.length < matched ? (
                    <button className="admin-button" type="button" disabled={loadingMore || working} onClick={() => void loadMore()}>
                      {loadingMore ? 'Загружаю…' : `Показать ещё ${Math.min(TRASH_PAGE_SIZE, matched - leads.length)}`}
                    </button>
                  ) : null}
                  <button
                    className="admin-button admin-button--danger"
                    type="button"
                    disabled={working || !total}
                    onClick={() => setConfirming({ kind: 'purge_all', count: total })}
                  >
                    <Trash2 aria-hidden="true" /> {busy === 'purge_all' ? 'Очищаю…' : 'Очистить корзину'}
                  </button>
                </div>
              </div>
            </>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

export default function AdminLeads({ password, onOpenClients, onNavigate, target }: {
  password: string;
  target?: WorkspaceTarget;
  onOpenClients?: (leadId: number) => void;
  onNavigate?: (target: WorkspaceTarget) => void;
}) {
  const [query, setQuery] = useState(target?.leadId ? String(target.leadId) : '');
  const [stage, setStage] = useState('all');
  const [priority, setPriority] = useState('all');
  const [due, setDue] = useState('all');
  const [sort, setSort] = useState('recent');
  const [leads, setLeads] = useState<LeadRow[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [summary, setSummary] = useState<WorkspaceResponse['summary']>();
  const [facets, setFacets] = useState<WorkspaceResponse['facets']>();
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [migration, setMigration] = useState('');
  const [offset, setOffset] = useState(0);
  const [editingReady, setEditingReady] = useState(false);
  const [correctnessMigration, setCorrectnessMigration] = useState('');
  const [checkedIds, setCheckedIds] = useState<number[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const bulkStagePending = useRef(false);
  const bulkStageRequest = useRef<{ fingerprint: string; actionId: string } | null>(null);
  const [cardFields, setCardFields] = useState<CrmCardFields>(() => {
    try {
      const raw = localStorage.getItem('ww-crm-card-fields');
      if (raw) return { ...DEFAULT_CARD_FIELDS, ...JSON.parse(raw) };
    } catch {}
    return DEFAULT_CARD_FIELDS;
  });
  const [fieldsMenuOpen, setFieldsMenuOpen] = useState(false);
  const fieldsMenuRef = useRef<HTMLDivElement | null>(null);
  const quickActionPending = useRef(false);
  const [quickActionBusy, setQuickActionBusy] = useState(false);

  const toggleCardField = useCallback((key: keyof CrmCardFields) => {
    setCardFields((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        localStorage.setItem('ww-crm-card-fields', JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);

  useEffect(() => {
    if (!fieldsMenuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (fieldsMenuRef.current && !fieldsMenuRef.current.contains(e.target as Node)) {
        setFieldsMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', handleClickOutside);
    return () => window.removeEventListener('mousedown', handleClickOutside);
  }, [fieldsMenuOpen]);

  useEffect(() => {
    if (!checkedIds.length) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !(event.target instanceof Element && event.target.closest('[role="dialog"]'))) {
        setCheckedIds([]);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [checkedIds.length]);

  const [trashVersion, setTrashVersion] = useState(0);
  const [trashedTarget, setTrashedTarget] = useState<{ id: number; name?: string | null } | null>(null);
  const [trashInspect, setTrashInspect] = useState<{ query: string; nonce: number } | null>(null);
  const [view, setView] = useState<CrmView>(readStoredView);
  // На доске показывается больше сделок, чем на странице списка, поэтому
  // открытая с доски карточка хранится отдельно от постраничной выборки.
  const [boardLead, setBoardLead] = useState<LeadRow | null>(null);

  const beforeLeaving = useWorkspaceNavigation();
  const closeDeal = () => beforeLeaving(() => setBoardLead(null));
  const drawerRef = useDialogFocus<HTMLElement>(Boolean(boardLead), closeDeal);
  useDialogScrollLock(Boolean(boardLead));

  useEffect(() => {
    try {
      localStorage.setItem(CRM_VIEW_KEY, view);
    } catch {
      // не критично: выбор просто не переживёт перезагрузку
    }
  }, [view]);

  // Дубли ищутся среди загруженных заявок: это ровно то, что человек сейчас
  // видит, и никаких скрытых действий над невидимыми записями.
  const duplicateGroups = useMemo(() => findDuplicateGroups(leads), [leads]);
  const [merging, setMerging] = useState(0);
  const mergePending = useRef(false);
  const mergeRequests = useRef(new Map<string, string>());

  useEffect(() => {
    if (target?.section !== 'leads') return;
    if (target.tab === 'analytics') {
      setView('analytics');
      return;
    }
    if (target.leadId) {
      setQuery(String(target.leadId));
      setStage('all');
      setPriority('all');
      setDue('all');
      setView('list');
      setSelectedId(target.leadId);
      return;
    }
    if (target.due || target.stage) {
      setQuery('');
      setStage(target.stage || 'all');
      setPriority('all');
      setDue(target.due || 'all');
      setView('list');
    }
  }, [target?.nonce, target?.leadId, target?.due, target?.stage, target?.section, target?.tab]);

  const params = useMemo(() => {
    const value = new URLSearchParams({
      limit: String(CRM_PAGE_SIZE),
      offset: String(offset),
      sort,
      timezone_offset: String(new Date().getTimezoneOffset()),
    });
    if (target?.leadId && query === String(target.leadId)) value.set('id', String(target.leadId));
    else if (query.trim()) value.set('q', query.trim());
    if (stage !== 'all') value.set('pipeline_stage', stage);
    if (priority !== 'all') value.set('priority', priority);
    if (due !== 'all') value.set('due', due);
    return value.toString();
  }, [due, offset, priority, query, sort, stage, target?.leadId]);

  const listRequestRef = useRef(0);
  const [calendarLeads, setCalendarLeads] = useState<LeadRow[] | null>(null);
  const [calendarError, setCalendarError] = useState('');
  const [calendarRetry, setCalendarRetry] = useState(0);
  useEffect(() => {
    if (view !== 'calendar') return undefined;
    const controller = new AbortController();
    setCalendarError('');
    void (async () => {
      try {
        // A calendar count is meaningful only when every scheduled record has loaded.
        // Do not substitute the filtered 50-row list for a failed calendar fetch.
        const rows = new Map<number, LeadRow>();
        const limit = 300;
        for (let offset = 0; ; offset += limit) {
          const response = await fetch(`/api/admin/crm-leads?pipeline_stage=new,contacted,discovery,proposal&sort=priority&limit=${limit}&offset=${offset}`, {
            headers: { 'X-Admin-Password': password }, credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
          });
          const page = await response.json().catch(() => null) as WorkspaceResponse | null;
          if (controller.signal.aborted) return;
          if (!response.ok || !page?.success || !Array.isArray(page.leads)) throw new Error('Не удалось загрузить календарь целиком.');
          for (const lead of page.leads) rows.set(lead.id, lead);
          const total = page.pagination?.total;
          if (typeof total === 'number' ? offset + page.leads.length >= total : page.leads.length < limit) break;
          if (page.leads.length !== limit || offset + limit > 100_000) throw new Error('Ответ CRM неполный. Обновите календарь.');
        }
        const completed = [...rows.values()];
        setCalendarLeads(completed);
        setBoardLead((current) => current ? rows.get(current.id) ?? current : null);
      } catch (error) {
        if (!controller.signal.aborted) {
          setCalendarLeads(null);
          setCalendarError(error instanceof Error ? error.message : 'Не удалось загрузить календарь.');
        }
      }
    })();
    return () => controller.abort();
  }, [view, password, leads, calendarRetry]);
  const load = useCallback(async (quiet = false) => {
    // Ответ принимается только от последнего запроса (DA-08): поздний ответ
    // старого поиска иначе подменял список, хотя в поле уже другой запрос.
    const requestId = ++listRequestRef.current;
    const isLatest = () => requestId === listRequestRef.current;
    if (!quiet) setLoading(true);
    setError('');
    try {
      const response = await fetch(`/api/admin/crm-leads?${params}`, { headers: { 'X-Admin-Password': password }, credentials: 'same-origin', cache: 'no-store' });
      const payload = await response.json().catch(() => null) as WorkspaceResponse | null;
      if (!isLatest()) return;
      if (!response.ok || !payload?.success) {
        setMigration(payload?.migration || '');
        throw new Error(payload?.error || `HTTP ${response.status}`);
      }
      const nextLeads = payload.leads || [];
      const nextTotal = Number(payload.pagination?.total || 0);
      if (offset > 0 && nextLeads.length === 0 && nextTotal > 0) {
        setOffset(Math.floor((nextTotal - 1) / CRM_PAGE_SIZE) * CRM_PAGE_SIZE);
        return;
      }
      setLeads(nextLeads);
      // Отметки живут только для видимых строк: иначе после смены фильтра
      // «удалить выделенные» задело бы заявки, которых на экране уже нет.
      setCheckedIds((current) => current.filter((id) => nextLeads.some((item) => item.id === id)));
      setSummary(payload.summary);
      setFacets(payload.facets);
      setTotal(nextTotal || nextLeads.length);
      setEditingReady(payload.capabilities?.correctness === true);
      setCorrectnessMigration(payload.capabilities?.requiredMigration || '');
      setMigration('');
      setSelectedId((current) => current && nextLeads.some((item) => item.id === current) ? current : nextLeads[0]?.id || null);
      if (target?.section === 'leads' && target.leadId && query === String(target.leadId) && nextLeads.length === 0) {
        try {
          const trashRes = await fetch(`/api/admin/lead-trash?id=${target.leadId}&limit=1`, {
            headers: { 'X-Admin-Password': password }, credentials: 'same-origin', cache: 'no-store',
          });
          const trashPayload = await trashRes.json().catch(() => null) as TrashListResponse | null;
          if (!isLatest()) return;
          const match = trashPayload?.success ? trashPayload.leads?.find((item) => item.id === target.leadId) : null;
          setTrashedTarget(match ? { id: match.id, name: match.name } : null);
        } catch {
          if (isLatest()) setTrashedTarget(null);
        }
      } else {
        setTrashedTarget(null);
      }
    } catch (loadError) {
      if (isLatest()) setError(loadError instanceof Error ? loadError.message : 'Не удалось загрузить CRM');
    } finally {
      if (!quiet && isLatest()) setLoading(false);
    }
  }, [offset, params, password, query, target?.leadId, target?.section]);

  useEffect(() => {
    setOffset(0);
  }, [due, priority, query, sort, stage]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 260);
    return () => window.clearTimeout(timer);
  }, [load]);

  const bulkUpdateStage = async (newStage: PipelineStage) => {
    if (!checkedIds.length || !editingReady || bulkStagePending.current || quickActionPending.current) return;
    const items = leads.filter((lead) => checkedIds.includes(lead.id))
      .map((lead) => ({ id: lead.id, expected_revision: Number(lead.crm_revision || 0) }));
    if (items.length !== checkedIds.length) return;
    bulkStagePending.current = true;
    setBulkBusy(true);
    setError('');
    try {
      const confirmed = await confirmAsk({
        title: `Перевести выбранные сделки на этап «${stageLabel(newStage)}»?`,
        description: `Выбрано: ${items.length}. При изменении любой сделки в другой вкладке операция остановится.`,
        confirmLabel: 'Перевести',
      });
      if (!confirmed) return;
      const fingerprint = JSON.stringify([newStage, items]);
      if (bulkStageRequest.current?.fingerprint !== fingerprint) {
        bulkStageRequest.current = { fingerprint, actionId: crypto.randomUUID() };
      }
      const res = await fetch('/api/admin/lead-crm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Password': password },
        credentials: 'same-origin',
        body: JSON.stringify({ action: 'bulk_update_stage', items, pipeline_stage: newStage, action_id: bulkStageRequest.current.actionId }),
      });
      const payload = await res.json().catch(() => null) as { success?: boolean; error?: string; count?: number } | null;
      if (!res.ok || !payload?.success) throw new Error(payload?.error || `HTTP ${res.status}`);
      bulkStageRequest.current = null;
      if (payload.count) notify.success('Этап обновлён', `Изменено сделок: ${payload.count}.`);
      else notify.success('Этап уже установлен', `Все выбранные сделки находятся на этапе «${stageLabel(newStage)}».`);
      setCheckedIds([]);
      await load(true);
    } catch (err) {
      await load(true);
      setError(err instanceof Error ? err.message : 'Не удалось обновить этап');
    } finally {
      bulkStagePending.current = false;
      setBulkBusy(false);
    }
  };

  const mergeGroup = useCallback(async (primary: LeadRow, duplicates: LeadRow[]) => {
    if (mergePending.current) return;
    mergePending.current = true;
    const mergedIds = new Set<number>();
    try {
      const confirmed = await confirmAsk({
        title: `Объединить заявки от «${primary.name || 'Без имени'}»?`,
        description: `Заметки, задачи и теги переедут в заявку #${primary.id}. Дубли уйдут в корзину. Восстановление из корзины сохраняет перенесённые данные в основной заявке.`,
        confirmLabel: 'Объединить',
      });
      if (!confirmed) return;
      setMerging(primary.id);
      let revision = Number(primary.crm_revision || 0);
      for (const duplicate of duplicates) {
        const key = `${primary.id}:${duplicate.id}`;
        const actionId = mergeRequests.current.get(key) ?? crypto.randomUUID();
        mergeRequests.current.set(key, actionId);
        const response = await fetch('/api/admin/lead-crm', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Admin-Password': password },
          credentials: 'same-origin',
          body: JSON.stringify({
            action: 'merge_lead', lead_id: primary.id, duplicate_id: duplicate.id, action_id: actionId,
            expected_revision: revision, duplicate_revision: Number(duplicate.crm_revision || 0),
          }),
        });
        const payload = await response.json().catch(() => null) as { success?: boolean; error?: string; revision?: number } | null;
        if (!response.ok || !payload?.success) throw new Error(payload?.error || `HTTP ${response.status}`);
        mergeRequests.current.delete(key);
        mergedIds.add(duplicate.id);
        revision = payload.revision ?? revision + 1;
      }
      notify.success(
        duplicates.length === 1 ? 'Заявки объединены' : `Объединено заявок: ${duplicates.length + 1}`,
        `Всё собрано в заявке #${primary.id}.`,
      );
    } catch (mergeError) {
      notify.error(
        mergedIds.size ? `Объединение остановилось. Перенесено дублей: ${mergedIds.size}` : 'Не удалось подтвердить объединение',
        mergeError instanceof Error ? mergeError.message : undefined,
      );
    } finally {
      if (mergeRequests.current.size || mergedIds.size) {
        setBoardLead((current) => current && mergedIds.has(current.id) ? null : current);
        await load(true);
      }
      mergePending.current = false;
      setMerging(0);
    }
  }, [load, password]);

  const quickAdvanceStage = async (lead: LeadRow, e: React.MouseEvent) => {
    e.stopPropagation();
    const next = getNextPipelineStage(lead.pipeline_stage) || (['lost', 'archived'].includes(lead.pipeline_stage) ? 'new' : null);
    if (!next || quickActionPending.current || bulkStagePending.current) return;
    quickActionPending.current = true;
    setQuickActionBusy(true);
    try {
      const res = await fetch('/api/admin/lead-crm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Password': password },
        credentials: 'same-origin',
        body: JSON.stringify({
          action: 'update_lead', lead_id: lead.id, action_id: crypto.randomUUID(),
          expected_revision: Number(lead.crm_revision || 0), pipeline_stage: next,
        }),
      });
      const payload = await res.json().catch(() => null) as { success?: boolean; error?: string } | null;
      if (!res.ok || !payload?.success) throw new Error(payload?.error || `HTTP ${res.status}`);
      notify.success('Этап обновлён', `${lead.name || 'Сделка'}: переведена на «${stageLabel(next)}».`);
    } catch (err) {
      notify.error('Ошибка смены этапа', err instanceof Error ? err.message : undefined);
    } finally {
      await load(true);
      quickActionPending.current = false;
      setQuickActionBusy(false);
    }
  };

  const quickToggleQuality = async (lead: LeadRow, e: React.MouseEvent) => {
    e.stopPropagation();
    if (quickActionPending.current) return;
    const nextQuality: 'target' | 'nontarget' = lead.quality === 'target' ? 'nontarget' : 'target';
    quickActionPending.current = true;
    setQuickActionBusy(true);
    try {
      const needsConfirmation = lead.quality_meta_requires_confirmation === true;
      if (needsConfirmation && !(await confirmAsk({
        title: 'Изменить качество лида?',
        description: 'Предыдущее событие уже отправлено в Meta или ещё может быть доставлено. Новая оценка может создать второе событие.',
        confirmLabel: 'Изменить оценку',
      }))) return;
      const res = await fetch('/api/admin/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Password': password },
        credentials: 'same-origin',
        body: JSON.stringify({
          id: lead.id,
          quality: nextQuality,
          action_id: crypto.randomUUID(),
          expected_quality_revision: Number(lead.quality_revision || 0),
          confirm_previous_delivery: needsConfirmation,
        }),
      });
      const payload = await res.json().catch(() => null) as { success?: boolean; error?: string; meta?: { status?: string; reason?: string } } | null;
      if (!res.ok || !payload?.success) throw new Error(payload?.error || `HTTP ${res.status}`);
      const event = nextQuality === 'target' ? 'QualifiedLead' : 'UnqualifiedLead';
      const message = payload.meta?.status === 'sent'
        ? `Meta подтвердила ${event}`
        : payload.meta?.status === 'queued' ? `${event} в очереди` : payload.meta?.reason;
      notify.success('Качество обновлено', message);
    } catch (err) {
      notify.error('Ошибка классификации', err instanceof Error ? err.message : undefined);
    } finally {
      await load(true);
      quickActionPending.current = false;
      setQuickActionBusy(false);
    }
  };

  const selected = leads.find((item) => item.id === selectedId) || null;
  const reminders = summary?.reminders || {};
  const taskSummary = summary?.tasks || {};
  const openValues = (summary?.values_by_currency || []).filter((item) => Number(item.open_value) > 0);
  const pageStart = total === 0 ? 0 : offset + 1;
  const pageEnd = Math.min(offset + leads.length, total);
  const hasPreviousPage = offset > 0;
  const hasNextPage = offset + leads.length < total;
  const allOnPageChecked = leads.length > 0 && checkedIds.length === leads.length;
  const someOnPageChecked = checkedIds.length > 0 && !allOnPageChecked;

  if (loading && leads.length === 0) return <AdminSectionSkeleton tiles={5} rows={5} />;
  if (error && leads.length === 0) return <div className="admin-panel admin-stack p-6" role="alert"><div className="admin-notice admin-notice--danger"><strong>CRM пока недоступна</strong><br />{error}</div>{migration ? <p className="admin-muted">Нужно применить миграцию <code>{migration}</code> к production D1. Старые заявки и Meta CAPI при этом не затрагиваются.</p> : null}<button className="admin-button" type="button" onClick={() => void load()}><RefreshCw aria-hidden="true" /> Повторить</button></div>;

  return (
    <div className="admin-stack admin-stack--lg">
      <div className="admin-section-header"><div><h2 className="admin-title">Заявки и&nbsp;сделки</h2></div><button className="admin-button" type="button" onClick={() => void load()} disabled={loading}><RefreshCw className={loading ? 'animate-spin' : ''} aria-hidden="true" /> Обновить</button></div>

      {error ? <div className="admin-notice admin-notice--danger" role="alert">{error}</div> : null}
      {trashedTarget ? (
        <div className="admin-notice admin-notice--warning" role="status">
          <span>
            Заявка #{trashedTarget.id}
            {trashedTarget.name ? ` (${trashedTarget.name})` : ''} находится в корзине.
          </span>{' '}
          <button
            type="button"
            className="admin-button admin-button--compact"
            onClick={() => setTrashInspect((current) => ({
              query: String(trashedTarget.id),
              nonce: (current?.nonce || 0) + 1,
            }))}
          >
            Показать в корзине
          </button>
        </div>
      ) : null}
      {!editingReady ? <div className="admin-notice admin-notice--warning" role="status"><strong>Редактирование временно заблокировано.</strong> Просмотр CRM доступен, но для безопасного сохранения без дублей и потери изменений нужно применить миграцию <code>{correctnessMigration || '0017_crm_correctness.sql'}</code>.</div> : null}

      <div className="admin-crm-summary">
        {/* Плитки — это фильтр списка. Доска показывает этапы целиком, поэтому
            нажатие переключает в «Список»: раньше с доски фильтр включался
            молча и обнаруживался позже, уже в другом режиме. */}
        <button type="button" onClick={() => { setDue('overdue'); setView('list'); }} className={Number(reminders.overdue || 0) ? 'is-warning' : ''}><AlertTriangle aria-hidden="true" /><span>Просрочено</span><strong>{reminders.overdue || 0}</strong></button>
        <button type="button" onClick={() => { setDue('today'); setView('list'); }}><CalendarClock aria-hidden="true" /><span>На сегодня</span><strong>{reminders.today || 0}</strong></button>
        <button type="button" onClick={() => { setDue('none'); setView('list'); }}><Clock3 aria-hidden="true" /><span>Без следующего шага</span><strong>{reminders.without_next_action || 0}</strong></button>
        <div><CheckCircle2 aria-hidden="true" /><span>Открытые задачи</span><strong>{taskSummary.open || 0}</strong></div>
        <div><CircleDollarSign aria-hidden="true" /><span>В работе</span><strong>{openValues.length ? joinAmounts(openValues.map((item) => `${Number(item.open_value).toLocaleString('ru-RU')} ${item.deal_currency}`)) : '—'}</strong></div>
      </div>

      {duplicateGroups.length > 0 && (
        <section className="crm-dupes" aria-label="Похожие заявки">
          <header>
            <strong><Users aria-hidden="true" /> Похоже на дубли: {duplicateGroups.length}</strong>
            <span className="admin-hint">
              Совпал телефон, почта или телеграм. Заметки, задачи и теги перейдут в основную заявку, а дубли уйдут в корзину.
            </span>
          </header>
          <ul>
            {duplicateGroups.map((group) => {
              const protectedLeads = group.filter((item) => item.has_client || item.pipeline_stage === 'won');
              const primary = protectedLeads[0] ?? group[0];
              const rest = group.filter((item) => item.id !== primary.id);
              return (
                <li key={primary.id}>
                  <span className="crm-dupes__who">
                    <strong>{primary.name || 'Без имени'}</strong>
                    <em>{primary.email || primary.phone || primary.telegram_username || 'без контакта'}</em>
                  </span>
                  <span className="crm-dupes__ids">
                    #{primary.id} + {rest.map((item) => `#${item.id}`).join(', ')}
                  </span>
                  {protectedLeads.length > 1 ? (
                    <span className="admin-hint">В группе несколько выигранных сделок или клиентов.</span>
                  ) : <button
                    type="button"
                    className="admin-button admin-button--compact"
                    disabled={merging !== 0 || !editingReady}
                    onClick={() => void mergeGroup(primary, rest)}
                  >
                    {merging === primary.id ? 'Объединяю…' : 'Объединить'}
                  </button>}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <div className="crm-view-tools">
        <div className="crm-view-switch" role="group" aria-label="Вид CRM">
          {CRM_VIEWS.map((item) => (
            <button
              key={item.value}
              type="button"
              title={item.hint}
              aria-pressed={view === item.value}
              className={view === item.value ? 'is-active' : ''}
              onClick={() => beforeLeaving(() => setView(item.value))}
            >
              {item.label}
            </button>
          ))}
        </div>

        <TrashPanel password={password} onChanged={() => void load(true)} refreshToken={trashVersion} inspectLead={trashInspect} />
      </div>
      {view === 'analytics' ? <CrmAnalytics password={password} onNavigate={onNavigate} refreshToken={trashVersion} /> : null}

      {view === 'calendar' ? (
        <>
          {calendarError ? (
            <div className="admin-notice admin-notice--warning crm-calendar-load-error" role="alert">
              <span>{calendarError}</span>{' '}
              <button type="button" className="admin-button admin-button--compact" onClick={() => setCalendarRetry((n) => n + 1)}>Повторить</button>
            </div>
          ) : calendarLeads ? (
            <CrmCalendar leads={calendarLeads} onOpenLead={(leadId) => setBoardLead(calendarLeads.find((lead) => lead.id === leadId) ?? null)} />
          ) : <div className="admin-panel p-4" role="status">Загружаем календарь сделок…</div>}
          {boardLead ? (
            <AdminOverlay><div className="admin-drawer-portal">
              <div className="admin-drawer-backdrop" onClick={closeDeal} />
              <aside ref={drawerRef} tabIndex={-1} className="admin-drawer-container crm-board-detail" role="dialog" aria-modal="true" aria-label="Карточка сделки">
                <div className="admin-drawer-header crm-board-detail__head">
                  <div className="admin-drawer-header__title">
                    <span className={`admin-priority-dot is-${boardLead.priority}`} />
                    <strong>{boardLead.name?.trim() || 'Сделка без имени'}</strong>
                    {boardLead.deal_value ? (
                      <span className="admin-crm-lead__deal-badge">
                        {formatDealValue(boardLead.deal_value, boardLead.deal_currency)}
                      </span>
                    ) : null}
                    <span className="admin-score">{boardLead.lead_score || 0}</span>
                  </div>
                  <button
                    type="button"
                    className="admin-button admin-button--quiet admin-drawer-close"
                    onClick={closeDeal}
                    title="Закрыть панель (Escape)"
                    aria-label="Закрыть панель"
                  >
                    <X aria-hidden="true" />
                  </button>
                </div>
                <div className="admin-drawer-body">
                  <LeadDetail
                    key={boardLead.id}
                    lead={boardLead}
                    password={password}
                    editingReady={editingReady}
                    onOpenClients={onOpenClients}
                    onChanged={() => { setTrashVersion((value) => value + 1); void load(true); }}
                  />
                </div>
              </aside>
            </div></AdminOverlay>
          ) : null}
        </>
      ) : null}

      {view === 'board' ? (
        <>
          <CrmBoard<LeadRow>
            password={password}
            editingReady={editingReady}
            selectedId={boardLead?.id ?? null}
            refreshToken={trashVersion}
            onOpenLead={(lead) => setBoardLead(lead)}
            onChanged={() => { setTrashVersion((value) => value + 1); void load(true); }}
            onLeadsRefreshed={(rows) => {
              // Карточка с доски — это снимок строки на момент клика. Без этой
              // пересборки после смены качества лида в ней остаются старая метка
              // Meta и старая ревизия, и второе изменение подряд сервер отклоняет
              // как «сделку изменили в другой вкладке».
              setBoardLead((current) => (current ? rows.find((row) => row.id === current.id) || current : current));
            }}
          />
          {boardLead ? (
            <AdminOverlay><div className="admin-drawer-portal">
              <div className="admin-drawer-backdrop" onClick={closeDeal} />
              <aside ref={drawerRef} tabIndex={-1} className="admin-drawer-container crm-board-detail" role="dialog" aria-modal="true" aria-label="Карточка сделки">
                <div className="admin-drawer-header crm-board-detail__head">
                  <div className="admin-drawer-header__title">
                    <span className={`admin-priority-dot is-${boardLead.priority}`} />
                    <strong>{boardLead.name?.trim() || 'Сделка без имени'}</strong>
                    {boardLead.deal_value ? (
                      <span className="admin-crm-lead__deal-badge">
                        {formatDealValue(boardLead.deal_value, boardLead.deal_currency)}
                      </span>
                    ) : null}
                    <span className="admin-score">{boardLead.lead_score || 0}</span>
                  </div>
                  <button
                    type="button"
                    className="admin-button admin-button--quiet admin-drawer-close"
                    onClick={closeDeal}
                    title="Закрыть панель (Escape)"
                    aria-label="Закрыть панель"
                  >
                    <X aria-hidden="true" />
                  </button>
                </div>
                <div className="admin-drawer-body">
                  <LeadDetail
                    key={boardLead.id}
                    lead={boardLead}
                    password={password}
                    editingReady={editingReady}
                    onOpenClients={onOpenClients}
                    onChanged={() => { setTrashVersion((value) => value + 1); void load(true); }}
                  />
                </div>
              </aside>
            </div></AdminOverlay>
          ) : null}
        </>
      ) : null}

      {view === 'list' ? (
      <>
      <div className="admin-crm-toolbar admin-panel">
        <label className="admin-crm-search"><Search aria-hidden="true" /><input id="admin-crm-search" name="crmSearch" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Имя, контакт, услуга, заметка или тег" aria-label="Поиск по CRM" /></label>
        <AdminSelect ariaLabel="Этап сделки" value={stage} options={[{ value: 'all', label: 'Все этапы' }, ...PIPELINE_STAGES]} onValueChange={setStage} />
        <AdminSelect ariaLabel="Приоритет" value={priority} options={[{ value: 'all', label: 'Все приоритеты' }, ...PRIORITIES]} onValueChange={setPriority} />
        <AdminSelect ariaLabel="Следующее действие" value={due} options={[{ value: 'all', label: 'Любой срок' }, { value: 'overdue', label: 'Просрочено' }, { value: 'today', label: 'Сегодня' }, { value: 'upcoming', label: 'Запланировано' }, { value: 'none', label: 'Без следующего шага' }]} onValueChange={setDue} />
        <AdminSelect ariaLabel="Сортировка" value={sort} options={[{ value: 'recent', label: 'Сначала новые' }, { value: 'next_action', label: 'По следующему действию' }, { value: 'priority', label: 'По приоритету' }, { value: 'score', label: 'По оценке лида' }, { value: 'value', label: 'По сумме сделки' }, { value: 'oldest', label: 'Сначала старые' }]} onValueChange={setSort} />
        <button
          type="button"
          className="admin-button admin-button--quiet"
          onClick={() => exportLeadsToCsv(checkedIds.length ? leads.filter((item) => checkedIds.includes(item.id)) : leads)}
          disabled={!leads.length}
          title="Выгрузить заявки в CSV (UTF-8 BOM ;)"
        >
          <Download aria-hidden="true" /> CSV
        </button>
      </div>

      <div className="admin-crm-chips" role="group" aria-label="Быстрые пресеты фильтрации">
        <button
          type="button"
          className={`admin-crm-chip ${due === 'overdue' ? 'is-active is-danger' : ''}`}
          onClick={() => setDue(due === 'overdue' ? 'all' : 'overdue')}
          aria-pressed={due === 'overdue'}
        >
          <Clock3 className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Просроченные</span>
          {summary?.reminders?.overdue ? <em className="admin-crm-chip__badge">{summary.reminders.overdue}</em> : null}
        </button>
        <button
          type="button"
          className={`admin-crm-chip ${due === 'none' ? 'is-active is-warning' : ''}`}
          onClick={() => setDue(due === 'none' ? 'all' : 'none')}
          aria-pressed={due === 'none'}
        >
          <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Без шага</span>
          {summary?.reminders?.without_next_action ? <em className="admin-crm-chip__badge">{summary.reminders.without_next_action}</em> : null}
        </button>
        <button
          type="button"
          className={`admin-crm-chip ${stage === 'won' ? 'is-active is-success' : ''}`}
          onClick={() => setStage(stage === 'won' ? 'all' : 'won')}
          aria-pressed={stage === 'won'}
        >
          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Выигранные</span>
          {summary?.stages?.won ? <em className="admin-crm-chip__badge">{summary.stages.won}</em> : null}
        </button>
        <button
          type="button"
          className={`admin-crm-chip ${priority === 'high' ? 'is-active is-primary' : ''}`}
          onClick={() => setPriority(priority === 'high' ? 'all' : 'high')}
          aria-pressed={priority === 'high'}
        >
          <Flame className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Высокий приоритет</span>
          {summary?.priorities?.high ? <em className="admin-crm-chip__badge">{summary.priorities.high}</em> : null}
        </button>
        {(query || stage !== 'all' || priority !== 'all' || due !== 'all' || sort !== 'recent') && (
          <button
            type="button"
            className="admin-crm-chip admin-crm-chip--reset"
            onClick={() => {
              setQuery('');
              setStage('all');
              setPriority('all');
              setDue('all');
              setSort('recent');
            }}
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Сбросить фильтры</span>
          </button>
        )}
      </div>

      <div className="admin-crm-layout">
        <aside className="admin-crm-list admin-panel" aria-label="Список сделок">
          <div className="admin-crm-list__header">
            {leads.length ? (
              <label className="admin-crm-list__selectall" title="Выбрать все заявки на странице">
                <input
                  id="admin-crm-select-all"
                  name="crmSelectAll"
                  checked={allOnPageChecked}
                  type="checkbox"
                  ref={(node) => { if (node) node.indeterminate = someOnPageChecked; }}
                  aria-label="Выбрать все заявки на странице"
                  disabled={bulkBusy}
                  onChange={(event) => setCheckedIds(event.target.checked ? leads.map((item) => item.id) : [])}
                />
              </label>
            ) : null}
            <strong>{withPlural(total, ['сделка', 'сделки', 'сделок'])}</strong>
            <span>{pageStart}–{pageEnd}</span>
            <div className="admin-crm-fields-wrap" ref={fieldsMenuRef}>
              <button
                type="button"
                className={`admin-button admin-button--quiet admin-crm-fields-btn${fieldsMenuOpen ? ' is-active' : ''}`}
                onClick={() => setFieldsMenuOpen((v) => !v)}
                title="Настроить отображение полей карточки"
                aria-expanded={fieldsMenuOpen}
              >
                <SlidersHorizontal aria-hidden="true" />
                <span className="admin-crm-fields-btn__label">Поля</span>
              </button>
              {fieldsMenuOpen && (
                <div className="admin-crm-fields-popover" role="dialog" aria-label="Поля карточки">
                  <div className="admin-crm-fields-popover__title">Отображать в карточке</div>
                  <label className="admin-crm-fields-popover__item">
                    <input
                      name="cardFieldDealValue"
                      type="checkbox"
                      checked={cardFields.dealValue}
                      onChange={() => toggleCardField('dealValue')}
                    />
                    <span>Сумма сделки</span>
                  </label>
                  <label className="admin-crm-fields-popover__item">
                    <input
                      name="cardFieldService"
                      type="checkbox"
                      checked={cardFields.service}
                      onChange={() => toggleCardField('service')}
                    />
                    <span>Услуга / запрос</span>
                  </label>
                  <label className="admin-crm-fields-popover__item">
                    <input
                      name="cardFieldContact"
                      type="checkbox"
                      checked={cardFields.contact}
                      onChange={() => toggleCardField('contact')}
                    />
                    <span>Прямой контакт</span>
                  </label>
                  <label className="admin-crm-fields-popover__item">
                    <input
                      name="cardFieldCreatedAt"
                      type="checkbox"
                      checked={cardFields.createdAt}
                      onChange={() => toggleCardField('createdAt')}
                    />
                    <span>Дата создания</span>
                  </label>
                  <label className="admin-crm-fields-popover__item">
                    <input
                      name="cardFieldUtm"
                      type="checkbox"
                      checked={cardFields.utm}
                      onChange={() => toggleCardField('utm')}
                    />
                    <span>Рекламный источник (UTM)</span>
                  </label>
                  <label className="admin-crm-fields-popover__item">
                    <input
                      name="cardFieldMetaStatus"
                      type="checkbox"
                      checked={cardFields.metaStatus}
                      onChange={() => toggleCardField('metaStatus')}
                    />
                    <span>Статус Meta CAPI</span>
                  </label>
                  <label className="admin-crm-fields-popover__item">
                    <input
                      name="cardFieldTags"
                      type="checkbox"
                      checked={cardFields.tags}
                      onChange={() => toggleCardField('tags')}
                    />
                    <span>CRM-теги</span>
                  </label>
                </div>
              )}
            </div>
          </div>
          <div className="admin-crm-list__items">
            {leads.length ? leads.map((lead) => {
              const overdue = isOpenStage(lead.pipeline_stage) && isOverdue(lead.next_action_at);
              const checked = checkedIds.includes(lead.id);
              return <div className="admin-crm-lead-row" key={lead.id}>
                <label className="admin-crm-lead__check" title="Выбрать для действий">
                  <input
                    name="crmLeadId"
                    type="checkbox"
                    aria-label={`Выбрать заявку №${lead.id} · ${lead.name || 'Без имени'}`}
                    checked={checked}
                    onChange={(event) => setCheckedIds((current) => event.target.checked
                      ? [...current, lead.id]
                      : current.filter((id) => id !== lead.id))}
                  />
                </label>
                <div className="admin-crm-lead-card-wrap">
                  <button type="button" className="admin-crm-lead" aria-current={selectedId === lead.id ? 'true' : undefined} onClick={() => beforeLeaving(() => setSelectedId(lead.id))}>
                  <div className="admin-crm-lead__top">
                    <span className={`admin-priority-dot is-${lead.priority}`} title={`Приоритет: ${priorityLabel(lead.priority)}`} />
                    <strong title={lead.name || undefined}>{lead.name || 'Без имени'}</strong>
                    {cardFields.createdAt && lead.created_at && (
                      <span className="admin-crm-lead__date" title={`Заявка от ${formatDate(lead.created_at)}`}>
                        {formatDateShort(lead.created_at)}
                      </span>
                    )}
                    <ChevronRight aria-hidden="true" />
                  </div>
                  <div className="admin-crm-lead__deal">
                    <PipelineStepper stage={lead.pipeline_stage} />
                    {cardFields.dealValue && lead.deal_value ? (
                      <span className="admin-crm-lead__deal-badge" title="Сумма сделки">
                        {formatDealValue(lead.deal_value, lead.deal_currency)}
                      </span>
                    ) : null}
                    <span className="admin-score" title={`Оценка: ${lead.lead_score || 0}`}>{lead.lead_score || 0}</span>
                    <LeadCountryBadge country={lead.country} />
                  </div>
                  {cardFields.service && (lead.service || lead.message) ? (
                    <p className="admin-crm-lead__service" title={lead.service || undefined}>{lead.service || lead.message}</p>
                  ) : null}
                  {cardFields.contact && (lead.phone || lead.telegram_username || lead.email) ? (
                    <p className="admin-crm-lead__contact">
                      {lead.phone || (lead.telegram_username ? `@${lead.telegram_username}` : lead.email)}
                    </p>
                  ) : null}
                  <div className="admin-crm-lead__states">
                    <span>{stageLabel(lead.pipeline_stage)}</span>
                    {overdue ? <span className="is-overdue">Просрочено</span> : lead.next_action_at ? <span>{formatDate(lead.next_action_at)}</span> : isOpenStage(lead.pipeline_stage) ? <span>Нет следующего шага</span> : null}
                    {(() => {
                      const stale = isDealStale(lead.pipeline_stage, lead.last_submitted_at || lead.created_at, lead.next_action_at);
                      return stale.isStale ? (
                        <span className="is-stale" title={`Сделка без движения ${stale.days} дн.`}>
                          Зависла {stale.days}д
                        </span>
                      ) : null;
                    })()}
                    {cardFields.utm && lead.utm_source ? (
                      <span className="admin-crm-lead__utm" title={`UTM: ${lead.utm_source}`}>
                        {lead.utm_source}
                      </span>
                    ) : null}
                    {cardFields.metaStatus && lead.quality_meta_status ? (
                      <span className={`admin-crm-lead__capi is-${lead.quality_meta_status}`} title={`Meta CAPI: ${lead.quality_meta_status}`}>
                        CAPI: {lead.quality_meta_status}
                      </span>
                    ) : null}
                    {Number(lead.open_tasks_count || 0) ? <span>{withPlural(Number(lead.open_tasks_count), ['задача', 'задачи', 'задач'])}</span> : null}
                  </div>
                  {cardFields.tags && lead.crm_tags?.length ? (
                    <div className="admin-tag-list">
                      {lead.crm_tags.slice(0, 3).map((item) => (
                        <span key={item.slug || item.name} style={{ '--tag-color': item.color || '#8b5cf6' } as CSSProperties}>
                          {item.name}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </button>
                {cardFields.contact && (lead.phone || lead.telegram_username) ? (
                  <div className="admin-crm-lead__quick-actions admin-crm-lead__quick-bar" role="group" aria-label={`Связаться · ${lead.name || 'Без имени'}`}>
                    {lead.phone ? (
                      <>
                        <a
                          href={`tel:${lead.phone}`}
                          className="admin-crm-quick-btn admin-crm-quick-btn--call"
                          title={`Позвонить ${lead.phone}`}
                          aria-label={`Позвонить ${lead.phone}`}
                        >
                          <Phone className="w-3.5 h-3.5" aria-hidden="true" />
                        </a>
                        <a
                          href={`https://wa.me/${formatWhatsAppPhone(lead.phone)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="admin-crm-quick-btn admin-crm-quick-btn--wa"
                          title="Написать в WhatsApp"
                          aria-label="Написать в WhatsApp"
                        >
                          <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
                        </a>
                      </>
                    ) : null}
                    {lead.telegram_username ? (
                      <a
                        href={`https://t.me/${lead.telegram_username.replace(/^@/, '')}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="admin-crm-quick-btn admin-crm-quick-btn--tg"
                        title={`Написать @${lead.telegram_username.replace(/^@/, '')}`}
                        aria-label={`Написать в Telegram @${lead.telegram_username.replace(/^@/, '')}`}
                      >
                        <Send className="w-3.5 h-3.5" aria-hidden="true" />
                      </a>
                    ) : null}
                  </div>
                ) : null}
                <div className="admin-crm-mobile-actions" onClick={(e) => e.stopPropagation()}>
                  <div className="admin-crm-mobile-actions__row">
                    {lead.phone ? (
                      <>
                        <a
                          href={`tel:${lead.phone}`}
                          className="admin-crm-mobile-btn admin-crm-mobile-btn--call"
                          title={`Позвонить ${lead.phone}`}
                          aria-label={`Позвонить ${lead.phone}`}
                        >
                          <Phone className="w-4 h-4" aria-hidden="true" />
                          <span>Звонок</span>
                        </a>
                        <a
                          href={`https://wa.me/${formatWhatsAppPhone(lead.phone)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="admin-crm-mobile-btn admin-crm-mobile-btn--wa"
                          title="Написать в WhatsApp"
                          aria-label="Написать в WhatsApp"
                        >
                          <MessageCircle className="w-4 h-4" aria-hidden="true" />
                          <span>WhatsApp</span>
                        </a>
                      </>
                    ) : null}
                    {lead.telegram_username ? (
                      <a
                        href={`https://t.me/${lead.telegram_username.replace(/^@/, '')}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="admin-crm-mobile-btn admin-crm-mobile-btn--tg"
                        title={`Telegram @${lead.telegram_username.replace(/^@/, '')}`}
                        aria-label={`Написать в Telegram @${lead.telegram_username.replace(/^@/, '')}`}
                      >
                        <Send className="w-4 h-4" aria-hidden="true" />
                        <span>Telegram</span>
                      </a>
                    ) : null}
                  </div>
                  <div className="admin-crm-mobile-actions__row">
                    {(() => {
                      const next = getNextPipelineStage(lead.pipeline_stage);
                      if (next) {
                        return (
                          <button
                            type="button"
                            className="admin-crm-mobile-btn admin-crm-mobile-btn--stage"
                            disabled={quickActionBusy || !editingReady}
                            onClick={(e) => void quickAdvanceStage(lead, e)}
                            title={`Перевести на этап «${stageLabel(next)}»`}
                          >
                            <span>{stageLabel(next)}</span>
                            <ChevronRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                          </button>
                        );
                      }
                      if (lead.pipeline_stage === 'won') {
                        return (
                          <span className="admin-crm-mobile-btn admin-crm-mobile-btn--stage opacity-75 cursor-default">
                            <Check className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                            <span>Выиграна</span>
                          </span>
                        );
                      }
                      return (
                        <button
                          type="button"
                          className="admin-crm-mobile-btn admin-crm-mobile-btn--stage"
                          disabled={quickActionBusy || !editingReady}
                          onClick={(e) => void quickAdvanceStage(lead, e)}
                          title="Вернуть в новые"
                        >
                          <span>Вернуть в новые</span>
                        </button>
                      );
                    })()}
                    <button
                      type="button"
                      className={`admin-crm-mobile-btn admin-crm-mobile-btn--quality ${lead.quality === 'target' ? 'is-target' : lead.quality === 'nontarget' ? 'is-nontarget' : ''}`}
                      disabled={quickActionBusy || !editingReady || lead.quality_meta_processing === true}
                      onClick={(e) => void quickToggleQuality(lead, e)}
                      title={lead.quality === 'target' ? 'Целевой (нажмите для смены)' : lead.quality === 'nontarget' ? 'Нецелевой (нажмите для смены)' : 'Оценить лид'}
                    >
                      {lead.quality === 'target' ? (
                        <><CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" /><span>Целевой</span></>
                      ) : lead.quality === 'nontarget' ? (
                        <><Target className="w-3.5 h-3.5 text-rose-400 shrink-0" aria-hidden="true" /><span>Нецелевой</span></>
                      ) : (
                        <><Target className="w-3.5 h-3.5 text-zinc-400 shrink-0" aria-hidden="true" /><span>Оценить</span></>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </div>;
            }) : <div className="admin-empty"><div><strong>Ничего не найдено</strong><p>Измените поиск или фильтры.</p></div></div>}
          </div>
          {total > CRM_PAGE_SIZE ? <nav className="admin-crm-pagination" aria-label="Страницы списка сделок"><button className="admin-button admin-button--quiet" type="button" disabled={loading || !hasPreviousPage} onClick={() => setOffset((value) => Math.max(0, value - CRM_PAGE_SIZE))}>Назад</button><span>{pageStart}–{pageEnd} из {total}</span><button className="admin-button admin-button--quiet" type="button" disabled={loading || !hasNextPage} onClick={() => setOffset((value) => value + CRM_PAGE_SIZE)}>Далее</button></nav> : null}
        </aside>
        <div className="admin-crm-detail-slot">{selected ? <LeadDetail key={selected.id} lead={selected} password={password} onChanged={() => { setTrashVersion((value) => value + 1); void load(true); }} editingReady={editingReady} onOpenClients={onOpenClients} /> : <div className="admin-empty"><div><strong>Выберите сделку</strong><p>Карточка откроется здесь.</p></div></div>}</div>
      </div>
        {checkedIds.length ? (
          <AdminOverlay><div className="admin-floating-bulk admin-crm-list__bulk" role="status" aria-label="Массовые действия над выбранными сделками">
            <div className="admin-floating-bulk__info">
              <span className="admin-floating-bulk__count">{checkedIds.length}</span>
              <span className="admin-floating-bulk__text">
                {withPlural(checkedIds.length, ['сделка выбрана', 'сделки выбрано', 'сделок выбрано'])}
              </span>
            </div>
            <div className="admin-floating-bulk__actions">
              <button
                type="button"
                className="admin-button admin-button--quiet"
                onClick={() => exportLeadsToCsv(leads.filter((item) => checkedIds.includes(item.id)))}
                disabled={bulkBusy}
                title="Экспорт выбранных в CSV"
              >
                <Download aria-hidden="true" /> CSV
              </button>
              <AdminSelect
                ariaLabel="Сменить этап для выбранных"
                value="default"
                disabled={bulkBusy || quickActionBusy || !editingReady}
                options={[{ value: 'default', label: 'Сменить этап…' }, ...PIPELINE_STAGES]}
                onValueChange={(val) => {
                  if (val !== 'default') void bulkUpdateStage(val as PipelineStage);
                }}
              />
              <button
                className="admin-button admin-button--danger"
                type="button"
                disabled={bulkBusy}
                onClick={async () => {
                  const confirmed = await confirmAsk({
                    title: `Убрать в корзину ${checkedIds.length} заявок?`,
                    description: 'Они пропадут из списка и статистики. Восстановить можно в разделе «Корзина».',
                    confirmLabel: 'В корзину',
                    tone: 'danger',
                  });
                  if (!confirmed) return;
                  setBulkBusy(true);
                  setError('');
                  callTrashApi(password, { action: 'delete', ids: checkedIds })
                    .then(() => {
                      setCheckedIds([]);
                      setTrashVersion((value) => value + 1);
                      return load(true);
                    })
                    .catch((bulkError) => setError(bulkError instanceof Error ? bulkError.message : 'Не удалось убрать заявки'))
                    .finally(() => setBulkBusy(false));
                }}
              >
                <Trash2 aria-hidden="true" /> В корзину
              </button>
              <button
                className="admin-button admin-button--quiet admin-floating-bulk__dismiss"
                type="button"
                onClick={() => setCheckedIds([])}
                disabled={bulkBusy}
                title="Снять выбор (Escape)"
              >
                Снять (Esc)
              </button>
            </div>
          </div></AdminOverlay>
        ) : null}

      {facets?.services?.length ? <p className="admin-meta">Источники в текущей базе: {facets.services.slice(0, 5).map((item) => `${item.value} · ${item.count}`).join(', ')}</p> : null}
      </>
      ) : null}
    </div>
  );
}
