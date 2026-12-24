import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowDownUp,
  ArrowUp,
  Copy,
  Download,
  MousePointerClick,
  Plus,
  RefreshCw,
  Search,
  Target,
  TrendingUp,
  Trophy,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { formatMoney, formatNumber, formatPercent } from './AttributionCharts';
import { AdminBlank, AdminSectionSkeleton, notify } from './AdminFeedback';
import AdminOverlay from './AdminOverlay';
import { AdminSelect } from './AdminUI';
import { useDialogFocus, useDialogScrollLock } from '../hooks/useDialogFocus';

export interface CampaignAggregate {
  key: string;
  utm_source: string;
  utm_campaign: string;
  utm_medium: string;
  channel: string;
  impressions: number;
  clicks: number;
  ctr: number | null;
  spend: number | null;
  spendUnknown?: boolean;
  revenueIncomplete?: boolean;
  currency: string | null;
  cpc: number | null;
  leads: number;
  cpl: number | null;
  qualified: number;
  cpq: number | null;
  won: number;
  cac: number | null;
  revenue: number | null;
  revenueCurrency: string | null;
  romi: number | null;
}

export interface CampaignRecord {
  id: string;
  utm_source: string;
  utm_medium: string;
  utm_campaign: string;
  utm_content: string;
  utm_term: string;
  channel: string;
  date: string;
  impressions: number;
  clicks: number;
  spend: number;
  currency: string;
  notes: string;
}

interface CampaignStatsResponse {
  success: boolean;
  error?: string;
  migrationRequired?: string | null;
  days: number;
  campaigns: CampaignAggregate[];
  records: CampaignRecord[];
  summary: {
    impressions: number;
    clicks: number;
    ctr: number | null;
    spend: number | null;
    currency: string | null;
    spendIncomplete?: boolean;
    spendMixedCurrency?: boolean;
    cpc: number | null;
    leads: number;
    cpl: number | null;
    qualified: number;
    cpq: number | null;
    won: number;
    cac: number | null;
    revenue: number | null;
    revenueCurrency: string | null;
    revenueIncomplete?: boolean;
    revenueMixedCurrency?: boolean;
    romi: number | null;
  };
}

const SORT_COLUMNS = [
  ['clicks', 'Клики / Показы'],
  ['spend', 'Расход'],
  ['leads', 'Лиды'],
  ['cpl', 'Цена лида (CPL)'],
  ['qualified', 'Целевые'],
  ['won', 'Сделки'],
  ['revenue', 'Выручка'],
  ['romi', 'ROMI'],
] as const;

type SortField = typeof SORT_COLUMNS[number][0];
type SortDir = 'asc' | 'desc';

function defuseFormula(value: string): string {
  if (!value) return value;
  const first = value[0];
  if (first === '-' && /^-?[\d\s.,]+%?$/.test(value)) return value;
  return '=+-@\t\r'.includes(first) ? `'${value}` : value;
}

