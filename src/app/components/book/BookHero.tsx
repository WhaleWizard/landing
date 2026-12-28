import { BookAnchor } from './BookAnchor';
import { Fragment, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useSiteSection } from '../../hooks/useServiceContent';
import { useIsPathHiddenInNav } from '../../utils/pageLocks';
import type { HeroTitleLine } from '../HeroTitleEffect';
import { coverCopy } from './coverCopy';

export function BookHero({ contact, cases, services }: { contact: boolean; cases: boolean; services: boolean }) {
  const [open, setOpen] = useState(false);
  const mast = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const hidden = useIsPathHiddenInNav();
  const hero = useSiteSection('site:home', 'hero', coverCopy);
  const lines: HeroTitleLine[] = hero.titleLines?.filter(line => line.text?.trim()) ?? [];
  const headings = lines.filter(line => line.tone !== 'supporting');
  const title = headings.length ? headings : lines.length ? lines.slice(0, 1) :
    [{ text: hero.titlePrefix }, { text: hero.titleAccent, tone: 'accent' }];
  const notes = lines.filter(line => line.tone === 'supporting' && !title.includes(line)).map(line => line.text);
  const description = [...notes, ...hero.paragraphs].filter(Boolean);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => { if (!mast.current?.contains(e.target as Node)) setOpen(false); };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      toggle.current?.focus({ preventScroll: true });
    };
    document.addEventListener('keydown', escape);
    document.addEventListener('pointerdown', close);
    document.addEventListener('focusin', close);
    return () => {
      document.removeEventListener('keydown', escape);
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('focusin', close);
    };
  }, [open]);
  return (
    <section className="cover" id="hero">
      <div className="book" id="home">
        <img className="book-art" src="/images/ww-book-1/images/home-paper/hero-desktop.webp" width="1920" height="1080"
          srcSet="/images/ww-book-1/images/home-paper/hero-desktop-960.webp 960w, /images/ww-book-1/images/home-paper/hero-desktop-1600.webp 1600w, /images/ww-book-1/images/home-paper/hero-desktop.webp 1920w"
          sizes="100vw" fetchpriority="high" alt="Разворот книги с горбатым китом, на спине которого сияют созвездия" />
        <header className="mast" ref={mast}>
          <BookAnchor className="brand" href="#home" onClick={() => setOpen(false)}>Whale Wizard</BookAnchor>
          <button type="button" className="hamb" ref={toggle} aria-controls="menu" aria-expanded={open}
            aria-label={open ? 'Закрыть меню' : 'Меню'} onClick={() => setOpen(!open)}><i /><i /></button>
          <nav id="menu" aria-label="Основное меню" className={open ? 'open' : undefined} onClick={() => setOpen(false)}>
            {services && <BookAnchor href="#services">Услуги</BookAnchor>}
            {cases && <BookAnchor href="#cases">{hero.secondaryButton}</BookAnchor>}
            {!hidden('/blog') && <BookAnchor href="#blog">Блог</BookAnchor>}
            {!hidden('/faq') && <Link to="/faq/">FAQ</Link>}
            {contact && <BookAnchor className="hand" href="#contact">{hero.primaryButton} <span className="arrow" /></BookAnchor>}
          </nav>
        </header>
        <div className="imprint centered">
          <h1>{title.map((line, i) => <Fragment key={i}>
            {i > 0 && <> <br /></>}{line.tone === 'accent' ? <em>{line.text}</em> : line.text}
          </Fragment>)}</h1>
          <p>{description.map((line, i) => <Fragment key={i}>{i > 0 && <br />}{line}</Fragment>)}</p>
        </div>
        {services && <BookAnchor className="read" href="#services"><b aria-hidden="true">↓</b> К услугам</BookAnchor>}
        <div className="folio" aria-hidden="true">I <i /> XIII</div>
      </div>
    </section>
  );
}
