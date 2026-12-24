import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import RealUserVitals from './RealUserVitals';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  Gauge,
  LoaderCircle,
  Monitor,
  Play,
  RefreshCw,
  Smartphone,
  Square,
} from 'lucide-react';

type Strategy = 'mobile' | 'desktop';
type RunStatus = 'idle' | 'running' | 'done' | 'error';
type FatalErrorCode =
  | 'PAGESPEED_KEY_REQUIRED'
  | 'PAGESPEED_QUOTA_EXCEEDED'
  | 'PAGESPEED_CONFIGURATION_ERROR'
  | 'ADMIN_AUTH_REQUIRED'
  | 'ADMIN_RATE_LIMITED';
type ApiBlock = 'quota' | 'configuration' | 'auth' | 'rate-limit';

interface AuditMetric {
  value: number | null;
  unit: string | null;
  displayValue: string | null;
  score: number | null;
}

interface FieldMetric {
  value: number;
  category: string;
}

interface PerformanceResult {
  url: string;
  finalUrl: string;
  strategy: Strategy;
  cacheHit?: boolean;
  score: number | null;
  scores: {
    performance: number | null;
    accessibility: number | null;
    bestPractices: number | null;
    seo: number | null;
  };
  fetchedAt: string;
  lighthouseVersion: string | null;
  lab: {
    fcp: AuditMetric | null;
    lcp: AuditMetric | null;
    tbt: AuditMetric | null;
    cls: AuditMetric | null;
    speedIndex: AuditMetric | null;
    serverResponse: AuditMetric | null;
    totalBytes: AuditMetric | null;
  };
  field: {
    scope: 'page' | 'origin' | 'none';
    overallCategory: string;
    lcp: FieldMetric | null;
    inp: FieldMetric | null;
    cls: FieldMetric | null;
    fcp: FieldMetric | null;
    ttfb: FieldMetric | null;
  };
  opportunities: Array<{
    id: string;
    title: string;
    displayValue: string | null;
    savingsMs: number;
    savingsBytes: number;
  }>;
  warnings: string[];
}

interface PageRow {
  url: string;
  mobile?: PerformanceResult;
  desktop?: PerformanceResult;
  mobileStatus: RunStatus;
  desktopStatus: RunStatus;
  mobileError?: string;
  desktopError?: string;
}

interface HistoryPoint {
  day: string;
  mobile: number | null;
  desktop: number | null;
  pages: number;
}

interface PagesPayload {
  success?: boolean;
  pages?: string[];
  total?: number;
  truncated?: boolean;
  sitemapUrl?: string;
  apiKeyConfigured?: boolean;
  code?: string;
  error?: string;
  localOnly?: boolean;
}

const STORAGE_KEY = 'ww-admin-performance-results-v1';
const RESULT_FRESHNESS_MS = 12 * 60 * 60 * 1000;
const FATAL_ERROR_CODES = new Set<FatalErrorCode>([
  'PAGESPEED_KEY_REQUIRED',
  'PAGESPEED_QUOTA_EXCEEDED',
  'PAGESPEED_CONFIGURATION_ERROR',
  'ADMIN_AUTH_REQUIRED',
  'ADMIN_RATE_LIMITED',
]);

class PerformanceApiError extends Error {
  code?: string;

  constructor(message: string, code?: string) {
    super(message);
    this.name = 'PerformanceApiError';
    this.code = code;
  }
}

interface RunSummary {
  successCount: number;
  errorCount: number;
  fatal?: {
    code: FatalErrorCode;
    message: string;
  };
}

function isFatalError(error: unknown): error is PerformanceApiError & { code: FatalErrorCode } {
  return error instanceof PerformanceApiError
    && FATAL_ERROR_CODES.has(error.code as FatalErrorCode);
}

function fatalNotice(code: FatalErrorCode): string {
  if (code === 'PAGESPEED_KEY_REQUIRED') {
    return 'ключ PageSpeed API не настроен';
  }
  if (code === 'PAGESPEED_QUOTA_EXCEEDED') {
    return 'дневная квота PageSpeed API исчерпана';
  }
  if (code === 'ADMIN_AUTH_REQUIRED') {
    return 'пароль администратора больше не принят';
  }
  if (code === 'ADMIN_RATE_LIMITED') {
    return 'достигнут минутный лимит запросов админки';
  }
  return 'ключ или доступ к PageSpeed Insights API настроены некорректно';
}

function blockedTitle(block: ApiBlock): string {
  if (block === 'quota') return 'Квота PageSpeed Insights исчерпана';
  if (block === 'configuration') return 'PageSpeed Insights API настроен некорректно';
  if (block === 'auth') return 'Нужно заново войти в админку';
  return 'Минутный лимит запросов исчерпан';
}

