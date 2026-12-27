import { paperImages } from '../../../../shared/paper-images.mjs';
import type { ReactNode } from 'react';
import type { HeroContent } from '../../types/hero';
import { heroTitleLinesForDisplay } from '../HeroTitleEffect';
import { usePaperAnchor } from '../../hooks/usePaperAnchor';
import { useLandingVisibility } from '../../hooks/useLandingVisibility';
import { managedBodyStyle, managedTitleStyle } from '../../utils/contentTypography';
// Keep base rules ahead of the two compositions in both SSR and SPA navigation.
import './paper.css';
import './consult-paper.css';
import './reels.css';
import './reading.css';

export function PaperTitle({ content }: { content: HeroContent }) {
  const lines = heroTitleLinesForDisplay(content.titleLines);
  const heading = lines?.length ? lines.filter(line => line.tone !== 'supporting') : [
    { text: content.titlePrefix, tone: 'default' }, { text: content.titleAccent, tone: 'accent' },
  ];
  return <>
    <h1 className="pp-title" style={managedTitleStyle(content.typography)}>
      {heading.map((line,i) => <span key={i} className={line.tone === 'accent' ? 'pp-ink' : undefined}>{line.text}{i < heading.length - 1 ? ' ' : ''}</span>)}
    </h1>
    <div className="pp-description" style={managedBodyStyle(content.typography)}>
      {lines?.filter(line => line.tone === 'supporting').map((line,i) => <p className="pp-support" key={i}>{line.text}</p>)}
      {content.paragraphs.map((paragraph,i) => <p key={i}>{paragraph}</p>)}
    </div>
  </>;
}

export function PaperLink({ target, children, className = 'pp-cta' }: {
  target: 'cases' | 'services' | 'contact' | 'styles';
  children: ReactNode;
  className?: string;
}) {
  const visible = useLandingVisibility();
  const follow = usePaperAnchor();
  if (target !== 'styles' && !visible[target]) return null;
  return <a className={className} href={'#' + target} onClick={follow}>
    {children}
  </a>;
}

export function PaperArt({ name, width = 1586, height, className = 'pp-art' }: {
  name: keyof typeof paperImages; width?: number; height: number; className?: string;
}) {
  const { href, imageSrcSet, imageSizes } = paperImages[name];
  return <img className={className} alt="" width={width} height={height} draggable={false} {...{fetchpriority:'high'}}
    src={href} srcSet={imageSrcSet} sizes={imageSizes} />;
}
