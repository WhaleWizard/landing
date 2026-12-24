import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { useReducedMotion } from 'motion/react';
import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';

export function formatNumber(value: number | null | undefined): string {
  return value === null || value === undefined || !Number.isFinite(value)
    ? '—'
    : value.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
}

export function formatPercent(value: number | null | undefined, digits = 1): string {
  return value === null || value === undefined || !Number.isFinite(value)
    ? '—'
    : `${value.toLocaleString('ru-RU', { maximumFractionDigits: digits })}%`;
}

export function formatMoney(value: number | null | undefined, currency: string | null): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const amount = value.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
  return currency ? `${amount} ${currency}` : amount;
}

/**
 * Список сумм в разных валютах одной строкой: «1 200 USD · 800 EUR». Внутри
 * суммы и перед разделителем — неразрывные пробелы, перенос возможен только
 * после «·» (CL-31): раньше «1 200 USD ·» стояло на одной строке, «800 EUR» —
 * на следующей, а на телефоне число одной суммы оказывалось рядом с валютой
 * другой.
 */
export function joinAmounts(parts: string[]): string {
  return parts
    .map((part) => part.replace(/\s+/g, '\u00A0'))
    .join('\u00A0· ');
}

export function formatDayLabel(day: string): string {
  const parsed = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(parsed.getTime())
    ? day
    : parsed.toLocaleDateString('ru-RU', { day: '2-digit', month: 'short', timeZone: 'UTC' });
}

/**
 * Числа «докручиваются» до значения — так глаз замечает, что показатель
 * обновился. При выключенных анимациях значение появляется сразу.
 */
function useCountUp(value: number | null, enabled: boolean): number | null {
  const [displayed, setDisplayed] = useState<number | null>(value);
  const frameRef = useRef(0);

  useEffect(() => {
    if (value === null) { setDisplayed(null); return undefined; }
    if (!enabled) { setDisplayed(value); return undefined; }

    const from = 0;
    const duration = 620;
    const started = performance.now();
    const step = (now: number) => {
      const progress = Math.min(1, (now - started) / duration);
      const eased = 1 - (1 - progress) ** 3;
      setDisplayed(from + (value - from) * eased);
      if (progress < 1) frameRef.current = requestAnimationFrame(step);
    };
    frameRef.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frameRef.current);
  }, [enabled, value]);

  return displayed;
}

export function CountUpValue({ value, format }: { value: number | null; format?: (value: number | null) => string }) {
  const reduced = useReducedMotion();
  const animated = useCountUp(value, !reduced);
  const shown = animated === null ? null : Math.round(animated);
  return <>{(format || formatNumber)(value === null ? null : shown)}</>;
}

export function DeltaBadge({
  current,
  previous,
  invert = false,
  label,
}: {
  current: number | null | undefined;
  previous: number | null | undefined;
  /** Для расходов и цены лида рост — это плохо. */
  invert?: boolean;
  label: string;
}) {
  if (current === null || current === undefined || previous === null || previous === undefined) return null;
  if (previous === 0 && current === 0) return null;

  const delta = previous === 0 ? null : ((current - previous) / previous) * 100;
  const direction = current === previous ? 'flat' : current > previous ? 'up' : 'down';
  const good = direction === 'flat' ? 'flat' : (direction === 'up') !== invert ? 'good' : 'bad';
  const Icon = direction === 'flat' ? Minus : direction === 'up' ? ArrowUpRight : ArrowDownRight;
  const text = delta === null
    ? `с 0 до ${formatNumber(current)}`
    : `${delta > 0 ? '+' : ''}${delta.toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%`;

  return (
    <span className={`adm-delta is-${good}`} title={`${label}: было ${formatNumber(previous)}, стало ${formatNumber(current)}`}>
      <Icon aria-hidden="true" />
      {text}
    </span>
  );
}

