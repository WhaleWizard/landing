import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, ArrowDown, CheckCircle2, Clock3, Copy, ExternalLink,
  Gauge, Globe, History, Info, Link2, Play, Radar, RefreshCw, Search, Send,
  ServerCog, Sparkles, Wrench, X,
} from 'lucide-react';
import { AdminSectionSkeleton, notify } from './AdminFeedback';
import { withPlural } from '../../utils/plural';
import type {
  GscSitemapSummary,
  IndexingRunRecord,
  IndexingSettings,
  InventoryUrlItem,
} from '../../../../functions/_lib/seo-indexing';
import type { EditorialAutopilotSnapshot } from '../../../../functions/_lib/editorial-autopilot';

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
  googleErrorCount?: number;
  googleUncheckedCount?: number;
  googleDiscoveredCount?: number;
  googleUnknownCount?: number;
  googleCrawledNotIndexedCount?: number;
  bingSentCount: number;
  yandexSentCount: number;
  orphanArticlesCount?: number;
  staleCrawlCount?: number;
}

interface CronHeartbeatInfo {
  at?: string;
  day?: string;
  executed?: boolean;
  reason?: string | null;
  summary?: string;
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
  autopilot?: EditorialAutopilotSnapshot | null;
  cronHeartbeat?: CronHeartbeatInfo | null;
  lastCronRunAt?: string | null;
  lastManualRunAt?: string | null;
}

interface AutopilotPreviewItem {
  slug: string;
  publishedAt: string;
  localDate: string;
  localTime: string;
}

interface AutopilotPreviewState {
  mode: 'pause' | 'steady' | 'boost';
  targetPerDay: number;
  plannedCount: number;
  blockedSlugs: string[];
  items: AutopilotPreviewItem[];
}

function buildGscPropertyUrl(gscProperty: string): string {
  const resource = gscProperty?.trim() || 'sc-domain:whalewzrd.com';
  return `https://search.google.com/search-console?resource_id=${encodeURIComponent(resource)}`;
}

function isSafeGscConsoleLink(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:'
      && parsed.hostname === 'search.google.com'
      && parsed.pathname.startsWith('/search-console');
  } catch {
    return false;
  }
}

type IndexingTab = 'pages' | 'connections' | 'runs';
type TypeFilter = 'all' | 'article' | 'case' | 'static';
type PageFilter =
  | 'all'
  | 'pending'
  | 'today'
  | 'google_indexed'
  | 'google_missing'
  | 'google_crawled'
  | 'google_errors'
  | 'google_unchecked'
  | 'no_links'
  | 'stale';

interface RowDiagnosis {
  title: string;
  advice: string;
  actionType: 'inspect' | 'refresh' | null;
}

function diagnoseUrlItem(item: InventoryUrlItem): RowDiagnosis {
  const verdict = item.state?.googleVerdict;
  const coverage = String(item.state?.googleCoverageState || '').toLowerCase();
  const err = item.state?.googleError;

  if (err && !verdict) {
    const isTimeout = /таймаут|aborted|timeout/i.test(err);
    return {
      title: isTimeout ? 'Ошибка проверки: таймаут ответа Google API' : `Ошибка проверки: ${err}`,
      advice: isTimeout
        ? 'Google Search Console API не успел ответить за отведённое время. Воркер каждые 15 минут автоматически повторяет такие проверки, либо нажмите «Перепроверить» вручную.'
        : 'Повторите проверку вручную — если ошибка повторится, проверьте права сервисного аккаунта в Search Console.',
      actionType: 'inspect',
    };
  }

  if (verdict === 'PASS') {
    if (item.staleAfterUpdate) {
      return {
        title: 'В индексе, но страница обновлялась после обхода',
        advice: 'После последнего захода Google текст или метаданные менялись. Нажмите «Освежить кэш и отправить», чтобы поисковики быстрее подхватили изменения.',
        actionType: 'refresh',
      };
    }
    return {
      title: 'Страница в индексе Google',
      advice: 'Все проверки пройдены, дополнительных действий не требуется.',
      actionType: null,
    };
  }

  if (item.canonicalMismatch && item.state?.googleCanonical) {
    return {
      title: 'Google выбрал другой канонический адрес',
      advice: `Google считает основной страницей: ${item.state.googleCanonical}. Проверьте перелинковку и дублирующие URL, затем освежите кэш и переотправьте.`,
      actionType: 'refresh',
    };
  }

  if (coverage.includes('просканирован') || coverage.includes('crawled')) {
    const notes = ['Google уже сканировал эту страницу, но пока не включил её в поиск.'];
    if (item.kind !== 'static' && (item.inboundLinksCount || 0) === 0) {
      notes.push('На страницу нет ссылок из других статей (0 вх.) — добавьте 1–2 перелинковки из свежих или сильных материалов.');
    }
    if (item.staleAfterUpdate) {
      notes.push('Материал обновился уже после последнего захода робота Google — старый статус исчезнет только после нового обхода.');
    }
    notes.push('Кнопки админки обновляют кэш, IndexNow/Bing и Sitemap, но у Google нет API для мгновенного переобхода — чтобы ускорить повторный визит робота, нажмите «Открыть в GSC» → «Запросить индексирование».');
    return {
      title: 'Просканирована, но пока не в индексе',
      advice: notes.join(' '),
      actionType: 'refresh',
    };
  }

  if (coverage.includes('обнаружен') || coverage.includes('discovered')) {
    return {
      title: 'Найдена Google, ждёт сканирования в очереди',
      advice: (item.inboundLinksCount || 0) === 0 && item.kind !== 'static'
        ? 'Google уже видел URL в sitemap.xml и поставил в очередь на скачивание, но внутренних ссылок из статей пока 0 — добавление ссылок и кнопка «Открыть в GSC» → «Запросить индексирование» ускоряют обход.'
        : 'Google уже видел URL в sitemap.xml и поставил в очередь. У Google нет API для принудительного сканирования — статус обновится после визита робота (или ускорьте через «Открыть в GSC» → «Запросить индексирование»).',
      actionType: 'refresh',
    };
  }

  if (coverage.includes('неизвест') || coverage.includes('unknown') || verdict) {
    return {
      title: 'Google ещё не обходил этот адрес',
      advice: (item.inboundLinksCount || 0) === 0 && item.kind !== 'static'
        ? 'IndexNow в Google не работает — Google находит страницы по sitemap.xml и внутренним ссылкам. Сейчас на статью 0 ссылок; добавьте перелинковку и при желании нажмите «Открыть в GSC» → «Запросить индексирование».'
        : 'IndexNow в Google не работает, а API Search Console только читает статус. Страница уже в sitemap.xml и ждёт обхода роботом — для ускорения откройте её в GSC и нажмите «Запросить индексирование».',
      actionType: 'refresh',
    };
  }

  return {
    title: 'Проверка в Google ещё не выполнялась',
    advice: 'Запустите проверку пакета (10 URL) или дождитесь автоматического ночного прохода после суточного запуска.',
    actionType: 'inspect',
  };
}

