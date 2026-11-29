import { memo, useEffect, useRef } from 'react';
import { useAmbientVisibility } from './hooks/useAmbientVisibility';
import {
  SCROLL_ACTIVITY_END_EVENT,
  SCROLL_ACTIVITY_START_EVENT,
  createSceneFrameClock,
  isScrollActivityActive,
} from '../utils/motionPerformance';
import { drawBatchedParticles } from '../utils/canvasParticleField';
// Стили рядом с компонентом — по образцу остальных сцен проекта: сцену могут
// смонтировать вне своей страницы, и без этого она приедет без раскладки.
import '../../styles/thanks-scene.css';

type Piece = {
  file: string;
  cls: string;
  w: number;
  h: number;
};

// Луны и кристаллы берутся из общей космической серии: они уже лежат в кеше у
// всех, кто был на главной или на лендинге услуги, и серия гарантированно не
// расползается по стилю.
const DEEP: Piece[] = [
  { file: 'moon3', cls: 'ths-m3', w: 248, h: 255 },
  { file: 'moon4', cls: 'ths-m4', w: 201, h: 204 },
  { file: 'moon5', cls: 'ths-m5', w: 149, h: 157 },
];

const MID: Piece[] = [
  { file: 'shard3', cls: 'ths-c3', w: 216, h: 467 },
  { file: 'shard4', cls: 'ths-c4', w: 300, h: 278 },
];

const NEAR: Piece[] = [
  { file: 'shard1', cls: 'ths-c1', w: 300, h: 519 },
  { file: 'shard2', cls: 'ths-c2', w: 300, h: 285 },
];

// Насколько план уходит за курсором: [по горизонтали, по вертикали].
const DEPTH: Record<string, [number, number]> = {
  sky: [8, 5],
  deep: [18, 12],
  mid: [28, 18],
  whale: [38, 24],
  near: [52, 33],
  front: [72, 46],
  dust: [60, 38],
};

type Mote = { x: number; y: number; r: number; sp: number; drift: number; ph: number };

function Layer({ items }: { items: Piece[] }) {
  return (
    <>
      {items.map((p) => (
        <img
          key={p.file}
          className={`ths-obj ${p.cls}`}
          src={`/images/cosmic/${p.file}.webp`}
          alt=""
          width={p.w}
          height={p.h}
          // Объекты лежат внутри контейнера с overflow: hidden и
          // трансформированных слоёв — с lazy браузер считает их невидимыми и
          // не начинает загрузку вовсе. Это содержимое первого экрана.
          loading="eager"
          decoding="async"
          aria-hidden="true"
        />
      ))}
    </>
  );
}

