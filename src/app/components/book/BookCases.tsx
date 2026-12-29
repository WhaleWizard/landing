import { bookImage } from './bookImage';
import { useState } from 'react';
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
