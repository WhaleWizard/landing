import { WorkspaceFocus } from './workspace/WorkspacePayments';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity, AlertTriangle, ArrowRight, ArrowUpRight, BarChart3, CalendarCheck,
  CheckCircle2, CircleDot, Clock3, FileText, Gauge, Images, Inbox,
  ListChecks, PanelsTopLeft, Plus, RefreshCw, Send, Sparkles, Target, TrendingUp, Users,
} from 'lucide-react';
import { useArticles } from '../../context/ArticlesContext';
import { AdminPanel } from './AdminUI';
import TodayPlan, { type PlanTask } from './TodayPlan';
import TodayNote, { type DayNote } from './TodayNote';
import TodayGoal from './TodayGoal';
import TodayGlobe, { type CountryCount } from './TodayGlobe';
import TodayTrend, { type TodayPoint } from './TodayTrend';
import { toIsoDate } from './plannerModel';
import AdminAlerts from './AdminAlerts';
import {
  CountUpValue, DeltaBadge, StatTile,
  formatNumber,
} from './AttributionCharts';
import { plural } from '../../utils/plural';

type Destination = 'leads' | 'articles' | 'health' | 'meta' | 'content' | 'planner' | 'attribution' | 'performance' | 'media' | 'goals' | 'access';
type Level = 'critical' | 'attention' | 'info';
type FocusKind = 'lead_overdue' | 'lead_new' | 'task_overdue' | 'task_today' | 'planner_task';

interface TodayItem {
  id: string;
  title: string;
  detail: string;
  count: number;
  level: Level;
  destination: Destination;
}

interface FocusItem {
  leadId?: number;
  id: string;
  kind: FocusKind;
  title: string;
  subtitle: string;
  when: string | null;
  destination: Destination;
}

interface TodayResponse {
  success?: boolean;
  error?: string;
  localOnly?: boolean;
  generatedAt?: string;
  items?: TodayItem[];
  focus?: FocusItem[];
  planner?: {
    done: number; total: number; tasks: PlanTask[]; notes?: DayNote[];
    weekStart: string; dayIndex: number; streak?: number;
  } | null;
  countries?: CountryCount[] | null;
  sources?: Array<{ source: string; leads: number; spend: number | null; currency: string; costPerLead: number | null }>;
  health?: { outboxPending: number; outboxRetry: number; outboxDead: number; telegramMissing: number };
  summary?: Record<string, number>;
}

interface StatsResponse {
  success?: boolean;
  error?: string;
  viewsDaily?: Array<{ day: string; views: number }>;
  uniquesDaily?: Array<{ day: string; uniques: number }>;
  leadsDaily?: Array<{ day: string; leads: number }>;
  topPages?: Array<{ page_path: string; views: number }>;
  totals?: {
    views7: number; views7Prev: number;
    uniques7: number; uniques7Prev: number;
    leadsTotal: number; leadsNew: number; leads7: number;
  };
  recentLeads?: Array<{ id: number; name: string; service: string; budget: string; status: string; created_at: string }>;
  capi?: { outboxPending: number; sent24h: number; failed24h: number };
  /** Таблицы, которых ещё нет в D1: их цифры выше — не ноль, а «нечего показать». */
  schemaGaps?: Array<{ migration: string; tables: string[] }>;
}

const LEVEL_UI: Record<Level, { icon: typeof AlertTriangle; label: string }> = {
  critical: { icon: AlertTriangle, label: 'Критично' },
  attention: { icon: Clock3, label: 'Требует внимания' },
  info: { icon: CircleDot, label: 'К сведению' },
};

type FocusUi = { icon: typeof AlertTriangle; label: string; tone: 'danger' | 'warning' | 'primary' | 'muted' };

