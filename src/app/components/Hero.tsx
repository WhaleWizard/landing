import { Fragment, memo, Suspense, useCallback, useRef, useEffect, useState, startTransition, type CSSProperties, type ReactNode } from 'react';
import { m } from 'motion/react';
import { ArrowRight, TrendingUp, Target, Zap, BarChart3, Sparkles, Braces, Database } from 'lucide-react';
import { Button } from './ui/button';
import { useScrollTo } from './hooks/useScrollTo';
import { useAmbientVisibility } from './hooks/useAmbientVisibility';
import { useSiteSection } from '../hooks/useServiceContent';
import {
  managedBodyClasses,
  managedBodyStyle,
  managedTitleClasses,
  managedTitleStyle,
  useManagedTitleFit,
  type ContentTypography,
  withMobileTitleLines,
} from '../utils/contentTypography';
import { useIsPathHiddenInNav } from '../utils/pageLocks';
import { useLandingVisibility } from '../hooks/useLandingVisibility';
import { useTouchDevice } from '../hooks/useTouchDevice';
import HeroTitleEffect, {
  heroTitleLinesForDisplay,
  resolveHeroTitleLines,
  type HeroTitleAnimation,
  type HeroTitleLine,
} from './HeroTitleEffect';

export type { HeroTitleLine } from './HeroTitleEffect';

import { preloadable } from '../utils/preloadable';
import { loadCosmicHeroScene, loadMetaAppsHeroVisual } from '../utils/heroVisualPreload';
import { PlatformMark, PlatformStrip } from './brand/PlatformMark';

// A synchronous media update can replace the still-hydrating lazy scene.
function useHeroReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!media) return;
    const update = () => startTransition(() => setReduced(media.matches));
    update();
    media.addEventListener?.('change', update);
    return () => media.removeEventListener?.('change', update);
  }, []);
  return reduced;
}


const MetaAppsHeroVisual = preloadable(loadMetaAppsHeroVisual);
const CosmicHeroScene = preloadable(loadCosmicHeroScene);

function CosmicHeroFallback() {
  return (
    <div className="cosmic-stage" aria-hidden="true">
      <div className="cosmic-plane cosmic-sky-plane">
        <img
          className="cosmic-sky"
          src="/images/cosmic/sky.webp"
          srcSet="/images/cosmic/sky-compact.webp 800w, /images/cosmic/sky.webp 2048w"
          sizes="(max-width: 900px) 100vw, 100vw"
          alt=""
          aria-hidden="true"
          width={1920}
          height={1080}
          loading="eager"
          decoding="async"
          fetchpriority="high"
        />
      </div>
      <div className="cosmic-scrim" />
      <div className="cosmic-vignette" />
    </div>
  );
}

// ─── Static particle data — computed once, never on re-render ──────────────
// Разброс частиц детерминированный: первый экран рендерится на сборке и
// гидратируется в браузере, и `Math.random()` давал бы два разных узора —
// React счёл бы разметку чужой и перестроил хиро. Генератор с фиксированным
// зерном даёт такой же «случайный» узор, но одинаковый на сборке и в браузере.
function seededRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const particleRandom = seededRandom(20260927);
const PARTICLE_DATA = Array.from({ length: 12 }, (_, i) => ({
  width:  particleRandom() * 3 + 1,
  height: particleRandom() * 3 + 1,
  left:   `${30 + particleRandom() * 40}%`,
  top:    `${20 + particleRandom() * 60}%`,
  glow:   particleRandom() * 8 + 4,
  dur:    5 + particleRandom() * 3,
  delay:  particleRandom() * 4,
  color:  i % 2 === 0 ? 'rgba(139, 92, 246, 0.5)' : 'rgba(0, 210, 255, 0.5)',
}));

const LINE_PATHS = [
  'M 50,45 Q 35,30 20,18',
  'M 50,45 Q 70,30 82,15',
  'M 50,55 Q 30,70 18,80',
  'M 50,55 Q 70,65 82,72',
];


// Фоновые орбы. Пауза при выходе из вьюпорта и на время прокрутки приходит
// классом ww-ambient-motion, а не пересчётом в разметке.
// Пятна остаются на своём слое (translateZ) даже на телефоне: без него каждый
// шаг прозрачности перерисовывает размытие в 150px на главном потоке — ровно
// та работа, ради экономии которой слой и нужен. Пауза — классом, а не
// остановкой анимации в разметке.
const BackgroundOrbs = memo(({
  staticMotion = false,
}: {
  staticMotion?: boolean;
}) => (
  <>
    {/* Пульсация — на обёртке, размытие — на неподвижном пятне внутри: размытие рисуется один раз, а не на каждом кадре прокрутки (рывки на iPhone). Вид тот же. */}
    <div
      className="ww-ambient-motion absolute top-1/4 left-1/4 w-64 h-64 md:w-[600px] md:h-[600px] animate-pulse pointer-events-none"
      style={{
        willChange: staticMotion ? 'auto' : 'opacity',
        animationPlayState: staticMotion ? 'paused' : undefined,
        transform: 'translateZ(0)',
      }}
    >
      <div className="h-full w-full rounded-full bg-primary/30 blur-[150px]" />
    </div>
    <div
      className="ww-ambient-motion absolute bottom-1/4 right-1/4 w-64 h-64 md:w-[600px] md:h-[600px] animate-pulse pointer-events-none"
      style={{
        animationDelay: '1s',
        willChange: staticMotion ? 'auto' : 'opacity',
        animationPlayState: staticMotion ? 'paused' : undefined,
        transform: 'translateZ(0)',
      }}
    >
      <div className="h-full w-full rounded-full bg-accent/20 blur-[150px]" />
    </div>
    <div className="absolute top-0 left-0 w-full h-px bg-gradient-to-r from-transparent via-primary/50 to-transparent opacity-30 pointer-events-none" />
    <div className="absolute bottom-0 left-0 w-full h-px bg-gradient-to-r from-transparent via-accent/50 to-transparent opacity-30 pointer-events-none" />
  </>
));
BackgroundOrbs.displayName = 'BackgroundOrbs';

