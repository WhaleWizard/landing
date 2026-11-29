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
