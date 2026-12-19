import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ClipboardCopy, FileText, Info, Printer, RefreshCw } from 'lucide-react';
import { AdminBlank, AdminSectionSkeleton, notify } from './AdminFeedback';
import { formatMoney, formatNumber, formatPercent } from './AttributionCharts';

interface PeriodNumbers {
  views: number | null;
  visitors: number | null;
  leads: number;
  qualified: number | null;
  won: number | null;
  revenue: number | null;
  spend: number | null;
}

interface ReportResponse {
  success?: boolean;
  error?: string;
  period?: string;
  isCurrentMonth?: boolean;
  through?: string;
  currency?: string;
  current?: PeriodNumbers;
  previous?: PeriodNumbers;
  derived?: { profit: number | null; cpl: number | null; cpq: number | null; romi: number | null };
  goal?: { leads_target: number; qualified_target: number; revenue_target: number; spend_cap: number } | null;
  sources?: Array<{ source: string; leads: number; qualified: number | null }>;
  pages?: Array<{ path: string; views: number }>;
  publishedArticles?: number | null;
  notes?: string[];
}

function periodLabel(period: string): string {
  const parsed = new Date(`${period}-01T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return period;
  const text = parsed.toLocaleDateString('ru-RU', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function shiftPeriod(period: string, months: number): string {
  const [year, month] = period.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1 + months, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * Текущий месяц по календарю владельца. Сервер считает «сегодня» по тому же
 * `timezone_offset`, который уходит в запросе (`localTodayIso`), поэтому
 * месяцы совпадают. Раньше здесь был UTC: 1-го числа в 01:30 по Ташкенту
 * раздел открывался на прошлом месяце, а стрелка к текущему была заперта.
 */
function currentPeriod(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

/** Изменение к прошлому месяцу словами, а не только стрелкой. */
function change(current: number | null, previous: number | null): string {
  if (current === null || previous === null) return '';
  if (previous === 0) return current === 0 ? 'без изменений' : 'с нуля';
  const delta = ((current - previous) / previous) * 100;
  if (Math.abs(delta) < 1) return 'на уровне прошлого месяца';
  return `${delta > 0 ? '+' : ''}${delta.toLocaleString('ru-RU', { maximumFractionDigits: 1 })}% к прошлому месяцу`;
}

/** Раздел «Отчёт»: итоги месяца одним экраном, готовые к печати и копированию. */
export default function AdminReport({ password }: { password: string }) {
  const [period, setPeriod] = useState(currentPeriod);
  const [data, setData] = useState<ReportResponse | null>(null);
  const [failure, setFailure] = useState<{ period: string; message: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [manualCopy, setManualCopy] = useState('');
  const requestSequence = useRef(0);

  const load = useCallback(async () => {
    // Номер запроса: месяцы листаются стрелками быстрее, чем собирается отчёт,
    // и ответ по предыдущему месяцу мог прийти последним — на экране
    // оказывались цифры одного месяца под заголовком другого.
    const requestId = ++requestSequence.current;
    setLoading(true);
    setFailure(null);
    try {
      const response = await fetch(`/api/admin/report?period=${period}&timezone_offset=${new Date().getTimezoneOffset()}`, {
        headers: { 'X-Admin-Password': password },
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const payload = await response.json().catch(() => null);
      if (requestId !== requestSequence.current) return;
      if (!response.ok || !payload?.success || !payload.current) {
        throw new Error(payload?.error || 'Не удалось собрать отчёт');
      }
      setData({ ...payload, period });
    } catch (error) {
      if (requestId !== requestSequence.current) return;
      setFailure({ period, message: error instanceof Error ? error.message : 'Не удалось собрать отчёт' });
    } finally {
      if (requestId === requestSequence.current) setLoading(false);
    }
  }, [password, period]);

  useEffect(() => { void load(); }, [load]);

  const report = data?.period === period ? data : null;
  const error = failure?.period === period ? failure.message : '';
  const currency = report?.currency || 'USD';
  const current = report?.current;
  const openMonth = report?.isCurrentMonth ?? period >= currentPeriod();
  const previous = openMonth ? undefined : report?.previous;
  const derived = report?.derived;
  const through = report?.through?.split('-').reverse().join('.');
  const leadsChange = change(current?.leads ?? null, previous?.leads ?? null);

  const maxLeads = Math.max(1, ...(report?.sources || []).map((row) => row.leads));
  const maxViews = Math.max(1, ...(report?.pages || []).map((row) => row.views));
  const plainText = useMemo(() => {
    if (!current) return '';
    const lines = [
      `Отчёт за ${periodLabel(period).toLowerCase()}`,
      ...(openMonth && through ? [`Данные по ${through}`] : []),
      '',
      `Посетители (сумма по дням): ${formatNumber(current.visitors)}`,
      `Просмотры: ${formatNumber(current.views)}`,
      `Заявки: ${formatNumber(current.leads)}${leadsChange ? ` (${leadsChange})` : ''}`,
      `Целевые заявки: ${formatNumber(current.qualified)}`,
      `Выигранные сделки: ${formatNumber(current.won)}`,
    ];
    if (current.spend !== null) lines.push(`Расход: ${formatMoney(current.spend, currency)}`);
    if (current.revenue !== null) lines.push(`Сумма выигранных сделок: ${formatMoney(current.revenue, currency)}`);
    if (derived?.profit !== null && derived?.profit !== undefined) lines.push(`Сделки минус реклама: ${formatMoney(derived.profit, currency)}`);
    if (derived?.cpl !== null && derived?.cpl !== undefined) lines.push(`Цена заявки: ${formatMoney(derived.cpl, currency)}`);
    if (derived?.romi !== null && derived?.romi !== undefined) lines.push(`Окупаемость: ${formatPercent(derived.romi)}`);
    if (report?.sources?.length) {
      lines.push('', 'Источники заявок:');
      for (const source of report.sources) lines.push(`— ${source.source}: ${source.leads}`);
    }
    return lines.join('\n');
  }, [currency, current, derived, leadsChange, openMonth, period, report?.sources, through]);

  if (loading && !data) return <AdminSectionSkeleton tiles={4} rows={3} />;

  return (
    <div className="admin-stack admin-stack--lg report">
      <div className="admin-section-header">
        <div>
          <h2 className="admin-title"><FileText aria-hidden="true" /> Отчёт за месяц</h2>
        </div>
        <div className="goals__period">
          <button type="button" className="admin-button admin-button--icon" aria-label="Предыдущий месяц" onClick={() => setPeriod((value) => shiftPeriod(value, -1))}>
            <ChevronLeft aria-hidden="true" />
          </button>
          <span className="goals__period-label">{periodLabel(period)}</span>
          <button
            type="button"
            className="admin-button admin-button--icon"
            aria-label="Следующий месяц"
            disabled={period >= currentPeriod()}
            onClick={() => setPeriod((value) => shiftPeriod(value, 1))}
          >
            <ChevronRight aria-hidden="true" />
          </button>
          <button type="button" className="admin-button admin-button--quiet" aria-label="Обновить отчёт" title="Обновить отчёт" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={loading ? 'animate-spin' : ''} aria-hidden="true" />
          </button>
        </div>
      </div>

      {!report ? (error ? (
        <AdminBlank
          title="Отчёт пока не собрать"
          text={error}
        />
      ) : <AdminSectionSkeleton tiles={4} rows={3} />) : (
        <>
          {error && <div className="admin-notice admin-notice--warning" role="alert">{error}. Показаны последние полученные данные за этот месяц.</div>}
          {openMonth && (
            <div className="admin-notice" role="status">
              <strong>{through ? `Данные по ${through}.` : 'Месяц ещё идёт.'}</strong> Сравнение появится после закрытия месяца.
            </div>
          )}

          <div className="report__actions">
            <button
              type="button"
              className="admin-button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(plainText);
                  setManualCopy('');
                  notify.success('Отчёт скопирован', 'Можно вставить в заметки или сообщение');
                } catch {
                  setManualCopy(plainText);
                }
              }}
            >
              <ClipboardCopy aria-hidden="true" /> Скопировать текстом
            </button>
            <button type="button" className="admin-button" onClick={() => window.print()}>
              <Printer aria-hidden="true" /> Распечатать или в PDF
            </button>
          </div>
          {manualCopy && manualCopy === plainText && (
            <label className="admin-field">
              <span className="admin-label">Скопируйте отчёт вручную</span>
              <textarea id="admin-report-manual-copy" name="manualReportCopy" className="admin-input" rows={8} readOnly value={manualCopy} onFocus={(event) => event.currentTarget.select()} />
            </label>
          )}

          <div className="adm-tiles adm-tiles--report">
            {[
              // Сумма суточных уникальных: один человек в разные дни считается каждый день (DA-13).
              { label: 'Посетители, сумма по дням', value: formatNumber(current?.visitors ?? null), note: change(current?.visitors ?? null, previous?.visitors ?? null) },
              { label: 'Заявки', value: formatNumber(current?.leads ?? null), note: change(current?.leads ?? null, previous?.leads ?? null) },
              { label: 'Целевые', value: formatNumber(current?.qualified ?? null), note: change(current?.qualified ?? null, previous?.qualified ?? null) },
              { label: 'Сделки', value: formatNumber(current?.won ?? null), note: change(current?.won ?? null, previous?.won ?? null) },
            ].map((tile) => (
              <div className="adm-tile" key={tile.label}>
                <div className="adm-tile__head"><span className="adm-tile__title">{tile.label}</span></div>
                <div className="adm-tile__value">{tile.value}</div>
                {tile.note || !openMonth ? <p className="adm-tile__detail">{tile.note || 'нет данных за прошлый месяц'}</p> : null}
              </div>
            ))}
          </div>

          {current && (current.spend !== null || current.revenue !== null) && (
            <div className="adm-tiles adm-tiles--money">
              <div className="adm-tile">
                <div className="adm-tile__head"><span className="adm-tile__title">Расход</span></div>
                <div className="adm-tile__value">{formatMoney(current?.spend ?? null, currency)}</div>
                <p className="adm-tile__detail">{change(current?.spend ?? null, previous?.spend ?? null)}</p>
              </div>
              <div className="adm-tile">
                <div className="adm-tile__head"><span className="adm-tile__title">Сумма выигранных сделок</span></div>
                <div className="adm-tile__value">{formatMoney(current?.revenue ?? null, currency)}</div>
                <p className="adm-tile__detail">{change(current?.revenue ?? null, previous?.revenue ?? null)}</p>
              </div>
              <div className="adm-tile">
                <div className="adm-tile__head"><span className="adm-tile__title">Сделки минус реклама</span></div>
                <div className="adm-tile__value">{formatMoney(derived?.profit ?? null, currency)}</div>
                <p className="adm-tile__detail">Выручка минус расход</p>
              </div>
              <div className="adm-tile">
                <div className="adm-tile__head"><span className="adm-tile__title">Цена заявки</span></div>
                <div className="adm-tile__value">{formatMoney(derived?.cpl ?? null, currency)}</div>
                <p className="adm-tile__detail">{derived?.cpq !== null && derived?.cpq !== undefined ? `Целевая — ${formatMoney(derived.cpq, currency)}` : 'Расход на одну заявку'}</p>
              </div>
              <div className="adm-tile">
                <div className="adm-tile__head"><span className="adm-tile__title">Окупаемость</span></div>
                <div className="adm-tile__value">{formatPercent(derived?.romi ?? null)}</div>
                <p className="adm-tile__detail">(выручка − расход) ÷ расход</p>
              </div>
            </div>
          )}

          <div className="report__columns">
            <section className="admin-panel adm-card">
              <header className="adm-card__head"><h3 className="admin-card-title">Откуда пришли заявки</h3></header>
              {report.sources?.length ? (
                <ul className="report__list">
                  {report.sources.map((source) => (
                    <li key={source.source}>
                      <span>{source.source}</span>
                      <i aria-hidden="true" style={{ width: `${100 * source.leads / maxLeads}%` }} />
                      <strong>{formatNumber(source.leads)}</strong>
                      <em>{source.qualified === null ? '' : `целевых ${source.qualified}`}</em>
                    </li>
                  ))}
                </ul>
              ) : <p className="admin-muted">{current?.leads ? 'Разбивка по источникам недоступна.' : 'За выбранный период заявок нет.'}</p>}
            </section>

            <section className="admin-panel adm-card">
              <header className="adm-card__head"><h3 className="admin-card-title">Самые посещаемые страницы</h3></header>
              {report.pages?.length ? (
                <ul className="report__list">
                  {report.pages.map((page) => (
                    <li key={page.path}>
                      <span title={page.path}>{page.path === '/' ? 'Главная' : page.path}</span>
                      <i aria-hidden="true" style={{ width: `${100 * page.views / maxViews}%` }} />
                      <strong>{formatNumber(page.views)}</strong>
                      <em />
                    </li>
                  ))}
                </ul>
              ) : <p className="admin-muted">Статистика страниц за месяц пуста.</p>}
            </section>
          </div>

          {report.publishedArticles !== null && report.publishedArticles !== undefined && (
            <p className="admin-meta">Опубликовано материалов за месяц: {formatNumber(report.publishedArticles)}</p>
          )}

          <section className="admin-panel adm-card adm-card--quiet">
            <header className="adm-card__head"><h3 className="admin-card-title"><Info aria-hidden="true" /> Как это считается</h3></header>
            <ul className="adm-limitations">
              {(report.notes || []).map((note, index) => <li key={index}>{note}</li>)}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}