function blockedDescription(block: ApiBlock): string {
  if (block === 'quota') {
    return 'Новые проверки остановлены, чтобы не повторять заведомо отклонённые запросы. Дождитесь обновления дневной квоты или увеличьте лимит в Google Cloud.';
  }
  if (block === 'configuration') {
    return 'Проверьте, что PageSpeed Insights API включён, ключ действителен, а API restrictions разрешают pagespeedonline.googleapis.com.';
  }
  if (block === 'auth') {
    return 'Сервер больше не принимает текущий пароль. Обновите страницу и войдите в админку заново.';
  }
  return 'Новые проверки остановлены. Подождите до следующего минутного окна, затем обновите sitemap и повторите запуск.';
}

/** Запрос одного замера, который можно отменить при уходе из раздела (DA-122). */
type AuditRequest = AbortController;

function formatMeasuredAt(value: string): string {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return 'время неизвестно';
  return new Date(time).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
}

/** Адрес, который на самом деле измерил PageSpeed, если он не тот, что в списке. */
export function redirectedTo(result: Pick<PerformanceResult, 'url' | 'finalUrl'>): string {
  const normalize = (value: string) => {
    try {
      const url = new URL(value);
      const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : url.pathname;
      return `${url.host.replace(/^www\./, '')}${path}${url.search}`;
    } catch {
      return value.trim();
    }
  };
  if (!result.finalUrl || !result.url) return '';
  return normalize(result.finalUrl) === normalize(result.url) ? '' : result.finalUrl;
}

function freshStoredResult(result: PerformanceResult | undefined): PerformanceResult | undefined {
  if (!result?.fetchedAt) return undefined;
  const fetchedAt = Date.parse(result.fetchedAt);
  if (!Number.isFinite(fetchedAt)) return undefined;
  const age = Date.now() - fetchedAt;
  return age >= 0 && age <= RESULT_FRESHNESS_MS ? result : undefined;
}

/**
 * Что лежит в localStorage по странице: последний удачный замер и, если
 * последняя попытка не удалась, её ошибка (DA-124). Без ошибки после
 * перезагрузки старый замер выглядел свежим и «готовым».
 */
type StoredPage = Partial<Record<Strategy, PerformanceResult>> & {
  mobileError?: string;
  desktopError?: string;
};

