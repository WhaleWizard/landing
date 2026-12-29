import { CONSENT_KEY } from '../../consent/consentStorage';
import { useCallback, useEffect, useRef, useState } from 'react';
import { router } from '../../routerInstance';
import {
  ensureAnalyticsLoaded,
  ensureMarketingLoaded,
  isTrackingExcludedPath,
  loadConsent,
  onOpenCookieSettings,
  openCookieSettings,
  prepareTrackingQueues,
  requiresConsentByDefault,
  resolveGeo,
  saveConsent,
  setDefaultConsentState,
  TRACKING_CONSENT_GRANTED,
  trackPageView,
  trackServiceViewContent,
  updateConsentState,
  type ConsentCategories,
  type ConsentRecord,
} from '../../consent/consent';

import LegalDialog from '../legal/LegalDialog';
import { useDialogFocus, useDialogScrollLock } from '../hooks/useDialogFocus';
import './book-cookie.css';

type BannerMode = 'hidden' | 'banner' | 'modal';
type DocKey = 'pd' | 'privacy' | 'cookie';

const DOCS: Record<DocKey, string> = {
  pd: 'Обработка ПД',
  privacy: 'Конфиденциальность',
  cookie: 'Cookie',
};

type IdleWindow = Window & {
  requestIdleCallback?: (callback: IdleRequestCallback, options?: IdleRequestOptions) => number;
  cancelIdleCallback?: (id: number) => void;
};

let pendingAnalyticsRuntime = false;
let pendingMarketingRuntime = false;
let cancelScheduledRuntimeLoad: (() => void) | null = null;
const TRACKING_RUNTIME_FALLBACK_DELAY_MS = 15_000;
const TRACKING_RUNTIME_SCROLL_IDLE_MS = 800;
const TRACKING_RUNTIME_SCROLL_INTENT_WINDOW_MS = 5_000;
const TRACKING_RUNTIME_MIN_SCROLL_DISTANCE_PX = 48;

function cancelPendingTrackingRuntimeLoad(): void {
  cancelScheduledRuntimeLoad?.();
  cancelScheduledRuntimeLoad = null;
  pendingAnalyticsRuntime = false;
  pendingMarketingRuntime = false;
}

function loadPendingTrackingRuntimes(): void {
  cancelScheduledRuntimeLoad?.();
  cancelScheduledRuntimeLoad = null;

  if (isTrackingExcludedPath(router.state.location.pathname)) {
    pendingAnalyticsRuntime = false;
    pendingMarketingRuntime = false;
    return;
  }

  const currentConsent = loadConsent();
  const loadAnalytics = pendingAnalyticsRuntime && currentConsent?.categories.analytics === true;
  const loadMarketing = pendingMarketingRuntime && currentConsent?.categories.marketing === true;
  pendingAnalyticsRuntime = false;
  pendingMarketingRuntime = false;

  const tasks: Promise<void>[] = [];
  if (loadAnalytics) tasks.push(ensureAnalyticsLoaded());
  if (loadMarketing) tasks.push(ensureMarketingLoaded());
  void Promise.allSettled(tasks);
}