function ThanksCosmicScene() {
  const rootRef = useRef<HTMLDivElement>(null);
  const dustRef = useRef<HTMLCanvasElement>(null);
  useAmbientVisibility(rootRef, { rootMargin: '120px 0px' });

  useEffect(() => {
    const root = rootRef.current;
    const canvas = dustRef.current;
    if (!root || !canvas) return;

    const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
    let reduced = motionPreference.matches;
    const coarse = window.matchMedia('(pointer: coarse)').matches;
    const compact = coarse || window.matchMedia('(max-width: 900px)').matches;
    const frameClock = createSceneFrameClock(compact);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const planes: [HTMLElement, number, number][] = [];
    (Object.keys(DEPTH) as (keyof typeof DEPTH)[]).forEach((key) => {
      root.querySelectorAll<HTMLElement>(`[data-plane="${key}"]`).forEach((el) => {
        planes.push([el, DEPTH[key][0], DEPTH[key][1]]);
      });
    });

    let motes: Mote[] = [];
    let canvasDpr = 1;
    let raf = 0;
    let target = { x: 0, y: 0 };
    const current = { x: 0, y: 0 };

    // Размер приходит из события наблюдателя: холст растянут на всю сцену
    // (`inset: 0`), поэтому её контент-бокс и есть размер холста. Читать
    // clientWidth внутри наблюдателя нельзя — это пересчёт раскладки страницы.
    const build = (size?: { width: number; height: number }) => {
      const dpr = Math.min(window.devicePixelRatio || 1, compact ? 1.25 : 2);
      const cssWidth = size ? size.width : canvas.clientWidth;
      const cssHeight = size ? size.height : canvas.clientHeight;
      const w = Math.round(cssWidth * dpr);
      const h = Math.round(cssHeight * dpr);
      // Присваивание в width/height само считается изменением размера —
      // без этой проверки наблюдатель ушёл бы в бесконечный цикл.
      if (!w || !h || (canvas.width === w && canvas.height === h && motes.length)) return false;
      const previousWidth = canvas.width;
      const previousHeight = canvas.height;
      const previousDpr = canvasDpr;
      canvas.width = w;
      canvas.height = h;
      canvasDpr = dpr;

      const count = cssWidth < 900 ? 34 : 66;
      const createMote = (): Mote => ({
        x: Math.random() * canvas.width,
        y: Math.random() * canvas.height,
        r: (Math.random() * 1.4 + 0.4) * dpr,
        sp: (Math.random() * 0.22 + 0.05) * dpr,
        drift: (Math.random() - 0.5) * 0.1 * dpr,
        ph: Math.random() * Math.PI * 2,
      });
      if (motes.length && previousWidth && previousHeight) {
        motes = motes.slice(0, count).map((mote) => ({
          ...mote,
          x: mote.x * w / previousWidth,
          y: mote.y * h / previousHeight,
          r: mote.r * dpr / previousDpr,
          sp: mote.sp * dpr / previousDpr,
          drift: mote.drift * dpr / previousDpr,
        }));
        while (motes.length < count) motes.push(createMote());
      } else {
        motes = Array.from({ length: count }, createMote);
      }
      return true;
    };

    const paint = (t: number, step = 0) => {
      if (!ctx) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (const m of motes) {
        if (!reduced) {
          m.y -= m.sp * step;
          m.x += m.drift * step;
          if (m.y < -6) {
            m.y = canvas.height + 6;
            m.x = Math.random() * canvas.width;
          }
        }
      }
      drawBatchedParticles(
        ctx,
        motes,
        () => '255, 206, 150',
        (m) => (reduced ? 0.32 : 0.12 + 0.4 * (0.5 + 0.5 * Math.sin(t * 0.001 + m.ph))),
      );
    };

    // Сцена платит за кадры только пока она на экране и вкладка активна.
    let onScreen = true;
    const shouldRun = () => onScreen && !document.hidden && !reduced && !isScrollActivityActive();

    let appliedX = Number.NaN;
    let appliedY = Number.NaN;

    const loop = (t: number) => {
      if (!shouldRun()) {
        raf = 0;
        return;
      }

      const step = frameClock.step(t);
      if (!step) {
        raf = requestAnimationFrame(loop);
        return;
      }
      const ease = 1 - Math.pow(1 - 0.055, step);
      current.x += (target.x - current.x) * ease;
      current.y += (target.y - current.y) * ease;
      // Порог отсекает движение в тысячную пикселя: сближение с целью
      // асимптотическое и само по себе никогда не заканчивается.
      if (!(Math.abs(current.x - appliedX) < 0.0004 && Math.abs(current.y - appliedY) < 0.0004)) {
        appliedX = current.x;
        appliedY = current.y;
        for (const [el, kx, ky] of planes) {
          el.style.transform = `translate3d(${current.x * kx}px,${current.y * ky}px,0)`;
        }
      }
      paint(t, step);
      raf = requestAnimationFrame(loop);
    };

    const start = () => {
      if (raf || !shouldRun()) return;
      frameClock.reset();
      raf = requestAnimationFrame(loop);
    };

    const stop = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    };

    const onVisibility = () => {
      if (document.hidden) stop();
      else start();
    };
    const onScrollStart = () => stop();
    const onScrollEnd = () => start();
    const onMotionPreference = () => {
      reduced = motionPreference.matches;
      if (reduced) {
        stop();
        target = { x: 0, y: 0 };
        current.x = current.y = 0;
        appliedX = appliedY = Number.NaN;
        for (const [el] of planes) el.style.transform = '';
        paint(0);
      } else start();
    };

    const clamp = (v: number) => (v < -1 ? -1 : v > 1 ? 1 : v);

    const onMove = (e: MouseEvent) => {
      if (coarse || !shouldRun()) return;
      target = {
        x: clamp((e.clientX / window.innerWidth) * 2 - 1),
        y: clamp((e.clientY / window.innerHeight) * 2 - 1),
      };
    };

    // Наблюдаем за сценой, а не за холстом: холст мы меняем внутри build, и
    // наблюдение за ним замкнуло бы цикл на себя.
    const handleResize = (entries: ResizeObserverEntry[]) => {
      const box = entries[0]?.contentRect;
      if (box && build({ width: box.width, height: box.height })) paint(performance.now());
    };
    const handleWindowResize = () => { if (build()) paint(performance.now()); };
    const observer = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(handleResize);
    observer?.observe(root);
    if (!observer) window.addEventListener('resize', handleWindowResize, { passive: true });

    build();

    const visibility = typeof IntersectionObserver === 'undefined'
      ? null
      : new IntersectionObserver(([entry]) => {
        onScreen = Boolean(entry?.isIntersecting);
        if (onScreen) start();
        else stop();
      }, { rootMargin: '120px 0px', threshold: 0 });
    visibility?.observe(root);

    paint(0);
    start();
    if (!coarse) window.addEventListener('mousemove', onMove, { passive: true });
    motionPreference.addEventListener('change', onMotionPreference);
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener(SCROLL_ACTIVITY_START_EVENT, onScrollStart);
    document.addEventListener(SCROLL_ACTIVITY_END_EVENT, onScrollEnd);

    return () => {
      stop();
      for (const [el] of planes) el.style.transform = '';
      motionPreference.removeEventListener('change', onMotionPreference);
      observer?.disconnect();
      if (!observer) window.removeEventListener('resize', handleWindowResize);
      visibility?.disconnect();
      window.removeEventListener('mousemove', onMove);
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener(SCROLL_ACTIVITY_START_EVENT, onScrollStart);
      document.removeEventListener(SCROLL_ACTIVITY_END_EVENT, onScrollEnd);
    };
  }, []);

  return (
    <div className="ths" ref={rootRef} aria-hidden="true">
      {/* Parallax is applied to the wrapper so the aurora can keep its own
          transform animation. Two transform writers on one element make the
          CSS animation override the pointer transform in the compositor. */}
      <div className="ths-plane ths-sky-plane" data-plane="sky">
        <div className="ths-sky" />
        <div className="ths-aurora ww-ambient-motion" />
      </div>

      <div className="ths-plane" data-plane="deep">
        <Layer items={DEEP} />
      </div>

      <div className="ths-plane" data-plane="mid">
        <Layer items={MID} />
      </div>

      <div className="ths-plane ths-whale-plane" data-plane="whale">
        <div className="ths-whale-wrap ww-ambient-motion">
          <div className="ths-whale-enter">
          <img
            className="ths-whale"
            src="/images/cosmic/whale.webp"
            alt=""
            width={1195}
            height={697}
            loading="eager"
            decoding="async"
          />
          {/* Вторая копия кита поверх первой — по ней прокатывается волна
              света. Отдельной картинки для этого не нужно: полоса маски едет
              вдоль тела и подсвечивает созвездие на лету. */}
          <img
            className="ths-whale-wave ww-ambient-motion"
            src="/images/cosmic/whale.webp"
            alt=""
            width={1195}
            height={697}
            loading="eager"
            decoding="async"
          />
          {/* Капсула и кольцо лежат внутри кита, а не на сцене: их координаты
              считаются от его кадра, поэтому связка «кит — письмо» держится на
              любой высоте экрана. От сцены капсула уезжала под карточку текста
              на узких телефонах. */}
          <span className="ths-ring" />
          {/* Подъём и парение живут на разных элементах намеренно. Пока обе
              анимации сидели на одном, вторая перехватывала transform в момент
              окончания первой — и капсула в этот кадр дёргалась. */}
          <span className="ths-capsule ww-ambient-motion">
            <span className="ths-capsule-in">
              {/* След лежит здесь, а не на сцене: так он едет ровно с капсулой
                  и не опаздывает за ней, а порядок в разметке кладёт его под
                  письмо, а не поверх. Поэтому у него настоящая прозрачность —
                  режим screen внутри кадра кита смешивался бы с пустотой. */}
              <img
                className="ths-trail"
                src="/images/thanks/trail.webp"
                alt=""
                width={240}
                height={705}
                loading="eager"
                decoding="async"
              />
              <img
                className="ths-capsule-img"
                src="/images/thanks/capsule.webp"
                alt=""
                width={560}
                height={456}
                loading="eager"
                decoding="async"
              />
            </span>
          </span>
          </div>
        </div>
      </div>

      <div className="ths-plane" data-plane="near">
        <Layer items={NEAR} />
      </div>

      <canvas className="ths-dust" data-plane="dust" ref={dustRef} />
      <div className="ths-shade" />
      <div className="ths-vignette" />
    </div>
  );
}

export default memo(ThanksCosmicScene);
