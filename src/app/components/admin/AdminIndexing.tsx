import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, CheckCircle2, Clock3, Copy, ExternalLink,
  Globe, History, Info, Play, Radar, RefreshCw, Search, Send,
  ServerCog, Sparkles, X,
} from 'lucide-react';
import { AdminSectionSkeleton, notify } from './AdminFeedback';
import type {
  GscSitemapSummary,
  IndexingRunRecord,
  IndexingSettings,
  InventoryUrlItem,
} from '../../../../functions/_lib/seo-indexing';

interface AdminIndexingProps {
  password: string;
}

interface IndexingStats {
  totalUrls: number;
  articlesCount: number;
  casesCount: number;
  staticCount: number;
  publishedTodayCount: number;
  scheduledFutureCount: number;
  pendingIndexNowCount: number;
  sentIndexNowCount: number;
  googleInspectedCount: number;
  googleIndexedCount: number;
  googleNotIndexedCount: number;
  bingSentCount: number;
  yandexSentCount: number;
}

interface IndexingConfigStatus {
  gscConfigured: boolean;
  gscClientEmail: string | null;
  gscProperty: string;
  indexNowConfigured: boolean;
  indexNowKeyLocation: string;
  bingConfigured: boolean;
  yandexConfigured: boolean;
  deployHookConfigured: boolean;
  edgePurgeConfigured: boolean;
  cronSecretConfigured: boolean;
}

interface IndexingApiPayload {
  success: boolean;
  error?: string;
  migration?: string;
  siteUrl: string;
  sitemapUrl: string;
  rssUrl: string;
  todayDay: string;
  tashkentNow: { day: string; hour: number; minute: number; minuteOfDay: number };
  settings: IndexingSettings;
  gscSitemap: GscSitemapSummary;
  stats: IndexingStats;
  nextBatch: string[];
  config: IndexingConfigStatus;
  items: InventoryUrlItem[];
  runs: IndexingRunRecord[];
}

type IndexingTab = 'pages' | 'connections' | 'runs';
type PageFilter =
  | 'all'
  | 'pending'
  | 'today'
  | 'articles'
  | 'cases'
  | 'google_indexed'
  | 'google_missing'
  | 'google_unchecked';

function formatTashkentDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(iso)
    ? `${iso.replace(' ', 'T')}Z`
    : iso;
  const ts = Date.parse(normalized);
  if (!Number.isFinite(ts)) return iso;
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Asia/Tashkent',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ts));
}

function formatGoogleCoverageLabel(state: string | null | undefined, verdict: string | null | undefined): {
  label: string;
  tone: 'ok' | 'warn' | 'muted' | 'err';
} {
  if (!verdict && !state) return { label: 'Не проверялось', tone: 'muted' };
  const raw = String(state || '');
  const lower = raw.toLowerCase();
  if (verdict === 'PASS') return { label: raw || 'Проиндексировано', tone: 'ok' };
  if (lower.includes('обнаружен') || lower.includes('discovered') || lower.includes('просканирован') || lower.includes('crawled')) {
    return { label: raw, tone: 'warn' };
  }
  if (lower.includes('неизвест') || lower.includes('unknown')) {
    return { label: 'Неизвестно Google', tone: 'warn' };
  }
  if (verdict === 'FAIL' || verdict === 'PARTIAL') {
    return { label: raw || 'Требует внимания', tone: 'err' };
  }
  return { label: raw || 'Не в индексе', tone: 'warn' };
}

function formatTriggerLabel(source: string): string {
  if (source === 'cron') return 'Авто (конец дня)';
  if (source === 'publish') return 'При публикации';
  return 'Вручную';
}

function formatChannelLabel(channel: string): string {
  switch (channel) {
    case 'daily': return 'Дневной пакет';
    case 'sitemap': return 'Sitemap и кэш';
    case 'gsc_sitemap': return 'Google Sitemap';
    case 'google_inspect': return 'Проверка Google URL';
    case 'indexnow': return 'IndexNow (Bing/Яндекс)';
    case 'bing': return 'Bing API';
    case 'yandex': return 'Яндекс Переобход';
    case 'deploy': return 'Пересборка статики';
    default: return channel;
  }
}