function scheduleTrackingRuntimeLoad(
  categories: Pick<ConsentCategories, 'analytics' | 'marketing'>,
  immediate = false,
): void {
  if (isTrackingExcludedPath(router.state.location.pathname)) {
    cancelPendingTrackingRuntimeLoad();
    return;
  }

  pendingAnalyticsRuntime ||= categories.analytics;
  pendingMarketingRuntime ||= categories.marketing;
  if (!pendingAnalyticsRuntime && !pendingMarketingRuntime) return;

  if (immediate) {
    loadPendingTrackingRuntimes();
    return;
  }
  if (cancelScheduledRuntimeLoad) return;

  const idleWindow = window as IdleWindow;
  let delayId: number | undefined;
  let scrollDelayId: number | undefined;
  let scrollMeasureRaf = 0;
  const idleIds = new Set<number>();
  let loadListenerAttached = false;
  let scrollIntentUntil = 0;
  let lastScrollY = window.scrollY;
  let scrollDistance = 0;

  const cancelIdleRuns = () => {
    idleIds.forEach((id) => idleWindow.cancelIdleCallback?.(id));
    idleIds.clear();
  };

  const cleanup = () => {
    if (delayId !== undefined) window.clearTimeout(delayId);
    if (scrollDelayId !== undefined) window.clearTimeout(scrollDelayId);
    if (scrollMeasureRaf) window.cancelAnimationFrame(scrollMeasureRaf);
    cancelIdleRuns();
    if (loadListenerAttached) window.removeEventListener('load', scheduleAfterLoad);
    window.removeEventListener('scroll', scheduleAfterScroll);
    window.removeEventListener('wheel', markScrollIntent);
    window.removeEventListener('touchstart', markScrollIntent);
    window.removeEventListener('touchmove', markScrollIntent);
    window.removeEventListener('keydown', markKeyboardScrollIntent);
    window.removeEventListener('pagehide', run);
    document.removeEventListener('visibilitychange', runOnExitIntent);
    document.removeEventListener('click', runOnActionIntent, true);
    document.removeEventListener('focusin', runOnLeadIntent, true);
  };
  const run = () => loadPendingTrackingRuntimes();
  const runWhenIdle = () => {
    if (typeof idleWindow.requestIdleCallback === 'function') {
      const id = idleWindow.requestIdleCallback(() => {
        idleIds.delete(id);
        run();
      }, { timeout: 2_000 });
      idleIds.add(id);
    } else {
      run();
    }
  };
  const runOnLeadIntent = (event: FocusEvent) => {
    const target = event.target;
    if (target instanceof Element && target.closest('form')) run();
  };
  const runOnActionIntent = (event: MouseEvent) => {
    if (!event.isTrusted) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest('[data-cookie-dialog]')) return;
    if (target.closest('a, button, summary, [role="button"], form, input, select, textarea')) {
      run();
    }
  };
  const runOnExitIntent = () => {
    if (document.visibilityState === 'hidden') run();
  };
  const markScrollIntent = (event: Event) => {
    if (!event.isTrusted) return;
    const now = performance.now();
    if (now > scrollIntentUntil) {
      if (!scrollMeasureRaf) {
        scrollMeasureRaf = window.requestAnimationFrame(() => {
          scrollMeasureRaf = 0;
          lastScrollY = window.scrollY;
        });
      }
      scrollDistance = 0;
    }
    scrollIntentUntil = now + TRACKING_RUNTIME_SCROLL_INTENT_WINDOW_MS;
  };
  const markKeyboardScrollIntent = (event: KeyboardEvent) => {
    if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' ', 'Spacebar'].includes(event.key)) {
      markScrollIntent(event);
    }
  };
  const scheduleAfterScroll = () => {
    if (scrollDelayId !== undefined) window.clearTimeout(scrollDelayId);
    cancelIdleRuns();
    if (scrollMeasureRaf) return;
    scrollMeasureRaf = window.requestAnimationFrame(() => {
      scrollMeasureRaf = 0;
      const currentScrollY = window.scrollY;
      scrollDistance += Math.abs(currentScrollY - lastScrollY);
      lastScrollY = currentScrollY;
      if (
        performance.now() > scrollIntentUntil
        || scrollDistance < TRACKING_RUNTIME_MIN_SCROLL_DISTANCE_PX
      ) return;

      // Only a real wheel/touch/keyboard scroll can reach this branch. Initial
      // scroll restoration and synthetic layout scroll events stay lightweight.
      if (scrollDelayId !== undefined) window.clearTimeout(scrollDelayId);
      scrollDelayId = window.setTimeout(runWhenIdle, TRACKING_RUNTIME_SCROLL_IDLE_MS);
    });
  };
  const scheduleAfterLoad = () => {
    loadListenerAttached = false;
    // Third-party analytics is deliberately outside the render path. Browser
    // events are already queued and server PageView/CAPI events are sent now.
    // The fallback covers an engaged reader who never scrolls or focuses a
    // form, while staying outside the initial interaction window.
    delayId = window.setTimeout(runWhenIdle, TRACKING_RUNTIME_FALLBACK_DELAY_MS);
  };

  cancelScheduledRuntimeLoad = cleanup;
  // A form focus is a high-value intent signal: start runtimes early enough
  // for GA/Yandex client IDs to be available by submit, without penalising
  // ordinary scrolling with several third-party scripts.
  document.addEventListener('focusin', runOnLeadIntent, true);
  document.addEventListener('click', runOnActionIntent, true);
  document.addEventListener('visibilitychange', runOnExitIntent);
  window.addEventListener('pagehide', run, { once: true });
  window.addEventListener('wheel', markScrollIntent, { passive: true });
  window.addEventListener('touchstart', markScrollIntent, { passive: true });
  window.addEventListener('touchmove', markScrollIntent, { passive: true });
  window.addEventListener('keydown', markKeyboardScrollIntent);
  window.addEventListener('scroll', scheduleAfterScroll, { passive: true });

  if (document.readyState === 'complete') scheduleAfterLoad();
  else {
    loadListenerAttached = true;
    window.addEventListener('load', scheduleAfterLoad, { once: true });
  }
}

