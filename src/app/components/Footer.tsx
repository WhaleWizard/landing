import { memo, useCallback, useEffect, useRef, useState, lazy, Suspense, type ReactNode } from 'react';
import { Clapperboard, GraduationCap, MessageCircle } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router';
import { openCookieSettings, trackContact } from '../consent/consent';
import { withReturnTo } from '../utils/siteNavigation';
import { useIsPathHiddenInNav } from '../utils/pageLocks';
import { useLandingVisibility } from '../hooks/useLandingVisibility';
import { usePaperSection } from '../hooks/usePaperAnchor';
import { preferredScrollBehavior } from '../utils/motionPreference';
import WhaleMark from './brand/WhaleMark';
import { PlatformMark } from './brand/PlatformMark';
import './book/imprint.css';

const PlexusBackdrop = lazy(() => import('./PlexusBackdrop'));

const footerHeadingClass = 'font-semibold mb-1.5 sm:mb-4 flex items-center gap-2';
const footerListClass = 'text-sm font-semibold text-muted-foreground';
// Весь шаг строки входит в ссылку, соседние области не перекрываются.
const footerLinkClass = 'font-semibold hover:text-primary transition-colors inline-flex align-middle items-center min-h-8 sm:min-h-[30px]';
const footerContactLinkClass =
  'flex min-h-11 sm:min-h-0 items-center gap-2 text-sm font-semibold text-muted-foreground hover:text-primary transition-colors group';
const footerLegalLinkClass =
  'inline-flex min-h-8 justify-center sm:min-h-0 sm:h-5 items-center text-[13px] sm:text-sm font-semibold leading-tight hover:text-primary transition-colors relative group';

function FooterServiceLabel({ label, icon }: { label: string; icon: ReactNode }) {
  return (
    <span className="grid grid-cols-[14px_minmax(0,1fr)] items-start gap-2">
      <span className="flex h-5 items-center" aria-hidden="true">
        {icon}
      </span>
      <span>{label}</span>
    </span>
  );
}

