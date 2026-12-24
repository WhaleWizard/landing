import * as React from "react";

const MOBILE_BREAKPOINT = 768;

export function useIsMobile() {
  // На первом рендере держим false, чтобы SSR и браузер отдавали одинаковое
  // дерево до монтирования эффекта (G-19), затем синхронизируемся с matchMedia.
  const [isMobile, setIsMobile] = React.useState<boolean>(false);

  React.useEffect(() => {
    const mql = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`);
    // Один и тот же критерий на первом рендере и в эффекте. При дробной
    // ширине окна (масштаб, дробный DPR) `innerWidth < 768` и медиазапрос
    // `max-width: 767px` отвечали по-разному, и блок перестраивался после
    // первого кадра.
    const onChange = () => {
      setIsMobile(mql.matches);
    };
    mql.addEventListener("change", onChange);
    setIsMobile(mql.matches);
    return () => mql.removeEventListener("change", onChange);
  }, []);

  return isMobile;
}

// Deferred sections are often first mounted on the client. useSyncExternalStore
// also supplies a stable server snapshot if they are ever prerendered.
const compactQuery = '(max-width: ' + (MOBILE_BREAKPOINT - 1) + 'px)';
function subscribeCompact(notify: () => void) {
  const mq = window.matchMedia(compactQuery);
  mq.addEventListener('change', notify);
  return () => mq.removeEventListener('change', notify);
}
export function useIsMobileDeferred() {
  return React.useSyncExternalStore(subscribeCompact, () => window.matchMedia(compactQuery).matches, () => false);
}