function applyConsent(consent: ConsentRecord, immediateRuntimeLoad = false, previous: ConsentRecord | null = null): void {
  prepareTrackingQueues(consent.categories);
  updateConsentState(consent.categories);
  const location = router.state.location;
  const path = location.pathname;

  const newAnalytics = consent.categories.analytics && (!previous || !previous.categories.analytics);
  const newMarketing = consent.categories.marketing && (!previous || !previous.categories.marketing);

  if (newAnalytics || newMarketing || (previous === null && (consent.categories.analytics || consent.categories.marketing))) {
    // Если прежний выбор уже разрешал аналитику или маркетинг, просмотр этой
    // страницы уже попал во внутреннюю статистику — второй раз его не считать
    // (DA-147). Событие для Meta при новом маркетинге уходит как раньше.
    const alreadyCounted = Boolean(previous && (previous.categories.analytics || previous.categories.marketing));
    trackPageView(path, {
      marketing: newMarketing,
      analytics: newAnalytics,
      countStats: !alreadyCounted,
    });
    if (newAnalytics || newMarketing) {
      trackServiceViewContent(path, { marketing: newMarketing, analytics: newAnalytics });
      window.dispatchEvent(new Event(TRACKING_CONSENT_GRANTED));
    }
  }
  scheduleTrackingRuntimeLoad(consent.categories, immediateRuntimeLoad);
}

