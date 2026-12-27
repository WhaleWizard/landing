import RemoveCrmRecord from './workspace/RemoveCrmRecord';
import { useWorkspaceGuard, useWorkspaceNavigation } from './workspace/useWorkspaceGuard';
import { WorkspaceClient } from './AdminWorkspace';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, ArrowRight, ArrowUpRight, LayoutGrid, List, CalendarClock, CircleAlert, CircleDollarSign, ClipboardCheck, ExternalLink, FileText, KeyRound,
  NotebookPen, Pencil, Plus, RefreshCw, Save, Trash2, Upload, UserPlus, Users, X, Briefcase,
} from 'lucide-react';
import { AdminDecimalInput, AdminSelect } from './AdminUI';
import { AdminBlank, AdminDetailSkeleton, AdminSectionSkeleton, confirmAsk, notify } from './AdminFeedback';
import { toIsoDate } from './plannerModel';
import { CountUpValue } from './AttributionCharts';
import CaseBuilderDialog from './CaseBuilderDialog';
import type { CaseDataDraft } from './caseFromClient';
import ClientLaunchpad from './ClientLaunchpad';
import { MonthlyResultsFields } from './MonthlyResultsFields';
import '../../../styles/admin-client-details.css';

/**
 * Клиенты — то, что начинается после выигранной сделки.
 *
 * CRM доводит человека до «Выиграно» и заканчивается, а работа с абонентом
 * только начинается: договор, отчёт каждый месяц, доступы, продление. Здесь
 * всё это в одном месте, и раздел сам говорит, за кого пора взяться.
 */

type ClientStatus = 'active' | 'paused' | 'finished';
type DetailSection = 'profile' | 'contract' | 'scope' | 'reports' | 'access' | 'notes' | 'checklist';
type AccessStatus = 'waiting' | 'granted' | 'revoked';
type Health = 'ok' | 'attention' | 'critical';

interface Service {
  name: string;
  status: 'active' | 'paused';
  since: string;
}

interface Client {
  id: number;
  lead_id: number | null;
  name: string;
  company: string;
  status: ClientStatus;
  started_at: string;
  paused_until: string | null;
  finished_at: string | null;
  finish_reason: string;
  contact_method: string;
  contact_value: string;
  timezone_offset: number | null;
  services: Service[];
  retainer_amount: number;
  retainer_currency: string;
  billing_day: number | null;
  contract_number: string;
  contract_signed_at: string | null;
  contract_ends_at: string | null;
  contract_auto_renew: number;
  contract_file_url: string;
  scope_included: string;
  scope_excluded: string;
  next_touch_at: string | null;
  next_touch_text: string;
  media_folder: string;
  lastReportMonth?: string | null;
  health?: Health;
  healthReasons?: string[];
  relationship_type?: string;
  workspaceSummary?: {titles:string[];recurring:Array<{currency:string;amount:number}>}|null;
  /** Версия карточки: сохранение пишется только поверх неё (DA-50). */
  updated_at?: string;
}

interface ClientMonth {
  client_id: number;
  month: string;
  report_sent_at: string | null;
  report_url: string;
  spend: number | null;
  spend_currency: string;
  leads: number | null;
  sales: number | null;
  revenue: number | null;
  note: string;
  /** Версия строки месяца (DA-59). */
  updated_at?: string;
}

interface AccessItem {
  id: number;
  client_id: number;
  name: string;
  status: AccessStatus;
  note: string;
  changed_at: string;
}

interface ClientNote {
  id: number;
  client_id: number;
  body: string;
  pinned: number;
  created_at: string;
}

interface Summary {
  recurring: Array<{ currency: string; amount: number }>;
  activeCount: number;
  withoutRetainer?: number;
  totalCount: number;
  needAttention: number;
  averageLifetimeDays: number;
}

// Часовой пояс клиента выбирается списком с городами, а не числом «часов от UTC» (CL-38).
// Значение — смещение в минутах к востоку от Гринвича, как хранит сервер.
const TIMEZONE_CITIES: Record<number, string> = {
  [-480]: 'Лос-Анджелес', [-360]: 'Мехико', [-300]: 'Нью-Йорк, Торонто', [-180]: 'Сан-Паулу, Буэнос-Айрес',
  0: 'Лондон, Лиссабон', 60: 'Берлин, Варшава, Прага', 120: 'Киев, Кишинёв, Кипр, Израиль',
  180: 'Москва, Минск, Стамбул', 240: 'Дубай, Баку, Тбилиси, Ереван', 270: 'Кабул',
  300: 'Ташкент, Самарканд, Екатеринбург', 330: 'Индия', 345: 'Непал',
  360: 'Бишкек, Омск', 420: 'Новосибирск, Бангкок', 480: 'Сингапур, Пекин, Иркутск',
  540: 'Токио, Сеул, Якутск', 600: 'Владивосток, Сидней', 720: 'Камчатка, Окленд',
};

function timezoneLabel(minutes: number): string {
  const sign = minutes < 0 ? '−' : '+';
  const abs = Math.abs(minutes);
  const offset = `UTC${sign}${Math.floor(abs / 60)}${abs % 60 ? `:${String(abs % 60).padStart(2, '0')}` : ''}`;
  return TIMEZONE_CITIES[minutes] ? `${offset} — ${TIMEZONE_CITIES[minutes]}` : offset;
}

const TIMEZONE_NONE = 'none';

function timezoneOptions(current: number | null): Array<{ value: string; label: string }> {
  const minutes = new Set<number>([...Array.from({ length: 27 }, (_, index) => (index - 12) * 60), 270, 330, 345]);
  if (current !== null) minutes.add(current);
  return [
    { value: TIMEZONE_NONE, label: 'Не указан' },
    ...[...minutes].sort((a, b) => a - b).map((value) => ({ value: String(value), label: timezoneLabel(value) })),
  ];
}

const STATUS_OPTIONS = [
  { value: 'active', label: 'Активен' },
  { value: 'paused', label: 'На паузе' },
  { value: 'finished', label: 'Завершён' },
];

const ACCESS_OPTIONS = [
  { value: 'waiting', label: 'Ждём' },
  { value: 'granted', label: 'Выдан' },
  { value: 'revoked', label: 'Отозван' },
];

// Типовой набор доступов таргетолога: чтобы не набирать руками каждый раз.
const ACCESS_PRESET = [
  'Рекламный кабинет Meta',
  'Business Manager',
  'Google Ads',
  'Google Analytics 4',
  'Пиксель / CAPI',
  'Домен и DNS',
  'CRM клиента',
];

function formatMoney(amount: number, currency: string): string {
  return `${Math.round(amount).toLocaleString('ru-RU')} ${currency}`;
}

function reportReason(reason: string): string {
  return reason.replace(/^Отчёт за (\d{4}-\d{2}) не отправлен/, (_, month: string) => `Не отправлен отчёт за ${formatMonth(month)}`).replace(/^Следующее касание просрочено/, 'Связь с клиентом просрочена');
}

function reasonSection(reason: string): DetailSection | 'projects' | undefined {
  if (/^Отчёт за \d{4}-\d{2} не отправлен:/.test(reason)) return 'projects';
  if (/^(Отчёт за |Цена лида )/.test(reason)) return 'reports';
  if (reason.startsWith('Договор ')) return 'contract';
  if (reason.startsWith('Следующее касание ')) return 'scope';
  if (reason.startsWith('Пауза ')) return 'profile';
}

