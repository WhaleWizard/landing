import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, ChevronDown, Globe2 } from 'lucide-react';
import CountryFlag, { getCountryDisplayName } from '../CountryFlag';
import { COUNTRY_LABELS, LAND_MASK } from './TodayGlobeMap';
import { formatNumber } from './AttributionCharts';
import { plural } from '../../utils/plural';

export type CountryCount = { country: string; leads: number };

const RAD = Math.PI / 180;
const TAU = Math.PI * 2;
const vector = (lon: number, lat: number) => [
  Math.sin(lon * RAD) * Math.cos(lat * RAD),
  Math.sin(lat * RAD),
  Math.cos(lon * RAD) * Math.cos(lat * RAD),
] as const;

// Долготы и широты контура готовим один раз. Точки в океане реже и тусклее.
const dots = LAND_MASK.flatMap((row, j) => [...row].flatMap((land, i) =>
  land === '1' || (!(i % 3) && !(j % 3))
    ? [{ point: vector(360 * (i + 0.5) / row.length - 180, 2 * j - 89), land: land === '1' }]
    : [],
));

function drawGlobe(
  ctx: CanvasRenderingContext2D,
  lon: number,
  lat: number,
  rows: CountryCount[],
  active: string,
  light: boolean,
) {
  const { width, height } = ctx.canvas;
  const r = Math.min(width / 2.65, height / 2.16);
  ctx.setTransform(1, 0, 0, 1, width / 2, height / 2);
  ctx.clearRect(-width / 2, -height / 2, width, height);
  const sin = Math.sin(lon), cos = Math.cos(lon), tilt = Math.sin(lat), up = Math.cos(lat);
  const project = ([x, y, z]: readonly number[]) => {
    const forward = sin * x + cos * z;
    return [(x * cos - z * sin) * r, (forward * tilt - y * up) * r, y * tilt + forward * up];
  };
  const disc = (x: number, y: number, radius: number) => {
    ctx.moveTo(x + radius, y);
    ctx.arc(x, y, radius, 0, TAU);
  };
  const ring = (start: number) => {
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 1.25, r * 0.23, 0.29, start, start + Math.PI);
    ctx.strokeStyle = light ? '#7168dfaa' : '#c1beffcc';
    ctx.lineWidth = r * 0.006;
    ctx.stroke();
  };
  const glow = (x: number, y: number, size: number, color: string) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, size);
    g.addColorStop(0, '#fff');
    g.addColorStop(0.17, color);
    g.addColorStop(1, color + '00');
    ctx.fillStyle = g;
    ctx.fillRect(x - size, y - size, size * 2, size * 2);
  };
  ring(Math.PI);
  const sea = ctx.createRadialGradient(r * 0.15, r * 0.1, 0, 0, 0, r);
  sea.addColorStop(0, light ? '#ffffff' : '#06112f');
  sea.addColorStop(0.65, light ? '#edf4ff' : '#0a1c48');
  sea.addColorStop(0.95, light ? '#d1ddff' : '#273b80');
  sea.addColorStop(1, light ? '#c6caff' : '#535baf');
  ctx.beginPath();
  disc(0, 0, r);
  ctx.fillStyle = sea;
  ctx.fill();
  const land = ctx.createLinearGradient(-r, -r / 2, r, r / 3);
  land.addColorStop(0, light ? '#7f4ed6' : '#d9baff');
  land.addColorStop(0.37, light ? '#6861d8' : '#88a4ff');
  land.addColorStop(0.81, light ? '#1687b0' : '#42e3ff');
  land.addColorStop(1, light ? '#505ed2' : '#bdafff');
  // По одному пути на слой вместо тысяч отдельных заливок.
  for (const isLand of [false, true]) {
    ctx.beginPath();
    for (const dot of dots) {
      if (dot.land !== isLand) continue;
      const [x, y, depth] = project(dot.point);
      if (depth > 0) disc(x, y, r * (isLand ? 0.006 + 0.006 * depth : 0.005));
    }
    ctx.fillStyle = isLand ? land : light ? '#7087c67a' : '#6e9cf688';
    ctx.fill();
  }
  ring(0);
  glow(r * 1.25 * Math.cos(0.29), r * 1.25 * Math.sin(0.29), r * 0.145, light ? '#8370ff' : '#b6a0ff');

  // Метка ставится только для известного кода страны. Выбранная рисуется поверх соседних.
  for (const row of [...rows].reverse().sort((a, b) => Number(a.country === active) - Number(b.country === active))) {
    const label = COUNTRY_LABELS[row.country];
    if (!label) continue;
    const [x, y, depth] = project(vector(...label));
    if (depth <= 0) continue;
    const selected = row.country === active;
    const color = light ? '#5732ca' : '#43ffee';
    if (selected) glow(x, y, r * 0.17, color);
    ctx.beginPath();
    disc(x, y, r * (selected ? 0.047 : 0.028));
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = light ? '#fff' : '#15285f';
    ctx.lineWidth = r * 0.012;
    ctx.stroke();
    if (selected) {
      ctx.beginPath();
      disc(x, y, r * 0.081);
      ctx.strokeStyle = color;
      ctx.stroke();
    }
  }
}