// Три карточки статистики (дизайн не менялся)
export type HeroStat = { value: string; label: string };

export type HeroContent = {
  badge: string;
  titlePrefix: ReactNode;
  titleAccent: ReactNode;
  titleLines?: HeroTitleLine[];
  paragraphs: ReactNode[];
  primaryButton: string;
  secondaryButton: string;
  stats: HeroStat[];
  typography?: ContentTypography;
  titleAnimation?: HeroTitleAnimation;
};

export const defaultHeroContent: HeroContent = {
  badge: 'Таргетолог Meta Ads · Google Ads',
  titlePrefix: 'Увеличу поток клиентов',
  titleAccent: 'через Google Ads и Meta Ads',
  paragraphs: [
    'Настраиваю рекламу в Instagram, Facebook и Google, которая приводит первые заявки уже в период теста и масштабируется в прибыль — с аналитикой, по которой видно, сколько стоит заявка и клиент.',
    'В управлении — $2 млн+ рекламного бюджета и 500 000+ лидов для клиентов. Средняя окупаемость — 240% в e-commerce и B2C.',
  ],
  primaryButton: 'Обсудить проект',
  secondaryButton: 'Посмотреть кейсы',
  stats: [
    { value: '150+', label: 'кейсов' },
    { value: '$2М+', label: 'инвестировано в трафик' },
    { value: '79%', label: 'проектов окупились' },
  ],
};

function valueSizeClass(value: string) {
  const length = value?.length ?? 0;
  if (length > 8) return 'text-[11px] sm:text-sm md:text-base leading-tight break-words';
  if (length > 6) return 'text-[13px] sm:text-lg md:text-xl leading-tight';
  return 'text-[17px] sm:text-2xl md:text-3xl leading-none';
}

const StatsRow = memo(({ stats, settledEntrance = false, google = false }: { stats: HeroStat[]; settledEntrance?: boolean; google?: boolean }) => {
  return (
  <div className="grid grid-cols-3 gap-2.5 sm:gap-4 md:gap-6 pt-5 md:pt-8">
    <m.div
      initial={settledEntrance ? false : { opacity: 0, scale: 0.8 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ delay: 0.3, duration: 0.5 }}
      className="relative p-2.5 sm:p-3 md:p-4 rounded-xl bg-gradient-to-br from-primary/10 to-primary/5 border border-primary/20 backdrop-blur-sm overflow-hidden"
    >
      <div className="absolute top-1 right-1 sm:top-2 sm:right-2 w-5 h-5 sm:w-6 sm:h-6 md:w-8 md:h-8 rounded-lg bg-primary/20 flex items-center justify-center pointer-events-none">
        {google ? <PlatformMark platform="search" tone="color" size={14} /> : <Sparkles className="w-3 h-3 sm:w-3 sm:h-3 md:w-4 md:h-4 text-primary" />}
      </div>
      <div className={`min-w-0 pr-5 ${valueSizeClass(stats[0]?.value ?? '')} font-semibold md:font-bold text-primary tracking-[-0.02em]`}>{stats[0]?.value}</div>
      <div className="mt-1 min-h-8 text-[10px] sm:text-xs md:text-sm leading-snug text-muted-foreground text-pretty font-normal">{stats[0]?.label}</div>
    </m.div>

    <m.div
      initial={settledEntrance ? false : { opacity: 0, scale: 0.8 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ delay: 0.4, duration: 0.5 }}
      className="relative p-2.5 sm:p-3 md:p-4 rounded-xl bg-gradient-to-br from-accent/10 to-accent/5 border border-accent/20 backdrop-blur-sm overflow-hidden"
    >
      <div className="absolute top-1 right-1 sm:top-2 sm:right-2 w-5 h-5 sm:w-6 sm:h-6 md:w-8 md:h-8 rounded-lg bg-accent/20 flex items-center justify-center pointer-events-none">
        {google ? <PlatformMark platform="ads" tone="color" size={14} /> : <TrendingUp className="w-3 h-3 sm:w-3 sm:h-3 md:w-4 md:h-4 text-accent" />}
      </div>
      <div className={`min-w-0 pr-5 ${valueSizeClass(stats[1]?.value ?? '')} font-semibold md:font-bold text-accent tracking-[-0.02em]`}>{stats[1]?.value}</div>
      <div className="mt-1 min-h-8 text-[10px] sm:text-xs md:text-sm leading-snug text-muted-foreground text-pretty font-normal">{stats[1]?.label}</div>
    </m.div>

    <m.div
      initial={settledEntrance ? false : { opacity: 0, scale: 0.8 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ delay: 0.5, duration: 0.5 }}
      className="relative p-2.5 sm:p-3 md:p-4 rounded-xl bg-gradient-to-br from-secondary/10 to-secondary/5 border border-secondary/20 backdrop-blur-sm overflow-hidden"
    >
      <div className="absolute top-1 right-1 sm:top-2 sm:right-2 w-5 h-5 sm:w-6 sm:h-6 md:w-8 md:h-8 rounded-lg bg-secondary/20 flex items-center justify-center pointer-events-none">
        <BarChart3 className="w-3 h-3 sm:w-3 sm:h-3 md:w-4 md:h-4 text-secondary" />
      </div>
      <div className={`min-w-0 pr-5 ${valueSizeClass(stats[2]?.value ?? '')} font-semibold md:font-bold text-secondary tracking-[-0.02em]`}>{stats[2]?.value}</div>
      <div className="mt-1 min-h-8 text-[10px] sm:text-xs md:text-sm leading-snug text-muted-foreground text-pretty font-normal">{stats[2]?.label}</div>
    </m.div>
  </div>
  );
});
StatsRow.displayName = 'StatsRow';

const META_APPS_STAT_ICONS = [
  <Braces key="sdk" />,
  <Target key="mmp" />,
  <Database key="capi" />,
];

