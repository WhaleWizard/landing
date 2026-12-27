import { ArrowDown, ArrowUpRight, Clock3, Tag } from 'lucide-react';
import { PlatformMark } from '../brand/PlatformMark';
import type { HeroContent } from '../../types/hero';
import { PaperArt, PaperLink, PaperTitle } from './PaperElements';

const tasks = ['Что исправить', 'Что проверить', 'Как оценить результат'];

export default function ConsultStudioHero({ content }: { content: HeroContent }) {
  return <section id="hero" className="pp pp-consult">
    <div className="pp-stage">
      <div className="pp-copy">
        <div className="pp-channels">{content.badge.split(' / ').map((name,i) => <span key={i}>
          {i < 2 && <PlatformMark platform={i === 0 ? 'meta' : 'ads'} tone="white" size={18} />}
          {name}
        </span>)}</div>
        <PaperTitle content={content} />
        <div className="pp-offer">
          <dl className="pp-fee">
            <div>
              <dt><Tag aria-hidden="true" />Стоимость</dt>
              <dd>{content.stats[0]?.value || '$70'}</dd>
            </div>
            <div>
              <dt><Clock3 aria-hidden="true" />Длительность</dt>
              <dd>{content.stats[0]?.label?.replace(/^встреча\s+/i, '') || '60–90 минут'}</dd>
            </div>
          </dl>
          <div className="pp-links">
            <PaperLink target="contact">{content.primaryButton} <ArrowUpRight /></PaperLink>
          </div>
        </div>
      </div>
      <PaperArt name="lighthouse" height={699} />
      <PaperArt name="lighthouse" height={699} className="pp-whale" />
    </div>
    <div className="pp-map">
      <h2>План на {content.stats[2]?.value || '30 дней'}</h2>
      <ol>
        {tasks.map((label,i) => <li key={label}>
          <img src={'/images/paper/num'+i+'.webp'} alt="" width="100" height="101" loading="lazy" decoding="async" />
          <span>{label}</span>
          {i < tasks.length-1 && <svg viewBox="0 0 110 24" aria-hidden="true"><path d="M2 18C42 23 58 -7 108 7" stroke="currentColor" strokeWidth="2.6" strokeDasharray="8 8" fill="none"/></svg>}
        </li>)}
      </ol>
      <PaperLink className="pp-topic-link" target={/кейс/i.test(content.secondaryButton) ? 'cases' : 'services'}>{content.secondaryButton} <ArrowDown /></PaperLink>
    </div>
  </section>;
}
