export const SCROLL_ACTIVITY_START_EVENT = 'ww:scroll-activity-start';
export const SCROLL_ACTIVITY_END_EVENT = 'ww:scroll-activity-end';

let scrollActivityActive = false;

export function setScrollActivityActive(active: boolean): void {
  scrollActivityActive = active;
}

export function isScrollActivityActive(): boolean {
  return scrollActivityActive;
}

let lastPageScrollAt = 0;
let pageScrollTracked = false;

/**
 * Сколько миллисекунд назад прокручивали саму страницу (не вложенные ленты:
 * их события прокрутки до окна не доходят). Автолистание каруселей ждёт тишины:
 * на iPhone программная прокрутка ленты во время вертикальной прокрутки
 * пальцем сбивает инерцию страницы — она дёргается и останавливается.
 */
export function msSincePageScroll(): number {
  if (typeof window === 'undefined') return Number.POSITIVE_INFINITY;
  if (!pageScrollTracked) {
    pageScrollTracked = true;
    window.addEventListener('scroll', () => { lastPageScrollAt = performance.now(); }, { passive: true });
  }
  return lastPageScrollAt ? performance.now() - lastPageScrollAt : Number.POSITIVE_INFINITY;
}

/**
 * Slow decorative dust does not need to repaint at a 120/144 Hz display rate.
 * Keep the fractional frame remainder: rounding 24 fps to every third frame
 * on a 60 Hz screen would actually run at 20 fps. The returned step is relative
 * to 60 Hz, so movement and pointer easing retain the same speed.
 */
export function createSceneFrameClock(compact: boolean) {
  const interval = 1000 / (compact ? 24 : 60);
  let nextFrameAt = Number.NaN;
  let lastFrameAt = Number.NaN;

  return {
    step(now: number): number {
      if (!Number.isNaN(nextFrameAt) && now + 0.5 < nextFrameAt) return 0;
      const elapsed = Number.isNaN(lastFrameAt) ? 1000 / 60 : Math.max(0, now - lastFrameAt);
      nextFrameAt = Number.isNaN(nextFrameAt)
        ? now + interval
        : now + interval - (Math.max(0, now - nextFrameAt) % interval);
      lastFrameAt = now;
      return Math.min(3, elapsed / (1000 / 60));
    },
    reset() {
      nextFrameAt = Number.NaN;
      lastFrameAt = Number.NaN;
    },
  };
}
