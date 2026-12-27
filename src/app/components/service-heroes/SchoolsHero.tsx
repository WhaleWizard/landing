import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { PlatformMark } from '../brand/PlatformMark';
import { useLandingVisibility } from '../../hooks/useLandingVisibility';
import type { HeroContent } from '../../types/hero';
import { PaperTitle, PaperLink, PaperArt } from './PaperElements';

const channels = ['meta','instagram','facebook'] as const;
export default function SchoolsHero({ content }: { content: HeroContent }) {
  const { services } = useLandingVisibility();
  return <section id="hero" className="pp pp-school">
    <div className="pp-stage">
      <div className="pp-copy">
        <div className="pp-channels">
          {content.badge.split(' / ').map((label,i) => <span key={i}>
            {channels[i] && <PlatformMark tone="white" platform={channels[i]} />}
            <span className={i > 0 && channels[i] === label.toLowerCase() ? 'sr-only' : undefined}>{label}</span>
          </span>)}
        </div>
        <PaperTitle content={content}/>
        <div className="pp-links">
          <PaperLink target="contact">{content.primaryButton}<ArrowRight /></PaperLink>
          <PaperLink className="pp-alt" target="cases">{content.secondaryButton}<ArrowUpRight /></PaperLink>
        </div>
      </div>
      <PaperArt name="book" height={860} />
    </div>
    {services && <div className="pp-intro">
      <h2>Как я работаю</h2>
      <ol><li>Реклама</li><li>Вебинар</li><li>Оплата</li></ol>
    </div>}
  </section>;
}
