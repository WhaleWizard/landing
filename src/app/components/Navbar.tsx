import ClientOnly from './ClientOnly';
import { useState, useEffect, useCallback, useRef, memo, type ComponentType } from 'react';
import {
  Menu,
  X,
  Layers,
  ChartSpline,
  BookOpenText,
  MessageSquareQuote,
  CircleHelp,
  SlidersHorizontal,
  ArrowUpRight,
  ArrowRight,
  ChevronRight,
} from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router';
import { Button } from './ui/button';
import BrandLogo from './brand/BrandLogo';
import { TelegramPlaneIcon } from './brand/PlatformMark';
import { useIsPathHiddenInNav } from '../utils/pageLocks';
import { withReturnTo } from '../utils/siteNavigation';
import { preferredScrollBehavior } from '../utils/motionPreference';
import { useDialogFocus, useDialogScrollLock } from './hooks/useDialogFocus';
import { useLandingVisibility } from '../hooks/useLandingVisibility';

type NavbarVariant = 'home' | 'service' | 'content';

type NavIconComponent = ComponentType<{ className?: string; strokeWidth?: number | string }>;

const TelegramMenuIcon: NavIconComponent = ({ className }) => (
  <TelegramPlaneIcon size={19} className={className} />
);

const NAV_ICONS: Record<string, NavIconComponent> = {
  'Темы': Layers,
  'Как проходит': ChartSpline,
  'Обо мне': MessageSquareQuote,
  'Примеры': BookOpenText,
  'Стили': Layers,
  'Как работаю': ChartSpline,
  'Услуги': Layers,
  'Кейсы': ChartSpline,
  'Все кейсы': ChartSpline,
  'Блог': BookOpenText,
  'Отзывы': MessageSquareQuote,
  'О нас': MessageSquareQuote,
  'FAQ': CircleHelp,
  'Контакты': TelegramMenuIcon,
  'Калькулятор': SlidersHorizontal,
};

function getNavItemSubtitle(label: string, variant: NavbarVariant): string {
  switch (label) {
    case 'Темы': return 'Вопросы для разбора';
    case 'Как проходит': return 'От запроса до плана';
    case 'Обо мне': return 'Опыт и подход';
    case 'Примеры': return 'Посмотреть видеоэскизы';
    case 'Стили': return 'Четыре варианта оформления';
    case 'Как работаю': return 'От идеи до монтажа';
    case 'Услуги':
      if (variant === 'service') return 'Что входит в работу';
      if (variant === 'content') return 'На главную';
      return 'Meta · Google · Apps';
    case 'Кейсы':
      return 'Бюджет, CPL, ROMI';
    case 'Все кейсы':
      return 'Полные разборы';
    case 'Блог':
      return 'Разборы механик';
    case 'Отзывы':
      return 'Оценка клиентов';
    case 'О нас':
      return 'О специалисте';
    case 'FAQ':
      return 'Частые вопросы';
    case 'Контакты':
      return 'Telegram и почта';
    case 'Калькулятор':
      return 'Расчёт бюджета и прогноза';
    default:
      return '';
  }
}

interface NavbarProps {
  paper?: 'reels' | 'consult' | 'online-schools';
  variant?: NavbarVariant;
  /**
   * Страница, которой принадлежат якорные пункты меню, и куда ведёт логотип.
   * По умолчанию главная. Странице благодарности это нужно, чтобы вернуть
   * человека на тот лендинг, с которого он отправил заявку, а не выбросить
   * его на главную, которую он, может быть, вообще не видел.
   */
  sectionsPath?: string;
}

type NavItem = {
  label: string;
  anchor?: keyof ReturnType<typeof useLandingVisibility>;
  action: () => void;
  preloadRoute?: string;
  /** Куда ведёт пункт. Ссылка на закрытую страницу из меню убирается. */
  routePath?: string;
  /**
   * Полный адрес перехода. Пункты меню, ведущие на другую страницу, рисуются
   * настоящей ссылкой, а не кнопкой: у кнопки нет адреса, поэтому её не видит
   * поисковик, её нельзя открыть в новой вкладке и нельзя скопировать. Пункты,
   * которые прокручивают текущую страницу к блоку, остаются кнопками — им
   * адрес не нужен.
   */
  href?: string;
};