function Sphere({ rows, active }: { rows: CountryCount[]; active: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const angle = useRef([0, 0]);
  useEffect(() => {
    const element = canvas.current;
    if (!element || !window.CanvasRenderingContext2D) return;
    const ctx = element.getContext('2d');
    if (!ctx) return;
    const root = element.closest('.admin-root');
    const [lon, lat] = COUNTRY_LABELS[active] || [36, 24];
    const [fromLon, fromLat] = angle.current;
    // Кратчайший поворот, в том числе через 180-й меридиан.
    const delta = lon * RAD - fromLon;
    const arc = Math.atan2(Math.sin(delta), Math.cos(delta));
    const start = performance.now();
    const still = window.matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0;
    const paint = () => {
      const width = Math.round(element.clientWidth * Math.min(devicePixelRatio || 1, 2));
      const height = Math.round(element.clientHeight * Math.min(devicePixelRatio || 1, 2));
      if (!width || !height) return;
      if (element.width !== width || element.height !== height) {
        element.width = width;
        element.height = height;
      }
      drawGlobe(ctx, angle.current[0], angle.current[1], rows, active, root?.getAttribute('data-theme') === 'light');
    };
    const spin = () => {
      const t = still.matches ? 1 : Math.min(1, (performance.now() - start) / 720);
      const ease = t * t * (3 - 2 * t);
      angle.current = [fromLon + arc * ease, fromLat + (lat * RAD - fromLat) * ease];
      paint();
      if (t < 1 && (Math.abs(arc) > 0.001 || Math.abs(lat * RAD - fromLat) > 0.001)) frame = requestAnimationFrame(spin);
    };
    spin();
    const resize = new ResizeObserver(paint);
    resize.observe(element);
    const theme = new MutationObserver(paint);
    if (root) theme.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    return () => { cancelAnimationFrame(frame); resize.disconnect(); theme.disconnect(); };
  }, [active, rows]);
  return <canvas ref={canvas} className="today-earth__canvas" aria-hidden="true" />;
}

export default function TodayGlobe({ countries, onNavigate }: {
  countries?: CountryCount[] | null;
  onNavigate: () => void;
}) {
  const [choice, setChoice] = useState('');
  const [expanded, setExpanded] = useState(false);
  const active = countries?.find(row => row.country === choice && COUNTRY_LABELS[row.country])?.country
    ?? countries?.find(row => COUNTRY_LABELS[row.country])?.country ?? '';
  const total = countries?.reduce((sum, row) => sum + row.leads, 0);
  const known = countries?.filter(row => row.country).length ?? 0;
  const shown = expanded ? countries : countries?.slice(0, 3);
  return (
    <section className="today-earth" aria-label="География заявок за 30 дней">
      <header>
        <h3><Globe2 aria-hidden="true" /> Заявки за 30 дней</h3>
        <button type="button" aria-label="Перейти к заявкам" className="today-earth__go" onClick={onNavigate}>
          <ArrowUpRight aria-hidden="true" />
        </button>
      </header>
      {total != null && <div className="today-earth__number">
        <strong>{formatNumber(total)}</strong>
        {known > 0 && <span>{known} {plural(known, ['страна', 'страны', 'стран'])}</span>}
      </div>}
      {countries && <Sphere rows={countries} active={active} />}
      {shown?.length ? <ul className="today-earth__countries">
        {shown.map(({ country, leads }) => {
          const content = <>{country && <CountryFlag countryCode={country} />}<span>{getCountryDisplayName(country) || 'Не определена'}</span><b>{formatNumber(leads)}</b></>;
          return <li key={country}>
            {COUNTRY_LABELS[country]
              ? <button type="button" onClick={() => setChoice(country)} aria-pressed={active === country}>{content}</button>
              : <div>{content}</div>}
          </li>;
        })}
      </ul> : <p>{countries ? 'За 30 дней заявок пока нет.' : 'Разбивка по странам недоступна.'}</p>}
      {countries && countries.length > 3 && <button type="button" className="today-earth__more"
        aria-expanded={expanded} onClick={() => {
          if (expanded && !countries.slice(0, 3).some(row => row.country === active)) setChoice('');
          setExpanded(!expanded);
        }}>
        {expanded ? 'Свернуть' : 'Весь список'} <ChevronDown aria-hidden="true" />
      </button>}
      {!!countries?.length && <span className="today-earth__note">Страна сети при последнем обращении</span>}
    </section>
  );
}
