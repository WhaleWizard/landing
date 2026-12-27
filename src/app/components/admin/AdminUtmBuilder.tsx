import { useState, useEffect, useMemo, useRef } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  RefreshCw,
  AlertCircle,
} from 'lucide-react';
import { confirmAsk, notify } from './AdminFeedback';
import { toCanonicalUrl } from '../SEO';

export function resolveCampaignDestination(raw: string): string {
  if (!raw || raw.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(raw) || /[\\\u0000-\u001f]/.test(raw)) return '';
  try {
    const url = new URL(raw.startsWith('/') ? raw : `/${raw}`, 'https://www.whalewzrd.com');
    if (/^\/(blog|cases)\/[^/]+\/$/.test(url.pathname)) url.pathname = url.pathname.slice(0, -1);
    // Canonical SEO strips campaign metadata by design. A deliberately authored
    // destination, unlike telemetry, must retain the partner query and anchor.
    const destination = new URL(toCanonicalUrl(url.pathname));
    destination.search = url.search;
    destination.hash = url.hash;
    return destination.href;
  } catch {
    return '';
  }
}

export interface UtmPreset {
  id: 'meta' | 'google' | 'telegram' | 'custom';
  name: string;
  source: string;
  medium: string;
  campaign: string;
  content: string;
  term: string;
}

const PRESETS: UtmPreset[] = [
  {
    id: 'meta',
    name: 'Meta Ads',
    source: 'fb',
    medium: 'cpc',
    campaign: '{{campaign.name}}',
    content: '{{ad.name}}',
    term: '{{adset.name}}',
  },
  {
    id: 'google',
    name: 'Google Ads',
    source: 'google',
    medium: 'cpc',
    campaign: '{campaignid}',
    content: '{creative}',
    term: '{keyword}',
  },
  {
    id: 'telegram',
    name: 'Telegram',
    source: 'telegram',
    medium: 'post',
    campaign: 'seed',
    content: 'channel_post',
    term: '',
  },
  {
    id: 'custom',
    name: 'Свой шаблон',
    source: '',
    medium: 'cpc',
    campaign: '',
    content: '',
    term: '',
  },
];

const LANDINGS: Array<{ path: string; label: string }> = [
  { path: '/', label: 'Главная' },
  { path: '/meta-ads', label: 'Meta Ads' },
  { path: '/google-ads', label: 'Google Ads' },
  { path: '/meta-apps', label: 'Meta Apps' },
  { path: '/consult', label: 'Консультация' },
  { path: '/reels', label: 'Создание Reels с ИИ' },
  { path: '/online-schools', label: 'Онлайн-школы' },
  { path: '/calculator', label: 'Калькулятор бюджета' },
  { path: '/roi-calculator', label: 'Калькулятор ROI' },
];

interface UtmHistoryItem {
  id: string;
  url: string;
  source: string;
  campaign: string;
  createdAt: string;
}

const UTM_HISTORY_KEY = 'ww_admin_utm_history';
const UTM_HISTORY_LIMIT = 8;

/**
 * Что мешает ссылке (CL-02) и что стоит поправить (CL-04).
 * Обязательные поля проверяются после обрезки пробелов. Заглавные буквы и
 * пробелы в источнике и канале не исправляются молча — макросы Meta регистр
 * сохраняют, — а только называются: «Meta» и «meta» в отчётах окажутся
 * разными источниками.
 */
export function utmIssues(fields: { source: string; medium: string; campaign: string }): { missing: string[]; warnings: string[] } {
  const missing = (['source', 'medium', 'campaign'] as const)
    .filter((key) => !fields[key].trim())
    .map((key) => `utm_${key}`);
  const warnings: string[] = [];
  for (const key of ['source', 'medium'] as const) {
    const plain = fields[key].trim().replace(/\{\{?[^}]*\}\}?/g, '');
    if (/[A-ZА-ЯЁ]/.test(plain)) warnings.push(`В utm_${key} заглавные буквы: «Meta» и «meta» в отчётах окажутся разными источниками.`);
    if (/\s/.test(plain)) warnings.push(`В utm_${key} пробел: в ссылке он станет «+», а в отчётах — отдельным значением.`);
  }
  return { missing, warnings };
}

