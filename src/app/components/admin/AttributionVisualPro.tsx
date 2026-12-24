import { useEffect, useId, useRef, useState } from 'react';
import type { WorkspaceTarget } from '../../../../shared/admin-workspace';
import { classifyChannel } from '../../../../shared/marketing-channel';
import {
  ArrowRight,
  Check,
  Coins,
  Copy,
  Flame,
  Globe,
  Layers,
  Send,
  Sparkles,
  Wallet,
  TrendingUp,
  Trophy,
  Users,
} from 'lucide-react';
import { DeltaBadge, WinRing, formatMoney, formatNumber, formatPercent } from './AttributionCharts';
import { notify } from './AdminFeedback';

export interface ChannelStat {
  id: string;
  name: string;
  icon: 'meta' | 'google' | 'telegram' | 'organic' | 'other';
  leads: number;
  qualified: number | null;
  won: number | null;
  revenue: number;
  spend: number | null;
  cpl: number | null;
  cpq: number | null;
  romi: number | null;
  /** Чего не хватает для денег канала (CL-23): цифры тогда не считаются. */
  revenueIncomplete?: boolean;
  spendIncomplete?: boolean;
  qualificationRate: number | null;
  winRate: number | null;
  leadShare: number;
}

/**
 * Парсер и агрегатор каналов трафика по UTM-меткам и источникам
 */
export function aggregateChannels(
  rows: Array<{
    key: string;
    leads: number;
    qualified: number | null;
    won: number | null;
    revenue: number | null;
    spend: number | null;
  }>,
  totalLeads: number
): ChannelStat[] {
  const buckets: Record<string, {
    id: string;
    name: string;
    icon: 'meta' | 'google' | 'telegram' | 'organic' | 'other';
    leads: number;
    qualified: number;
    won: number;
    revenue: number;
    spend: number;
    hasSpend: boolean;
    revenueUnknown: boolean;
    qualityUnknown?: boolean;
    wonUnknown?: boolean;
    leadsWithoutSpend: number;
  }> = {
    meta: { id: 'meta', name: 'Meta Ads', icon: 'meta', leads: 0, qualified: 0, won: 0, revenue: 0, spend: 0, hasSpend: false, revenueUnknown: false, leadsWithoutSpend: 0 },
    google: { id: 'google', name: 'Google Ads', icon: 'google', leads: 0, qualified: 0, won: 0, revenue: 0, spend: 0, hasSpend: false, revenueUnknown: false, leadsWithoutSpend: 0 },
    telegram: { id: 'telegram', name: 'Telegram', icon: 'telegram', leads: 0, qualified: 0, won: 0, revenue: 0, spend: 0, hasSpend: false, revenueUnknown: false, leadsWithoutSpend: 0 },
    organic: { id: 'organic', name: 'Органика по меткам', icon: 'organic', leads: 0, qualified: 0, won: 0, revenue: 0, spend: 0, hasSpend: false, revenueUnknown: false, leadsWithoutSpend: 0 },
    direct: { id: 'direct', name: 'Прямой трафик по меткам', icon: 'other', leads: 0, qualified: 0, won: 0, revenue: 0, spend: 0, hasSpend: false, revenueUnknown: false, leadsWithoutSpend: 0 },
    unknown: { id: 'unknown', name: 'Источник не определён', icon: 'other', leads: 0, qualified: 0, won: 0, revenue: 0, spend: 0, hasSpend: false, revenueUnknown: false, leadsWithoutSpend: 0 },
    other: { id: 'other', name: 'Прочие каналы', icon: 'other', leads: 0, qualified: 0, won: 0, revenue: 0, spend: 0, hasSpend: false, revenueUnknown: false, leadsWithoutSpend: 0 },
  };

  for (const row of rows) {
    const k = row.key.toLowerCase();
    let target = 'other';
    if (/\b(?:organic|seo)\b|органика/i.test(k)) {
      target = 'organic';
    } else if (/^\(?direct\)?(?:\s*\/|$)/i.test(k)) {
      target = 'direct';
    } else if (/^(?:без (?:источника|utm)|\(?none\)?|—)?$/i.test(k.trim())) {
      target = 'unknown';
    } else {
      // То же правило, что у «UTM-кампаний» (CL-01). Ключ — «источник /
      // кампания»; источник важнее названия кампании.
      const [source, ...rest] = k.split(' / ');
      const channel = classifyChannel(source, '', rest.join(' '));
      if (channel !== 'other') target = channel;
    }

    const b = buckets[target];
    b.leads += row.leads || 0;
    if (row.leads > 0 && row.qualified == null) b.qualityUnknown = true;
    if (row.leads > 0 && row.won == null) b.wonUnknown = true;
    b.qualified += row.qualified || 0;
    b.won += row.won || 0;
    // Выигранные сделки без суммы — неизвестная выручка, а не 0 (CL-23).
    if (row.revenue === null || !Number.isFinite(row.revenue)) {
      if ((row.won || 0) > 0 || (row.leads > 0 && row.won == null)) b.revenueUnknown = true;
    } else {
      b.revenue += row.revenue;
    }
    if (row.spend !== null && Number.isFinite(row.spend)) {
      b.spend += row.spend;
      b.hasSpend = true;
    } else {
      b.leadsWithoutSpend += row.leads || 0;
    }
  }

  const result: ChannelStat[] = Object.values(buckets)
    .filter((b) => b.leads > 0 || b.hasSpend)
    .map((b) => {
      const spend = b.hasSpend ? b.spend : null;
      // Расход известен не по всем меткам канала — цена заявки по нему была
      // бы занижена (CL-23): не считаем, интерфейс говорит почему.
      const spendIncomplete = spend !== null && b.leadsWithoutSpend > 0;
      const cpl = spend !== null && !spendIncomplete && b.leads > 0 ? spend / b.leads : null;
      const cpq = spend !== null && !spendIncomplete && !b.qualityUnknown && b.qualified > 0 ? spend / b.qualified : null;
      // ROMI −100 % при неизвестной выручке был выдумкой (CL-23, как DA-109).
      const romi = spend !== null && spend > 0 && !spendIncomplete && !b.revenueUnknown ? ((b.revenue - spend) / spend) * 100 : null;
      const qualificationRate = !b.qualityUnknown && b.leads > 0 ? (b.qualified / b.leads) * 100 : null;
      const winRate = !b.wonUnknown && b.leads > 0 ? (b.won / b.leads) * 100 : null;
      const leadShare = totalLeads > 0 ? (b.leads / totalLeads) * 100 : 0;

      return {
        id: b.id,
        name: b.name,
        icon: b.icon,
        leads: b.leads,
        qualified: b.qualityUnknown ? null : b.qualified,
        won: b.wonUnknown ? null : b.won,
        revenue: b.revenue,
        spend,
        cpl,
        cpq,
        romi,
        revenueIncomplete: b.revenueUnknown,
        spendIncomplete,
        qualificationRate,
        winRate,
        leadShare,
      };
    })
    .sort((a, b) => b.leads - a.leads);

  return result;
}

