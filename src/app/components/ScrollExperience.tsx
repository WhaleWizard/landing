import { memo, useEffect, useRef } from 'react';
import {
  SCROLL_ACTIVITY_END_EVENT,
  SCROLL_ACTIVITY_START_EVENT,
  setScrollActivityActive,
} from '../utils/motionPerformance';

const SCROLL_IDLE_DELAY_MS = 160;
const SCROLL_PAUSE_SELECTOR = '.ww-ambient-motion';

type ScrollExperienceProps = {
  showTrail?: boolean;
  routeKey: string;
};

function toggleScrollPauseTargets(active: boolean) {
  const nodes = document.querySelectorAll<HTMLElement>(SCROLL_PAUSE_SELECTOR);
  nodes.forEach((node) => {
    if (active) node.setAttribute('data-scroll-pause', 'true');
    else node.removeAttribute('data-scroll-pause');
  });
}

function ScrollExperience({ showTrail = true, routeKey }: ScrollExperienceProps) {
  const progressRef = useRef<HTMLSpanElement>(null);
  const scrolledAtLeastOnceRef = useRef(false);

  useEffect(() => {
    scrolledAtLeastOnceRef.current = typeof window !== 'undefined' && window.scrollY > 0;
    if (!scrolledAtLeastOnceRef.current) {
      progressRef.current?.style.setProperty('--ww-scroll-progress', '0');
    }
  }, [routeKey]);

  useEffect(() => {
    const root = document.documentElement;
    const supportsCssScrollTimeline = typeof CSS !== 'undefined'
      && typeof CSS.supports === 'function'
      && CSS.supports('animation-timeline', 'scroll()');
    let frame = 0;
    let idleTimer = 0;
    let scrolling = false;
    let cachedMaxScroll = Math.max(0, root.scrollHeight - window.innerHeight);
    let lastWritten = '';

    const writeProgress = (progress: number) => {
      const value = String(Math.round(progress * 10000) / 10000);
      if (value === lastWritten) return;
      lastWritten = value;
      progressRef.current?.style.setProperty('--ww-scroll-progress', value);
    };

    let needsMeasure = false;

    const updateProgress = () => {
      frame = 0;
      if (supportsCssScrollTimeline) return;
      if (needsMeasure) {
        needsMeasure = false;
        cachedMaxScroll = Math.max(0, root.scrollHeight - window.innerHeight);
      }
      if (!scrolledAtLeastOnceRef.current) {
        writeProgress(0);
        return;
      }
      const progress = cachedMaxScroll > 0
        ? Math.min(1, Math.max(0, window.scrollY / cachedMaxScroll))
        : 0;
      writeProgress(progress);
    };

    const refreshMaxScroll = () => {
      needsMeasure = true;
      if (!frame) frame = window.requestAnimationFrame(updateProgress);
    };

    const scheduleProgressUpdate = () => {
      if (!supportsCssScrollTimeline && !frame) frame = window.requestAnimationFrame(updateProgress);
    };

    const finishScroll = () => {
      if (idleTimer) window.clearTimeout(idleTimer);
      idleTimer = 0;
      if (!scrolling) return;
      scrolling = false;
      setScrollActivityActive(false);
      toggleScrollPauseTargets(false);
      document.dispatchEvent(new Event(SCROLL_ACTIVITY_END_EVENT));
      scheduleProgressUpdate();
    };

    const handleScroll = () => {
      scrolledAtLeastOnceRef.current = true;
      if (!scrolling) {
        scrolling = true;
        setScrollActivityActive(true);
        toggleScrollPauseTargets(true);
        document.dispatchEvent(new Event(SCROLL_ACTIVITY_START_EVENT));
      }
      scheduleProgressUpdate();
      if (idleTimer) window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(finishScroll, SCROLL_IDLE_DELAY_MS);
    };

    scrolledAtLeastOnceRef.current = window.scrollY > 0;
    updateProgress();
    window.addEventListener('scroll', handleScroll, { passive: true });
    if (!supportsCssScrollTimeline) {
      window.addEventListener('resize', refreshMaxScroll, { passive: true });
    }

    const resizeObserver = !supportsCssScrollTimeline && typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(refreshMaxScroll)
      : null;
    resizeObserver?.observe(root);

    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      if (idleTimer) window.clearTimeout(idleTimer);
      resizeObserver?.disconnect();
      window.removeEventListener('scroll', handleScroll);
      window.removeEventListener('resize', refreshMaxScroll);
      if (scrolling) {
        setScrollActivityActive(false);
        toggleScrollPauseTargets(false);
        document.dispatchEvent(new Event(SCROLL_ACTIVITY_END_EVENT));
      }
    };
  }, []);

  if (!showTrail) return null;

  return (
    <div className="ww-scroll-trail" aria-hidden="true">
      <span ref={progressRef} className="ww-scroll-trail__progress" />
      <span key={routeKey} className="ww-scroll-trail__route-sheen" />
    </div>
  );
}

export default memo(ScrollExperience);
