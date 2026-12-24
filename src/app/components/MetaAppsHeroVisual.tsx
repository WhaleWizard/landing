import {
  memo,
  startTransition,
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import {
  BatteryFull,
  ChartNoAxesCombined,
  Check,
  Download,
  History,
  RefreshCw,
  ShoppingCart,
  SignalHigh,
  UserRound,
  Wifi,
} from 'lucide-react';
import {
  m,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
  type MotionValue,
} from 'motion/react';
import { useIsomorphicLayoutEffect } from '../utils/isomorphicLayoutEffect';
// import './meta-apps-hero.css' -> consolidated into src/styles/index.css for single-stylesheet SSR CRP

type MetaAppsHeroVisualProps = {
  /**
   * Разрешено ли движение вообще: предпросмотр редактора и `prefers-reduced-motion`
   * его запрещают. Видимость визуал определяет сам — иначе значение пришлось бы
   * держать в состоянии родителя, и весь хиро перерисовывался бы на каждом
   * пересечении границы экрана.
   */
  motionAllowed: boolean;
  /**
   * Первый экран уже лежит в HTML сборки и гидратируется: телефон, чеки и
   * штампы видны сразу, без появления. Постоянные петли (блик, парение)
   * при этом остаются — их запускает наблюдатель видимости, как и прежде.
   */
  settled?: boolean;
};

type MetaAppsVisualStyle = CSSProperties & {
  '--meta-phone-aperture-mask': string;
};

type EventRowProps = {
  index: number;
  icon: ReactNode;
  label: string;
  status: string;
  reveal: boolean;
  reduced: boolean;
  subtle: boolean;
};

type ReceiptProps = {
  index: number;
  number: string;
  event: string;
  status: ReactNode;
  mark?: 'check' | 'stamp';
  reveal: boolean;
  reduced: boolean;
  subtle: boolean;
  parallax: boolean;
  // Именно MotionValue<number>, а не ReturnType<typeof useTransform>: у
  // перегруженного useTransform последняя подпись даёт MotionValue<unknown>,
  // а MotionValue инвариантен — со строгой проверкой числовое значение в него
  // не подставляется. Правка только в типе, анимация не меняется.
  scrollY: MotionValue<number>;
};

/**
 * Траектории парения чеков. Сами петли живут в CSS (`meta-apps-hero.css`,
 * `meta-apps-receipt-float-1..3`) — композитор ведёт их без участия JS.
 * Числа оставлены здесь как источник правды: тест сверяет CSS с ними.
 */
export const FLOAT_PATHS = [
  {
    y: [0, -9, 5, -4, 0],
    rotate: [0, -0.7, 0.85, -0.35, 0],
    duration: 5.4,
  },
  {
    y: [0, 7, -6, 4, 0],
    rotate: [0, 0.8, -0.65, 0.45, 0],
    duration: 6.3,
  },
  {
    y: [0, -6, 9, -3, 0],
    rotate: [0, -0.8, 0.95, -0.4, 0],
    duration: 7.1,
  },
] as const;

/*
 * Наклоны чеков. Раньше все три были завалены в одну сторону (4.2 / 9.8 / 6.1)
 * и читались как ровная стопка. Теперь разнобой: первый валится влево, второй
 * вправо сильнее телефона, третий почти прямой. Корпус телефона в рендере
 * наклонён примерно на 11 градусов вправо — второй чек держит этот же угол,
 * чтобы разнобой не выглядел случайным.
 */
const RECEIPT_POSES = [
  { rotateZ: -6.5, rotateX: 2.4, rotateY: -7.5, translateZ: 10 },
  { rotateZ: 11.5, rotateX: -1.8, rotateY: -13.5, translateZ: 20 },
  { rotateZ: 2.5, rotateX: 3.4, rotateY: -9.5, translateZ: 13 },
] as const;

function EventRow({ index, icon, label, status, reveal, reduced, subtle }: EventRowProps) {
  const hiddenX = subtle ? -4 : -10;

  return (
    <m.div
      className="meta-phone-event"
      initial={reduced ? false : { opacity: 0, x: hiddenX }}
      animate={reduced ? undefined : { opacity: reveal ? 1 : 0, x: reveal ? 0 : hiddenX }}
      transition={{
        delay: reduced ? 0 : subtle ? 0.2 + index * 0.08 : 0.48 + index * 0.14,
        duration: subtle ? 0.32 : 0.45,
      }}
    >
      <div className="meta-phone-event__node" />
      <div className="meta-phone-event__icon">{icon}</div>
      <div className="meta-phone-event__copy">
        <strong>{label}</strong>
        <span>{status}</span>
      </div>
    </m.div>
  );
}

function PhoneNotification({
  icon,
  title,
  subtitle,
  delay,
  reveal,
  reduced,
  subtle,
}: {
  icon: ReactNode;
  title: ReactNode;
  subtitle: string;
  delay: number;
  reveal: boolean;
  reduced: boolean;
  subtle: boolean;
}) {
  const hiddenY = subtle ? 7 : 16;
  const hiddenScale = subtle ? 0.985 : 0.97;

  return (
    <m.div
      className="meta-phone-notification"
      initial={reduced ? false : { opacity: 0, y: hiddenY, scale: hiddenScale }}
      animate={{
        opacity: reveal ? 1 : 0,
        y: reveal ? 0 : hiddenY,
        scale: reveal ? 1 : hiddenScale,
      }}
      transition={{
        delay: reduced ? 0 : subtle ? delay * 0.48 : delay,
        duration: subtle ? 0.38 : 0.55,
        type: 'spring',
        bounce: subtle ? 0.06 : 0.14,
      }}
    >
      <span className="meta-phone-notification__dot" />
      <div className="meta-phone-notification__icon">{icon}</div>
      <div className="meta-phone-notification__copy">
        <strong>{title}</strong>
        <span>{subtitle}</span>
      </div>
      <span className="meta-phone-notification__time">сейчас</span>
    </m.div>
  );
}

function PhoneScreen({
  reveal,
  reduced,
  subtle,
}: {
  reveal: boolean;
  reduced: boolean;
  subtle: boolean;
}) {
  return (
    <div className="meta-phone-screen">
      <div className="meta-phone-island">
        <span />
      </div>

      <div className="meta-phone-statusbar">
        <span>9:41</span>
        <div>
          <SignalHigh />
          <Wifi />
          <BatteryFull />
        </div>
      </div>

      <div className="meta-phone-content">
        <div className="meta-phone-heading">
          <History />
          <span>События приложения</span>
        </div>

        <div className="meta-phone-events">
          <m.div
            className="meta-phone-events__line"
            initial={reduced ? false : { scaleY: 0 }}
            animate={reduced ? undefined : { scaleY: reveal ? 1 : 0 }}
            transition={{
              delay: reduced ? 0 : subtle ? 0.16 : 0.42,
              duration: subtle ? 0.58 : 0.95,
              ease: 'easeOut',
            }}
          />
          {/* Бегущая точка по линии событий: петля описана в CSS
              (meta-apps-hero.css, `meta-apps-pulse`), её ведёт композитор.
              Пауза вне экрана и в скрытой вкладке — классом ww-ambient-motion. */}
          <div className="meta-phone-events__pulse ww-ambient-motion" />

          <EventRow
            index={0}
            icon={<Download />}
            label="INSTALL"
            status="получено"
            reveal={reveal}
            reduced={reduced}
            subtle={subtle}
          />
          <EventRow
            index={1}
            icon={<UserRound />}
            label="SIGN_UP"
            status="получено"
            reveal={reveal}
            reduced={reduced}
            subtle={subtle}
          />
          <EventRow
            index={2}
            icon={<ShoppingCart />}
            label="PURCHASE"
            status="передано в Meta"
            reveal={reveal}
            reduced={reduced}
            subtle={subtle}
          />
          <EventRow
            index={3}
            icon={<RefreshCw />}
            label="SUBSCRIPTION_RENEWED"
            status="сервер"
            reveal={reveal}
            reduced={reduced}
            subtle={subtle}
          />
        </div>

        <div className="meta-phone-notifications">
          <PhoneNotification
            icon={<ShoppingCart />}
            title={<>Покупка передана в Meta</>}
            subtitle="Событие получено"
            delay={1.15}
            reveal={reveal}
            reduced={reduced}
            subtle={subtle}
          />
          <PhoneNotification
            icon={<ChartNoAxesCombined />}
            title={
              <>
                Кампания обучается
                <br />
                на ценности
              </>
            }
            subtitle="Оптимизация включена"
            delay={1.38}
            reveal={reveal}
            reduced={reduced}
            subtle={subtle}
          />
        </div>

        <m.div
          className="meta-phone-final-status"
          initial={reduced ? false : { opacity: 0, y: subtle ? 6 : 12 }}
          animate={reduced ? undefined : { opacity: reveal ? 1 : 0, y: reveal ? 0 : subtle ? 6 : 12 }}
          transition={{
            delay: reduced ? 0 : subtle ? 0.78 : 1.72,
            duration: subtle ? 0.34 : 0.5,
            ease: 'easeOut',
          }}
        >
          <span className="meta-phone-final-status__icon">
            <Check />
          </span>
          <span>Дедупликация выполнена</span>
        </m.div>
      </div>

      <div className="meta-phone-home-indicator" />

      {/* Блик по экрану: те же 2,8 с хода и 5,5 с паузы, но в CSS-петле —
          на главном потоке он стоил по кадру на каждый тик. */}
      <div className="meta-phone-reflection ww-ambient-motion" />
    </div>
  );
}

function Receipt({
  index,
  number,
  event,
  status,
  mark,
  reveal,
  reduced,
  subtle,
  parallax,
  scrollY,
}: ReceiptProps) {
  const pose = RECEIPT_POSES[index];
  const hiddenX = subtle ? 14 : 34;
  const hiddenScale = subtle ? 0.98 : 0.94;

  return (
    <m.div
      className={`meta-receipt-slot meta-receipt-slot--${index + 1}`}
      style={{ y: parallax ? scrollY : 0 }}
    >
      <m.div
        initial={reduced ? false : { opacity: 0, x: hiddenX, scale: hiddenScale }}
        animate={{
          opacity: reveal ? 1 : 0,
          x: reveal ? 0 : hiddenX,
          scale: reveal ? 1 : hiddenScale,
        }}
        transition={{
          delay: reduced ? 0 : subtle ? 0.22 + index * 0.1 : 0.56 + index * 0.16,
          duration: subtle ? 0.5 : 0.68,
          type: 'spring',
          bounce: subtle ? 0.08 : 0.18,
        }}
      >
        <div
          className="meta-receipt-angle"
          style={{
            transform:
              `perspective(920px) rotateX(${pose.rotateX}deg) rotateY(${pose.rotateY}deg) ` +
              `rotateZ(${pose.rotateZ}deg) translateZ(${pose.translateZ}px)`,
          }}
        >
          {/*
            Парение чека — CSS-петля `meta-apps-receipt-float-<n>` с теми же
            точками, длительностью и задержкой, что раньше крутил motion на
            главном потоке (FLOAT_PATHS ниже — её источник, тест сверяет).
          */}
          <article
            className={`meta-receipt meta-receipt--float-${index + 1} ww-ambient-motion`}
            style={{
              backgroundImage:
                'linear-gradient(115deg, rgba(255, 255, 255, 0.34), transparent 34%, rgba(88, 77, 56, 0.07) 100%), var(--meta-receipt-paper-texture)',
            }}
          >
            <div className="meta-receipt__header">
              <span>EVENT RECEIPT</span>
              <span>{`№ ${number}`}</span>
            </div>
            <div className="meta-receipt__rule" />
            <strong className="meta-receipt__event">{event}</strong>
            <div className="meta-receipt__status">{status}</div>
            <div className="meta-receipt__dotted-rule" />
            <div className="meta-receipt__server">Сервер&nbsp;&nbsp;Meta</div>
            <div className="meta-receipt__date">
              <span>26.07.2026</span>
              <span>09:41</span>
            </div>

            {mark === 'check' && (
              <m.img
                className="meta-receipt__check-image"
                src="/images/meta-verification-stamp.webp"
                alt=""
                width={200}
                height={201}
                decoding="async"
                draggable={false}
                loading="lazy"
                initial={reduced ? false : { opacity: 0, scale: 0.55, rotate: -18 }}
                animate={reduced ? undefined : { opacity: reveal ? 0.72 : 0, scale: reveal ? 1 : 0.55, rotate: -7 }}
                transition={{
                  delay: reduced ? 0 : subtle ? 0.72 : 1.45,
                  duration: subtle ? 0.36 : 0.5,
                  type: 'spring',
                  bounce: subtle ? 0.12 : 0.3,
                }}
              />
            )}

            {mark === 'stamp' && (
              <m.img
                className="meta-receipt__stamp-image"
                src="/images/meta-transfer-stamp.webp"
                alt=""
                width={320}
                height={136}
                decoding="async"
                draggable={false}
                loading="lazy"
                initial={reduced ? false : { opacity: 0, scale: 1.35, rotate: -10 }}
                animate={{
                  opacity: reveal ? 0.78 : 0,
                  scale: reveal ? [1.35, 0.92, 1] : 1.35,
                  rotate: -5,
                }}
                transition={{
                  delay: reduced ? 0 : subtle ? 0.82 : 1.62,
                  duration: subtle ? 0.34 : 0.44,
                  times: [0, 0.62, 1],
                  ease: 'easeOut',
                }}
              />
            )}
          </article>
        </div>
      </m.div>
    </m.div>
  );
}

const MOBILE_STATIC_MEDIA = '(max-width: 767px), (hover: none) and (pointer: coarse)';

/** Ширина, в которой нарисован экран телефона: под неё считается масштаб. */
const PHONE_DESIGN_WIDTH = 770;
const PHONE_SCALE_PROPERTY = '--meta-phone-scale';
/** Запасное значение до первого замера — то же, что стояло в состоянии. */
const PHONE_SCALE_FALLBACK = 0.48;

function useMobileViewport(hydrating: boolean) {
  // Во время гидратации первого экрана первый рендер обязан совпасть с
  // серверным, где ширина окна неизвестна; настоящее значение приходит из
  // эффекта сразу после монтирования.
  const [mobile, setMobile] = useState(
    () => typeof window !== 'undefined' && !hydrating && window.matchMedia(MOBILE_STATIC_MEDIA).matches,
  );

  useEffect(() => {
    const query = window.matchMedia(MOBILE_STATIC_MEDIA);
    const sync = () => { startTransition(() => { setMobile(query.matches); }); };
    sync();
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  }, []);

  return mobile;
}

const MetaAppsHeroVisual = memo(({ motionAllowed, settled = false }: MetaAppsHeroVisualProps) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const phoneAnchorRef = useRef<HTMLDivElement>(null);
  const pointerFrameRef = useRef(0);
  const pointerPointRef = useRef<{ x: number; y: number } | null>(null);
  const [onScreen, setOnScreen] = useState(false);
  const reduced = Boolean(useReducedMotion());
  const mobile = useMobileViewport(settled);
  // `motionAllowed` is also used by the admin preview. Do not let the
  // touch-sized variant reintroduce entrance motion into an explicitly static
  // frame.
  const motionOff = reduced || !motionAllowed;
  const subtleMotion = mobile && !motionOff;
  // Появление отключается и при уменьшенном движении, и когда первый экран
  // уже показан из HTML: в обоих случаях элементы рисуются сразу готовыми.
  const entranceOff = motionOff || settled;

  // Наблюдение живёт здесь, а не в Hero: перерисовывается только сам визуал,
  // а не весь первый экран вместе с заголовком и кнопками.
  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof IntersectionObserver === 'undefined') {
      startTransition(() => { setOnScreen(true); });
      return undefined;
    }
    const observer = new IntersectionObserver(
      ([entry]) => { startTransition(() => { setOnScreen(Boolean(entry?.isIntersecting)); }); },
      { rootMargin: '0px 0px -10% 0px', threshold: 0 },
    );
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  const inView = motionAllowed && onScreen;
  // Параллакс на телефоне остаётся выключенным: он считается от курсора и от
  // положения прокрутки, то есть работает ровно в те кадры, которые нужны
  // самой прокрутке. А постоянные петли — блик по экрану и парение чеков —
  // идут и на телефоне: их ведёт композитор, и без них первый экран выглядел
  // мёртвым именно на смартфоне.
  const parallaxEnabled = inView && !motionOff && !mobile;
  // A frozen preview must still show the visual rather than leaving all
  // nested layers at their hidden entrance state.
  const reveal = entranceOff || inView || mobile;

  /**
   * Экран телефона нарисован в своих 770 px и ужимается под реальную ширину
   * подставки. Масштаб едет CSS-переменной, а не состоянием React.
   *
   * Так было раньше и почему это дорого: каждый замер читал геометрию через
   * `getBoundingClientRect()` — то есть заставлял браузер пересчитать всю
   * раскладку — и тут же вызывал `setState`, перерисовывая сцену целиком.
   * Наблюдатель размеров срабатывает на каждую подгрузившуюся картинку и на
   * каждый доехавший шрифт, поэтому на телефоне первая загрузка тратила на
   * этот замер больше секунды процессорного времени.
   *
   * Теперь ширина берётся из самого события наблюдателя (браузер её уже
   * измерил), значение округляется до тысячных, и одинаковый масштаб не
   * трогает страницу вовсе. Внешне ничего не меняется: то же число в том же
   * `transform: scale()`.
   */
  useIsomorphicLayoutEffect(() => {
    const anchor = phoneAnchorRef.current;
    if (!anchor) return undefined;
    if (typeof CSS !== 'undefined' && CSS.supports('transform', 'scale(calc(1px / 1px))') && CSS.supports('width', '1cqw')) return undefined;

    let applied = 0;
    const apply = (width: number) => {
      if (!(width > 0)) return;
      const next = Math.round((width / PHONE_DESIGN_WIDTH) * 100000) / 100000;
      if (next === applied) return;
      applied = next;
      anchor.style.setProperty(PHONE_SCALE_PROPERTY, String(next));
    };

    const initialWidth = anchor.clientWidth || anchor.offsetWidth;
    if (initialWidth > 0) apply(initialWidth);
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const box = Array.isArray(entry.borderBoxSize) ? entry.borderBoxSize[0] : undefined;
      apply(box ? box.inlineSize : entry.contentRect.width);
    });
    observer.observe(anchor);
    return () => observer.disconnect();
  }, []);

  const mouseX = useMotionValue(0);
  const mouseY = useMotionValue(0);
  const springX = useSpring(mouseX, { stiffness: 70, damping: 20, mass: 0.7 });
  const springY = useSpring(mouseY, { stiffness: 70, damping: 20, mass: 0.7 });
  const phoneTiltY = useTransform(springX, (value) =>
    Math.max(-1.2, Math.min(1.2, value * 0.004)),
  );
  const phoneTiltX = useTransform(springY, (value) =>
    Math.max(-0.8, Math.min(0.8, value * -0.003)),
  );

  const parallaxScrollY = useMotionValue(0);
  const phoneScrollY = useTransform(parallaxScrollY, [0, 900], [0, -22]);
  const receiptOneScrollY = useTransform(parallaxScrollY, [0, 900], [0, -18]);
  const receiptTwoScrollY = useTransform(parallaxScrollY, [0, 900], [0, -12]);
  const receiptThreeScrollY = useTransform(parallaxScrollY, [0, 900], [0, -25]);

  useEffect(() => {
    if (!parallaxEnabled) {
      parallaxScrollY.set(0);
      return;
    }

    let frame = 0;
    let lastClamped = -1;
    const update = () => {
      frame = 0;
      const clamped = Math.min(Math.max(window.scrollY, 0), 950);
      if (clamped !== lastClamped) {
        lastClamped = clamped;
        parallaxScrollY.set(clamped);
      }
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };

    update();
    window.addEventListener('scroll', schedule, { passive: true });
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule);
    };
  }, [parallaxEnabled, parallaxScrollY]);

  useEffect(() => {
    if (parallaxEnabled) return;
    if (pointerFrameRef.current) {
      window.cancelAnimationFrame(pointerFrameRef.current);
      pointerFrameRef.current = 0;
    }
    pointerPointRef.current = null;
    mouseX.set(0);
    mouseY.set(0);
  }, [mouseX, mouseY, parallaxEnabled]);

  useEffect(() => () => {
    if (pointerFrameRef.current) window.cancelAnimationFrame(pointerFrameRef.current);
  }, []);

  const handlePointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!parallaxEnabled || event.pointerType === 'touch') return;
      pointerPointRef.current = { x: event.clientX, y: event.clientY };
      if (pointerFrameRef.current) return;

      // A pen or high-refresh mouse can deliver 120–240 events per second.
      // Read layout and update MotionValues once per paint to avoid a forced
      // layout on every event while retaining the spring's feel.
      pointerFrameRef.current = window.requestAnimationFrame(() => {
        pointerFrameRef.current = 0;
        const point = pointerPointRef.current;
        const rect = containerRef.current?.getBoundingClientRect();
        if (!point || !rect) return;
        mouseX.set(point.x - rect.left - rect.width / 2);
        mouseY.set(point.y - rect.top - rect.height / 2);
      });
    },
    [mouseX, mouseY, parallaxEnabled],
  );

  const handlePointerLeave = useCallback(() => {
    if (pointerFrameRef.current) {
      window.cancelAnimationFrame(pointerFrameRef.current);
      pointerFrameRef.current = 0;
    }
    pointerPointRef.current = null;
    mouseX.set(0);
    mouseY.set(0);
  }, [mouseX, mouseY]);

  return (
    <m.div
      ref={containerRef}
      aria-hidden="true"
      className="meta-apps-visual"
      style={{
        position: 'relative',
        '--meta-phone-aperture-mask':
          'url("/images/meta-phone-screen-aperture-mask.png")',
        // Текстура чека выбирается в CSS по медиазапросу (meta-apps-hero.css):
        // ширина окна на сборке неизвестна, а разметка обязана совпасть.
      } as MetaAppsVisualStyle}
      initial={entranceOff ? false : { opacity: 0, x: subtleMotion ? 12 : 34 }}
      animate={entranceOff ? undefined : { opacity: 1, x: 0 }}
      transition={{
        duration: subtleMotion ? 0.52 : 0.75,
        delay: subtleMotion ? 0.06 : 0.18,
      }}
      onPointerMove={parallaxEnabled ? handlePointerMove : undefined}
      onPointerLeave={parallaxEnabled ? handlePointerLeave : undefined}
    >
      <div className="meta-apps-stage">
        <div className="meta-apps-stage__glow" />
        <div className="meta-apps-stage__floor" />
        <m.img
          className="meta-apps-stage__stone"
          src="/images/meta-hero-pedestal-rack.webp"
          srcSet="/images/meta-hero-pedestal-rack-mobile.webp 768w, /images/meta-hero-pedestal-rack-medium.webp 1152w, /images/meta-hero-pedestal-rack.webp 1536w"
          sizes="(max-width: 767px) 100vw, 768px"
          alt=""
          width={1536}
          height={1024}
          loading="eager"
          decoding="async"
          draggable={false}
          initial={entranceOff ? false : {
            opacity: 0,
            y: subtleMotion ? 10 : 26,
            scale: subtleMotion ? 0.99 : 0.97,
          }}
          animate={entranceOff ? undefined : { opacity: reveal ? 1 : 0, y: reveal ? 0 : 26, scale: reveal ? 1 : 0.97 }}
          transition={{
            delay: entranceOff ? 0 : subtleMotion ? 0.08 : 0.42,
            duration: subtleMotion ? 0.5 : 0.82,
            ease: 'easeOut',
          }}
        />

        <m.div
          ref={phoneAnchorRef}
          className="meta-phone-anchor"
          style={{ y: parallaxEnabled ? phoneScrollY : 0 }}
        >
          <m.div
            className="meta-phone-enter"
            initial={entranceOff ? false : {
              opacity: 0,
              y: subtleMotion ? 12 : 32,
              rotate: subtleMotion ? 0.6 : 2,
            }}
            animate={entranceOff ? undefined : { opacity: reveal ? 1 : 0, y: reveal ? 0 : 32, rotate: 0 }}
            transition={{
              delay: entranceOff ? 0 : subtleMotion ? 0.12 : 0.36,
              duration: subtleMotion ? 0.56 : 0.78,
              type: 'spring',
              bounce: subtleMotion ? 0.08 : 0.18,
            }}
          >
            <m.div
              className="meta-phone-object"
              style={parallaxEnabled ? { rotateX: phoneTiltX, rotateY: phoneTiltY } : undefined}
            >
              {/* Парение телефона: 5,8 с туда-обратно на 4 px — в CSS. */}
              <div className="meta-phone-float ww-ambient-motion">
                <div className="meta-phone-frame">
                  <div
                    className="meta-phone-canvas"
                    style={{ transform: `scale(var(${PHONE_SCALE_PROPERTY}, ${PHONE_SCALE_FALLBACK}))` }}
                  >
                    <div
                      className="meta-phone-aperture"
                      style={{
                        WebkitMaskImage: 'var(--meta-phone-aperture-mask)',
                        maskImage: 'var(--meta-phone-aperture-mask)',
                      }}
                    >
                      <div className="meta-phone-live-screen">
                        <PhoneScreen
                          reveal={reveal}
                          reduced={entranceOff}
                          subtle={subtleMotion}
                        />
                      </div>
                    </div>
                    <img
                      className="meta-phone-shell"
                      src="/images/meta-phone-3d-shell.webp"
                      srcSet="/images/meta-phone-3d-shell-mobile.webp 462w, /images/meta-phone-3d-shell-medium.webp 616w, /images/meta-phone-3d-shell.webp 770w"
                      sizes="(max-width: 767px) 210px, 385px"
                      alt=""
                      width={770}
                      height={1270}
                      loading="eager"
                      decoding="async"
                      fetchpriority="high"
                      draggable={false}
                    />
                  </div>
                </div>
              </div>
            </m.div>
          </m.div>
        </m.div>

        <Receipt
          index={0}
          number="001"
          event="INSTALL"
          status="получено"
          reveal={reveal}
          reduced={entranceOff}
          subtle={subtleMotion}
          parallax={parallaxEnabled}
          scrollY={receiptOneScrollY}
        />
        <Receipt
          index={1}
          number="002"
          event="SUBSCRIPTION"
          status="сервер подтверждён"
          mark="check"
          reveal={reveal}
          reduced={entranceOff}
          subtle={subtleMotion}
          parallax={parallaxEnabled}
          scrollY={receiptTwoScrollY}
        />
        <Receipt
          index={2}
          number="003"
          event="PURCHASE"
          status="передано в Meta"
          mark="stamp"
          reveal={reveal}
          reduced={entranceOff}
          subtle={subtleMotion}
          parallax={parallaxEnabled}
          scrollY={receiptThreeScrollY}
        />
      </div>
    </m.div>
  );
});

MetaAppsHeroVisual.displayName = 'MetaAppsHeroVisual';

export default MetaAppsHeroVisual;