/** Качество и выигрыш — два независимых среза одних заявок.
 * Посещения с согласием на cookie в эту выборку не входят. */
function leadShare(count: number | null, leads: number | null) {
  if (count == null || !leads || count < 0 || count > leads) return null;
  return 100 * count / leads;
}

function LeadFlow({ quality, wins }: { quality: number | null; wins: number | null }) {
  const id = useId().replace(/:/g, '');
  // Центр ленты — все заявки. Толщина у каждого бокового узла прямо
  // пропорциональна его доле. Неизвестное значение оставляет пропуск.
  function band(percent: number, scale: number) {
    const edge = 72 * scale * percent / 100;
    const base = 72 * scale;
    return `M0 ${80-edge} H100 C205 ${80-edge} 205 ${80-base} 300 ${80-base}
      V${80+base} C205 ${80+base} 205 ${80+edge} 100 ${80+edge} H0 Z`;
  }
  return (
    <div className="orbit-flow" aria-hidden="true">
      <svg viewBox="0 0 600 160" preserveAspectRatio="none" focusable="false">
        <defs>
          {['--flow-start', '--flow-end'].map((color, index) => (
            <linearGradient key={color} id={`stream-${id}-${index}`}>
              <stop stopColor={`var(${color})`} />
              <stop offset=".4" stopColor={`var(${color})`} />
              <stop offset="1" stopColor="var(--flow-mid)" />
            </linearGradient>
          ))}
          <pattern id={`stars-${id}`} width="6" height="6" patternUnits="userSpaceOnUse">
            <circle cx="2" cy="2" r=".8" fill="currentColor" opacity=".48" />
          </pattern>
        </defs>
        {[quality, wins].map((value, index) => value === null ? null : (
          <g key={index} transform={index ? 'translate(600 0) scale(-1 1)' : undefined}>
            <g fill={`url(#stream-${id}-${index})`} stroke={`url(#stream-${id}-${index})`}>
              {[1, .88, .74, .6, .46, .32, .18].map((scale) => (
                <path key={scale} d={band(value, scale)} fillOpacity={scale === 1 ? .36 : .075}
                  strokeOpacity={scale === 1 ? .96 : .36} strokeWidth={scale === 1 ? 1.7 : .8}
                  vectorEffect="non-scaling-stroke" />
              ))}
            </g>
            <path d={band(value, 1)} fill={`url(#stars-${id})`} />
          </g>
        ))}
      </svg>
      {[quality, 100, wins].map((value, i) => <i key={i} data-known={value !== null} />)}
    </div>
  );
}

