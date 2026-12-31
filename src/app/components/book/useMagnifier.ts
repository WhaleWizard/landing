import { useEffect, type RefObject } from 'react';

type Position = { x: number; y: number };
type Gesture = Position & { started: number; dragging: boolean };

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

export function useMagnifier(ref: RefObject<HTMLElement>) {
  useEffect(() => {
    const root = ref.current;
    if (!root || !window.ResizeObserver || !window.IntersectionObserver) return;
    const board = root.querySelector<HTMLElement>('.md-query')!;
    const glass = root.querySelector<HTMLElement>('.md-glass')!;
    const print = root.querySelector<HTMLElement>('.md-print')!;
    const phone = window.matchMedia('(max-width: 740px)');
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const controller = new window.AbortController();
    const { signal } = controller;
    const passive = { signal, passive: true };

    let left = 0, top = 0, width = 0, diameter = 0;
    let point: (Position & { touch: boolean }) | null = null;
    let current: (Position & { bearing: number }) | null = null;
    let gesture: Gesture | null = null;
    let frame = 0, scrollTimer = 0, restTimer = 0;
    let scrolling = false, inView = false;

    function schedule() {
      if (!frame && inView) frame = window.requestAnimationFrame(render);
    }
    function measure() {
      const area = root!.getBoundingClientRect();
      const paper = board.getBoundingClientRect();
      left = paper.left - area.left;
      top = paper.top - area.top;
      width = paper.width;
      diameter = clamp(width * .225, 61, 162);
      print.style.width = area.width + 'px';
      print.style.height = area.height + 'px';
      glass.style.setProperty('--diameter', diameter + 'px');
      current = null;
      schedule();
    }
    function render() {
      frame = 0;
      if (!inView) return;
      const rect = root!.getBoundingClientRect();
      const margin = diameter / 2 + 3;
      let x = left + width * .777;
      let y = top + width * .266;
      if (point) {
        x = clamp(point.x - rect.left, margin, rect.width - margin);
        y = clamp(point.y - rect.top, margin, rect.height - margin);
      } else if (scrolling && !reduced.matches) {
        const progress = clamp((window.innerHeight - rect.top - top) / (window.innerHeight + width * .56), 0, 1);
        x = left + width * (.77 - progress * .53);
        y = top + width * (.25 + progress * .13);
      }
      const a = clamp((x - rect.width + diameter * 1.65) / (diameter * .6), 0, 1);
      const b = clamp((y - rect.height + diameter * 1.5) / (diameter * .65), 0, 1);
      const bearing = point ? (1 - a) * (42 - 78 * b) + a * (138 + 78 * b) : 42;
      if (!current || reduced.matches || point?.touch) current = { x, y, bearing };
      if (Math.hypot(x - current.x, y - current.y, bearing - current.bearing) > .25) {
        current.x += (x - current.x) * .27;
        current.y += (y - current.y) * .27;
        current.bearing += (bearing - current.bearing) * .2;
        schedule();
      } else {
        current = { x, y, bearing };
      }
      // On touch the glass floats above the finger but magnifies the point
      // beneath it. When there is no room above, park it below the finger.
      let dy = 0;
      if (point?.touch) {
        const offset = diameter / 2 + 26;
        dy = y - offset >= margin && rect.top + y - offset >= margin ? -offset : offset;
        dy = clamp(dy, margin - y, rect.height - margin - y);
      }
      // At the edges the rim must stay on the page, but the text under
      // the finger can be closer to the edge than the radius of the lens.
      if (phone.matches && point) {
        const dx = clamp(point.x - rect.left, 0, rect.width) - x;
        const deltaY = clamp(point.y - rect.top, 0, rect.height) - y;
        glass.style.setProperty('--sample-x', current.x + dx + 'px');
        glass.style.setProperty('--sample-y', current.y + deltaY + 'px');
        if (point.touch) {
          const min = Math.max(margin, margin - rect.top);
          const max = Math.min(rect.height - margin, window.innerHeight - rect.top - margin);
          if (max >= min) dy = clamp(current.y + dy, min, max) - current.y;
        }
      } else {
        glass.style.removeProperty('--sample-x');
        glass.style.removeProperty('--sample-y');
      }
      glass.style.setProperty('--gx', current.x + 'px');
      glass.style.setProperty('--gy', current.y + 'px');
      glass.style.setProperty('--offset-y', dy + 'px');
      glass.style.setProperty('--bearing', current.bearing + 'deg');
      glass.classList.add('md-placed');
    }
    function rest() {
      gesture = point = null;
      glass.classList.remove('md-reading', 'md-touching');
      window.clearTimeout(restTimer);
      schedule();
    }
    function trackPointer(event: PointerEvent) {
      if (event.pointerType === 'touch' || event.buttons > 1 || gesture) return;
      const overCopy = !board.contains(event.target as Node);
      glass.classList.toggle('md-reading', overCopy);
      glass.classList.remove('md-touching');
      window.clearTimeout(restTimer);
      if (overCopy) restTimer = window.setTimeout(rest, 1250);
      point = { x: event.clientX, y: event.clientY, touch: false };
      schedule();
    }
    root.addEventListener('pointerenter', trackPointer, passive);
    root.addEventListener('pointermove', trackPointer, passive);
    root.addEventListener('pointerleave', event => {
      if (event.pointerType !== 'touch') rest();
    }, passive);
    root.addEventListener('touchstart', event => {
      rest();
      if (event.touches.length !== 1 || (event.target as Element).closest('a,button')) return;
      const { clientX: x, clientY: y } = event.touches[0];
      gesture = { x, y, started: event.timeStamp, dragging: false };
      point = { x, y, touch: true };
      glass.classList.add('md-touching');
      schedule();
    }, passive);
    root.addEventListener('touchmove', event => {
      if (!gesture) return;
      if (event.touches.length !== 1 || (!phone.matches && !event.cancelable)) return rest();
      const { clientX: x, clientY: y } = event.touches[0];
      if (!gesture.dragging) {
        const dx = Math.abs(x - gesture.x), dy = Math.abs(y - gesture.y);
        if (Math.max(dx, dy) < 5) return;
        // On phones a vertical gesture scrolls even after a long press.
        if (dy >= dx && (phone.matches || event.timeStamp - gesture.started < 220)) return rest();
        gesture.dragging = true;
      }
      if (event.cancelable) event.preventDefault();
      point = { x, y, touch: true };
      schedule();
    }, { passive: false, signal });
    root.addEventListener('touchend', event => {
      if (!gesture) return;
      if (gesture.dragging && event.cancelable) event.preventDefault();
      gesture = null;
      restTimer = window.setTimeout(rest, 700);
    }, { passive: false, signal });
    root.addEventListener('touchcancel', rest, passive);
    root.addEventListener('click', event => { if ((event.target as Element).closest('a,button')) rest(); }, passive);
    root.addEventListener('focusin', rest, passive);
    window.addEventListener('blur', rest, passive);
    window.addEventListener('scroll', () => {
      if (!inView) return;
      if (point?.touch) rest();
      if (reduced.matches) return;
      if (point) {
        window.clearTimeout(restTimer);
        restTimer = window.setTimeout(rest, 1250);
      }
      scrolling = true;
      window.clearTimeout(scrollTimer);
      scrollTimer = window.setTimeout(() => { scrolling = false; schedule(); }, 220);
      schedule();
    }, passive);
    reduced.addEventListener('change', rest, { signal });
    const size = new ResizeObserver(measure);
    size.observe(root);
    size.observe(board);
    const visible = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      if (inView) measure();
      else rest();
    });
    visible.observe(root);
    return () => {
      controller.abort();
      size.disconnect();
      visible.disconnect();
      window.cancelAnimationFrame(frame);
      window.clearTimeout(scrollTimer);
      window.clearTimeout(restTimer);
    };
  }, [ref]);
}
