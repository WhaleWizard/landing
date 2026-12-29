import { useRef, useState } from 'react';
import { defaultTestimonialsContent, defaultTestimonialsStats, testimonialsData } from '../Testimonials';
import { useSiteSection } from '../../hooks/useServiceContent';

const defaults = { ...defaultTestimonialsContent, stats: defaultTestimonialsStats };

export default function BookReviews() {
  const { items, badge, stats, titlePrefix, titleAccent } = useSiteSection('site:home', 'testimonials', defaults);
  const quotes = items?.length ? items : testimonialsData;
  const [index, setIndex] = useState(0);
  const current = index % quotes.length;
  const start = useRef<{ x: number; y: number } | null>(null);
  const change = (delta: number) => setIndex(i => (i + delta + quotes.length) % quotes.length);

  return <section className="night reviews" id="about" aria-label={badge}>
    <div className="wrap">
      <div className="review-layout">
        <div>
          <p className="eyebrow">{badge}</p>
          <h2>{titlePrefix} <em>{titleAccent}</em></h2>
          <div className="flip">
            <button type="button" onClick={() => change(-1)} aria-label="Предыдущий отзыв"><span className="arrow" /></button>
            <button type="button" onClick={() => change(1)} aria-label="Следующий отзыв"><span className="arrow" /></button>
          </div>
        </div>
        <div className="quotations" aria-live="polite" aria-atomic="true"
          onTouchStart={e => {
            const t = e.touches[0];
            start.current = e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null;
          }}
          onTouchCancel={() => { start.current = null; }}
          onTouchEnd={e => {
            const from = start.current;
            start.current = null;
            if (!from || e.touches.length) return;
            const t = e.changedTouches[0];
            const dx = t.clientX - from.x;
            if (Math.abs(dx) > Math.max(42, Math.abs(t.clientY - from.y) * 1.35)) change(dx < 0 ? 1 : -1);
          }}>
          {quotes.map((quote, i) =>
            <figure key={i} data-sheet={i % 5 + 1} aria-hidden={i !== current}>
              <blockquote>«{quote.text}»</blockquote>
              <figcaption>{quote.name} · {[quote.company, quote.position].filter(Boolean).join(', ')}</figcaption>
            </figure>)}
        </div>
      </div>
      <dl>{stats.map(({ label, value }, i) => <div key={i}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    </div>
  </section>;
}