export function ConversionCascade({
  leads, qualified, won, revenue, currency, previousWon, onNavigate,
}: {
  leads: number | null;
  qualified: number | null;
  won: number | null;
  revenue: number | null;
  currency: string | null;
  previousWon?: number | null;
  onNavigate?: (target: WorkspaceTarget) => void;
}) {
  const quality = leadShare(qualified, leads);
  const wins = leadShare(won, leads);
  const metrics = [
    { title: 'Целевые', count: qualified, rate: quality },
    { title: 'Все заявки', count: leads, rate: leadShare(leads, leads) },
    { title: 'Выиграно', count: won, rate: wins },
  ];
  return (
    <div className="orbit-conversion">
      <section className="admin-panel adm-card orbit-flow-card" aria-label="Воронка заявок">
        <header>
          <h3 className="admin-card-title"><Layers aria-hidden="true" /> Воронка заявок</h3>
          {onNavigate && <button type="button" className="admin-button admin-button--compact"
            onClick={() => onNavigate({ section: 'leads', tab: 'analytics' })}>
            Аналитика CRM <ArrowRight aria-hidden="true" />
          </button>}
        </header>
        <div className="orbit-flow-metrics">
          {metrics.map(({ title, count, rate }) => (
            <div key={title}><span>{title}</span><strong>{formatNumber(count)}</strong>
              <small>{formatPercent(rate)}</small></div>
          ))}
        </div>
        {quality !== null || wins !== null
          ? <LeadFlow quality={quality} wins={wins} />
          : <p className="admin-hint">{leads === 0 ? 'За период нет заявок.' : 'Для графика нужны оценки качества или этапы сделок.'}</p>}
        <p className="admin-hint">Обе доли считаются от всех заявок периода. У выигранной сделки может не быть оценки качества.</p>
      </section>
      <section className="admin-panel adm-card orbit-conversion-rate">
        <h3 className="admin-card-title"><Trophy aria-hidden="true" /> Конверсия в сделку</h3>
        <WinRing rate={wins} label={wins === null ? 'нет данных' : `${formatNumber(won)} из ${formatNumber(leads)}`} />
        <div className="orbit-win-total">
          <span>Победы по заявкам</span><strong>{formatNumber(won)} <DeltaBadge current={won} previous={previousWon} label="Выиграно" /></strong>
        </div>
        <div className="orbit-win-total">
          <span>Сумма побед</span><strong>{formatMoney(revenue, currency)}</strong>
        </div>
        {onNavigate && <button type="button" className="admin-button admin-button--compact"
          onClick={() => onNavigate({ section: 'finance' })}>
          <Wallet aria-hidden="true" /> Фактические оплаты <ArrowRight aria-hidden="true" />
        </button>}
      </section>
    </div>
  );
}

/**
 * Карточки эффективности каналов («Битва каналов»: Meta vs Google vs Organic)
 */