export function WinRing({ rate, label }: { rate: number | null; label: string }) {
  const id = useId().replace(/:/g, '');
  return (
    <div className="orbit-ring">
      <svg viewBox="0 0 160 160" aria-hidden="true" focusable="false">
        <defs>
          <linearGradient id={`arc-${id}`} x1="0" y1="1" x2="1" y2="0">
            <stop stopColor="var(--flow-end)" />
            <stop offset=".5" stopColor="var(--flow-mid)" />
            <stop offset="1" stopColor="var(--flow-start)" />
          </linearGradient>
          <mask id={`ticks-${id}`}>
            <circle cx="80" cy="80" r="68" stroke="white" strokeWidth="18" fill="none"
              pathLength="100" strokeDasharray=".68 .32" />
          </mask>
        </defs>
        <g mask={`url(#ticks-${id})`} transform="rotate(-90 80 80)" fill="none" strokeWidth="15">
          <circle cx="80" cy="80" r="68" stroke="var(--adm-text-secondary)" opacity=".2" />
          {rate !== null && rate > 0 && (
            <circle cx="80" cy="80" r="68" pathLength="100" stroke={`url(#arc-${id})`}
              strokeDasharray={`${rate} 100`} className="orbit-ring__meter" />
          )}
        </g>
      </svg>
      <div><strong>{formatPercent(rate)}</strong><span>{label}</span></div>
    </div>
  );
}

export interface SeriesPoint {
  day: string;
  views: number | null;
  visitors: number | null;
  leads: number | null;
  qualified: number | null;
}

interface TrendSeries {
  key: keyof Omit<SeriesPoint, 'day'>;
  label: string;
  /** Номер слота палитры: цвет закреплён за метрикой и не переезжает. */
  slot: 1 | 2 | 3 | 4 | 5 | 6;
}

/** Кривые проходят через замеры и остаются между соседними значениями. */
function seriesLine(points: ReadonlyArray<readonly [number, number]>) {
  return points.map(([x, y], index) => {
    if (!index) return `M${x.toFixed(2)} ${y.toFixed(2)}`;
    const [previousX, previousY] = points[index - 1];
    const handle = (x - previousX) * .35;
    return `C${(previousX + handle).toFixed(2)} ${previousY.toFixed(2)},${(x - handle).toFixed(2)} ${y.toFixed(2)},${x.toFixed(2)} ${y.toFixed(2)}`;
  }).join(' ');
}

const isMeasured = (value: number | null | undefined): value is number => value != null && Number.isFinite(value);

function periodTotal(values: Array<number | null>): number | null {
  return values.length && values.every(isMeasured) ? values.reduce((sum, value) => sum + value, 0) : null;
}

function buildPath(values: Array<number | null>, max: number, width: number, height: number, padding: number) {
  const innerWidth = width - padding * 2;
  const innerHeight = height - padding * 2;
  const stepX = values.length > 1 ? innerWidth / (values.length - 1) : 0;
  const line: string[] = [], area: string[] = [], isolated: Array<readonly [number, number]> = [];
  type Point = readonly [number, number];
  let segment: Point[] = [];
  const flush = () => {
    if (!segment.length) return;
    if (segment.length === 1) isolated.push(segment[0]);
    else {
      const stroke = seriesLine(segment);
      line.push(stroke);
      const first = segment[0], last = segment[segment.length - 1];
      const base = (height - padding).toFixed(2);
      area.push(stroke + ' L' + last[0].toFixed(2) + ' ' + base + ' L' + first[0].toFixed(2) + ' ' + base + ' Z');
    }
    segment = [];
  };
  values.forEach((value, index) => {
    if (!isMeasured(value)) { flush(); return; }
    segment.push([padding + index * stepX, padding + innerHeight - value / Math.max(1, max) * innerHeight]);
  });
  flush();
  return { line: line.join(' '), area: area.join(' '), isolated };
}

/**
 * Динамика по дням. Раньше каждая метрика рисовалась отдельным графиком, а
 * SVG тянулся вместе с шириной колонки — на мониторе три блока по 250 px
 * съедали целый экран, причём пустой ряд занимал столько же места, сколько
 * наполненный. Теперь это один график фиксированной высоты с переключателем
 * метрик: сравнение идёт по одной шкале, лишней прокрутки нет.
 */
