import { useEffect, useRef, type RefObject } from 'react';

type Step = (direction: -1 | 1) => void;

// React delegates passive touch listeners. Claim horizontal movement on the
// deck itself, while the browser can still cancel scrolling or navigation.
export function useHorizontalSwipe(
  ref: RefObject<HTMLElement | null>,
  step: Step,
  enabled = true,
  trackpad = false,
) {
  const latest = useRef(step);
  useEffect(() => { latest.current = step; }, [step]);

  useEffect(() => {
    const deck = ref.current;
    if (!enabled || !deck) return;
    let start: Touch | undefined;
    let horizontal = false;
    let suppressUntil = 0;
    const cancel = () => { start = undefined; horizontal = false; };
    const begin = (event: TouchEvent) => {
      cancel();
      suppressUntil = 0;
      if (event.touches.length === 1) start = event.touches[0];
    };
    const track = (event: TouchEvent) => {
      if (!start || event.touches.length > 1) return cancel();
      const point = event.changedTouches[0];
      if (!point || point.identifier !== start.identifier) return;
      const dx = point.clientX - start.clientX;
      const dy = point.clientY - start.clientY;
      if (!horizontal) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 6) return;
        if (Math.abs(dx) < Math.abs(dy) * 1.25) return cancel();
        horizontal = true;
      }
      if (event.cancelable) event.preventDefault();
      if (event.type === 'touchend') {
        suppressUntil = performance.now() + 400;
        if (Math.abs(dx) >= 36 && Math.abs(dx) > Math.abs(dy)) latest.current(dx < 0 ? 1 : -1);
      }
    };
    const end = (event: TouchEvent) => {
      if (!event.touches.length) track(event);
      cancel();
    };
    const click = (event: MouseEvent) => {
      // Some embedded browsers synthesize a click even after a cancelled move.
      // A new touch clears this guard. Keyboard clicks have detail 0.
      if (!event.detail || performance.now() >= suppressUntil) return;
      suppressUntil = 0;
      event.preventDefault();
      event.stopPropagation();
    };
    let lastWheel = -Infinity, travel = 0, stepped = false;
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey || !event.deltaX ||
          Math.abs(event.deltaX) <= Math.abs(event.deltaY) * 1.4 || !event.cancelable) return;
      event.preventDefault();
      // A trackpad flick includes inertial events. Turn just one leaf per flick.
      if (event.timeStamp - lastWheel > 180) { stepped = false; travel = 0; }
      lastWheel = event.timeStamp;
      travel += event.deltaX * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? deck.clientWidth : 1);
      if (!stepped && Math.abs(travel) >= 36) {
        stepped = true;
        latest.current(travel > 0 ? 1 : -1);
      }
    };
    deck.addEventListener('touchstart', begin, { passive: true });
    deck.addEventListener('touchmove', track, { passive: false });
    deck.addEventListener('touchend', end, { passive: false });
    deck.addEventListener('touchcancel', cancel, { passive: true });
    deck.addEventListener('click', click, true);
    if (trackpad) deck.addEventListener('wheel', wheel, { passive: false });
    return () => {
      deck.removeEventListener('touchstart', begin);
      deck.removeEventListener('touchmove', track);
      deck.removeEventListener('touchend', end);
      deck.removeEventListener('touchcancel', cancel);
      deck.removeEventListener('click', click, true);
      if (trackpad) deck.removeEventListener('wheel', wheel);
    };
  }, [enabled, ref, trackpad]);
}
