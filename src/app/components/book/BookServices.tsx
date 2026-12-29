import { bookImage } from './bookImage';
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
        <img key={part} alt="" loading="lazy" draggable={false} {...bookImage(images + 'reels-' + part + '.webp', '(max-width: 660px) 23vw, min(17vw, 300px)')} />) :
        <img alt="" draggable={false} loading="lazy" {...bookImage(photo.startsWith('/') ? photo : images + photo, '(max-width: 660px) 81vw, min(50vw, 830px)')} />}
      {id === 'google' && <>
        <span className="sample-query">Google Ads</span>
        <span className="static-glass" aria-hidden="true"><i /></span>
      </>}
    </figure>
  );
}

// The passive React touch handlers cannot cancel browser navigation or
// synthetic clicks. Only claim a one-finger horizontal gesture on this deck.
function useServiceSwipe(step: (direction: number) => void, enabled: boolean) {
  const cabinet = useRef<HTMLDivElement>(null);
  const latestStep = useRef(step);
  useEffect(() => { latestStep.current = step; });
  useEffect(() => {
    const deck = cabinet.current;
    if (!deck || !enabled) return;
    let start: Touch | undefined;
    let horizontal = false;
    const cancel = () => { start = undefined; };
    const begin = (event: TouchEvent) => {
      start = event.touches.length === 1 ? event.touches[0] : undefined;
      horizontal = false;
    };
    const track = (event: TouchEvent) => {
      if (!start || event.touches.length > 1) return cancel();
      const point = event.changedTouches[0];
      if (!point || point.identifier !== start.identifier) return;
      const dx = point.clientX - start.clientX;
      const dy = point.clientY - start.clientY;
      if (!horizontal) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 7) return;
        if (Math.abs(dx) < Math.abs(dy) * 1.25) return cancel();
        horizontal = true;
      }
      if (event.cancelable) event.preventDefault();
      if (event.type === 'touchend' && Math.abs(dx) >= 38) latestStep.current(dx < 0 ? 1 : -1);
    };
    const end = (event: TouchEvent) => {
      if (!event.touches.length) track(event);
      cancel();
    };
    deck.addEventListener('touchstart', begin, { passive: true });
    deck.addEventListener('touchmove', track, { passive: false });
    deck.addEventListener('touchend', end, { passive: false });
    deck.addEventListener('touchcancel', cancel, { passive: true });
    return () => {
      deck.removeEventListener('touchstart', begin);
      deck.removeEventListener('touchmove', track);
      deck.removeEventListener('touchend', end);
      deck.removeEventListener('touchcancel', cancel);
    };
  }, [enabled]);
  return cabinet;
}

export function BookServices({ chapters }: { chapters: boolean }) {
  const hidden = useIsPathHiddenInNav();
  const mounted = useMountedOnClient();
  const available = services.map((_, i) => i).filter(i => routes[i] ? !hidden(routes[i]) : chapters);
  const [selection, setSelection] = useState(2);
  // Preload both neighbours for the first swipe. Fetch distant photos on intent.
  const [exploring, setExploring] = useState(false);
  const [capacity, setCapacity] = useState(7);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const active = Math.max(0, available.indexOf(selection));
  const count = Math.min(available.length, capacity);
  const wrap = (index: number) => (index + available.length) % available.length;

  function step(direction: number) {
    setSelection(current => available[wrap(Math.max(0, available.indexOf(current)) + direction)]);
  }
  const cabinet = useServiceSwipe(step, count > 1);
  useEffect(() => {
    if (!cabinet.current || typeof ResizeObserver === 'undefined') return;
    const resize = new ResizeObserver(([entry]) => {
      const w = entry.contentRect.width;
      setCapacity(w >= 903 ? 7 : w >= 773 ? 6 : w >= 612 ? 5 : w >= 490 ? 4 : 3);
    });
    resize.observe(cabinet.current);
    return () => resize.disconnect();
  }, [available.length, cabinet]);
  if (!count) return null;

  // The visible window wraps through the enabled services. Keep all seven
  // original nodes, with no cloned links, duplicate IDs or growing track.
  const windowAt = (start: number) => Array.from({ length: count }, (_, j) => wrap(start + j));
  const weight = (slots: number[]) =>
    slots.reduce((sum, slot) => sum + services[available[slot]][4], 0);
  const visible = windowAt(count === available.length ? 0 : active - Math.floor(count / 2));
  const widest = Math.max(...available.map((_, i) => weight(windowAt(i))));
  const unit = Math.min(90.5 / widest, 31 / 184);
  const origin = (100 - unit * weight(visible)) / 2;
  function select(index: number, focus = false) {
    const dest = available[wrap(index)];
    setSelection(dest);
    if (focus) requestAnimationFrame(() => tabs.current[dest]?.focus({ preventScroll: true }));
  }
  const geometry = available.map((i, index) => {
    const slot = visible.indexOf(index);
    const width = unit * services[i][4];
    const x = origin + unit * weight(visible.slice(0, Math.max(0, slot)));
    const distance = Math.abs(visible.indexOf(active) - slot);
    return {
      '--x': x + 'cqw', '--slot': width + '%', '--ratio': proportions[i],
      '--tab-width': (1 + 108 / services[i][4]) * 104 + '%',
      '--size': unit * 26 * (i === 4 ? 1.12 : i === 5 ? .96 : 1) + 'cqw',
      '--depth': Math.min(3, distance),
      '--trim-l': Math.min(0, 2 - x) + 'cqw', '--trim-r': Math.min(0, x + width - 98) + 'cqw',
      visibility: slot >= 0 ? 'visible' : 'hidden',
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
            <button type="button" aria-label="Предыдущая услуга" onClick={() => step(-1)}><span className="arrow" /></button>
            <button type="button" aria-label="Следующая услуга" onClick={() => step(1)}><span className="arrow" /></button>
          </div>
        </div>
        <div className="cabinet" ref={cabinet} onPointerEnter={() => setExploring(true)} onFocus={() => setExploring(true)}>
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
                  <div className="skin"><img className="die" {...bookImage('/images/ww-book-1/edges/cotton-' + i + '.webp', '(max-width: 530px) 45vw, (max-width: 980px) 32vw, min(24vw, 398px)')} draggable={false} alt="" loading="lazy" /></div>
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
                    {(exploring || on || index === wrap(active - 1) || index === wrap(active + 1)) &&
                      <Illustration service={services[i]} />}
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