export function TrendGroup({ series, points }: { series: TrendSeries[]; points: SeriesPoint[] }) {
  const available = series.filter((item) => points.some((point) => isMeasured(point[item.key])));
  const [metric, setMetric] = useState<TrendSeries['key'] | null>(null);

  if (!points.length || !available.length) {
    return <p className="adm-funnel__empty">Динамика появится, когда в базе накопятся дневные данные.</p>;
  }

  const current = available.find((item) => item.key === metric) || available[0];
  const totals = new Map(available.map((item) => [
    item.key,
    periodTotal(points.map(point => point[item.key])),
  ]));

  return (
    <div className="adm-trend-panel">
      <div className="adm-trend-panel__switch" role="group" aria-label="Метрика графика">
        {available.map((item) => (
          <button
            key={String(item.key)}
            type="button"
            aria-pressed={current.key === item.key}
            className={current.key === item.key ? 'is-active' : ''}
            style={{ ['--adm-trend-color' as string]: `var(--adm-viz-${item.slot})` }}
            onClick={() => setMetric(item.key)}
          >
            <span className="adm-swatch" aria-hidden="true" />
            <span className="adm-trend-panel__name">{item.label}</span>
            <span className="adm-trend-panel__total" title={totals.get(item.key) === null ? 'Данные за часть периода недоступны' : undefined}>{formatNumber(totals.get(item.key))}</span>
          </button>
        ))}
      </div>

      <TrendChart
        key={String(current.key)}
        label={current.label}
        slot={current.slot}
        points={points}
        metric={current.key}
      />

      <details className="adm-figure__table">
        <summary>Показать таблицей</summary>
        <div className="adm-table-scroll" role="region" aria-label="Показатели по дням" tabIndex={0}>
          <table className="adm-mini-table">
            <thead>
              <tr>
                <th scope="col">День</th>
                {available.map((item) => <th scope="col" key={String(item.key)}>{item.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {points.map((point) => (
                <tr key={point.day}>
                  <th scope="row">{formatDayLabel(point.day)}</th>
                  {available.map((item) => <td key={String(item.key)}>{formatNumber(point[item.key])}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

const TREND_HEIGHT = 208;
const TREND_PADDING = 14;

function TrendChart({
  label,
  slot,
  points,
  metric,
}: {
  label: string;
  slot: number;
  points: SeriesPoint[];
  metric: keyof Omit<SeriesPoint, 'day'>;
}) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const wrapRef = useRef<HTMLElement>(null);
  // viewBox совпадает с фактическим размером в пикселях: график не
  // растягивается по вертикали вслед за шириной и не искажает точки.
  const [width, setWidth] = useState(760);

  useEffect(() => {
    const element = wrapRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver((entries) => {
      const next = Math.round(entries[0]?.contentRect.width || 0);
      if (next > 0) setWidth(Math.max(280, next));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const height = TREND_HEIGHT;
  const padding = TREND_PADDING;
  const values = points.map((point) => point[metric]);
  const known = values.filter(isMeasured);
  const max = Math.max(1, ...known);
  const hasPositive = known.some((value) => value > 0);
  const valuesKey = values.join(',');
  const { line, area, isolated } = useMemo(
    () => buildPath(values, max, width, height, padding),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [height, max, padding, valuesKey, width],
  );
  const total = periodTotal(values);
  const complete = total !== null;
  const peakIndex = hasPositive ? values.indexOf(Math.max(...known)) : -1;

  const stepX = values.length > 1 ? (width - padding * 2) / (values.length - 1) : 0;
  const pointX = (index: number) => padding + index * stepX;
  const pointY = (index: number) => padding + (height - padding * 2) - ((values[index] as number) / max) * (height - padding * 2);

  const handlePointer = (event: React.PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const relative = ((event.clientX - rect.left) / rect.width) * width;
    const index = stepX > 0 ? Math.round((relative - padding) / stepX) : 0;
    setActiveIndex(Math.min(Math.max(index, 0), values.length - 1));
  };

  const handleKey = (event: React.KeyboardEvent<SVGSVGElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const offset = event.key === 'ArrowLeft' ? -1 : 1;
    setActiveIndex(current => Math.min(Math.max((current ?? values.length - 1) + offset, 0), values.length - 1));
  };

  const active = activeIndex !== null && activeIndex >= 0 && activeIndex < values.length ? activeIndex : null;
  const gradientId = `adm-trend-${useId().replace(/:/g, '')}`;
  // Подписи только по краям и в середине: четырнадцать дат подряд — это шум.
  const axisLabels = points.length > 2 ? [0, Math.floor((points.length - 1) / 2), points.length - 1] : points.map((_, index) => index);

  return (
    <figure className="adm-trend" style={{ ['--adm-trend-color' as string]: `var(--adm-viz-${slot})` }} ref={wrapRef}>
      <div className="adm-trend__readout" aria-hidden="true">
        <span className="adm-trend__readout-value">
          {active === null ? formatNumber(total) : formatNumber(points[active][metric])}
        </span>
        <span className="adm-trend__readout-note">
          {active === null ? label + (complete ? ' · всего за период' : ' · неполные данные за период') : label + ' · ' + formatDayLabel(points[active].day)}
        </span>
      </div>
      <span className="sr-only" role="status">
        {active === null ? '' : `${label}, ${formatDayLabel(points[active].day)}: ${formatNumber(points[active][metric])}`}
      </span>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        width={width}
        height={height}
        className="adm-trend__svg"
        role="img"
        tabIndex={0}
        aria-label={label + ' по дням. ' + (complete ? 'Всего за период ' + formatNumber(total) : 'Данные за часть периода недоступны') + '. Стрелками влево и вправо можно пройти по дням.'}
        onPointerDown={handlePointer}
        onPointerMove={handlePointer}
        onPointerLeave={() => setActiveIndex(null)}
        onKeyDown={handleKey}
        onBlur={() => setActiveIndex(null)}
      >
        <defs>
          {/* Три точки, а не две: заливка гаснет быстрее вверху и дольше
              тянется внизу, поэтому под линией читается объём, а не ровный
              треугольник цвета. */}
          <linearGradient id={`${gradientId}-line`}>
            <stop stopColor="var(--flow-end, var(--adm-trend-color))" />
            <stop offset=".5" stopColor="var(--adm-trend-color)" />
            <stop offset="1" stopColor="var(--flow-start, var(--adm-trend-color))" />
          </linearGradient>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--adm-trend-color)" stopOpacity="0.42" />
            <stop offset="55%" stopColor="var(--adm-trend-color)" stopOpacity="0.12" />
            <stop offset="100%" stopColor="var(--adm-trend-color)" stopOpacity="0.01" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75].map((step) => (
          <line
            key={step}
            className="adm-trend__grid"
            x1={padding}
            x2={width - padding}
            y1={padding + (height - padding * 2) * step}
            y2={padding + (height - padding * 2) * step}
          />
        ))}
        <line className="adm-trend__baseline" x1={padding} y1={height - padding} x2={width - padding} y2={height - padding} />
        {hasPositive && area && <path d={area} className="adm-trend__area" fill={`url(#${gradientId})`} />}
        {(!complete || hasPositive) && line && <path d={line} className="adm-trend__line" style={{ stroke: `url(#${gradientId}-line)` }} pathLength={1} />}
        {complete && !hasPositive && values.length > 1 && (
          <line className="adm-trend__flat" x1={padding} x2={width - padding} y1={height - padding} y2={height - padding} />
        )}
        {isolated.map(([x, y]) => <circle key={x} className="adm-trend__dot" cx={x} cy={y} r={3} />)}
        {peakIndex >= 0 && (
          <circle className="adm-trend__peak" cx={pointX(peakIndex)} cy={pointY(peakIndex)} r={4} />
        )}
        {active !== null && (
          <g>
            <line className="adm-trend__cursor" x1={pointX(active)} y1={padding} x2={pointX(active)} y2={height - padding} />
            {isMeasured(values[active]) && <circle className="adm-trend__dot" cx={pointX(active)} cy={pointY(active)} r={5} />}
          </g>
        )}
      </svg>
      <div className="adm-trend__axis" aria-hidden="true">
        {axisLabels.map((index) => (
          <span key={index}>{formatDayLabel(points[index].day)}</span>
        ))}
      </div>
      {!complete && <p className="adm-trend__empty">Пропуски на графике означают, что данных за эти дни нет.</p>}
    </figure>
  );
}

/**
 * Мини-график для плитки метрики: форма ряда за период под самим числом.
 *
 * Число отвечает на «сколько», мини-график — на «куда идёт», и вместе они
 * читаются за одно движение глаза. Точных значений здесь нет намеренно: для
 * них есть большой график и таблица под ним. Поэтому у него `aria-hidden` —
 * для чтения с экрана он не несёт ничего сверх соседнего числа.
 *
 * viewBox растягивается по ширине плитки (`preserveAspectRatio="none"`), а
 * толщина линии держится постоянной через `vector-effect` — иначе в широкой
 * плитке линия расплывалась бы в полосу, а в узкой превращалась в нитку.
 *
 * Появление сделано шторкой в CSS, а не анимацией `pathLength`. Последняя
 * рисуется штриховым пунктиром, длина штриха считается в единицах viewBox, а
 * при неравномерном растяжении и `non-scaling-stroke` попадает в другой
 * масштаб — линия распадалась на куски с провалами посередине.
 */
export function AdminSparkline({
  values,
  slot = 1,
  height = 42,
}: {
  values: Array<number | null>;
  slot?: 1 | 2 | 3 | 4 | 5 | 6;
  height?: number;
}) {
  const id = useId().replace(/:/g, '');
  // Пробел в ряду не означает нулевой день.
  if (!values.every((value): value is number => value !== null && Number.isFinite(value))) return null;
  const clean = values;

  // Один столбик или пустой ряд рисовать нечем: линия из одной точки — это
  // точка, и она врёт про динамику сильнее, чем её отсутствие.
  if (clean.length < 2 || clean.every((value) => value === 0)) return null;

  const width = 100;
  const top = 3;
  const bottom = height - 3;
  const max = Math.max(...clean);
  const min = Math.min(...clean);
  const span = max - min;
  const stepX = width / (clean.length - 1);
  // Ряд без разброса рисуется прямой по середине. Формула через (value - min)
  // прижала бы её к самому низу, и ровный поток читался бы как ноль.
  const points = clean.map((value, index) => [
    index * stepX,
    span === 0 ? (top + bottom) / 2 : bottom - ((value - min) / span) * (bottom - top),
  ] as const);

  const line = seriesLine(points);
  const area = `${line} L${width} ${height} L0 ${height} Z`;

  return (
    <svg
      className="adm-spark"
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
      style={{ ['--adm-spark-color' as string]: `var(--adm-viz-${slot})`, height }}
    >
      <defs>
        <linearGradient id={`spark-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--adm-spark-color)" stopOpacity="0.38" />
          <stop offset="100%" stopColor="var(--adm-spark-color)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path className="adm-spark__area" d={area} fill={`url(#spark-${id})`} />
      <path className="adm-spark__line" d={line} fill="none" />
    </svg>
  );
}

export function StatTile({
  icon,
  title,
  value,
  detail,
  delta,
  tone = 'default',
  spark,
  sparkSlot = 1,
}: {
  icon: ReactNode;
  title: string;
  value: ReactNode;
  detail: string;
  delta?: ReactNode;
  tone?: 'default' | 'muted';
  /** Ряд за период: под числом появится его форма. */
  spark?: Array<number | null>;
  sparkSlot?: 1 | 2 | 3 | 4 | 5 | 6;
}) {
  return (
    <div className={`adm-tile${tone === 'muted' ? ' is-muted' : ''}${spark ? ' has-spark' : ''}`}>
      <div className="adm-tile__head">
        <span className="adm-tile__icon" aria-hidden="true">{icon}</span>
        <span className="adm-tile__title">{title}</span>
      </div>
      {/*
        Изменение стоит рядом с числом, а не рядом с подписью. В одной строке
        с подписью оно отъедало половину ширины, и «Уникальные за 7 дней»
        превращалось в «Уникальные з…». К числу оно и относится по смыслу.
      */}
      <div className="adm-tile__figure">
        <div className="adm-tile__value">{value}</div>
        {delta}
      </div>
      <p className="adm-tile__detail">{detail}</p>
      {spark ? <AdminSparkline values={spark} slot={sparkSlot} /> : null}
    </div>
  );
}
