import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ArrowDown, ArrowDownUp, ArrowUp, CheckCircle2, Copy,
  ExternalLink, Globe, Info, Key,
  Lightbulb, Radar, RefreshCw, Search, ShieldAlert, Sparkles, X,
} from 'lucide-react';
import { AdminSelect } from './AdminUI';
import { gscCalendarDays, gscSegments } from '../../utils/gscCalendar';
import { AdminSectionSkeleton, notify } from './AdminFeedback';
import type {
  SearchConsoleResponse,
  GscDailyPoint,
} from '../../../../functions/api/admin/search-console';

interface AdminSearchConsoleProps {
  password: string;
  onOpenIndexing?: () => void;
}

type TabKey = 'queries' | 'pages' | 'growth' | 'setup';
type PositionFilter = 'all' | 'top3' | 'top10' | 'top20';
type SortField = 'clicks' | 'impressions' | 'ctr' | 'position';
const SORT_COLUMNS = [
  ['position', 'Позиция'],
  ['clicks', 'Клики'],
  ['impressions', 'Показы'],
  ['ctr', 'CTR'],
] as const;

function ruFixed1(value: number): string {
  return value.toLocaleString('ru-RU', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

export default function AdminSearchConsole({ password, onOpenIndexing }: AdminSearchConsoleProps) {
  const [snapshot, setData] = useState<SearchConsoleResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [days, setDays] = useState<number>(28);
  const data = snapshot?.days === days ? snapshot : null;
  const [activeTab, setActiveTab] = useState<TabKey>('queries');

  // Фильтры и сортировка поисковых запросов
  const [searchQuery, setSearchQuery] = useState('');
  const [positionFilter, setPositionFilter] = useState<PositionFilter>('all');
  const [sortField, setSortField] = useState<SortField>('clicks');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');

  // Для графика
  const [metricView, setMetricView] = useState<'both' | 'clicks' | 'impressions'>('both');

  const requestSequence = useRef(0);
  const requestController = useRef(null as AbortController | null);

  const loadData = useCallback(async (selectedDays: number) => {
    requestController.current?.abort();
    const controller = new AbortController();
    requestController.current = controller;
    const requestId = ++requestSequence.current;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/search-console?days=${selectedDays}`, {
        headers: {
          'X-Admin-Password': password,
        },
        credentials: 'same-origin',
        cache: 'no-store',
        signal: controller.signal,
      });

      const json = await res.json().catch(() => null) as SearchConsoleResponse | null;
      if (controller.signal.aborted) return;
      if (!res.ok || !json?.success || json.days !== selectedDays) {
        throw new Error(json?.error || `Не удалось загрузить данные Search Console (${res.status})`);
      }
      if (requestId === requestSequence.current) setData(json);
    } catch (err) {
      if (controller.signal.aborted) return;
      if (requestId === requestSequence.current) {
        setError(err instanceof Error ? err.message : 'Ошибка соединения с API');
      }
    } finally {
      if (requestController.current === controller) requestController.current = null;
      if (requestId === requestSequence.current) setLoading(false);
    }
  }, [password]);

  useEffect(() => {
    void loadData(days);
    return () => {
      requestSequence.current += 1;
      requestController.current?.abort();
      requestController.current = null;
    };
  }, [days, loadData]);

  const copyToClipboard = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify.success(`${label} скопирован в буфер`);
    } catch {
      notify.error('Не удалось скопировать текст');
    }
  };

  // Фильтрация и сортировка запросов
  const filteredQueries = useMemo(() => {
    if (!data?.queries) return [];
    let list = [...data.queries];

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      list = list.filter((item) => item.query.toLowerCase().includes(q));
    }

    if (positionFilter === 'top3') {
      list = list.filter((item) => item.position <= 3.0);
    } else if (positionFilter === 'top10') {
      list = list.filter((item) => item.position > 3.0 && item.position <= 10.0);
    } else if (positionFilter === 'top20') {
      list = list.filter((item) => item.position > 10.0 && item.position <= 20.0);
    }

    list.sort((a, b) => {
      let valA = a[sortField];
      let valB = b[sortField];
      if (sortField === 'position') {
        // Для позиций меньше = лучше (Топ-1 вверху при desc)
        return sortDirection === 'desc' ? valA - valB : valB - valA;
      }
      return sortDirection === 'desc' ? valB - valA : valA - valB;
    });

    return list;
  }, [data?.queries, searchQuery, positionFilter, sortField, sortDirection]);

  // Максимумы для относительных мини-баров
  const maxQueryImpressions = useMemo(() => {
    if (!data?.queries?.length) return 1;
    return Math.max(...data.queries.map((q) => q.impressions), 1);
  }, [data?.queries]);

  const maxPageImpressions = useMemo(() => {
    if (!data?.pages?.length) return 1;
    return Math.max(...data.pages.map((p) => p.impressions), 1);
  }, [data?.pages]);

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDirection((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortField(field);
      setSortDirection('desc');
    }
  };

  const summary = data?.summary;

  return (
    <div className="admin-gsc-container">
      {/* Шапка раздела */}
      <div className="admin-gsc-header">
        <div className="admin-gsc-title-block">
          <div className="admin-gsc-title-row">
            <h2 className="admin-gsc-title">
              <Globe className="admin-gsc-title-icon" aria-hidden="true" />
              <span>SEO и поиск Google</span>
            </h2>
            {data && (data.configured ? (
              <span className="admin-gsc-status-pill admin-gsc-status-pill--active">
                <CheckCircle2 size={13} aria-hidden="true" />
                Данные Google получены
              </span>
            ) : (
              <span className="admin-gsc-status-pill admin-gsc-status-pill--demo">
                <Info size={13} aria-hidden="true" />
                Требуется подключение
              </span>
            ))}
          </div>
          <p className="admin-gsc-subtitle">
            Клики, показы и средние позиции из Search Console.
          </p>
        </div>

        <div className="admin-gsc-actions">
          <div className="admin-gsc-period-select">
            <AdminSelect
              value={String(days)}
              ariaLabel="Период Search Console"
              options={[
                { value: '7', label: '7 дней' },
                { value: '28', label: '28 дней' },
                { value: '90', label: '90 дней' },
              ]}
              onValueChange={(val) => setDays(Number(val))}
            />
          </div>
          {onOpenIndexing && (
            <button
              type="button"
              onClick={onOpenIndexing}
              className="admin-button admin-button--secondary admin-button--compact"
              title="Открыть центр управления Sitemap и индексацией"
            >
              <Radar size={14} aria-hidden="true" />
              <span>Индексация и Sitemap</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadData(days)}
            disabled={loading}
            className="admin-button"
            title="Обновить данные"
          >
            <RefreshCw className={loading ? 'animate-spin' : ''} size={15} aria-hidden="true" />
            <span>{loading ? 'Синхронизация…' : 'Обновить'}</span>
          </button>
        </div>
      </div>

      {loading && !data && <AdminSectionSkeleton tiles={4} rows={4} />}

      {error && (
        <div className="admin-notice admin-notice--warning" role="alert">
          <strong>Ошибка получения данных</strong>
          <p>{error}</p>
          {data?.configured && <p>Показаны последние полученные данные за этот период.</p>}
        </div>
      )}

      {data?.configured && (
        <p className="admin-gsc-card-subtitle">
          Период {data.startDate} — {data.endDate}. Только финальные данные веб-поиска Google.
          В таблицах — верхние строки, возвращённые API. Редкие запросы могут быть скрыты Google.
        </p>
      )}
      {data?.configured && !summary && <p className="admin-gsc-card-subtitle">За этот период Google не вернул показов.</p>}
      {data && summary && (
        <>
          {/* KPI-сводка: 4 ключевые метрики */}
          <div className="admin-gsc-kpi-grid">
            <div className="admin-gsc-kpi-card">
              <div className="admin-gsc-kpi-label">Клики из Google</div>
              <div className="admin-gsc-kpi-value">{summary.clicks.toLocaleString('ru-RU')}</div>
              {summary.prevClicks !== undefined && summary.prevClicks > 0 && (
                <div className="admin-gsc-kpi-subtext">
                  {new Intl.NumberFormat('ru-RU', { style: 'percent', maximumFractionDigits: 0, signDisplay: 'exceptZero' })
                    .format((summary.clicks - summary.prevClicks) / summary.prevClicks)} к пред. периоду
                </div>
              )}
            </div>

            <div className="admin-gsc-kpi-card">
              <div className="admin-gsc-kpi-label">Показы в выдаче</div>
              <div className="admin-gsc-kpi-value">{summary.impressions.toLocaleString('ru-RU')}</div>
              {summary.prevImpressions !== undefined && summary.prevImpressions > 0 && (
                <div className="admin-gsc-kpi-subtext">
                  {new Intl.NumberFormat('ru-RU', { style: 'percent', maximumFractionDigits: 0, signDisplay: 'exceptZero' })
                    .format((summary.impressions - summary.prevImpressions) / summary.prevImpressions)} к пред. периоду
                </div>
              )}
            </div>

            <div className="admin-gsc-kpi-card">
              <div className="admin-gsc-kpi-label">Средний CTR</div>
              <div className="admin-gsc-kpi-value">{ruFixed1(summary.ctr)}%</div>
              <div className="admin-gsc-kpi-subtext">Кликабельность сниппетов сайта</div>
            </div>

            <div className="admin-gsc-kpi-card">
              <div className="admin-gsc-kpi-label">Средняя позиция</div>
              <div className="admin-gsc-kpi-value">#{ruFixed1(summary.position)}</div>
            </div>
          </div>

          {/* Векторный интерактивный график динамики */}
          {data.daily?.length > 0 && (
            <div className="admin-card admin-gsc-chart-card">
              <div className="admin-gsc-chart-header">
                <div>
                  <h3 className="admin-gsc-card-title">Динамика поискового спроса</h3>
                  <p className="admin-gsc-card-subtitle">
                    Ежедневные клики и показы страниц сайта в органической выдаче Google.
                  </p>
                </div>
                <div className="admin-gsc-chart-controls">
                  <button
                    type="button"
                    className={`admin-pill ${metricView === 'both' ? 'admin-pill--active' : ''}`}
                    aria-pressed={metricView === 'both'}
                    onClick={() => setMetricView('both')}
                  >
                    Клики и Показы
                  </button>
                  <button
                    type="button"
                    className={`admin-pill ${metricView === 'clicks' ? 'admin-pill--active' : ''}`}
                    aria-pressed={metricView === 'clicks'}
                    onClick={() => setMetricView('clicks')}
                  >
                    Только клики
                  </button>
                  <button
                    type="button"
                    className={`admin-pill ${metricView === 'impressions' ? 'admin-pill--active' : ''}`}
                    aria-pressed={metricView === 'impressions'}
                    onClick={() => setMetricView('impressions')}
                  >
                    Только показы
                  </button>
                </div>
              </div>

              <div className="admin-gsc-chart-wrapper">
                <GscSvgChart
                  key={days}
                  points={data.daily}
                  view={metricView}
                />
              </div>
            </div>
          )}

          {/* Вкладки разделов */}
          <div className="admin-gsc-tabs-bar">
            <button
              type="button"
              className={`admin-gsc-tab-btn ${activeTab === 'queries' ? 'admin-gsc-tab-btn--active' : ''}`}
              aria-pressed={activeTab === 'queries'}
              onClick={() => setActiveTab('queries')}
            >
              <span>Поисковые запросы</span>
              <span className="admin-gsc-tab-counter">{data.queries.length}</span>
            </button>
            <button
              type="button"
              className={`admin-gsc-tab-btn ${activeTab === 'pages' ? 'admin-gsc-tab-btn--active' : ''}`}
              aria-pressed={activeTab === 'pages'}
              onClick={() => setActiveTab('pages')}
            >
              <span>Посадочные страницы</span>
              <span className="admin-gsc-tab-counter">{data.pages.length}</span>
            </button>
            <button
              type="button"
              className={`admin-gsc-tab-btn ${activeTab === 'growth' ? 'admin-gsc-tab-btn--active' : ''}`}
              aria-pressed={activeTab === 'growth'}
              onClick={() => setActiveTab('growth')}
            >
              <Sparkles size={14} className="text-amber-400" aria-hidden="true" />
              <span>Точки роста и Каннибализация</span>
              <span className="admin-gsc-tab-counter">{data.opportunities.length + data.cannibalization.length}</span>
            </button>
            <button
              type="button"
              className={`admin-gsc-tab-btn ${activeTab === 'setup' ? 'admin-gsc-tab-btn--active' : ''}`}
              aria-pressed={activeTab === 'setup'}
              onClick={() => setActiveTab('setup')}
            >
              <Key size={14} aria-hidden="true" />
              <span>Подключение API</span>
            </button>
          </div>

          {/* Контент активной вкладки */}
          {activeTab === 'queries' && (
            <div className="admin-card admin-gsc-table-card">
              {/* Панель фильтров и поиска */}
              <div className="admin-gsc-filter-row">
                <div className="admin-gsc-search-box">
                  <Search size={15} className="admin-gsc-search-icon" aria-hidden="true" />
                  <input
                    id="admin-gsc-query-search"
                    name="gscQuerySearch"
                    type="text"
                    placeholder="Фильтр по ключевой фразе…"
                    aria-label="Фильтр по ключевой фразе"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="admin-input admin-gsc-search-input"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="admin-gsc-search-clear"
                      title="Очистить"
                      aria-label="Очистить поиск"
                    >
                      <X size={13} aria-hidden="true" />
                    </button>
                  )}
                </div>

                <div className="admin-gsc-filter-chips">
                  <button
                    type="button"
                    className={`admin-pill ${positionFilter === 'all' ? 'admin-pill--active' : ''}`}
                    onClick={() => setPositionFilter('all')}
                    aria-pressed={positionFilter === 'all'}
                  >
                    Все запросы ({data.queries.length})
                  </button>
                  <button
                    type="button"
                    className={`admin-pill ${positionFilter === 'top3' ? 'admin-pill--active' : ''}`}
                    onClick={() => setPositionFilter('top3')}
                    aria-pressed={positionFilter === 'top3'}
                  >
                    Топ-3 ({data.queries.filter((q) => q.position <= 3).length})
                  </button>
                  <button
                    type="button"
                    className={`admin-pill ${positionFilter === 'top10' ? 'admin-pill--active' : ''}`}
                    onClick={() => setPositionFilter('top10')}
                    aria-pressed={positionFilter === 'top10'}
                  >
                    4–10 (1-я страница) ({data.queries.filter((q) => q.position > 3 && q.position <= 10).length})
                  </button>
                  <button
                    type="button"
                    className={`admin-pill ${positionFilter === 'top20' ? 'admin-pill--active' : ''}`}
                    onClick={() => setPositionFilter('top20')}
                    aria-pressed={positionFilter === 'top20'}
                  >
                    11–20 ({data.queries.filter((q) => q.position > 10 && q.position <= 20).length})
                  </button>
                </div>
              </div>

              {/* Таблица запросов */}
              <div className="admin-gsc-table-scroll" role="region" aria-label="Таблица поисковых запросов" tabIndex={0}>
                <table className="admin-table admin-gsc-table">
                  <thead>
                    <tr>
                      <th className="admin-gsc-th-query">Поисковый запрос</th>
                      {SORT_COLUMNS.map(([field, label]) => {
                        const sorted = sortField === field;
                        const ascending = field === 'position' ? sortDirection === 'desc' : sortDirection === 'asc';
                        const Icon = sorted ? (ascending ? ArrowUp : ArrowDown) : ArrowDownUp;
                        return (
                          <th key={field} scope="col" className="admin-gsc-th-sortable" aria-sort={sorted ? (ascending ? 'ascending' : 'descending') : undefined}>
                            <button type="button" className="admin-gsc-th-content" onClick={() => toggleSort(field)}>
                              <span>{label}</span>
                              <Icon size={12} aria-hidden="true" />
                            </button>
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {filteredQueries.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="admin-gsc-empty-cell">
                          Запросы не найдены по текущим критериям
                        </td>
                      </tr>
                    ) : (
                      filteredQueries.map((item) => (
                        <tr key={item.query}>
                          <td className="admin-gsc-td-query">
                            <div className="admin-gsc-query-text-row">
                              <span className="admin-gsc-query-text">{item.query}</span>
                              <button
                                type="button"
                                onClick={() => void copyToClipboard(item.query, 'Запрос')}
                                className="admin-gsc-copy-btn"
                                aria-label="Скопировать поисковый запрос"
                                title="Скопировать поисковый запрос"
                              >
                                <Copy size={12} aria-hidden="true" />
                              </button>
                            </div>
                          </td>
                          <td>
                            <div className="admin-gsc-pos-cell">
                              <span className={`admin-gsc-pos-badge ${getPositionClass(item.position)}`}>
                                #{ruFixed1(item.position)}
                              </span>
                            </div>
                          </td>
                          <td className="admin-gsc-td-num">
                            <strong>{item.clicks}</strong>
                          </td>
                          <td className="admin-gsc-td-num">
                            <div className="admin-gsc-bar-cell">
                              <span>{item.impressions.toLocaleString('ru-RU')}</span>
                              <div
                                className="admin-gsc-mini-bar"
                                style={{
                                  width: `${Math.max(6, Math.round((item.impressions / maxQueryImpressions) * 100))}%`,
                                }}
                              />
                            </div>
                          </td>
                          <td className="admin-gsc-td-num">
                            <span className="admin-gsc-ctr-tag">{ruFixed1(item.ctr)}%</span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'pages' && (
            <div className="admin-card admin-gsc-table-card">
              <div className="admin-gsc-table-scroll">
                <table className="admin-table admin-gsc-table">
                  <thead>
                    <tr>
                      <th>Страница сайта</th>
                      <th>Клики</th>
                      <th>Показы</th>
                      <th>CTR</th>
                      <th>Средняя позиция</th>
                      <th>Ключевые запросы страницы</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.pages.map((row) => (
                      <tr key={row.page}>
                        <td className="admin-gsc-td-page">
                          <a
                            href={row.page}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="admin-gsc-page-link"
                          >
                            <span>{row.page}</span>
                            <ExternalLink size={12} aria-hidden="true" />
                          </a>
                        </td>
                        <td className="admin-gsc-td-num">
                          <strong>{row.clicks}</strong>
                        </td>
                        <td className="admin-gsc-td-num">
                          <div className="admin-gsc-bar-cell">
                            <span>{row.impressions.toLocaleString('ru-RU')}</span>
                            <div
                              className="admin-gsc-mini-bar"
                              style={{
                                width: `${Math.max(6, Math.round((row.impressions / maxPageImpressions) * 100))}%`,
                              }}
                            />
                          </div>
                        </td>
                        <td className="admin-gsc-td-num">
                          <span className="admin-gsc-ctr-tag">{ruFixed1(row.ctr)}%</span>
                        </td>
                        <td>
                          <span className={`admin-gsc-pos-badge ${getPositionClass(row.position)}`}>
                            #{ruFixed1(row.position)}
                          </span>
                        </td>
                        <td className="admin-gsc-td-queries">
                          <div className="admin-gsc-chip-list">
                            {row.topQueries.map((q) => (
                              <span key={q} className="admin-gsc-query-chip">
                                {q}
                              </span>
                            ))}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'growth' && (
            <div className="admin-gsc-growth-layout">
              {/* Блок 1: Точки роста (Low-hanging fruits) */}
              <div className="admin-card admin-gsc-growth-section">
                <div className="admin-gsc-section-title-row">
                  <Lightbulb className="text-amber-400" size={18} aria-hidden="true" />
                  <div>
                    <h3 className="admin-gsc-card-title">Запросы для проверки</h3>
                    <p className="admin-gsc-card-subtitle">
                      Пары «запрос — страница» со средней позицией 4–15 и от 20 показов за выбранный период.
                    </p>
                  </div>
                </div>

                <div className="admin-gsc-cards-stack">
                  {data.opportunities.length === 0 && <p className="admin-gsc-card-subtitle">За этот период подходящих пар нет.</p>}
                  {data.opportunities.map((opp) => (
                    <div key={opp.query + opp.page} className="admin-gsc-opp-card">
                      <div className="admin-gsc-opp-header">
                        <div className="admin-gsc-opp-query-block">
                          <span className="admin-gsc-opp-query">{opp.query}</span>
                          <span className="admin-gsc-opp-page-tag">
                            Страница: <code>{opp.page}</code>
                          </span>
                        </div>
                        <div className="admin-gsc-opp-metrics">
                          <div className="admin-gsc-opp-badge">
                            Текущая позиция: <strong>#{ruFixed1(opp.currentPosition)}</strong>
                          </div>
                          <div className="admin-gsc-opp-badge admin-gsc-opp-badge--gain">
                            Показы: <strong>{opp.impressions}</strong> · CTR: <strong>{ruFixed1(opp.ctr)}%</strong>
                          </div>
                        </div>
                      </div>
                      <div className="admin-gsc-opp-advice">
                        <Sparkles size={14} className="text-amber-400 shrink-0" aria-hidden="true" />
                        <span>{opp.advice}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Блок 2: Детектор каннибализации */}
              <div className="admin-card admin-gsc-growth-section">
                <div className="admin-gsc-section-title-row">
                  <ShieldAlert className="text-rose-400" size={18} aria-hidden="true" />
                  <div>
                    <h3 className="admin-gsc-card-title">Запросы с несколькими страницами</h3>
                    <p className="admin-gsc-card-subtitle">
                      У каждого показанного URL от 10 показов по одному запросу. Сверьте назначение страниц, прежде чем менять их.
                    </p>
                  </div>
                </div>

                <div className="admin-gsc-cards-stack">
                  {data.cannibalization.length === 0 && <p className="admin-gsc-card-subtitle">За этот период подходящих запросов нет.</p>}
                  {data.cannibalization.map((can) => (
                    <div key={can.query} className="admin-gsc-cann-card">
                      <div className="admin-gsc-cann-query-row">
                        <span className="admin-gsc-cann-query">{can.query}</span>
                        <span className="admin-gsc-cann-warning">Страниц с показами: {can.pages.length}</span>
                      </div>
                      <div className="admin-gsc-cann-pages-list">
                        {can.pages.map((p) => (
                          <div key={p.page} className="admin-gsc-cann-page-row">
                            <span className="admin-gsc-cann-url">{p.page}</span>
                            <div className="admin-gsc-cann-page-stats">
                              <span>Позиция: <strong>#{ruFixed1(p.position)}</strong></span>
                              <span>Клики: <strong>{p.clicks}</strong></span>
                              <span>Показы: <strong>{p.impressions}</strong></span>
                            </div>
                          </div>
                        ))}
                      </div>
                      <div className="admin-gsc-cann-recommendation">
                        Проверьте, какую задачу решает каждый URL. Если страницы отвечают на одну задачу, уточните основную посадочную и внутренние ссылки.
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

        </>
      )}

      {(data ? (!data.configured || activeTab === 'setup') : (!snapshot?.configured && Boolean(error))) && (
        <div className="admin-card admin-gsc-setup-card">
          <div className="admin-gsc-setup-header">
            <Key size={20} className="text-blue-400" aria-hidden="true" />
            <div>
              <h3 className="admin-gsc-card-title">Подключение Google&nbsp;Search&nbsp;Console</h3>
              <p className="admin-gsc-card-subtitle">Интеграция читает отчёты ресурса {data?.propertyName || 'sc-domain:whalewzrd.com'}.</p>
            </div>
          </div>
          <ol className="admin-gsc-setup-steps list-decimal pl-5">
            <li>В Google Cloud включите Google Search Console API, создайте сервисный аккаунт и его JSON-ключ.</li>
            <li>В Search Console добавьте email аккаунта к ресурсу в разделе «Настройки → Пользователи и разрешения».</li>
            <li>В Cloudflare Pages добавьте секрет <code>GSC_SERVICE_ACCOUNT_JSON</code> с содержимым JSON и выполните новую production-выкладку.</li>
            <li>Если используется ресурс с префиксом URL, укажите его точный адрес в переменной <code>GSC_PROPERTY</code>. Затем нажмите «Обновить».</li>
          </ol>
          <a className="admin-gsc-page-link" href="https://search.google.com/search-console" target="_blank" rel="noopener noreferrer">
            Открыть Search Console <ExternalLink size={12} aria-hidden="true" />
          </a>
        </div>
      )}
    </div>
  );
}

function getPositionClass(position: number): string {
  if (position <= 3.0) return 'admin-gsc-pos-badge--top3';
  if (position <= 10.0) return 'admin-gsc-pos-badge--top10';
  return 'admin-gsc-pos-badge--other';
}

/**
 * Интерактивный векторный график поискового спроса (SVG)
 */
function GscSvgChart({
  points,
  view,
}: {
  points: GscDailyPoint[];
  view: 'both' | 'clicks' | 'impressions';
}) {
  const [activeDate, setActiveDate] = useState<string | null>(null);
  const instructionsId = useId();
  const chartRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  useEffect(() => {
    const el = chartRef.current;
    if (!el) return;
    const update = () => { const measured = Math.round(el.clientWidth); if (measured > 0) setWidth(measured); };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const height = 240;
  const padding = { top: 20, right: 30, bottom: 35, left: 45 };

  const chartW = Math.max(1, width - padding.left - padding.right);
  const chartH = height - padding.top - padding.bottom;

  const maxClicks = Math.max(...points.map((p) => p.clicks), 1);
  const maxImpressions = Math.max(...points.map((p) => p.impressions), 1);

  // Шкала — по календарю, а не по номеру строки (DA-121): у каждого дня периода
  // своё место, день без данных Google — пропуск, и линия на нём рвётся.
  const days = useMemo(() => gscCalendarDays(points), [points]);
  const segments = useMemo(() => gscSegments(days), [days]);

  const getX = (index: number) => padding.left + (days.length <= 1 ? 0.5 : index / (days.length - 1)) * chartW;
  // Distribute labels evenly, including the final day, without squeezing type on a phone.
  const labelCount = Math.min(days.length, Math.max(2, Math.min(7, Math.floor(chartW / 48) + 1)));
  const labelIndexes = new Set(Array.from({ length: labelCount }, (_, i) => Math.round(i * (days.length - 1) / Math.max(1, labelCount - 1))));
  const getClickY = (val: number) => padding.top + chartH - (val / maxClicks) * chartH;
  const getImpY = (val: number) => padding.top + chartH - (val / maxImpressions) * chartH;
  const baseY = (padding.top + chartH).toFixed(1);

  const linePath = (y: (point: GscDailyPoint) => number) => segments
    .map((segment) => segment.map(({ index, point }, i) => `${i === 0 ? 'M' : 'L'} ${getX(index).toFixed(1)} ${y(point).toFixed(1)}`).join(' '))
    .join(' ');
  const areaPath = (y: (point: GscDailyPoint) => number) => segments
    .filter((segment) => segment.length > 1)
    .map((segment) => {
      const first = getX(segment[0].index).toFixed(1);
      const last = getX(segment[segment.length - 1].index).toFixed(1);
      return `M ${first} ${baseY} ${segment.map(({ index, point }) => `L ${getX(index).toFixed(1)} ${y(point).toFixed(1)}`).join(' ')} L ${last} ${baseY} Z`;
    })
    .join(' ');
  const clickY = (point: GscDailyPoint) => getClickY(point.clicks);
  const impressionY = (point: GscDailyPoint) => getImpY(point.impressions);
  const clicksPath = linePath(clickY);
  const impressionsPath = linePath(impressionY);
  const clicksArea = areaPath(clickY);
  const impressionsArea = areaPath(impressionY);
  // Одиночный день между пропусками — точка, иначе его не было бы видно.
  const isolated = segments.filter((segment) => segment.length === 1).map((segment) => segment[0]);

  const hoveredIndex = days.findIndex((day) => day.date === activeDate);
  const hoveredDay = hoveredIndex >= 0 ? days[hoveredIndex] : undefined;
  const hoveredPoint = hoveredDay?.point ?? undefined;

  if (!days.length) return null;

  return (
    <div
      ref={chartRef}
      className="admin-gsc-svg-chart-box"
      role="group"
      aria-label="График кликов и показов"
      aria-describedby={instructionsId}
      tabIndex={0}
      onFocus={() => setActiveDate((current) => days.some((day) => day.date === current) ? current : days[0].date)}
      onBlur={() => setActiveDate(null)}
      onKeyDown={(event) => {
        const current = Math.max(0, hoveredIndex);
        const next = event.key === 'ArrowLeft' ? Math.max(0, current - 1)
          : event.key === 'ArrowRight' ? Math.min(days.length - 1, current + 1)
          : event.key === 'Home' ? 0
          : event.key === 'End' ? days.length - 1 : null;
        if (next === null) return;
        event.preventDefault();
        setActiveDate(days[next].date);
      }}
    >
      <span id={instructionsId} className="sr-only">Выберите день стрелками влево и вправо. Home и End переходят к краям графика.</span>
      <span className="sr-only" role="status" aria-atomic="true">
        {hoveredPoint
          ? `${hoveredPoint.date}. Клики: ${hoveredPoint.clicks}. Показы: ${hoveredPoint.impressions}. CTR: ${hoveredPoint.ctr}%. Позиция: ${hoveredPoint.position}.`
          : hoveredDay ? `${hoveredDay.date}. Нет данных Google за этот день.` : ''}
      </span>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="admin-gsc-svg-chart"
        preserveAspectRatio="none"
        aria-hidden="true"
        onMouseLeave={() => setActiveDate(null)}
      >
        <defs>
          <linearGradient id="gscClicksGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.35" />
            <stop offset="100%" stopColor="#3b82f6" stopOpacity="0.0" />
          </linearGradient>
          <linearGradient id="gscImpGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#a855f7" stopOpacity="0.25" />
            <stop offset="100%" stopColor="#a855f7" stopOpacity="0.0" />
          </linearGradient>
        </defs>

        {/* Сетка */}
        {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
          const y = padding.top + chartH * ratio;
          return (
            <line
              key={ratio}
              x1={padding.left}
              y1={y}
              x2={width - padding.right}
              y2={y}
              stroke="var(--adm-chart-grid)"
              strokeDasharray="4 4"
            />
          );
        })}

        {/* Показы */}
        {(view === 'both' || view === 'impressions') && (
          <>
            <path d={impressionsArea} fill="url(#gscImpGrad)" />
            <path d={impressionsPath} fill="none" stroke="#a855f7" strokeWidth="2.5" />
          </>
        )}

        {/* Клики */}
        {(view === 'both' || view === 'clicks') && (
          <>
            <path d={clicksArea} fill="url(#gscClicksGrad)" />
            <path d={clicksPath} fill="none" stroke="#3b82f6" strokeWidth="2.5" />
          </>
        )}

        {isolated.map(({ index, point }) => (
          <g key={point.date} pointerEvents="none">
            {view !== 'clicks' && <circle cx={getX(index)} cy={getImpY(point.impressions)} r="6" fill="none" stroke="#a855f7" strokeWidth="2" />}
            {view !== 'impressions' && <circle cx={getX(index)} cy={getClickY(point.clicks)} r="3.5" fill="#3b82f6" />}
          </g>
        ))}

        {/* Интерактивные вертикальные зоны для hover — на каждый день, и на пропуск тоже */}
        {days.map((day, i) => {
          const left = i === 0 ? padding.left : (getX(i - 1) + getX(i)) / 2;
          const right = i === days.length - 1 ? padding.left + chartW : (getX(i) + getX(i + 1)) / 2;
          return (
            <rect
              key={day.date}
              x={left}
              y={padding.top}
              width={right - left}
              height={chartH}
              fill="transparent"
              style={{ cursor: 'pointer' }}
              onMouseEnter={() => setActiveDate(day.date)}
              onClick={() => setActiveDate(day.date)}
            />
          );
        })}

        {/* День без данных — только пунктир */}
        {hoveredDay && !hoveredPoint && (
          <line
            x1={getX(hoveredIndex)}
            y1={padding.top}
            x2={getX(hoveredIndex)}
            y2={padding.top + chartH}
            stroke="rgba(255, 255, 255, 0.3)"
            strokeWidth="1"
            strokeDasharray="3 3"
            pointerEvents="none"
          />
        )}

        {/* Подсветка точки при hover */}
        {hoveredPoint && (
          <g pointerEvents="none">
            <line
              x1={getX(hoveredIndex)}
              y1={padding.top}
              x2={getX(hoveredIndex)}
              y2={padding.top + chartH}
              stroke="rgba(255, 255, 255, 0.3)"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
            {(view === 'both' || view === 'clicks') && (
              <circle
                cx={getX(hoveredIndex)}
                cy={getClickY(hoveredPoint.clicks)}
                r="4.5"
                fill="#3b82f6"
                stroke="#fff"
                strokeWidth="2"
              />
            )}
            {(view === 'both' || view === 'impressions') && (
              <circle
                cx={getX(hoveredIndex)}
                cy={getImpY(hoveredPoint.impressions)}
                r="4.5"
                fill="#a855f7"
                stroke="#fff"
                strokeWidth="2"
              />
            )}
          </g>
        )}

        {/* Подписи дат */}
        {days.map((day, i) => {
          if (!labelIndexes.has(i)) return null;
          const x = getX(i);
          const shortDate = day.date.slice(5); // MM-DD
          return (
            <text
              key={day.date}
              x={x}
              y={height - 10}
              textAnchor="middle"
              fill="var(--adm-text-secondary)"
              fontSize="11"
              fontFamily="var(--font-mono, monospace)"
            >
              {shortDate}
            </text>
          );
        })}
      </svg>

      {/* Тултип дня без данных */}
      {hoveredDay && !hoveredPoint && (
        <div
          className="admin-gsc-chart-tooltip"
          aria-hidden="true"
          style={{
            ['--gsc-tooltip-x' as string]: `${(getX(hoveredIndex) / width) * 100}%`,
          }}
        >
          <div className="admin-gsc-tooltip-date">{hoveredDay.date}</div>
          <div className="admin-gsc-tooltip-row text-slate-300">
            <span>Нет данных Google за этот день</span>
          </div>
        </div>
      )}

      {/* Тултип точки */}
      {hoveredPoint && (
        <div
          className="admin-gsc-chart-tooltip"
          aria-hidden="true"
          style={{
            ['--gsc-tooltip-x' as string]: `${(getX(hoveredIndex) / width) * 100}%`,
          }}
        >
          <div className="admin-gsc-tooltip-date">{hoveredPoint.date}</div>
          <div className="admin-gsc-tooltip-row text-blue-400">
            <span>Клики:</span>
            <strong>{hoveredPoint.clicks}</strong>
          </div>
          <div className="admin-gsc-tooltip-row text-purple-400">
            <span>Показы:</span>
            <strong>{hoveredPoint.impressions}</strong>
          </div>
          <div className="admin-gsc-tooltip-row text-slate-300">
            <span>CTR:</span>
            <strong>{ruFixed1(hoveredPoint.ctr)}%</strong>
          </div>
          <div className="admin-gsc-tooltip-row text-emerald-400">
            <span>Позиция:</span>
            <strong>#{ruFixed1(hoveredPoint.position)}</strong>
          </div>
        </div>
      )}
    </div>
  );
}