export function ChannelBattleCards({
  channels,
  currency,
}: {
  channels: ChannelStat[];
  currency: string | null;
}) {
  if (!channels.length) return null;

  // Лидеры по категориям
  const bestRomi = channels
    .filter((c) => c.romi !== null && c.romi > 0)
    .sort((a, b) => (b.romi || 0) - (a.romi || 0))[0]?.id;

  const lowestCpl = channels
    .filter((c) => c.cpl !== null && c.cpl > 0)
    .sort((a, b) => (a.cpl || 0) - (b.cpl || 0))[0]?.id;

  const topLeads = channels
    .slice()
    .sort((a, b) => b.leads - a.leads)[0]?.id;

  return (
    <section className="admin-panel adm-card" aria-label="Сравнение рекламных каналов">
      <header className="adm-card__head">
        <h3 className="admin-card-title flex items-center gap-2">
          <Coins className="w-4 h-4 text-[var(--adm-primary)]" aria-hidden="true" />
          Каналы привлечения
        </h3>
        <p className="admin-hint">Доля заявок и стоимость привлечения. Окупаемость по суммам выигранных сделок.</p>
      </header>

      <div className="adm-channel-grid">
        {channels.map((channel) => {
          const isTopRomi = channel.id === bestRomi;
          const isLowestCpl = channel.id === lowestCpl;
          const isTopLeads = channel.id === topLeads && channel.leads > 0;

          return (
            <div key={channel.id} className="adm-channel-card">
              <div className="adm-channel-card__head">
                <div className="flex items-center gap-2">
                  <div className={`adm-channel-icon is-${channel.icon}`}>
                    {channel.icon === 'meta' && <Sparkles className="w-4 h-4 text-pink-400" />}
                    {channel.icon === 'google' && <Globe className="w-4 h-4 text-blue-400" />}
                    {channel.icon === 'telegram' && <Send className="w-4 h-4 text-sky-400" />}
                    {channel.icon === 'organic' && <Users className="w-4 h-4 text-emerald-400" />}
                    {channel.icon === 'other' && <Layers className="w-4 h-4 text-zinc-400" />}
                  </div>
                  <div>
                    <h4 className="adm-channel-name">{channel.name}</h4>
                    <span className="adm-channel-share">{Math.round(channel.leadShare)}% всех заявок</span>
                  </div>
                </div>

                <div className="adm-channel-badges">
                  {isTopRomi && (
                    <span className="adm-channel-tag is-romi" title="Лучшая окупаемость среди каналов">
                      <Trophy className="w-3 h-3" /> Топ ROMI
                    </span>
                  )}
                  {isLowestCpl && (
                    <span className="adm-channel-tag is-cpl" title="Самая низкая стоимость привлечения">
                      <Coins className="w-3 h-3" /> Дешёвый лид
                    </span>
                  )}
                  {isTopLeads && (
                    <span className="adm-channel-tag is-volume" title="Основной объём заявок">
                      <Flame className="w-3 h-3" /> Главный объём
                    </span>
                  )}
                </div>
              </div>

              {/* Прогресс-бар доли */}
              <div className="adm-channel-track" role="progressbar" aria-label={`Доля лидов канала ${channel.name}`} aria-valuenow={Math.round(channel.leadShare)} aria-valuemin={0} aria-valuemax={100}>
                <div className="adm-channel-track__fill" style={{ width: `${channel.leadShare}%` }} />
              </div>

              <div className="adm-channel-metrics">
                <div className="adm-channel-metric">
                  <span className="adm-channel-metric__label">Лиды</span>
                  <strong className="adm-channel-metric__val">{formatNumber(channel.leads)}</strong>
                </div>

                <div className="adm-channel-metric">
                  <span className="adm-channel-metric__label">Целевые (CR)</span>
                  <strong className="adm-channel-metric__val text-amber-400">
                    {formatNumber(channel.qualified)} {channel.qualificationRate !== null && `(${formatPercent(channel.qualificationRate)})`}
                  </strong>
                </div>

                <div className="adm-channel-metric">
                  <span className="adm-channel-metric__label">Сделки</span>
                  <strong className="adm-channel-metric__val text-emerald-400">
                    {formatNumber(channel.won)} {channel.winRate !== null && `(${formatPercent(channel.winRate)})`}
                  </strong>
                </div>

                <div className="adm-channel-metric">
                  <span className="adm-channel-metric__label">Расход</span>
                  <strong className="adm-channel-metric__val">{formatMoney(channel.spend, currency)}</strong>
                </div>

                <div className="adm-channel-metric">
                  <span className="adm-channel-metric__label">Цена лида (CPL)</span>
                  <strong className="adm-channel-metric__val" title={channel.spendIncomplete ? 'Расход введён не по всем меткам канала — цена заявки была бы занижена' : undefined}>
                    {channel.spendIncomplete ? 'расход неполный' : formatMoney(channel.cpl, currency)}
                  </strong>
                </div>

                <div className="adm-channel-metric">
                  <span className="adm-channel-metric__label">Окупаемость</span>
                  <strong className={`adm-channel-metric__val ${channel.romi !== null && channel.romi >= 0 ? 'text-[var(--adm-success)]' : 'text-zinc-400'}`}>
                    {channel.romi !== null ? formatPercent(channel.romi) : channel.revenueIncomplete ? 'сумма неизвестна' : '—'}
                  </strong>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/**
 * Интерактивная тепловая когортная матрица (Cohort Heatmap Matrix)
 */
export function CohortHeatmapMatrix({
  cohorts,
}: {
  cohorts: Array<{
    week: string;
    leads: number;
    qualified: number | null;
    won: number | null;
    conversion: number | null;
  }>;
}) {
  if (!cohorts || cohorts.length < 2) return null;

  const maxLeads = Math.max(...cohorts.map((c) => c.leads), 1);
  const now = Date.now();

  return (
    <section className="admin-panel adm-card" aria-label="Когортный анализ">
      <header className="adm-card__head">
        <h3 className="admin-card-title flex items-center gap-2">
          <TrendingUp className="w-4 h-4 text-[var(--adm-primary)]" aria-hidden="true" />
          Заявки по неделям
        </h3>
        <p className="admin-hint">
          Доля целевых и выигранных по неделе поступления. У новых заявок ещё может измениться статус.
        </p>
      </header>

      <div className="adm-cohort-table-wrap" role="region" aria-label="Когорты заявок по неделям" tabIndex={0}>
        <table className="adm-cohort-table">
          <thead>
            <tr>
              <th scope="col">Неделя</th>
              <th scope="col">С начала недели</th>
              <th scope="col" className="text-right">Лиды</th>
              <th scope="col" className="text-right">Целевые</th>
              <th scope="col" className="text-right">Квалификация</th>
              <th scope="col" className="text-right">Сделки</th>
              <th scope="col" className="text-right">Доля побед</th>
            </tr>
          </thead>
          <tbody>
            {cohorts.map((cohort) => {
              const weekDate = new Date(`${cohort.week}T00:00:00Z`);
              const ageDays = Math.max(0, Math.floor((now - weekDate.getTime()) / 86_400_000));
              const isMature = ageDays >= 21;
              const qualRate = cohort.leads > 0 && cohort.qualified !== null ? (cohort.qualified / cohort.leads) * 100 : null;

              return (
                <tr key={cohort.week}>
                  <td className="font-semibold text-xs whitespace-nowrap">
                    {weekDate.toLocaleDateString('ru-RU', { day: '2-digit', month: 'short', timeZone: 'UTC' })}
                  </td>
                  <td>
                    <span className={`adm-cohort-badge ${isMature ? 'is-mature' : 'is-progress'}`}>
                      {ageDays} дн.
                    </span>
                  </td>
                  <td className="text-right font-medium">
                    <div className="flex items-center justify-end gap-2">
                      <span>{formatNumber(cohort.leads)}</span>
                      <span className="adm-cohort-bar">
                        <span style={{ width: `${(cohort.leads / maxLeads) * 100}%` }} />
                      </span>
                    </div>
                  </td>
                  <td className="text-right text-amber-400 font-medium">{formatNumber(cohort.qualified)}</td>
                  <td className="text-right">
                    <span className={`adm-cohort-rate ${qualRate !== null && qualRate >= 50 ? 'is-high' : ''}`}>
                      {formatPercent(qualRate)}
                    </span>
                  </td>
                  <td className="text-right text-emerald-400 font-bold">{formatNumber(cohort.won)}</td>
                  <td className="text-right">
                    <span className={`adm-cohort-rate ${cohort.conversion && cohort.conversion > 0 ? 'is-win' : ''}`}>
                      {formatPercent(cohort.conversion)}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/**
 * Кнопка быстрого копирования строки UTM
 */
export function CopyUtmCell({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
  }, []);

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      notify.success('Скопировано в буфер', text);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopied(false), 1600);
    } catch {
      notify.error('Не удалось скопировать значение');
    }
  };

  return (
    <div className="adm-utm-cell flex items-center justify-between gap-1 group">
      <span className="truncate" title={text}>{text}</span>
      <button
        type="button"
        onClick={handleCopy}
        className="adm-utm-copy-btn"
        title="Скопировать значение"
        aria-label={`Скопировать ${text}`}
      >
        {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
      </button>
    </div>
  );
}
