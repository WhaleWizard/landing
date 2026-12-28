import { useState } from 'react';
import { Link } from 'react-router';
import { useIsPathHiddenInNav } from '../../utils/pageLocks';

import type { CasesContent } from '../Cases';
import { useSiteSection } from '../../hooks/useServiceContent';

const empty: Partial<CasesContent> = {};
const projects = [
 ['concierge.webp','Meta Ads','Как найти клиентов для консьерж-сервиса','Вместе с командой проверяли, какие обращения приводят к заказу. По этим данным меняли аудитории и объявления.','22–29','заявок в неделю','cases/prodvizhenie-premialnogo-konserzh-servisa-klienty-i-trafik-dlya-konserzh-servisa-cherez-targetirovannuyu-reklamu','Читать кейс'],
 ['ecommerce-photo.webp','Google Ads + Meta Ads','Как вернуть покупателя в магазин','В поиске и Shopping находили тех, кто уже выбирал товар. В Meta напоминали о товарах, оставшихся в корзине.','30 000+','покупок','cases/','Другие кейсы'],
 ['infoproduct-photo.webp','Google Ads + Meta Ads','Как набирали учеников на курс','Сравнивали стоимость заявки с оплатами. Так стало видно, какие объявления приводят учеников на платный курс.','до $5','за заявку','online-schools/','Продвижение онлайн-школ']
 ] as const;

const names = ['Консьерж-сервис', 'Интернет-магазин', 'Онлайн-обучение'];

export default function BookCases() {
  const [index, setIndex] = useState(0);
  const [art, source, title, text, metric, unit, link, action] = projects[index];
  const published = useSiteSection('site:home', 'cases', empty);
  const item = published.items?.[index];
  const result = item?.stats?.[index === 2 ? 2 : 1] ?? item?.stats?.[0];
  const hidden = useIsPathHiddenInNav();
  const locked = hidden('/' + link);
  return <section id="cases" className="night section cases">
    <div className="wrap">
      <div className="titleline">
        <h2>{[published.titlePrefix, published.titleAccent].filter(Boolean).join(' ') || 'Кейсы'}</h2><span className="rule" />
        <Link className="link" to="/cases/">Все кейсы <span className="arrow" /></Link>
      </div>
      <div id="work" aria-live="polite">
        <img src={item?.image || '/images/ww-book-1/art/' + art} loading="lazy" alt="" />
        <div>
          <div className="eyebrow">{item?.category || source}</div><h3>{item?.title || title}</h3><p>{item?.description || text}</p>
          <div className="stat"><b>{result?.value || metric}</b><span>{result?.label || unit}</span></div>
          <Link className="link" to={locked ? '/cases/' : '/' + link}>{locked ? 'Все кейсы' : action} <span className="arrow" /></Link>
        </div>
      </div>
      <div className="examples">{names.map((name, i) =>
        <button type="button" key={name} aria-pressed={index === i} onClick={() => setIndex(i)}><i>0{i + 1}</i>{published.items?.[i]?.title || name}</button>
      )}</div>
    </div>
  </section>;
}
