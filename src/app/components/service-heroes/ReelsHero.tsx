import { useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ArrowUpRight, CirclePlay, Play, X } from 'lucide-react';
import type { HeroContent } from '../../types/hero';
import { PaperArt, PaperLink, PaperTitle } from './PaperElements';
import { useLandingVisibility } from '../../hooks/useLandingVisibility';
import { useLocation, useNavigate } from 'react-router';

const styles = [
  { key: 'cinema', name: 'Кино', description: 'Контрастный свет и дождь в ночном городе. Для историй, где важно настроение.' },
  { key: 'collage', name: 'Коллаж', description: 'Чёрно-белый портрет и цветные слои рваной бумаги. Для личного блога и модных подборок.' },
  { key: 'shop', name: 'Витрина', description: 'Общий план и детали товара в мягком свете. Для коллекций и новинок.' },
  { key: 'type', name: 'Графика', description: 'Объёмные буквы и движущиеся блики. Для заставок, анонсов и фирменных титров.' },
];
const wrap = (index: number) => (index + styles.length) % styles.length;

export default function ReelsHero({ content, onSelect }: { content: HeroContent; onSelect?: (name: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const [first,setFirst] = useState(0);
  const [current,setCurrent] = useState<number | null>(null);
  const { contact } = useLandingVisibility();
  const location = useLocation();
  const navigate = useNavigate();
  const clip = current === null ? null : styles[current];
  function play(index: number, source?: HTMLButtonElement) {
    if (source) opener.current = source;
    setCurrent(wrap(index));
    if (!dialog.current?.open) dialog.current?.showModal();
  }
  return <section id="hero" className="pp pp-reels">
    <div className="pp-stage">
      <div className="pp-copy">
        {content.badge && <div className="pp-channels">{content.badge}</div>}
        <PaperTitle content={content} />
        <div className="pp-links">
          <PaperLink target="contact">{content.primaryButton}<ArrowUpRight /></PaperLink>
          <PaperLink target="styles" className="pp-alt"><CirclePlay aria-hidden="true" />{content.secondaryButton}</PaperLink>
        </div>
      </div>
      <PaperArt name="frames" width={1024} height={615} />
      <button type="button" className="pp-open" aria-label="Смотреть примеры стилей Reels" onClick={event => play(first, event.currentTarget)} />
    </div>
    <div className="pp-show" id="styles">
      <div className="pp-show-head">
        <h2>Выберите стиль</h2>
        <button type="button" onClick={() => setFirst(wrap(first-1))} aria-label="Предыдущий стиль"><ArrowLeft /></button>
        <button type="button" onClick={() => setFirst(wrap(first+1))} aria-label="Следующий стиль"><ArrowRight /></button>
      </div>
      <div className="pp-posters" id="examples" aria-live="polite">
        {styles.map((_,i) => {
          const index = wrap(first+i);
          const style = styles[index];
          return <button type="button" key={style.key} aria-label={'Смотреть пример. ' + style.name} onClick={event => play(index, event.currentTarget)}>
            <img alt="" decoding="async" loading="lazy" src={'/images/paper/' + style.key + '.webp'} /><Play aria-hidden="true" fill="currentColor" />
            <strong>{style.name}</strong>
          </button>;
        })}
      </div>
    </div>
    <dialog ref={dialog} className="pp-player" aria-label="Демонстрация стиля" onClose={() => {
      if (dialog.current?.open) return;
      setCurrent(null);
      opener.current?.focus({ preventScroll: true });
      opener.current = null;
    }}
      onClick={e => { if(e.target === dialog.current) dialog.current.close(); }}
      onKeyDown={e => {
        if (current === null || e.target instanceof HTMLVideoElement) return;
        if(e.key === 'ArrowRight') play(current+1);
        if(e.key === 'ArrowLeft') play(current-1);
      }}>
      <div>
        <button type="button" className="pp-close" aria-label="Закрыть пример" onClick={() => dialog.current?.close()}><X /></button>
        {clip && current !== null && <>
          <video key={clip.key} src={'/images/paper/' + clip.key + '.mp4'} aria-label={'Эскиз без звука. ' + clip.name} autoPlay controls muted playsInline />
          <div>
            <small>Эскиз стиля · без звука</small>
            <h3>{clip.name}</h3>
            <p>{clip.description}</p>
            <div className="pp-show-head">
              <button type="button" aria-label="Предыдущее видео" onClick={() => play(current-1)}><ArrowLeft /></button>
              <button type="button" aria-label="Следующее видео" onClick={() => play(current+1)}><ArrowRight /></button>
            </div>
            {contact && <button type="button" className="pp-cta" onClick={() => {
              onSelect?.(clip.name);
              opener.current = null;
              dialog.current?.close();
              navigate({ pathname:location.pathname, search:location.search, hash:'#contact' }, { state:location.state });
            }}>Выбрать стиль <ArrowUpRight /></button>}
          </div>
        </>}
      </div>
    </dialog>
  </section>;
}
