import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Eye, Inbox, Info, Pencil, RefreshCw, TrendingUp } from 'lucide-react';
import { AdminBlank, AdminSectionSkeleton } from './AdminFeedback';
import { formatNumber, formatPercent } from './AttributionCharts';
import type { Article } from '../hooks/useArticlesApi';
import type { ArticleEntry } from '../../../../shared/attribution-insights';
import '../../../styles/admin-attribution-insights.css';

interface PageRow {
  slug: string;
  views: number | null;
  leads: number | null;
  conversion: number | null;
}

interface StatsResponse {
  success?: boolean;
  error?: string;
  days?: number;
  pages?: PageRow[];
  entries?: ArticleEntry[] | null;
  coverage?: { pageStats: boolean; leads: boolean; consent: boolean };
  notes?: string[];
}

const CONTENT_STATS_TTL_MS = 60_000;
const statsCache = new Map<string, { fetchedAt: number; payload: StatsResponse }>();
const statsPending = new Map<string, Promise<StatsResponse | null>>();

export default function ContentPerformance({
  password,
  articles,
  onOpen,
}: {
  password: string;
  articles: Article[];
  onOpen: (article: Article) => void;
}) {
  const [data, setData] = useState<StatsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState(false);
  const activeRequest = useRef(null as AbortController | null);

  const load = useCallback(async (force = false) => {
    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;
    const tzOffset = new Date().getTimezoneOffset();
    const cacheKey = `${password.length}:${tzOffset}`;
    if (!force) {
      const cached = statsCache.get(cacheKey);
      if (cached && Date.now() - cached.fetchedAt < CONTENT_STATS_TTL_MS) {
        setData(cached.payload);
        setLoading(false);
        setError('');
        return;
      }
    }
    setLoading(true);
    setError('');
    try {
      let pending = !force ? statsPending.get(cacheKey) : undefined;
      if (!pending) {
        pending = fetch(`/api/admin/content-stats?days=90&timezone_offset=${tzOffset}`, {
          headers: { 'X-Admin-Password': password },
          credentials: 'same-origin',
          cache: 'no-store',
          signal: controller.signal,
        })
          .then(async (response) => {
            const payload = await response.json().catch(() => null) as StatsResponse | null;
            if (!response.ok || !payload?.success) {
              throw new Error(payload?.error || 'Не удалось загрузить статистику публикаций');
            }
            statsCache.set(cacheKey, { fetchedAt: Date.now(), payload });
            return payload;
          })
          .finally(() => {
            statsPending.delete(cacheKey);
          });
        statsPending.set(cacheKey, pending);
      }
      const payload = await pending;
      if (controller.signal.aborted) return;
      if (payload) setData(payload);
    } catch (loadError) {
      if (!controller.signal.aborted) {
        setError(loadError instanceof Error ? loadError.message : 'Не удалось загрузить статистику публикаций');
      }
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [password]);

  useEffect(() => {
    void load(false);
    return () => activeRequest.current?.abort();
  }, [load]);

  const rows = useMemo(() => {
    const bySlug = new Map(articles.map((article) => [article.slug, article]));
    return (data?.pages || []).flatMap((stats) => {
      const article = bySlug.get(stats.slug);
      return article && ((stats.views ?? 0) > 0 || (stats.leads ?? 0) > 0) ? [{ article, ...stats }] : [];
    });
  }, [articles, data]);

  const totals = useMemo(() => rows.reduce<{ views: number | null; leads: number | null }>(
    (accumulator, row) => ({
      views: row.views === null ? accumulator.views : (accumulator.views ?? 0) + row.views,
      leads: row.leads === null ? accumulator.leads : (accumulator.leads ?? 0) + row.leads,
    }),
    { views: null, leads: null },
  ), [rows]);

  const shown = expanded ? rows : rows.slice(0, 5);
  const entries = useMemo(() => {
    const bySlug = new Map(articles.map(article => [article.slug,article]));
    return data?.entries?.flatMap(entry => {
      const article = bySlug.get(entry.slug);
      return article ? [{article,...entry}] : [];
    });
  }, [articles,data]);
  const coverage = data?.coverage;
  const missing = [
    coverage && !coverage.pageStats && 'просмотры',
    coverage && !coverage.leads && 'заявки',
    coverage && (!coverage.consent || !coverage.pageStats) && 'конверсия',
  ].filter(Boolean);

  return (
    <section className="admin-panel adm-card content-perf" aria-label="Статистика публикаций" aria-busy={loading}>
      <header className="adm-card__head adm-card__head--row">
        <div>
          <h3 className="admin-card-title"><TrendingUp aria-hidden="true" /> Статистика публикаций</h3>
          <p className="admin-hint">Просмотры и отправки форм на страницах публикаций за последние {data?.days ?? 90} дней.</p>
        </div>
        <button type="button" className="admin-button admin-button--quiet admin-button--compact" aria-label="Обновить статистику публикаций" title="Обновить статистику публикаций" onClick={() => void load(true)} disabled={loading}>
          <RefreshCw className={loading ? 'animate-spin' : ''} aria-hidden="true" />
        </button>
      </header>

      {error && (
        <div className="admin-notice admin-notice--danger" role="alert">
          {error}{data ? ' Показаны последние загруженные данные.' : ''}
        </div>
      )}
      {missing.length > 0 && (
        <div className="admin-notice admin-notice--warning" role="status">
          Недоступны показатели из базы: {missing.join(', ')}.
        </div>
      )}
      {loading && !data && <AdminSectionSkeleton tiles={0} rows={2} />}
      {data && <details className="attr-insights__review">
        <summary>Заявки после входа на статью из Google{entries ? ' · ' + formatNumber(entries.reduce((sum,row) => sum + row.total,0)) : ''}</summary>
        <p className="admin-hint">Только органический поиск с сохранённой страницей входа и согласием на маркетинг. Ниже заявки считаются по странице отправки. Одна заявка может попасть в оба списка.</p>
        {!entries ? <p className="admin-hint">Путь недоступен. Проверьте миграцию 0045.</p>
          : entries.length === 0 ? <p className="admin-hint">Подтверждённых входов с заявкой за период нет.</p>
          : <div className="attr-insights__articles">
            {entries.map(row => (
              <button key={row.slug} className="attr-insights__deal" type="button" onClick={() => onOpen(row.article)}>
                <span><strong>{row.article.title || row.slug}</strong>
                  <span className="attr-insights__line">
                    <small>Форма на статье · {row.here}</small>
                    <small>На другой странице · {row.elsewhere}</small>
                    {row.unknown > 0 && <small>Страница неизвестна · {row.unknown}</small>}
                  </span></span>
                <b>{formatNumber(row.total)}</b>
                <Pencil aria-hidden="true" />
              </button>
            ))}
          </div>}
      </details>}
      {data && (rows.length === 0 ? (
        <AdminBlank inline title="Нет просмотров или форм на самих публикациях" text="Здесь появятся просмотры и заявки со страниц текущих публикаций." />
      ) : (
        <>
          <div className="content-perf__totals">
            <span><Eye aria-hidden="true" /> Просмотры {formatNumber(totals.views)}</span>
            <span><Inbox aria-hidden="true" /> Заявки со страниц {formatNumber(totals.leads)}</span>
          </div>
          <ul className="content-perf__list">
            {shown.map((row) => (
              <li key={row.slug}>
                <button type="button" onClick={() => onOpen(row.article)} title={`Открыть в редакторе «${row.article.title || row.slug}»`}>
                  <span className="content-perf__title">{row.article.title || row.slug}</span>
                  <span className="content-perf__numbers">
                    <span title="Просмотры тех, кто разрешил cookie аналитики или маркетинга"><Eye aria-hidden="true" /> {formatNumber(row.views)}</span>
                    <span title="Все заявки со страницы" className={(row.leads ?? 0) > 0 ? 'is-good' : ''}>
                      <Inbox aria-hidden="true" /> {formatNumber(row.leads)}
                    </span>
                    <span title="Заявки с маркетинговым согласием к просмотрам с согласием на cookie — оценка снизу: заявки посетителей, разрешивших только аналитику, в неё не входят">{formatPercent(row.conversion)}</span>
                  </span>
                  <Pencil aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
          {rows.length > 5 && (
            <button type="button" className="admin-button admin-button--quiet" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>
              {expanded ? 'Свернуть' : `Показать все ${rows.length}`}
            </button>
          )}
          {rows.some((row) => row.views === null || row.conversion === null || row.leads === null) && (
            <p className="content-perf__note">
              <Info aria-hidden="true" /> Прочерк означает, что данных для показателя недостаточно.
            </p>
          )}
          {(data.notes || []).map((note) => (
            <p className="content-perf__note" key={note}><Info aria-hidden="true" /> {note}</p>
          ))}
        </>
      ))}
    </section>
  );
}