function Footer({ book = false }: { book?: boolean }) {
  const navigate = useNavigate();
  const location = useLocation();
  const follow = usePaperSection();
  const currentPath = location.pathname.replace(/\/$/, '');
  const platformTone = currentPath === '/google-ads' ? 'color' : 'white';
  // Ссылки на закрытые страницы из подвала убираются. Юридические ссылки —
  // исключение: их требуют и закон, и модерация рекламных кабинетов, поэтому
  // они остаются на месте, даже если страницу временно закрыли.
  const isHiddenInNav = useIsPathHiddenInNav();
  const visible = useLandingVisibility();
  const footerRef = useRef<HTMLElement>(null);
  // Состояние осталось одно и меняется один раз: «подвал уже показывали».
  // Дальше сеть следит за своей видимостью сама, и прокрутка мимо подвала
  // больше не перерисовывает его.
  const [hasEntered, setHasEntered] = useState(false);
  // Внутренние переходы запоминают страницу-источник: кнопка «Назад»
  // на юридических страницах вернёт именно туда, откуда их открыли.
  const linkState = withReturnTo(location);

  useEffect(() => {
    if (book) return;
    const footer = footerRef.current;
    if (!footer || typeof IntersectionObserver === 'undefined') {
      setHasEntered(true);
      return;
    }

    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      setHasEntered(true);
      observer.disconnect();
    }, { rootMargin: '160px 0px', threshold: 0 });
    observer.observe(footer);
    return () => observer.disconnect();
  }, [book]);

  const scrollToSection = useCallback((id: string) => {
    if (follow) return follow('#' + id);
    const scrollNow = () => {
      const element = document.getElementById(id);
      if (!element) return false;

      const y = element.getBoundingClientRect().top + window.scrollY - 80;

      window.scrollTo({
        top: y,
        behavior: preferredScrollBehavior(),
      });
      return true;
    };

    if (scrollNow()) return;

    if (location.pathname !== '/') {
      // Переход на главную отдаём её собственному разбору хеша — так же, как
      // это делает шапка. Прежний вариант переходил на «/» и один раз пробовал
      // прокрутить через 120 мс: секции главной монтируются лениво и за это
      // время обычно не успевают, поэтому человек по ссылке из подвала попадал
      // на верх главной вместо нужного блока. Хеш решает это надёжно — Home
      // поднимает адресуемую секцию сразу, не дожидаясь прокрутки до неё.
      navigate(`/#${id}`);
    }
  }, [follow, location.pathname, navigate]);

  return (
    <footer ref={footerRef} id={book ? 'footer' : undefined} className={book ? 'book-footer' : 'relative border-t border-border bg-card/30 backdrop-blur-sm overflow-hidden'}>
      {!book && <>
        {/* Background Glow */}
        <div className="absolute top-0 left-1/2 transform -translate-x-1/2 w-[600px] h-48 bg-gradient-radial from-primary/10 via-transparent to-transparent blur-3xl" />
        {/* Top Glow Line */}
        <div className="absolute top-0 left-0 w-full h-px bg-gradient-to-r from-transparent via-primary/30 to-transparent" />
        {/* Плексус-сеть, стягивающаяся к курсору (на тач — блуждает сама) */}
        {/*
          После первого показа сеть остаётся в разметке и сама решает, выдавать
          ли кадры. Раньше выход из подвала размонтировал холст целиком, и
          возврат прокруткой строил всю сеть заново.
        */}
        {hasEntered ? (
          <Suspense fallback={null}>
            <PlexusBackdrop className="absolute inset-0 h-full w-full" />
          </Suspense>
        ) : null}
      </>}

      <div className={book ? 'book-footer-wrap' : 'relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-12'}>
        <div className="grid grid-cols-1 gap-5 mb-5 sm:gap-8 sm:mb-8 sm:grid-cols-2 lg:grid-cols-[1.1fr_minmax(265px,1.25fr)_0.84fr_minmax(208px,1fr)] lg:gap-[clamp(18px,2vw,32px)]">
          
          {/* Brand */}
          <div className={`footer-reveal min-w-0 space-y-1 sm:space-y-4 ${hasEntered ? 'is-visible' : ''}`}>
            <Link to="/" aria-label="Whale Wizard — на главную" className="inline-flex items-center gap-1 hover:opacity-90">
              {book ? <img src="/images/ww-book-1/icons/whale.webp" width={52} height={52} loading="lazy" alt="" /> : <WhaleMark size={52} animated />}
              <p className="text-2xl lg:text-[clamp(18px,1.85vw,24px)] font-bold bg-gradient-to-r from-primary via-accent to-secondary bg-clip-text text-transparent">
                Whale Wizard
              </p>
            </Link>
            <p className="text-pretty text-sm text-muted-foreground">
              Performance-маркетинг в Google&nbsp;Ads и Meta&nbsp;Ads: от настройки аналитики до оптимизации по продажам.
            </p>
          </div>

          {/* Services */}
          {/* Не `services`: этот id занят секцией услуг на главной и на
              лендингах. Подвал есть на каждой странице, поэтому пункт меню
              «Услуги» находил колонку подвала и прокручивал к ней вместо
              перехода на страницу с самими услугами. */}
          <div
            id="footer-services"
            className={`footer-reveal min-w-0 footer-reveal-delay-1 ${hasEntered ? 'is-visible' : ''}`}
          >
            <h2 className={footerHeadingClass}>
              Услуги
              <span aria-hidden="true" className="block h-px flex-1 bg-gradient-to-r from-primary/30 to-transparent max-w-[40px]" />
            </h2>

            <ul className={footerListClass}>
              {!isHiddenInNav('/meta-ads') && (
                <li>
                  <Link to="/meta-ads/" aria-current={currentPath === '/meta-ads' ? 'page' : undefined} state={linkState} className={footerLinkClass}>
                    <FooterServiceLabel label="Meta Ads — Facebook и Instagram" icon={<PlatformMark platform="meta" tone={platformTone} size={14} />} />
                  </Link>
                </li>
              )}
              {!isHiddenInNav('/meta-apps') && (
                <li>
                  <Link to="/meta-apps/" aria-current={currentPath === '/meta-apps' ? 'page' : undefined} state={linkState} className={footerLinkClass}>
                    <FooterServiceLabel label="Продвижение приложений" icon={<PlatformMark platform="appstore" tone={platformTone} size={14} />} />
                  </Link>
                </li>
              )}
              {!isHiddenInNav('/online-schools') && (
                <li>
                  <Link to="/online-schools/" aria-current={currentPath === '/online-schools' ? 'page' : undefined} state={linkState} className={footerLinkClass}>
                    <FooterServiceLabel label="Продвижение онлайн-школ" icon={<GraduationCap size={14} className="text-[#e9edf9]" />} />
                  </Link>
                </li>
              )}
              {!isHiddenInNav('/reels') && (
                <li>
                  <Link to="/reels/" aria-current={currentPath === '/reels' ? 'page' : undefined} state={linkState} className={footerLinkClass}>
                    <FooterServiceLabel label="Создание Reels с ИИ" icon={<Clapperboard size={14} />} />
                  </Link>
                </li>
              )}
              {!isHiddenInNav('/google-ads') && (
                <li>
                  <Link to="/google-ads/" aria-current={currentPath === '/google-ads' ? 'page' : undefined} state={linkState} className={footerLinkClass}>
                    <FooterServiceLabel label="Google Ads" icon={<PlatformMark platform="ads" tone={platformTone} size={14} />} />
                  </Link>
                </li>
              )}
              {!isHiddenInNav('/consult') && (
                <li>
                  <Link to="/consult/" aria-current={currentPath === '/consult' ? 'page' : undefined} state={linkState} className={footerLinkClass}>
                    <FooterServiceLabel label="Консультация" icon={<MessageCircle size={14} className="text-[#e9edf9]" />} />
                  </Link>
                </li>
              )}
            </ul>
          </div>

          {/* Company */}
          <div className={`footer-reveal min-w-0 footer-reveal-delay-2 ${hasEntered ? 'is-visible' : ''}`}>
            <h2 className={footerHeadingClass}>
              Разделы
              <span aria-hidden="true" className="block h-px flex-1 bg-gradient-to-r from-primary/30 to-transparent max-w-[40px]" />
            </h2>

            <ul className={`${footerListClass} grid grid-cols-[.9fr_1.1fr] gap-x-2 sm:block`}>
              {visible.about && <li>
                <button
                  type="button"
                  onClick={() => scrollToSection('about')}
                  className={footerLinkClass}
                >
                  Отзывы
                </button>
              </li>}

              {!isHiddenInNav('/blog') && (
                <li>
                  <Link to="/blog/" state={linkState} className={footerLinkClass}>
                    Блог
                  </Link>
                </li>
              )}
              {!isHiddenInNav('/cases') && (
                <li>
                  <Link to="/cases/" state={linkState} className={footerLinkClass}>
                    Все кейсы
                  </Link>
                </li>
              )}

              {!isHiddenInNav('/faq') && (
                <li>
                  <Link to="/faq/" state={linkState} className={footerLinkClass}>
                    FAQ
                  </Link>
                </li>
              )}

              {!isHiddenInNav('/marketing-glossary') && (
                <li>
                  <Link to="/marketing-glossary/" state={linkState} className={footerLinkClass}>
                    Словарь метрик
                  </Link>
                </li>
              )}

              {!isHiddenInNav('/calculator') && (
                <li>
                  <Link to="/calculator/" state={linkState} className={footerLinkClass}>
                    <span>Калькулятор<span className="max-[420px]:sr-only"> бюджета</span></span>
                  </Link>
                </li>
              )}

              {visible.contact && <li>
                <button
                  type="button"
                  onClick={() => scrollToSection('contact')}
                  className={footerLinkClass}
                >
                  Контакты
                </button>
              </li>}
              {!isHiddenInNav('/about') && (
                <li>
                  <Link to="/about/" state={linkState} className={footerLinkClass}>
                    Обо мне
                  </Link>
                </li>
              )}
            </ul>
          </div>

          {/* Contact */}
          <div className={`footer-reveal min-w-0 footer-reveal-delay-3 ${hasEntered ? 'is-visible' : ''}`}>
            <h2 className={footerHeadingClass}>
              Контакты
              <span aria-hidden="true" className="block h-px flex-1 bg-gradient-to-r from-primary/30 to-transparent max-w-[40px]" />
            </h2>

            <ul className="grid grid-cols-[.9fr_1.1fr] gap-x-2 sm:block sm:space-y-3">
              <li className="col-span-2">
                <a
                  href="mailto:white@whalewzrd.com"
                  onClick={() => trackContact('email', 'footer')}
                  className={`${footerContactLinkClass} min-w-0`}
                >
                  <span aria-hidden="true" className="w-8 h-8 rounded-lg bg-primary/10 border border-primary/20 flex items-center justify-center group-hover:bg-primary/20 transition-colors">
                    <PlatformMark platform="gmail" tone={platformTone} size={15} />
                  </span>
                  <span className="min-w-0 break-words [overflow-wrap:anywhere]">white@whalewzrd.com</span>
                </a>
              </li>

              <li>
                <a
                  href="https://t.me/white_rsh"
                  onClick={() => trackContact('telegram', 'footer')}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={footerContactLinkClass}
                >
                  <span aria-hidden="true" className="w-8 h-8 rounded-lg bg-accent/10 border border-accent/20 flex items-center justify-center group-hover:bg-accent/20 transition-colors">
                    <PlatformMark platform="telegram" tone={platformTone} size={16} />
                  </span>
                  Telegram
                </a>
              </li>
              <li><a href="https://instagram.com/whalewzrd" target="_blank" rel="noopener noreferrer" onClick={() => trackContact('social', 'footer', {platform: 'instagram'})} className={footerContactLinkClass}>
                <span aria-hidden="true" className="w-8 h-8 rounded-lg bg-accent/10 border border-accent/20 flex items-center justify-center"><PlatformMark platform="instagram" tone={platformTone} size={16} /></span>
                Instagram
              </a></li>
            </ul>
          </div>
        </div>

        {/* Bottom */}
        <div className={`footer-reveal footer-reveal-fade footer-reveal-delay-4 pt-4 sm:pt-8 border-t border-border/50 ${hasEntered ? 'is-visible' : ''}`}>
          <div className="flex flex-col md:flex-row justify-between items-center gap-1.5 sm:gap-4 text-sm text-muted-foreground">
            <p className="flex flex-wrap items-center justify-center gap-2 text-[13px] sm:text-sm md:justify-start">
              <span className="whitespace-nowrap">© 2026 WhaleWzrd. Все права защищены.</span>
              <span className="hidden md:inline">|</span>
              <span className="hidden sm:inline whitespace-nowrap text-xs">Google Ads · Meta Ads</span>
            </p>

            <div className="grid grid-cols-[auto_auto] gap-x-4 sm:flex sm:flex-wrap items-center sm:gap-x-6 sm:gap-y-2 justify-center md:justify-end leading-none">
              <Link to="/privacy-policy/" state={linkState} className={footerLegalLinkClass}>
                <span className="sm:hidden">Конфиденциальность</span>
                <span className="hidden sm:inline">Политика конфиденциальности и ПД</span>
                <span aria-hidden="true" className="block absolute bottom-0 left-0 w-0 h-px bg-primary group-hover:w-full transition-all duration-300" />
              </Link>
              <Link to="/offer/" state={linkState} className={footerLegalLinkClass}>
                <span>Публичная оферта</span>
                <span aria-hidden="true" className="block absolute bottom-0 left-0 w-0 h-px bg-primary group-hover:w-full transition-all duration-300" />
              </Link>
              <Link to="/cookie-policy/" state={linkState} className={footerLegalLinkClass}>
                <span>Политика Cookie</span>
                <span aria-hidden="true" className="block absolute bottom-0 left-0 w-0 h-px bg-primary group-hover:w-full transition-all duration-300" />
              </Link>
              {!isHiddenInNav('/faq') && (
                <Link to="/faq/" state={linkState} className={`${footerLegalLinkClass} max-sm:hidden`}>
                  <span>FAQ</span>
                  <span aria-hidden="true" className="block absolute bottom-0 left-0 w-0 h-px bg-primary group-hover:w-full transition-all duration-300" />
                </Link>
              )}
              <button
                type="button"
                onClick={openCookieSettings}
                className={`${footerLegalLinkClass} text-muted-foreground text-left bg-transparent border-0 p-0 m-0 appearance-none cursor-pointer`}
              >
                <span>Настройки Cookie</span>
                <span aria-hidden="true" className="block absolute bottom-0 left-0 w-0 h-px bg-primary group-hover:w-full transition-all duration-300" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
}

export default memo(Footer);