export default function AdminCampaignStats({ password }: { password: string }) {
  const [days, setDays] = useState(30);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [snapshot, setSnapshot] = useState<{ days: number; data: CampaignStatsResponse } | null>(null);
  const data = snapshot?.days === days ? snapshot.data : null;
  const loadVersion = useRef(0);
  const savePending = useRef(false);
  const recordId = useRef('');

  const [channelFilter, setChannelFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortField, setSortField] = useState<SortField>('spend');
  const [sortDir, setSortDir] = useState<SortDir>('desc');

  // Modal for adding / editing a record
  const [modalOpen, setModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const closeModal = () => { if (!submitting) setModalOpen(false); };
  const dialogRef = useDialogFocus<HTMLDivElement>(modalOpen, closeModal);
  useDialogScrollLock(modalOpen);
  const [formSource, setFormSource] = useState('fb');
  const [formCampaign, setFormCampaign] = useState('');
  const [formMedium, setFormMedium] = useState('cpc');
  const [formChannel, setFormChannel] = useState('meta');
  const [formDate, setFormDate] = useState(() => {
    const now = new Date();
    return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  });
  const [formImpressions, setFormImpressions] = useState('');
  const [formClicks, setFormClicks] = useState('');
  const [formSpend, setFormSpend] = useState('');
  const [formCurrency, setFormCurrency] = useState('USD');
  const [formNotes, setFormNotes] = useState('');

  const load = useCallback(async () => {
    const version = ++loadVersion.current;
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/admin/campaign-stats?days=${days}&timezone_offset=${new Date().getTimezoneOffset()}`, {
        headers: { 'X-Admin-Password': password },
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const payload = await res.json().catch(() => null) as CampaignStatsResponse | null;
      if (!res.ok || !payload?.success) {
        throw new Error(payload?.error || `HTTP ${res.status}`);
      }
      if (version === loadVersion.current) setSnapshot({ days, data: payload });
    } catch (err) {
      if (version === loadVersion.current) {
        setError(err instanceof Error ? err.message : 'Не удалось загрузить сквозную аналитику кампаний');
      }
    } finally {
      if (version === loadVersion.current) setLoading(false);
    }
  }, [days, password]);

  useEffect(() => {
    void load();
  }, [load]);
  const currentLoad = useRef(load);
  useEffect(() => { currentLoad.current = load; }, [load]);

  // Handle record creation
  const handleSaveRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savePending.current) return;
    if (!formSource.trim() || !formCampaign.trim() || !formDate.trim()) {
      notify.error('Заполните обязательные поля: источник, кампания и дата');
      return;
    }

    savePending.current = true;
    setSubmitting(true);
    try {
      recordId.current ||= crypto.randomUUID();
      const res = await fetch('/api/admin/campaign-stats', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Password': password },
        credentials: 'same-origin',
        body: JSON.stringify({
          action: 'save_record',
          id: recordId.current,
          utm_source: formSource.trim(),
          utm_campaign: formCampaign.trim(),
          utm_medium: formMedium.trim(),
          channel: formChannel,
          date: formDate,
          impressions: Number(formImpressions || 0),
          clicks: Number(formClicks || 0),
          // Пустое поле — расход не введён, а не 0 (DA-69).
          spend: formSpend.trim() === '' ? null : Number(formSpend),
          currency: formCurrency,
          notes: formNotes.trim(),
        }),
      });

      const payload = await res.json().catch(() => null) as { success?: boolean; error?: string } | null;
      if (!res.ok || !payload?.success) {
        throw new Error(payload?.error || `HTTP ${res.status}`);
      }

      notify.success('Статистика кампании сохранена');
      recordId.current = '';
      setModalOpen(false);
      setFormCampaign('');
      setFormImpressions('');
      setFormClicks('');
      setFormSpend('');
      setFormNotes('');
      await currentLoad.current();
    } catch (err) {
      notify.error('Ошибка сохранения', err instanceof Error ? err.message : undefined);
    } finally {
      savePending.current = false;
      setSubmitting(false);
    }
  };

  // Filtered & sorted campaigns
  const filteredCampaigns = useMemo(() => {
    if (!data?.campaigns) return [];
    let list = data.campaigns;

    if (channelFilter !== 'all') {
      list = list.filter((c) => c.channel === channelFilter);
    }

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter((c) =>
        `${c.utm_source} ${c.utm_campaign} ${c.channel}`.toLowerCase().includes(q)
      );
    }

    return [...list].sort((a, b) => {
      const mult = sortDir === 'asc' ? 1 : -1;
      const vA = a[sortField];
      const vB = b[sortField];
      if (vA == null) return vB == null ? 0 : 1;
      if (vB == null) return -1;
      return (vA - vB) * mult;
    });
  }, [data?.campaigns, channelFilter, searchQuery, sortField, sortDir]);

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir('desc');
    }
  };

  const handleExportCsv = () => {
    if (!filteredCampaigns.length) return;
    const headers = [
      'Канал', 'Источник (utm_source)', 'Кампания (utm_campaign)', 'Показы', 'Клики', 'CTR, %',
      'Расход', 'Валюта расхода', 'CPC', 'Лиды', 'CPL', 'Целевые', 'CPQ', 'Выиграно', 'Выручка', 'Валюта выручки', 'ROMI, %',
    ];

    // Числа — с запятой и без «%»: русский Excel с разделителем «;» иначе
    // читал «12.5» как дату, а «0.45» как текст, и суммировать было нельзя (CL-42).
    const num = (value: number | null | undefined) => (value === null || value === undefined || !Number.isFinite(value) ? '' : String(value).replace('.', ','));
    const rows = filteredCampaigns.map((c) => [
      c.channel,
      c.utm_source,
      c.utm_campaign,
      num(c.impressions),
      num(c.clicks),
      num(c.ctr),
      num(c.spend),
      c.currency,
      num(c.cpc),
      num(c.leads),
      num(c.cpl),
      num(c.qualified),
      num(c.cpq),
      num(c.won),
      num(c.revenue),
      c.revenueCurrency,
      num(c.romi),
    ]);

    const csv = [headers, ...rows].map((row) => row.map((value) => {
      const cell = defuseFormula(String(value ?? ''));
      return /[";\n\r]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
    }).join(';')).join('\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `campaign_stats_${days}d.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 100);
  };

  const summary = data?.summary;
  const currency = summary?.currency ?? null;

  return (
    <div className="admin-campaign-stats space-y-4" aria-label="Сквозная аналитика UTM-кампаний">
      <header className="adm-card__head adm-card__head--row admin-campaign-head">
        <div>
          <h3 className="admin-card-title">Сводка за период</h3>
          <p className="admin-hint">ROMI рассчитан по суммам выигранных сделок в CRM.</p>
        </div>

        <div className="admin-campaign-actions">
          <div className="flex items-center gap-1" role="group" aria-label="Период аналитики">
            {[7, 14, 30, 90].map((d) => (
              <button
                key={d}
                type="button"
                className={`admin-crm-chip ${days === d ? 'is-active is-primary' : ''}`}
                aria-pressed={days === d}
                onClick={() => setDays(d)}
              >
                {d}&nbsp;дн.
              </button>
            ))}
          </div>

          <button
            type="button"
            className="admin-button admin-button--primary admin-button--compact"
            onClick={(event) => {
              event.currentTarget.focus();
              setModalOpen(true);
            }}
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" /> Внести статистику
          </button>

          <button
            type="button"
            className="admin-button admin-button--compact"
            onClick={() => void load()}
            disabled={loading}
            aria-label="Обновить статистику"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          </button>
        </div>
      </header>

      {error && (
        <div className="admin-notice admin-notice--danger" role="alert">
          {error}
        </div>
      )}

      {/* Предупреждение о миграции если таблица не создана */}
      {data?.migrationRequired && (
        <div className="admin-notice admin-notice--info" role="status">
          <strong>Таблица campaign_stats пока не создана в D1</strong>
          <p>
            Лиды и выручка рассчитываются по таблице leads. Чтобы вести учет кликов, показов и расходов по дням,
            примените миграцию <code>0046_campaign_stats.sql</code> в разделе «Миграции».
          </p>
        </div>
      )}

      {loading && !data && <AdminSectionSkeleton tiles={5} rows={3} />}

      {summary && (
        <>
          {/* Сводные KPI-плитки */}
          <div className="admin-campaign-metrics">
            <div className="p-3 rounded-xl border border-[var(--adm-border)] bg-[var(--adm-surface-subtle)] space-y-1">
              <span className="text-[11px] font-semibold text-zinc-400 flex items-center gap-1">
                <MousePointerClick className="w-3 h-3 text-[var(--adm-info)]" /> Клики
              </span>
              <div className="text-lg font-bold text-[var(--adm-fg)]">
                {formatNumber(summary.clicks)}
              </div>
              <span className="text-[11px] text-zinc-400">
                CTR: {formatPercent(summary.ctr)}
              </span>
            </div>

            <div className="p-3 rounded-xl border border-[var(--adm-border)] bg-[var(--adm-surface-subtle)] space-y-1">
              <span className="text-[11px] font-semibold text-zinc-400 flex items-center gap-1">
                <Wallet className="w-3 h-3 text-[var(--adm-warning)]" /> Расходы
              </span>
              <div className="text-lg font-bold text-[var(--adm-warning)]">
                {summary.spend !== null
                  ? formatMoney(summary.spend, currency)
                  : summary.spendMixedCurrency
                    ? 'Смешаны валюты'
                    : summary.spendIncomplete
                      ? 'Неполный расход'
                      : '—'}
              </div>
              <span className="text-[11px] text-zinc-400">
                CPC: {formatMoney(summary.cpc, currency)}
              </span>
            </div>

            <div className="p-3 rounded-xl border border-[var(--adm-border)] bg-[var(--adm-surface-subtle)] space-y-1">
              <span className="text-[11px] font-semibold text-zinc-400 flex items-center gap-1">
                <Users className="w-3 h-3 text-[var(--adm-primary)]" /> Заявки
              </span>
              <div className="text-lg font-bold text-[var(--adm-fg)]">
                {formatNumber(summary.leads)}
              </div>
              <span className="text-[11px] text-[var(--adm-text-secondary)]">
                CPL: {formatMoney(summary.cpl, currency)}
              </span>
            </div>

            <div className="p-3 rounded-xl border border-[var(--adm-border)] bg-[var(--adm-surface-subtle)] space-y-1">
              <span className="text-[11px] font-semibold text-zinc-400 flex items-center gap-1">
                <Target className="w-3 h-3 text-[var(--adm-success)]" /> Целевые лиды
              </span>
              <div className="text-lg font-bold text-[var(--adm-success)]">
                {formatNumber(summary.qualified)}
              </div>
              <span className="text-[11px] text-zinc-400">
                CPQ: {formatMoney(summary.cpq, currency)}
              </span>
            </div>

            <div className="p-3 rounded-xl border border-[var(--adm-border)] bg-[var(--adm-surface-subtle)] space-y-1">
              <span className="text-[11px] font-semibold text-zinc-400 flex items-center gap-1">
                <Trophy className="w-3 h-3 text-[var(--adm-warning)]" /> Выиграно
              </span>
              <div className="text-lg font-bold text-[var(--adm-warning)]">
                {formatNumber(summary.won)}
              </div>
              <span className="text-[11px] text-zinc-400">
                CAC: {formatMoney(summary.cac, currency)}
              </span>
            </div>

            <div className="p-3 rounded-xl border border-[var(--adm-border)] bg-[var(--adm-surface-subtle)] space-y-1">
              <span className="text-[11px] font-semibold text-zinc-400 flex items-center gap-1">
                <TrendingUp className="w-3 h-3 text-[var(--adm-success)]" /> Выручка
              </span>
              <div className="text-lg font-bold text-[var(--adm-success)]">
                {summary.revenue !== null
                  ? formatMoney(summary.revenue, summary.revenueCurrency)
                  : summary.revenueMixedCurrency
                    ? 'Смешаны валюты'
                    : summary.revenueIncomplete
                      ? 'Суммы не у всех сделок'
                      : '—'}
              </div>
              <span className={`text-[11px] font-bold ${summary.romi !== null && summary.romi >= 0 ? 'text-emerald-400' : 'text-zinc-400'}`}>
                ROMI: {summary.romi !== null
                  ? formatPercent(summary.romi)
                  : summary.spendMixedCurrency || summary.revenueMixedCurrency || (currency && summary.revenueCurrency && currency !== summary.revenueCurrency)
                    ? 'разные валюты'
                    : summary.revenueIncomplete || summary.spendIncomplete
                      ? 'неполные данные'
                      : '—'}
              </span>
            </div>
          </div>

          {/* Фильтры и тулбар таблицы */}
          <div className="admin-campaign-toolbar">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Каналы">
              {[
                { id: 'all', label: 'Все каналы' },
                { id: 'meta', label: 'Meta Ads' },
                { id: 'google', label: 'Google Ads' },
                { id: 'telegram', label: 'Telegram' },
                { id: 'organic', label: 'Органика' },
              ].map((ch) => (
                <button
                  key={ch.id}
                  type="button"
                  className={`admin-crm-chip ${channelFilter === ch.id ? 'is-active is-primary' : ''}`}
                  aria-pressed={channelFilter === ch.id}
                  onClick={() => setChannelFilter(ch.id)}
                >
                  {ch.label}
                </button>
              ))}
            </div>

            <div className="admin-campaign-search">
              <label className="adm-table-search">
                <Search aria-hidden="true" />
                <input
                  id="admin-campaign-search"
                  name="campaignSearch"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Найти кампанию"
                  aria-label="Поиск кампаний"
                />
                {searchQuery && (
                  <button type="button" onClick={() => setSearchQuery('')} aria-label="Сбросить">
                    <X aria-hidden="true" />
                  </button>
                )}
              </label>

              <button
                type="button"
                className="admin-button admin-button--quiet admin-button--compact"
                onClick={handleExportCsv}
                disabled={!filteredCampaigns.length}
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" /> CSV
              </button>
            </div>
          </div>

          {/* Таблица кампаний */}
          <div className="adm-table-scroll" role="region" aria-label="Таблица UTM-кампаний" tabIndex={0}>
            <table className="adm-data-table">
              <thead>
                <tr>
                  <th scope="col">Канал / Источник</th>
                  <th scope="col">Кампания (utm_campaign)</th>
                  {SORT_COLUMNS.map(([field, label]) => {
                    const active = sortField === field;
                    const SortIcon = active ? (sortDir === 'asc' ? ArrowUp : ArrowDown) : ArrowDownUp;
                    return (
                      <th key={field} scope="col" className="is-numeric" aria-sort={active ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}>
                        <button type="button" onClick={() => toggleSort(field)}>
                          {label}
                          <SortIcon aria-hidden="true" className={`w-3 h-3 ${active ? 'text-indigo-400' : ''}`} />
                        </button>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {filteredCampaigns.map((c) => (
                  <tr key={c.key}>
                    <td className="is-key">
                      <div className="flex items-center gap-1.5">
                        <span className={`text-xs font-semibold px-2 py-0.5 rounded ${c.channel === 'meta' ? 'bg-indigo-500/15 text-indigo-400 border border-indigo-500/30' : c.channel === 'google' ? 'bg-amber-500/15 text-amber-400 border border-amber-500/30' : c.channel === 'telegram' ? 'bg-sky-500/15 text-sky-400 border border-sky-500/30' : 'bg-zinc-500/15 text-zinc-400 border border-zinc-500/30'}`}>
                          {c.utm_source}
                        </span>
                        {c.utm_medium && <span className="text-zinc-500 text-[11px] font-mono">/{c.utm_medium}</span>}
                      </div>
                    </td>
                    <td>
                      <div className="flex items-center justify-between gap-1 group">
                        <span className="font-mono text-xs text-[var(--adm-fg)] truncate" title={c.utm_campaign}>
                          {c.utm_campaign}
                        </span>
                        <button
                          type="button"
                          aria-label={`Скопировать кампанию ${c.utm_campaign}`}
                          className="p-1 text-zinc-400 hover:text-zinc-200 md:opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(c.utm_campaign);
                              notify.success('Скопировано', c.utm_campaign);
                            } catch {
                              notify.error('Не удалось скопировать название кампании');
                            }
                          }}
                          title="Скопировать название кампании"
                        >
                          <Copy className="w-3 h-3" />
                        </button>
                      </div>
                    </td>
                    <td className="is-numeric text-xs">
                      {formatNumber(c.clicks)}
                      {c.impressions > 0 && <span className="text-zinc-500 block text-[11px]">{formatNumber(c.impressions)} показов ({formatPercent(c.ctr)})</span>}
                    </td>
                    <td className="is-numeric font-semibold text-amber-300">
                      {c.spendUnknown ? 'не введён' : formatMoney(c.spend, c.currency)}
                    </td>
                    <td className="is-numeric font-bold text-[var(--adm-fg)]">
                      {formatNumber(c.leads)}
                    </td>
                    <td className="is-numeric font-medium text-indigo-300">
                      {formatMoney(c.cpl, c.currency)}
                    </td>
                    <td className="is-numeric text-emerald-400 font-semibold">
                      {formatNumber(c.qualified)}
                    </td>
                    <td className="is-numeric text-yellow-300 font-bold">
                      {formatNumber(c.won)}
                    </td>
                    <td className="is-numeric text-emerald-300 font-bold">
                      {c.revenueIncomplete ? 'суммы не у всех сделок' : formatMoney(c.revenue, c.revenueCurrency)}
                    </td>
                    <td className={`is-numeric font-bold ${c.romi !== null && c.romi >= 0 ? 'text-emerald-400' : 'text-zinc-400'}`}>
                      {formatPercent(c.romi)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {filteredCampaigns.length === 0 && (
              <AdminBlank
                inline
                title={searchQuery ? 'Ничего не нашлось' : 'За период кампаний не зафиксировано'}
                text={searchQuery ? 'Попробуйте другой запрос или сбросьте фильтр.' : 'Внесите статистику или\u00a0запустите кампанию с\u00a0UTM-метками.'}
              />
            )}
          </div>
        </>
      )}

      {/* Модальное окно внесения статистики */}
      {modalOpen && (
        <AdminOverlay><div className="media-lightbox" onClick={closeModal}>
          <div
            ref={dialogRef}
            tabIndex={-1}
            className="media-lightbox__inner admin-campaign-dialog p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Внести статистику кампании"
          >
            <div className="flex items-center justify-between gap-3 border-b border-[var(--adm-border)] pb-3">
              <h4 className="text-base font-bold text-[var(--adm-fg)]">Внести расход и статистику кампании</h4>
              <button
                type="button"
                className="admin-icon-button"
                onClick={closeModal}
                aria-label="Закрыть"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveRecord} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="admin-label" htmlFor="campaign-stat-date">Дата <span className="text-[var(--adm-danger)]">*</span></label>
                  <input
                    id="campaign-stat-date"
                    type="date"
                    className="admin-input text-xs w-full"
                    value={formDate}
                    onChange={(e) => setFormDate(e.target.value)}
                    required
                  />
                </div>

                <div>
                  <label className="admin-label">Рекламный канал</label>
                  <AdminSelect
                    ariaLabel="Рекламный канал"
                    value={formChannel}
                    onValueChange={setFormChannel}
                    options={[
                      { value: 'meta', label: 'Meta Ads' },
                      { value: 'google', label: 'Google Ads' },
                      { value: 'telegram', label: 'Telegram' },
                      { value: 'other', label: 'Другие каналы' },
                    ]}
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="admin-label" htmlFor="admin-campaign-source">utm_source <span className="text-rose-400">*</span></label>
                  <input
                    id="admin-campaign-source"
                    name="campaignSource"
                    className="admin-input text-xs w-full font-mono"
                    value={formSource}
                    onChange={(e) => setFormSource(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <label className="admin-label" htmlFor="admin-campaign-medium">utm_medium</label>
                  <input
                    id="admin-campaign-medium"
                    name="campaignMedium"
                    className="admin-input text-xs w-full font-mono"
                    value={formMedium}
                    onChange={(e) => setFormMedium(e.target.value)}
                  />
                </div>
                <div>
                  <label className="admin-label" htmlFor="admin-campaign-name">utm_campaign <span className="text-rose-400">*</span></label>
                  <input
                    id="admin-campaign-name"
                    name="campaignName"
                    className="admin-input text-xs w-full font-mono"
                    value={formCampaign}
                    onChange={(e) => setFormCampaign(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="admin-label" htmlFor="admin-campaign-spend">Расход за день</label>
                  <input
                    id="admin-campaign-spend"
                    name="campaignSpend"
                    type="number"
                    step="0.01"
                    min="0"
                    className="admin-input text-xs w-full font-mono"
                    placeholder="150"
                    value={formSpend}
                    onChange={(e) => setFormSpend(e.target.value)}
                  />
                </div>
                <div>
                  <label className="admin-label">Валюта</label>
                  <AdminSelect
                    ariaLabel="Валюта"
                    value={formCurrency}
                    onValueChange={setFormCurrency}
                    options={['USD', 'EUR', 'UZS', 'RUB'].map((value) => ({ value, label: value }))}
                  />
                </div>
                <div>
                  <label className="admin-label" htmlFor="admin-campaign-clicks">Клики</label>
                  <input
                    id="admin-campaign-clicks"
                    name="campaignClicks"
                    type="number"
                    min="0"
                    className="admin-input text-xs w-full font-mono"
                    placeholder="120"
                    value={formClicks}
                    onChange={(e) => setFormClicks(e.target.value)}
                  />
                </div>
              </div>

              <div>
                <label className="admin-label" htmlFor="admin-campaign-impressions">Показы (Impressions)</label>
                <input
                  id="admin-campaign-impressions"
                  name="campaignImpressions"
                  type="number"
                  min="0"
                  className="admin-input text-xs w-full font-mono"
                  placeholder="8500"
                  value={formImpressions}
                  onChange={(e) => setFormImpressions(e.target.value)}
                />
              </div>

              <div>
                <label className="admin-label" htmlFor="admin-campaign-notes">Заметка / Примечание</label>
                <input
                  id="admin-campaign-notes"
                  name="campaignNotes"
                  className="admin-input text-xs w-full"
                  placeholder="Тест связки Reels + лид-магнит"
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-[var(--adm-border)]">
                <button
                  type="button"
                  className="admin-button admin-button--quiet text-xs"
                  onClick={closeModal}
                >
                  Отмена
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="admin-button admin-button--primary text-xs"
                >
                  {submitting ? 'Сохранение…' : 'Сохранить запись'}
                </button>
              </div>
            </form>
          </div>
        </div></AdminOverlay>
      )}
    </div>
  );
}