export function readUtmHistory(raw: string | null): UtmHistoryItem[] {
  let saved: unknown;
  try {
    saved = JSON.parse(raw ?? '[]');
  } catch {
    return [];
  }
  if (!Array.isArray(saved)) return [];

  const recent = new Map<string, UtmHistoryItem>();
  for (const item of saved) {
    if (!item || typeof item.url !== 'string' || typeof item.id !== 'string' || recent.has(item.url)) continue;
    try {
      const url = new URL(item.url);
      if (!['https://www.whalewzrd.com', 'https://whalewzrd.com'].includes(url.origin) || url.username || url.password) continue;
      recent.set(item.url, {
        id: item.id,
        url: item.url,
        source: typeof item.source === 'string' ? item.source : url.searchParams.get('utm_source') || 'direct',
        campaign: typeof item.campaign === 'string' ? item.campaign : url.searchParams.get('utm_campaign') || 'none',
        createdAt: typeof item.createdAt === 'string' ? item.createdAt : '',
      });
      if (recent.size === UTM_HISTORY_LIMIT) break;
    } catch {
      // A damaged entry does not hide the other links.
    }
  }
  return [...recent.values()];
}

export default function AdminUtmBuilder() {
  const [selectedLanding, setSelectedLanding] = useState<string>('/meta-ads');
  const [customPath, setCustomPath] = useState<string>('');
  const [activePreset, setActivePreset] = useState<string>('meta');

  const [utmSource, setUtmSource] = useState('fb');
  const [utmMedium, setUtmMedium] = useState('cpc');
  const [utmCampaign, setUtmCampaign] = useState('{{campaign.name}}');
  const [utmContent, setUtmContent] = useState('{{ad.name}}');
  const [utmTerm, setUtmTerm] = useState('{{adset.name}}');

  const [checkingTarget, setCheckingTarget] = useState<string | null>(null);
  const activeCheck = useRef<{ target: string; controller: AbortController } | null>(null);
  const [lastCheck, setCheckStatus] = useState<{ url: string; ok: boolean; message: string } | null>(null);
  const [copiedLink, setCopiedLink] = useState<{ url: string } | null>(null);
  const [history, setHistory] = useState<UtmHistoryItem[]>([]);
  const historyGeneration = useRef(0);
  // Поля правили руками после выбора пресета — другой пресет спросит, прежде
  // чем затереть их (CL-03).
  const fieldsEdited = useRef(false);
  const edit = (setter: (value: string) => void) => (value: string) => {
    fieldsEdited.current = true;
    setter(value);
  };

  // Load history from localStorage
  useEffect(() => {
    try {
      setHistory(readUtmHistory(localStorage.getItem(UTM_HISTORY_KEY)));
    } catch {}
  }, []);

  // Apply preset
  const handleApplyPreset = async (presetId: string) => {
    if (presetId === activePreset && !fieldsEdited.current) return;
    if (fieldsEdited.current) {
      const confirmed = await confirmAsk({
        title: 'Заменить введённые значения?',
        description: 'Пресет перезапишет все пять полей UTM. То, что вы ввели вручную, пропадёт.',
        confirmLabel: 'Заменить',
      });
      if (!confirmed) return;
    }
    fieldsEdited.current = false;
    setActivePreset(presetId);
    const p = PRESETS.find((x) => x.id === presetId);
    if (p) {
      setUtmSource(p.source);
      setUtmMedium(p.medium);
      setUtmCampaign(p.campaign);
      setUtmContent(p.content);
      setUtmTerm(p.term);
    }
  };

  const baseUrl = useMemo(
    () => resolveCampaignDestination(selectedLanding === '__custom__' ? customPath.trim() : selectedLanding),
    [selectedLanding, customPath],
  );

  const issues = useMemo(
    () => utmIssues({ source: utmSource, medium: utmMedium, campaign: utmCampaign }),
    [utmSource, utmMedium, utmCampaign],
  );

  // Full clean URL
  const fullUrl = useMemo(() => {
    if (!baseUrl) return '';
    const url = new URL(baseUrl);
    const params = url.searchParams;

    if (utmSource.trim()) params.set('utm_source', utmSource.trim());
    else params.delete('utm_source');
    if (utmMedium.trim()) params.set('utm_medium', utmMedium.trim());
    else params.delete('utm_medium');
    if (utmCampaign.trim()) params.set('utm_campaign', utmCampaign.trim());
    else params.delete('utm_campaign');
    if (utmContent.trim()) params.set('utm_content', utmContent.trim());
    else params.delete('utm_content');
    if (utmTerm.trim()) params.set('utm_term', utmTerm.trim());
    else params.delete('utm_term');

    // ValueTrack & Meta Ads macros ({...} and {{...}}) must not be percent-encoded (%7B/%7D),
    // otherwise Meta Ads Manager and Google Ads ValueTrack fail to expand dynamic tokens.
    const qs = params.toString().replace(/%7B/gi, '{').replace(/%7D/gi, '}');
    return `${url.origin}${url.pathname}${qs ? `?${qs}` : ''}${url.hash}`;
  }, [baseUrl, utmSource, utmMedium, utmCampaign, utmContent, utmTerm]);

  const checkTarget = useMemo(() => {
    if (!baseUrl) return '';
    const url = new URL(baseUrl);
    return url.pathname + url.search;
  }, [baseUrl]);
  const checking = checkingTarget === checkTarget;
  const checkStatus = lastCheck?.url === checkTarget ? lastCheck : null;
  const copied = copiedLink?.url === fullUrl;

  useEffect(() => {
    setCheckingTarget((current) => current === checkTarget ? current : null);
    return () => {
      const request = activeCheck.current;
      if (request?.target !== checkTarget) return;
      activeCheck.current = null;
      request.controller.abort();
    };
  }, [checkTarget]);

  useEffect(() => {
    if (!copiedLink) return;
    const timer = window.setTimeout(() => setCopiedLink(null), 2000);
    return () => window.clearTimeout(timer);
  }, [copiedLink]);

  // Validate URL (200 OK ping)
  const handleVerifyUrl = async () => {
    if (!checkTarget || activeCheck.current?.target === checkTarget) return;
    activeCheck.current?.controller.abort();
    const controller = new AbortController();
    const request = { target: checkTarget, controller };
    activeCheck.current = request;
    setCheckingTarget(checkTarget);
    setCheckStatus(null);
    const timeout = window.setTimeout(() => controller.abort(), 10_000);
    try {
      const res = await fetch(checkTarget, {
        method: 'HEAD', cache: 'no-store', redirect: 'manual', signal: controller.signal,
      });
      if (activeCheck.current !== request) return;
      const message = res.type === 'opaqueredirect'
        ? 'Посадочная страница перенаправляет на другой адрес'
        : `HTTP ${res.status} — ${res.status === 200 ? 'посадочная страница доступна' : 'проверьте путь посадочной страницы'}`;
      setCheckStatus({ url: checkTarget, ok: res.status === 200, message });
    } catch {
      if (activeCheck.current === request) {
        setCheckStatus({ url: checkTarget, ok: false, message: 'Не удалось проверить доступность страницы. Повторите попытку.' });
      }
    } finally {
      window.clearTimeout(timeout);
      if (activeCheck.current === request) {
        activeCheck.current = null;
        setCheckingTarget(null);
      }
    }
  };

  // Copy URL with toast & history saving
  const handleCopyUrl = async () => {
    if (!fullUrl || issues.missing.length) return;
    const generation = historyGeneration.current;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedLink({ url: fullUrl });
      notify.success('Ссылка скопирована', fullUrl);
      if (generation !== historyGeneration.current) return;

      // Save to history
      const newItem: UtmHistoryItem = {
        id: String(Date.now()),
        url: fullUrl,
        source: utmSource || 'direct',
        campaign: utmCampaign || 'none',
        createdAt: new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }),
      };

      setHistory((prev) => {
        if (generation !== historyGeneration.current) return prev;
        const next = [newItem, ...prev.filter((i) => i.url !== fullUrl)].slice(0, UTM_HISTORY_LIMIT);
        try {
          localStorage.setItem(UTM_HISTORY_KEY, JSON.stringify(next));
        } catch {}
        return next;
      });
    } catch {
      notify.error('Не удалось скопировать ссылку');
    }
  };

  const handleClearHistory = () => {
    historyGeneration.current++;
    setHistory([]);
    try {
      localStorage.removeItem(UTM_HISTORY_KEY);
    } catch {}
    notify.success('История ссылок очищена');
  };

  return (
    <div className="admin-utm-builder space-y-4" role="group" aria-label="Генератор ссылок с UTM-метками">
      {/* Выбор рекламной площадки */}
      <div className="space-y-1.5">
        <span className="text-xs font-semibold text-[var(--adm-text-secondary)]">
          1. Рекламная система
        </span>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Пресеты рекламных систем">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`admin-crm-chip ${activePreset === p.id ? 'is-active is-primary' : ''}`}
              aria-pressed={activePreset === p.id}
              onClick={() => void handleApplyPreset(p.id)}
            >
              {p.name}
            </button>
          ))}
        </div>
      </div>

      {/* Выбор посадочной страницы */}
      <div className="space-y-1.5">
        <span className="text-xs font-semibold text-[var(--adm-text-secondary)]">
          2. Посадочная страница
        </span>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Посадочные страницы">
          {LANDINGS.map((l) => (
            <button
              key={l.path}
              type="button"
              className={`admin-crm-chip ${selectedLanding === l.path ? 'is-active' : ''}`}
              aria-pressed={selectedLanding === l.path}
              onClick={() => { setSelectedLanding(l.path); setCheckStatus(null); }}
            >
              {l.label}
            </button>
          ))}
          <button
            type="button"
            className={`admin-crm-chip ${selectedLanding === '__custom__' ? 'is-active' : ''}`}
            aria-pressed={selectedLanding === '__custom__'}
            onClick={() => { setSelectedLanding('__custom__'); setCheckStatus(null); }}
          >
            Свой путь…
          </button>
        </div>

        {selectedLanding === '__custom__' && (
          <div className="mt-2">
            <input
              id="admin-utm-custom-path"
              placeholder="/blog/название-статьи"
              name="utmCustomPath"
              className="admin-input text-xs w-full max-w-md"
              aria-label="Свой путь к странице"
              value={customPath}
              onChange={(e) => { setCustomPath(e.target.value); setCheckStatus(null); }}
            />
          </div>
        )}
      </div>

      {/* Поля UTM-параметров */}
      <div className="space-y-1.5">
        <span className="text-xs font-semibold text-[var(--adm-text-secondary)]">
          3. Параметры кампании
        </span>
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 p-3 rounded-xl border border-[var(--adm-border)] bg-[var(--adm-surface-subtle)]">
          <div>
            <label htmlFor="admin-utm-source" className="text-[11px] font-semibold text-[var(--adm-text-secondary)] block mb-1">
              utm_source <span className="text-rose-400">*</span>
            </label>
            <input
              id="admin-utm-source"
              name="utmSource"
              className="admin-input text-xs w-full font-mono"
              aria-label="utm_source"
              value={utmSource}
              onChange={(e) => edit(setUtmSource)(e.target.value)}
            />
          </div>

          <div>
            <label htmlFor="admin-utm-medium" className="text-[11px] font-semibold text-[var(--adm-text-secondary)] block mb-1">
              utm_medium <span className="text-rose-400">*</span>
            </label>
            <input
              id="admin-utm-medium"
              name="utmMedium"
              className="admin-input text-xs w-full font-mono"
              aria-label="utm_medium"
              value={utmMedium}
              onChange={(e) => edit(setUtmMedium)(e.target.value)}
            />
          </div>

          <div>
            <label htmlFor="admin-utm-campaign" className="text-[11px] font-semibold text-[var(--adm-text-secondary)] block mb-1">
              utm_campaign <span className="text-rose-400">*</span>
            </label>
            <input
              id="admin-utm-campaign"
              name="utmCampaign"
              className="admin-input text-xs w-full font-mono"
              aria-label="utm_campaign"
              value={utmCampaign}
              onChange={(e) => edit(setUtmCampaign)(e.target.value)}
            />
          </div>

          <div>
            <label htmlFor="admin-utm-content" className="text-[11px] font-semibold text-[var(--adm-text-secondary)] block mb-1">
              utm_content (объявление / креатив)
            </label>
            <input
              id="admin-utm-content"
              name="utmContent"
              className="admin-input text-xs w-full font-mono"
              aria-label="utm_content"
              value={utmContent}
              onChange={(e) => edit(setUtmContent)(e.target.value)}
            />
          </div>

          <div>
            <label htmlFor="admin-utm-term" className="text-[11px] font-semibold text-[var(--adm-text-secondary)] block mb-1">
              utm_term (аудитория / ключ)
            </label>
            <input
              id="admin-utm-term"
              name="utmTerm"
              className="admin-input text-xs w-full font-mono"
              aria-label="utm_term"
              value={utmTerm}
              onChange={(e) => edit(setUtmTerm)(e.target.value)}
            />
          </div>
        </div>
      </div>

      {/* Готовая ссылка и валидация */}
      <div className="space-y-2 pt-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-[var(--adm-text-secondary)]">
          <span>Готовая ссылка</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="admin-button admin-button--compact admin-button--quiet text-xs"
              onClick={handleVerifyUrl}
              disabled={checking || !baseUrl}
            >
              <RefreshCw className={`w-3 h-3 ${checking ? 'animate-spin' : ''}`} aria-hidden="true" />
              {checking ? 'Проверяю…' : 'Проверить страницу'}
            </button>
          </div>
        </div>

        <div className="admin-utm-result">
          <div className="min-w-0 font-mono text-xs text-[var(--adm-text-primary)] select-all leading-relaxed">
            {fullUrl || 'Укажите путь к странице сайта'}
          </div>
          <button
            type="button"
            className="admin-button admin-button--primary admin-button--compact px-3"
            onClick={handleCopyUrl}
            disabled={!fullUrl || issues.missing.length > 0}
            aria-describedby={issues.missing.length ? 'admin-utm-missing' : undefined}
            title="Скопировать ссылку"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'Скопировано!' : 'Копировать'}</span>
          </button>
        </div>

        {issues.missing.length > 0 && (
          <p id="admin-utm-missing" className="admin-hint" role="status">
            Чтобы скопировать ссылку, заполните {issues.missing.join(', ')}: без {issues.missing.length > 1 ? 'них' : 'этого поля'} заявка в отчётах останется без источника.
          </p>
        )}
        {issues.warnings.map((warning) => (
          <p key={warning} className="admin-hint">{warning}</p>
        ))}

        {checkStatus && (
          <div className={`p-2.5 rounded-lg border text-xs flex items-center gap-2 ${checkStatus.ok ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300' : 'border-rose-500/30 bg-rose-500/10 text-rose-300'}`} role="status">
            {checkStatus.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
            <span>{checkStatus.message}</span>
          </div>
        )}
      </div>

      {/* История сформированных ссылок */}
      {history.length > 0 && (
        <div className="pt-3 border-t border-[var(--adm-border-subtle)] space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[var(--adm-text-secondary)]">Недавние ссылки ({history.length}):</span>
            <button
              type="button"
              className="text-[11px] text-zinc-500 hover:text-zinc-300 transition-colors"
              onClick={handleClearHistory}
            >
              Очистить историю
            </button>
          </div>

          <div className="space-y-1.5 max-h-48 overflow-y-auto">
            {history.map((h) => (
              <div key={h.url} className="flex items-center justify-between gap-2 p-2 rounded-lg border border-[var(--adm-border-subtle)] bg-[var(--adm-surface-subtle)] text-xs">
                <div className="min-w-0 flex-1 truncate font-mono text-[11px]" title={h.url}>
                  <span className="text-indigo-400 font-semibold mr-1.5">[{h.source}]</span>
                  <span className="text-zinc-300">{h.url}</span>
                </div>
                <button
                  type="button"
                  className="admin-button admin-button--quiet admin-button--compact text-xs shrink-0"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(h.url);
                      notify.success('Скопировано из истории', h.url);
                    } catch {
                      notify.error('Не удалось скопировать ссылку');
                    }
                  }}
                  title="Скопировать эту ссылку"
                >
                  <Copy className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