function readStoredResults(): Record<string, StoredPage> {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function scoreTone(score: number | null): string {
  if (score === null) return 'border-[var(--adm-border)] text-[var(--adm-fg)]/45';
  if (score >= 90) return 'border-emerald-500 text-emerald-600 dark:text-emerald-400';
  if (score >= 50) return 'border-amber-500 text-amber-600 dark:text-amber-400';
  return 'border-[var(--adm-danger)] text-[var(--adm-danger)]';
}

function ScoreBadge({ score, label }: { score: number | null; label: string }) {
  return (
    <div className="perf-audit__score" title={`${label}: ${score ?? 'нет данных'}`}>
      <span className={`flex h-10 w-10 items-center justify-center rounded-full border-[3px] text-sm font-semibold tabular-nums ${scoreTone(score)}`}>
        {score ?? '—'}
      </span>
      <span className="perf-audit__score-label text-[10px] leading-tight text-[var(--adm-fg)]/60">{label}</span>
    </div>
  );
}

function formatMetric(metric: AuditMetric | null, fallback = '—'): string {
  if (!metric) return fallback;
  if (metric.displayValue) return metric.displayValue;
  if (metric.value === null) return fallback;
  return String(Math.round(metric.value * 100) / 100);
}

function formatRuFixed(value: number, digits: number): string {
  return value.toLocaleString('ru-RU', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function formatField(metric: FieldMetric | null, unit: 'ms' | 'score'): string {
  if (!metric) return '—';
  if (unit === 'score') return formatRuFixed(metric.value, 2);
  return metric.value >= 1000 ? `${formatRuFixed(metric.value / 1000, 1)} с` : `${Math.round(metric.value)} мс`;
}

function formatBytes(bytes: number): string {
  if (!bytes) return '';
  if (bytes >= 1024 * 1024) return `${formatRuFixed(bytes / 1024 / 1024, 1)} МБ`;
  return `${Math.round(bytes / 1024)} КБ`;
}

/**
 * Свёрнутая строка страницы показывает главное — оценку скорости в Mobile
 * и Desktop. Раньше все 28 страниц были развёрнуты сразу и раздел вырастал
 * до семи с лишним тысяч пикселей, из-за чего его просто пролистывали.
 */
function scoreTone2(score: number | null): 'good' | 'mid' | 'bad' | 'idle' {
  if (score == null) return 'idle';
  return score >= 90 ? 'good' : score >= 50 ? 'mid' : 'bad';
}

function HistoryBar({ score }: { score: number | null }) {
  return (
    <span className="perf-history__metric">
      <span className="perf-history__track">
        <i style={{ width: `${score ?? 0}%` }} data-tone={scoreTone2(score)} />
      </span>
      <b>{score ?? '—'}</b>
    </span>
  );
}

function ScoreChip({ label, score, status }: { label: string; score: number | null | undefined; status: RunStatus }) {
  if (status === 'running') {
    return (
      <span className="perf-chip" data-tone="idle" title={`${label}: проверяется`}>
        {label}<LoaderCircle className="h-3 w-3 animate-spin" aria-hidden="true" />
      </span>
    );
  }
  if (status === 'error') {
    return (
      <span className="perf-chip" data-tone="bad" title={`${label}: проверка не удалась`}>
        {label}<AlertTriangle className="h-3 w-3" aria-hidden="true" />
      </span>
    );
  }
  const tone = score == null ? 'idle' : score >= 90 ? 'good' : score >= 50 ? 'mid' : 'bad';
  return (
    <span className="perf-chip" data-tone={tone} title={`${label}: ${score ?? 'ещё не проверялась'}`}>
      {label}<strong>{score ?? '—'}</strong>
    </span>
  );
}

function AuditPanel({
  strategy,
  result,
  status,
  error,
}: {
  strategy: Strategy;
  result?: PerformanceResult;
  status: RunStatus;
  error?: string;
}) {
  const DeviceIcon = strategy === 'mobile' ? Smartphone : Monitor;
  const title = strategy === 'mobile' ? 'Mobile' : 'Desktop';

  return (
    <section className="perf-audit rounded-xl border border-[var(--adm-border)] bg-[var(--adm-card)] p-3">
      <div className="mb-3 flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-xs font-semibold">
          <DeviceIcon className="h-4 w-4 text-[var(--adm-primary)]" aria-hidden="true" />
          {title}
        </span>
        <span className="flex items-center gap-1.5">
          {status === 'done' && result?.cacheHit && (
            <span
              className="rounded-full border border-[var(--adm-border)] bg-[var(--adm-muted)]/40 px-1.5 py-0.5 text-[9px] font-medium text-[var(--adm-fg)]/55"
              title="Результат взят из серверного кэша — новый запрос к Google не выполнялся"
            >
              кэш
            </span>
          )}
          {status === 'running' && <LoaderCircle className="h-4 w-4 animate-spin text-[var(--adm-primary)]" aria-label="Проверяется" />}
          {status === 'done' && <CheckCircle2 className="h-4 w-4 text-emerald-500" aria-label="Готово" />}
          {status === 'error' && <AlertTriangle className="h-4 w-4 text-[var(--adm-danger)]" aria-label="Ошибка" />}
        </span>
      </div>

      {status === 'error' ? (
        <div className="min-h-20 text-xs leading-relaxed">
          <p className="text-[var(--adm-danger)]">{error || 'Проверка не удалась'}</p>
          {result && (
            // Старый замер не выдаётся за свежий (DA-124): видно, от какого он числа.
            <p className="mt-1 text-[var(--adm-fg)]/65">
              Последний удачный замер — {formatMeasuredAt(result.fetchedAt)}: скорость {result.scores.performance ?? '—'}.
            </p>
          )}
        </div>
      ) : (
        <>
          {result && (
            <p className="mb-2 text-[11px] text-[var(--adm-fg)]/70">Замер {formatMeasuredAt(result.fetchedAt)}</p>
          )}
          {result && redirectedTo(result) && (
            // Проверка ушла по перенаправлению на другой адрес (DA-123): оценка
            // относится к нему, а не к странице из списка.
            <p className="mb-2 text-xs text-[var(--adm-warning,#b45309)]">
              Измерен другой адрес: {redirectedTo(result)} — страница перенаправляет.
            </p>
          )}
        </>
      )}
      {status === 'error' ? null : (
        <>
          <div className="perf-audit__metrics">
            <ScoreBadge score={result?.scores.performance ?? null} label="Скорость" />
            <ScoreBadge score={result?.scores.accessibility ?? null} label="Доступность" />
            <ScoreBadge score={result?.scores.bestPractices ?? null} label="Рекомендации" />
            <ScoreBadge score={result?.scores.seo ?? null} label="SEO" />
          </div>
          <div className="perf-audit__metrics mt-3 border-t border-[var(--adm-border)] pt-2 text-center">
            <div><span className="block text-[10px] text-[var(--adm-fg)]/50">LCP</span><strong className="text-xs tabular-nums">{formatMetric(result?.lab.lcp || null)}</strong></div>
            <div><span className="block text-[10px] text-[var(--adm-fg)]/50">TBT</span><strong className="text-xs tabular-nums">{formatMetric(result?.lab.tbt || null)}</strong></div>
            <div><span className="block text-[10px] text-[var(--adm-fg)]/50">CLS</span><strong className="text-xs tabular-nums">{formatMetric(result?.lab.cls || null)}</strong></div>
            <div><span className="block text-[10px] text-[var(--adm-fg)]/50">Вес</span><strong className="text-xs tabular-nums">{formatMetric(result?.lab.totalBytes || null)}</strong></div>
          </div>
          <div className="adm-inset mt-2 px-2.5 py-2 text-[10px] text-[var(--adm-fg)]/60">
            {result?.field.scope === 'none' || !result
              ? 'Реальные данные CrUX: нет данных'
              : `CrUX ${result.field.scope === 'page' ? 'страницы' : 'домена'} · LCP ${formatField(result.field.lcp, 'ms')} · INP ${formatField(result.field.inp, 'ms')} · CLS ${formatField(result.field.cls, 'score')}`}
          </div>
          {result && (result.opportunities.length > 0 || result.warnings.length > 0) && (
            <details className="mt-2 text-xs">
              <summary className="cursor-pointer text-[var(--adm-primary)]">Что улучшить</summary>
              <div className="mt-2 space-y-1.5 text-[var(--adm-fg)]/65">
                {result.opportunities.map((item) => (
                  <p key={item.id}>
                    {item.title}
                    {item.displayValue ? ` — ${item.displayValue}` : ''}
                    {!item.displayValue && item.savingsMs ? ` — до ${item.savingsMs} мс` : ''}
                    {!item.displayValue && !item.savingsMs && item.savingsBytes ? ` — ${formatBytes(item.savingsBytes)}` : ''}
                  </p>
                ))}
                {result.warnings.map((warning, index) => <p key={`${warning}-${index}`}>{warning}</p>)}
              </div>
            </details>
          )}
        </>
      )}
    </section>
  );
}

export default function AdminPerformance({ password }: { password: string }) {
  const [rows, setRows] = useState<PageRow[]>([]);
  const [loadingPages, setLoadingPages] = useState(true);
  const [running, setRunning] = useState(false);
  const [stopping, setStopping] = useState(false);
  const runPending = useRef(false);
  const pagesRequest = useRef(null as AbortController | null);
  const [notice, setNotice] = useState('');
  const [sitemapUrl, setSitemapUrl] = useState('');
  const [apiKeyConfigured, setApiKeyConfigured] = useState<boolean | null>(null);
  const [apiBlocked, setApiBlocked] = useState<ApiBlock | null>(null);
  const [storageHydrated, setStorageHydrated] = useState(false);
  const [openRows, setOpenRows] = useState<Set<string>>(() => new Set());
  const [history, setHistory] = useState<HistoryPoint[] | null>(null);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyFailure, setHistoryFailure] = useState<{ error: string; migration?: string } | null>(null);
  const historyRequest = useRef(null as AbortController | null);
  const wasRunning = useRef(false);

  const loadHistory = useCallback(async () => {
    historyRequest.current?.abort();
    const controller = new AbortController();
    historyRequest.current = controller;
    setHistoryLoading(true);
    setHistoryFailure(null);
    try {
      const response = await fetch(`/api/admin/performance?history=1&days=30&timezone_offset=${new Date().getTimezoneOffset()}`, {
        headers: { 'X-Admin-Password': password },
        credentials: 'same-origin',
        cache: 'no-store',
        signal: controller.signal,
      });
      const payload = await response.json().catch(() => null) as {
        success?: boolean; history?: HistoryPoint[]; migration?: string; error?: string;
      } | null;
      if (controller.signal.aborted) return;
      if (!response.ok || !payload?.success) {
        setHistoryFailure({
          error: payload?.error || 'Не удалось загрузить историю замеров.',
          migration: payload?.migration,
        });
        return;
      }
      setHistory(payload.history || []);
    } catch {
      if (!controller.signal.aborted) setHistoryFailure({ error: 'Не удалось загрузить историю замеров.' });
    } finally {
      if (!controller.signal.aborted) setHistoryLoading(false);
    }
  }, [password]);

  useEffect(() => {
    void loadHistory();
    return () => historyRequest.current?.abort();
  }, [loadHistory]);

  // Прогон закончился — история пополнилась, перечитываем её.
  useEffect(() => {
    if (wasRunning.current && !running) void loadHistory();
    wasRunning.current = running;
  }, [loadHistory, running]);

  const toggleRow = useCallback((url: string) => {
    setOpenRows((current) => {
      const next = new Set(current);
      if (next.has(url)) next.delete(url);
      else next.add(url);
      return next;
    });
  }, []);
  const stopRequested = useRef(false);
  const auditRequests = useRef(new Set<AuditRequest>());

  // Ушли из раздела посреди пакетной проверки — следующие страницы не
  // запускаются и текущий запрос отменяется: раньше квота PageSpeed тратилась
  // уже без экрана, кнопки «Остановить» и итогов (DA-122).
  useEffect(() => () => {
    stopRequested.current = true;
    for (const controller of auditRequests.current) controller.abort();
    auditRequests.current.clear();
  }, []);

  const applyFatalBlock = useCallback((code: FatalErrorCode) => {
    if (code === 'PAGESPEED_KEY_REQUIRED') setApiKeyConfigured(false);
    if (code === 'PAGESPEED_QUOTA_EXCEEDED') setApiBlocked('quota');
    if (code === 'PAGESPEED_CONFIGURATION_ERROR') setApiBlocked('configuration');
    if (code === 'ADMIN_AUTH_REQUIRED') setApiBlocked('auth');
    if (code === 'ADMIN_RATE_LIMITED') setApiBlocked('rate-limit');
  }, []);

  const runCounts = useMemo(() => rows.reduce((counts, row) => {
    for (const status of [row.mobileStatus, row.desktopStatus]) {
      if (status === 'done') counts.success += 1;
      if (status === 'error') counts.errors += 1;
    }
    return counts;
  }, { success: 0, errors: 0 }), [rows]);
  const completedRuns = runCounts.success + runCounts.errors;
  const totalRuns = rows.length * 2;

  const loadPages = useCallback(async () => {
    pagesRequest.current?.abort();
    const request = new AbortController();
    pagesRequest.current = request;
    setLoadingPages(true);
    setNotice('');
    try {
      const response = await fetch('/api/admin/performance', {
        headers: { 'X-Admin-Password': password },
        credentials: 'same-origin',
        cache: 'no-store',
        signal: request.signal,
      });
      const payload = await response.json().catch(() => ({})) as PagesPayload;
      if (request.signal.aborted) return;
      if (!response.ok || !payload.success || !Array.isArray(payload.pages)) {
        throw new PerformanceApiError(payload.error || `HTTP ${response.status}`, payload.code);
      }
      const stored = readStoredResults();
      setRows(payload.pages.map((url) => {
        const mobile = freshStoredResult(stored[url]?.mobile);
        const desktop = freshStoredResult(stored[url]?.desktop);
        const mobileError = typeof stored[url]?.mobileError === 'string' ? stored[url]?.mobileError : undefined;
        const desktopError = typeof stored[url]?.desktopError === 'string' ? stored[url]?.desktopError : undefined;
        return {
          url,
          mobile,
          desktop,
          mobileError,
          desktopError,
          mobileStatus: mobileError ? 'error' : mobile ? 'done' : 'idle',
          desktopStatus: desktopError ? 'error' : desktop ? 'done' : 'idle',
        };
      }));
      setStorageHydrated(true);
      setSitemapUrl(payload.sitemapUrl || '');
      setApiKeyConfigured(payload.apiKeyConfigured !== false);
      setApiBlocked(null);
      if (payload.truncated) setNotice(`В sitemap ${payload.total} страниц; показаны первые ${payload.pages.length}.`);
    } catch (error) {
      if (request.signal.aborted) return;
      setApiKeyConfigured(null);
      if (isFatalError(error)) applyFatalBlock(error.code);
      setNotice(error instanceof Error ? error.message : 'Не удалось загрузить sitemap.xml');
    } finally {
      if (pagesRequest.current === request) {
        pagesRequest.current = null;
        setLoadingPages(false);
      }
    }
  }, [applyFatalBlock, password]);

  useEffect(() => {
    void loadPages();
    return () => {
      pagesRequest.current?.abort();
      pagesRequest.current = null;
    };
  }, [loadPages]);

  useEffect(() => {
    if (!storageHydrated) return;
    const stored: Record<string, StoredPage> = {};
    rows.forEach((row) => {
      const mobileError = row.mobileStatus === 'error' ? row.mobileError : undefined;
      const desktopError = row.desktopStatus === 'error' ? row.desktopError : undefined;
      if (row.mobile || row.desktop || mobileError || desktopError) {
        stored[row.url] = { mobile: row.mobile, desktop: row.desktop, mobileError, desktopError };
      }
    });
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
    } catch {
      // Браузер может запретить localStorage; результаты всё равно остаются на экране.
    }
  }, [rows, storageHydrated]);

  const updateRow = useCallback((url: string, patch: Partial<PageRow>) => {
    setRows((current) => current.map((row) => row.url === url ? { ...row, ...patch } : row));
  }, []);

  const audit = useCallback(async (url: string, strategy: Strategy, force = false): Promise<PerformanceResult> => {
    const endpoint = new URL('/api/admin/performance', window.location.origin);
    endpoint.searchParams.set('url', url);
    endpoint.searchParams.set('strategy', strategy);
    endpoint.searchParams.set('timezone_offset', String(new Date().getTimezoneOffset()));
    if (force) endpoint.searchParams.set('force', '1');
    const controller = new AbortController();
    auditRequests.current.add(controller);
    let response: Response;
    try {
      response = await fetch(endpoint.toString(), {
        headers: { 'X-Admin-Password': password },
        credentials: 'same-origin',
        cache: 'no-store',
        signal: controller.signal,
      });
    } finally {
      auditRequests.current.delete(controller);
    }
    const payload = await response.json().catch(() => ({})) as {
      success?: boolean;
      result?: PerformanceResult;
      error?: string;
      code?: string;
      cached?: boolean;
      apiKeyConfigured?: boolean;
    };
    if (!response.ok || !payload.success || !payload.result) {
      throw new PerformanceApiError(payload.error || `HTTP ${response.status}`, payload.code);
    }
    return {
      ...payload.result,
      cacheHit: payload.cached === true,
    };
  }, [password]);

  const runPage = useCallback(async (url: string, force = false): Promise<RunSummary> => {
    const summary: RunSummary = { successCount: 0, errorCount: 0 };
    for (const strategy of ['mobile', 'desktop'] as const) {
      if (stopRequested.current) break;
      const statusKey = strategy === 'mobile' ? 'mobileStatus' : 'desktopStatus';
      const errorKey = strategy === 'mobile' ? 'mobileError' : 'desktopError';
      const resultKey = strategy;
      updateRow(url, { [statusKey]: 'running', [errorKey]: undefined });
      try {
        const result = await audit(url, strategy, force);
        updateRow(url, { [statusKey]: 'done', [resultKey]: result });
        summary.successCount += 1;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Проверка не удалась';
        updateRow(url, {
          [statusKey]: 'error',
          [errorKey]: message,
        });
        summary.errorCount += 1;
        if (isFatalError(error)) {
          summary.fatal = { code: error.code, message };
          applyFatalBlock(error.code);
          break;
        }
      }
    }
    return summary;
  }, [applyFatalBlock, audit, updateRow]);

  const runAll = async () => {
    if (runPending.current || pagesRequest.current || rows.length === 0) return;
    runPending.current = true;
    stopRequested.current = false;
    setStopping(false);
    setRunning(true);
    setNotice('Проверка идёт по очереди: Mobile, затем Desktop для каждой страницы.');
    setRows((current) => current.map((row) => ({
      ...row,
      mobileStatus: 'idle',
      desktopStatus: 'idle',
      mobileError: undefined,
      desktopError: undefined,
    })));
    let successCount = 0;
    let errorCount = 0;
    let fatal: RunSummary['fatal'];
    try {
      for (const row of rows) {
        if (stopRequested.current) break;
        const summary = await runPage(row.url);
        successCount += summary.successCount;
        errorCount += summary.errorCount;
        if (summary.fatal) {
          fatal = summary.fatal;
          break;
        }
      }
      if (fatal) {
        setNotice(`Проверка остановлена: ${fatalNotice(fatal.code)}. Успешно: ${successCount}, ошибок: ${errorCount}. Остальные проверки не запускались.`);
      } else if (stopRequested.current) {
        setNotice(`Проверка остановлена вручную. Успешно: ${successCount}, ошибок: ${errorCount}. Готовые результаты сохранены.`);
      } else {
        setNotice(`Проверка завершена. Успешно: ${successCount}, ошибок: ${errorCount}.`);
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Проверка неожиданно прервалась.');
    } finally {
      runPending.current = false;
      setStopping(false);
      setRunning(false);
    }
  };

  const runOne = async (url: string) => {
    if (runPending.current || pagesRequest.current) return;
    runPending.current = true;
    stopRequested.current = false;
    setStopping(false);
    setRunning(true);
    setNotice('Перепроверяю страницу без использования кэша…');
    try {
      const summary = await runPage(url, true);
      if (summary.fatal) {
        setNotice(`Перепроверка остановлена: ${fatalNotice(summary.fatal.code)}. Успешно: ${summary.successCount}, ошибок: ${summary.errorCount}.`);
      } else if (stopRequested.current) {
        setNotice(`Перепроверка остановлена вручную. Успешно: ${summary.successCount}, ошибок: ${summary.errorCount}.`);
      } else {
        setNotice(`Перепроверка завершена. Успешно: ${summary.successCount}, ошибок: ${summary.errorCount}.`);
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Перепроверка неожиданно прервалась.');
    } finally {
      runPending.current = false;
      setStopping(false);
      setRunning(false);
    }
  };

  const auditDisabled = apiKeyConfigured === false || apiBlocked !== null;

  return (
    <div className="admin-stack admin-stack--lg">
      <RealUserVitals password={password} />

      <div className="admin-section-header admin-section-header--wide-actions">
        <div>
          <p className="admin-eyebrow">PageSpeed Insights</p>
          <h2 className="admin-title">Скорость всех страниц</h2>
          <p className="admin-subtitle">Лабораторные оценки Lighthouse для страниц из sitemap.xml на телефоне и компьютере. Полевые данные CrUX показаны отдельно для страницы или домена.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {running ? (
            <button
              type="button"
              className="admin-button admin-button--danger"
              disabled={stopping}
              onClick={() => { stopRequested.current = true; setStopping(true); }}
            >
              <Square className="h-4 w-4" aria-hidden="true" /> {stopping ? 'Останавливаю…' : 'Остановить'}
            </button>
          ) : (
            <button type="button" className="admin-button admin-button--primary" disabled={loadingPages || rows.length === 0 || auditDisabled} onClick={() => void runAll()}>
              <Play className="h-4 w-4" aria-hidden="true" /> Проверить страницы из списка
            </button>
          )}
          <button type="button" className="admin-button admin-button--secondary" disabled={running || loadingPages || apiBlocked === 'auth'} onClick={() => void loadPages()}>
            <RefreshCw className={loadingPages ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} aria-hidden="true" /> Обновить sitemap
          </button>
        </div>
      </div>

      {apiKeyConfigured === false && (
        <section className="admin-panel border-[var(--adm-danger)]/45 bg-[var(--adm-danger)]/[0.06] p-4" role="alert">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[var(--adm-danger)]" aria-hidden="true" />
            <div className="min-w-0">
              <strong className="text-sm text-[var(--adm-danger)]">PageSpeed Insights API не настроен</strong>
              <p className="mt-1 text-xs leading-relaxed text-[var(--adm-fg)]/70">
                В Google Cloud включите PageSpeed Insights API, создайте или проверьте API key и его ограничения, добавьте ключ в Cloudflare Pages как секрет
                {' '}<code className="font-semibold">PAGESPEED_API_KEY</code> и выполните новый deploy. До этого запуск проверок отключён.
              </p>
              <a
                className="admin-touch-link mt-2 inline-flex items-center gap-1 text-xs font-medium text-[var(--adm-primary)]"
                href="https://developers.google.com/speed/docs/insights/v5/get-started"
                target="_blank"
                rel="noopener noreferrer"
              >
                Официальная инструкция Google <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
            </div>
          </div>
        </section>
      )}

      {apiBlocked && apiKeyConfigured !== false && (
        <section className="admin-panel border-[var(--adm-danger)]/45 bg-[var(--adm-danger)]/[0.06] p-4" role="alert">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[var(--adm-danger)]" aria-hidden="true" />
            <div className="min-w-0">
              <strong className="text-sm text-[var(--adm-danger)]">
                {blockedTitle(apiBlocked)}
              </strong>
              <p className="mt-1 text-xs leading-relaxed text-[var(--adm-fg)]/70">
                {blockedDescription(apiBlocked)}
              </p>
              {(apiBlocked === 'quota' || apiBlocked === 'configuration') && (
                <a
                  className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-[var(--adm-primary)]"
                  href="https://console.cloud.google.com/apis/api/pagespeedonline.googleapis.com/quotas"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Открыть настройки Google Cloud <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              )}
            </div>
          </div>
        </section>
      )}

      <section className="admin-panel p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Gauge className="h-5 w-5 text-[var(--adm-primary)]" aria-hidden="true" />
            <strong>{rows.length} страниц · {totalRuns} проверок</strong>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="admin-meta">{completedRuns}/{totalRuns} обработано</span>
            <span className="text-[10px] font-medium text-emerald-500">успешно: {runCounts.success}</span>
            <span className={`text-[10px] font-medium ${runCounts.errors > 0 ? 'text-[var(--adm-danger)]' : 'text-[var(--adm-fg)]/45'}`}>
              ошибок: {runCounts.errors}
            </span>
          </div>
        </div>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-[var(--adm-muted)]">
          <div
            className={`h-full rounded-full transition-[width] duration-300 ${runCounts.errors > 0 ? 'bg-[var(--adm-danger)]' : 'bg-[var(--adm-primary)]'}`}
            style={{ width: totalRuns ? `${Math.round((completedRuns / totalRuns) * 100)}%` : '0%' }}
          />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {rows.length > 0 && (
            <button
              type="button"
              className="admin-button admin-button--quiet admin-button--compact"
              onClick={() => setOpenRows((current) => (current.size ? new Set() : new Set(rows.map((row) => row.url))))}
            >
              {openRows.size ? 'Свернуть все' : 'Развернуть все'}
            </button>
          )}
          {sitemapUrl && (
            <a className="admin-touch-link inline-flex items-center gap-1 text-xs text-[var(--adm-primary)]" href={sitemapUrl} target="_blank" rel="noopener noreferrer">
              Открыть sitemap.xml <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          )}
        </div>
        {notice && <p className="mt-3 text-xs text-[var(--adm-fg)]/65" role="status">{notice}</p>}
      </section>

        <section className="admin-panel perf-history" aria-label="История замеров" aria-busy={historyLoading}>
          <div className="perf-history__head">
            <div>
              <strong>История замеров</strong>
              <p className="admin-hint">Средняя оценка Lighthouse по проверенным страницам. До 14 дат с замерами за последние 30 дней по местному времени.</p>
            </div>
            <button type="button" className="admin-button admin-button--quiet admin-button--compact" aria-label="Обновить историю замеров" title="Обновить историю замеров" onClick={() => void loadHistory()} disabled={historyLoading}>
              <RefreshCw className={historyLoading ? 'animate-spin' : ''} aria-hidden="true" />
            </button>
          </div>
          {historyFailure && (
            <p className={`admin-notice admin-notice--${historyFailure.migration ? 'warning' : 'danger'}`} role={historyFailure.migration ? 'status' : 'alert'}>
              {historyFailure.migration
                ? <>Примените миграцию <code>{historyFailure.migration}</code>, чтобы сохранять историю замеров.</>
                : historyFailure.error}
              {history ? ' Показаны последние загруженные данные.' : ''}
            </p>
          )}
          {historyLoading && !history && <p className="admin-hint" role="status">Загружаю историю…</p>}
          {history?.length === 0 && <p className="admin-hint">За этот период лабораторных замеров ещё нет.</p>}
          {history && history.length > 0 && (
            <ul className="perf-history__list">
              <li className="perf-history__legend">
                <span className="perf-history__day">Дата</span>
                <span className="perf-history__metric-label">Моб.</span>
                <span className="perf-history__metric-label">ПК</span>
              </li>
              {history.slice(-14).map((point) => (
                <li key={point.day}>
                  <span className="perf-history__day" title={`Страниц в замере: ${point.pages}`}>
                    <time dateTime={point.day}>{new Date(`${point.day}T00:00:00Z`).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', timeZone: 'UTC' })}</time>
                  </span>
                  <HistoryBar score={point.mobile} />
                  <HistoryBar score={point.desktop} />
                </li>
              ))}
            </ul>
          )}
        </section>

      {loadingPages ? (
        <div className="admin-panel flex items-center justify-center gap-2 p-8 text-sm text-[var(--adm-fg)]/60">
          <LoaderCircle className="h-5 w-5 animate-spin" aria-hidden="true" /> Загружаю страницы…
        </div>
      ) : (
        <div className="space-y-2">
          {rows.map((row, index) => {
            const path = new URL(row.url).pathname || '/';
            // Проблемы и идущие проверки раскрываются сами: их прячут в
            // последнюю очередь, ради них раздел и открывают.
            const forced = row.mobileStatus === 'error' || row.desktopStatus === 'error'
              || row.mobileStatus === 'running' || row.desktopStatus === 'running';
            const open = forced || openRows.has(row.url);
            return (
              <article key={row.url} className="admin-panel perf-row" data-open={open || undefined}>
                <div className="perf-row__head">
                  <button
                    type="button"
                    className="perf-row__toggle"
                    aria-expanded={open}
                    onClick={() => toggleRow(row.url)}
                  >
                    <ChevronDown className="perf-row__chevron" aria-hidden="true" />
                    <span className="perf-row__index">{index + 1}</span>
                    <span className="perf-row__path" title={row.url}>{path === '/' ? 'Главная' : path}</span>
                    <span className="perf-row__chips">
                      <ScoreChip label="Моб." score={row.mobile?.scores.performance} status={row.mobileStatus} />
                      <ScoreChip label="ПК" score={row.desktop?.scores.performance} status={row.desktopStatus} />
                    </span>
                  </button>
                  <button
                    type="button"
                    className="admin-button admin-button--quiet admin-button--compact perf-row__recheck"
                    aria-label={`Перепроверить ${path}`}
                    disabled={running || auditDisabled}
                    onClick={() => void runOne(row.url)}
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span className="perf-row__recheck-label">Перепроверить</span>
                  </button>
                </div>

                {open && (
                  <div className="perf-row__body admin-grid-pair">
                    <AuditPanel strategy="mobile" result={row.mobile} status={row.mobileStatus} error={row.mobileError} />
                    <AuditPanel strategy="desktop" result={row.desktop} status={row.desktopStatus} error={row.desktopError} />
                    <a className="perf-row__link" href={row.url} target="_blank" rel="noopener noreferrer">
                      <span>{row.url}</span> <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                    </a>
                  </div>
                )}
              </article>
            );
          })}
          {rows.length === 0 && !notice && <div className="admin-empty">В sitemap.xml нет страниц для проверки.</div>}
        </div>
      )}
    </div>
  );
}