const MetaAppsStatsStrip = memo(({
  stats,
  className = '',
  staticMotion = false,
  settledEntrance = false,
}: {
  stats: HeroStat[];
  className?: string;
  staticMotion?: boolean;
  settledEntrance?: boolean;
}) => (
  <m.div
    initial={staticMotion || settledEntrance ? false : { opacity: 0, y: 14 }}
    animate={{ opacity: 1, y: 0 }}
    transition={staticMotion ? { duration: 0 } : { delay: 0.55, duration: 0.55 }}
    className={`meta-apps-stats-strip grid grid-cols-3 overflow-hidden rounded-[22px] border border-white/12 bg-[#090b12]/92 shadow-[0_18px_55px_rgba(0,0,0,0.22)] lg:overflow-visible lg:rounded-none lg:border-0 lg:bg-transparent lg:shadow-none ${className}`}
  >
    {stats.map((stat, index) => (
      <div
        key={`${stat.value}-${index}`}
        className="meta-apps-stat relative flex min-w-0 flex-col items-center gap-2 px-2 py-4 text-center sm:flex-row sm:items-center sm:gap-3 sm:px-4 sm:text-left lg:px-0 lg:py-0"
      >
        {index > 0 && (
          <span className="absolute inset-y-4 left-0 w-px bg-white/12 lg:inset-y-1 lg:-left-3 lg:bg-white/10" />
        )}
        <span
          className="meta-apps-stat__icon grid h-11 w-11 shrink-0 place-items-center rounded-xl border bg-[#0c0f18] shadow-[0_8px_22px_rgba(0,0,0,0.26)] sm:h-12 sm:w-12"
          style={{
            borderColor: index === 0
              ? 'color-mix(in srgb, var(--primary) 62%, transparent)'
              : index === 1
                ? 'color-mix(in srgb, var(--accent) 62%, transparent)'
                : 'color-mix(in srgb, var(--secondary) 62%, transparent)',
            color: index === 0 ? 'var(--primary)' : index === 1 ? 'var(--accent)' : 'var(--secondary)',
          }}
        >
          <span className="[&>svg]:!h-6 [&>svg]:!w-6">{META_APPS_STAT_ICONS[index]}</span>
        </span>
        <span className="min-w-0">
          <strong
            className="meta-apps-stat__value block text-[17px] font-bold leading-none sm:text-xl"
            style={{
              color: index === 0 ? 'var(--primary)' : index === 1 ? 'var(--accent)' : 'var(--secondary)',
            }}
          >
            {stat.value}
          </strong>
          <span className="meta-apps-stat__label mt-1 block text-[10px] leading-[1.25] text-muted-foreground sm:text-xs lg:max-w-[9.5rem]">
            {stat.label}
          </span>
        </span>
      </div>
    ))}
  </m.div>
));
MetaAppsStatsStrip.displayName = 'MetaAppsStatsStrip';

interface LeftContentProps {
  onScrollToContact: () => void;
  onScrollToCases:   () => void;
  secondaryTarget?: 'cases' | 'services';
  content: HeroContent;
  mobileFirst?: boolean;
  google?: boolean;
  staticMotion?: boolean;
  settledEntrance?: boolean;
  statsVariant?: 'default' | 'meta-apps' | 'hidden';
  statsClassName?: string;
}

