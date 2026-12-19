import { useId, useState } from 'react';
import { ChartSpline } from 'lucide-react';
import { formatDayLabel, formatNumber, type SeriesPoint } from './AttributionCharts';

export type TodayPoint = SeriesPoint & { leadDay: string };
const metrics = [
  { key: 'leads', label: 'Заявки', table: 'leads' },
  { key: 'views', label: 'Просмотры', table: 'page_stats_daily' },
  { key: 'visitors', label: 'Уникальные', table: 'visitor_hashes_daily' },
] as const;
type Metric = typeof metrics[number]['key'];

// Касательная в экстремуме равна нулю. Кривая не опускается ниже
// фактического минимума и не создаёт промежуточных пиков.
function curve(values: number[], ceiling: number) {
  const w = 700 / (values.length - 1);
  const y = values.map(value => 170 - value / ceiling * 170);
  const slopes = y.map((v, i) => {
    if (!i) return y[1] - v;
    if (i === y.length - 1) return v - y[i - 1];
    const a = v - y[i - 1], b = y[i + 1] - v;
    return a * b <= 0 ? 0 : 2 * a * b / (a + b);
  });
  return y.reduce((line, v, i) => !i ? `M0 ${v}` :
    line + ` C${w * (i - 2 / 3)} ${y[i - 1] + slopes[i - 1] / 3} ${w * (i - 1 / 3)} ${v - slopes[i] / 3} ${w * i} ${v}`, '');
}

export default function TodayTrend({ points, gaps }: { points: TodayPoint[]; gaps: Set<string> }) {
  const id = useId();
  const [days, setDays] = useState(7);
  const [choice, setChoice] = useState<Metric>('leads');
  const [hover, setHover] = useState<number | null>(null);
  const available = metrics.filter(metric => !gaps.has(metric.table));
  const current = available.find(metric => metric.key === choice) || available[0];
  if (!current) return null;
  const { key, label } = current;
  const rows = points.slice(-days);
  const values = rows.map(row => row[key] ?? 0);
  const previous = days === 7 ? points.slice(0, 7).map(row => row[key] ?? 0) : [];
  const sum = (list: number[]) => formatNumber(list.reduce((a, b) => a + b, 0));
  const day = (i: number) => formatDayLabel(key === 'leads' ? rows[i].leadDay : rows[i].day);
  const index = Math.min(hover ?? days - 1, days - 1);
  const x = index / (days - 1) * 100;
  const max = Math.max(1, ...values, ...previous);
  const scale = 10 ** Math.max(0, Math.floor(Math.log10(max / 4)));
  const ceiling = Math.ceil(max / (scale * 4)) * scale * 4;
  const line = curve(values, ceiling);
  const selected = `${day(index)}, ${label.toLowerCase()} — ${formatNumber(values[index])}`;
  const clock = key === 'leads' ? 'Местное время' : 'UTC';
  return (
    <section className="today-trend admin-panel" aria-label="Динамика по дням">
      <header>
        <h3><ChartSpline aria-hidden="true" /> Динамика</h3>
        <div className="today-trend__select" role="group" aria-label="Период">
          {[7, 14].map(n => <button key={n} type="button" aria-pressed={n === days}
            onClick={() => { setDays(n); setHover(null); }}>{n} дней</button>)}
        </div>
      </header>
      <div className="today-trend__select" role="group" aria-label="Показатель">
        {available.map(metric => <button key={metric.key} type="button" aria-pressed={key === metric.key}
          onClick={() => { setChoice(metric.key); setHover(null); }}>{metric.label}</button>)}
      </div>
      <div className="today-trend__body">
        <div className="today-trend__axis" aria-hidden="true">
          {[4, 3, 2, 1, 0].map(i => <span key={i}>{formatNumber(ceiling * i / 4)}</span>)}
        </div>
        <div className="today-trend__plot"
          onPointerMove={event => {
            const rect = event.currentTarget.getBoundingClientRect();
            setHover(Math.max(0, Math.min(days - 1, Math.round((event.clientX - rect.left) / rect.width * (days - 1)))));
          }}
          onPointerLeave={event => { if (!event.currentTarget.contains(document.activeElement)) setHover(null); }}>
          <svg viewBox="0 0 700 170" preserveAspectRatio="none" aria-hidden="true">
            <defs>
              <linearGradient id={id + 'line'}>
                <stop stopColor="var(--today-purple)" /><stop offset="1" stopColor="var(--today-cyan)" />
              </linearGradient>
              <linearGradient id={id + 'fill'} x2="0" y2="1">
                <stop stopColor="var(--today-cyan)" stopOpacity=".31" />
                <stop offset="1" stopColor="var(--today-purple)" stopOpacity=".03" />
              </linearGradient>
            </defs>
            {[0, 1, 2, 3, 4].map(i => <path key={i} d={`M0 ${i * 42.5}H700`} stroke="var(--adm-border-subtle)" strokeDasharray="3 4" />)}
            {previous.length > 0 && <path d={curve(previous, ceiling)} fill="none" stroke="var(--adm-text-secondary)"
              strokeWidth={1.5} strokeDasharray="2 5" vectorEffect="non-scaling-stroke" />}
            <path d={line + ' V170 H0 Z'} fill={`url(#${id}fill)`} />
            <path key={key + days} className="today-trend__line" pathLength="1" d={line} fill="none"
              stroke={`url(#${id}line)`} strokeWidth={3} vectorEffect="non-scaling-stroke" />
          </svg>
          <div className="today-trend__pointer" style={{ left: x + '%' }} data-shown={hover !== null}>
            <span style={{ bottom: values[index] / ceiling * 100 + '%' }} />
          </div>
          {hover !== null && <output aria-hidden="true" style={{ left: `clamp(0px, calc(${x}% - 66px), 100% - 132px)` }}>
            {day(index)} · <b>{formatNumber(values[index])}</b>
            {previous.length > 0 && <small>Неделей ранее · {formatNumber(previous[index])}</small>}
          </output>}
          <input type="range" min="0" max={days - 1} value={index} aria-label={label + ' по дням, ' + clock}
            aria-valuetext={selected} onChange={event => setHover(Number(event.target.value))}
            onFocus={() => setHover(index)} onBlur={() => setHover(null)} />
          <div className="today-trend__dates" aria-hidden="true">
            {[0, Math.floor((days - 1) / 3), Math.round((days - 1) * 2 / 3), days - 1].map(i =>
              <span key={i} style={{ left: i / (days - 1) * 100 + '%' }}>{day(i)}</span>)}
          </div>
        </div>
      </div>
      <footer>
        <span>{days} дней · <b>{sum(values)}</b></span>
        {previous.length > 0 && <span>Прошлые 7 · <b>{sum(previous)}</b></span>}
        <small>{clock}</small>
      </footer>
    </section>
  );
}