function Navbar({ paper, variant = 'home', sectionsPath = '/' }: NavbarProps) {
  const [isScrolled, setIsScrolled] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  // Тап по кнопке меню, сделанный до запуска приложения, запомнил стартовый
  // скрипт страницы (DA-26): меню открывается после гидратации, а не теряет
  // первое нажатие. Начальное состояние остаётся закрытым — как в HTML сборки.
  useEffect(() => {
    const early = window as Window & { __wwEarlyMenu?: boolean; __wwMenuReady?: boolean };
    // С этого момента меню обслуживает React: стартовый скрипт больше не
    // перехватывает нажатия.
    early.__wwMenuReady = true;
    if (!early.__wwEarlyMenu) return;
    delete early.__wwEarlyMenu;
    setIsMobileMenuOpen(true);
  }, []);
  const mobileMenuRef = useDialogFocus<HTMLDivElement>(isMobileMenuOpen, () => setIsMobileMenuOpen(false));
  const navigate = useNavigate();
  const location = useLocation();
  /** Отложенная попытка доскроллить до ещё не смонтированной секции. */
  const pendingScrollRef = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(pendingScrollRef.current), []);

  const isContentItemActive = useCallback((label: string) => variant === 'content' && (
    (label === 'Кейсы' && location.pathname.startsWith('/cases'))
    || (label === 'Блог' && location.pathname.startsWith('/blog'))
    || (label === 'FAQ' && location.pathname.startsWith('/faq'))
  ), [location.pathname, variant]);

  // Шапке нужен один бит: проскроллили мы больше 20px или нет. Раньше сюда
  // заходил React на КАЖДОЕ событие прокрутки; теперь событие лишь ставит
  // задачу на ближайший кадр, а состояние трогается только когда бит реально
  // сменился. Внешне ничего не меняется.
  useEffect(() => {
    let frame = 0;
    const read = () => {
      frame = 0;
      const next = window.scrollY > 20;
      setIsScrolled((current) => (current === next ? current : next));
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(read);
    };

    read();
    window.addEventListener('scroll', schedule, { passive: true });
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule);
    };
  }, []);

  useDialogScrollLock(isMobileMenuOpen);

  useEffect(() => {
    if (!isMobileMenuOpen) return;

    const desktopBreakpoint = window.matchMedia('(min-width: 1024px)');
    const handleBreakpointChange = (event: MediaQueryListEvent) => {
      if (event.matches) {
        setIsMobileMenuOpen(false);
      }
    };

    desktopBreakpoint.addEventListener('change', handleBreakpointChange);
    return () => {
      desktopBreakpoint.removeEventListener('change', handleBreakpointChange);
    };
  }, [isMobileMenuOpen]);

  const scrollToSection = useCallback((id: string) => {
    const scrollNow = () => {
      const element = document.getElementById(id);
      if (!element) return false;
      const masthead = element.closest('main[data-paper]')?.querySelector('.ww-public-navbar');
      const yOffset = masthead ? -masthead.getBoundingClientRect().height - 8 : -80;
      const y = element.getBoundingClientRect().top + window.scrollY + yOffset;
      window.scrollTo({ top: y, behavior: preferredScrollBehavior() });
      return true;
    };

    // Секция монтируется лениво, поэтому её ждут до секунды. Ожидание нужно
    // отменять при следующем нажатии и при уходе со страницы: иначе оставшаяся
    // попытка искала элемент уже на другой странице. Со страницы услуги в меню
    // есть пункт «Услуги», и такая же секция есть на главной — забытая попытка
    // прокручивала главную к чужому якорю через секунду после перехода.
    window.clearTimeout(pendingScrollRef.current);

    const scrollWhenReady = (attempt = 0) => {
      if (scrollNow()) return;
      if (attempt >= 12) return;
      pendingScrollRef.current = window.setTimeout(() => {
        scrollWhenReady(attempt + 1);
      }, 80);
    };

    const performNavigation = () => {
      // The router waits for deferred predecessors to mount before aligning
      // the target. Their skeleton heights may change during a long jump.
      if (variant === 'service' && paper &&
          ['contact','services','cases','about','process','examples','styles'].includes(id)) {
        navigate({ pathname: location.pathname, search: location.search, hash: '#' + id }, { state: location.state });
        return;
      }
      if (scrollNow()) return;

      if (variant === 'service') {
        scrollWhenReady();
        return;
      }

      if (location.pathname !== sectionsPath) {
        // Переход на другую страницу отдаём её собственному разбору хеша.
        // Секции и на главной, и на лендингах монтируются лениво: нужная
        // поднимается сразу, а кадр выравнивается по ней, пока достраиваются
        // соседние блоки. Своя прокрутка отсюда цеплялась за пустую заготовку,
        // после чего секция уезжала вниз и человек оказывался мимо неё.
        navigate(`${sectionsPath}#${id}`);
        return;
      }

      scrollWhenReady();
    };

    if (isMobileMenuOpen) {
      setIsMobileMenuOpen(false);
      // Эффект блокировки должен сначала вернуть body и прежний scrollY;
      // иначе window.scrollTo внутри scrollNow вызывается на fixed-документе
      // и визуально ничего не делает.
      pendingScrollRef.current = window.setTimeout(performNavigation, 0);
      return;
    }

    performNavigation();
  }, [isMobileMenuOpen, location.pathname, location.search, location.state, navigate, paper, sectionsPath, variant]);

  // Логотип на контентных страницах ведёт не всегда на главную: со страницы
  // благодарности — назад на лендинг, с которого пришла заявка.
  const logoLeadsHome = variant === 'content' || Boolean(paper);
  const homeLabel = sectionsPath === '/'
    ? 'Whale Wizard — на главную'
    : 'Whale Wizard — вернуться на страницу, с которой вы пришли';

  const isHiddenInNav = useIsPathHiddenInNav();
  const visible = useLandingVisibility();
  const allNavItems: NavItem[] = paper === 'reels' ? [
    { label: 'Примеры', action: () => scrollToSection('examples') },
    { label: 'Стили', action: () => scrollToSection('styles') },
    { label: 'Как работаю', anchor: 'services', action: () => scrollToSection('services') },
  ] : paper === 'consult' ? [
    { label: 'Темы', anchor: 'services', action: () => scrollToSection('services') },
    { label: 'Как проходит', anchor: 'services', action: () => scrollToSection('process') },
    { label: 'Обо мне', href: '/about/', routePath: '/about', preloadRoute: '/about', action: () => { navigate('/about/', { state: withReturnTo(location) }); setIsMobileMenuOpen(false); } },
  ] : variant === 'service'
    ? [
      { label: 'Услуги', anchor: 'services', action: () => scrollToSection('services') },
      { label: 'Кейсы', anchor: 'cases', action: () => scrollToSection('cases') },
      { label: 'Отзывы', anchor: 'about', action: () => scrollToSection('about') },
      // Со страниц услуг раньше не было выхода в контентные разделы:
      // все пункты вели на якоря внутри той же страницы.
      { label: 'Все кейсы', href: '/cases/', action: () => { navigate('/cases/', { state: withReturnTo(location) }); setIsMobileMenuOpen(false); }, preloadRoute: '/cases', routePath: '/cases' },
      { label: 'Блог', href: '/blog/', action: () => { navigate('/blog/', { state: withReturnTo(location) }); setIsMobileMenuOpen(false); }, preloadRoute: '/blog', routePath: '/blog' },
    ]
    : variant === 'content'
      ? [
        { label: 'Услуги', action: () => scrollToSection('services'), preloadRoute: sectionsPath },
        { label: 'Кейсы', href: '/cases/', action: () => { navigate('/cases/', { state: withReturnTo(location) }); setIsMobileMenuOpen(false); }, preloadRoute: '/cases', routePath: '/cases' },
        { label: 'Блог', href: '/blog/', action: () => { navigate('/blog/', { state: withReturnTo(location) }); setIsMobileMenuOpen(false); }, preloadRoute: '/blog', routePath: '/blog' },
        { label: 'О нас', action: () => scrollToSection('about'), preloadRoute: sectionsPath },
        { label: 'FAQ', href: '/faq/', action: () => { navigate('/faq/', { state: withReturnTo(location) }); setIsMobileMenuOpen(false); }, preloadRoute: '/faq', routePath: '/faq' },
        // Блок соцсетей есть только на главной. На лендинге услуги якоря
        // `social` нет вовсе, и пункт молча не срабатывал бы — там «Контакты»
        // ведут к форме заявки.
        { label: 'Контакты', action: () => scrollToSection(sectionsPath === '/' ? 'social' : 'contact'), preloadRoute: sectionsPath },
      ]
      : [
        { label: 'Услуги', anchor: 'services', action: () => scrollToSection('services') },
        // Секции «Кейсы» и «Блог» на главной пропадают вместе с закрытием
        // /cases и /blog (Home.tsx). Пункт меню без routePath оставался и
        // прокручивал к секции, которой нет, — нажатие ничего не делало.
        { label: 'Кейсы', anchor: 'cases', action: () => scrollToSection('cases'), routePath: '/cases' },
        { label: 'Блог', action: () => scrollToSection('blog'), routePath: '/blog' },
        { label: 'Отзывы', anchor: 'about', action: () => scrollToSection('about') },
        { label: 'FAQ', href: '/faq/', action: () => navigate('/faq/', { state: withReturnTo(location) }), preloadRoute: '/faq', routePath: '/faq' },
        { label: 'Контакты', action: () => scrollToSection('social') },
        { label: 'Калькулятор', action: () => scrollToSection('calculator-section') },
      ];

  // Вести из меню на закрытую страницу незачем: человек упрётся в заглушку.
  const navItems = allNavItems.filter((item) =>
    (!item.anchor || visible[item.anchor]) && (!item.routePath || !isHiddenInNav(item.routePath)),
  );

  const showBrandHalo = variant !== 'content' && (location.pathname === '/' || location.pathname.startsWith('/consult'));

  return (
    <>
      <nav
        data-glass={isScrolled || variant === 'content' ? 'true' : 'false'}
        data-brand-halo={showBrandHalo ? 'true' : 'false'}
        className={`ww-public-navbar fixed top-0 left-0 right-0 z-50 transition-[background-color,border-color,box-shadow] duration-300 ${
          isScrolled || variant === 'content'
            ? 'border-b border-border bg-background/95 lg:bg-background/80 lg:backdrop-blur-xl lg:shadow-lg lg:shadow-primary/5'
            : 'bg-transparent'
        }`}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-20">
            {/* Логотип */}
            <div className="relative flex-shrink-0" data-route-preload={logoLeadsHome ? sectionsPath : undefined}>
              <span aria-hidden="true" className="ww-nav-brand-halo pointer-events-none" />
              <div className="ww-nav-brand-wrap relative">
                <BrandLogo
                  onClick={() => logoLeadsHome
                    ? navigate(sectionsPath, { state: withReturnTo(location) })
                    : scrollToSection('hero')}
                  priority
                  ariaLabel={logoLeadsHome ? homeLabel : 'Whale Wizard — к началу страницы'}
                />
              </div>
            </div>

            {/* Десктопное меню */}
            {(() => {
              const desktopMenu = (
                <div className="hidden lg:flex items-center space-x-6 xl:space-x-8">
                  {navItems.map((item) => {
                    const className = `ww-nav-desktop-link relative transition-[color,transform] duration-200 hover:-translate-y-0.5 group ${
                      isContentItemActive(item.label)
                        ? 'text-primary'
                        : 'text-foreground/80 hover:text-primary'
                    }`;
                    const underline = (
                      <span aria-hidden="true" className={`absolute -bottom-1 left-0 h-0.5 bg-gradient-to-r from-primary to-accent transition-all duration-300 group-hover:w-full ${isContentItemActive(item.label) ? 'w-full' : 'w-0'}`} />
                    );
                    // Пункт, ведущий на другую страницу, — настоящая ссылка.
                    // Пункт, прокручивающий текущую страницу, остаётся кнопкой.
                    if (item.href) {
                      return (
                        <Link
                          key={item.label}
                          to={item.href}
                          state={withReturnTo(location)}
                          onClick={() => setIsMobileMenuOpen(false)}
                          data-route-preload={item.preloadRoute}
                          aria-current={isContentItemActive(item.label) ? 'page' : undefined}
                          className={className}
                        >
                          {item.label}
                          {underline}
                        </Link>
                      );
                    }
                    return (
                      <button
                        key={item.label}
                        type="button"
                        onClick={item.action}
                        data-route-preload={item.preloadRoute}
                        aria-current={isContentItemActive(item.label) ? 'page' : undefined}
                        className={className}
                      >
                        {item.label}
                        {underline}
                      </button>
                    );
                  })}
                  {visible.contact && (
                    <Button
                      type="button"
                      onClick={() => scrollToSection('contact')}
                      data-route-preload={undefined}
                      className="ww-nav-action bg-gradient-to-r from-primary to-accent hover:opacity-90 transition-all group relative overflow-hidden shadow-lg shadow-primary/30"
                    >
                      <span aria-hidden="true" className="block absolute inset-0 bg-gradient-to-r from-transparent via-white/20 to-transparent translate-x-[-100%] group-hover:translate-x-[100%] transition-transform duration-1000 pointer-events-none" />
                      <span className="relative">{paper === 'consult' ? 'Записаться ↗' : paper === 'reels' ? 'Обсудить проект ↗' : 'Обсудить проект'}</span>
                    </Button>
                  )}
                </div>
              );
              return variant === 'content' ? <ClientOnly>{desktopMenu}</ClientOnly> : desktopMenu;
            })()}

            {/* Мобильное меню */}
            <button
              type="button"
              data-ww-early-menu=""
              className={`lg:hidden inline-flex h-11 w-11 items-center justify-center rounded-[11px] backdrop-blur-sm transition-[background-color,border-color,box-shadow] duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                isScrolled || variant === 'content'
                  ? 'bg-card/50 border border-border'
                  : 'bg-[#0a0a10]/60 border border-white/15 shadow-[0_6px_18px_rgba(0,0,0,0.65)]'
              }`}
              onClick={() => setIsMobileMenuOpen((open) => !open)}
              aria-label={isMobileMenuOpen ? 'Закрыть меню' : 'Открыть меню'}
              aria-expanded={isMobileMenuOpen}
              aria-controls="mobile-navigation"
            >
              {isMobileMenuOpen ? <X aria-hidden="true" className="w-6 h-6 text-foreground" /> : <Menu aria-hidden="true" className="w-6 h-6 text-foreground" />}
            </button>
          </div>
        </div>
      </nav>

      {/* Мобильное меню — полноэкранная панель (Вариант 1 · В2) */}
      {isMobileMenuOpen && (() => {
        const primarySet = new Set(['Услуги', 'Кейсы']);
        const bentoItems = navItems.filter((item) => primarySet.has(item.label));
        const calculatorItem = navItems.find((item) => item.label === 'Калькулятор');
        const listItems = navItems.filter(
          (item) => !primarySet.has(item.label) && item.label !== 'Калькулятор',
        );

        const renderMenuAction = (
          item: NavItem,
          className: string,
          content: React.ReactNode,
        ) => {
          const active = isContentItemActive(item.label);
          if (item.href) {
            return (
              <Link
                key={item.label}
                to={item.href}
                state={withReturnTo(location)}
                onClick={() => setIsMobileMenuOpen(false)}
                data-route-preload={item.preloadRoute}
                aria-current={active ? 'page' : undefined}
                className={className}
              >
                {content}
              </Link>
            );
          }
          return (
            <button
              key={item.label}
              type="button"
              onClick={item.action}
              data-route-preload={item.preloadRoute}
              aria-current={active ? 'page' : undefined}
              className={className}
            >
              {content}
            </button>
          );
        };

        return (
          <div
            className="fixed inset-0 z-[60] lg:hidden"
            onClick={() => setIsMobileMenuOpen(false)}
          >
            <div className="absolute inset-0 bg-[#050509]/80 backdrop-blur-sm" />
            <div
              id="mobile-navigation"
              ref={mobileMenuRef}
              role="dialog"
              aria-modal="true"
              aria-label="Основная навигация"
              tabIndex={-1}
              className="relative mx-auto flex h-full w-full max-w-md flex-col bg-[#09090e]/[0.985] shadow-2xl"
              style={{
                backgroundImage: 'radial-gradient(circle at 86% 6%, rgba(139, 92, 246, 0.16), transparent 42%)',
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between px-3.5 pt-3.5 pb-2.5 min-[380px]:px-4.5 min-[380px]:pt-5 min-[380px]:pb-4" data-route-preload={logoLeadsHome ? sectionsPath : undefined}>
                <BrandLogo
                  onClick={() => {
                    setIsMobileMenuOpen(false);
                    if (logoLeadsHome) navigate(sectionsPath, { state: withReturnTo(location) });
                    else scrollToSection('hero');
                  }}
                  markSize={36}
                  anchor={false}
                  ariaLabel={logoLeadsHome ? homeLabel : 'Whale Wizard — к началу страницы'}
                />
                <button
                  type="button"
                  onClick={() => setIsMobileMenuOpen(false)}
                  className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-white/[0.045] text-slate-300 transition-colors hover:border-primary/40 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  aria-label="Закрыть меню"
                >
                  <X aria-hidden="true" className="h-[18px] w-[18px]" strokeWidth={1.75} />
                </button>
              </div>

              <nav aria-label="Мобильная навигация" className="flex-1 overflow-y-auto overscroll-contain px-3.5 pb-3 pt-0.5 min-[380px]:px-4.5 min-[380px]:pb-4 min-[380px]:pt-1">
                {bentoItems.length > 0 && (
                  <>
                    <div className="mb-2 pl-0.5 text-[10.5px] min-[380px]:mb-2.5 min-[380px]:text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500">
                      Основные разделы
                    </div>
                    <div className={`grid gap-2 min-[380px]:gap-2.5 ${bentoItems.length > 1 ? 'grid-cols-2' : 'grid-cols-1'}`}>
                      {bentoItems.map((item, idx) => {
                        const Icon = NAV_ICONS[item.label] ?? Layers;
                        const active = isContentItemActive(item.label);
                        const isFeatured = idx === 0;
                        const subtitle = getNavItemSubtitle(item.label, variant);
                        return renderMenuAction(
                          item,
                          `group flex min-h-[82px] min-[380px]:min-h-[104px] flex-col justify-between rounded-[16px] min-[380px]:rounded-[18px] p-3 min-[380px]:p-4 text-left transition-[transform,border-color,background-color] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                            active || isFeatured
                              ? 'border border-primary/30 bg-[radial-gradient(circle_at_18%_18%,rgba(139,92,246,0.22),rgba(99,102,241,0.05)_68%)] hover:border-primary/50'
                              : 'border border-white/[0.09] bg-[radial-gradient(circle_at_18%_18%,rgba(99,102,241,0.16),rgba(255,255,255,0.025)_68%)] hover:border-primary/35'
                          }`,
                          <>
                            <div className="flex w-full items-center justify-between">
                              <span className="inline-flex h-6 w-6 items-center justify-center text-[#c4b5fd] [filter:drop-shadow(0_0_8px_rgba(139,92,246,0.65))]">
                                <Icon className="h-[22px] w-[22px]" strokeWidth={1.65} />
                              </span>
                              <ArrowUpRight
                                aria-hidden="true"
                                className="h-[15px] w-[15px] text-slate-400/60 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[#c4b5fd]"
                                strokeWidth={1.75}
                              />
                            </div>
                            <div className="min-w-0">
                              <div className="text-[15px] min-[380px]:text-[15.5px] font-semibold leading-snug text-slate-50">
                                {item.label}
                              </div>
                              {subtitle && (
                                <div className={`mt-0.5 whitespace-nowrap text-[10.5px] min-[380px]:text-[11.5px] leading-tight ${isFeatured ? 'text-indigo-200/85' : 'text-slate-400'}`}>
                                  {subtitle}
                                </div>
                              )}
                            </div>
                          </>,
                        );
                      })}
                    </div>
                  </>
                )}

                {listItems.length > 0 && (
                  <div className={bentoItems.length > 0 ? 'mt-3 min-[380px]:mt-5' : ''}>
                    <div className="mb-1.5 min-[380px]:mb-2 pl-0.5 text-[10.5px] min-[380px]:text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500">
                      Материалы и связь
                    </div>
                    <div className="overflow-hidden rounded-[16px] min-[380px]:rounded-[18px] border border-white/[0.07] bg-white/[0.025] divide-y divide-white/[0.06]">
                      {listItems.map((item) => {
                        const Icon = NAV_ICONS[item.label] ?? BookOpenText;
                        const active = isContentItemActive(item.label);
                        const subtitle = getNavItemSubtitle(item.label, variant);
                        return renderMenuAction(
                          item,
                          `group flex min-h-[44px] min-[380px]:min-h-[52px] w-full items-center gap-3 min-[380px]:gap-3.5 px-3.5 py-2.5 min-[380px]:px-4 min-[380px]:py-3.5 text-left transition-[background-color,transform] hover:bg-primary/[0.08] active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary ${
                            active ? 'bg-primary/[0.12]' : ''
                          }`,
                          <>
                            <span className="inline-flex h-6 w-6 flex-shrink-0 items-center justify-center text-[#c4b5fd] [filter:drop-shadow(0_0_8px_rgba(139,92,246,0.55))]">
                              <Icon className="h-5 w-5" strokeWidth={1.6} />
                            </span>
                            <span className="min-w-0 flex-1 text-[15px] font-medium text-slate-100">
                              {item.label}
                            </span>
                            {subtitle && (
                              <span className="hidden min-[350px]:inline text-xs text-slate-500 transition-colors group-hover:text-slate-400">
                                {subtitle}
                              </span>
                            )}
                            <ChevronRight
                              aria-hidden="true"
                              className="h-[15px] w-[15px] flex-shrink-0 text-slate-600 transition-transform group-hover:translate-x-0.5 group-hover:text-[#c4b5fd]"
                              strokeWidth={1.75}
                            />
                          </>,
                        );
                      })}
                    </div>
                  </div>
                )}

                {calculatorItem && (
                  <div className="mt-2.5 min-[380px]:mt-3.5">
                    {renderMenuAction(
                      calculatorItem,
                      `group flex min-h-[48px] min-[380px]:min-h-[58px] w-full items-center gap-3 min-[380px]:gap-3.5 rounded-[16px] min-[380px]:rounded-[18px] border border-accent/25 bg-accent/[0.1] px-3.5 py-2.5 min-[380px]:px-4 min-[380px]:py-3.5 text-left transition-[background-color,border-color,transform] hover:border-accent/45 hover:bg-accent/[0.15] active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                        isContentItemActive(calculatorItem.label) ? 'border-accent/50 bg-accent/[0.16]' : ''
                      }`,
                      <>
                        <span className="inline-flex h-6 w-6 flex-shrink-0 items-center justify-center text-[#c4b5fd] [filter:drop-shadow(0_0_8px_rgba(139,92,246,0.65))]">
                          <SlidersHorizontal className="h-5 w-5" strokeWidth={1.6} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-[15px] font-semibold text-slate-50">
                            {calculatorItem.label}
                          </span>
                          <span className="mt-0.5 block text-[11.5px] text-slate-400">
                            {getNavItemSubtitle(calculatorItem.label, variant)}
                          </span>
                        </span>
                        <ChevronRight
                          aria-hidden="true"
                          className="h-[15px] w-[15px] flex-shrink-0 text-indigo-400/80 transition-transform group-hover:translate-x-0.5 group-hover:text-[#c4b5fd]"
                          strokeWidth={1.75}
                        />
                      </>,
                    )}
                  </div>
                )}
              </nav>

              {visible.contact && (
                <div className="px-3.5 pt-1.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] min-[380px]:px-4.5 min-[380px]:pt-2 min-[380px]:pb-[max(1.75rem,env(safe-area-inset-bottom))]">
                  <Button
                    type="button"
                    onClick={() => {
                      // scrollToSection сам сначала отпускает mobile-lock и
                      // только следующим тактом ищет секцию. Прокрутка прямо из
                      // зафиксированного меню терялась на iOS и возвращалась к
                      // старой позиции после закрытия панели.
                      scrollToSection('contact');
                    }}
                    data-route-preload={variant === 'content' ? sectionsPath : undefined}
                    size="lg"
                    className="ww-nav-mobile-action group relative h-[46px] min-[380px]:h-[52px] w-full overflow-hidden rounded-[14px] min-[380px]:rounded-[15px] bg-gradient-to-r from-primary to-accent text-[15px] min-[380px]:text-[15.5px] font-semibold text-white shadow-[0_14px_30px_-6px_rgba(139,92,246,0.48),inset_0_1px_0_rgba(255,255,255,0.22)] transition-all hover:opacity-95"
                  >
                    <span aria-hidden="true" className="pointer-events-none block absolute inset-0 translate-x-[-100%] bg-gradient-to-r from-transparent via-white/20 to-transparent transition-transform duration-1000 group-hover:translate-x-[100%]" />
                    <span className="relative inline-flex items-center gap-2">
                      {paper === 'consult' ? 'Записаться' : 'Обсудить проект'}
                      <ArrowRight aria-hidden="true" className="h-[17px] w-[17px]" strokeWidth={1.85} />
                    </span>
                  </Button>
                </div>
              )}
            </div>
          </div>
        );
      })()}
    </>
  );
}

export default memo(Navbar);