const LeftContent = memo(({
  onScrollToContact,
  onScrollToCases,
  secondaryTarget = 'cases',
  content,
  mobileFirst = false,
  google = false,
  staticMotion = false,
  settledEntrance = false,
  statsVariant = 'default',
  statsClassName = '',
}: LeftContentProps) => {
  const isHiddenInNav = useIsPathHiddenInNav();
  const visible = useLandingVisibility();
  const showCases = secondaryTarget === 'services' ? visible.services : visible.cases && !isHiddenInNav('/cases');
  const titleRef = useManagedTitleFit<HTMLHeadingElement>(withMobileTitleLines(content.typography), { minFontSize: 18 });
  const titleAnimation = content.titleAnimation || {};
  return (
  <m.div
    initial={staticMotion || settledEntrance ? false : { opacity: 0, y: 50 }}
    animate={{ opacity: 1, y: 0 }}
    transition={staticMotion ? { duration: 0 } : { duration: 0.8 }}
    // min-w-0 обязателен: строки заголовка не переносятся, а элемент сетки по
    // умолчанию не даёт себя сжать — колонка раздувалась шире экрана, и текст
    // уезжал под overflow:hidden. Теперь ширина честная, и подгонка кегля
    // успевает уменьшить заголовок вместо того, чтобы его обрезало.
    className={`min-w-0 max-w-2xl ${mobileFirst ? 'meta-apps-hero-copy order-1' : 'order-2 lg:order-1'} ${content.titleLines?.length ? 'space-y-4 md:space-y-5' : 'space-y-5 md:space-y-7'}`}
  >
    <m.div
      className="relative inline-flex items-center gap-2 px-3 py-1.5 md:px-4 md:py-2 rounded-full bg-primary/10 border border-primary/20 backdrop-blur-sm"
    >
      {!staticMotion ? <span className="ww-hero-glow-loop ww-ambient-motion absolute inset-0 -z-10 rounded-full" aria-hidden="true" /> : null}
      {mobileFirst ? <PlatformMark platform="meta" size={17} /> : <Zap className="w-3 h-3 md:w-4 md:h-4 text-primary shrink-0" />}
      <span className="text-xs md:text-sm text-primary-text">{content.badge}</span>
    </m.div>

    {google ? <PlatformStrip group="google" /> : mobileFirst ? <PlatformStrip group="apps" /> : null}

    {content.titleLines?.length ? (
      // Поясняющая строка («supporting») стоит под заголовком отдельным
      // абзацем, а не внутри <h1>: в самом заголовке она давала третью
      // строку на телефоне, которую подгонка кегля убрать не могла — у неё
      // свой, меньший кегль. Обёртка нужна, чтобы отступы остались прежними:
      // вертикальный шаг колонки ложится на обёртку, а не между h1 и абзацем.
      (() => {
        const displayLines = heroTitleLinesForDisplay(content.titleLines) || [];
        const resolvedTitleLines = resolveHeroTitleLines(displayLines, titleAnimation, { display: 'block' });
        const headingLines = resolvedTitleLines.filter((resolved) => resolved.line.tone !== 'supporting');
        return (
          <div>
            <h1
              ref={titleRef}
              data-ww-title-fit="2/0"
              data-ww-title-fit-min="18"
              aria-label={displayLines.filter((line) => line.tone !== 'supporting').map((line) => line.text).join(' ')}
              className={`w-full max-w-none text-[19px] min-[360px]:text-[21px] sm:text-[25px] md:text-[32px] lg:text-[32px] xl:text-[35px] font-semibold md:font-bold leading-[1.12] tracking-[-0.025em] md:tracking-[-0.03em] ${managedTitleClasses(content.typography, 'hero')}`}
              style={managedTitleStyle(content.typography)}
            >
              {headingLines.map((resolved, index) => (
                // Ключ по позиции, а не по тексту: иначе правка буквы пересоздаёт
                // строку и эффект появления запускается заново — в предпросмотре
                // это выглядело как исчезающий и обрезанный заголовок.
                // Пробел между блочными span не влияет на вёрстку, но не даёт
                // поисковикам и ИИ-краулерам склеивать соседние строки H1 в одно слово.
                <Fragment key={`line-${index}`}>
                  <HeroTitleEffect
                    as="span"
                    className={`block [overflow-wrap:anywhere] ${resolved.line.tone === 'accent' ? 'bg-gradient-to-r from-primary via-accent to-secondary bg-clip-text text-transparent pb-[0.18em] -mb-[0.18em]' : ''}`}
                    style={resolved.style}
                    text={resolved.line.text}
                    effect={resolved.effect}
                    speed={resolved.speed}
                    delayMs={resolved.delayMs}
                  >
                    {resolved.line.text}
                  </HeroTitleEffect>
                  {index < headingLines.length - 1 ? ' ' : null}
                </Fragment>
              ))}
            </h1>
            {resolvedTitleLines.map((resolved, index) => {
              if (resolved.line.tone !== 'supporting') return null;
              return (
                <p
                  key={`line-${index}`}
                  className="mt-2.5 flex items-center gap-2.5 text-[13px] min-[360px]:text-sm sm:text-base md:text-[17px] font-medium leading-snug tracking-[-0.01em] text-muted-foreground"
                  style={{ display: 'flex', fontFamily: managedTitleStyle(content.typography).fontFamily }}
                >
                  <span
                    aria-hidden="true"
                    className="h-px w-6 sm:w-8 shrink-0 bg-gradient-to-r from-primary via-accent to-secondary opacity-80"
                  />
                  <HeroTitleEffect
                    as="span"
                    text={resolved.line.text}
                    effect={resolved.effect}
                    speed={resolved.speed}
                    delayMs={resolved.delayMs}
                    style={resolved.style}
                  >
                    {resolved.line.text}
                  </HeroTitleEffect>
                </p>
              );
            })}
          </div>
        );
      })()
    ) : (
      (() => {
        const fallbackLines = [
          { text: String(content.titlePrefix || ''), tone: 'default' as const },
          { text: String(content.titleAccent || ''), tone: 'accent' as const },
        ];
        const resolvedFallback = resolveHeroTitleLines(fallbackLines, titleAnimation, { display: 'block' });
        return (
          <h1
            ref={titleRef}
            data-ww-title-fit="2/0"
            data-ww-title-fit-min="18"
            style={managedTitleStyle(content.typography)}
            className={`w-full max-w-none text-[clamp(1.06rem,5.4vw,2.75rem)] lg:text-[29px] xl:text-[38px] font-semibold md:font-bold leading-[1.16] tracking-[-0.025em] md:tracking-[-0.03em] ${managedTitleClasses(content.typography, 'hero')}`}
          >
            <HeroTitleEffect as="span" className="block [overflow-wrap:anywhere]" style={{ display: 'block' }} text={String(content.titlePrefix || '')} effect={resolvedFallback[0].effect} speed={resolvedFallback[0].speed} delayMs={resolvedFallback[0].delayMs}>{content.titlePrefix}</HeroTitleEffect>{' '}
            <HeroTitleEffect as="span" className="block [overflow-wrap:anywhere] bg-gradient-to-r from-primary via-accent to-secondary bg-clip-text text-transparent pb-[0.18em] -mb-[0.18em]" style={{ display: 'block' }} text={String(content.titleAccent || '')} effect={resolvedFallback[1].effect} speed={resolvedFallback[1].speed} delayMs={resolvedFallback[1].delayMs}>
              {content.titleAccent}
            </HeroTitleEffect>
          </h1>
        );
      })()
    )}

    <div className={`space-y-3 ${mobileFirst ? 'meta-apps-hero-paragraphs' : ''}`}>
      {content.paragraphs.map((paragraph, index) => (
        <p key={index} style={managedBodyStyle(content.typography)} className={`max-w-xl text-pretty text-[15px] md:text-lg lg:text-lg text-muted-foreground leading-7 md:leading-relaxed ${managedBodyClasses(content.typography)}`}>
          {paragraph}
        </p>
      ))}
    </div>

    {(visible.contact || showCases) && <div className={`flex flex-col sm:flex-row gap-3 md:gap-4 ${mobileFirst ? 'meta-apps-hero-actions' : ''}`}>
      {visible.contact && <Button
        size="lg"
        asChild
        className="bg-gradient-to-r from-primary to-accent hover:opacity-90 transition-all group relative overflow-hidden shadow-lg shadow-primary/30"
      >
        <a href="#contact" onClick={(event) => { event.preventDefault(); onScrollToContact(); }}>
        <span className="absolute inset-0 bg-gradient-to-r from-transparent via-white/20 to-transparent translate-x-[-100%] group-hover:translate-x-[100%] transition-transform duration-1000 pointer-events-none" />
        <span className="relative text-center leading-tight">{content.primaryButton}</span>
        <ArrowRight className="ml-2 w-4 h-4 md:w-5 md:h-5 group-hover:translate-x-1 transition-transform relative" />
        </a>
      </Button>}
      {showCases && (
        <Button
          size="lg"
          variant="outline"
          asChild
          className="border-primary/30 hover:bg-primary/10 backdrop-blur-sm text-sm md:text-base"
        >
          <a href={`#${secondaryTarget}`} onClick={(event) => { event.preventDefault(); onScrollToCases(); }}>
            <span className="text-center leading-tight">{content.secondaryButton}</span>
          </a>
        </Button>
      )}
    </div>}

    {statsVariant === 'default' && <StatsRow stats={content.stats} settledEntrance={settledEntrance || staticMotion} google={google} />}
    {statsVariant === 'meta-apps' && (
      <MetaAppsStatsStrip
        stats={content.stats}
        className={statsClassName}
        staticMotion={staticMotion}
        settledEntrance={settledEntrance}
      />
    )}
  </m.div>
  );
});
LeftContent.displayName = 'LeftContent';