function formatMonth(month: string): string {
  const [year, monthPart] = month.split('-').map(Number);
  if (!year || !monthPart) return month;
  return new Date(Date.UTC(year, monthPart - 1, 1))
    .toLocaleDateString('ru-RU', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** Текущий месяц по календарю владельца: по Гринвичу до пяти утра первого числа это ещё прошлый месяц. */
function currentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

/** Месяц на шаг раньше: «2026-01» → «2025-12». */
function previousMonth(month: string): string {
  const [year, monthPart] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, monthPart - 2, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * Первый месяц без строки, считая назад от текущего: клиента начали вести
 * в октябре, октябрь уже заведён — форма предложит сентябрь, а не откроет
 * октябрь на правку. Иначе прошлые месяцы было бы не завести до ноября.
 */
function firstFreeMonth(taken: ClientMonth[]): string {
  const used = new Set(taken.map((item) => item.month));
  let month = currentMonth();
  for (let step = 0; step < 240 && used.has(month); step += 1) month = previousMonth(month);
  return month;
}

/** Который час у клиента: одна строка, которая спасает от звонка в 7 утра. */
function clientLocalTime(offsetMinutes: number | null): string {
  if (offsetMinutes === null || offsetMinutes === undefined) return '';
  const local = new Date(Date.now() + offsetMinutes * 60_000);
  const hours = String(local.getUTCHours()).padStart(2, '0');
  const minutes = String(local.getUTCMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

function emptyClient(): Client {
  return {
    id: 0, lead_id: null, name: '', company: '', status: 'active',
    started_at: toIsoDate(new Date()),
    paused_until: null, finished_at: null, finish_reason: '',
    contact_method: 'Telegram', contact_value: '', timezone_offset: null,
    services: [], retainer_amount: 0, retainer_currency: 'USD', billing_day: null,
    contract_number: '', contract_signed_at: null, contract_ends_at: null,
    contract_auto_renew: 0, contract_file_url: '', scope_included: '', scope_excluded: '',
    next_touch_at: null, next_touch_text: '', media_folder: '',
  };
}

/** Сегодня по календарю браузера: отправленный отчёт не датируется будущим (DA-60). */
function localIsoDay(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

const CLIENT_VIEW_KEY = 'ww_admin_clients_view';
type ClientView = 'cards' | 'list';

function initialClientView(): ClientView {
  try {
    return localStorage.getItem(CLIENT_VIEW_KEY) === 'list' ? 'list' : 'cards';
  } catch {
    return 'cards';
  }
}

function clientNote(client: Client): string {
  const reason = client.healthReasons?.[0];
  if (reason) {
    const missing = /^Отчёт за (\d{4}-\d{2}) не отправлен/.exec(reason);
    if (missing) return `Нет отчёта за ${formatMonth(missing[1])}`;
    return reportReason(reason);
  }
  const shortDate = (iso: string) => iso.split('-').reverse().join('.');
  if (client.status !== 'active') {
    if (client.status === 'paused' && client.paused_until) return `Пауза до ${shortDate(client.paused_until)}`;
    if (client.finished_at) return client.started_at
      ? `${shortDate(client.started_at)} — ${shortDate(client.finished_at)}`
      : `Завершён ${shortDate(client.finished_at)}`;
    return client.started_at ? `Начало работы ${shortDate(client.started_at)}` : '';
  }
  if (client.workspaceSummary) return 'Отчёты в проектах';
  if (client.lastReportMonth) return `Отчёт за ${formatMonth(client.lastReportMonth)}`;
  if (client.relationship_type === 'one_off') return client.started_at ? `Клиент с ${shortDate(client.started_at)}` : '';
  return 'Отчётов пока нет';
}

function ClientEntry({ client, onOpen, onNavigate }: {
  client: Client;
  onOpen: (id: number) => void;
  onNavigate?: (target: import('../../../../shared/admin-workspace').WorkspaceTarget) => void;
}) {
  const { name, company, status, workspaceSummary, healthReasons = [] } = client;
  const oneOff = client.relationship_type === 'one_off';
  const work = workspaceSummary?.titles.length
    ? workspaceSummary.titles.join(' · ')
    : client.services.map(service => service.name).join(', ');
  const subtitle = [company && company !== name && company !== work && company, work]
    .filter(Boolean).join(' · ') || (oneOff ? 'Разовые услуги' : 'Услуги не указаны');
  const rates = workspaceSummary
    ? workspaceSummary.recurring.map(item => formatMoney(item.amount, item.currency))
    : !oneOff && client.retainer_amount > 0 ? [formatMoney(client.retainer_amount, client.retainer_currency)] : [];
  const reasons = healthReasons.map(reportReason);
  const note = clientNote(client);
  const NoteIcon = reasons.length ? CircleAlert : status !== 'active' ? CalendarClock : FileText;
  const words = name.match(/[\p{L}\p{N}]+/gu) || [];
  const initials = words.slice(0, 2).map(word => Array.from(word)[0]).join('').toUpperCase();

  return (
    <li className="orbit-client">
      <button type="button" className="orbit-client__open" onClick={() => onOpen(client.id)}>
        <span className="orbit-client__identity">
          <span className="orbit-client__avatar" aria-hidden="true">{initials || <Users />}</span>
          <span className="orbit-client__title">
            <strong title={name}>{name}</strong>
            <span title={subtitle}>{subtitle}</span>
          </span>
          <ArrowUpRight className="orbit-client__arrow" aria-hidden="true" />
        </span>
        <span className={`orbit-client__status is-${status}`}>
          {STATUS_OPTIONS.find(option => option.value === status)?.label}
        </span>
        {rates.length > 0 && (
          <span className="orbit-client__rate" title={`${rates.join(' · ')} в месяц`}>
            <span className="orbit-client__amounts">
              {rates.slice(0, 2).map(rate => <strong key={rate}>{rate}</strong>)}
              {rates.length > 2 && <span>Ещё валют — {rates.length - 2}</span>}
            </span>
            <span>/ мес.</span>
          </span>
        )}
        {note && (
          <span className={`orbit-client__note is-${client.health || 'ok'}`} title={reasons.join(' · ') || note}>
            <NoteIcon aria-hidden="true" />
            <span>{note}</span>
            {reasons.length > 1 && <b>+{reasons.length - 1}</b>}
          </span>
        )}
      </button>
      {onNavigate && (
        <div className="orbit-client__links">
          <button type="button" aria-label={`Проекты · ${name}`} onClick={() => onNavigate({ section: 'projects', clientId: client.id, returnTo: { section: 'clients' } })}>
            <Briefcase aria-hidden="true" />Проекты
          </button>
          <button type="button" aria-label={`Счета · ${name}`} onClick={() => onNavigate({ section: 'finance', clientId: client.id, tab: 'all', returnTo: { section: 'clients' } })}>
            <CircleDollarSign aria-hidden="true" />Счета
          </button>
        </div>
      )}
    </li>
  );
}

export default function AdminClients({ password, onOpenLead, onCreateCase, target, onNavigate, onRegisterLeaveGuard }: {
  password: string;
  target?: import('../../../../shared/admin-workspace').WorkspaceTarget;
  onNavigate?: (target: import('../../../../shared/admin-workspace').WorkspaceTarget) => void;
  onRegisterLeaveGuard?: (guard: (() => Promise<boolean>) | null) => void;
  onOpenLead?: (leadId: number) => void;
  onCreateCase?: (payload: { caseData: CaseDataDraft; outline: string; title: string }) => Promise<boolean>;
}) {
  const beforeNavigate=useWorkspaceNavigation(onRegisterLeaveGuard);
  const [clients, setClients] = useState<Client[]>([]);
  const [connectedWorkspace, setConnectedWorkspace] = useState(false);
  const [workspaceOverview, setWorkspaceOverview] = useState(true);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const listRequest = useRef(0);
  const currentPassword = useRef(password);
  currentPassword.current = password;
  const [migration, setMigration] = useState('');
  const [filter, setFilter] = useState<'all' | ClientStatus | 'attention'>('all');
  const [view, setView] = useState<ClientView>(initialClientView);

  function chooseView(next: ClientView) {
    setView(next);
    try {
      localStorage.setItem(CLIENT_VIEW_KEY, next);
    } catch {
      // В приватном окне вид всё равно меняется до выхода из раздела.
    }
  }

  const [caseBuilderOpen, setCaseBuilderOpen] = useState(false);
  // «Собрать кейс» из обзора: окно открывается, когда полная карточка
  // догрузила помесячные цифры (FX-02).
  const [caseBuilderPending, setCaseBuilderPending] = useState(false);
  const [selectedId, setSelectedClient] = useState<number | null>(null);
  const [detailSection, setDetailSection] = useState<DetailSection>('profile');
  const detailSwitch = useRef<HTMLDivElement>(null);
  const activeClient = useRef<number | null>(null);
  const clientRequest = useRef(0);
  const detailRefresh = useRef(0);
  const [draft, setDraft] = useState<Client | null>(null);
  const [savedDraft, setSavedDraft] = useState<Client | null>(null);
  const [months, setMonths] = useState<ClientMonth[]>([]);
  const [hasProjectResults, setHasProjectResults] = useState(false);
  const [workspaceMonths, setWorkspaceMonths] = useState<ClientMonth[]>([]);
  const [access, setAccess] = useState<AccessItem[]>([]);
  const [notes, setNotes] = useState<ClientNote[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  useEffect(() => {
    if (!caseBuilderPending || workspaceOverview || detailLoading) return;
    setCaseBuilderPending(false);
    setCaseBuilderOpen(true);
  }, [caseBuilderPending, detailLoading, workspaceOverview]);
  const [saving, setSaving] = useState(false);
  const savePending = useRef(false);
  const [noteDraft, setNoteDraft] = useState('');
  const [accessDraft, setAccessDraft] = useState('');
  const [monthDraft, setMonthDraft] = useState<ClientMonth | null>(null);
  const currentMonthDraft = useRef(monthDraft);
  currentMonthDraft.current = monthDraft;
  const pendingDetails = useRef(new Set<string>());
  // Месяц строки, которую сейчас правят; null — новая строка. Сервер хранит
  // месяцы по ключу (клиент, месяц), поэтому смена месяца в правке давала бы
  // не перенос, а вторую строку с теми же цифрами.
  const [monthOrigin, setMonthOrigin] = useState<string | null>(null);
  const [presetBusy, setPresetBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const contractLinkRevision = useRef(0);
  const deletingClients = useRef(new Set<number>());
  const draftChanged = draft && Object.entries(draft).some(([key, value]) => (
    !['health', 'healthReasons', 'lastReportMonth'].includes(key)
    && JSON.stringify(value) !== JSON.stringify(savedDraft?.[key as keyof Client])
  ));
  useWorkspaceGuard(Boolean(draft && (draftChanged || monthDraft || noteDraft.trim() || accessDraft.trim())), onRegisterLeaveGuard);

  /**
   * Новые договоры принимает только закрытый API. Ранее сохранённые ссылки
   * не переносятся и не меняются автоматически.
   */
  const uploadContract = useCallback(async (file: File): Promise<string | null> => {
    setUploading(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const response = await fetch('/api/admin/contract-document', {
        method: 'POST',
        headers: { 'X-Admin-Password': password },
        credentials: 'same-origin',
        body: form,
      });
      const payload = await response.json().catch(() => null) as { url?: string; error?: string } | null;
      if (!response.ok || !payload?.url) throw new Error(payload?.error || `HTTP ${response.status}`);
      return payload.url;
    } catch (uploadError) {
      notify.error('Файл не загрузился', uploadError instanceof Error ? uploadError.message : undefined);
      return null;
    } finally {
      setUploading(false);
    }
  }, [password]);

  const request = useCallback(async (payload: Record<string, unknown>): Promise<Record<string, unknown> | null> => {
    // Смещение пояса — чтобы «работает с» и дата завершения ставились по
    // календарю владельца, как и в чтении списка.
    const response = await fetch(`/api/admin/clients?timezone_offset=${new Date().getTimezoneOffset()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Password': password },
      credentials: 'same-origin',
      body: JSON.stringify(payload),
    });
    const result = await response.json().catch(() => null) as Record<string, unknown> | null;
    if (!response.ok || !result?.success) {
      if (result?.migration) setMigration(String(result.migration));
      throw new Error(String(result?.error || `HTTP ${response.status}`));
    }
    return result;
  }, [password]);

  const load = useCallback(async () => {
    if (password !== currentPassword.current) return;
    const requestId = ++listRequest.current;
    setLoading(true);
    setError('');
    try {
      // Смещение часового пояса — чтобы светофор считал «после десятого числа»
      // и дни до конца договора по календарю владельца, а не по Гринвичу.
      const response = await fetch(`/api/admin/clients?timezone_offset=${new Date().getTimezoneOffset()}`, {
        headers: { 'X-Admin-Password': password },
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const payload = await response.json().catch(() => null) as {
        success?: boolean; error?: string; migration?: string; clients?: Client[]; summary?: Summary; connectedWorkspace?: boolean;
      } | null;
      if (requestId !== listRequest.current) return;
      if (!response.ok || !payload?.success) {
        setMigration(payload?.migration || '');
        throw new Error(payload?.error || `HTTP ${response.status}`);
      }
      setMigration('');
      setClients(payload.clients || []);
      setConnectedWorkspace(payload.connectedWorkspace === true);
      setSummary(payload.summary || null);
    } catch (loadError) {
      if (requestId === listRequest.current) setError(loadError instanceof Error ? loadError.message : 'Не удалось загрузить клиентов');
    } finally {
      if (requestId === listRequest.current) setLoading(false);
    }
  }, [password]);

  const invalidateList = useCallback(() => { listRequest.current++; }, []);
  useEffect(() => {
    void load();
    return invalidateList;
  }, [invalidateList, load]);

  const fetchDetails = useCallback(async (id: number) => {
    const response = await fetch(`/api/admin/clients?id=${id}&timezone_offset=${new Date().getTimezoneOffset()}`, {
      headers: { 'X-Admin-Password': password },
      credentials: 'same-origin',
      cache: 'no-store',
    });
    const payload = await response.json().catch(() => null) as {
      success?: boolean; error?: string; client?: Client; months?: ClientMonth[]; workspaceMonths?: ClientMonth[]; hasProjectResults?: boolean; access?: AccessItem[]; notes?: ClientNote[];
    } | null;
    if (!response.ok || !payload?.success || !payload.client) throw new Error(payload?.error || `HTTP ${response.status}`);
    return payload;
  }, [password]);

  const setSelectedId = useCallback((id: number | null) => {
    clientRequest.current++;
    activeClient.current = id;
    setDetailSection('profile');
    setSelectedClient(id);
    setDetailLoading(false);
  }, []);

  const openClient = useCallback(async (id: number) => {
    setSelectedId(id);
    const requestId = clientRequest.current;
    setWorkspaceOverview(true);
    setDraft(null);
    setSavedDraft(null);
    setCaseBuilderOpen(false);
    setMonthDraft(null);
    setMonthOrigin(null);
    setNoteDraft('');
    setAccessDraft('');
    setDetailLoading(true);
    try {
      const payload = await fetchDetails(id);
      if (requestId !== clientRequest.current) return;
      setDraft(payload.client as Client);
      setSavedDraft(payload.client as Client);
      setMonths(payload.months || []);
      setWorkspaceMonths(payload.workspaceMonths || payload.months || []);
      setHasProjectResults(payload.hasProjectResults === true);
      setAccess(payload.access || []);
      setNotes(payload.notes || []);
    } catch (openError) {
      if (requestId !== clientRequest.current) return;
      notify.error('Не удалось открыть карточку', openError instanceof Error ? openError.message : undefined);
      setSelectedId(null);
    } finally {
      if (requestId === clientRequest.current) setDetailLoading(false);
    }
  }, [fetchDetails, setSelectedId]);

  const targetClientId = target?.section === 'clients'
    ? target.clientId || (target.leadId ? clients.find((client) => client.lead_id === target.leadId)?.id : undefined)
    : undefined;
  useEffect(() => {
    if (targetClientId) void openClient(targetClientId);
  }, [target?.nonce, targetClientId, openClient]);

  /**
   * Перечитать списки карточки, не трогая заполняемую форму.
   *
   * Доступы, памятки и месяцы сохраняются отдельными запросами и к самой
   * карточке клиента отношения не имеют. Раньше после каждого такого действия
   * вызывался `openClient`, а он заменяет черновик целиком — набранный, но не
   * сохранённый договор, чек, границы работ и следующее касание пропадали
   * молча. Обновляем только то, что действительно изменилось, и вдобавок
   * светофор: отправленный отчёт за месяц гасит красный прямо сейчас.
   */
  const refreshDetails = useCallback(async (id: number) => {
    if (activeClient.current !== id) return;
    const requestId = clientRequest.current;
    const refreshId = ++detailRefresh.current;
    const isCurrent = () => requestId === clientRequest.current && refreshId === detailRefresh.current;
    try {
      const payload = await fetchDetails(id);
      if (!isCurrent()) return;
      setMonths(payload.months || []);
      setWorkspaceMonths(payload.workspaceMonths || payload.months || []);
      setHasProjectResults(payload.hasProjectResults === true);
      setAccess(payload.access || []);
      setNotes(payload.notes || []);
      const fresh = payload.client as Client;
      setDraft((current) => (current && current.id === id
        ? { ...current, health: fresh.health, healthReasons: fresh.healthReasons, lastReportMonth: fresh.lastReportMonth }
        : current));
    } catch (refreshError) {
      if (isCurrent()) notify.error('Не удалось обновить карточку', refreshError instanceof Error ? refreshError.message : undefined);
    }
  }, [fetchDetails]);

  const saveClient = async () => {
    if (!draft || savePending.current) return;
    if (!draft.name.trim()) {
      setDetailSection('profile');
      notify.error('Нужно имя клиента', 'Без него карточку не найти в списке.');
      return;
    }
    savePending.current = true;
    const requestId = clientRequest.current;
    setSaving(true);
    try {
      if (draft.id) {
        const saved = await request({ ...draft, action: 'update' });
        // Новая версия карточки: следующее сохранение из этой же формы не
        // должно считаться «чужой правкой» (DA-50).
        const updatedAt = typeof saved?.updated_at === 'string' ? saved.updated_at : draft.updated_at;
        if (requestId === clientRequest.current) {
          const next = { ...draft, updated_at: updatedAt };
          setDraft((current) => (current && current.id === draft.id ? { ...current, updated_at: updatedAt } : current));
          setSavedDraft(next);
        }
        notify.success('Сохранено');
      } else {
        const created = await request({ ...draft, action: 'create' });
        const newId = Number(created?.id || 0);
        notify.success('Клиент заведён');
        if (newId && requestId === clientRequest.current) await openClient(newId);
      }
      await load();
    } catch (saveError) {
      notify.error('Не удалось сохранить', saveError instanceof Error ? saveError.message : undefined);
    } finally {
      savePending.current = false;
      setSaving(false);
    }
  };

  useEffect(() => {
    const refresh = () => void load();
    window.addEventListener('ww-workspace-changed', refresh);
    return () => window.removeEventListener('ww-workspace-changed', refresh);
  }, [load]);

  const afterRemoval = () => {
    setSelectedId(null);
    setDraft(null);
  };

  const removeClient = async () => {
    if (!draft?.id || deletingClients.current.has(draft.id)) return;
    const { id, name } = draft;
    deletingClients.current.add(id);
    const requestId = clientRequest.current;
    try {
      const confirmed = await confirmAsk({
        title: `Удалить карточку «${name}»?`,
        description: 'Вместе с ней исчезнут отчёты по месяцам, доступы и памятки. Заявка в CRM останется.',
        confirmLabel: 'Удалить',
        tone: 'danger',
      });
      if (!confirmed || requestId !== clientRequest.current) return;
      await request({ action: 'delete', id });
      notify.success('Карточка удалена');
      if (activeClient.current === id) {
        setSelectedId(null);
        setDraft(null);
      }
      await load();
    } catch (deleteError) {
      notify.error('Не удалось удалить', deleteError instanceof Error ? deleteError.message : undefined);
    } finally {
      deletingClients.current.delete(id);
    }
  };

  /**
   * Открыть форму месяца: существующую строку — на правку (месяц записи не
   * меняется), новую — пустой с первым свободным месяцем, который владелец
   * может сменить на любой другой. Если он выберет месяц, который уже есть,
   * `saveMonth` спросит «Заменить», а не сотрёт отметку об отчёте молча.
   */
  const openMonth = (month: ClientMonth | null) => {
    setMonthOrigin(month ? month.month : null);
    setMonthDraft(month || {
      client_id: draft?.id || 0, month: firstFreeMonth(months), report_sent_at: null, report_url: '',
      spend: null, spend_currency: draft?.retainer_currency || 'USD', leads: null, sales: null, revenue: null, note: '',
    });
  };

  const saveMonth = async (month: ClientMonth) => {
    if (!draft?.id) return;
    const requestId = clientRequest.current;
    if (month.report_url.trim() && !/^https?:\/\//i.test(month.report_url.trim())) {
      notify.error('Проверьте ссылку на отчёт', 'Вставьте полный адрес с https:// или оставьте поле пустым.');
      return;
    }
    const key = `${draft.id}:month:${month.month}`;
    if (pendingDetails.current.has(key)) return;
    pendingDetails.current.add(key);
    try {
      if (monthOrigin === null && months.some((item) => item.month === month.month)) {
        const confirmed = await confirmAsk({
          title: `${formatMonth(month.month)} уже есть`,
          description: 'Сохранить поверх? Отметка об отчёте и цифры этого месяца будут заменены тем, что в форме.',
          confirmLabel: 'Заменить',
          tone: 'danger',
        });
        if (!confirmed || requestId !== clientRequest.current || currentMonthDraft.current !== month) return;
      }
      // Режим записи месяца (DA-59): новая строка не перезапишет месяц,
      // сохранённый в другой вкладке; правка пишется поверх открытой версии;
      // «Заменить» после вопроса — осознанная замена.
      const exists = months.some((item) => item.month === month.month);
      const mode = monthOrigin === null ? (exists ? 'replace' : 'create') : 'update';
      await request({ ...month, action: 'set_month', id: draft.id, mode });
      if (requestId === clientRequest.current && currentMonthDraft.current === month) {
        setMonthDraft(null);
        setMonthOrigin(null);
      }
      await refreshDetails(draft.id);
      await load();
      notify.success(`Месяц ${formatMonth(month.month)} сохранён`);
    } catch (monthError) {
      notify.error('Не удалось сохранить месяц', monthError instanceof Error ? monthError.message : undefined);
    } finally {
      pendingDetails.current.delete(key);
    }
  };

  const deleteMonth = async (month: ClientMonth) => {
    if (!draft?.id) return;
    const requestId = clientRequest.current;
    const draftAtStart = currentMonthDraft.current;
    const confirmed = await confirmAsk({
      title: `Удалить ${formatMonth(month.month)}?`,
      description: 'Цифры и отметка об отчёте за этот месяц пропадут из карточки, светофора и сборки кейса.',
      confirmLabel: 'Удалить',
      tone: 'danger',
    });
    if (!confirmed) return;
    try {
      await request({ action: 'delete_month', id: draft.id, month: month.month });
      if (requestId === clientRequest.current && monthOrigin === month.month && currentMonthDraft.current === draftAtStart) {
        setMonthDraft(null);
        setMonthOrigin(null);
      }
      await refreshDetails(draft.id);
      await load();
      notify.success(`Месяц ${formatMonth(month.month)} удалён`);
    } catch (monthError) {
      notify.error('Не удалось удалить месяц', monthError instanceof Error ? monthError.message : undefined);
    }
  };

  const addDetail = async (kind: 'access' | 'note') => {
    if (!draft?.id) return;
    const original = kind === 'access' ? accessDraft : noteDraft;
    const value = original.trim();
    const id = draft.id;
    const key = `${id}:${kind}`;
    if (!value || pendingDetails.current.has(key)) return;
    const requestId = clientRequest.current;
    pendingDetails.current.add(key);
    try {
      await request(kind === 'access'
        ? { action: 'set_access', id, name: value, status: 'waiting' }
        : { action: 'add_note', id, body: value });
      if (requestId === clientRequest.current) {
        const setDraftValue = kind === 'access' ? setAccessDraft : setNoteDraft;
        setDraftValue((current) => current === original ? '' : current);
      }
      await refreshDetails(id);
    } catch (error) {
      notify.error(kind === 'access' ? 'Не удалось добавить доступ' : 'Не удалось сохранить памятку', error instanceof Error ? error.message : undefined);
    } finally {
      pendingDetails.current.delete(key);
    }
  };

  const visible = useMemo(() => clients.filter((client) => {
    if (filter === 'all') return true;
    if (filter === 'attention') return client.health && client.health !== 'ok';
    return client.status === filter;
  }), [clients, filter]);

  if (loading && !clients.length && !migration && !error) return <AdminSectionSkeleton tiles={4} rows={5} />;

  if (migration) {
    return (
      <div className="admin-stack admin-stack--lg">
        <div className="admin-notice admin-notice--warning" role="status">
          Примените миграцию <code>{migration}</code> — до неё раздел «Клиенты» негде хранить.
        </div>
      </div>
    );
  }

  // ---------- Карточка клиента ----------
  if (selectedId && draft && connectedWorkspace && workspaceOverview) {
    return <div className="admin-stack admin-stack--lg"><div><button type="button" className="admin-button admin-button--quiet" onClick={() => beforeNavigate(() => { setSelectedId(null); setDraft(null); })}><ArrowLeft />К списку клиентов</button></div><WorkspaceClient onRemoved={afterRemoval} key={selectedId} password={password} clientId={selectedId} initialInvoiceId={targetClientId === selectedId ? target?.invoiceId : undefined} onNavigate={onNavigate} onEdit={() => setWorkspaceOverview(false)} onCreateCase={onCreateCase ? () => { setWorkspaceOverview(false); setCaseBuilderPending(true); void refreshDetails(selectedId); } : undefined} onRegisterLeaveGuard={onRegisterLeaveGuard} /></div>;
  }
  if (selectedId !== null && draft) {
    const localTime = clientLocalTime(draft.timezone_offset);
    const sections: { key: DetailSection; title: string; icon: typeof Users; count?: number; pending?: boolean }[] = [
      { key: 'profile', title: 'Основное', icon: Users },
      { key: 'contract', title: 'Договор', icon: CircleDollarSign },
      { key: 'scope', title: 'Услуги', icon: Briefcase },
      { key: 'reports', title: 'Отчёты', icon: CalendarClock, count: months.length, pending: !!monthDraft },
      ...(draft.id > 0 ? [{ key: 'checklist' as const, title: 'Чек-лист', icon: ClipboardCheck }] : []),
      { key: 'access', title: 'Доступы', icon: KeyRound, count: access.length, pending: !!accessDraft.trim() },
      { key: 'notes', title: 'Памятки', icon: NotebookPen, count: notes.length, pending: !!noteDraft.trim() },
    ];
    return (
      <div className="admin-stack admin-stack--lg clients client-details">
        <div className="clients__detail-head">
          <button type="button" className="admin-button admin-button--quiet" onClick={() => beforeNavigate(() => { setSelectedId(null); setDraft(null); })}>
            <ArrowLeft aria-hidden="true" /> К списку
          </button>
          <div className="client-details__summary">
            <h2>{draft.name.trim() || (draft.id ? 'Карточка клиента' : 'Новый клиент')}</h2>
            <p>
              <span className="client-details__status" data-status={draft.status}>{STATUS_OPTIONS.find(option => option.value === draft.status)?.label}</span>
              {draft.company && draft.company.trim() !== draft.name.trim() && <span>{draft.company}</span>}
              {draft.retainer_amount > 0 && <span>Ставка {draft.retainer_amount.toLocaleString('ru-RU')} {draft.retainer_currency} / мес.</span>}
            </p>
          </div>
          <div className="clients__detail-actions">
            {connectedWorkspace && draft.id > 0 && <button type="button" className="admin-button admin-button--quiet" onClick={() => beforeNavigate(() => void openClient(draft.id))}>Обзор клиента</button>}
            {draft.lead_id && onOpenLead && (
              <button type="button" className="admin-button admin-button--quiet" onClick={() => onOpenLead(draft.lead_id as number)}>
                Открыть сделку
              </button>
            )}
            {draft.id > 0 && onCreateCase && (
              <button type="button" className="admin-button admin-button--quiet" onClick={() => setCaseBuilderOpen(true)}>
                <Briefcase aria-hidden="true" /> Собрать кейс
              </button>
            )}
            {draft.id > 0 && connectedWorkspace && <RemoveCrmRecord password={password} kind="client" id={draft.id} onRemoved={afterRemoval} disabled={saving || uploading} />}
            {draft.id > 0 && !connectedWorkspace && (
              <button type="button" className="admin-button admin-button--quiet" onClick={() => void removeClient()}>
                <Trash2 aria-hidden="true" /> Удалить
              </button>
            )}
            <button type="button" className="admin-button admin-button--primary" disabled={saving || uploading} onClick={() => void saveClient()}>
              <Save aria-hidden="true" /> {saving ? 'Сохраняю…' : 'Сохранить'}
            </button>
          </div>
        </div>

        {detailLoading && <AdminDetailSkeleton />}

        {/* Ниши у клиента в базе нет — владелец вписывает её в самом окне. */}
        {caseBuilderOpen && onCreateCase && (
          <CaseBuilderDialog
            clientNiche=""
            months={connectedWorkspace ? workspaceMonths : months}
            onClose={() => setCaseBuilderOpen(false)}
            onCreate={async (payload) => {
              const opened = await onCreateCase(payload);
              if (opened) setCaseBuilderOpen(false);
            }}
          />
        )}

        {draft.healthReasons && draft.healthReasons.length > 0 && (
          <section className={`clients__health is-${draft.health}`} role="status">
            <strong><CircleAlert aria-hidden="true" />{draft.health === 'critical' ? 'Требует действий' : 'Стоит проверить'}</strong>
            <ul>{draft.healthReasons.map((reason, index) => {
              const dest = reasonSection(reason);
              const targetTab = sections.find(section => section.key === dest);
              return (
                <li key={index}>
                  <span>{reportReason(reason)}</span>
                  {dest === 'projects' && onNavigate && connectedWorkspace ? (
                    <button type="button" className="admin-button admin-button--compact" onClick={() => beforeNavigate(() => onNavigate({ section: 'projects', clientId: draft.id, returnTo: { section: 'clients', clientId: draft.id } }))}>
                      Проекты клиента <ArrowRight aria-hidden="true" />
                    </button>
                  ) : dest && dest !== 'projects' && targetTab && detailSection !== dest && draft.id > 0 ? (
                    <button type="button" className="admin-button admin-button--compact" aria-controls={`client-detail-${dest}`} onClick={() => {
                      setDetailSection(dest);
                      detailSwitch.current?.querySelector<HTMLButtonElement>(`[aria-controls="client-detail-${dest}"]`)?.focus();
                    }}>
                      Открыть {dest === 'profile' ? 'профиль' : targetTab.title.toLowerCase()} <ArrowRight aria-hidden="true" />
                    </button>
                  ) : null}
                </li>
              );
            })}</ul>
          </section>
        )}

        {/* Скрытая панель остаётся в DOM, чтобы сохранить незаконченный ввод. */}
        <div ref={detailSwitch} className="client-details__switch" role="group" aria-label="Разделы карточки клиента">
          {sections.slice(0, draft.id > 0 ? sections.length : 3).map(({ key, title, icon: Icon, count, pending }) => (
            <button key={key} type="button" aria-pressed={detailSection === key} aria-controls={`client-detail-${key}`} onClick={() => setDetailSection(key)}>
              <Icon aria-hidden="true" />{title}
              {pending ? <span aria-label="Черновик" role="img" title="Черновик">●</span> : !!count && <span>{count}</span>}
            </button>
          ))}
        </div>
        {draftChanged && <p className="admin-hint" role="status">Есть несохранённые изменения в карточке клиента.</p>}
        <section className="admin-panel adm-card" id="client-detail-profile" hidden={detailSection !== 'profile'}>
          <header className="adm-card__head">
            <h3 className="admin-card-title"><Users aria-hidden="true" /> Данные клиента</h3>
            {localTime && <p className="admin-hint">Сейчас у клиента {localTime}</p>}
          </header>
          <div className="admin-crm-form-grid">
            <label className="admin-field"><span className="admin-label">Имя *</span>
              <input id="admin-client-name" name="clientName" className="admin-input" maxLength={160} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            </label>
            <label className="admin-field"><span className="admin-label">Компания</span>
              <input id="admin-client-company" name="clientCompany" className="admin-input" maxLength={200} value={draft.company} onChange={(e) => setDraft({ ...draft, company: e.target.value })} />
            </label>
            <AdminSelect label="Статус" value={draft.status} options={STATUS_OPTIONS} onValueChange={(value) => setDraft({ ...draft, status: value as ClientStatus })} />
            <label className="admin-field"><span className="admin-label">Работаем с</span>
              <input id="admin-client-started" name="clientStartedAt" className="admin-input" type="date" value={draft.started_at} onChange={(e) => setDraft({ ...draft, started_at: e.target.value })} />
            </label>
            {draft.status === 'paused' && (
              <label className="admin-field"><span className="admin-label">Пауза до</span>
                <input id="admin-client-paused-until" name="clientPausedUntil" className="admin-input" type="date" value={draft.paused_until || ''} onChange={(e) => setDraft({ ...draft, paused_until: e.target.value || null })} />
              </label>
            )}
          </div>
          <div className="admin-crm-form-grid client-details__contact">
            <label className="admin-field"><span className="admin-label">Канал связи</span>
              <input id="admin-client-contact-method" name="clientContactMethod" className="admin-input" maxLength={40} placeholder="Telegram, WhatsApp, почта" value={draft.contact_method} onChange={(e) => setDraft({ ...draft, contact_method: e.target.value })} />
            </label>
            <label className="admin-field"><span className="admin-label">Контакт</span>
              <input id="admin-client-contact-value" name="clientContactValue" className="admin-input" maxLength={200} placeholder="@username" value={draft.contact_value} onChange={(e) => setDraft({ ...draft, contact_value: e.target.value })} />
            </label>
            <AdminSelect
              label="Часовой пояс клиента"
              value={draft.timezone_offset === null ? TIMEZONE_NONE : String(draft.timezone_offset)}
              options={timezoneOptions(draft.timezone_offset)}
              onValueChange={(value) => setDraft({ ...draft, timezone_offset: value === TIMEZONE_NONE ? null : Number(value) })}
            />
            {draft.status === 'finished' && (
              <label className="admin-field admin-field--wide"><span className="admin-label">Почему закончили</span>
                <textarea id="admin-client-finish-reason" name="clientFinishReason" className="admin-input" rows={2} maxLength={2000} value={draft.finish_reason} onChange={(e) => setDraft({ ...draft, finish_reason: e.target.value })} />
              </label>
            )}
          </div>
        </section>

        <section className="admin-panel adm-card" id="client-detail-contract" hidden={detailSection !== 'contract'}>
          <header className="adm-card__head">
            <h3 className="admin-card-title"><CircleDollarSign aria-hidden="true" /> Деньги и договор</h3>
            <p className="admin-hint">Ставка — сумма по договору за месяц. В «Получено» попадают только платежи с датой поступления.</p>
          </header>
          <div className="admin-crm-form-grid">
            <label className="admin-field"><span className="admin-label">Ставка в месяц, {draft.retainer_currency}</span>
              <AdminDecimalInput className="admin-input" value={draft.retainer_amount} onValueChange={(amount) => setDraft({ ...draft, retainer_amount: amount ?? 0 })} />
            </label>
            <label className="admin-field"><span className="admin-label">День выставления счёта</span>
              <input id="admin-client-billing-day" name="clientBillingDay" className="admin-input" type="number" min={1} max={28} value={draft.billing_day || ''} onChange={(e) => setDraft({ ...draft, billing_day: e.target.value ? Number(e.target.value) : null })} />
            </label>
            <label className="admin-field"><span className="admin-label">Номер договора</span>
              <input id="admin-client-contract-number" name="clientContractNumber" className="admin-input" maxLength={80} value={draft.contract_number} onChange={(e) => setDraft({ ...draft, contract_number: e.target.value })} />
            </label>
            <label className="admin-field"><span className="admin-label">Подписан</span>
              <input id="admin-client-contract-signed" name="clientContractSignedAt" className="admin-input" type="date" value={draft.contract_signed_at || ''} onChange={(e) => setDraft({ ...draft, contract_signed_at: e.target.value || null })} />
            </label>
            <label className="admin-field"><span className="admin-label">Действует до</span>
              <input id="admin-client-contract-ends" name="clientContractEndsAt" className="admin-input" type="date" value={draft.contract_ends_at || ''} onChange={(e) => setDraft({ ...draft, contract_ends_at: e.target.value || null })} />
            </label>
            <label className="admin-field admin-field--check">
              <input id="admin-client-contract-renew" name="clientContractAutoRenew" type="checkbox" checked={Boolean(draft.contract_auto_renew)} onChange={(e) => setDraft({ ...draft, contract_auto_renew: e.target.checked ? 1 : 0 })} />
              <span>Договор продлевается автоматически</span>
            </label>
            <div className="admin-field admin-field--wide">
              <span className="admin-label">Договор файлом</span>
              <div className="clients__file">
                <input
                  id="admin-client-contract-url"
                  name="clientContractFileUrl"
                  aria-label="Ссылка на файл договора"
                  className="admin-input"
                  maxLength={600}
                  placeholder="Загрузите PDF или DOCX — или вставьте ссылку"
                  value={draft.contract_file_url}
                  onChange={(e) => {
                    contractLinkRevision.current++;
                    setDraft({ ...draft, contract_file_url: e.target.value });
                  }}
                />
                <label className={`admin-button admin-button--quiet${uploading ? ' is-busy' : ''}`}>
                  <Upload aria-hidden="true" /> {uploading ? 'Загружаю…' : 'Загрузить'}
                  <input
                    id="admin-client-contract-file"
                    name="clientContractFile"
                    type="file"
                    className="sr-only"
                    accept=".pdf,.docx,.jpg,.jpeg,.png,.webp,.gif,.avif"
                    disabled={uploading}
                    onChange={async (event) => {
                      const file = event.target.files?.[0];
                      event.target.value = '';
                      if (!file) return;
                      const clientVersion = clientRequest.current;
                      const linkVersion = ++contractLinkRevision.current;
                      const url = await uploadContract(file);
                      if (!url) return;
                      if (clientVersion === clientRequest.current && linkVersion === contractLinkRevision.current) {
                        setDraft((current) => current ? { ...current, contract_file_url: url } : current);
                        notify.success('Договор загружен', 'Не забудьте сохранить карточку.');
                      } else {
                        notify.success('Файл принят в закрытое хранилище; к другой карточке он не прикреплён.');
                      }
                    }}
                  />
                </label>
                {draft.contract_file_url && (/^https?:\/\//i.test(draft.contract_file_url) || /^\/api\/admin\/contract-document\?id=[a-f0-9-]{36}$/.test(draft.contract_file_url)) && (
                  <a className="admin-button admin-button--quiet" href={draft.contract_file_url} target="_blank" rel="noopener noreferrer">
                    <ExternalLink aria-hidden="true" /> Открыть
                  </a>
                )}
              </div>
              <span className="admin-hint">Новый файл хранится отдельно от публичной медиатеки. После загрузки сохраните карточку. Для внешней ссылки доступ определяется её владельцем.</span>
            </div>
          </div>
        </section>

        <section className="admin-panel adm-card" id="client-detail-scope" hidden={detailSection !== 'scope'}>
          <header className="adm-card__head">
            <h3 className="admin-card-title"><Briefcase aria-hidden="true" /> Объём работ и следующий контакт</h3>
          </header>
          <div className="admin-crm-form-grid">
            <label className="admin-field admin-field--wide"><span className="admin-label">Входит</span>
              <textarea id="admin-client-scope-in" name="clientScopeIncluded" className="admin-input" rows={3} maxLength={2000} value={draft.scope_included} onChange={(e) => setDraft({ ...draft, scope_included: e.target.value })} />
            </label>
            <label className="admin-field admin-field--wide"><span className="admin-label">Не входит</span>
              <textarea id="admin-client-scope-out" name="clientScopeExcluded" className="admin-input" rows={3} maxLength={2000} value={draft.scope_excluded} onChange={(e) => setDraft({ ...draft, scope_excluded: e.target.value })} />
            </label>
            <label className="admin-field"><span className="admin-label">Следующее касание · дата</span>
              <input id="admin-client-next-touch-at" name="clientNextTouchAt" className="admin-input" type="date" value={draft.next_touch_at || ''} onChange={(e) => setDraft({ ...draft, next_touch_at: e.target.value || null })} />
            </label>
            <label className="admin-field"><span className="admin-label">Что сделать</span>
              <input id="admin-client-next-touch-text" name="clientNextTouchText" className="admin-input" maxLength={240} value={draft.next_touch_text} onChange={(e) => setDraft({ ...draft, next_touch_text: e.target.value })} />
            </label>
          </div>
        </section>

        {draft.id > 0 && (
          <>
            <section className="admin-panel adm-card" id="client-detail-reports" hidden={detailSection !== 'reports'}>
              <header className="adm-card__head adm-card__head--row">
                <div>
                  <h3 className="admin-card-title"><CalendarClock aria-hidden="true" /> Отчёты и результаты по месяцам</h3>
                  <p className="admin-hint">Здесь собраны общие результаты клиента.{connectedWorkspace && ' Для отдельного проекта откройте вкладку «Результаты» в его карточке.'}</p>
                </div>
                {!monthDraft && (
                  <button type="button" className="admin-button" onClick={() => openMonth(null)}>
                    <Plus aria-hidden="true" /> Добавить месяц
                  </button>
                )}
              </header>

              {hasProjectResults && (
                <div className="clients__report-source">
                  <p className="admin-hint">Если месяц уже заполнен в проектах, кейс возьмёт цифры оттуда. Повторять их здесь не нужно.</p>
                  {onNavigate && (
                    <button type="button" className="admin-button admin-button--quiet" onClick={() => beforeNavigate(() => onNavigate({ section: 'projects', clientId: draft.id, returnTo: { section: 'clients', clientId: draft.id } }))}>
                      Проекты клиента <ArrowRight aria-hidden="true" />
                    </button>
                  )}
                </div>
              )}

              {monthDraft && (
                <div className="clients__month-form">
                  <MonthlyResultsFields
                    metrics={<>
                        <label className="admin-field"><span className="admin-label">Месяц</span>
                          <input
                            id="admin-client-month-month"
                            name="clientMonth"
                            className="admin-input"
                            type="month"
                            value={monthDraft.month}
                            readOnly={monthOrigin !== null}
                            title={monthOrigin !== null ? 'Месяц записи не меняется: чтобы перенести цифры, удалите строку и добавьте месяц заново.' : undefined}
                            onChange={(e) => { if (monthOrigin === null) setMonthDraft({ ...monthDraft, month: e.target.value }); }}
                          />
                        </label>
                        <label className="admin-field"><span className="admin-label">Расход на рекламу, {monthDraft.spend_currency || "USD"}</span>
                          <AdminDecimalInput className="admin-input" value={monthDraft.spend} onValueChange={(spend) => setMonthDraft({ ...monthDraft, spend })} />
                        </label>
                        <label className="admin-field"><span className="admin-label">Заявки</span>
                          <input id="admin-client-month-leads" name="clientMonthLeads" className="admin-input" type="number" min={0} step={1} inputMode="numeric" value={monthDraft.leads ?? ''} onChange={(e) => setMonthDraft({ ...monthDraft, leads: e.target.value === '' ? null : Number(e.target.value) })} />
                        </label>
                        <label className="admin-field"><span className="admin-label">Продажи</span>
                          <input id="admin-client-month-sales" name="clientMonthSales" className="admin-input" type="number" min={0} step={1} inputMode="numeric" value={monthDraft.sales ?? ''} onChange={(e) => setMonthDraft({ ...monthDraft, sales: e.target.value === '' ? null : Number(e.target.value) })} />
                        </label>
                        <label className="admin-field"><span className="admin-label">Выручка клиента, {monthDraft.spend_currency || "USD"}</span>
                          <AdminDecimalInput className="admin-input" value={monthDraft.revenue} onValueChange={(revenue) => setMonthDraft({ ...monthDraft, revenue })} />
                        </label>
                    </>}
                    link={
                      <label className="admin-field"><span className="admin-label">Ссылка на отчёт · необязательно</span>
                        <input id="admin-client-month-url" name="clientMonthReportUrl" className="admin-input" type="url" placeholder="https://…" maxLength={600} value={monthDraft.report_url} onChange={(e) => setMonthDraft({ ...monthDraft, report_url: e.target.value })} />
                      </label>
                    }
                    sent={
                      <label className="admin-field"><span className="admin-label">Дата отправки отчёта</span>
                        <input id="admin-client-month-sent" name="clientMonthReportSentAt" className="admin-input" type="date" max={localIsoDay()} value={monthDraft.report_sent_at || ''} onChange={(e) => setMonthDraft({ ...monthDraft, report_sent_at: e.target.value || null })} />
                      </label>
                    }
                    note={
                      <label className="admin-field">
                        <span className="admin-label">Комментарий к результатам</span>
                        <textarea id="admin-client-month-note" name="clientMonthNote" className="admin-input" rows={2} maxLength={2000}
                          placeholder="Например, с 15-го числа увеличили бюджет и получили больше заявок"
                          value={monthDraft.note || ''} onChange={(e) => setMonthDraft({ ...monthDraft, note: e.target.value })} />
                      </label>
                    }
                  />
                  <div className="clients__month-actions">
                    <button type="button" className="admin-button admin-button--primary" onClick={() => void saveMonth(monthDraft)}>Сохранить месяц</button>
                    <button type="button" className="admin-button admin-button--quiet" onClick={() => { setMonthDraft(null); setMonthOrigin(null); }}>Отмена</button>
                  </div>
                </div>
              )}

              {months.length === 0 ? (!monthDraft && !hasProjectResults && (
                <AdminBlank inline title="Месяцев пока нет" text={<>
                  <span>Добавьте первый месяц, чтобы увидеть историю результатов.</span>
                  <span>По этим данным можно собрать черновик кейса.</span>
                </>} />
              )) : (
                <div className="adm-table-scroll monthly-table" role="region" aria-label="Месяцы работы с клиентом" tabIndex={0}>
                  <table className="adm-data-table">
                    <thead>
                      <tr>
                        <th>Месяц</th><th>Отчёт</th><th className="is-numeric">Расход</th>
                        <th className="is-numeric">Заявки</th><th className="is-numeric">Цена заявки</th>
                        <th className="is-numeric">Продажи</th><th className="is-numeric">Выручка</th><th />
                      </tr>
                    </thead>
                    <tbody>
                      {months.map((month) => {
                        const cpl = month.spend !== null && month.leads ? month.spend / month.leads : null;
                        return (
                          <tr key={month.month}>
                            <td>{formatMonth(month.month)}</td>
                            <td>
                              <span className={month.report_sent_at ? undefined : 'is-bad'}>
                                {month.report_sent_at ? 'Отправлен' : 'Не отправлен'}
                              </span>
                              {month.report_url && /^https?:\/\//i.test(month.report_url) && (
                                <a className="ws-cell-note ws-text-button" href={month.report_url} target="_blank" rel="noopener noreferrer">
                                  Открыть отчёт <ExternalLink className="inline h-3 w-3" aria-hidden="true" />
                                </a>
                              )}
                            </td>
                            <td className="is-numeric">{month.spend !== null ? formatMoney(month.spend, month.spend_currency || '') : '—'}</td>
                            <td className="is-numeric">{month.leads ?? '—'}</td>
                            <td className="is-numeric">{cpl !== null ? formatMoney(cpl, month.spend_currency || '') : '—'}</td>
                            <td className="is-numeric">{month.sales ?? '—'}</td>
                            <td className="is-numeric">{month.revenue !== null ? formatMoney(month.revenue, month.spend_currency || '') : '—'}</td>
                            <td>
                              <button type="button" className="admin-icon-button" aria-label={`Изменить ${month.month}`} onClick={() => openMonth(month)}>
                                <Pencil aria-hidden="true" />
                              </button>
                              <button type="button" className="admin-icon-button admin-icon-button--danger" aria-label={`Удалить ${month.month}`} onClick={() => void deleteMonth(month)}>
                                <X aria-hidden="true" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="admin-panel adm-card" id="client-detail-access" hidden={detailSection !== 'access'}>
              <header className="adm-card__head">
                <h3 className="admin-card-title"><KeyRound aria-hidden="true" /> Доступы</h3>
                <p className="admin-hint">Только факт доступа. Пароли храните в менеджере паролей — в вебе им не место.</p>
              </header>

              {access.length === 0 && (
                <div className="clients__access-preset">
                  <span className="admin-hint">Добавить типовой набор:</span>
                  <button type="button" className="admin-button admin-button--compact" disabled={presetBusy} onClick={async () => {
                    // Кнопка заперта на время запросов: второе нажатие давало
                    // четырнадцать строк доступов вместо семи.
                    if (presetBusy) return;
                    setPresetBusy(true);
                    try {
                      // Один запрос: сервер вставляет только те доступы, которых у клиента ещё нет.
                      await request({ action: 'seed_access', id: draft.id, names: ACCESS_PRESET });
                      await refreshDetails(draft.id);
                    } catch (presetError) {
                      notify.error('Не удалось добавить', presetError instanceof Error ? presetError.message : undefined);
                    } finally {
                      setPresetBusy(false);
                    }
                  }}>{presetBusy ? 'Создаю…' : 'Создать чек-лист'}</button>
                </div>
              )}

              <ul className="clients__access">
                {access.map((item) => (
                  <li key={item.id}>
                    <span className="clients__access-name">{item.name}</span>
                    <AdminSelect
                      ariaLabel={`Статус доступа: ${item.name}`}
                      compact
                      value={item.status}
                      options={ACCESS_OPTIONS}
                      onValueChange={(value) => {
                        void request({ action: 'set_access', id: draft.id, access_id: item.id, name: item.name, status: value, note: item.note })
                          .then(() => refreshDetails(draft.id))
                          .catch((accessError) => {
                            notify.error('Не сохранилось', accessError instanceof Error ? accessError.message : undefined);
                            // Доступ могли удалить в другой вкладке (DA-62) — список показывает, что есть на самом деле.
                            void refreshDetails(draft.id);
                          });
                      }}
                    />
                    <button type="button" className="admin-icon-button" aria-label={`Убрать ${item.name}`} onClick={() => {
                      void request({ action: 'delete_access', id: draft.id, access_id: item.id })
                        .then(() => refreshDetails(draft.id))
                        .catch(() => notify.error('Не удалось убрать'));
                    }}>
                      <X aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>

              <form className="clients__add-row" onSubmit={(event) => {
                event.preventDefault();
                void addDetail('access');
              }}>
                <input id="admin-client-access-draft" name="clientAccessDraft" aria-label="Новый доступ" className="admin-input" maxLength={120} placeholder="Какой ещё доступ нужен" value={accessDraft} onChange={(e) => setAccessDraft(e.target.value)} />
                <button type="submit" className="admin-button admin-button--compact" disabled={!accessDraft.trim()}>Добавить</button>
              </form>
            </section>

            {draft.id > 0 && (
              <section id="client-detail-checklist" hidden={detailSection !== 'checklist'}><ClientLaunchpad key={draft.id} clientId={draft.id} clientName={draft.name || ''} /></section>
            )}

            <section className="admin-panel adm-card" id="client-detail-notes" hidden={detailSection !== 'notes'}>
              <header className="adm-card__head">
                <h3 className="admin-card-title"><NotebookPen aria-hidden="true" /> Памятки</h3>
                <p className="admin-hint">Кто принимает решения, что не любит, как думает. То, что сейчас живёт только в голове.</p>
              </header>

              <ul className="clients__notes">
                {notes.map((note) => (
                  <li key={note.id}>
                    <span>{note.body}</span>
                    <button type="button" className="admin-icon-button" aria-label="Убрать памятку" onClick={() => {
                      void request({ action: 'delete_note', id: draft.id, note_id: note.id })
                        .then(() => refreshDetails(draft.id))
                        .catch(() => notify.error('Не удалось убрать'));
                    }}>
                      <X aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>

              <form className="clients__add-row" onSubmit={(event) => {
                event.preventDefault();
                void addDetail('note');
              }}>
                <input id="admin-client-note-draft" name="clientNoteDraft" aria-label="Новая памятка по клиенту" className="admin-input" maxLength={4000} placeholder="Записать памятку" value={noteDraft} onChange={(e) => setNoteDraft(e.target.value)} />
                <button type="submit" className="admin-button admin-button--compact" disabled={!noteDraft.trim()}>Записать</button>
              </form>
            </section>
          </>
        )}
      </div>
    );
  }

  // ---------- Список ----------
  return (
    <div className="admin-stack admin-stack--lg clients">
      <div className="admin-section-header">
        <div>
          <h2 className="admin-title">Клиенты</h2>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="admin-button admin-button--secondary" disabled={loading} onClick={() => void load()}>
            <RefreshCw className={loading ? 'animate-spin' : ''} aria-hidden="true" /> Обновить
          </button>
          <button type="button" className="admin-button admin-button--primary" onClick={() => {
            const blank = emptyClient();
            clientRequest.current += 1;
            setSelectedId(0);
            setDraft(blank);
            setSavedDraft(blank);
            setMonths([]);
            setAccess([]);
            setNotes([]);
            setMonthDraft(null);
            setNoteDraft('');
            setAccessDraft('');
          }}>
            <UserPlus aria-hidden="true" /> Добавить клиента
          </button>
        </div>
      </div>

      {error && <div className="admin-notice admin-notice--danger" role="alert">{error}</div>}

      {summary && (
        <div className="adm-tiles">
          <div className="adm-tile">
            <span className="adm-tile__title">Регулярный доход в месяц</span>
            <strong className="adm-tile__value admin-money-stack">
              {summary.recurring.length
                ? summary.recurring.map((item) => <span key={item.currency}>{formatMoney(item.amount, item.currency)}</span>)
                : '—'}
            </strong>
            <span className="admin-hint">
              {summary.withoutRetainer
                ? `Без заполненного чека: ${summary.withoutRetainer} — эти клиенты в сумму не попадают.`
                : 'Активные проекты и общая абонентка клиентов без проектов. Разовые услуги сюда не входят.'}
            </span>
          </div>
          <div className="adm-tile">
            <span className="adm-tile__title">Активных</span>
            <strong className="adm-tile__value"><CountUpValue value={summary.activeCount} /></strong>
            <span className="admin-hint">Всего карточек: {summary.totalCount}.</span>
          </div>
          <div className="adm-tile">
            <span className="adm-tile__title">Требуют внимания</span>
            <strong className="adm-tile__value"><CountUpValue value={summary.needAttention} /></strong>
            <span className="admin-hint">Просроченный отчёт, касание или договор.</span>
          </div>
          <div className="adm-tile">
            <span className="adm-tile__title">Средний срок работы</span>
            <strong className="adm-tile__value">{summary.averageLifetimeDays ? (summary.averageLifetimeDays < 30 ? 'Менее месяца' : `${Math.round(summary.averageLifetimeDays / 30)} мес.`) : '—'}</strong>
            <span className="admin-hint">Сколько в среднем клиент остаётся с вами.</span>
          </div>
        </div>
      )}

      <div className="clients__toolbar">
        <div className="crm-view-switch" role="group" aria-label="Фильтр клиентов">
          {([['all', 'Все'], ['active', 'Активные'], ['paused', 'На паузе'], ['finished', 'Завершённые'], ['attention', 'Требуют внимания']] as const).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={filter === value} className={filter === value ? 'is-active' : ''} onClick={() => setFilter(value)}>
              {label}
            </button>
          ))}
        </div>
        <div className="crm-view-switch clients__view" role="group" aria-label="Вид клиентов">
          <button type="button" aria-pressed={view === 'cards'} onClick={() => chooseView('cards')}>
            <LayoutGrid aria-hidden="true" />Карточки
          </button>
          <button type="button" aria-pressed={view === 'list'} onClick={() => chooseView('list')}>
            <List aria-hidden="true" />Список
          </button>
        </div>
      </div>

      {visible.length === 0 ? (!error || clients.length > 0) && (
        <AdminBlank
          title={clients.length ? 'В этом фильтре пусто' : 'Клиентов пока нет'}
          text={clients.length
            ? 'Смените фильтр — карточки никуда не делись.'
            : 'Заведите первого вручную или переведите выигранную сделку в CRM — оттуда клиент попадёт сюда одной кнопкой.'}
        />
      ) : (
        <ul className="clients__list" data-view={view} aria-label="Клиенты">
          {visible.map(client => (
            <ClientEntry key={client.id} client={client} onOpen={openClient} onNavigate={connectedWorkspace ? onNavigate : undefined} />
          ))}
        </ul>
      )}

      <p className="admin-hint">
        <FileText aria-hidden="true" /> Суммы показаны отдельно по каждой валюте.
      </p>
    </div>
  );
}
