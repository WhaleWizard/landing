import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { Pause, Play } from 'lucide-react';
import { useReducedMotion } from 'motion/react';
import { useArticles } from '../../context/ArticlesContext';
import { useHorizontalSwipe } from '../../hooks/useHorizontalSwipe';
import { hasCustomCover } from '../../utils/articleCover';
import { articleImageAttributes } from '../../utils/articleImages';
import { selectHomeArticles } from '../../utils/homeArticles';
import { withReturnTo } from '../../utils/siteNavigation';
import { typographText } from '../../utils/typography';
import { ImageWithFallback } from '../figma/ImageWithFallback';

const fallback = '/images/ww-book-1/images/home-paper/blog-editorial-coast.webp';
const sizes = '(max-width: 740px) 89vw, (max-width: 960px) 38vw, min(35vw, 552px)';
const pad = (n: number) => String(n).padStart(2, '0');

export default function BookBlog() {
  const { articles } = useArticles();
  const location = useLocation();
  const items = selectHomeArticles(articles);
  const count = items.length;
  const [position, setPosition] = useState(0);
  const index = count ? position % count : 0;
  const article = items[index];
  const deck = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [touching, setTouching] = useState(false);
  const reduced = useReducedMotion();
  const [automatic, setAutomatic] = useState<boolean | null>(null);
  const autoplay = automatic ?? !reduced;
  const rotating = count > 1 && autoplay && visible && !hovered && !touching;

  function move(direction: number) {
    // After deliberate navigation, let the reader choose when to resume.
    setAutomatic(false);
    setPosition(i => (i + direction + count) % count);
  }
  useHorizontalSwipe(deck, move, count > 1, true);

  useEffect(() => {
    const element = deck.current;
    if (!element || count < 2) return;
    let inView = typeof IntersectionObserver === 'undefined';
    const sync = () => setVisible(inView && !document.hidden);
    const observer = inView ? null : new IntersectionObserver(([entry]) => {
      inView = entry.intersectionRatio >= 0.35;
      sync();
    }, { threshold: 0.35 });
    observer?.observe(element);
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', sync);
    };
  }, [count]);

  useEffect(() => {
    if (!rotating) return;
    const timer = window.setTimeout(() => setPosition(i => (i + 1) % count), 3000);
    return () => window.clearTimeout(timer);
  }, [rotating, count, article?.slug]);

  // Reuse the next image as the active one. Keep the other covers off the network.
  const covers = article ? [article] : [];
  if (visible && count > 1) covers.push(items[(index + 1) % count]);

  return (
    <section className="light section lw-blog" id="blog" aria-labelledby="lw-blog-title">
      <div className="wrap">
        <div className="lw-heading">
          <h2 id="lw-blog-title">Блог</h2>
          <span className="rule" aria-hidden="true" />
          <Link className="button lw-all" to="/blog/" state={withReturnTo(location)}>
            Все статьи <span className="arrow" aria-hidden="true" />
          </Link>
        </div>
        {article && <div className="lw-deck" ref={deck}
          onTouchStart={() => setTouching(true)}
          onTouchEnd={() => setTouching(false)}
          onTouchCancel={() => setTouching(false)}
          onKeyDown={event => {
            if (count < 2 || event.altKey || event.ctrlKey || event.metaKey) return;
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            event.preventDefault();
            move(event.key === 'ArrowLeft' ? -1 : 1);
          }}>
          <Link className="lw-story" to={'/blog/' + article.slug} state={withReturnTo(location)}
            onFocus={() => setAutomatic(false)}
            onPointerEnter={event => { if (event.pointerType === 'mouse') setHovered(true); }}
            onPointerLeave={() => setHovered(false)}
            aria-label={'Читать статью «' + article.title + '»'}>
            <div className="lw-frame">
              {covers.map((item, i) => <ImageWithFallback key={item.slug}
                {...articleImageAttributes(hasCustomCover(item.image) ? item.image : fallback, sizes)}
                fallback={fallback} alt="" draggable={false} loading={i ? 'eager' : 'lazy'}
                aria-hidden={i !== 0} />)}
            </div>
            <div className="lw-copy" key={article.slug}>
              <h3>{typographText(article.title)}</h3>
              <p>{typographText(article.description || article.seoDescription || article.summary || '')}</p>
              <span className="lw-read">Читать <span className="arrow" aria-hidden="true" /></span>
            </div>
          </Link>
          {count > 1 && <div className="lw-pager" role="group" aria-label="Листать статьи">
            <button className="lw-prev" type="button" onClick={() => move(-1)} aria-label="Предыдущая статья">
              <span className="arrow" aria-hidden="true" />
            </button>
            <span className="lw-count" aria-live={autoplay ? 'off' : 'polite'} aria-atomic="true">
              <span aria-hidden="true">{pad(index + 1)} / {pad(count)}</span>
              <span className="sr-only">{index + 1} из {count}. {article.title}</span>
            </span>
            <button className="lw-next" type="button" onClick={() => move(1)} aria-label="Следующая статья">
              <span className="arrow" aria-hidden="true" />
            </button>
            <button className="lw-play" type="button" onClick={() => setAutomatic(!autoplay)}
              aria-label={autoplay ? 'Приостановить автолистание' : 'Включить автолистание'}>
              {autoplay ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
            </button>
          </div>}
        </div>}
      </div>
    </section>
  );
}