function Switch({
  checked,
  disabled,
  label,
  onToggle,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onToggle?: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onToggle}
      className={`relative h-6 w-11 flex-none rounded-full transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary ${
        checked ? 'bg-gradient-to-r from-primary to-accent' : 'bg-white/15'
      } ${disabled ? 'cursor-default opacity-60' : 'cursor-pointer'}`}
    >
      <span
        className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform duration-200 ${
          checked ? 'translate-x-5' : ''
        }`}
      />
    </button>
  );
}

function BookCookieMark() {
  return (
    <svg className="ww-cookie-mark hidden" width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">
      <path d="M17 3A13 13 0 1 0 29 16c-4 1-6-2-6-5-4 1-7-4-6-8Z" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinejoin="round" />
      <g fill="currentColor">
        <circle cx="11" cy="11" r="1.7" />
        <circle cx="10" cy="20" r="1.5" />
        <circle cx="18.5" cy="22" r="1.8" />
        <circle cx="16" cy="15.4" r="1.2" />
        <circle cx="23" cy="5" r="1.4" />
        <circle cx="28" cy="9" r="1.3" />
      </g>
    </svg>
  );
}

function DocLinks({ onOpen, className = '' }: { onOpen: (doc: DocKey) => void; className?: string }) {
  return (
    <div className={`ww-cookie-docs flex flex-wrap gap-x-3 gap-y-1 ${className}`}>
      {(Object.keys(DOCS) as DocKey[]).map((key) => (
        <button
          key={key}
          type="button"
          onClick={(event) => {
            // Safari may leave focus on the parent section on pointer input.
            event.currentTarget.focus({ preventScroll: true });
            onOpen(key);
          }}
          aria-haspopup="dialog"
          className="min-h-7 text-[11px] text-muted-foreground/90 underline decoration-dotted underline-offset-2 transition-colors hover:text-primary"
        >
          {DOCS[key]}
        </button>
      ))}
    </div>
  );
}

export default function CookieConsentManager() {
  const [mode, setMode] = useState<BannerMode>('hidden');
  const [loadingGeo, setLoadingGeo] = useState(true);
  const [analytics, setAnalytics] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const [region, setRegion] = useState('UNKNOWN');
  const [docModal, setDocModal] = useState<DocKey | null>(null);

  const consentRef = useRef<ConsentRecord | null>(null);
  // Текущий режим окна для запоздавшего ответа о регионе (DA-135): пока
  // человек сам выбирает в открытых настройках, ответ их не трогает.
  const modeRef = useRef<BannerMode>('hidden');
  modeRef.current = mode;
  // Регион, для которого автосогласие отложено, потому что в момент ответа
  // были открыты ручные настройки. Применяется, если их закрыли без выбора.
  const pendingAutoRegionRef = useRef<string | null>(null);

  const applyRegionAuto = useCallback((resolvedRegion: string) => {
    pendingAutoRegionRef.current = null;
    // НАМЕРЕННОЕ решение владельца, НЕ баг: для нерегулируемых регионов
    // (и когда geo вообще не определился) баннер не показывается, а
    // аналитика/маркетинг включаются автоматически — см. requiresConsentByDefault().
    const autoConsent = saveConsent({ analytics: true, marketing: true }, resolvedRegion, 'region_auto');
    consentRef.current = autoConsent;
    setAnalytics(true);
    setMarketing(true);
    applyConsent(autoConsent);
    setMode('hidden');
  }, []);

  const closeCookieDialog = useCallback(() => {
    if (modeRef.current !== 'modal') return;
    if (!consentRef.current && pendingAutoRegionRef.current !== null) {
      applyRegionAuto(pendingAutoRegionRef.current);
      return;
    }
    setMode(consentRef.current ? 'hidden' : 'banner');
  }, [applyRegionAuto]);
  // Пока открыт документ, окно cookie не закрывается, а ставится на паузу:
  // Escape и Tab уходят документу, а после его закрытия фокус возвращается
  // на ссылку, которой документ открыли, а не на первый переключатель.
  const dialogRef = useDialogFocus<HTMLDivElement>(mode !== 'hidden', closeCookieDialog, undefined, {
    paused: docModal !== null,
  });

  useEffect(() => () => cancelPendingTrackingRuntimeLoad(), []);

  const saveAndApply = useCallback(
    (categories: Omit<ConsentCategories, 'necessary'>, source: ConsentRecord['source']) => {
      const previous = consentRef.current;
      const consent = saveConsent(categories, region, source);
      consentRef.current = consent;
      pendingAutoRegionRef.current = null;
      applyConsent(consent, true, previous);
      setMode('hidden');
    },
    [region],
  );

  useEffect(() => {
    const syncConsent = (event: StorageEvent) => {
      if (event.key !== null && event.key !== CONSENT_KEY) return;
      const previous = consentRef.current;
      const next = loadConsent();
      consentRef.current = next;
      pendingAutoRegionRef.current = null;
      setDocModal(null);
      setAnalytics(next?.categories.analytics === true);
      setMarketing(next?.categories.marketing === true);
      cancelPendingTrackingRuntimeLoad();
      if (next) {
        setRegion(next.region);
        applyConsent(next, false, previous);
        setMode('hidden');
      } else {
        updateConsentState({ analytics: false, marketing: false });
        setMode('banner');
      }
    };
    window.addEventListener('storage', syncConsent);
    return () => window.removeEventListener('storage', syncConsent);
  }, []);

  const applyRegionAutoRef = useRef(applyRegionAuto);
  applyRegionAutoRef.current = applyRegionAuto;

  useEffect(() => {
    // Google Consent Mode v2: default-состояние должно быть выставлено раньше
    // любого решения по согласию — до того, как мы даже узнаем регион/выбор пользователя.
    setDefaultConsentState();

    const existing = loadConsent();
    if (existing) {
      consentRef.current = existing;
      setRegion(existing.region || 'UNKNOWN');
      setAnalytics(existing.categories.analytics);
      setMarketing(existing.categories.marketing);
      applyConsent(existing);
      setLoadingGeo(false);
      return;
    }

    let alive = true;

    void resolveGeo()
      .then((geo) => {
        if (!alive) return;

        const resolvedRegion = geo?.countryCode || 'UNKNOWN';
        setRegion(resolvedRegion);

        const requiresConsent = geo?.requiresConsent ?? requiresConsentByDefault();

        // DA-135: явный выбор человека важнее запоздавшего ответа о регионе.
        // Сохранённый выбор (в этой или соседней вкладке) не перезаписывается
        // ни автосогласием, ни баннером, а открытые настройки не закрываются.
        const decided = consentRef.current ?? loadConsent();
        if (decided) {
          consentRef.current = decided;
          return;
        }
        if (modeRef.current === 'modal') {
          if (!requiresConsent) pendingAutoRegionRef.current = resolvedRegion;
          return;
        }

        if (requiresConsent) {
          setMode('banner');
        } else {
          applyRegionAutoRef.current(resolvedRegion);
        }
      })
      .finally(() => {
        if (alive) setLoadingGeo(false);
      });

    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    return onOpenCookieSettings(() => {
      const stored = consentRef.current ?? loadConsent();
      setAnalytics(stored?.categories.analytics === true);
      setMarketing(stored?.categories.marketing === true);
      setMode('modal');
    });
  }, []);

  /*
   * Открытие настроек по адресу `?cookies=settings`.
   *
   * Заглушка закрытой страницы намеренно живёт без JavaScript и своего баннера
   * там нет — ставить его было бы обманом, потому что на заглушке не ставится
   * ни одна cookie. Но человеку, который не хочет cookie, нужен работающий
   * выход, и ссылка с заглушки ведёт сюда. Параметр сразу убирается из адреса,
   * чтобы окно не открывалось заново при обновлении и не попало в закладки.
   */
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('cookies') !== 'settings') return;

    params.delete('cookies');
    const query = params.toString();
    window.history.replaceState(
      window.history.state,
      '',
      `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`,
    );
    openCookieSettings();
  }, []);

  useEffect(() => {
    let previousPathname = router.state.location.pathname;
    let pendingPathname: string | null = null;
    let pendingRouteTimer: number | undefined;

    const flushPendingRoute = (pathname: string) => {
      if (pendingRouteTimer !== undefined) {
        window.clearTimeout(pendingRouteTimer);
        pendingRouteTimer = undefined;
      }
      if (pendingPathname !== pathname) return;
      pendingPathname = null;
      const consent = consentRef.current;
      if (!consent) return;
      if (!consent.categories.analytics && !consent.categories.marketing) return;
      trackPageView(pathname, {
        marketing: consent.categories.marketing,
        analytics: consent.categories.analytics,
      });
      if (consent.categories.analytics || consent.categories.marketing) {
        trackServiceViewContent(pathname, { marketing: consent.categories.marketing });
      }
    };

    const onSeoUpdated = () => {
      if (pendingPathname && router.state.location.pathname === pendingPathname) {
        flushPendingRoute(pendingPathname);
      }
    };

    window.addEventListener('ww:seo-updated', onSeoUpdated);

    const unsubscribe = router.subscribe((state) => {
      const pathname = state.location.pathname;
      if (pathname === previousPathname) return;
      previousPathname = pathname;
      if (pendingRouteTimer !== undefined) {
        window.clearTimeout(pendingRouteTimer);
        pendingRouteTimer = undefined;
      }
      pendingPathname = null;
      if (isTrackingExcludedPath(pathname)) {
        cancelPendingTrackingRuntimeLoad();
        return;
      }

      const consent = consentRef.current;
      if (consent) scheduleTrackingRuntimeLoad(consent.categories);
      pendingPathname = pathname;
      pendingRouteTimer = window.setTimeout(() => flushPendingRoute(pathname), 250);
    });

    return () => {
      if (pendingRouteTimer !== undefined) window.clearTimeout(pendingRouteTimer);
      window.removeEventListener('ww:seo-updated', onSeoUpdated);
      unsubscribe();
    };
  }, []);

  const acceptAll = useCallback(() => {
    setAnalytics(true);
    setMarketing(true);
    saveAndApply({ analytics: true, marketing: true }, 'user');
  }, [saveAndApply]);

  const rejectAll = useCallback(() => {
    setAnalytics(false);
    setMarketing(false);
    saveAndApply({ analytics: false, marketing: false }, 'user');
  }, [saveAndApply]);

  const saveCustom = useCallback(() => {
    saveAndApply({ analytics, marketing }, 'user');
  }, [analytics, marketing, saveAndApply]);

  const backFromSettings = useCallback(() => {
    // С первого визита «Назад» возвращает к баннеру; если согласие уже дано
    // (настройки открыты чипом) — просто закрываем окно без изменений.
    setMode(consentRef.current ? 'hidden' : 'banner');
  }, []);

  const showSettings = () => {
    if (mode !== 'banner') return;
    openCookieSettings();
  };

  const isVisible = mode !== 'hidden';

  // Баннер и ручные настройки — одно окно, поэтому общий механизм диалогов
  // при смене режима фокус не переставляет, а нажатая кнопка исчезает вместе
  // со старым видом — фокус уходил на страницу (DA-136). При переходе в
  // настройки фокус встаёт на первый переключатель, при возврате — на
  // «Выбрать вручную», которой их открыли.
  const previousModeRef = useRef<BannerMode>(mode);
  useEffect(() => {
    const previous = previousModeRef.current;
    previousModeRef.current = mode;
    if (previous === mode || previous === 'hidden' || mode === 'hidden') return;
    const frame = window.requestAnimationFrame(() => {
      const root = dialogRef.current;
      if (!root) return;
      const target = mode === 'banner'
        ? root.querySelector<HTMLElement>('[data-cookie-manual]')
        : root.querySelector<HTMLElement>('button[role="switch"]:not(:disabled)');
      target?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [dialogRef, mode]);

  useDialogScrollLock(isVisible);

  // Keep the opener mounted behind the backdrop while the settings are open.
  // Otherwise the focus restoration target disappears in the same commit.
  return (
    <>
      {!loadingGeo && consentRef.current && (
        <button
          type="button"
          data-cookie-settings-trigger
          aria-haspopup="dialog"
          onClick={openCookieSettings}
          className="fixed bottom-2 left-2 z-[55] inline-flex h-11 w-11 items-center justify-center rounded-full border border-border/60 bg-card/85 p-0 text-[11px] font-semibold text-muted-foreground backdrop-blur transition-colors hover:border-primary/40 hover:text-primary sm:h-auto sm:w-auto sm:gap-1.5 sm:px-3 sm:py-2 sm:text-xs md:bottom-4 md:left-4"
          aria-label="Открыть настройки cookie"
        >
          <BookCookieMark />
          <span aria-hidden="true">🍪</span>
          <span className="sr-only sm:not-sr-only">Cookie</span>
        </button>
      )}
    {isVisible && <div data-cookie-dialog className="fixed inset-0 z-[70] pointer-events-none">
      <div
        className="ww-cookie-backdrop absolute inset-0 bg-black/30 backdrop-blur-[1px] pointer-events-auto"
        onClick={showSettings}
      />

      <section
        role="dialog"
        aria-modal="true"
        aria-label="Настройки cookie"
        ref={dialogRef}
        tabIndex={-1}
        className="ww-banner-enter pointer-events-auto absolute inset-x-0 bottom-[max(0.75rem,env(safe-area-inset-bottom))] mx-auto max-h-[calc(100dvh-24px)] w-[min(94vw,440px)] overflow-y-auto overscroll-contain md:bottom-5"
      >
        <div className="ww-cookie-frame shadow-2xl">
          <div className="relative rounded-[19px] bg-[#0b0c1a]/95 px-4 py-4 backdrop-blur-xl sm:px-5">
            {mode === 'banner' ? (
              <>
                <div className="ww-cookie-heading flex items-center gap-2.5">
                  <BookCookieMark />
                  <span
                    aria-hidden="true"
                    className="h-2 w-2 flex-none rounded-full bg-gradient-to-r from-primary to-accent shadow-[0_0_12px_var(--primary)]"
                  />
                  <h3 className="text-[15px] font-extrabold tracking-tight">Приватность под контролем</h3>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                  Используем cookie, чтобы честно считать заявки и рекламу. Принимая, вы соглашаетесь с документами:
                </p>
                <DocLinks onOpen={setDocModal} className="mt-2" />
                <div className="ww-cookie-actions mt-3.5 flex gap-2">
                  <button
                    type="button"
                    onClick={rejectAll}
                    className="flex-1 rounded-xl border border-border px-3 py-2.5 text-sm font-semibold transition-colors hover:bg-muted/40"
                  >
                    Отклонить
                  </button>
                  <button
                    type="button"
                    onClick={acceptAll}
                    className="relative flex-1 overflow-hidden rounded-xl bg-gradient-to-r from-primary to-accent px-3 py-2.5 text-sm font-bold text-white shadow-lg shadow-primary/30 transition-opacity hover:opacity-95"
                  >
                    Принять всё
                    <span className="ww-sheen" aria-hidden="true" />
                  </button>
                </div>
                <button
                  type="button"
                  data-cookie-manual=""
                  onClick={showSettings}
                  className="mt-1.5 min-h-7 text-[11.5px] text-muted-foreground/90 underline decoration-dotted underline-offset-2 transition-colors hover:text-muted-foreground"
                >
                  Выбрать вручную
                </button>
              </>
            ) : (
              <>
                <div className="ww-cookie-heading flex items-center gap-2.5">
                  <span
                    aria-hidden="true"
                    className="h-2 w-2 flex-none rounded-full bg-gradient-to-r from-primary to-accent shadow-[0_0_12px_var(--primary)]"
                  />
                  <h3 className="text-[15px] font-extrabold tracking-tight">Что разрешаем</h3>
                </div>

                <div className="ww-cookie-choices mt-2 divide-y divide-white/10">
                  <div className="flex items-center justify-between gap-3 py-2.5">
                    <span>
                      <b className="block text-xs font-bold">Необходимые</b>
                      <span className="text-[10px] text-muted-foreground/70">работа сайта, форм и настроек</span>
                    </span>
                    <Switch checked disabled label="Необходимые cookie всегда включены" />
                  </div>
                  <div className="flex items-center justify-between gap-3 py-2.5">
                    <span>
                      <b className="block text-xs font-bold">Аналитика</b>
                      <span className="text-[10px] text-muted-foreground/70">посещаемость: GA4, Метрика</span>
                    </span>
                    <Switch checked={analytics} label="Аналитика" onToggle={() => setAnalytics((v) => !v)} />
                  </div>
                  <div className="flex items-center justify-between gap-3 py-2.5">
                    <span>
                      <b className="block text-xs font-bold">Маркетинг</b>
                      <span className="text-[10px] text-muted-foreground/70">оценка рекламы: Meta, TikTok</span>
                    </span>
                    <Switch checked={marketing} label="Маркетинг" onToggle={() => setMarketing((v) => !v)} />
                  </div>
                </div>

                <div className="ww-cookie-actions mt-3 flex gap-2">
                  <button
                    type="button"
                    onClick={backFromSettings}
                    className="flex-1 rounded-xl border border-border px-3 py-2.5 text-sm font-semibold transition-colors hover:bg-muted/40"
                  >
                    Назад
                  </button>
                  <button
                    type="button"
                    onClick={saveCustom}
                    className="relative flex-1 overflow-hidden rounded-xl bg-gradient-to-r from-primary to-accent px-3 py-2.5 text-sm font-bold text-white shadow-lg shadow-primary/30 transition-opacity hover:opacity-95"
                  >
                    Сохранить
                    <span className="ww-sheen" aria-hidden="true" />
                  </button>
                </div>
                <DocLinks onOpen={setDocModal} className="mt-2.5" />
              </>
            )}
          </div>
        </div>
      </section>

      {docModal && <LegalDialog cookie initial={docModal} onClose={() => setDocModal(null)} />}
    </div>}
    </>
  );
}