export default function AdminIndexing({ password }: AdminIndexingProps) {
  const [data, setData] = useState(null as IndexingApiPayload | null);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState(null as string | null);
  const [error, setError] = useState(null as string | null);
  const [migration, setMigration] = useState('');
  const [activeTab, setActiveTab] = useState('pages' as IndexingTab);
  const [searchQuery, setSearchQuery] = useState('');
  const [pageFilter, setPageFilter] = useState('all' as PageFilter);
  const [selectedUrls, setSelectedUrls] = useState([] as string[]);
  const [lastHint, setLastHint] = useState(null as string | null);

  // Локальная форма настроек авто-индексации
  const [autoEnabled, setAutoEnabled] = useState(true);
  const [scheduleHour, setScheduleHour] = useState('22');
  const [scheduleMinute, setScheduleMinute] = useState('30');
  const [dailyLimit, setDailyLimit] = useState('20');
  const [pingIndexNow, setPingIndexNow] = useState(true);
  const [pingGscSitemap, setPingGscSitemap] = useState(true);
  const [pingBingApi, setPingBingApi] = useState(false);
  const [pingYandexApi, setPingYandexApi] = useState(false);
  const [triggerDeployHook, setTriggerDeployHook] = useState(true);

  const requestSeq = useRef(0);
  const abortRef = useRef(null as AbortController | null);

  const syncFormFromSettings = useCallback((settings: IndexingSettings) => {
    setAutoEnabled(settings.autoEnabled);
    setScheduleHour(String(settings.scheduleHour).padStart(2, '0'));
    setScheduleMinute(String(settings.scheduleMinute).padStart(2, '0'));
    setDailyLimit(String(settings.dailyLimit));
    setPingIndexNow(settings.pingIndexNow);
    setPingGscSitemap(settings.pingGscSitemap);
    setPingBingApi(settings.pingBingApi);
    setPingYandexApi(settings.pingYandexApi);
    setTriggerDeployHook(settings.triggerDeployHook);
  }, []);

  const loadData = useCallback(async (withGsc = true) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++requestSeq.current;
    setLoading(true);
    setError(null);

    try {
      const query = withGsc ? '' : '?gsc=0';
      const res = await fetch(`/api/admin/indexing${query}`, {
        headers: { 'X-Admin-Password': password },
        credentials: 'same-origin',
        cache: 'no-store',
        signal: controller.signal,
      });
      const payload = await res.json().catch(() => null) as IndexingApiPayload | null;
      if (controller.signal.aborted) return;

      if (res.status === 503 && payload?.migration) {
        if (seq === requestSeq.current) {
          setMigration(payload.migration);
          setData(null);
        }
        return;
      }

      if (!res.ok || !payload?.success) {
        throw new Error(payload?.error || `Ошибка загрузки (${res.status})`);
      }

      if (seq === requestSeq.current) {
        setMigration('');
        setData(payload);
        syncFormFromSettings(payload.settings);
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      if (seq === requestSeq.current) {
        setError(err instanceof Error ? err.message : 'Ошибка соединения с сервером');
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      if (seq === requestSeq.current) setLoading(false);
    }
  }, [password, syncFormFromSettings]);

  useEffect(() => {
    void loadData(true);
    return () => {
      requestSeq.current += 1;
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, [loadData]);

  const runAction = async (
    action: string,
    payload: Record<string, unknown> = {},
    successTitle?: string,
  ) => {
    setBusyAction(action);
    setLastHint(null);
    try {
      const res = await fetch('/api/admin/indexing', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Admin-Password': password,
        },
        credentials: 'same-origin',
        body: JSON.stringify({ action, ...payload }),
      });
      const json = await res.json().catch(() => null) as {
        success?: boolean;
        summary?: string;
        error?: string;
        hint?: string;
        migration?: string;
      } | null;

      if (res.status === 503 && json?.migration) {
        setMigration(json.migration);
        notify.error('Требуется обновление базы', `Примените миграцию ${json.migration}`);
        return;
      }

      if (json?.hint) setLastHint(json.hint);

      if (!res.ok || !json?.success) {
        const msg = json?.error || json?.summary || `Операция завершилась с кодом ${res.status}`;
        notify.error(msg, json?.hint);
        await loadData(action === 'submit_gsc_sitemap');
        return;
      }

      notify.success(successTitle || json?.summary || 'Готово');
      if (action === 'send_indexnow' || action === 'inspect_google' || action === 'run_daily_now') {
        setSelectedUrls([]);
      }
      await loadData(action === 'submit_gsc_sitemap' || action === 'run_daily_now');
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Не удалось выполнить запрос');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveSettings = async (event: React.FormEvent) => {
    event.preventDefault();
    await runAction(
      'save_settings',
      {
        settings: {
          autoEnabled,
          scheduleHour: Number(scheduleHour) || 0,
          scheduleMinute: Number(scheduleMinute) || 0,
          dailyLimit: Math.min(200, Math.max(1, Number(dailyLimit) || 20)),
          pingIndexNow,
          pingGscSitemap,
          pingBingApi,
          pingYandexApi,
          triggerDeployHook,
        },
      },
      'Настройки авто-индексации сохранены',
    );
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify.success(`${label} скопирован`);
    } catch {
      notify.error('Не удалось скопировать текст');
    }
  };

  const filteredItems = useMemo(() => {
    if (!data?.items) return [];
    const q = searchQuery.trim().toLowerCase();
    return data.items.filter((item) => {
      if (pageFilter === 'pending' && !item.needsIndexNow) return false;
      if (pageFilter === 'today' && !item.publishedToday) return false;
      if (pageFilter === 'articles' && item.kind !== 'article') return false;
      if (pageFilter === 'cases' && item.kind !== 'case') return false;
      if (pageFilter === 'google_indexed' && item.state?.googleVerdict !== 'PASS') return false;
      if (
        pageFilter === 'google_missing'
        && (!item.state?.googleInspectedAt || item.state?.googleVerdict === 'PASS')
      ) return false;
      if (pageFilter === 'google_unchecked' && Boolean(item.state?.googleInspectedAt)) return false;

      if (q) {
        return item.title.toLowerCase().includes(q)
          || item.path.toLowerCase().includes(q)
          || (item.state?.googleCoverageState || '').toLowerCase().includes(q);
      }
      return true;
    });
  }, [data?.items, pageFilter, searchQuery]);

  const selectedSet = useMemo(() => new Set(selectedUrls), [selectedUrls]);

  const toggleSelect = (url: string) => {
    setSelectedUrls((prev) => (prev.includes(url) ? prev.filter((item) => item !== url) : [...prev, url]));
  };

  const toggleSelectVisible = () => {
    const visibleUrls = filteredItems.slice(0, 50).map((item) => item.url);
    const allSelected = visibleUrls.length > 0 && visibleUrls.every((url) => selectedSet.has(url));
    if (allSelected) {
      const visibleSet = new Set(visibleUrls);
      setSelectedUrls((prev) => prev.filter((url) => !visibleSet.has(url)));
    } else {
      setSelectedUrls((prev) => Array.from(new Set([...prev, ...visibleUrls])).slice(0, 100));
    }
  };

  const workerCronSnippet = `// Добавить внутрь scheduled() вашего Cloudflare Worker (meta-outbox-cron)
const indexingRes = await fetch('https://www.whalewzrd.com/api/seo-indexing-run', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'x-meta-debug-secret': env.META_CAPI_DEBUG_SECRET,
  },
  body: '{}',
});`;

  if (migration) {
    return (
      <div className="admin-gsc-container">
        <div className="admin-notice admin-notice--warning" role="alert">
          <strong>Раздел «Индексация и Sitemap» ждёт обновления базы</strong>
          <p>
            Примените миграцию <code>{migration}</code> в разделе «Миграции» или на сервере базы — до этого настройки авто-отправки в конце дня, дневные лимиты, статусы Google и журнал отправок негде сохранять.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="admin-gsc-container">
      {/* Шапка раздела */}
      <div className="admin-gsc-header">
        <div className="admin-gsc-title-block">
          <div className="admin-gsc-title-row">
            <h2 className="admin-gsc-title">
              <Radar className="admin-gsc-title-icon" aria-hidden="true" />
              <span>Индексация и Sitemap</span>
            </h2>
            {data && (data.settings.autoEnabled ? (
              <span className="admin-gsc-status-pill admin-gsc-status-pill--active">
                <Clock3 size={13} aria-hidden="true" />
                Авто в {String(data.settings.scheduleHour).padStart(2, '0')}:{String(data.settings.scheduleMinute).padStart(2, '0')} (Ташкент)
              </span>
            ) : (
              <span className="admin-gsc-status-pill admin-gsc-status-pill--demo">
                <Info size={13} aria-hidden="true" />
                Авто-отправка выключена
              </span>
            ))}
          </div>
          <p className="admin-gsc-subtitle">
            Обновление Sitemap и кэша, бережная отправка новых статей без «массового залива», проверка индексации Google и автопрогон в конце дня.
          </p>
        </div>

        <div className="admin-gsc-actions">
          {data && (
            <>
              <a
                href={data.sitemapUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="admin-button admin-button--secondary admin-button--compact"
              >
                <span>sitemap.xml</span>
                <ExternalLink size={13} aria-hidden="true" />
              </a>
              <a
                href={data.rssUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="admin-button admin-button--secondary admin-button--compact"
              >
                <span>RSS</span>
                <ExternalLink size={13} aria-hidden="true" />
              </a>
            </>
          )}
          <button
            type="button"
            onClick={() => void loadData(true)}
            disabled={loading || Boolean(busyAction)}
            className="admin-button"
          >
            <RefreshCw className={loading ? 'animate-spin' : ''} size={15} aria-hidden="true" />
            <span>{loading ? 'Обновление…' : 'Обновить'}</span>
          </button>
        </div>
      </div>

      {loading && !data && <AdminSectionSkeleton tiles={4} rows={5} />}

      {error && (
        <div className="admin-notice admin-notice--warning" role="alert">
          <strong>Не удалось загрузить данные индексации</strong>
          <p>{error}</p>
        </div>
      )}

      {lastHint && (
        <div className="admin-notice admin-notice--warning" role="status">
          <strong>Подсказка по доступу</strong>
          <p>{lastHint}</p>
        </div>
      )}

      {data && (
        <>
          {/* KPI-сводка */}
          <div className="admin-gsc-kpi-grid">
            <div className="admin-gsc-kpi-card">
              <div className="admin-gsc-kpi-label">Страниц в Sitemap сейчас</div>
              <div className="admin-gsc-kpi-value">{data.stats.totalUrls}</div>
              <div className="admin-gsc-kpi-subtext">
                {data.stats.articlesCount} статей · {data.stats.casesCount} кейсов · {data.stats.staticCount} разделов
                {data.stats.scheduledFutureCount > 0 ? ` · +${data.stats.scheduledFutureCount} запланировано` : ''}
              </div>
            </div>

            <div className="admin-gsc-kpi-card">
              <div className="admin-gsc-kpi-label">Ждут отправки в поисковики</div>
              <div className="admin-gsc-kpi-value">{data.stats.pendingIndexNowCount}</div>
              <div className="admin-gsc-kpi-subtext">
                Вышли сегодня: {data.stats.publishedTodayCount} · Отправлено: {data.stats.sentIndexNowCount}
              </div>
            </div>

            <div className="admin-gsc-kpi-card">
              <div className="admin-gsc-kpi-label">Статус в Google (выборка)</div>
              <div className="admin-gsc-kpi-value">
                {data.stats.googleIndexedCount} / {data.stats.googleInspectedCount}
              </div>
              <div className="admin-gsc-kpi-subtext">
                В индексе / проверено{data.stats.googleNotIndexedCount > 0 ? ` · ждут обхода: ${data.stats.googleNotIndexedCount}` : ''}
              </div>
            </div>

            <div className="admin-gsc-kpi-card">
              <div className="admin-gsc-kpi-label">Sitemap в Google</div>
              <div className="admin-gsc-kpi-value">
                {data.gscSitemap.sitemapFound
                  ? (data.gscSitemap.errors > 0 ? `Ошибок: ${data.gscSitemap.errors}` : 'Принят')
                  : data.config.gscConfigured
                    ? 'Нет статуса'
                    : 'Не подключён'}
              </div>
              <div className="admin-gsc-kpi-subtext">
                {data.gscSitemap.lastDownloaded
                  ? `Скачан: ${formatTashkentDateTime(data.gscSitemap.lastDownloaded)}`
                  : data.gscSitemap.lastSubmitted
                    ? `Отправлен: ${formatTashkentDateTime(data.gscSitemap.lastSubmitted)}`
                    : data.gscSitemap.error || 'Нажмите «Отправить Sitemap в Google»'}
              </div>
            </div>
          </div>

          {/* Панель ручных действий + авторасписание */}
          <div className="admin-idx-top-grid">
            <div className="admin-card admin-idx-panel">
              <div className="admin-idx-panel-head">
                <div>
                  <h3 className="admin-gsc-card-title">Ручные действия</h3>
                  <p className="admin-gsc-card-subtitle">
                    Отправка идёт приоритетной очередью (сначала статьи за сегодня и каталоги, не больше дневного лимита).
                  </p>
                </div>
              </div>

              <div className="admin-idx-action-grid">
                <button
                  type="button"
                  className="admin-button admin-button--primary"
                  disabled={Boolean(busyAction)}
                  onClick={() => void runAction('run_daily_now')}
                >
                  <Play size={15} aria-hidden="true" />
                  <span>{busyAction === 'run_daily_now' ? 'Выполняю…' : 'Запустить дневную индексацию сейчас'}</span>
                </button>

                <button
                  type="button"
                  className="admin-button admin-button--secondary"
                  disabled={Boolean(busyAction)}
                  onClick={() => void runAction('refresh_sitemap')}
                >
                  <RefreshCw className={busyAction === 'refresh_sitemap' ? 'animate-spin' : ''} size={15} aria-hidden="true" />
                  <span>Обновить Sitemap и кэш</span>
                </button>

                <button
                  type="button"
                  className="admin-button admin-button--secondary"
                  disabled={Boolean(busyAction)}
                  onClick={() => void runAction('submit_gsc_sitemap')}
                >
                  <Globe size={15} aria-hidden="true" />
                  <span>Отправить Sitemap в Google</span>
                </button>

                <button
                  type="button"
                  className="admin-button admin-button--secondary"
                  disabled={Boolean(busyAction)}
                  onClick={() => void runAction('inspect_google', { limit: 15 })}
                >
                  <Search size={15} aria-hidden="true" />
                  <span>Проверить 15 URL в Google</span>
                </button>

                <button
                  type="button"
                  className="admin-button admin-button--secondary"
                  disabled={Boolean(busyAction)}
                  onClick={() => void runAction('send_indexnow', { limit: data.settings.dailyLimit })}
                >
                  <Send size={15} aria-hidden="true" />
                  <span>Отправить пакет в IndexNow</span>
                </button>

                {data.config.deployHookConfigured && (
                  <button
                    type="button"
                    className="admin-button admin-button--quiet"
                    disabled={Boolean(busyAction)}
                    onClick={() => void runAction('trigger_deploy')}
                  >
                    <Sparkles size={15} aria-hidden="true" />
                    <span>Пересобрать статические страницы</span>
                  </button>
                )}
              </div>

              {data.nextBatch.length > 0 ? (
                <p className="admin-meta">
                  В ближайшем пакете ({data.nextBatch.length} URL):{' '}
                  {data.nextBatch.slice(0, 3).map((u) => {
                    try {
                      return new URL(u).pathname;
                    } catch {
                      return u;
                    }
                  }).join(', ')}
                  {data.nextBatch.length > 3 ? ` и ещё ${data.nextBatch.length - 3}` : ''}.
                </p>
              ) : (
                <p className="admin-meta">
                  Все текущие статьи и разделы уже отправлены в IndexNow после последнего изменения — лишних пингов не будет.
                </p>
              )}
            </div>

            <form className="admin-card admin-idx-panel" onSubmit={handleSaveSettings}>
              <div className="admin-idx-panel-head">
                <div>
                  <h3 className="admin-gsc-card-title">Автоиндексация в конце дня</h3>
                  <p className="admin-gsc-card-subtitle">
                    Сейчас в Ташкенте {String(data.tashkentNow.hour).padStart(2, '0')}:{String(data.tashkentNow.minute).padStart(2, '0')}.
                    {data.settings.lastAutoRunAt ? ` Последний запуск: ${formatTashkentDateTime(data.settings.lastAutoRunAt)}.` : ''}
                  </p>
                </div>
              </div>

              <label className="admin-field admin-field--check">
                <input
                  type="checkbox"
                  checked={autoEnabled}
                  onChange={(e) => setAutoEnabled(e.target.checked)}
                />
                <span>Автоматически запускать индексацию раз в сутки после выхода статей</span>
              </label>

              <div className="admin-idx-form-row">
                <label className="admin-field">
                  <span className="admin-field__label">Час (Ташкент)</span>
                  <input
                    type="number"
                    min={0}
                    max={23}
                    className="admin-input"
                    value={scheduleHour}
                    onChange={(e) => setScheduleHour(e.target.value)}
                  />
                </label>
                <label className="admin-field">
                  <span className="admin-field__label">Минута</span>
                  <input
                    type="number"
                    min={0}
                    max={59}
                    className="admin-input"
                    value={scheduleMinute}
                    onChange={(e) => setScheduleMinute(e.target.value)}
                  />
                </label>
                <label className="admin-field">
                  <span className="admin-field__label">Лимит URL в сутки</span>
                  <input
                    type="number"
                    min={1}
                    max={200}
                    className="admin-input"
                    value={dailyLimit}
                    onChange={(e) => setDailyLimit(e.target.value)}
                  />
                </label>
              </div>

              <div className="admin-idx-checks-grid">
                <label className="admin-field admin-field--check">
                  <input type="checkbox" checked={pingIndexNow} onChange={(e) => setPingIndexNow(e.target.checked)} />
                  <span>IndexNow (Bing, Яндекс)</span>
                </label>
                <label className="admin-field admin-field--check">
                  <input type="checkbox" checked={pingGscSitemap} onChange={(e) => setPingGscSitemap(e.target.checked)} />
                  <span>Google Search Console Sitemap</span>
                </label>
                <label className="admin-field admin-field--check">
                  <input type="checkbox" checked={pingBingApi} onChange={(e) => setPingBingApi(e.target.checked)} />
                  <span>Bing Webmaster API {data.config.bingConfigured ? '' : '(ключ не задан)'}</span>
                </label>
                <label className="admin-field admin-field--check">
                  <input type="checkbox" checked={pingYandexApi} onChange={(e) => setPingYandexApi(e.target.checked)} />
                  <span>Яндекс Переобход {data.config.yandexConfigured ? '' : '(токен не задан)'}</span>
                </label>
                <label className="admin-field admin-field--check">
                  <input type="checkbox" checked={triggerDeployHook} onChange={(e) => setTriggerDeployHook(e.target.checked)} />
                  <span>Пересобирать статику при новых статьях {data.config.deployHookConfigured ? '' : '(хук не задан)'}</span>
                </label>
              </div>

              <div className="admin-idx-form-actions">
                <button
                  type="submit"
                  className="admin-button admin-button--primary"
                  disabled={Boolean(busyAction)}
                >
                  {busyAction === 'save_settings' ? 'Сохранение…' : 'Сохранить расписание'}
                </button>
              </div>
            </form>
          </div>

          {/* Навигация вкладок */}
          <div className="admin-gsc-tabs-bar" role="tablist" aria-label="Разделы индексации">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'pages'}
              className={`admin-gsc-tab-btn ${activeTab === 'pages' ? 'admin-gsc-tab-btn--active' : ''}`}
              onClick={() => setActiveTab('pages')}
            >
              <Globe size={15} aria-hidden="true" />
              <span>Страницы и статусы</span>
              <span className="admin-gsc-tab-counter">{data.items.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'connections'}
              className={`admin-gsc-tab-btn ${activeTab === 'connections' ? 'admin-gsc-tab-btn--active' : ''}`}
              onClick={() => setActiveTab('connections')}
            >
              <ServerCog size={15} aria-hidden="true" />
              <span>Подключения и авто-крон</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'runs'}
              className={`admin-gsc-tab-btn ${activeTab === 'runs' ? 'admin-gsc-tab-btn--active' : ''}`}
              onClick={() => setActiveTab('runs')}
            >
              <History size={15} aria-hidden="true" />
              <span>Журнал отправок</span>
              <span className="admin-gsc-tab-counter">{data.runs.length}</span>
            </button>
          </div>

          {/* Вкладка 1: Страницы и статусы */}
          {activeTab === 'pages' && (
            <div className="admin-card admin-gsc-table-card">
              <div className="admin-gsc-filter-row">
                <div className="admin-gsc-search-box">
                  <Search className="admin-gsc-search-icon" size={14} aria-hidden="true" />
                  <input
                    type="text"
                    className="admin-input admin-gsc-search-input"
                    placeholder="Поиск по заголовку, адресу или статусу Google…"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      className="admin-gsc-search-clear"
                      aria-label="Очистить поиск"
                      onClick={() => setSearchQuery('')}
                    >
                      <X size={13} aria-hidden="true" />
                    </button>
                  )}
                </div>

                <div className="admin-gsc-filter-chips">
                  {[
                    ['all', 'Все'],
                    ['pending', `Ждут отправки (${data.stats.pendingIndexNowCount})`],
                    ['today', `Сегодня (${data.stats.publishedTodayCount})`],
                    ['articles', 'Статьи'],
                    ['cases', 'Кейсы'],
                    ['google_indexed', 'В индексе Google'],
                    ['google_missing', 'Не в индексе Google'],
                    ['google_unchecked', 'Не проверялись'],
                  ].map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      className={`admin-pill ${pageFilter === key ? 'admin-pill--active' : ''}`}
                      onClick={() => setPageFilter(key as PageFilter)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {selectedUrls.length > 0 && (
                <div className="admin-idx-selection-bar">
                  <span>Выбрано страниц: <strong>{selectedUrls.length}</strong></span>
                  <div className="admin-idx-selection-actions">
                    <button
                      type="button"
                      className="admin-button admin-button--primary admin-button--compact"
                      disabled={Boolean(busyAction)}
                      onClick={() => void runAction('send_indexnow', { urls: selectedUrls })}
                    >
                      <Send size={13} aria-hidden="true" />
                      <span>Отправить в IndexNow</span>
                    </button>
                    <button
                      type="button"
                      className="admin-button admin-button--secondary admin-button--compact"
                      disabled={Boolean(busyAction)}
                      onClick={() => void runAction('inspect_google', { urls: selectedUrls.slice(0, 15) })}
                    >
                      <Search size={13} aria-hidden="true" />
                      <span>Проверить в Google (до 15)</span>
                    </button>
                    {data.config.bingConfigured && (
                      <button
                        type="button"
                        className="admin-button admin-button--secondary admin-button--compact"
                        disabled={Boolean(busyAction)}
                        onClick={() => void runAction('send_bing', { urls: selectedUrls })}
                      >
                        <span>Bing API</span>
                      </button>
                    )}
                    {data.config.yandexConfigured && (
                      <button
                        type="button"
                        className="admin-button admin-button--secondary admin-button--compact"
                        disabled={Boolean(busyAction)}
                        onClick={() => void runAction('send_yandex', { urls: selectedUrls.slice(0, 10) })}
                      >
                        <span>Яндекс API</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="admin-button admin-button--quiet admin-button--compact"
                      onClick={() => setSelectedUrls([])}
                    >
                      Снять выбор
                    </button>
                  </div>
                </div>
              )}

              <div className="admin-gsc-table-scroll">
                <table className="admin-gsc-table">
                  <thead>
                    <tr>
                      <th style={{ width: 42 }}>
                        <input
                          type="checkbox"
                          aria-label="Выбрать видимые страницы"
                          checked={
                            filteredItems.length > 0
                            && filteredItems.slice(0, 50).every((item) => selectedSet.has(item.url))
                          }
                          onChange={toggleSelectVisible}
                        />
                      </th>
                      <th style={{ textAlign: 'left' }}>Страница</th>
                      <th>Выход</th>
                      <th>IndexNow (Bing / Яндекс)</th>
                      <th>Статус в Google</th>
                      <th>Действия</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredItems.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="admin-gsc-empty-cell">
                          По выбранному фильтру страниц не найдено.
                        </td>
                      </tr>
                    ) : (
                      filteredItems.slice(0, 120).map((item) => {
                        const googleBadge = formatGoogleCoverageLabel(
                          item.state?.googleCoverageState,
                          item.state?.googleVerdict,
                        );
                        const inowStatus = !item.needsIndexNow
                          ? { label: 'Отправлено', tone: 'ok' as const }
                          : item.state?.indexnowStatus === 'error'
                            ? { label: 'Ошибка', tone: 'err' as const }
                            : item.state?.indexnowStatus === 'sent'
                              ? { label: 'Обновлено (ждёт)', tone: 'warn' as const }
                              : { label: 'Ждёт отправки', tone: 'warn' as const };
                        return (
                          <tr key={item.url}>
                            <td>
                              <input
                                type="checkbox"
                                aria-label={`Выбрать ${item.path}`}
                                checked={selectedSet.has(item.url)}
                                onChange={() => toggleSelect(item.url)}
                              />
                            </td>
                            <td style={{ textAlign: 'left' }}>
                              <div className="admin-idx-page-cell">
                                <span className="admin-gsc-query-text">{item.title}</span>
                                <a
                                  href={item.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="admin-gsc-page-link admin-idx-path-link"
                                >
                                  <span>{item.path}</span>
                                  <ExternalLink size={11} aria-hidden="true" />
                                </a>
                              </div>
                            </td>
                            <td className="admin-gsc-td-num">
                              <span>{item.publishedAt ? formatTashkentDateTime(item.publishedAt) : 'Статика'}</span>
                              {item.publishedToday && (
                                <span className="admin-idx-badge admin-idx-badge--ok" style={{ marginLeft: 6 }}>
                                  Сегодня
                                </span>
                              )}
                            </td>
                            <td className="admin-gsc-td-num">
                              <span
                                className={`admin-idx-badge admin-idx-badge--${inowStatus.tone}`}
                                title={item.state?.indexnowError || undefined}
                              >
                                {inowStatus.label}
                              </span>
                              {item.state?.indexnowSentAt && (
                                <div className="admin-meta">{formatTashkentDateTime(item.state.indexnowSentAt)}</div>
                              )}
                            </td>
                            <td className="admin-gsc-td-num">
                              <span
                                className={`admin-idx-badge admin-idx-badge--${googleBadge.tone}`}
                                title={item.state?.googleError || item.state?.googleCanonical || undefined}
                              >
                                {googleBadge.label}
                              </span>
                              {item.state?.googleLastCrawlAt && (
                                <div className="admin-meta">Обход: {formatTashkentDateTime(item.state.googleLastCrawlAt)}</div>
                              )}
                            </td>
                            <td className="admin-gsc-td-num">
                              <div className="admin-idx-row-actions">
                                <button
                                  type="button"
                                  className="admin-button admin-button--quiet admin-button--compact"
                                  disabled={Boolean(busyAction)}
                                  title="Проверить эту страницу в Google Search Console"
                                  onClick={() => void runAction('inspect_google', { urls: [item.url] })}
                                >
                                  <Search size={13} aria-hidden="true" />
                                </button>
                                <button
                                  type="button"
                                  className="admin-button admin-button--quiet admin-button--compact"
                                  disabled={Boolean(busyAction)}
                                  title="Отправить этот адрес в IndexNow"
                                  onClick={() => void runAction('send_indexnow', { urls: [item.url] })}
                                >
                                  <Send size={13} aria-hidden="true" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
              {filteredItems.length > 120 && (
                <p className="admin-meta" style={{ padding: '12px 16px' }}>
                  Показаны первые 120 из {filteredItems.length} страниц. Уточните поиск или фильтр, чтобы увидеть конкретный адрес.
                </p>
              )}
            </div>
          )}

          {/* Вкладка 2: Подключения и авто-крон */}
          {activeTab === 'connections' && (
            <div className="admin-idx-setup-grid">
              <div className="admin-card admin-idx-panel">
                <div className="admin-idx-panel-title-row">
                  <h3 className="admin-gsc-card-title">1. Google Search Console (Sitemap и проверка URL)</h3>
                  <span className={`admin-idx-badge admin-idx-badge--${data.config.gscConfigured ? 'ok' : 'warn'}`}>
                    {data.config.gscConfigured ? 'Ключ подключён' : 'Нет ключа'}
                  </span>
                </div>
                <p className="admin-gsc-card-subtitle">
                  Менять почту Google-аккаунта не нужно: вы просто добавляете сервисный адрес как пользователя ресурса в вашем Search Console.
                </p>
                {data.config.gscClientEmail && (
                  <div className="admin-idx-copy-row">
                    <code>{data.config.gscClientEmail}</code>
                    <button
                      type="button"
                      className="admin-button admin-button--quiet admin-button--compact"
                      onClick={() => void copyText(data.config.gscClientEmail || '', 'Email сервисного аккаунта')}
                    >
                      <Copy size={13} aria-hidden="true" />
                      <span>Скопировать</span>
                    </button>
                  </div>
                )}
                <ol className="admin-gsc-setup-steps list-decimal pl-5">
                  <li>В Google Cloud Console для проекта с этим сервисным аккаунтом включите API <strong>Google Search Console API</strong>.</li>
                  <li>В вашем Google Search Console откройте <strong>Настройки → Пользователи и разрешения</strong> и добавьте email выше с уровнем <strong>Владелец</strong> (нужно для переотправки Sitemap; уровень «Полный» позволяет проверять URL, но возвращает 403 при отправке Sitemap).</li>
                  <li>Проверьте переменные Cloudflare Pages: <code>GSC_SERVICE_ACCOUNT_JSON</code> и при необходимости <code>GSC_PROPERTY</code> ({data.config.gscProperty}).</li>
                </ol>
                {data.gscSitemap.hint && (
                  <div className="admin-notice admin-notice--warning">
                    <p>{data.gscSitemap.hint}</p>
                  </div>
                )}
              </div>

              <div className="admin-card admin-idx-panel">
                <div className="admin-idx-panel-title-row">
                  <h3 className="admin-gsc-card-title">2. Автоматический запуск в конце дня (Cron Worker)</h3>
                  <span className={`admin-idx-badge admin-idx-badge--${data.config.cronSecretConfigured ? 'ok' : 'warn'}`}>
                    {data.config.cronSecretConfigured ? 'Секрет задан' : 'Нужен META_CAPI_DEBUG_SECRET'}
                  </span>
                </div>
                <p className="admin-gsc-card-subtitle">
                  Чтобы индексация срабатывала сама даже без входа в админку, добавьте вызов ниже в ваш уже настроенный Cloudflare Worker <code>meta-outbox-cron</code> (он уже запускается каждые 15 минут с тем же секретом). Точка сама ждёт заданный час по Ташкенту и отправляет пакет ровно 1 раз в сутки.
                </p>
                <pre className="admin-idx-code">{workerCronSnippet}</pre>
                <div className="admin-idx-form-actions">
                  <button
                    type="button"
                    className="admin-button admin-button--secondary admin-button--compact"
                    onClick={() => void copyText(workerCronSnippet, 'Код для Cloudflare Worker')}
                  >
                    <Copy size={13} aria-hidden="true" />
                    <span>Скопировать код для Worker</span>
                  </button>
                </div>
              </div>

              <div className="admin-card admin-idx-panel">
                <div className="admin-idx-panel-title-row">
                  <h3 className="admin-gsc-card-title">3. IndexNow, Bing и Яндекс Вебмастер</h3>
                  <span className={`admin-idx-badge admin-idx-badge--${data.config.indexNowConfigured ? 'ok' : 'warn'}`}>
                    {data.config.indexNowConfigured ? 'IndexNow активен' : 'IndexNow не настроен'}
                  </span>
                </div>
                <ul className="admin-idx-status-list">
                  <li>
                    <CheckCircle2 size={15} className="text-emerald-500" aria-hidden="true" />
                    <span>
                      <strong>IndexNow:</strong> ключ подтверждён по адресу{' '}
                      <a href={data.config.indexNowKeyLocation} target="_blank" rel="noopener noreferrer" className="admin-gsc-page-link">
                        {data.config.indexNowKeyLocation}
                      </a>
                      . Один запрос оповещает Bing, Яндекс, Naver и Seznam без спама.
                    </span>
                  </li>
                  <li>
                    {data.config.bingConfigured
                      ? <CheckCircle2 size={15} className="text-emerald-500" aria-hidden="true" />
                      : <AlertTriangle size={15} className="text-amber-500" aria-hidden="true" />}
                    <span>
                      <strong>Прямой Bing Webmaster API (опционально):</strong> переменная <code>BING_WEBMASTER_API_KEY</code>{' '}
                      {data.config.bingConfigured ? 'подключена.' : 'не задана (можно получить API-ключ в Bing Webmaster → Settings → API Access).'}
                    </span>
                  </li>
                  <li>
                    {data.config.yandexConfigured
                      ? <CheckCircle2 size={15} className="text-emerald-500" aria-hidden="true" />
                      : <AlertTriangle size={15} className="text-amber-500" aria-hidden="true" />}
                    <span>
                      <strong>Яндекс Вебмастер Переобход (опционально):</strong> переменная <code>YANDEX_WEBMASTER_TOKEN</code>{' '}
                      {data.config.yandexConfigured ? 'подключена.' : 'не задана (OAuth-токен Яндекс Вебмастера с правами webmaster:hostinfo и webmaster:verify для приоритетной очереди до 10 URL/сутки).'}
                    </span>
                  </li>
                  <li>
                    {data.config.edgePurgeConfigured
                      ? <CheckCircle2 size={15} className="text-emerald-500" aria-hidden="true" />
                      : <Info size={15} className="text-amber-500" aria-hidden="true" />}
                    <span>
                      <strong>Глобальный сброс кэша Cloudflare:</strong> <code>CF_ZONE_ID</code> и <code>CF_CACHE_PURGE_TOKEN</code>{' '}
                      {data.config.edgePurgeConfigured ? 'подключены — Sitemap и /blog/ сбрасываются во всех ЦОД.' : 'не заданы (сбрасывается кэш текущего edge-узла).'}
                    </span>
                  </li>
                  <li>
                    {data.config.deployHookConfigured
                      ? <CheckCircle2 size={15} className="text-emerald-500" aria-hidden="true" />
                      : <Info size={15} className="text-amber-500" aria-hidden="true" />}
                    <span>
                      <strong>Пересборка статических страниц:</strong> <code>CF_PAGES_DEPLOY_HOOK_URL</code>{' '}
                      {data.config.deployHookConfigured ? 'подключена.' : 'не задана (страницы статей и каталог /blog/ всё равно отдаются поисковикам динамически из базы, а пересборка нужна только для статической копии на резерве).'}
                    </span>
                  </li>
                </ul>
              </div>
            </div>
          )}

          {/* Вкладка 3: Журнал отправок */}
          {activeTab === 'runs' && (
            <div className="admin-card admin-gsc-table-card">
              <div className="admin-gsc-table-scroll">
                <table className="admin-gsc-table">
                  <thead>
                    <tr>
                      <th style={{ textAlign: 'left' }}>Время (Ташкент)</th>
                      <th style={{ textAlign: 'left' }}>Источник</th>
                      <th style={{ textAlign: 'left' }}>Канал</th>
                      <th>Статус</th>
                      <th>URL</th>
                      <th style={{ textAlign: 'left' }}>Результат</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.runs.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="admin-gsc-empty-cell">
                          Отправок пока не было — запустите обновление Sitemap или проверку Google выше.
                        </td>
                      </tr>
                    ) : (
                      data.runs.map((run) => {
                        const tone = run.status === 'ok'
                          ? 'ok'
                          : run.status === 'partial' || run.status === 'skipped'
                            ? 'warn'
                            : 'err';
                        const statusLabel = run.status === 'ok'
                          ? 'Успешно'
                          : run.status === 'partial'
                            ? 'Частично'
                            : run.status === 'skipped'
                              ? 'Пропущено'
                              : 'Ошибка';
                        return (
                          <tr key={run.id}>
                            <td style={{ textAlign: 'left', whiteSpace: 'nowrap' }}>
                              {formatTashkentDateTime(run.createdAt)}
                            </td>
                            <td style={{ textAlign: 'left' }}>{formatTriggerLabel(run.triggerSource)}</td>
                            <td style={{ textAlign: 'left' }}>{formatChannelLabel(run.channel)}</td>
                            <td className="admin-gsc-td-num">
                              <span className={`admin-idx-badge admin-idx-badge--${tone}`}>{statusLabel}</span>
                            </td>
                            <td className="admin-gsc-td-num">{run.urlsCount}</td>
                            <td style={{ textAlign: 'left' }}>
                              <div>{run.summary}</div>
                              {run.urls.length > 0 && (
                                <details className="admin-meta" style={{ marginTop: 4 }}>
                                  <summary style={{ cursor: 'pointer' }}>Показать адреса ({run.urls.length})</summary>
                                  <div style={{ marginTop: 4, display: 'flex', flexDirection: 'column', gap: 2 }}>
                                    {run.urls.slice(0, 30).map((u) => (
                                      <code key={u} style={{ fontSize: '0.75rem' }}>{u}</code>
                                    ))}
                                  </div>
                                </details>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
