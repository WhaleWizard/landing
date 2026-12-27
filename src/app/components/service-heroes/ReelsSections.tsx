import { ArrowUpRight } from 'lucide-react';
import { managedBodyStyle, managedTitleStyle } from '../../utils/contentTypography';
import type { ServicesContent } from '../Services';
import type { CallToActionContent } from '../CallToAction';
import { usePaperAnchor } from '../../hooks/usePaperAnchor';
import { useLandingVisibility } from '../../hooks/useLandingVisibility';

const illustrations = ['idea', 'image', 'edit'];

export function ReelsSteps({ content }: { content: ServicesContent }) {
  return <section id="services" className="pp pp-steps">
    <h2 style={managedTitleStyle(content.typography)}>{content.titlePrefix} {content.titleAccent}</h2>
    <div>{content.cards.map((card,i) => <details key={i}>
      <summary>
        <img alt="" src={'/images/paper/' + (illustrations[i] || 'idea') + '.webp'} width="220" height="123" loading="lazy" decoding="async" />
        {card.title}
      </summary>
      <p style={managedBodyStyle(content.typography)}>{card.description}</p>
    </details>)}</div>
  </section>;
}

export function ReelsOrder({ content }: { content: CallToActionContent }) {
  const visible = useLandingVisibility();
  const follow = usePaperAnchor();
  return <section className="pp pp-order">
    <h2 style={managedTitleStyle(content.typography)}>{content.title}</h2>
    {visible.contact && <a className="pp-cta" href="#contact" onClick={follow}>{content.button} <ArrowUpRight aria-hidden="true" /></a>}
  </section>;
}