// Reuse ICU formatters: each visible inventory row can render several timestamps.
const timeZone = 'Asia/Tashkent';
const dateFormatter = new Intl.DateTimeFormat('ru-RU', { timeZone, day: '2-digit', month: '2-digit', year: 'numeric' });
const timeFormatter = new Intl.DateTimeFormat('ru-RU', { timeZone, hour: '2-digit', minute: '2-digit' });
const dateTimeFormatter = new Intl.DateTimeFormat('ru-RU', { timeZone, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const INVENTORY_PAGE_SIZE = 50;

function formatTashkentDateParts(iso: string | null | undefined): { date: string; time: string } | null {
  if (!iso) return null;
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(iso)
    ? `${iso.replace(' ', 'T')}Z`
    : iso;
  const ts = Date.parse(normalized);
  if (!Number.isFinite(ts)) return null;
  const d = new Date(ts);
  return { date: dateFormatter.format(d), time: timeFormatter.format(d) };
}

function formatTashkentDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(iso)
    ? `${iso.replace(' ', 'T')}Z`
    : iso;
  const ts = Date.parse(normalized);
  if (!Number.isFinite(ts)) return iso;
  return dateTimeFormatter.format(new Date(ts));
}

function formatGoogleCoverageLabel(
  state: string | null | undefined,
  verdict: string | null | undefined,
  googleError?: string | null,
): {
  label: string;
  fullLabel?: string;
  subHint?: string;
  tone: 'ok' | 'warn' | 'muted' | 'err';
} {
  if (googleError && !verdict) return { label: 'Ошибка проверки', fullLabel: googleError, tone: 'err' };
  if (!verdict && !state) {
    return { label: 'Не проверялось', subHint: 'Без проверки инспектора', tone: 'muted' };
  }
  const raw = String(state || '');
  const lower = raw.toLowerCase();
  if (verdict === 'PASS') return { label: 'Проиндексирована', fullLabel: raw || 'Проиндексирована', tone: 'ok' };
  if (lower.includes('просканирован') || lower.includes('crawled')) {
    return { label: 'Просканирована, не в\u00A0индексе', fullLabel: raw, subHint: 'Была у робота, ждёт выдачи', tone: 'warn' };
  }
  if (lower.includes('обнаружен') || lower.includes('discovered')) {
    return { label: 'Обнаружена, ждёт обхода', fullLabel: raw, subHint: 'Есть в очереди Google', tone: 'warn' };
  }
  if (lower.includes('неизвест') || lower.includes('unknown')) {
    return { label: 'Неизвестно Google', fullLabel: raw, subHint: 'Пока нет данных обхода', tone: 'warn' };
  }
  if (verdict === 'FAIL' || verdict === 'PARTIAL') {
    return { label: raw || 'Требует внимания', fullLabel: raw, tone: 'err' };
  }
  return { label: raw || 'Не в индексе', fullLabel: raw, tone: 'warn' };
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
    case 'refresh': return 'Кэш + все поисковики';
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
  const [typeFilter, setTypeFilter] = useState('all' as TypeFilter);
  const [pageFilter, setPageFilter] = useState('all' as PageFilter);
  const [selectedUrls, setSelectedUrls] = useState([] as string[]);
  const [inventoryPage, setInventoryPage] = useState(0);
  const [expandedUrl, setExpandedUrl] = useState(null as string | null);
  const [openingGscUrl, setOpeningGscUrl] = useState(null as string | null);
  const gscInspectLinkCacheRef = useRef(new Map<string, string>());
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

  // Локальная форма автопилота темпа публикаций (Фаза 6)
  const [apEnabled, setApEnabled] = useState(false);
  const [apMinPerDay, setApMinPerDay] = useState('2');
  const [apBoostPerDay, setApBoostPerDay] = useState('4');
  const [apBoostThreshold, setApBoostThreshold] = useState('90');
  const [apPauseThreshold, setApPauseThreshold] = useState('75');
  const [apSeoGate, setApSeoGate] = useState(true);
  const [apPreview, setApPreview] = useState(null as AutopilotPreviewState | null);
  const [apShowGateIssues, setApShowGateIssues] = useState(false);

  const requestSeq = useRef(0);
  const abortRef = useRef(null as AbortController | null);

  // A row action also refreshes these two independent forms. Only a successful
  // save of the matching revision may replace edits with the server's values.
  const scheduleRevision = useRef({ edited: 0, saved: 0 });
  const autopilotRevision = useRef({ edited: 0, saved: 0 });
  const syncFormFromSettings = useCallback((settings: IndexingSettings, autopilot?: EditorialAutopilotSnapshot | null) => {
    if (scheduleRevision.current.edited === scheduleRevision.current.saved) {
      setAutoEnabled(settings.autoEnabled);
      setScheduleHour(String(settings.scheduleHour).padStart(2, '0'));
      setScheduleMinute(String(settings.scheduleMinute).padStart(2, '0'));
      setDailyLimit(String(settings.dailyLimit));
      setPingIndexNow(settings.pingIndexNow);
      setPingGscSitemap(settings.pingGscSitemap);
      setPingBingApi(settings.pingBingApi);
      setPingYandexApi(settings.pingYandexApi);
      setTriggerDeployHook(settings.triggerDeployHook);
    }
    if (autopilot?.settings && autopilotRevision.current.edited === autopilotRevision.current.saved) {
      setApEnabled(autopilot.settings.autopilotEnabled);
      setApMinPerDay(String(autopilot.settings.minPerDay));
      setApBoostPerDay(String(autopilot.settings.boostPerDay));
      setApBoostThreshold(String(autopilot.settings.boostThresholdPct));
      setApPauseThreshold(String(autopilot.settings.pauseThresholdPct));
      setApSeoGate(autopilot.settings.prepublishSeoGate);
    }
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
        setData((prev) => ({
          ...payload,
          gscSitemap: withGsc || !prev?.gscSitemap?.sitemapFound ? payload.gscSitemap : prev.gscSitemap,
        }));
        syncFormFromSettings(payload.settings, payload.autopilot);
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

  const openUrlInGsc = useCallback(async (targetUrl: string) => {
    const fallbackUrl = buildGscPropertyUrl(data?.config.gscProperty || '');
    // Копируем URL без await, чтобы window.open ниже выполнился строго синхронно внутри клика.
    const copied = navigator.clipboard?.writeText(targetUrl).then(() => true, () => false) ?? Promise.resolve(false);
    const explainManualInspection = async () => {
      if (await copied) {
        notify.info('Ссылка страницы скопирована в буфер', 'Вставьте её в строку проверки URL в Google Search Console.');
      } else {
        notify.info('Вставьте адрес вручную в Search Console', targetUrl);
      }
    };

    const cached = gscInspectLinkCacheRef.current.get(targetUrl);
    if (cached && isSafeGscConsoleLink(cached)) {
      window.open(cached, '_blank', 'noopener,noreferrer');
      return;
    }

    const popup = window.open('', '_blank');
    if (popup && !popup.closed) {
      try {
        popup.document.title = 'Открываем Google Search Console…';
        popup.document.body.style.cssText = 'margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0a0a0f;color:#f5f5f7;font-family:system-ui,-apple-system,sans-serif;font-size:15px;';
        popup.document.body.textContent = 'Получаем прямую ссылку проверки страницы из Google Search Console…';
      } catch {
        // Игнорируем ограничения доступа к about:blank
      }
    }

    const navigatePopup = (url: string) => {
      if (popup && !popup.closed) {
        try {
          popup.opener = null;
          popup.location.replace(url);
          return;
        } catch {
          // Фолбэк ниже
        }
      }
      window.open(url, '_blank', 'noopener,noreferrer');
    };

    if (!data?.config.gscConfigured) {
      navigatePopup(fallbackUrl);
      void explainManualInspection();
      return;
    }

    setOpeningGscUrl(targetUrl);
    try {
      const res = await fetch('/api/admin/indexing', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Admin-Password': password,
        },
        credentials: 'same-origin',
        body: JSON.stringify({ action: 'inspect_google', urls: [targetUrl] }),
      });
      const json = await res.json().catch(() => null) as {
        success?: boolean;
        status?: string;
        inspected?: Array<{ url?: string; inspectionResultLink?: string }>;
      } | null;

      const match = json?.inspected?.find((row) => row.url === targetUrl) || json?.inspected?.[0];
      const directLink = match?.inspectionResultLink;
      if (res.ok && isSafeGscConsoleLink(directLink)) {
        gscInspectLinkCacheRef.current.set(targetUrl, directLink);
        navigatePopup(directLink);
        void loadData(false);
        return;
      }

      navigatePopup(fallbackUrl);
      void explainManualInspection();
    } catch {
      navigatePopup(fallbackUrl);
      void explainManualInspection();
    } finally {
      setOpeningGscUrl((prev) => (prev === targetUrl ? null : prev));
    }
  }, [data?.config.gscConfigured, data?.config.gscProperty, loadData, password]);

  const runAction = async (
    action: string,
    payload: Record<string, unknown> = {},
    successTitle?: string,
    fromSelection = false,
  ) => {
    const revision = action === 'save_settings' ? scheduleRevision.current
      : action === 'save_autopilot' ? autopilotRevision.current : null;
    const submittedRevision = revision?.edited;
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
        preview?: AutopilotPreviewState;
        status?: string;
        urls?: string[];
        acceptedUrls?: string[];
        inspected?: Array<{ url: string; ok: boolean }>;
      } | null;

      if (res.status === 503 && json?.migration) {
        if (action === 'save_autopilot') {
          notify.error('Требуется миграция базы', `Примените ${json.migration} в разделе «Миграции», чтобы сохранять настройки автопилота.`);
        } else {
          setMigration(json.migration);
          notify.error('Требуется обновление базы', `Примените миграцию ${json.migration}`);
        }
        return;
      }

      if (json?.hint) setLastHint(json.hint);

      if (!res.ok || !json?.success) {
        const msg = json?.error || json?.summary || `Операция завершилась с кодом ${res.status}`;
        notify.error(msg, json?.hint);
        await loadData(action === 'submit_gsc_sitemap');
        return;
      }

      if (action === 'preview_autopilot_schedule' && json?.preview) {
        setApPreview(json.preview);
        notify.success(json.summary || 'Предпросмотр расписания готов');
        return;
      }

      if (revision && submittedRevision !== undefined) revision.saved = submittedRevision;
      if (action === 'apply_autopilot_schedule') {
        setApPreview(null);
      }

      if (json?.status === 'partial' || json?.status === 'error') {
        notify.error(json.status === 'partial' ? 'Выполнено частично' : 'Операция не завершена', json.summary || json.hint);
        await loadData(false);
        return;
      }
      notify.success(successTitle || json?.summary || 'Готово');
      if (fromSelection && Array.isArray(payload.urls)) {
        // A Google batch covers at most 15 pages. Keep everything outside this request
        // (and individually failed inspections) selected for the next batch.
        const confirmed = new Set(json.inspected?.filter((row) => row.ok).map((row) => row.url)
          ?? json.acceptedUrls ?? json.urls ?? []);
        const processed = new Set(payload.urls.filter((url) => confirmed.has(url)));
        setSelectedUrls((previous) => previous.filter((url) => !processed.has(url)));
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

  const handleSaveAutopilot = async (event: React.FormEvent) => {
    event.preventDefault();
    await runAction(
      'save_autopilot',
      {
        autopilot: {
          autopilotEnabled: apEnabled,
          minPerDay: Math.min(3, Math.max(1, Number(apMinPerDay) || 2)),
          boostPerDay: Math.min(6, Math.max(3, Number(apBoostPerDay) || 4)),
          boostThresholdPct: Math.min(98, Math.max(80, Number(apBoostThreshold) || 90)),
          pauseThresholdPct: Math.min(85, Math.max(50, Number(apPauseThreshold) || 75)),
          prepublishSeoGate: apSeoGate,
        },
      },
      'Настройки автопилота публикаций сохранены',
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
      if (typeFilter !== 'all' && item.kind !== typeFilter) return false;
      if (pageFilter === 'pending' && !item.needsIndexNow) return false;
      if (pageFilter === 'today' && !item.publishedToday) return false;
      if (pageFilter === 'google_indexed' && item.state?.googleVerdict !== 'PASS') return false;
      if (
        pageFilter === 'google_missing'
        && (!item.state?.googleInspectedAt || !item.state?.googleVerdict || item.state?.googleVerdict === 'PASS')
      ) return false;
      if (pageFilter === 'google_crawled') {
        const cov = String(item.state?.googleCoverageState || '').toLowerCase();
        if (item.state?.googleVerdict === 'PASS' || (!cov.includes('просканирован') && !cov.includes('crawled'))) return false;
      }
      if (
        pageFilter === 'google_errors'
        && (!item.state?.googleError || Boolean(item.state?.googleVerdict))
      ) return false;
      if (
        pageFilter === 'google_unchecked'
        && (Boolean(item.state?.googleInspectedAt) || Boolean(item.state?.googleVerdict) || Boolean(item.state?.googleError))
      ) return false;
      if (pageFilter === 'no_links' && (item.kind === 'static' || (item.inboundLinksCount || 0) > 0)) return false;
      if (pageFilter === 'stale' && !item.staleAfterUpdate) return false;

      if (q) {
        return item.title.toLowerCase().includes(q)
          || item.path.toLowerCase().includes(q)
          || (item.state?.googleCoverageState || '').toLowerCase().includes(q)
          || (item.state?.googleError || '').toLowerCase().includes(q);
      }
      return true;
    });
  }, [data?.items, typeFilter, pageFilter, searchQuery]);

  const pageCount = Math.max(1, Math.ceil(filteredItems.length / INVENTORY_PAGE_SIZE));
  const page = Math.min(inventoryPage, pageCount - 1);
  const pageStart = page * INVENTORY_PAGE_SIZE;
  const visibleItems = filteredItems.slice(pageStart, pageStart + INVENTORY_PAGE_SIZE);
  const selectedSet = useMemo(() => new Set(selectedUrls), [selectedUrls]);

  const toggleSelect = (url: string) => {
    setSelectedUrls((prev) => (prev.includes(url) ? prev.filter((item) => item !== url) : [...prev, url]));
  };

  const toggleSelectVisible = () => {
    const visibleUrls = visibleItems.map((item) => item.url);
    const allSelected = visibleUrls.length > 0 && visibleUrls.every((url) => selectedSet.has(url));
    if (allSelected) {
      const visibleSet = new Set(visibleUrls);
      setSelectedUrls((prev) => prev.filter((url) => !visibleSet.has(url)));
    } else {
      setSelectedUrls((prev) => Array.from(new Set([...prev, ...visibleUrls])));
    }
  };

  const workerCronSnippet = `// Полный код воркера Cloudflare (meta-outbox-cron)
export default {
  async scheduled(event, env, ctx) {
    const secret = (env.META_CAPI_DEBUG_SECRET || '').trim();
    const headers = { 'x-meta-debug-secret': secret };

    try {
      const outboxRes = await fetch(
        'https://www.whalewzrd.com/api/meta-outbox-process?limit=25',
        { method: 'POST', headers },
      );
      console.log('meta-outbox-process:', outboxRes.status, (await outboxRes.text()).slice(0, 300));
    } catch (err) {
      console.error('meta-outbox-process error:', err);
    }

    try {
      const indexingRes = await fetch(
        'https://www.whalewzrd.com/api/seo-indexing-run',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: '{}',
        },
      );
      console.log('seo-indexing-run:', indexingRes.status, (await indexingRes.text()).slice(0, 300));
    } catch (err) {
      console.error('seo-indexing-run error:', err);
    }
  },

  async fetch() {
    return new Response('meta-outbox-cron работает по расписанию.', {
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    });
  },
};`;

  const tashkentClock = data
    ? `${String(data.tashkentNow.hour).padStart(2, '0')}:${String(data.tashkentNow.minute).padStart(2, '0')}`
    : '';

  const scheduleClock = data
    ? `${String(data.settings.scheduleHour).padStart(2, '0')}:${String(data.settings.scheduleMinute).padStart(2, '0')}`
    : '';

  const googlePercent = data && data.stats.googleInspectedCount > 0
    ? Math.round((data.stats.googleIndexedCount / data.stats.googleInspectedCount) * 100)
    : 0;

  const gscStatusView = useMemo(() => {
    if (!data) return { value: '—', tone: 'muted' as const, detail: '' };
    if (data.gscSitemap.sitemapFound && data.gscSitemap.errors > 0) {
      return {
        value: withPlural(data.gscSitemap.errors, ['ошибка', 'ошибки', 'ошибок']),
        tone: 'err' as const,
        detail: data.gscSitemap.error || 'Проверьте отчёт в\u00A0Google Search Console',
      };
    }
    if (data.gscSitemap.sitemapFound) {
      return {
        value: 'Принят Google',
        tone: 'ok' as const,
        detail: data.gscSitemap.lastDownloaded
          ? `Скачан: ${formatTashkentDateTime(data.gscSitemap.lastDownloaded)}`
          : data.gscSitemap.lastSubmitted
            ? `Отправлен: ${formatTashkentDateTime(data.gscSitemap.lastSubmitted)}`
            : 'Статус актуален',
      };
    }
    if (data.gscSitemap.lastSubmitted) {
      return {
        value: 'Отправлен',
        tone: 'ok' as const,
        detail: `Ждёт обработки · ${formatTashkentDateTime(data.gscSitemap.lastSubmitted)}`,
      };
    }
    if (data.config.gscConfigured) {
      return {
        value: 'Ожидает',
        tone: 'muted' as const,
        detail: data.gscSitemap.error || 'Нажмите «Отправить Sitemap в\u00A0Google»',
      };
    }
    return {
      value: 'Не подключён',
      tone: 'warn' as const,
      detail: 'Настройте ключ во\u00A0вкладке «Подключения»',
    };
  }, [data]);

  const connectionItems = useMemo(() => {
    if (!data) return [];
    return [
      {
        id: 'indexnow',
        name: 'IndexNow (Bing, Яндекс, Naver, Seznam)',
        ok: data.config.indexNowConfigured,
        warn: false,
        statusLabel: data.config.indexNowConfigured ? 'Активен' : 'Не задан',
        desc: 'Один запрос сразу уведомляет ключевые поисковики об\u00A0изменённых и\u00A0новых статьях без спама.',
        url: data.config.indexNowKeyLocation,
      },
      {
        id: 'bing',
        name: 'Прямой Bing Webmaster API',
        ok: data.config.bingConfigured,
        warn: !data.config.bingConfigured,
        statusLabel: data.config.bingConfigured ? 'Подключён' : 'Опционально',
        desc: data.config.bingConfigured
          ? 'Переменная BING_WEBMASTER_API_KEY активна — URL отправляются напрямую по\u00A0дневной квоте Bing.'
          : 'Добавьте BING_WEBMASTER_API_KEY (Bing Webmaster → Settings → API Access) для\u00A0прямого API.',
      },
      {
        id: 'yandex',
        name: 'Яндекс Вебмастер Переобход',
        ok: data.config.yandexConfigured,
        warn: !data.config.yandexConfigured,
        statusLabel: data.config.yandexConfigured ? 'Подключён' : 'Опционально',
        desc: data.config.yandexConfigured
          ? 'Переменная YANDEX_WEBMASTER_TOKEN активна — приоритетная очередь переобхода до\u00A010\u00A0URL/сутки.'
          : 'Добавьте OAuth-токен YANDEX_WEBMASTER_TOKEN с\u00A0правами webmaster:hostinfo и\u00A0webmaster:verify.',
      },
      {
        id: 'edge_purge',
        name: 'Глобальный сброс кэша Cloudflare',
        ok: data.config.edgePurgeConfigured,
        warn: false,
        statusLabel: data.config.edgePurgeConfigured ? 'Подключён' : 'Только локальный узел',
        desc: data.config.edgePurgeConfigured
          ? 'Переменные CF_ZONE_ID и CF_CACHE_PURGE_TOKEN активны — Sitemap и\u00A0разделы сбрасываются во\u00A0всех ЦОД.'
          : 'Для моментального сброса во\u00A0всех дата-центрах мира задайте CF_ZONE_ID и\u00A0CF_CACHE_PURGE_TOKEN.',
      },
      {
        id: 'deploy_hook',
        name: 'Пересборка статических страниц',
        ok: data.config.deployHookConfigured,
        warn: false,
        statusLabel: data.config.deployHookConfigured ? 'Подключена' : 'Не задана',
        desc: data.config.deployHookConfigured
          ? 'Переменная CF_PAGES_DEPLOY_HOOK_URL активна — после выхода статей пересобирается статическая резервная копия.'
          : 'Блог и\u00A0статьи отдаются поисковикам динамически; пересборка статики нужна только для\u00A0резервного кэша.',
      },
    ];
  }, [data]);

  if (migration) {
    return (
      <div className="admin-idx-shell">
        <div className="admin-notice admin-notice--warning" role="alert">
          <strong>Раздел «Индексация и Sitemap» ждёт обновления базы</strong>
          <p>
            Примените миграцию <code>{migration}</code> в&nbsp;разделе «Миграции» или на&nbsp;сервере базы — до этого настройки авто-отправки, дневные лимиты, статусы Google и&nbsp;журнал запусков негде сохранять.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="admin-idx-shell">
      {/* Hero-шапка */}
      <section className="admin-card admin-card--hero admin-idx-hero">
        <div className="admin-section-header">
          <div className="admin-idx-hero__main">
            <div className="admin-idx-title-row">
              <h2 className="admin-title">
                <Radar size={21} aria-hidden="true" />
                <span>Индексация и Sitemap</span>
              </h2>
              {data && (data.settings.autoEnabled ? (
                <span className="admin-idx-badge admin-idx-badge--ok">
                  <Clock3 size={13} aria-hidden="true" />
                  <span>Авто в {scheduleClock} · Ташкент</span>
                </span>
              ) : (
                <span className="admin-idx-badge admin-idx-badge--muted">
                  <Info size={13} aria-hidden="true" />
                  <span>Ручной режим</span>
                </span>
              ))}
            </div>
            <p className="admin-subtitle">
              Отправка новых страниц в поиск, обновление кэша и проверка индексации.
            </p>
          </div>

          <div className="admin-idx-hero-actions">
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
              className="admin-button admin-button--compact"
            >
              <RefreshCw className={loading ? 'animate-spin' : ''} size={14} aria-hidden="true" />
              <span>{loading ? 'Обновление…' : 'Обновить'}</span>
            </button>
          </div>
        </div>
      </section>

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
          {/* Быстрый переход сохраняет существующую структуру настроек и реестра.
              На мобильном пользователю не нужно сначала пролистывать автопилот. */}
          <button
            type="button"
            className="admin-button admin-button--secondary admin-idx-registry-jump"
            onClick={() => {
              const target = document.getElementById('admin-indexing-registry');
              target?.scrollIntoView({ block: 'start' });
              target?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.focus({ preventScroll: true });
            }}
          >
            <span>К страницам, подключениям и журналу</span><ArrowDown size={16} aria-hidden="true" />
          </button>

          {/* 4 KPI-плитки */}
          <div className="admin-idx-kpis">
            <div className="admin-idx-kpi">
              <div className="admin-idx-kpi__top">
                <span className="admin-idx-kpi__label">Страниц в Sitemap</span>
              </div>
              <div className="admin-idx-kpi__val-row">
                <span className="admin-idx-kpi__value">{data.stats.totalUrls}</span>
                {data.stats.scheduledFutureCount > 0 && (
                  <span className="admin-idx-kpi__extra">+{data.stats.scheduledFutureCount} по&nbsp;графику</span>
                )}
              </div>
              <div className="admin-idx-kpi__sub">
                {withPlural(data.stats.articlesCount, ['статья', 'статьи', 'статей'])} · {withPlural(data.stats.casesCount, ['кейс', 'кейса', 'кейсов'])} · {withPlural(data.stats.staticCount, ['раздел', 'раздела', 'разделов'])}
              </div>
            </div>

            <div className="admin-idx-kpi">
              <div className="admin-idx-kpi__top">
                <span className="admin-idx-kpi__label">Ждут отправки в поисковики</span>
              </div>
              <div className="admin-idx-kpi__val-row">
                <span className={`admin-idx-kpi__value${data.stats.pendingIndexNowCount === 0 ? ' admin-idx-kpi__value--ok' : ''}`}>
                  {data.stats.pendingIndexNowCount}
                </span>
                {data.stats.publishedTodayCount > 0 && (
                  <span className="admin-idx-kpi__extra">Сегодня: {data.stats.publishedTodayCount}</span>
                )}
              </div>
              <div className="admin-idx-kpi__sub">
                Уже отправлено в&nbsp;поисковики: {data.stats.sentIndexNowCount}
              </div>
            </div>

            <div className="admin-idx-kpi">
              <div className="admin-idx-kpi__top">
                <span className="admin-idx-kpi__label">В&nbsp;индексе Google</span>
                {data.stats.googleInspectedCount > 0 && (
                  <span className="admin-idx-kpi__extra">{googlePercent}%</span>
                )}
              </div>
              <div className="admin-idx-kpi__value">
                {data.stats.googleInspectedCount > 0 ? `${data.stats.googleIndexedCount} / ${data.stats.googleInspectedCount}` : '—'}
              </div>
              {data.stats.googleInspectedCount > 0 && (
                <div className="admin-idx-progress" aria-hidden="true">
                  <div className="admin-idx-progress__fill" style={{ width: `${googlePercent}%` }} />
                </div>
              )}
              <div className="admin-idx-kpi__sub">
                {data.stats.googleInspectedCount === 0 ? 'Пока нет результатов' : data.stats.googleNotIndexedCount > 0 ? (
                  <>
                    Не в&nbsp;индексе: {data.stats.googleNotIndexedCount}
                    {(data.stats.googleUnknownCount || 0) > 0
                      ? ` · неизвестны:\u00A0${data.stats.googleUnknownCount}`
                      : ''}
                    {(data.stats.googleDiscoveredCount || 0) > 0
                      ? ` · обнаружены:\u00A0${data.stats.googleDiscoveredCount}`
                      : ''}
                  </>
                ) : (
                  data.stats.googleIndexedCount === data.stats.googleInspectedCount ? 'Все проверенные в\u00A0индексе' : 'Есть страницы без подтверждения'
                )}
                {(data.stats.googleErrorCount || 0) > 0 && ` · ошибки:\u00A0${data.stats.googleErrorCount}`}
                {(data.stats.googleUncheckedCount || 0) > 0 && ` · без проверки:\u00A0${data.stats.googleUncheckedCount}`}
              </div>
            </div>

            <div className="admin-idx-kpi">
              <div className="admin-idx-kpi__top">
                <span className="admin-idx-kpi__label">Sitemap в Google</span>
              </div>
              <div
                className={`admin-idx-kpi__value${
                  gscStatusView.tone === 'ok'
                    ? ' admin-idx-kpi__value--ok'
                    : gscStatusView.tone === 'warn'
                      ? ' admin-idx-kpi__value--warn'
                      : gscStatusView.tone === 'err'
                        ? ' admin-idx-kpi__value--err'
                        : ''
                }`}
              >
                {gscStatusView.value}
              </div>
              <div className="admin-idx-kpi__sub">{gscStatusView.detail}</div>
            </div>
          </div>

          {/* Рабочий центр: Быстрые действия + Расписание */}
          <div className="admin-idx-workspace">
            <div className="admin-card admin-idx-panel">
              <div className="admin-idx-panel__head">
                <div>
                  <h3 className="admin-idx-panel__title">Ручные действия</h3>
                  <p className="admin-idx-panel__sub">
                    Приоритет — статьям за&nbsp;сегодня и&nbsp;каталогам, строго в&nbsp;пределах дневного лимита.
                  </p>
                </div>
              </div>

              <button
                type="button"
                className="admin-button admin-button--primary admin-idx-primary-cta"
                disabled={Boolean(busyAction)}
                onClick={() => void runAction('run_daily_now')}
              >
                <Play size={15} aria-hidden="true" />
                <span>{busyAction === 'run_daily_now' ? 'Выполняю дневную индексацию…' : 'Запустить дневную индексацию сейчас'}</span>
              </button>

              <div className="admin-idx-action-grid">
                <button
                  type="button"
                  className="admin-button admin-button--secondary"
                  disabled={Boolean(busyAction)}
                  title="Обновить Sitemap и сбросить edge-кэш сайта"
                  onClick={() => void runAction('refresh_sitemap')}
                >
                  <RefreshCw className={busyAction === 'refresh_sitemap' ? 'animate-spin' : ''} size={15} aria-hidden="true" />
                  <span>Sitemap и&nbsp;кэш</span>
                </button>

                <button
                  type="button"
                  className="admin-button admin-button--secondary"
                  disabled={Boolean(busyAction)}
                  title="Отправить sitemap.xml в Google Search Console"
                  onClick={() => void runAction('submit_gsc_sitemap')}
                >
                  <Globe size={15} aria-hidden="true" />
                  <span>Sitemap в&nbsp;Google</span>
                </button>

                <button
                  type="button"
                  className="admin-button admin-button--secondary"
                  disabled={Boolean(busyAction)}
                  title="Проверить 10 приоритетных URL в Google Search Console"
                  onClick={() => void runAction('inspect_google', { limit: 10 })}
                >
                  <Search size={15} aria-hidden="true" />
                  <span>Проверить 10&nbsp;URL</span>
                </button>

                <button
                  type="button"
                  className="admin-button admin-button--secondary"
                  disabled={Boolean(busyAction)}
                  title="Отправить накопившийся пакет URL в IndexNow"
                  onClick={() => void runAction('send_indexnow', { limit: data.settings.dailyLimit })}
                >
                  <Send size={15} aria-hidden="true" />
                  <span>Пакет в&nbsp;IndexNow</span>
                </button>

                {data.config.deployHookConfigured && (
                  <button
                    type="button"
                    className="admin-button admin-button--secondary admin-idx-action-grid__wide"
                    disabled={Boolean(busyAction)}
                    onClick={() => void runAction('trigger_deploy')}
                  >
                    <Sparkles size={15} aria-hidden="true" />
                    <span>Пересобрать статические страницы сайта</span>
                  </button>
                )}
              </div>

              <div className="admin-idx-batch-box">
                <div className="admin-idx-batch-box__head">
                  <span>Ближайший пакет в&nbsp;очередь</span>
                  <span className={`admin-idx-badge admin-idx-badge--${data.nextBatch.length > 0 ? 'muted' : 'ok'}`}>
                    {data.nextBatch.length > 0 ? `${data.nextBatch.length}\u00A0URL` : 'Очередь пуста'}
                  </span>
                </div>
                {data.nextBatch.length > 0 ? (
                  <div className="admin-idx-batch-chips">
                    {data.nextBatch.slice(0, 3).map((u) => {
                      let label = u;
                      try {
                        label = new URL(u).pathname;
                      } catch {
                        // keep raw value
                      }
                      return (
                        <code key={u} className="admin-idx-path-chip" title={u}>
                          {label}
                        </code>
                      );
                    })}
                    {data.nextBatch.length > 3 && (
                      <span className="admin-idx-path-chip">+ ещё {data.nextBatch.length - 3}</span>
                    )}
                  </div>
                ) : (
                  <p className="admin-meta" style={{ margin: 0 }}>
                    Все текущие статьи и&nbsp;разделы уже отправлены в&nbsp;поисковики — повторных пингов не будет.
                  </p>
                )}
              </div>

              <div className="admin-idx-panel-foot">
                <span className="admin-meta">
                  {data.lastManualRunAt
                    ? `Последний ручной запуск: ${formatTashkentDateTime(data.lastManualRunAt)}`
                    : 'Ручной прогон ещё не запускался'}
                </span>
                <span className="admin-meta">Пакет: до&nbsp;{data.settings.dailyLimit}&nbsp;URL</span>
              </div>
            </div>

            <form className="admin-card admin-idx-panel" onSubmit={handleSaveSettings} onChangeCapture={() => { scheduleRevision.current.edited++; }}>
              <div className="admin-idx-panel__head">
                <div>
                  <h3 className="admin-idx-panel__title">Автоиндексация в&nbsp;конце дня</h3>
                  <p className="admin-idx-panel__sub">
                    Бережная ежедневная отправка накопившихся публикаций по&nbsp;ташкентскому времени.
                  </p>
                </div>
                <span className="admin-idx-clock-pill">
                  <Clock3 size={13} aria-hidden="true" />
                  <span>Ташкент · {tashkentClock}</span>
                </span>
              </div>

              <div className="admin-idx-toggle-row">
                <div className="admin-idx-toggle-row__text">
                  <span className="admin-idx-toggle-row__title">Ежедневный автозапуск</span>
                  <span className="admin-idx-toggle-row__desc">
                    Отправляет новые URL раз в&nbsp;сутки после выхода статей
                  </span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoEnabled}
                  aria-label="Автоматически запускать индексацию раз в сутки после выхода статей"
                  className="admin-idx-switch"
                  onClick={() => { scheduleRevision.current.edited++; setAutoEnabled((prev) => !prev); }}
                >
                  <span className="admin-idx-switch__thumb" aria-hidden="true" />
                </button>
              </div>

              <div className="admin-idx-schedule-row">
                <div className="admin-idx-time-group">
                  <span className="admin-idx-field-label">Время запуска (Ташкент)</span>
                  <div className="admin-idx-time-inputs">
                    <input
                      id="admin-idx-schedule-hour"
                      name="scheduleHour"
                      type="number"
                      min={0}
                      max={23}
                      aria-label="Час (Ташкент)"
                      className="admin-input"
                      value={scheduleHour}
                      onChange={(e) => setScheduleHour(e.target.value)}
                    />
                    <span className="admin-idx-time-sep" aria-hidden="true">:</span>
                    <input
                      id="admin-idx-schedule-minute"
                      name="scheduleMinute"
                      type="number"
                      min={0}
                      max={59}
                      aria-label="Минута"
                      className="admin-input"
                      value={scheduleMinute}
                      onChange={(e) => setScheduleMinute(e.target.value)}
                    />
                  </div>
                </div>

                <label className="admin-idx-time-group" htmlFor="admin-idx-daily-limit">
                  <span className="admin-idx-field-label">Дневной лимит</span>
                  <div className="admin-idx-limit-inputs">
                    <input
                      id="admin-idx-daily-limit"
                      name="dailyLimit"
                      type="number"
                      min={1}
                      max={200}
                      aria-label="Дневной лимит URL в сутки"
                      className="admin-input"
                      value={dailyLimit}
                      onChange={(e) => setDailyLimit(e.target.value)}
                    />
                    <span className="admin-idx-limit-unit">URL в&nbsp;сутки</span>
                  </div>
                </label>
              </div>

              <div className="admin-idx-channels-wrap">
                <span className="admin-idx-field-label">Каналы автоматической отправки</span>
                <div className="admin-idx-channels-grid">
                  <label className={`admin-idx-channel${pingIndexNow ? ' is-checked' : ''}`} htmlFor="admin-idx-channel-indexnow">
                    <span className="admin-idx-channel__left">
                      <input id="admin-idx-channel-indexnow" name="pingIndexNow" type="checkbox" checked={pingIndexNow} onChange={(e) => setPingIndexNow(e.target.checked)} />
                      <span className="admin-idx-channel__title">IndexNow</span>
                    </span>
                    <span className="admin-idx-channel__state">
                      <span className={`admin-idx-dot${data.config.indexNowConfigured && pingIndexNow ? ' admin-idx-dot--ok' : ''}`} />
                      <span>{!data.config.indexNowConfigured ? 'не задан' : pingIndexNow ? 'включён' : 'выкл'}</span>
                    </span>
                  </label>

                  <label className={`admin-idx-channel${pingGscSitemap ? ' is-checked' : ''}`} htmlFor="admin-idx-channel-gsc">
                    <span className="admin-idx-channel__left">
                      <input id="admin-idx-channel-gsc" name="pingGscSitemap" type="checkbox" checked={pingGscSitemap} onChange={(e) => setPingGscSitemap(e.target.checked)} />
                      <span className="admin-idx-channel__title">Google Sitemap</span>
                    </span>
                    <span className="admin-idx-channel__state">
                      <span className={`admin-idx-dot${data.config.gscConfigured && pingGscSitemap ? ' admin-idx-dot--ok' : ''}`} />
                      <span>{!data.config.gscConfigured ? 'нет ключа' : pingGscSitemap ? 'включён' : 'выкл'}</span>
                    </span>
                  </label>

                  <label
                    className={`admin-idx-channel${pingBingApi ? ' is-checked' : ''}`}
                    htmlFor="admin-idx-channel-bing"
                    title="Прямой Bing Webmaster API"
                  >
                    <span className="admin-idx-channel__left">
                      <input id="admin-idx-channel-bing" name="pingBingApi" type="checkbox" checked={pingBingApi} onChange={(e) => setPingBingApi(e.target.checked)} />
                      <span className="admin-idx-channel__title">Bing API</span>
                    </span>
                    <span className="admin-idx-channel__state">
                      <span className={`admin-idx-dot${data.config.bingConfigured && pingBingApi ? ' admin-idx-dot--ok' : ''}`} />
                      <span>{!data.config.bingConfigured ? 'нет ключа' : pingBingApi ? 'включён' : 'выкл'}</span>
                    </span>
                  </label>

                  <label
                    className={`admin-idx-channel${pingYandexApi ? ' is-checked' : ''}`}
                    htmlFor="admin-idx-channel-yandex"
                    title="Яндекс Вебмастер Переобход"
                  >
                    <span className="admin-idx-channel__left">
                      <input id="admin-idx-channel-yandex" name="pingYandexApi" type="checkbox" checked={pingYandexApi} onChange={(e) => setPingYandexApi(e.target.checked)} />
                      <span className="admin-idx-channel__title">Яндекс API</span>
                    </span>
                    <span className="admin-idx-channel__state">
                      <span className={`admin-idx-dot${data.config.yandexConfigured && pingYandexApi ? ' admin-idx-dot--ok' : ''}`} />
                      <span>{!data.config.yandexConfigured ? 'нет токена' : pingYandexApi ? 'включён' : 'выкл'}</span>
                    </span>
                  </label>

                  <label className={`admin-idx-channel admin-idx-channel--wide${triggerDeployHook ? ' is-checked' : ''}`} htmlFor="admin-idx-channel-deploy">
                    <span className="admin-idx-channel__left">
                      <input id="admin-idx-channel-deploy" name="triggerDeployHook" type="checkbox" checked={triggerDeployHook} onChange={(e) => setTriggerDeployHook(e.target.checked)} />
                      <span className="admin-idx-channel__title">Пересобирать статику сайта при&nbsp;новых статьях</span>
                    </span>
                    <span className="admin-idx-channel__state">
                      <span className={`admin-idx-dot${data.config.deployHookConfigured && triggerDeployHook ? ' admin-idx-dot--ok' : ''}`} />
                      <span>{!data.config.deployHookConfigured ? 'опционально' : triggerDeployHook ? 'включено' : 'выкл'}</span>
                    </span>
                  </label>
                </div>
              </div>

              <div className="admin-idx-form-footer">
                <span className="admin-meta">
                  {data.lastCronRunAt
                    ? `Автозапуск (cron): ${formatTashkentDateTime(data.lastCronRunAt)}`
                    : data.cronHeartbeat?.at
                      ? `Воркер на связи (${formatTashkentDateTime(data.cronHeartbeat.at)}) · запуск по расписанию`
                      : 'Автозапуск по cron ещё не срабатывал'}
                  {data.lastManualRunAt ? ` · вручную: ${formatTashkentDateTime(data.lastManualRunAt)}` : ''}
                </span>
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

          {/* Симметричная панель SEO-здоровья и быстрых исправлений */}
          {(() => {
            const errCount = data.stats.googleErrorCount || 0;
            const unchCount = data.stats.googleUncheckedCount || 0;
            const crawledCount = data.stats.googleCrawledNotIndexedCount || 0;
            const orphanCount = data.stats.orphanArticlesCount || 0;
            const staleCount = data.stats.staleCrawlCount || 0;
            const diagCards: Array<{
              id: string;
              tone: 'err' | 'warn' | 'muted';
              count: string;
              title: string;
              desc: string;
              ctaLabel: string;
              primary?: boolean;
              secondaryLabel?: string;
              onSecondary?: () => void;
              onCta: () => void;
            }> = [];

            if (errCount > 0) {
              diagCards.push({
                id: 'errors',
                tone: 'err',
                count: `${errCount}\u00A0шт.`,
                title: 'Ошибки проверки Google',
                desc: 'Сорвались по\u00A0таймауту API — крон чинит сам, или запустите сейчас',
                ctaLabel: busyAction === 'inspect_google' ? 'Проверка…' : `Починить (${Math.min(10, errCount)})`,
                primary: true,
                secondaryLabel: 'Показать',
                onSecondary: () => { setActiveTab('pages'); setTypeFilter('all'); setPageFilter('google_errors'); setInventoryPage(0); },
                onCta: () => void runAction('inspect_google', { mode: 'errors', limit: 10 }),
              });
            }
            if (crawledCount > 0) {
              diagCards.push({
                id: 'crawled',
                tone: 'warn',
                count: `${crawledCount}\u00A0стр.`,
                title: 'Просканированы, не в\u00A0индексе',
                desc: 'Google заходил, но пока не включил страницы в\u00A0выдачу',
                ctaLabel: 'Показать в\u00A0таблице',
                onCta: () => { setActiveTab('pages'); setTypeFilter('all'); setPageFilter('google_crawled'); setInventoryPage(0); },
              });
            }
            if (orphanCount > 0) {
              diagCards.push({
                id: 'orphans',
                tone: 'muted',
                count: `${orphanCount}\u00A0шт.`,
                title: 'Без перелинковки',
                desc: 'Нет входящих ссылок из\u00A0других опубликованных статей (0\u00A0вх.)',
                ctaLabel: 'Открыть список',
                onCta: () => { setActiveTab('pages'); setTypeFilter('all'); setPageFilter('no_links'); setInventoryPage(0); },
              });
            }
            if (staleCount > 0) {
              diagCards.push({
                id: 'stale',
                tone: 'muted',
                count: `${staleCount}\u00A0стр.`,
                title: 'Обновлялись после обхода',
                desc: 'Контент менялся позже последнего визита робота Google',
                ctaLabel: busyAction === 'refresh_and_submit' ? 'Отправка…' : 'Освежить кэш и\u00A0отправить',
                onCta: () => void runAction('refresh_and_submit'),
              });
            }
            if (unchCount > 0 && diagCards.length < 4) {
              diagCards.push({
                id: 'unchecked',
                tone: 'muted',
                count: `${unchCount}\u00A0стр.`,
                title: 'Ещё без проверки Google',
                desc: 'Инспектор Search Console до\u00A0этих адресов ещё не дошёл',
                ctaLabel: `Проверить ${Math.min(10, unchCount)}`,
                onCta: () => void runAction('inspect_google', { mode: 'unchecked', limit: 10 }),
              });
            }

            if (diagCards.length === 0) return null;
            const visibleCards = diagCards.slice(0, 4);
            return (
              <section className="admin-card admin-idx-diag-panel" aria-label="Авто-диагностика индексации">
                <div className="admin-idx-diag-panel__head">
                  <div className="admin-idx-diag-panel__title">
                    <Wrench size={15} aria-hidden="true" />
                    <span>SEO-здоровье и&nbsp;рекомендации</span>
                  </div>
                  <span className="admin-meta">
                    Автоповтор ошибок каждые 15&nbsp;мин · обновление статусов после {scheduleClock}
                  </span>
                </div>
                <div className="admin-idx-diag-grid" data-cols={visibleCards.length}>
                  {visibleCards.map((card) => (
                    <div key={card.id} className={`admin-idx-diag-card admin-idx-diag-card--${card.tone}`}>
                      <div className="admin-idx-diag-card__top">
                        <span className="admin-idx-diag-card__title">{card.title}</span>
                        <span className={`admin-idx-badge admin-idx-badge--${card.tone}`}>{card.count}</span>
                      </div>
                      <p className="admin-idx-diag-card__desc">{card.desc}</p>
                      <div className="admin-idx-diag-card__foot">
                        {card.secondaryLabel && card.onSecondary && (
                          <button
                            type="button"
                            className="admin-button admin-button--secondary admin-button--compact"
                            onClick={card.onSecondary}
                          >
                            {card.secondaryLabel}
                          </button>
                        )}
                        <button
                          type="button"
                          className={`admin-button admin-button--compact ${card.primary ? 'admin-button--primary' : 'admin-button--secondary'}`}
                          disabled={Boolean(busyAction)}
                          onClick={card.onCta}
                        >
                          {card.ctaLabel}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            );
          })()}

          {/* Умный темп публикаций — Автопилот (Фаза 6) */}
          {data.autopilot && (() => {
            const ap = data.autopilot;
            const ev = ap.evaluation;
            const qr = ap.queueReadiness;
            const rate = ev.overallIndexRatePct ?? 0;
            const modeMeta = ev.effectiveMode === 'boost'
              ? { label: `Ускоренный: ${ap.settings.boostPerDay}\u00A0ст./день`, tone: 'ok' as const }
              : ev.effectiveMode === 'pause'
                ? { label: 'Пауза — ждём Google', tone: 'err' as const }
                : { label: `Базовый: ${ap.settings.minPerDay}\u00A0ст./день`, tone: 'warn' as const };
            return (
              <section className="admin-card admin-idx-autopilot" aria-label="Умный темп публикаций">
                <div className="admin-idx-panel__head">
                  <div>
                    <h3 className="admin-idx-panel__title admin-idx-autopilot__title">
                      <Gauge size={16} aria-hidden="true" />
                      <span>Умный темп публикаций (Автопилот)</span>
                    </h3>
                    <p className="admin-idx-panel__sub">
                      Держит безопасный темп {ap.settings.minPerDay}&nbsp;ст./день и&nbsp;ускоряет до&nbsp;{ap.settings.boostPerDay}&nbsp;ст./день только при индексации Google &ge;&nbsp;{ap.settings.boostThresholdPct}%.
                    </p>
                  </div>
                  <span className={`admin-idx-badge admin-idx-badge--${modeMeta.tone}`}>{modeMeta.label}</span>
                </div>

                {ap.migrationRequired && (
                  <div className="admin-notice admin-notice--warning" style={{ margin: 0 }}>
                    <p style={{ margin: 0 }}>
                      Чтобы сохранять настройки автопилота и&nbsp;журнал решений, примените миграцию <code>{ap.migrationRequired}</code> в&nbsp;разделе «Миграции». Мониторинг индексации, SEO-фильтр и&nbsp;ручной пересчёт очереди уже работают.
                    </p>
                  </div>
                )}

                <div className="admin-idx-autopilot__metrics">
                  <div className="admin-idx-autopilot__meter">
                    <div className="admin-idx-autopilot__meter-head">
                      <span>Индексация статей и&nbsp;кейсов в&nbsp;Google</span>
                      <strong>
                        {ev.overallIndexRatePct !== null ? `${ev.overallIndexRatePct}%` : '—'}
                        {' '}
                        <span className="admin-meta">({ev.indexedPublished} из {ev.checkedPublished} проверенных)</span>
                      </strong>
                    </div>
                    <div className="admin-idx-progress admin-idx-progress--marked" aria-hidden="true">
                      <div className="admin-idx-progress__fill" style={{ width: `${Math.min(100, Math.max(0, rate))}%` }} />
                      <span
                        className="admin-idx-progress__mark"
                        style={{ left: `${ap.settings.boostThresholdPct}%` }}
                        title={`Порог ускорения: ${ap.settings.boostThresholdPct}%`}
                      />
                    </div>
                    <p className="admin-meta" style={{ margin: 0 }}>
                      {ev.reason}
                    </p>
                  </div>

                  <div className="admin-idx-autopilot__readiness">
                    <div className="admin-idx-autopilot__stat">
                      <span>Активная очередь</span>
                      <strong>{qr.activeQueueCount}&nbsp;ст.</strong>
                    </div>
                    <div className="admin-idx-autopilot__stat">
                      <span>Проходят SEO-фильтр</span>
                      <strong className={qr.blockedCount > 0 ? 'admin-idx-tone--warn' : 'admin-idx-tone--ok'}>
                        {qr.passedCount} / {qr.activeQueueCount}
                      </strong>
                    </div>
                    <div className="admin-idx-autopilot__stat">
                      <span>На парковке (2027)</span>
                      <strong>{qr.parkedCount}&nbsp;ст.</strong>
                    </div>
                    <div className="admin-idx-autopilot__stat">
                      <span>Свежее окно (3–17 дн.)</span>
                      <strong>
                        {ev.recentIndexRate14dPct !== null ? `${ev.recentIndexRate14dPct}%` : 'нет данных'}
                      </strong>
                    </div>
                  </div>
                </div>

                {qr.blockedCount > 0 && (
                  <div className="admin-idx-autopilot__gate-warn">
                    <div className="admin-idx-autopilot__gate-head">
                      <span>
                        SEO-фильтр удержит <strong>{qr.blockedCount}</strong>&nbsp;ст. из&nbsp;активной очереди (длинный &lt;title&gt;, &lt;800 слов или 0 ссылок).
                      </span>
                      <button
                        type="button"
                        className="admin-button admin-button--quiet admin-button--compact"
                        onClick={() => setApShowGateIssues((prev) => !prev)}
                      >
                        {apShowGateIssues ? 'Скрыть список' : 'Показать проблемные'}
                      </button>
                    </div>
                    {apShowGateIssues && (
                      <ul className="admin-idx-autopilot__gate-list">
                        {qr.blockedItems.map((item) => (
                          <li key={item.slug}>
                            <strong>{item.title}</strong> ({item.slug}): {item.reasons.join(' · ')}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                <form className="admin-idx-autopilot__form" onSubmit={handleSaveAutopilot} onChangeCapture={() => { autopilotRevision.current.edited++; setApPreview(null); }}>
                  <div className="admin-idx-autopilot__toggles">
                    <label className={`admin-idx-channel${apEnabled ? ' is-checked' : ''}`} htmlFor="admin-ap-enabled">
                      <span className="admin-idx-channel__left">
                        <input
                          id="admin-ap-enabled"
                          name="autopilotEnabled"
                          type="checkbox"
                          checked={apEnabled}
                          onChange={(e) => setApEnabled(e.target.checked)}
                        />
                        <span className="admin-idx-channel__title">Автопересчёт темпа после ночного обхода Google</span>
                      </span>
                      <span className="admin-idx-channel__state">
                        <span className={`admin-idx-dot${apEnabled ? ' admin-idx-dot--ok' : ''}`} />
                        <span>{apEnabled ? 'вкл' : 'выкл'}</span>
                      </span>
                    </label>

                    <label className={`admin-idx-channel${apSeoGate ? ' is-checked' : ''}`} htmlFor="admin-ap-seogate">
                      <span className="admin-idx-channel__left">
                        <input
                          id="admin-ap-seogate"
                          name="prepublishSeoGate"
                          type="checkbox"
                          checked={apSeoGate}
                          onChange={(e) => setApSeoGate(e.target.checked)}
                        />
                        <span className="admin-idx-channel__title">SEO-фильтр до выхода (&lt;title&gt; &le;65, &ge;800 слов, ссылки)</span>
                      </span>
                      <span className="admin-idx-channel__state">
                        <span className={`admin-idx-dot${apSeoGate ? ' admin-idx-dot--ok' : ''}`} />
                        <span>{apSeoGate ? 'вкл' : 'выкл'}</span>
                      </span>
                    </label>
                  </div>

                  <div className="admin-idx-autopilot__inputs">
                    <label className="admin-idx-time-group" htmlFor="admin-ap-min-per-day">
                      <span className="admin-idx-field-label">Базовый темп (в&nbsp;день)</span>
                      <input
                        id="admin-ap-min-per-day"
                        name="apMinPerDay"
                        type="number"
                        min={1}
                        max={3}
                        className="admin-input"
                        value={apMinPerDay}
                        onChange={(e) => setApMinPerDay(e.target.value)}
                      />
                    </label>
                    <label className="admin-idx-time-group" htmlFor="admin-ap-boost-per-day">
                      <span className="admin-idx-field-label">Ускоренный темп</span>
                      <input
                        id="admin-ap-boost-per-day"
                        name="apBoostPerDay"
                        type="number"
                        min={3}
                        max={6}
                        className="admin-input"
                        value={apBoostPerDay}
                        onChange={(e) => setApBoostPerDay(e.target.value)}
                      />
                    </label>
                    <label className="admin-idx-time-group" htmlFor="admin-ap-boost-threshold">
                      <span className="admin-idx-field-label">Порог ускорения (%)</span>
                      <input
                        id="admin-ap-boost-threshold"
                        name="apBoostThreshold"
                        type="number"
                        min={80}
                        max={98}
                        className="admin-input"
                        value={apBoostThreshold}
                        onChange={(e) => setApBoostThreshold(e.target.value)}
                      />
                    </label>
                    <label className="admin-idx-time-group" htmlFor="admin-ap-pause-threshold">
                      <span className="admin-idx-field-label">Порог паузы (%)</span>
                      <input
                        id="admin-ap-pause-threshold"
                        name="apPauseThreshold"
                        type="number"
                        min={50}
                        max={85}
                        className="admin-input"
                        value={apPauseThreshold}
                        onChange={(e) => setApPauseThreshold(e.target.value)}
                      />
                    </label>
                  </div>

                  <p className="admin-hint">Сначала сохраните настройки, затем проверьте предпросмотр. Только после этого можно применить темп.</p>
                  <div className="admin-idx-autopilot__actions">
                    <button
                      type="submit"
                      className="admin-button admin-button--primary"
                      disabled={Boolean(busyAction)}
                    >
                      {busyAction === 'save_autopilot' ? 'Сохраняю…' : 'Сохранить настройки автопилота'}
                    </button>
                    <button
                      type="button"
                      className="admin-button admin-button--secondary"
                      disabled={Boolean(busyAction) || qr.activeQueueCount === 0 || autopilotRevision.current.edited !== autopilotRevision.current.saved}
                      onClick={() => void runAction('preview_autopilot_schedule')}
                    >
                      {busyAction === 'preview_autopilot_schedule' ? 'Считаю…' : 'Предпросмотр раскладки'}
                    </button>
                    <button
                      type="button"
                      className="admin-button admin-button--secondary"
                      disabled={Boolean(busyAction) || qr.activeQueueCount === 0 || !apPreview || autopilotRevision.current.edited !== autopilotRevision.current.saved}
                      onClick={() => void runAction('apply_autopilot_schedule')}
                    >
                      {busyAction === 'apply_autopilot_schedule' ? 'Пересчитываю…' : 'Применить темп к очереди сейчас'}
                    </button>
                  </div>
                </form>

                {apPreview && (
                  <div className="admin-idx-autopilot__preview">
                    <div className="admin-idx-autopilot__gate-head">
                      <strong>
                        Предпросмотр: {apPreview.plannedCount} ст. · режим {apPreview.mode === 'boost' ? 'Ускорение' : apPreview.mode === 'pause' ? 'Пауза (+7 дн.)' : 'Базовый'} ({apPreview.targetPerDay}/день)
                      </strong>
                      <button
                        type="button"
                        className="admin-button admin-button--quiet admin-button--compact"
                        onClick={() => setApPreview(null)}
                      >
                        Скрыть
                      </button>
                    </div>
                    <ol className="admin-idx-autopilot__preview-list">
                      {apPreview.items.slice(0, 10).map((slot) => (
                        <li key={slot.slug}>
                          <code>{slot.localDate} {slot.localTime}</code>
                          <span>{slot.slug}</span>
                        </li>
                      ))}
                      {apPreview.items.length > 10 && (
                        <li className="admin-meta">…и ещё {apPreview.items.length - 10} ст. (парковка 2027 не затронута)</li>
                      )}
                    </ol>
                  </div>
                )}

                {ap.log.length > 0 && (
                  <div className="admin-idx-autopilot__log">
                    <span className="admin-idx-field-label">Последние решения автопилота</span>
                    <ul>
                      {ap.log.slice(0, 4).map((entry) => (
                        <li key={entry.id}>
                          <span className="admin-meta">{formatTashkentDateTime(entry.createdAt)}</span>
                          <span>{entry.summary}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>
            );
          })()}

          {/* Переключатель вкладок */}
          <div id="admin-indexing-registry" className="admin-segmented admin-idx-tabs" role="group" aria-label="Разделы индексации">
            <button
              type="button"
              aria-pressed={activeTab === 'pages'}
              onClick={() => setActiveTab('pages')}
            >
              <Globe size={15} aria-hidden="true" />
              <span>Страницы и статусы</span>
              <span className="admin-idx-tab-count">{data.items.length}</span>
            </button>
            <button
              type="button"
              aria-pressed={activeTab === 'connections'}
              onClick={() => setActiveTab('connections')}
            >
              <ServerCog size={15} aria-hidden="true" />
              <span>Подключения и авто-крон</span>
            </button>
            <button
              type="button"
              aria-pressed={activeTab === 'runs'}
              onClick={() => setActiveTab('runs')}
            >
              <History size={15} aria-hidden="true" />
              <span>Журнал отправок</span>
              <span className="admin-idx-tab-count">{data.runs.length}</span>
            </button>
          </div>

          {/* Вкладка 1: Страницы и статусы */}
          {activeTab === 'pages' && (
            <div className="admin-card admin-gsc-table-card">
              <div className="admin-idx-toolbar">
                <div className="admin-idx-toolbar__top">
                  <div className="admin-idx-toolbar__controls">
                    <div className="admin-gsc-search-box">
                      <Search className="admin-gsc-search-icon" size={14} aria-hidden="true" />
                      <input
                        id="admin-idx-search-urls"
                        name="indexingSearch"
                        type="text"
                        aria-label="Поиск по страницам и статусу Google"
                        className="admin-input admin-gsc-search-input"
                        placeholder="Поиск по заголовку, URL или статусу Google…"
                        value={searchQuery}
                        onChange={(e) => { setSearchQuery(e.target.value); setInventoryPage(0); }}
                      />
                      {searchQuery && (
                        <button
                          type="button"
                          className="admin-gsc-search-clear"
                          aria-label="Очистить поиск"
                          onClick={() => { setSearchQuery(''); setInventoryPage(0); }}
                        >
                          <X size={13} aria-hidden="true" />
                        </button>
                      )}
                    </div>

                    <div className="admin-segmented admin-idx-type-seg" role="group" aria-label="Тип страницы">
                      {([
                        ['all', 'Все'],
                        ['article', 'Статьи'],
                        ['case', 'Кейсы'],
                        ['static', 'Разделы'],
                      ] as const).map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          aria-pressed={typeFilter === key}
                          onClick={() => { setTypeFilter(key); setInventoryPage(0); }}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <span className="admin-meta admin-idx-count-meta">
                    Показано: {visibleItems.length ? `${pageStart + 1}–${pageStart + visibleItems.length}` : '0'} из&nbsp;{filteredItems.length}
                  </span>
                </div>

                <div className="admin-gsc-filter-chips">
                  {[
                    ['all', 'Все статусы'],
                    ['google_indexed', `В\u00A0индексе (${data.stats.googleIndexedCount})`],
                    ['google_missing', `Не\u00A0в\u00A0индексе (${data.stats.googleNotIndexedCount})`],
                    ...((data.stats.googleCrawledNotIndexedCount || 0) > 0
                      ? [['google_crawled', `Просканированы (${data.stats.googleCrawledNotIndexedCount})`]]
                      : []),
                    ...((data.stats.googleErrorCount || 0) > 0
                      ? [['google_errors', `Ошибки (${data.stats.googleErrorCount})`]]
                      : []),
                    ...((data.stats.googleUncheckedCount || 0) > 0
                      ? [['google_unchecked', `Не проверены (${data.stats.googleUncheckedCount})`]]
                      : []),
                    ...(data.stats.pendingIndexNowCount > 0
                      ? [['pending', `К\u00A0отправке (${data.stats.pendingIndexNowCount})`]]
                      : []),
                    ...(data.stats.publishedTodayCount > 0
                      ? [['today', `Сегодня (${data.stats.publishedTodayCount})`]]
                      : []),
                    ...((data.stats.orphanArticlesCount || 0) > 0
                      ? [['no_links', `0\u00A0ссылок (${data.stats.orphanArticlesCount})`]]
                      : []),
                    ...((data.stats.staleCrawlCount || 0) > 0
                      ? [['stale', `Обновлялись (${data.stats.staleCrawlCount})`]]
                      : []),
                  ].map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      className={`admin-pill ${pageFilter === key ? 'admin-pill--active' : ''}${key === 'google_errors' ? ' admin-pill--danger' : ''}`}
                      aria-pressed={pageFilter === key}
                      onClick={() => { setPageFilter(key as PageFilter); setInventoryPage(0); }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {(pageFilter === 'google_missing' || pageFilter === 'google_crawled') && (
                  <div className="admin-idx-gsc-note">
                    <Info size={14} aria-hidden="true" />
                    <span>
                      Кнопки админки обновляют кэш, мгновенно уведомляют IndexNow/Bing и&nbsp;обновляют Sitemap, но&nbsp;у&nbsp;Google нет API для принудительного переобхода. Чтобы ускорить индексацию конкретной жёлтой страницы, нажмите на&nbsp;иконку <ExternalLink size={12} style={{ display: 'inline', verticalAlign: '-2px' }} aria-hidden="true" /> «Открыть в&nbsp;GSC» в&nbsp;строке → «Запросить индексирование».
                    </span>
                  </div>
                )}
              </div>

              {selectedUrls.length > 0 && (
                <div className="admin-idx-selection-bar">
                  <span>Выбрано страниц: <strong>{selectedUrls.length}</strong></span>
                  <div className="admin-idx-selection-actions">
                    <button
                      type="button"
                      className="admin-button admin-button--primary admin-button--compact"
                      disabled={Boolean(busyAction)}
                      onClick={() => void runAction('send_indexnow', { urls: selectedUrls.slice(0, 200) }, undefined, true)}
                    >
                      <Send size={13} aria-hidden="true" />
                      <span>Отправить в&nbsp;IndexNow{selectedUrls.length > 200 ? ' (до 200)' : ''}</span>
                    </button>
                    <button
                      type="button"
                      className="admin-button admin-button--secondary admin-button--compact"
                      disabled={Boolean(busyAction)}
                      onClick={() => void runAction('inspect_google', { urls: selectedUrls.slice(0, 15) }, undefined, true)}
                    >
                      <Search size={13} aria-hidden="true" />
                      <span>Проверить в&nbsp;Google (до&nbsp;15)</span>
                    </button>
                    {data.config.bingConfigured && (
                      <button
                        type="button"
                        className="admin-button admin-button--secondary admin-button--compact"
                        disabled={Boolean(busyAction)}
                        onClick={() => void runAction('send_bing', { urls: selectedUrls.slice(0, 200) }, undefined, true)}
                      >
                        <span>Bing API{selectedUrls.length > 200 ? ' (до 200)' : ''}</span>
                      </button>
                    )}
                    {data.config.yandexConfigured && (
                      <button
                        type="button"
                        className="admin-button admin-button--secondary admin-button--compact"
                        disabled={Boolean(busyAction)}
                        onClick={() => void runAction('send_yandex', { urls: selectedUrls.slice(0, 10) }, undefined, true)}
                      >
                        <span>Яндекс API (до 10)</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="admin-button admin-button--secondary admin-button--compact"
                      disabled={Boolean(busyAction)}
                      onClick={() => void runAction('refresh_and_submit', { urls: selectedUrls.slice(0, 50) }, undefined, true)}
                    >
                      <RefreshCw size={13} aria-hidden="true" />
                      <span>Кэш + все каналы (до 50)</span>
                    </button>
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

              {visibleItems.length > 0 && <label className="admin-idx-mobile-select-page">
                <input type="checkbox" checked={visibleItems.every((item) => selectedSet.has(item.url))}
                  ref={(input) => { if (input) input.indeterminate = visibleItems.some((item) => selectedSet.has(item.url)) && !visibleItems.every((item) => selectedSet.has(item.url)); }}
                  onChange={toggleSelectVisible} /> Выбрать все на странице
              </label>}
              <div className="admin-gsc-table-scroll">
                <table className="admin-gsc-table admin-idx-table">
                  <thead>
                    <tr>
                      <th className="admin-idx-col-check">
                        <input
                          id="admin-idx-select-visible"
                          name="selectVisibleUrls"
                          type="checkbox"
                          aria-label="Выбрать видимые страницы"
                          checked={
                            visibleItems.length > 0
                            && visibleItems.every((item) => selectedSet.has(item.url))
                          }
                          ref={(input) => { if (input) input.indeterminate = !input.checked && visibleItems.some((item) => selectedSet.has(item.url)); }}
                          onChange={toggleSelectVisible}
                        />
                      </th>
                      <th className="admin-idx-col-page">Страница</th>
                      <th className="admin-idx-th-nowrap admin-idx-col-date">Выход</th>
                      <th className="admin-idx-th-nowrap admin-idx-col-engines">Поисковики</th>
                      <th className="admin-idx-th-nowrap admin-idx-col-google">Статус в Google</th>
                      <th className="admin-idx-th-nowrap admin-idx-col-actions">Действия</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredItems.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="admin-gsc-empty-cell">
                          <span>По выбранным фильтрам страниц не найдено.</span>
                          {(pageFilter !== 'all' || typeFilter !== 'all' || searchQuery) && (
                            <button
                              type="button"
                              className="admin-button admin-button--secondary admin-button--compact"
                              style={{ marginLeft: 12 }}
                              onClick={() => { setPageFilter('all'); setTypeFilter('all'); setSearchQuery(''); setInventoryPage(0); }}
                            >
                              Сбросить фильтры
                            </button>
                          )}
                        </td>
                      </tr>
                    ) : (
                      visibleItems.map((item) => {
                        const googleBadge = formatGoogleCoverageLabel(
                          item.state?.googleCoverageState,
                          item.state?.googleVerdict,
                          item.state?.googleError,
                        );
                        const inowStatus = !item.needsIndexNow
                          ? { label: 'Отправлено', tone: 'ok' as const }
                          : item.state?.indexnowStatus === 'error'
                            ? { label: 'Ошибка', tone: 'err' as const }
                            : item.state?.indexnowStatus === 'sent'
                              ? { label: 'Обновлено', tone: 'warn' as const }
                              : { label: 'Ждёт отправки', tone: 'warn' as const };
                        const bingSent = item.state?.bingStatus === 'sent' && item.state?.bingStamp === item.contentStamp;
                        const yandexSent = item.state?.yandexStatus === 'sent' && item.state?.yandexStamp === item.contentStamp;
                        const pubParts = formatTashkentDateParts(item.publishedAt);
                        const inowMainLabel = !item.needsIndexNow
                          ? 'IndexNow'
                          : item.state?.indexnowStatus === 'error'
                            ? 'Ошибка IndexNow'
                            : item.state?.indexnowStatus === 'sent'
                              ? 'Обновлена'
                              : 'В\u00A0очереди';
                        const diag = diagnoseUrlItem(item);
                        const isExpanded = expandedUrl === item.url;
                        return (
                          <Fragment key={item.url}>
                            <tr className={isExpanded ? 'is-expanded' : undefined}>
                              <td className="admin-idx-td-check" data-label="Выбор">
                                <input
                                  name="selectedUrl"
                                  type="checkbox"
                                  aria-label={`Выбрать ${item.path}`}
                                  checked={selectedSet.has(item.url)}
                                  onChange={() => toggleSelect(item.url)}
                                />
                              </td>
                              <td className="admin-idx-td-page" data-label="Страница">
                                <div className="admin-idx-page-cell">
                                  <span className="admin-idx-page-title">{item.title}</span>
                                  <div className="admin-idx-page-meta-row">
                                    <a
                                      href={item.url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      title={item.path}
                                      className="admin-gsc-page-link admin-idx-path-link"
                                    >
                                      <span className="admin-idx-path-link__text">{item.path}</span>
                                      <ExternalLink size={11} aria-hidden="true" />
                                    </a>
                                    {item.kind !== 'static' && item.inboundLinksCount !== undefined && (
                                      <>
                                        <span className="admin-idx-meta-sep" aria-hidden="true">·</span>
                                        <span
                                          className="admin-idx-inline-meta"
                                          title={item.inboundLinksCount === 0
                                            ? 'Нет входящих ссылок из других опубликованных статей'
                                            : `Входящих ссылок из других статей: ${item.inboundLinksCount}`}
                                        >
                                          <Link2 size={11} aria-hidden="true" />
                                          <span>{item.inboundLinksCount}&nbsp;вх.</span>
                                        </span>
                                      </>
                                    )}
                                    {item.staleAfterUpdate && (
                                      <>
                                        <span className="admin-idx-meta-sep" aria-hidden="true">·</span>
                                        <span className="admin-idx-inline-meta admin-idx-inline-meta--accent" title="Менялась после последнего обхода Google">
                                          обновлялась
                                        </span>
                                      </>
                                    )}
                                  </div>
                                </div>
                              </td>
                              <td className="admin-idx-td-date admin-idx-col-date" data-label="Выход">
                                <div className="admin-idx-cell-stack">
                                  {pubParts ? (
                                    item.publishedToday ? (
                                      <>
                                        <span className="admin-idx-today-line">
                                          <span className="admin-idx-dot admin-idx-dot--ok" aria-hidden="true" />
                                          <span>Сегодня, {pubParts.time}</span>
                                        </span>
                                        <span className="admin-idx-subline">{pubParts.date}</span>
                                      </>
                                    ) : (
                                      <>
                                        <span className="admin-idx-primary-line">{pubParts.date}</span>
                                        <span className="admin-idx-subline">{pubParts.time}</span>
                                      </>
                                    )
                                  ) : (
                                    <>
                                      <span className="admin-idx-primary-line admin-idx-primary-line--muted">Постоянная</span>
                                      <span className="admin-idx-subline">раздел сайта</span>
                                    </>
                                  )}
                                </div>
                              </td>
                              <td className="admin-idx-td-engines admin-idx-col-engines" data-label="Поисковики">
                                <div className="admin-idx-cell-stack">
                                  <div className="admin-idx-engine-track">
                                    <span
                                      className={`admin-idx-chip admin-idx-chip--${inowStatus.tone}`}
                                      title={item.state?.indexnowError || inowStatus.label}
                                    >
                                      <span className="admin-idx-chip__dot" aria-hidden="true" />
                                      <span>{inowMainLabel}</span>
                                    </span>
                                    {(bingSent || item.state?.bingStatus === 'error') && (
                                      <span
                                        className={`admin-idx-chip admin-idx-chip--${bingSent ? 'ok' : 'err'}`}
                                        title={item.state?.bingError || (item.state?.bingSentAt ? `Bing API: ${formatTashkentDateTime(item.state.bingSentAt)}` : 'Bing API')}
                                      >
                                        <span className="admin-idx-chip__dot" aria-hidden="true" />
                                        <span>Bing</span>
                                      </span>
                                    )}
                                    {(yandexSent || item.state?.yandexStatus === 'error') && (
                                      <span
                                        className={`admin-idx-chip admin-idx-chip--${yandexSent ? 'ok' : 'err'}`}
                                        title={item.state?.yandexError || (item.state?.yandexSentAt ? `Яндекс Переобход: ${formatTashkentDateTime(item.state.yandexSentAt)}` : 'Яндекс Переобход')}
                                      >
                                        <span className="admin-idx-chip__dot" aria-hidden="true" />
                                        <span>Яндекс</span>
                                      </span>
                                    )}
                                  </div>
                                  <span className="admin-idx-subline">
                                    {item.state?.indexnowSentAt
                                      ? formatTashkentDateTime(item.state.indexnowSentAt)
                                      : 'Ожидает автоотправки'}
                                  </span>
                                </div>
                              </td>
                              <td className="admin-idx-td-google admin-idx-col-google" data-label="Google">
                                <div className="admin-idx-cell-stack">
                                  <span
                                    className={`admin-idx-chip admin-idx-chip--${googleBadge.tone} admin-idx-chip--google`}
                                    title={item.state?.googleError || googleBadge.fullLabel || item.state?.googleCanonical || undefined}
                                  >
                                    <span className="admin-idx-chip__dot" aria-hidden="true" />
                                    <span>{googleBadge.label}</span>
                                  </span>
                                  {item.state?.googleError && !item.state?.googleVerdict ? (
                                    <span className="admin-idx-subline admin-idx-err-note" title={item.state.googleError}>
                                      {/таймаут|aborted|timeout/i.test(item.state.googleError) ? 'Таймаут Google API' : item.state.googleError}
                                    </span>
                                  ) : item.state?.googleLastCrawlAt ? (
                                    <span className="admin-idx-subline">Обход: {formatTashkentDateTime(item.state.googleLastCrawlAt)}</span>
                                  ) : item.canonicalMismatch ? (
                                    <span className="admin-idx-subline admin-idx-err-note">Другой canonical</span>
                                  ) : googleBadge.subHint ? (
                                    <span className="admin-idx-subline">{googleBadge.subHint}</span>
                                  ) : null}
                                </div>
                              </td>
                              <td className="admin-idx-td-actions admin-idx-col-actions" data-label="Действия">
                                <div className="admin-idx-row-actions">
                                  <button
                                    type="button"
                                    className={`admin-idx-icon-btn${isExpanded ? ' is-active' : ''}`}
                                    aria-expanded={isExpanded}
                                    title="Почему такой статус и что сделать"
                                    aria-label={`Диагностика и советы для ${item.path}`}
                                    onClick={() => setExpandedUrl((prev) => (prev === item.url ? null : item.url))}
                                  >
                                    <Info size={14} aria-hidden="true" />
                                  </button>
                                  <button
                                    type="button"
                                    className="admin-idx-icon-btn"
                                    disabled={Boolean(busyAction)}
                                    title="Проверить эту страницу в Google Search Console"
                                    aria-label={`Проверить ${item.path} в Google Search Console`}
                                    onClick={() => void runAction('inspect_google', { urls: [item.url] })}
                                  >
                                    <Search size={14} aria-hidden="true" />
                                  </button>
                                  <button
                                    type="button"
                                    className="admin-idx-icon-btn"
                                    disabled={Boolean(busyAction)}
                                    title="Освежить кэш страницы и отправить во все поисковики"
                                    aria-label={`Освежить кэш и отправить ${item.path}`}
                                    onClick={() => void runAction('refresh_and_submit', { urls: [item.url] })}
                                  >
                                    <Send size={14} aria-hidden="true" />
                                  </button>
                                  {item.state?.googleVerdict !== 'PASS' && (
                                    <button
                                      type="button"
                                      className="admin-idx-icon-btn"
                                      disabled={openingGscUrl === item.url}
                                      title="Открыть эту страницу в Google Search Console → Запросить индексирование"
                                      aria-label={`Открыть ${item.path} в Google Search Console`}
                                      onClick={() => void openUrlInGsc(item.url)}
                                    >
                                      <ExternalLink size={14} aria-hidden="true" />
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                            {isExpanded && (
                              <tr className="admin-idx-diag-row">
                                <td colSpan={6}>
                                  <div className="admin-idx-diag-box">
                                    <div className="admin-idx-diag-box__text">
                                      <strong>{diag.title}</strong>
                                      <p>{diag.advice}</p>
                                    </div>
                                    <div className="admin-idx-diag-box__actions">
                                      <button
                                        type="button"
                                        className="admin-button admin-button--secondary admin-button--compact"
                                        disabled={openingGscUrl === item.url}
                                        onClick={() => void openUrlInGsc(item.url)}
                                      >
                                        <ExternalLink size={13} aria-hidden="true" />
                                        <span>{openingGscUrl === item.url ? 'Открываем GSC…' : 'Открыть в GSC'}</span>
                                      </button>
                                      <button
                                        type="button"
                                        className="admin-button admin-button--secondary admin-button--compact"
                                        disabled={Boolean(busyAction)}
                                        onClick={() => void runAction('inspect_google', { urls: [item.url] })}
                                      >
                                        <Search size={13} aria-hidden="true" />
                                        <span>Проверить в Google</span>
                                      </button>
                                      {diag.actionType === 'refresh' && (
                                        <button
                                          type="button"
                                          className="admin-button admin-button--primary admin-button--compact"
                                          disabled={Boolean(busyAction)}
                                          onClick={() => void runAction('refresh_and_submit', { urls: [item.url] })}
                                        >
                                          <RefreshCw size={13} aria-hidden="true" />
                                          <span>Освежить кэш и отправить</span>
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
              {pageCount > 1 && (
                <nav className="admin-row-actions" aria-label="Страницы реестра" style={{ padding: '12px 18px', flexWrap: 'wrap' }}>
                  <button type="button" className="admin-button admin-button--quiet admin-button--compact" aria-label="Предыдущая страница" disabled={page === 0} onClick={() => setInventoryPage(page - 1)}>Назад</button>
                  <span className="admin-meta" role="status">Страница {page + 1} из {pageCount}</span>
                  <button type="button" className="admin-button admin-button--quiet admin-button--compact" aria-label="Следующая страница" disabled={page + 1 >= pageCount} onClick={() => setInventoryPage(page + 1)}>Далее</button>
                </nav>
              )}
            </div>
          )}

          {/* Вкладка 2: Подключения и авто-крон */}
          {activeTab === 'connections' && (
            <div className="admin-idx-setup-grid">
              <div className="admin-card admin-idx-panel">
                <div className="admin-idx-panel__head">
                  <div>
                    <h3 className="admin-idx-panel__title">1. Google Search Console</h3>
                    <p className="admin-idx-panel__sub">
                      Менять Google-аккаунт не нужно: добавьте сервисный email как пользователя ресурса <code className="admin-idx-inline-code">{data.config.gscProperty}</code>.
                    </p>
                  </div>
                  <span className={`admin-idx-badge admin-idx-badge--${data.config.gscConfigured ? 'ok' : 'warn'}`}>
                    {data.config.gscConfigured ? 'Ключ подключён' : 'Нужен ключ'}
                  </span>
                </div>

                {data.config.gscClientEmail && (
                  <div className="admin-idx-copy-row">
                    <code>{data.config.gscClientEmail}</code>
                    <button
                      type="button"
                      className="admin-button admin-button--secondary admin-button--compact"
                      onClick={() => void copyText(data.config.gscClientEmail || '', 'Email сервисного аккаунта')}
                    >
                      <Copy size={13} aria-hidden="true" />
                      <span>Копировать</span>
                    </button>
                  </div>
                )}

                <ol className="admin-idx-steps">
                  <li className="admin-idx-step">
                    <span className="admin-idx-step__num" aria-hidden="true">1</span>
                    <span>
                      В Google Cloud Console для проекта этого аккаунта включите <strong>Google Search Console API</strong>.
                    </span>
                  </li>
                  <li className="admin-idx-step">
                    <span className="admin-idx-step__num" aria-hidden="true">2</span>
                    <span>
                      В Search Console откройте <strong>Настройки → Пользователи и&nbsp;разрешения</strong> и&nbsp;добавьте адрес выше с&nbsp;ролью <strong>Владелец</strong> (роль «Полный» проверяет URL, но даёт 403 на&nbsp;отправке Sitemap).
                    </span>
                  </li>
                  <li className="admin-idx-step">
                    <span className="admin-idx-step__num" aria-hidden="true">3</span>
                    <span>
                      Переменные Cloudflare Pages: <code>GSC_SERVICE_ACCOUNT_JSON</code> и&nbsp;при необходимости <code>GSC_PROPERTY</code>.
                    </span>
                  </li>
                </ol>

                {data.gscSitemap.hint && (
                  <div className="admin-notice admin-notice--warning">
                    <p>{data.gscSitemap.hint}</p>
                  </div>
                )}

                <div className="admin-idx-gsc-summary">
                  <div className="admin-idx-gsc-summary__row">
                    <span>Карта сайта в Google</span>
                    <strong className={`admin-idx-tone--${gscStatusView.tone}`}>{gscStatusView.value}</strong>
                  </div>
                  <div className="admin-idx-gsc-summary__row">
                    <span>Страниц в Sitemap</span>
                    <strong>{data.stats.totalUrls}</strong>
                  </div>
                  <div className="admin-idx-gsc-summary__row">
                    <span>Проверено инспектором</span>
                    <strong>{data.stats.googleIndexedCount} из {data.stats.googleInspectedCount} ({googlePercent}%)</strong>
                  </div>
                </div>
              </div>

              <div className="admin-card admin-idx-panel">
                <div className="admin-idx-panel__head">
                  <div>
                    <h3 className="admin-idx-panel__title">2. Поисковые каналы и ускорение</h3>
                    <p className="admin-idx-panel__sub">
                      Состояние интеграций для мгновенного оповещения поисковиков и&nbsp;сброса кэша сайта во&nbsp;всех регионах.
                    </p>
                  </div>
                  <span className={`admin-idx-badge admin-idx-badge--${data.config.indexNowConfigured ? 'ok' : 'warn'}`}>
                    {data.config.indexNowConfigured ? 'IndexNow активен' : 'Не настроен'}
                  </span>
                </div>

                <ul className="admin-idx-conn-list">
                  {connectionItems.map((conn) => (
                    <li key={conn.id} className="admin-idx-conn-item">
                      <div className="admin-idx-conn-item__top">
                        <span className="admin-idx-conn-item__name">
                          {conn.ok
                            ? <CheckCircle2 size={15} style={{ color: 'var(--adm-success)' }} aria-hidden="true" />
                            : conn.warn
                              ? <AlertTriangle size={15} style={{ color: 'var(--adm-warning)' }} aria-hidden="true" />
                              : <Info size={15} style={{ color: 'var(--adm-text-tertiary)' }} aria-hidden="true" />}
                          <span>{conn.name}</span>
                        </span>
                        <span className={`admin-idx-badge admin-idx-badge--${conn.ok ? 'ok' : conn.warn ? 'warn' : 'muted'}`}>
                          {conn.statusLabel}
                        </span>
                      </div>
                      <p className="admin-idx-conn-item__desc">{conn.desc}</p>
                      {conn.url && (
                        <a
                          href={conn.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="admin-idx-key-url"
                        >
                          <span>{conn.url}</span>
                          <ExternalLink size={12} aria-hidden="true" />
                        </a>
                      )}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="admin-card admin-idx-panel admin-idx-setup-card--full">
                <div className="admin-idx-panel__head">
                  <div>
                    <h3 className="admin-idx-panel__title">3. Автоматический запуск в&nbsp;конце дня (Cloudflare Worker)</h3>
                    <p className="admin-idx-panel__sub">
                      Добавьте этот вызов в ваш воркер <code>meta-outbox-cron</code> (он уже запускается каждые 15&nbsp;минут с&nbsp;тем же секретом). Сервер сам дожидается выбранного часа по&nbsp;Ташкенту и&nbsp;выполняет отправку ровно 1&nbsp;раз в&nbsp;сутки.
                    </p>
                  </div>
                  <div className="admin-idx-hero-actions">
                    <span className={`admin-idx-badge admin-idx-badge--${data.cronHeartbeat?.at ? 'ok' : data.config.cronSecretConfigured ? 'warn' : 'muted'}`}>
                      {data.cronHeartbeat?.at
                        ? `Воркер активен · ${formatTashkentDateTime(data.cronHeartbeat.at)}`
                        : data.config.cronSecretConfigured
                          ? 'Ожидает сигнала от meta-outbox-cron'
                          : 'Нужен META_CAPI_DEBUG_SECRET'}
                    </span>
                    <button
                      type="button"
                      className="admin-button admin-button--secondary admin-button--compact"
                      onClick={() => void copyText(workerCronSnippet, 'Код для Cloudflare Worker')}
                    >
                      <Copy size={13} aria-hidden="true" />
                      <span>Копировать код для Worker</span>
                    </button>
                  </div>
                </div>
                <pre className="admin-idx-code">{workerCronSnippet}</pre>
              </div>
            </div>
          )}

          {/* Вкладка 3: Журнал отправок */}
          {activeTab === 'runs' && (
            <div className="admin-card admin-gsc-table-card">
              <div className="admin-gsc-table-scroll">
                <table className="admin-gsc-table admin-idx-runs-table">
                  <thead>
                    <tr>
                      <th className="admin-idx-col-nowrap">Время (Ташкент)</th>
                      <th className="admin-idx-col-nowrap">Источник</th>
                      <th className="admin-idx-col-nowrap">Канал</th>
                      <th className="admin-idx-col-nowrap">Статус</th>
                      <th className="admin-idx-col-nowrap admin-idx-col-num">URL</th>
                      <th>Результат</th>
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
                            <td className="admin-idx-col-nowrap" data-label="Время">
                              {formatTashkentDateTime(run.createdAt)}
                            </td>
                            <td className="admin-idx-col-nowrap" data-label="Источник">
                              {formatTriggerLabel(run.triggerSource)}
                            </td>
                            <td className="admin-idx-col-nowrap" style={{ fontWeight: 600 }} data-label="Канал">
                              {formatChannelLabel(run.channel)}
                            </td>
                            <td className="admin-idx-col-nowrap" data-label="Статус">
                              <span className={`admin-idx-badge admin-idx-badge--${tone}`}>{statusLabel}</span>
                            </td>
                            <td className="admin-idx-col-nowrap admin-idx-col-num" data-label="URL">{run.urlsCount}</td>
                            <td className="admin-idx-run-result" data-label="Результат">
                              <div>{run.summary}</div>
                              {run.urls.length > 0 && (
                                <details className="admin-idx-run-urls">
                                  <summary>Показать адреса ({run.urls.length})</summary>
                                  <div className="admin-idx-run-urls__list">
                                    {run.urls.slice(0, 30).map((u) => (
                                      <code key={u} className="admin-idx-run-urls__chip">{u}</code>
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