const FOCUS_UI: Record<FocusKind, FocusUi> = {
  lead_overdue: { icon: AlertTriangle, label: 'Просрочен шаг', tone: 'danger' },
  task_overdue: { icon: AlertTriangle, label: 'Просрочена задача', tone: 'danger' },
  task_today: { icon: Clock3, label: 'Задача на сегодня', tone: 'warning' },
  lead_new: { icon: Inbox, label: 'Новая заявка', tone: 'primary' },
  planner_task: { icon: ListChecks, label: 'Планер', tone: 'muted' },
};

/**
 * Оформление дела по его виду. Сейчас сервер шлёт ровно эти пять, но список
 * живёт в двух файлах: стоит добавить шестой на сервере и забыть здесь — и
 * стартовый экран падал бы целиком на `undefined.icon`. Неизвестный вид лучше
 * показать нейтрально, чем не показать ничего.
 */
function sourceName(source: string) {
  switch (source.toLowerCase()) {
    case 'google': return 'Google';
    case 'meta': return 'Meta';
    case 'organic': return 'Органика';
    case 'telegram': return 'Telegram';
    default: return source;
  }
}

function focusUi(kind: FocusKind): FocusUi {
  return Object.prototype.hasOwnProperty.call(FOCUS_UI, kind)
    ? FOCUS_UI[kind]
    : { icon: CircleDot, label: 'Дело', tone: 'muted' };
}

const QUICK_ACTIONS: Array<{ destination: Destination; label: string; icon: typeof AlertTriangle }> = [
  { destination: 'leads', label: 'Сделки', icon: Inbox },
  { destination: 'planner', label: 'Планер', icon: CalendarCheck },
  { destination: 'goals', label: 'Цели', icon: Target },
  { destination: 'attribution', label: 'Воронка', icon: BarChart3 },
  { destination: 'articles', label: 'Статьи', icon: FileText },
  { destination: 'content', label: 'Редактор сайта', icon: PanelsTopLeft },
  { destination: 'media', label: 'Медиатека', icon: Images },
  { destination: 'performance', label: 'Скорость', icon: Gauge },
  { destination: 'meta', label: 'Meta CAPI', icon: Activity },
];

const LEAD_STATUS_LABELS: Record<string, { label: string; tone: string }> = {
  new: { label: 'новая', tone: 'is-primary' },
  in_progress: { label: 'в работе', tone: 'is-warning' },
  closed: { label: 'закрыта', tone: 'is-success' },
};