const Particles = memo(({ count }: { count: number }) => (
  <>
    {PARTICLE_DATA.slice(0, count).map((p, i) => (
      <span
        key={`particle-${i}`}
        className="ww-hero-particle ww-ambient-motion absolute rounded-full pointer-events-none"
        style={{
          width:      p.width,
          height:     p.height,
          left:       p.left,
          top:        p.top,
          background: p.color,
          boxShadow:  `0 0 ${p.glow}px currentColor`,
          '--ww-hero-particle-duration': `${p.dur}s`,
          '--ww-hero-particle-delay': `${p.delay}s`,
        } as CSSProperties}
      />
    ))}
  </>
));
Particles.displayName = 'Particles';

interface RightPanelProps {
  showCards?: boolean;
  google?: boolean;
  /** Первый экран уже лежит в HTML сборки: карточки видны сразу, без появления. */
  settledEntrance?: boolean;
}

const RightPanel = memo(({ showCards = true, settledEntrance = false, google = false }: RightPanelProps) => {
  const isTouch = useTouchDevice();

  // Опционально: отключаем hover-анимации на тач-устройствах
  const hoverProps = !isTouch ? { whileHover: { scale: 1.1, rotate: 5 } } : {};
  const hoverPropsMinus = !isTouch ? { whileHover: { scale: 1.1, rotate: -5 } } : {};
  const hoverPropsNoRotate = !isTouch ? { whileHover: { scale: 1.1 } } : {};

  return (
    <m.div
      aria-hidden="true"
      initial={settledEntrance ? false : { opacity: 0, x: 50 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: 0.8, delay: 0.2 }}
      className="relative order-1 lg:order-2 h-[360px] sm:h-[400px] md:h-[600px]"
    >
      <div className="absolute inset-0 flex items-center justify-center overflow-visible">
        {/* Ambient glow */}
        <div className="absolute inset-0 -m-28 pointer-events-none" style={{ transform: 'translateZ(0)' }}>
          <div
            className="absolute inset-0 blur-[100px] opacity-40"
            style={{
              background:
                'radial-gradient(ellipse 60% 70% at 50% 50%, rgba(127, 0, 255, 0.5) 0%, rgba(0, 210, 255, 0.3) 40%, transparent 70%)',
              transform: 'translateZ(0)',
            }}
          />
        </div>

        {/* Main image — оптимизированная загрузка */}
        <div className="absolute inset-0 rounded-3xl overflow-hidden pointer-events-none">
          {/* Один реальный файл вместо фиктивного srcset: параметры ?width на
              статике игнорировались, а несовпадение URL с preload давало бы
              двойную загрузку. Файл 746x720 — как раз под контейнер. */}
          <img
            src="/images/hero-portrait.webp"
            srcSet="/images/hero-portrait-mobile.webp 400w, /images/hero-portrait.webp 746w"
            sizes="(max-width: 640px) 150px, 746px"
            alt=""
            loading="eager"
            decoding="async"
            fetchpriority="high"
            width={746}
            height={720}
            className="w-full h-full object-cover"
            style={{ objectPosition: 'center center' }}
          />
        </div>

        {/* Neon rim light */}
        <div
          className="ww-hero-rim-pulse ww-ambient-motion absolute inset-0 pointer-events-none"
          style={{
            background:
              'radial-gradient(ellipse 75% 85% at 50% 45%, transparent 20%, rgba(127, 0, 255, 0.25) 50%, rgba(0, 210, 255, 0.2) 65%, transparent 85%)',
            maskImage:
              'radial-gradient(ellipse 68% 82% at 50% 45%, black 0%, transparent 80%)',
            WebkitMaskImage:
              'radial-gradient(ellipse 68% 82% at 50% 45%, black 0%, transparent 80%)',
            mixBlendMode: 'screen',
            opacity: 0.4,
          }}
        />

        {/* Edge accent */}
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              'radial-gradient(ellipse 50% 60% at 50% 45%, rgba(139, 92, 246, 0.2) 0%, transparent 60%)',
            maskImage:
              'radial-gradient(ellipse 68% 82% at 50% 45%, black 0%, transparent 75%)',
            WebkitMaskImage:
              'radial-gradient(ellipse 68% 82% at 50% 45%, black 0%, transparent 75%)',
          }}
        />

        {/* Holographic rings */}
        {[0, 1].map((i) => (
          <div
            key={`ring-${i}`}
            className="ww-hero-ring ww-ambient-motion absolute pointer-events-none"
            style={{
              left: '50%',
              top: '45%',
              '--ww-hero-ring-delay': `${i * 4}s`,
            } as CSSProperties}
          >
            <div
              className="rounded-full"
              style={{
                width: '360px',
                height: '360px',
                border: '1px solid',
                borderColor:
                  i === 0 ? 'rgba(127, 0, 255, 0.3)' : 'rgba(0, 210, 255, 0.3)',
              }}
            />
          </div>
        ))}

        <Particles count={12} />

        {/* Scan line */}
        <div
          className="ww-hero-scan-line ww-ambient-motion absolute inset-x-0 top-[15%] h-px pointer-events-none opacity-30"
          style={{
            background:
              'linear-gradient(to right, transparent, rgba(0, 210, 255, 0.5), transparent)',
          }}
        />
      </div>

      <div className={showCards ? 'contents' : 'hidden'}>
      {/* Data Cards */}
      <m.div
        initial={settledEntrance ? false : { opacity: 0, scale: 0.8 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ delay: 0.8, duration: 0.8, type: 'spring' }}
        className="absolute top-3 left-1 md:top-6 md:left-2 w-32 sm:w-44 md:w-56 z-10 group"
      >
        <div className="relative p-2.5 md:p-5 rounded-2xl bg-background/95 backdrop-blur-md border border-primary/25 overflow-hidden shadow-lg shadow-black/10" style={{ transform: 'translateZ(0)' }}>
          <div className="absolute top-0 right-0 w-16 h-16 bg-primary/20 blur-2xl rounded-full pointer-events-none" />
          <div className="flex items-start justify-between mb-3 md:mb-4 relative z-10">
            <div>
              <div className="text-[9px] sm:text-[10px] md:text-xs uppercase tracking-wider text-primary/60 font-medium mb-0.5">
                Google Ads
              </div>
              <div className="text-[10px] sm:text-sm md:text-base text-muted-foreground/75 leading-tight">
                total ad spend
              </div>
            </div>
            <m.div
              className="w-7 h-7 md:w-9 md:h-9 rounded-lg bg-primary/10 flex items-center justify-center border border-primary/30"
              {...hoverProps}
            >
              <PlatformMark platform="ads" tone={google ? 'color' : 'white'} size={18} />
            </m.div>
          </div>
          <m.div
            className="text-lg sm:text-2xl md:text-3xl font-semibold md:font-bold text-primary mb-2.5 md:mb-4 relative z-10 tracking-[-0.02em]"
            initial={settledEntrance ? false : { scale: 0.5, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ delay: 1.2, duration: 0.5 }}
          >
            $800,000+
          </m.div>
          <div className="flex items-center gap-1.5 md:gap-2 relative z-10">
            <m.div
              className="flex-1 h-0.5 md:h-1 rounded-full bg-primary/20 overflow-hidden"
              initial={settledEntrance ? false : { scaleX: 0 }}
              animate={{ scaleX: 1 }}
              transition={{ delay: 1.4, duration: 0.8 }}
              style={{ willChange: 'transform' }}
            >
              <m.div
                className="h-full bg-gradient-to-r from-primary to-accent rounded-full"
                initial={settledEntrance ? false : { scaleX: 0 }}
                animate={{ scaleX: 0.85 }}
                transition={{ delay: 1.6, duration: 0.8 }}
                style={{ transformOrigin: 'left', willChange: 'transform' }}
              />
            </m.div>
            <span className="text-[9px] sm:text-[10px] md:text-xs text-primary font-medium">
              +120%
            </span>
          </div>
        </div>
      </m.div>

      <m.div
        initial={settledEntrance ? false : { opacity: 0, scale: 0.8 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ delay: 0.9, duration: 0.8, type: 'spring' }}
        className="absolute top-1 right-1 md:top-4 md:right-4 w-28 sm:w-36 md:w-44 z-10 group"
      >
        <div className="relative p-2.5 md:p-5 rounded-2xl bg-background/95 backdrop-blur-md border border-accent/25 overflow-hidden shadow-lg shadow-black/10" style={{ transform: 'translateZ(0)' }}>
          <div
            className="ww-hero-card-glow ww-ambient-motion absolute -top-8 -right-8 w-24 h-24 pointer-events-none"
          >
            <div className="h-full w-full rounded-full bg-accent/20 blur-3xl" />
          </div>
          <div className="flex items-start justify-between mb-2 md:mb-3 relative z-10">
            <div>
              <div className="text-[9px] sm:text-[10px] md:text-xs uppercase tracking-wider text-accent/60 font-medium mb-0.5">
                ROAS
              </div>
              <div className="text-[10px] sm:text-sm md:text-base text-muted-foreground/75 leading-tight">
                в среднем
              </div>
            </div>
            <m.div
              className="w-7 h-7 md:w-9 md:h-9 rounded-lg bg-accent/10 flex items-center justify-center border border-accent/30"
              {...hoverPropsMinus}
            >
              <BarChart3 className="w-3 h-3 md:w-4 md:h-4 text-accent" />
            </m.div>
          </div>
          <m.div
            className="break-words text-lg sm:text-2xl md:text-3xl font-semibold md:font-bold text-accent mb-2 md:mb-3 relative z-10 leading-none tracking-[-0.02em]"
            initial={settledEntrance ? false : { scale: 0.5, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ delay: 1.3, duration: 0.5 }}
          >
            6.2
          </m.div>
          <svg
            className="w-full h-4 md:h-6 relative z-10"
            viewBox="0 0 60 20"
            preserveAspectRatio="none"
          >
            <m.path
              d="M 0,15 L 15,12 L 30,8 L 45,5 L 60,3"
              stroke="url(#sparkGradient)"
              strokeWidth="2"
              fill="none"
              strokeLinecap="round"
              initial={settledEntrance ? false : { pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={{ delay: 1.5, duration: 1.2 }}
            />
            <defs>
              <linearGradient id="sparkGradient" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%"   stopColor="#00d2ff" stopOpacity="0.5" />
                <stop offset="100%" stopColor="#00d2ff" />
              </linearGradient>
            </defs>
          </svg>
        </div>
      </m.div>

      <m.div
        initial={settledEntrance ? false : { opacity: 0, scale: 0.8 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ delay: 1.0, duration: 0.8, type: 'spring' }}
        className="absolute bottom-8 left-1 md:bottom-10 md:left-4 w-32 sm:w-44 md:w-56 z-10 group"
      >
        <div className="relative p-2.5 md:p-5 rounded-2xl bg-background/95 backdrop-blur-md border border-secondary/25 overflow-hidden shadow-lg shadow-black/10" style={{ transform: 'translateZ(0)' }}>
          <div className="absolute top-0 left-0 w-8 h-8 border-t-2 border-l-2 border-secondary/40 rounded-tl-2xl pointer-events-none" />
          <div className="absolute bottom-0 right-0 w-8 h-8 border-b-2 border-r-2 border-secondary/40 rounded-br-2xl pointer-events-none" />
          <div className="absolute bottom-0 left-0 w-20 h-20 bg-secondary/20 blur-3xl rounded-full pointer-events-none" />
          <div className="flex items-start justify-between mb-3 md:mb-4 relative z-10">
            <div>
              <div className="text-[9px] sm:text-[10px] md:text-xs uppercase tracking-wider text-secondary/60 font-medium mb-0.5">
                Meta Ads
              </div>
              <div className="text-[10px] sm:text-sm md:text-base text-muted-foreground/75 leading-tight">
                total ad spend
              </div>
            </div>
            <m.div
              className="w-7 h-7 md:w-9 md:h-9 rounded-lg bg-secondary/10 flex items-center justify-center border border-secondary/30"
              {...hoverProps}
            >
              <PlatformMark platform="meta" tone={google ? 'color' : 'white'} size={18} />
            </m.div>
          </div>
          <m.div
            className="text-lg sm:text-2xl md:text-3xl font-semibold md:font-bold text-secondary mb-2.5 md:mb-4 relative z-10 tracking-[-0.02em]"
            initial={settledEntrance ? false : { scale: 0.5, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ delay: 1.4, duration: 0.5 }}
          >
            $1,200,000+
          </m.div>
          <div className="flex items-center gap-1 md:gap-1.5 relative z-10">
            {[80, 95, 100, 70, 90].map((scale, i) => (
              <m.div
                key={i}
                className="w-1 md:w-1.5 rounded-full bg-secondary/30"
                style={{ height: `${scale}%` }}
                initial={settledEntrance ? false : { scaleY: 0 }}
                animate={{ scaleY: 1 }}
                transition={{ delay: 1.6 + i * 0.1, duration: 0.4 }}
              >
                <m.div
                  className="w-full bg-gradient-to-t from-secondary to-accent rounded-full"
                  initial={settledEntrance ? false : { height: 0 }}
                  animate={{ height: '100%' }}
                  transition={{ delay: 1.8 + i * 0.1, duration: 0.4 }}
                />
              </m.div>
            ))}
          </div>
        </div>
      </m.div>

      <m.div
        initial={settledEntrance ? false : { opacity: 0, scale: 0.8 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ delay: 1.1, duration: 0.8, type: 'spring' }}
        className="absolute bottom-16 right-1 md:bottom-20 md:right-2 w-24 sm:w-32 md:w-40 z-10 group"
      >
        <div className="relative p-2.5 md:p-4 rounded-2xl bg-background/95 backdrop-blur-md border border-primary/25 overflow-hidden shadow-lg shadow-black/10" style={{ transform: 'translateZ(0)' }}>
          <div
            className="ww-hero-card-glow ww-ambient-motion absolute inset-0 bg-gradient-radial from-primary/20 via-transparent to-transparent pointer-events-none"
            style={{
              '--ww-hero-card-glow-duration': '2s',
              '--ww-hero-card-glow-scale': '1.3',
              '--ww-hero-card-glow-peak': '0.6',
            } as CSSProperties}
          />
          <div className="flex items-center justify-between mb-2 md:mb-3 relative z-10">
            <div className="text-[9px] sm:text-[10px] md:text-xs uppercase tracking-wider text-primary/60 font-medium">
              сред. ROI
            </div>
            <m.div
              className="relative w-6 h-6 md:w-8 md:h-8 rounded-lg bg-primary/10 flex items-center justify-center border border-primary/30"
              {...hoverPropsNoRotate}
            >
              <span className="ww-hero-glow-loop ww-ambient-motion absolute inset-0 -z-10 rounded-lg" aria-hidden="true" />
              <Sparkles className="w-3 h-3 md:w-4 md:h-4 text-primary" />
            </m.div>
          </div>
          <m.div
            className="text-2xl sm:text-4xl md:text-5xl font-semibold md:font-bold text-primary relative z-10 leading-none tracking-[-0.03em]"
            initial={settledEntrance ? false : { scale: 0.5, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ delay: 1.5, duration: 0.5 }}
          >
            240%
          </m.div>
          <m.div
            className="mt-2 md:mt-3 h-0.5 bg-gradient-to-r from-primary via-accent to-transparent rounded-full relative z-10"
            initial={settledEntrance ? false : { scaleX: 0 }}
            animate={{ scaleX: 1 }}
            transition={{ delay: 1.7, duration: 0.8 }}
            style={{ transformOrigin: 'left', willChange: 'transform' }}
          />
        </div>
      </m.div>

      {/* Connection lines */}
      <svg
        className="absolute inset-0 w-full h-full pointer-events-none"
        style={{ zIndex: 5 }}
      >
        {LINE_PATHS.map((d, i) => (
          <m.path
            key={i}
            initial={settledEntrance ? false : { pathLength: 0, opacity: 0 }}
            animate={{ pathLength: 1, opacity: 0.3 }}
            transition={{ delay: 2 + i * 0.1, duration: 1.5 }}
            d={d}
            stroke="url(#lineGradient)"
            strokeWidth="1"
            fill="none"
            strokeDasharray="3,3"
          />
        ))}
        <defs>
          <linearGradient id="lineGradient" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%"   stopColor="#7f00ff" stopOpacity="0.4" />
            <stop offset="50%"  stopColor="#8b5cf6" stopOpacity="0.6" />
            <stop offset="100%" stopColor="#00d2ff" stopOpacity="0.4" />
          </linearGradient>
        </defs>
      </svg>
      </div>

      <div className="absolute inset-0 rounded-3xl border border-primary/30 pointer-events-none shadow-2xl shadow-primary/20" />
    </m.div>
  );
});
RightPanel.displayName = 'RightPanel';

