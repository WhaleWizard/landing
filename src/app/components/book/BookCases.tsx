import { bookImage } from './bookImage';
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { ArrowLeft, ArrowRight, ArrowUpRight } from 'lucide-react';
import { useHorizontalSwipe } from '../../hooks/useHorizontalSwipe';
import { useMobileBook } from './useMobileBook';
import './mobileCases.css';
import { bookCaseStatIndex, projects } from './editionCopy';
import { typographText } from '../../utils/typography';
import { Link } from 'react-router';
import { useIsPathHiddenInNav } from '../../utils/pageLocks';

import type { CasesContent } from '../Cases';
import { useSiteSection } from '../../hooks/useServiceContent';

const empty: Partial<CasesContent> = {};
const names = ['Консьерж-сервис', 'Интернет-магазин', 'Онлайн-обучение'];

export default function BookCases() {
  const [index, setIndex] = useState(0);
  const [art, source, title, text, metric, unit, link, action] = projects[index];
  const published = useSiteSection('site:home', 'cases', empty);
  const item = published.items?.[index];
  const result = item?.stats?.[bookCaseStatIndex(index)] ?? item?.stats?.[0];
  const tabLabel = (i: number) => {
    const label = published.items?.[i]?.title;
    return label && label !== typographText(projects[i][2]) ? label : names[i];
  };
  const hidden = useIsPathHiddenInNav();
  const mobile = useMobileBook();
  if (mobile) return <MobileCases content={published} hidden={hidden} index={index} setIndex={setIndex} />;
  const locked = hidden('/' + link);
  return <section id="cases" className="night section cases">
    <div className="wrap">
      <div className="titleline">
        <h2>{[published.titlePrefix, published.titleAccent].filter(Boolean).join(' ') || 'Кейсы'}</h2><span className="rule" />
        <Link className="link" to="/cases/">Все кейсы <span className="arrow" /></Link>
      </div>
      <div id="work" aria-live="polite">
        <img {...bookImage(item?.image || '/images/ww-book-1/art/' + art, '(max-width: 740px) 89vw, min(46vw, 748px)')} loading="lazy" alt="" />
        <div>
          <div className="eyebrow">{item?.category || source}</div><h3>{item?.title || title}</h3><p>{item?.description || text}</p>
          <div className="stat"><b>{result?.value || metric}</b><span>{result?.label || unit}</span></div>
          <Link className="link" to={locked ? '/cases/' : '/' + link}>{locked ? 'Все кейсы' : action} <span className="arrow" /></Link>
        </div>
      </div>
      <div className="examples">{names.map((name, i) =>
        <button type="button" key={name} aria-pressed={index === i} onClick={() => setIndex(i)}><i>0{i + 1}</i>{tabLabel(i)}</button>
      )}</div>
    </div>
  </section>;
}

function MobileCases({ content, hidden, index, setIndex }: {
  content: Partial<CasesContent>;
  hidden: (path: string) => boolean;
  index: number;
  setIndex: Dispatch<SetStateAction<number>>;
}) {
  const items = projects.map(([art, source, title, text, value, unit, link, action], i) => {
    const item = content.items?.[i];
    const stat = item?.stats?.[bookCaseStatIndex(i)] ?? item?.stats?.[0];
    const locked = hidden('/' + link);
    return {
      image: item?.image || '/images/ww-book-1/art/' + art,
      channel: typographText(item?.category || source),
      heading: typographText(item?.title || title),
      description: typographText(item?.description || text),
      value: typographText(stat?.value || value),
      unit: typographText(stat?.label || unit),
      href: locked ? '/cases/' : '/' + link,
      action: locked ? 'Все кейсы' : action,
    };
  });
  const deck = useRef<HTMLElement>(null);
  const activeLink = useRef<HTMLAnchorElement>(null);
  const refocusLink = useRef(false);
  const move = (offset: number) => setIndex(i => (i + offset + items.length) % items.length);
  useHorizontalSwipe(deck, move, true, true);
  useEffect(() => {
    if (refocusLink.current) activeLink.current?.focus({ preventScroll: true });
    refocusLink.current = false;
  }, [index]);

  return (
    <section ref={deck} className="section mc night" id="cases" aria-labelledby="mc-title" data-index={index}
      onKeyDown={event => {
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        refocusLink.current = event.target === activeLink.current;
        move(event.key === 'ArrowLeft' ? -1 : 1);
      }}>
      <div className="wrap">
        <div className="titleline">
          <h2 id="mc-title">{[content.titlePrefix, content.titleAccent].filter(Boolean).join(' ') || 'Кейсы'}</h2>
          <span className="rule" />
          <Link className="mc-all" to="/cases/">Все кейсы <ArrowUpRight aria-hidden="true" /></Link>
        </div>
        <span className="sr-only" aria-live="polite" aria-atomic="true">
          {index + 1} из {items.length}. {items[index].heading}. {items[index].value} {items[index].unit}
        </span>
        {/* All stories share one grid cell so the tallest one sets the height. */}
        <div className="mc-stage">
          {items.map((item, i) => (
            <article className="mc-page" data-active={i === index} key={i} aria-hidden={i !== index}>
              <div className="mc-print">
                <img className="mc-photo" {...bookImage(item.image, '90vw')} alt="" loading="lazy" draggable={false} />
                <div className="mc-result"><b>{item.value}</b><span>{item.unit}</span></div>
              </div>
              <div className="mc-channel">{item.channel}</div>
              <h3>{item.heading}</h3>
              <p>{item.description}</p>
              <Link ref={i === index ? activeLink : null} className="mc-open" to={item.href} tabIndex={i === index ? 0 : -1}>
                {item.action}<ArrowRight aria-hidden="true" />
              </Link>
            </article>
          ))}
        </div>
        <div className="mc-arrows" role="group" aria-label="Листать кейсы">
          <button type="button" onClick={() => move(-1)} aria-label="Предыдущий кейс"><ArrowLeft aria-hidden="true" /></button>
          <span aria-hidden="true">{String(index + 1).padStart(2, '0')} / {String(items.length).padStart(2, '0')}</span>
          <button type="button" onClick={() => move(1)} aria-label="Следующий кейс"><ArrowRight aria-hidden="true" /></button>
        </div>
      </div>
    </section>
  );
}