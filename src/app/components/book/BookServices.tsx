import { BookAnchor } from './BookAnchor';
import { Suspense, useRef, useState, useEffect, type CSSProperties } from 'react';
import { Link } from 'react-router';
import { useIsPathHiddenInNav } from '../../utils/pageLocks';
import { useMountedOnClient } from '../../hooks/useMountedOnClient';
import { lazyWithRetry } from '../../utils/memoizedImport';
import './files.css';

const Details = lazyWithRetry(() => import('../Services'));

const services = [
 ['apps','Meta Apps','Продвигаю приложения для iOS и Android. Слежу, кто после установки доходит до подписки и оплаты.', 'apps-composition.webp',184,'#apps'],
 ['google','Google Ads','Подбираю запросы, по которым ищут ваш товар. Сверяю расходы на рекламу с оплаченными заказами.', 'google-composition.webp',207,'#google'],
 ['meta','Meta Ads','Нахожу покупателей в Instagram и Facebook. Возвращаю тех, кто оставил товары в корзине.', '/images/ww-book-1/art/meta-preview.webp',198,'#meta'],
 ['complex','Google + Meta','Знакомлю с продуктом в ленте и встречаю покупателя в поиске. Обе кампании считаю по одним заказам.', 'complex-lamp.webp',242,'#complex'],
 ['reels','Reels','Готовлю серию из 10 роликов за $100. Беру на себя сценарий, графику, монтаж и звук.', 'reels-a.webp',147,'#reels'],
 ['schools','Онлайн-школы','Привожу учеников на пробные занятия и вебинары. Считаю стоимость регистрации и продажи курса.', '/images/ww-book-1/art/schools-preview.webp',262,'/online-schools/'],
 ['consult','Консультация','Разберём вашу рекламу и решим, что исправить в первую очередь.', '/images/ww-book-1/art/advice.webp',243,'#consult']
 ] as const;

const routes = ['/meta-apps/', '/google-ads/', '/meta-ads/', '', '/reels/', '/online-schools/', '/consult/'];
const proportions = [.97, 1.01, 1, .99, .945, 1.04, 1];
const number = (i: number) => String(i + 1).padStart(2, '0');
const images = '/images/ww-book-1/images/home-paper/';

function Illustration({ service }: { service: typeof services[number] }) {
  const [id, , , photo] = service;
  return (
    <figure className="exhibit">
      {id === 'reels' ? ['a', 'b', 'c'].map(part =>
        <img key={part} alt="" loading="lazy" draggable={false} src={images + 'reels-' + part + '.webp'} />) :
        <img alt="" draggable={false} loading="lazy" src={photo.startsWith('/') ? photo : images + photo} />}
      {id === 'google' && <>
        <span className="sample-query">Google Ads</span>
        <span className="static-glass" aria-hidden="true"><i /></span>
      </>}
    </figure>
  );
}