function todayLabel(): string {
  const formatted = new Date().toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' });
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

/**
 * «Просрочено на 2 дня» читается быстрее, чем дата и время. У заявки и
 * задачи планера прошедшее время — это не просрочка, а возраст, поэтому
 * подпись зависит от типа дела.
 */
function timeLabel(kind: FocusKind, raw: string | null): string {
  if (!raw) return '';
  const normalized = raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`;
  const time = new Date(normalized).getTime();
  if (Number.isNaN(time)) return '';
  const diffMinutes = Math.round((time - Date.now()) / 60000);
  const minutes = Math.abs(diffMinutes);
  const value = minutes < 60
    ? `${minutes} мин`
    : minutes < 60 * 24
      ? `${Math.round(minutes / 60)} ч`
      : `${Math.round(minutes / (60 * 24))} дн`;
  if (diffMinutes >= 0) return `через ${value}`;
  return kind === 'lead_new' || kind === 'planner_task' ? `${value} назад` : `просрочено на ${value}`;
}

function buildSeries(
  views: Array<{ day: string; views: number }>,
  uniques: Array<{ day: string; uniques: number }>,
  leads: Array<{ day: string; leads: number }>,
): TodayPoint[] {
  const viewsByDay = new Map(views.map((point) => [point.day, Number(point.views || 0)]));
  const uniquesByDay = new Map(uniques.map((point) => [point.day, Number(point.uniques || 0)]));
  const leadsByDay = new Map(leads.map((point) => [point.day, Number(point.leads || 0)]));
  const points: TodayPoint[] = [];
  const now = new Date();
  for (let index = 13; index >= 0; index -= 1) {
    // stats.ts хранит заявки по местным суткам, трафик по UTC.
    const day = new Date(now.getTime() - index * 86_400_000).toISOString().slice(0, 10);
    const local = new Date(now);
    local.setDate(now.getDate() - index);
    const leadDay = toIsoDate(local);
    points.push({
      day, leadDay,
      views: viewsByDay.get(day) || 0,
      visitors: uniquesByDay.get(day) || 0,
      leads: leadsByDay.get(leadDay) || 0,
      qualified: null,
    });
  }
  return points;
}

export default function AdminToday({
  password,
  onNavigate,
  onWorkspaceNavigate,
}: {
  password: string;
  onNavigate: (destination: Destination) => void;
  onWorkspaceNavigate?: (target: import('../../../../shared/admin-workspace').WorkspaceTarget) => void;
}) {
  const [data, setData] = useState<TodayResponse | null>(null);
  const [stats, setStats] = useState<StatsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [todayError, setTodayError] = useState('');
  const [statsError, setStatsError] = useState('');
  const loadSequence = useRef(0);
  const [showAllFocus, setShowAllFocus] = useState(false);
  const { articles } = useArticles();
  // План и заметка дня пишут одну и ту же неделю планера — по очереди, иначе
  // последний записавший стирал правку первого.
  const plannerQueue = useRef<Promise<void>>(Promise.resolve());

  const load = useCallback(async () => {
    const requestId = ++loadSequence.current;
    setLoading(true);
    setTodayError('');
    setStatsError('');
    const headers = { 'X-Admin-Password': password };
    const options = { headers, credentials: 'same-origin' as const, cache: 'no-store' as const };
    const offset = new Date().getTimezoneOffset();
    const read = async <T extends { success?: boolean; error?: string }>(section: 'today' | 'stats') => {
      const response = await fetch(`/api/admin/${section}?timezone_offset=${offset}`, options);
      const payload = await response.json().catch(() => null) as T | null;
      if (!payload || (!response.ok && payload.success)) throw new Error(payload?.error || `HTTP ${response.status}`);
      return payload;
    };
    const [today, statistics] = await Promise.allSettled([read<TodayResponse>('today'), read<StatsResponse>('stats')]);
    if (requestId !== loadSequence.current) return;
    if (today.status === 'fulfilled' && today.value.success) setData(today.value);
    else {
      const message = today.status === 'fulfilled' ? today.value.error : today.reason?.message;
      setTodayError(message || 'Не удалось загрузить рабочую сводку');
      if (today.status === 'fulfilled') setData((current) => current?.success ? current : today.value);
    }
    if (statistics.status === 'fulfilled' && statistics.value.success) setStats(statistics.value);
    else setStatsError('Не удалось обновить статистику сайта.');
    setLoading(false);
  }, [password]);

  useEffect(() => { void load(); }, [load]);

  const items = useMemo(() => data?.items || [], [data?.items]);
  const focus = useMemo(() => data?.focus || [], [data?.focus]);
  const shownFocus = showAllFocus ? focus : focus.slice(0, 6);
  const totals = stats?.totals;
  const capi = stats?.capi;
  const health = data?.health;

  const series = useMemo(
    () => buildSeries(stats?.viewsDaily || [], stats?.uniquesDaily || [], stats?.leadsDaily || []),
    [stats],
  );

  const schemaGaps = stats?.schemaGaps || [];
  const gaps = new Set(schemaGaps.flatMap(gap => gap.tables));
  const yesterday = [
    { key: 'uniques', label: 'Уникальные посетители', table: 'visitor_hashes_daily', now: series[12].visitors ?? 0, before: series[11].visitors ?? 0 },
    { key: 'views', label: 'Просмотры страниц', table: 'page_stats_daily', now: series[12].views ?? 0, before: series[11].views ?? 0 },
    { key: 'leads', label: 'Заявки', table: 'leads', now: series[12].leads ?? 0, before: series[11].leads ?? 0 },
  ].filter(row => !gaps.has(row.table));
  const leadsPrevious = series.slice(0, 7).reduce((sum, point) => sum + (point.leads ?? 0), 0);
  const maxSource = Math.max(1, ...(data?.sources || []).map(row => row.leads));

  const pageTitle = useCallback((path: string): string => {
    const match = path.match(/^\/(blog|cases)\/(.+)$/);
    if (match) {
      const article = articles.find((item) => item.slug === match[2]);
      if (article) return article.title;
    }
    return path === '/' ? 'Главная' : path;
  }, [articles]);

  // Одна фраза вместо чтения всех карточек: что именно горит прямо сейчас.
  const headline = useMemo(() => {
    if (!data?.success) return 'Рабочая сводка появится, когда подключится база.';
    const critical = items.filter((item) => item.level === 'critical').length;
    const shown = focus.filter((item) => item.kind === 'lead_overdue' || item.kind === 'task_overdue').length;
    // Список фокуса ограничен (до 5 шагов и 10 задач), а заголовок говорит о
    // всех срочных делах (DA-95): полное число берётся из сводки сервера.
    const totalUrgent = (data.summary?.overdueActions ?? 0) + (data.summary?.tasksOverdue ?? 0);
    const urgent = Math.max(shown, totalUrgent);
    if (urgent > 0) {
      // Местоимение согласуется по тому же правилу, что и глагол: у «21 дело»
      // оно единственного числа, а не «начни с них».
      const head = `${plural(urgent, ['Горит', 'Горят', 'Горят'])} ${urgent} ${plural(urgent, ['дело', 'дела', 'дел'])}`;
      return shown < urgent
        ? `${head} — в списке первые ${shown}, начни с них.`
        : `${head} — начни с ${plural(urgent, ['него', 'них', 'них'])}.`;
    }
    if (critical > 0) {
      return `${critical} ${plural(critical, ['блок требует', 'блока требуют', 'блоков требуют'])} решения.`;
    }
    if (focus.length > 0) {
      return `Срочного нет, в работе ${focus.length} ${plural(focus.length, ['дело', 'дела', 'дел'])}.`;
    }
    return 'Сводка сайта и ближайшие рабочие задачи.';
  }, [data?.success, data?.summary, focus, items]);

  const plannerProgress = data?.planner && data.planner.total > 0
    ? Math.round((data.planner.done / data.planner.total) * 100)
    : null;

  // Очередь досылки — штатное состояние, у неё своя плитка; тревожит только
  // фактическая ошибка Meta или события, которые уже некуда повторять.
  const capiAvailable = Boolean(capi) && !gaps.has('meta_outbox') && !gaps.has('meta_capi_diagnostics');
  const capiOk = capiAvailable && capi!.failed24h === 0 && Number(health?.outboxDead || 0) === 0;

  return (
    <div className="admin-stack admin-stack--lg today">
      {/* Ноль и «таблицы ещё нет» на экране выглядят одинаково — говорим прямо. */}
      {schemaGaps.length > 0 ? (
        <div className="admin-notice admin-notice--warning" role="status">
          <strong>Часть цифр ниже пока не считается.</strong>{' '}
          {schemaGaps.map((gap) => `${gap.tables.join(', ')} — миграция ${gap.migration}`).join('; ')}.
          Примените эти миграции к production D1, тогда сводка заполнится.
        </div>
      ) : null}
      <header className="today-heading">
        <div>
          <h2 id="admin-today-title">Сегодня</h2>
          <p>{todayLabel()}</p>
        </div>
        <div className="today-heading__actions">
          {plannerProgress !== null && data?.planner && (
            <button type="button" className="today-heading__progress" onClick={() => onNavigate('planner')}
              aria-label={`План на сегодня: выполнено ${data.planner.done} из ${data.planner.total}, открыть планер`}>
              <span style={{ background: `conic-gradient(var(--adm-primary) ${plannerProgress}%, var(--adm-border-subtle) 0)` }} />
              План {data.planner.done}/{data.planner.total}
            </button>
          )}
          <button type="button" className="admin-button today-heading__refresh" onClick={() => void load()} disabled={loading}
            aria-label={loading ? 'Обновляю' : 'Обновить сводку'}
            title={data?.generatedAt ? 'Обновлено в ' + new Date(data.generatedAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : 'Обновить'}>
            <RefreshCw className={loading ? 'animate-spin' : ''} aria-hidden="true" />
          </button>
          <button type="button" className="admin-button admin-button--primary" onClick={() => {
            const input = document.getElementById('admin-today-plan-input');
            if (!input || input.matches(':disabled')) return onNavigate('planner');
            input.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
            input.focus({ preventScroll: true });
          }}><Plus aria-hidden="true" /> Задача</button>
        </div>
      </header>

      {todayError && data?.success && <div className="admin-notice admin-notice--warning" role="alert">{todayError} Показана последняя рабочая сводка.</div>}
      {statsError && <div className="admin-notice admin-notice--warning" role="alert">{statsError}{stats ? ' Показаны последние полученные цифры.' : ''}</div>}

      {!data?.success && !loading && (
        <div className="admin-empty">
          <CircleDot aria-hidden="true" />
          <div>
            <strong>{data?.localOnly ? 'Рабочая сводка доступна на production' : 'Не удалось загрузить рабочую сводку'}</strong>
            <p>{todayError || data?.error || 'Для этого экрана требуется подключённая Cloudflare D1.'}</p>
          </div>
        </div>
      )}

      {(data?.success || totals) && <div className="today-overview">
        {data?.success && <TodayGlobe countries={data.countries} onNavigate={() => onNavigate('leads')} />}
        {totals && <div className="today-overview__stats">
          <div className="today-metrics">
            {!gaps.has('leads') && <StatTile
              icon={<Inbox aria-hidden="true" />} title="Заявки"
              value={<CountUpValue value={totals.leads7} />}
              detail={totals.leadsNew > 0 ? `7 дней · ${totals.leadsNew} ${plural(totals.leadsNew, ['ждёт', 'ждут', 'ждут'])} ответа` : '7 дней · все в работе'}
              delta={<DeltaBadge current={totals.leads7} previous={leadsPrevious} label="Заявки" />}
              spark={series.slice(-7).map(point => point.leads)} sparkSlot={1}
            />}
            {!gaps.has('page_stats_daily') && <StatTile
              icon={<TrendingUp aria-hidden="true" />} title="Просмотры"
              value={<CountUpValue value={totals.views7} />}
              detail="7 дней · все страницы"
              delta={<DeltaBadge current={totals.views7} previous={totals.views7Prev} label="Просмотры" />}
              spark={series.slice(-7).map(point => point.views)} sparkSlot={2}
            />}
            {!gaps.has('visitor_hashes_daily') && <StatTile
              icon={<Users aria-hidden="true" />} title="Уникальные"
              value={<CountUpValue value={totals.uniques7} />}
              detail="Сумма по дням за неделю"
              delta={<DeltaBadge current={totals.uniques7} previous={totals.uniques7Prev} label="Уникальные" />}
              spark={series.slice(-7).map(point => point.visitors)} sparkSlot={5}
            />}
          </div>
          <TodayTrend points={series} gaps={gaps} />
        </div>}
      </div>}

      <div className="today-flow">
        <div className="today-work">
          <div className="today-stack today-inbox">
            {data?.success && (
              <section className="admin-panel adm-card today-focus">
                <header className="adm-card__head adm-card__head--row">
                  <div>
                    <h3 className="admin-card-title"><Sparkles aria-hidden="true" /> Фокус дня</h3>
                    <p className="admin-hint today-hero__headline">{headline}</p>
                  </div>
                  {focus.length > 6 && (
                    <button type="button" className="admin-button admin-button--quiet" onClick={() => setShowAllFocus((value) => !value)}>
                      {showAllFocus ? 'Свернуть' : `Показать все ${focus.length}`}
                    </button>
                  )}
                </header>

                {focus.length === 0 ? (
                  <div className="admin-empty admin-empty--success">
                    <CheckCircle2 aria-hidden="true" />
                    <div>
                      <strong>В заявках срочных дел нет</strong>
                      <p>Новые заявки обработаны.</p>
                    </div>
                  </div>
                ) : (
                  <ul className="today-focus__list">
                    {shownFocus.map((item) => {
                      const ui = focusUi(item.kind);
                      const Icon = ui.icon;
                      const when = timeLabel(item.kind, item.when);
                      return (
                        <li key={item.id}>
                          <button type="button" className={`today-focus__item is-${ui.tone}`} onClick={() => {
                            if (item.leadId && onWorkspaceNavigate) onWorkspaceNavigate({ section: 'leads', leadId: item.leadId });
                            else onNavigate(item.destination);
                          }}>
                            <span className="today-focus__icon" aria-hidden="true"><Icon /></span>
                            <span className="today-focus__body">
                              <span className="today-focus__title">{item.title}</span>
                              <span className="today-focus__subtitle">{item.subtitle}</span>
                            </span>
                            <span className="today-focus__meta">
                              {!item.subtitle?.startsWith(ui.label) && <span className="today-focus__kind">{ui.label}</span>}
                              {when ? <span className="today-focus__when">{when}</span> : null}
                            </span>
                            <ArrowRight className="today-focus__go" aria-hidden="true" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            )}
            <nav className="admin-panel adm-card today-shortcuts" aria-label="Быстрый переход">
              <h3 className="admin-card-title">Быстрый переход</h3>
              <div className="today-quick">
                {QUICK_ACTIONS.map((action) => (
                  <button key={action.destination} type="button" onClick={() => onNavigate(action.destination)}>
                    <action.icon aria-hidden="true" />
                    {action.label}
                  </button>
                ))}
              </div>
            </nav>
            <StatTile
              icon={<ListChecks aria-hidden="true" />}
              title="Задачи в работе"
              value={<CountUpValue value={data?.summary?.tasksOpen ?? null} />}
              detail={data?.summary?.tasksOverdue === undefined ? 'Данные о задачах недоступны.' : data.summary.tasksOverdue > 0
                ? `${formatNumber(data?.summary?.tasksOverdue)} просрочено.`
                : 'Просроченных задач нет.'}
            />
          </div>
          <div className="today-stack today-agenda">
            {data?.success && data.planner && (
              <TodayPlan
                password={password}
                tasks={data.planner.tasks || []}
                weekStart={data.planner.weekStart}
                dayIndex={data.planner.dayIndex}
                streak={data.planner.streak || 0}
                queue={plannerQueue}
                onNavigate={() => onNavigate('planner')}
                onSaved={() => void load()}
              />
            )}
            {data?.success && data.planner && (
              <TodayNote
                password={password}
                notes={data.planner.notes || []}
                weekStart={data.planner.weekStart}
                dayIndex={data.planner.dayIndex}
                queue={plannerQueue}
                onSaved={() => void load()}
              />
            )}
          </div>
          <div className="today-stack today-activity">
            {(data?.sources || []).length > 0 && (
              <section className="admin-panel adm-card today-sources" aria-label="Откуда приходят заявки">
                <header className="adm-card__head adm-card__head--row">
                  <h3 className="admin-card-title"><Target aria-hidden="true" /> Источники</h3>
                  <span className="today-sources__period">30 дней</span>
                </header>
                <ul className="today-sources__list" aria-label="Источники заявок, список прокручивается" tabIndex={0}>
                  {(data?.sources || []).map((row) => (
                    <li key={row.source}>
                      <span className="today-sources__name">{sourceName(row.source)}</span>
                      <span className="today-sources__track" aria-hidden="true"><span style={{ width: (row.leads / maxSource * 100) + '%' }} /></span>
                      <span className="today-sources__leads" aria-label={`Заявок — ${row.leads}`}>{formatNumber(row.leads)}</span>
                      <span className="today-sources__price">
                        {row.costPerLead != null
                          ? `${row.costPerLead.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ${row.currency} за заявку`
                          : 'расход не введён'}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {stats && (
              <AdminPanel className="adm-card today-pages">
                <header className="adm-card__head">
                  <h3 className="admin-card-title"><BarChart3 aria-hidden /> Топ страниц за 7 дней</h3>
                </header>
                {(stats.topPages || []).length === 0 ? (
                  <p className="admin-muted">{gaps.has('page_stats_daily') ? 'Рейтинг недоступен: статистика страниц не подключена.' : 'За последние 7 дней просмотров не было.'}</p>
                ) : (
                  <ul className="today-rank">
                    {(stats.topPages || []).map((page, index) => (
                      <li key={page.page_path}>
                        <span className="today-rank__index">{index + 1}</span>
                        <span className="today-rank__label" title={page.page_path}>{pageTitle(page.page_path)}</span>
                        <span className="today-rank__value">{formatNumber(page.views)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </AdminPanel>
            )}
          </div>
        </div>

        <div className="today-pair">
          <div className="today-stack today-deals">
            <WorkspaceFocus password={password} onNavigate={onWorkspaceNavigate} />
            {stats && (
              <AdminPanel className="adm-card today-recent">
                <header className="adm-card__head adm-card__head--row">
                  <h3 className="admin-card-title"><Inbox aria-hidden /> Последние заявки</h3>
                  <button type="button" className="admin-button admin-button--quiet" onClick={() => onNavigate('leads')}>
                    Все сделки <ArrowRight aria-hidden="true" />
                  </button>
                </header>
                {(stats.recentLeads || []).length === 0 ? (
                  <p className="admin-muted">{gaps.has('leads') ? 'Список заявок недоступен.' : 'Заявок пока нет.'}</p>
                ) : (
                  <ul className="today-leads">
                    {(stats.recentLeads || []).map((lead) => {
                      const status = LEAD_STATUS_LABELS[lead.status] || LEAD_STATUS_LABELS.new;
                      return (
                        <li key={lead.id}>
                          <button type="button" onClick={() => onWorkspaceNavigate ? onWorkspaceNavigate({ section: 'leads', leadId: lead.id }) : onNavigate('leads')}>
                            <span className="today-leads__name">{lead.name || 'Без имени'}</span>
                            <span className="today-leads__meta">
                              {[lead.service, lead.budget].filter(Boolean).join(' · ') || 'Без деталей'}
                            </span>
                            <span className={`today-leads__status ${status.tone}`}>{status.label}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </AdminPanel>
            )}
            {items.length > 0 && (
              <section className="admin-panel adm-card">
                <header className="adm-card__head">
                  <h3 className="admin-card-title"><AlertTriangle aria-hidden /> Требует решения</h3>

                </header>
                <div className="today-cards">
                  {items.map((item) => {
                    const ui = LEVEL_UI[item.level];
                    const Icon = ui.icon;
                    return (
                      <button key={item.id} type="button" className={`today-card is-${item.level}`} onClick={() => onNavigate(item.destination)}>
                        <span className="today-card__top">
                          <span className="today-card__level"><Icon aria-hidden="true" />{ui.label}</span>
                          <span className="today-card__count">{item.count}</span>
                        </span>
                        <strong>{item.title}</strong>
                        <span className="today-card__detail">{item.detail}</span>
                        <span className="today-card__link">Открыть <ArrowUpRight aria-hidden="true" /></span>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}
          </div>
          <div className="today-stack today-results">
            <AdminAlerts password={password} onNavigate={(destination) => onNavigate(destination as Destination)} />
            {yesterday.some((row) => row.now > 0 || row.before > 0) && (
              <section className="admin-panel adm-card today-delta" aria-label="Что изменилось со вчера">
                <header className="adm-card__head">
                  <h3 className="admin-card-title"><TrendingUp aria-hidden="true" /> Что изменилось со вчера</h3>
                  <p className="admin-hint">Вчера к позавчера. Заявки по местному времени, трафик по UTC.</p>
                </header>
                <ul className="today-delta__list">
                  {yesterday.map((row) => {
                    const diff = row.now - row.before;
                    const tone = diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat';
                    return (
                      <li key={row.key} data-tone={tone}>
                        <span className="today-delta__label">{row.label}</span>
                        <strong className="today-delta__value">{formatNumber(row.now)}</strong>
                        <span className="today-delta__diff">
                          {diff === 0 ? 'как позавчера' : `${diff > 0 ? '+' : '−'}${formatNumber(Math.abs(diff))} против позавчера`}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
            <TodayGoal password={password} onNavigate={() => onNavigate('goals')} />
            {(capi || health) && (
              <section className="admin-panel adm-card">
                <header className="adm-card__head">
                  <h3 className="admin-card-title"><Activity aria-hidden="true" /> Здоровье системы</h3>
                  <p className="admin-hint">Доставка событий и уведомлений.</p>
                </header>
                <div className="today-health">
                  <div className={capiOk ? 'is-ok' : 'is-warn'}>
                    <Activity aria-hidden="true" />
                    <span>Meta CAPI за сутки</span>
                    <strong>{!capiAvailable ? 'нет данных' : capiOk ? 'в порядке' : 'нужна проверка'}</strong>
                    <em>{capiAvailable ? <>{formatNumber(capi?.sent24h ?? null)} отправлено · {formatNumber(capi?.failed24h ?? null)} {plural(Number(capi?.failed24h || 0), ['ошибка', 'ошибки', 'ошибок'])}</> : 'Проверьте источник статистики'}</em>
                  </div>
                  {/*
                    Жёлтым — только когда событие уже не ушло с первого раза
                    (status='retry'). Просто ожидающая очередь — штатная работа
                    досылки, и это ровно то правило, по которому сервер ставит
                    уровень своей карточке. Раньше плитка желтела от любого
                    непустого списка, то есть почти всегда, и владелец привыкал
                    не замечать предупреждений.
                  */}
                  <div className={Number(health?.outboxRetry || 0) > 0 ? 'is-warn' : 'is-ok'}>
                    <Clock3 aria-hidden="true" />
                    <span>Очередь досылки</span>
                    <strong>{formatNumber((health?.outboxPending || 0) + (health?.outboxRetry || 0))}</strong>
                    <em>
                      {Number(health?.outboxRetry || 0) > 0
                        ? `${formatNumber(health?.outboxRetry ?? 0)} с повторной попыткой`
                        : 'ожидают отправки'}
                    </em>
                  </div>
                  <div className={Number(health?.outboxDead || 0) > 0 ? 'is-alarm' : 'is-ok'}>
                    <AlertTriangle aria-hidden="true" />
                    <span>Остановленные события</span>
                    <strong>{formatNumber(health?.outboxDead ?? 0)}</strong>
                    {/* При нуле подпись про диагностику читалась как тревога. */}
                    <em>{Number(health?.outboxDead || 0) > 0 ? 'исчерпаны попытки — нужна диагностика' : 'ни одно событие не потеряно'}</em>
                  </div>
                  <div className={Number(health?.telegramMissing || 0) > 0 ? 'is-warn' : 'is-ok'}>
                    <Send aria-hidden="true" />
                    <span>Telegram-уведомления</span>
                    <strong>{formatNumber(health?.telegramMissing ?? 0)}</strong>
                    <em>заявок без подтверждения за 7 дней</em>
                  </div>
                </div>
              </section>
            )}
          </div>
        </div>
      </div>

      <p className="admin-meta">
        В уникальных учитываются посетители с согласием на аналитику или маркетинг. Один человек в разные дни считается заново.
      </p>
    </div>
  );
}