export type HeroVisual = 'default' | 'meta-apps' | 'portrait' | 'cosmic';

function Hero({
  content: contentProp = defaultHeroContent,
  visual = 'default',
  google = false,
  contentKey = null,
  secondaryTarget = 'cases',
  staticMotion: staticMotionProp = false,
  settledEntrance = false,
  scene,
}: {
  content?: HeroContent;
  visual?: HeroVisual;
  google?: boolean;
  contentKey?: string | null;
  secondaryTarget?: 'cases' | 'services';
  /**
   * Замораживает фоновое движение: частицы, кольца, пульсацию пятен. Нужен
   * предпросмотру редактора — там бесконечная анимация только жрёт кадры и
   * мешает разглядывать текст.
   */
  staticMotion?: boolean;
  /** Build-time first screen is already visible; do not hide it at hand-off. */
  settledEntrance?: boolean;
  /** Shared scene rendered synchronously by the static page generator. */
  scene?: ReactNode;
}) {
  const content = useSiteSection(contentKey, 'hero', contentProp);
  const sectionRef     = useRef<HTMLElement>(null);
  const prefersReduced = useHeroReducedMotion();
  const { scrollToWhenReady } = useScrollTo();

  const scrollToContact = useCallback(() => {
    scrollToWhenReady('contact', { offset: 88, attempts: 20, intervalMs: 80 });
  }, [scrollToWhenReady]);

  const scrollToCases = useCallback(() => {
    scrollToWhenReady(secondaryTarget, { offset: 88, attempts: 20, intervalMs: 80 });
  }, [scrollToWhenReady, secondaryTarget]);

  const isMetaApps = visual === 'meta-apps';
  const isCosmic = visual === 'cosmic';
  // Без фонового движения рисуется только предпросмотр редактора. Раньше сюда
  // же попадал Meta Apps на телефоне, и первый экран на смартфоне выходил
  // полностью неподвижным: ни блика, ни парения чеков, ни пульсации пятен.
  // Петли здесь композитные, а тяжёлый параллакс от прокрутки на телефоне
  // по-прежнему выключен внутри самого визуала.
  const freezeMotion = staticMotionProp || Boolean(prefersReduced);
  // Телефон получает ровно то же движение, что и десктоп: петли считает
  // композитор, а не главный поток, поэтому «облегчение» больше не означает
  // выключенную анимацию. Пауза за пределами экрана и на время прокрутки —
  // через data-атрибут, чтобы React не перерисовывал хиро на каждый скролл.
  const motionAllowed = !prefersReduced && !freezeMotion;
  // Видимость пишется атрибутом прямо на секцию. Значение в состоянии React
  // перерисовывало весь первый экран каждый раз, когда его край пересекал
  // границу — ровно в кадре, где страница движется.
  useAmbientVisibility(sectionRef);
  // Признак «движение запрещено» тоже ставится после монтирования, а не в
  // разметке: `prefers-reduced-motion` известен только браузеру, а первый
  // экран приходит готовым из HTML сборки и гидратируется — атрибут из
  // рендера разошёлся бы с разметкой у тех, кто просит меньше движения.
  useEffect(() => {
    const section = sectionRef.current;
    if (!section) return;
    if (motionAllowed) section.removeAttribute('data-hero-ambient');
    else section.setAttribute('data-hero-ambient', 'off');
  }, [motionAllowed]);

  // Космическая сцена живёт по своей разметке: она занимает весь блок, а текст
  // ложится поверх неё. Вписывать её в общую сетку из двух колонок нельзя —
  // сцена должна доходить до краёв экрана, а сетка ограничена контейнером.
  if (isCosmic) {
    return (
      <section
        id="hero"
        ref={sectionRef}
        className="cosmic-hero pt-0 min-[901px]:pt-20"
      >
        <Suspense fallback={<CosmicHeroFallback />}>
          {scene ?? <CosmicHeroScene active={motionAllowed} hydrating={settledEntrance} />}
        </Suspense>

        <div className="cosmic-copy">
          <div className="cosmic-copy-inner">
            <LeftContent
              onScrollToContact={scrollToContact}
              onScrollToCases={scrollToCases}
              secondaryTarget={secondaryTarget}
              content={content}
              staticMotion={freezeMotion}
              settledEntrance={settledEntrance}
              statsVariant="default"
            />
          </div>
        </div>
      </section>
    );
  }

  return (
    <section
      id="hero"
      ref={sectionRef}
      className={`relative min-h-screen flex items-center justify-center overflow-hidden pt-16 md:pt-20 ${isMetaApps ? 'meta-apps-page-hero bg-[#08090e]' : ''}`}
    >
      <BackgroundOrbs staticMotion={freezeMotion} />

      <div className={`relative z-10 mx-auto w-full px-4 sm:px-6 lg:px-8 py-12 md:py-20 ${isMetaApps ? 'max-w-[1460px]' : 'max-w-7xl'}`}>
        <div className={`grid ${isMetaApps ? 'items-start gap-5 md:gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(460px,0.95fr)] lg:gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(560px,1.1fr)] xl:gap-14' : 'items-center gap-8 md:gap-12 lg:grid-cols-2'}`}>
          {/* Полоса показателей Meta Apps на телефоне стоит под визуалом, на
              широком экране — внутри колонки текста. Раньше это решал JS по
              ширине окна; теперь обе полосы в разметке, а показывает нужную
              CSS (`max-md:hidden` / `md:hidden`): разметка одинакова на сборке
              и в браузере, и гидратация первого экрана ничего не перестраивает. */}
          <LeftContent
            onScrollToContact={scrollToContact}
            onScrollToCases={scrollToCases}
              secondaryTarget={secondaryTarget}
            content={content}
            mobileFirst={isMetaApps}
            google={google}
            staticMotion={freezeMotion}
            settledEntrance={settledEntrance}
            statsVariant={isMetaApps ? 'meta-apps' : 'default'}
            statsClassName={isMetaApps ? 'max-md:hidden' : ''}
          />
          {isMetaApps ? (
            <Suspense fallback={<div className="order-2 h-[720px] md:h-[760px] lg:h-[690px]" />}>
              <MetaAppsHeroVisual motionAllowed={motionAllowed} settled={settledEntrance} />
            </Suspense>
          ) : (
            <RightPanel showCards={visual !== 'portrait'} settledEntrance={settledEntrance || freezeMotion} google={google} />
          )}
          {isMetaApps && (
            <MetaAppsStatsStrip
              stats={content.stats}
              className="order-3 md:hidden"
              staticMotion
            />
          )}
        </div>
      </div>
    </section>
  );
}

export default memo(Hero);