export function BookServices({ chapters }: { chapters: boolean }) {
  const hidden = useIsPathHiddenInNav();
  const mounted = useMountedOnClient();
  const available = services.map((_, i) => i).filter(i => routes[i] ? !hidden(routes[i]) : chapters);
  const [selection, setSelection] = useState(2);
  const [capacity, setCapacity] = useState(7);
  const [offset, setOffset] = useState(1);
  const cabinet = useRef<HTMLDivElement>(null);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const start = useRef<{x:number; y:number} | null>(null);
  const active = Math.max(0, available.indexOf(selection));
  const count = Math.min(available.length, capacity);
  const first = Math.max(0, Math.min(available.length - count, active, Math.max(active - count + 1, offset)));
  useEffect(() => {
    if (!cabinet.current || typeof ResizeObserver === 'undefined') return;
    const resize = new ResizeObserver(([entry]) => {
      const w = entry.contentRect.width;
      setCapacity(w >= 903 ? 7 : w >= 773 ? 6 : w >= 612 ? 5 : w >= 490 ? 4 : 3);
    });
    resize.observe(cabinet.current);
    return () => resize.disconnect();
  }, [available.length]);
  if (!count) return null;

  // The widest possible window determines the scale. Changing tabs never resizes a leaf.
  const weight = (from: number, to: number) =>
    available.slice(from, to).reduce((sum, i) => sum + services[i][4], 0);
  const widest = Math.max(...available.slice(count - 1).map((_, i) => weight(i, i + count)));
  const unit = Math.min(90.5 / widest, 31 / 184);
  const origin = (100 - unit * weight(first, first + count)) / 2;
  function select(index: number, focus = false) {
    const dest = (index + available.length) % available.length;
    if (dest === active) return;
    // Keep the chosen tab under the finger until navigation goes beyond the current window.
    const next = dest < first || dest >= first + count ? dest - Math.floor(count / 2) : first;
    setOffset(Math.max(0, Math.min(next, available.length - count)));
    setSelection(available[dest]);
    if (focus) requestAnimationFrame(() => tabs.current[available[dest]]?.focus({ preventScroll: true }));
  }
  const geometry = available.map((i, index) => {
    const width = unit * services[i][4];
    const x = origin + unit * weight(first, index);
    const distance = Math.abs(active - index);
    return {
      '--x': x + 'cqw', '--slot': width + '%', '--ratio': proportions[i],
      '--tab-width': (1 + 108 / services[i][4]) * 104 + '%',
      '--size': unit * 26 * (i === 4 ? 1.12 : i === 5 ? .96 : 1) + 'cqw',
      '--depth': Math.min(3, distance),
      '--trim-l': Math.min(0, 2 - x) + 'cqw', '--trim-r': Math.min(0, x + width - 98) + 'cqw',
      visibility: index >= first && index < first + count ? 'visible' : 'hidden',
      zIndex: distance ? 8 - distance : 12,
    } as CSSProperties;
  });

  return (
    <section className="night archive" id="services" aria-labelledby="services-title">
      <div className="catalog">
        <div className="index-line">
          <h2 id="services-title">Услуги</h2><span className="rule" />
          <span className="count" aria-hidden="true">{number(active)} / {number(available.length - 1)}</span>
          <div className="flip">
            <button type="button" aria-label="Предыдущая услуга" onClick={() => select(active - 1)}><span className="arrow" /></button>
            <button type="button" aria-label="Следующая услуга" onClick={() => select(active + 1)}><span className="arrow" /></button>
          </div>
        </div>
        <div className="cabinet" ref={cabinet}
          onTouchStart={e => { const t = e.touches[0]; start.current = e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null; }}
          onTouchCancel={() => { start.current = null; }}
          onTouchEnd={e => {
            const from = start.current;
            start.current = null;
            if (!from || e.touches.length) return;
            const t = e.changedTouches[0];
            const dx = t.clientX - from.x;
            if (Math.abs(dx) > Math.max(44, Math.abs(t.clientY - from.y) * 1.35)) select(active + (dx < 0 ? 1 : -1));
          }}>
          <div className="stock" aria-hidden="true" />
          <div className="shelf" role="tablist" aria-label="Выберите услугу">
            {available.map((i, index) => {
              const [id, name] = services[i];
              return <button key={id} type="button" role="tab" aria-selected={active === index} tabIndex={active === index ? 0 : -1}
                className="pick" id={'tab-' + id} aria-label={name} aria-controls={'sheet-' + id} style={geometry[index]}
                ref={node => { tabs.current[i] = node; }} onClick={() => select(index)}
                onKeyDown={e => {
                  const dest = ({ Home: 0, End: available.length - 1, ArrowLeft: index - 1, ArrowRight: index + 1 } as Record<string, number>)[e.key];
                  if (dest === undefined) return;
                  e.preventDefault();
                  select(dest, true);
                }} />;
            })}
          </div>
          {available.map((i, index) => {
            const [id, name, body, , , href] = services[i];
            const on = index === active;
            const to = chapters ? href : routes[i];
            const action = <>Подробнее <span className="arrow" /></>;
            return (
              <div key={id} className={on ? 'leaf selected' : 'leaf'} style={geometry[index]}>
                <div className="file" aria-hidden="true">
                  <div className="skin"><img className="die" src={'/images/ww-book-1/edges/cotton-' + i + '.webp'} draggable={false} alt="" loading="lazy" /></div>
                  <span className="tab-ink">{name}</span>
                </div>
                <div className="paper-content" id={'sheet-' + id} role="tabpanel" aria-labelledby={'tab-' + id}
                  aria-hidden={!on}>
                  <div className={'folio-page page-' + id}>
                    <div className="explain">
                      <span className="fileno">№ {number(index)}</span>
                      <h3>{name}</h3>
                      <p>{body}</p>
                      {id === 'consult' && <div className="terms-line"><b>$70</b><span>60–90 минут</span></div>}
                      {to.startsWith('#') ?
                        <BookAnchor className="button" aria-label={'Подробнее — ' + name} href={to} tabIndex={on ? 0 : -1}>{action}</BookAnchor> :
                        <Link className="button" aria-label={'Подробнее — ' + name} to={to} tabIndex={on ? 0 : -1}>{action}</Link>}
                    </div>
                    <Illustration service={services[i]} />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        <div className="work-details">
          {mounted && <Suspense fallback={null}><Details book contentKey="site:home" /></Suspense>}
        </div>
      </div>
    </section>
  );
}
