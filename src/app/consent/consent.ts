import { safeAttributionValue, safeTrackingPath, safeTrackingUrl } from '../../../shared/tracking-url';
import { fetchGeoPayload } from '../utils/geoLookup';

import {
  META_ATTRIBUTION_KEY,
  META_EXTERNAL_ID_KEY,
  META_FBC_KEY,
  META_FBP_KEY,
  META_FIRST_TOUCH_KEY,
  META_LAST_TOUCH_KEY,
  META_SESSION_ID_KEY,
  META_USER_DATA_KEY,
  loadConsent,
  type ConsentCategories,
  type ConsentRecord,
} from './consentStorage';

// Чтение, запись и сброс согласия живут в `consentStorage.ts`: его импортирует
// очередь заявок со стартового пути, и ей не нужны пиксели и хеширование.
// Здесь они переэкспортируются, чтобы остальной код ничего не менял.
export {
  loadConsent,
  saveConsent,
  clearConsent,
  type ConsentCategories,
  type ConsentRecord,
} from './consentStorage';

export type GeoResolution = {
  countryCode: string;
  requiresConsent: boolean;
  source: 'cloudflare' | 'ipwhois';
};

const META_SESSION_TTL_MS = 30 * 60 * 1000;
const META_FBC_TTL_MS = 90 * 24 * 60 * 60 * 1000;
const OPEN_SETTINGS_EVENT = 'open-cookie-settings';
let settingsRequested = false;

const REGULATED_COUNTRIES = new Set([
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR',
  'HU', 'IS', 'IE', 'IT', 'LV', 'LI', 'LT', 'LU', 'MT', 'NL', 'NO', 'PL',
  'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'GB', 'CH'
]);

export function openCookieSettings(): void {
  // A legal page or footer can be ready before the deferred manager.
  settingsRequested = true;
  window.dispatchEvent(new CustomEvent(OPEN_SETTINGS_EVENT));
}

export function onOpenCookieSettings(handler: () => void): () => void {
  const listener = () => {
    settingsRequested = false;
    handler();
  };
  window.addEventListener(OPEN_SETTINGS_EVENT, listener);
  if (settingsRequested) listener();
  return () => window.removeEventListener(OPEN_SETTINGS_EVENT, listener);
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => reject(new Error('timeout')), ms);
    promise
      .then((value) => {
        window.clearTimeout(timeout);
        resolve(value);
      })
      .catch((error) => {
        window.clearTimeout(timeout);
        reject(error);
      });
  });
}

function evaluateCountry(countryCode: string): boolean {
  return REGULATED_COUNTRIES.has(countryCode.toUpperCase());
}

async function resolveViaCloudflare(): Promise<GeoResolution> {
  // Общий запрос с формой заявки: регион нужен и ей, и баннеру согласия.
  const data = await fetchGeoPayload();
  if (!data) throw new Error('geo endpoint unavailable');
  if (!data?.countryCode || typeof data.requiresConsent !== 'boolean') {
    throw new Error('invalid geo payload');
  }

  return {
    countryCode: data.countryCode,
    requiresConsent: data.requiresConsent,
    source: 'cloudflare',
  };
}

async function resolveViaIpWhoIs(): Promise<GeoResolution> {
  const response = await fetch('https://ipwho.is/', { method: 'GET' });
  if (!response.ok) throw new Error('ipwho.is unavailable');
  const data = await response.json() as { success?: boolean; country_code?: string };

  if (!data?.success || !data.country_code) {
    throw new Error('ipwho.is invalid payload');
  }

  return {
    countryCode: data.country_code,
    requiresConsent: evaluateCountry(data.country_code),
    source: 'ipwhois',
  };
}

export async function resolveGeo(): Promise<GeoResolution | null> {
  try {
    return await withTimeout(resolveViaCloudflare(), 1200);
  } catch {
    try {
      return await withTimeout(resolveViaIpWhoIs(), 1400);
    } catch {
      return null;
    }
  }
}

export function requiresConsentByDefault(): boolean {
  // НАМЕРЕННОЕ бизнес-решение владельца сайта, НЕ баг — не менять.
  // Если /api/geo и резервный ipwho.is не смогли определить регион, сайт
  // НЕ показывает баннер согласия и включает аналитику/маркетинг автоматически
  // (см. вызов saveConsent(..., 'region_auto') в CookieConsentManager.tsx).
  // Для регулируемых регионов (EEA/UK и т.п.), которые /api/geo определяет
  // успешно, баннер согласия по-прежнему показывается как положено.
  // Решение сознательно принято владельцем — не переводить в true "для надёжности".
  return false;
}

let gaLoaded = false;
let ymLoaded = false;
let metaLoaded = false;
let ttLoaded = false;
let gtmLoaded = false;
let analyticsLoadPromise: Promise<void> | null = null;
let marketingLoadPromise: Promise<void> | null = null;
let analyticsConfigLogged = false;
let gaQueuePrepared = false;
let ymQueuePrepared = false;
let gtmQueuePrepared = false;
let metaQueuePrepared = false;
let tiktokQueuePrepared = false;
let lastTrackedPath = '';
let lastTrackedAt = 0;
let engagedViewTimerId: number | undefined;

function normalizeTrackingPath(path: string): string {
  const normalized = `/${String(path || '/').split(/[?#]/, 1)[0].replace(/^\/+|\/+$/g, '')}`;
  return normalized === '/' ? '/' : normalized;
}

export function isTrackingExcludedPath(path: string): boolean {
  return /^\/admin(?:\/|$)/.test(normalizeTrackingPath(path));
}

function isMeaningfulContentPath(path: string): boolean {
  const normalized = normalizeTrackingPath(path);
  return normalized === '/'
    || /^\/(meta-ads|google-ads|consult|meta-apps|online-schools|reels|about|blog|cases|faq|marketing-glossary|calculator|roi-calculator)(?:\/|$)/.test(normalized);
}

const DEFAULT_GTM_ID = 'GTM-T88BWXVV';
const DEFAULT_GA_MEASUREMENT_ID = 'G-ZV18R9DLVC';
const DEFAULT_YANDEX_METRIKA_ID = 108699980;
const DEFAULT_META_PIXEL_ID = '926332213606723';

type AnalyticsRuntimeStatus = {
  runtime: 'gtm' | 'direct';
  gaLoaded: boolean;
  ymLoaded: boolean;
  gtmLoaded: boolean;
  gaId: string;
  ymId: number | null;
  gtmId: string;
  updatedAt: string;
};

function setAnalyticsRuntimeStatus(status: AnalyticsRuntimeStatus): void {
  (window as Window & { __wwAnalyticsRuntime?: AnalyticsRuntimeStatus }).__wwAnalyticsRuntime = status;
}

const externalScriptLoads = new Map<string, Promise<void>>();

function appendExternalScript(src: string): Promise<void> {
  const absoluteSrc = new URL(src, document.baseURI).href;
  const pending = externalScriptLoads.get(absoluteSrc);
  if (pending) return pending;

  const existing = Array.from(document.scripts).find((candidate) => candidate.src === absoluteSrc);
  if (existing?.dataset.wwRuntimeLoaded === 'true') return Promise.resolve();
  const existingReadyState = (existing as (HTMLScriptElement & { readyState?: string }) | undefined)?.readyState;
  if (existing && (existingReadyState === 'loaded' || existingReadyState === 'complete')) {
    existing.dataset.wwRuntimeLoaded = 'true';
    return Promise.resolve();
  }

  const script = existing ?? document.createElement('script');
  const ownedScript = !existing;
  if (ownedScript) {
    script.src = absoluteSrc;
    script.async = true;
    script.dataset.wwTrackingRuntime = 'true';
  }

  const load = new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      script.removeEventListener('load', onLoad);
      script.removeEventListener('error', onError);
    };
    const onLoad = () => {
      cleanup();
      script.dataset.wwRuntimeLoaded = 'true';
      resolve();
    };
    const onError = () => {
      cleanup();
      if (ownedScript) script.remove();
      reject(new Error(`Failed to load script ${absoluteSrc}`));
    };

    script.addEventListener('load', onLoad, { once: true });
    script.addEventListener('error', onError, { once: true });
    if (ownedScript) document.head.appendChild(script);
  });

  externalScriptLoads.set(absoluteSrc, load);
  void load.catch(() => externalScriptLoads.delete(absoluteSrc));
  return load;
}

function env(name: string): string {
  const value = (import.meta as ImportMeta & { env?: Record<string, string> }).env?.[name];
  return (value || '').trim();
}

function getYandexMetrikaId(): number | null {
  const raw = env('VITE_YANDEX_METRIKA_ID');
  if (!raw) return DEFAULT_YANDEX_METRIKA_ID;
  const parsed = Number(raw);
  return Number.isNaN(parsed) ? DEFAULT_YANDEX_METRIKA_ID : parsed;
}

function getGoogleAnalyticsId(): string {
  return env('VITE_GA_MEASUREMENT_ID') || DEFAULT_GA_MEASUREMENT_ID;
}

function getGoogleTagManagerId(): string {
  return env('VITE_GTM_ID') || DEFAULT_GTM_ID;
}

function getMetaPixelId(): string {
  return env('VITE_META_PIXEL_ID') || DEFAULT_META_PIXEL_ID;
}

function getTiktokPixelId(): string {
  return env('VITE_TIKTOK_PIXEL_ID');
}


function shouldUseTagManagerForAnalytics(): boolean {
  const mode = env('VITE_ANALYTICS_RUNTIME').toLowerCase();
  if (mode === 'direct') return false;
  if (mode === 'gtm') return true;
  // Default to direct mode so GA4 + Yandex work out-of-the-box even when GTM
  // container does not contain matching tags/triggers in production.
  return false;
}

let consentDefaultSet = false;

function gtagShim(): (...args: unknown[]) => void {
  const win = window as Window & { dataLayer?: unknown[]; gtag?: (...args: unknown[]) => void };
  win.dataLayer = win.dataLayer || [];
  if (!win.gtag) {
    win.gtag = (...args: unknown[]) => {
      (win.dataLayer as unknown[]).push(args);
    };
  }
  return win.gtag;
}

function prepareTagManagerQueue(gtmId: string): void {
  if (!gtmId || gtmQueuePrepared) return;
  const win = window as Window & { dataLayer?: unknown[] };
  win.dataLayer = win.dataLayer || [];
  win.dataLayer.push({ 'gtm.start': new Date().getTime(), event: 'gtm.js' });
  gtmQueuePrepared = true;
}

function prepareDirectAnalyticsQueues(gaId: string, ymId: number | null): void {
  if (gaId && !gaQueuePrepared) {
    const gtag = gtagShim();
    gtag('js', new Date());
    gtag('config', gaId, { anonymize_ip: true, send_page_view: false, page_location: getTrackingPageUrl(), page_referrer: trackingReferrer() || '' });
    gaQueuePrepared = true;
  }

  if (ymId && !ymQueuePrepared) {
    const win = window as unknown as Window & {
      ym?: ((...args: unknown[]) => void) & { a?: unknown[][]; l?: number };
      dataLayer?: unknown[];
      [key: `yaCounter${number}`]: unknown;
    };
    win.dataLayer = win.dataLayer || [];

    if (!win.ym) {
      const queuedYm = ((...args: unknown[]) => {
        queuedYm.a = queuedYm.a || [];
        queuedYm.a.push(args);
      }) as ((...args: unknown[]) => void) & { a?: unknown[][]; l?: number };
      queuedYm.l = Date.now();
      win.ym = queuedYm;
    }

    const existingCounterKey = `yaCounter${ymId}` as const;
    if (typeof win[existingCounterKey] === 'undefined') {
      win.ym(ymId, 'init', {
        defer: true,
        webvisor: true,
        clickmap: true,
        ecommerce: 'dataLayer',
        referrer: trackingReferrer(),
        url: getTrackingPageUrl(),
        accurateTrackBounce: true,
        trackLinks: true,
      });
    }
    ymQueuePrepared = true;
  }
}

type FbqQueueFn = ((...args: unknown[]) => void) & {
  callMethod?: (...args: unknown[]) => void;
  loaded?: boolean;
  version?: string;
  queue: unknown[][];
};

function prepareMetaQueue(metaId: string): void {
  if (!metaId || metaQueuePrepared) return;

  const win = window as Window & { fbq?: (...args: unknown[]) => void; _fbq?: (...args: unknown[]) => void };
  if (!win.fbq) {
    const fbq: FbqQueueFn = Object.assign(
      (...args: unknown[]) => {
        if (fbq.callMethod) fbq.callMethod(...args);
        else fbq.queue.push(args);
      },
      {
        loaded: true,
        version: '2.0',
        queue: [] as unknown[][],
      },
    );
    win.fbq = fbq;
    win._fbq = fbq;
  }

  const browserContext = getMetaBrowserContext(window.location.pathname);
  const advancedMatching = {
    external_id: browserContext.external_id,
    em: browserContext.em,
    ph: browserContext.ph,
    fn: browserContext.fn,
    ln: browserContext.ln,
  };
  const hasAdvancedMatching = Object.values(advancedMatching).some(Boolean);
  if (hasAdvancedMatching) win.fbq?.('init', metaId, advancedMatching);
  else win.fbq?.('init', metaId);
  metaQueuePrepared = true;
}

function prepareTiktokQueue(tiktokId: string): void {
  if (!tiktokId || tiktokQueuePrepared) return;

  const win = window as Window & { ttq?: any };
  if (!win.ttq || typeof win.ttq.load !== 'function') {
    const ttq: any = (win.ttq = win.ttq || {});
    const ttMethods = ['page', 'track', 'identify', 'instances', 'debug', 'on', 'off', 'once', 'ready', 'alias', 'group', 'enableCookie', 'disableCookie'];
    ttMethods.forEach((method) => {
      ttq[method] = (...args: unknown[]) => {
        ((ttq as unknown as { _q?: unknown[][] })._q ||= []).push([method, ...args]);
      };
    });
    ttq.load = (id: string) => {
      ttq._t = ttq._t || {};
      ttq._t[id] = [];
      ttq._o = ttq._o || {};
      ttq._o[id] = {};
      ttq._partner = 'whalewzrd';
      const script = document.createElement('script');
      script.type = 'text/javascript';
      script.async = true;
      script.src = 'https://analytics.tiktok.com/i18n/pixel/events.js';
      const first = document.getElementsByTagName('script')[0];
      first?.parentNode?.insertBefore(script, first);
    };
  }
  tiktokQueuePrepared = true;
}

export function prepareTrackingQueues(categories: Pick<ConsentCategories, 'analytics' | 'marketing'>): void {
  if (categories.analytics) {
    if (shouldUseTagManagerForAnalytics()) prepareTagManagerQueue(getGoogleTagManagerId());
    else prepareDirectAnalyticsQueues(getGoogleAnalyticsId(), getYandexMetrikaId());
  }

  if (categories.marketing) {
    prepareMetaQueue(getMetaPixelId());
    prepareTiktokQueue(getTiktokPixelId());
  }
}

// Google Consent Mode v2. Должно вызываться максимально рано (до/во время
// первого рендера), ещё до того как известно, даст ли пользователь согласие —
// поэтому это отдельная функция, а не часть ensureAnalyticsLoaded().
export function setDefaultConsentState(): void {
  if (consentDefaultSet) return;
  consentDefaultSet = true;
  gtagShim()('consent', 'default', {
    ad_storage: 'denied',
    analytics_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
    wait_for_update: 500,
  });
}

export function updateConsentState(categories: Pick<ConsentCategories, 'analytics' | 'marketing'>): void {
  gtagShim()('consent', 'update', {
    analytics_storage: categories.analytics ? 'granted' : 'denied',
    ad_storage: categories.marketing ? 'granted' : 'denied',
    ad_user_data: categories.marketing ? 'granted' : 'denied',
    ad_personalization: categories.marketing ? 'granted' : 'denied',
  });

  const ymId = getYandexMetrikaId();
  if (!categories.analytics && ymQueuePrepared && ymId) {
    const ym = (window as Window & { ym?: ((...args: unknown[]) => void) & { a?: unknown[][] } }).ym;
    if (ym && Array.isArray(ym.a) && !ymLoaded) ym.a.length = 0;
    else ym?.(ymId, 'destruct');
    ymQueuePrepared = false;
    lastAnalyticsReferrer = '';
  }
  const win = window as Window & {
    fbq?: (...args: unknown[]) => void;
    ttq?: { enableCookie?: () => void; disableCookie?: () => void };
  };
  win.fbq?.('consent', categories.marketing ? 'grant' : 'revoke');
  if (categories.marketing) win.ttq?.enableCookie?.();
  else win.ttq?.disableCookie?.();
}

function hasCurrentTrackingConsent(category: 'analytics' | 'marketing'): boolean {
  if (isTrackingExcludedPath(window.location.pathname)) return false;
  return loadConsent()?.categories[category] === true;
}

async function loadAnalyticsRuntimes(): Promise<void> {
  const gaId = getGoogleAnalyticsId();
  const ymId = getYandexMetrikaId();
  const gtmId = getGoogleTagManagerId();
  const useTagManagerRuntime = shouldUseTagManagerForAnalytics();

  if (useTagManagerRuntime) prepareTagManagerQueue(gtmId);
  else prepareDirectAnalyticsQueues(gaId, ymId);

  // Сводка настроек — только в разработке: посетителю в консоли она ни к чему.
  if (!analyticsConfigLogged && import.meta.env.DEV) {
    console.info('[analytics] bootstrap config', {
      gtmId,
      gaId,
      ymId,
      hasDataLayer: Array.isArray((window as Window & { dataLayer?: unknown[] }).dataLayer),
      analyticsRuntime: useTagManagerRuntime ? 'gtm' : 'direct',
    });
    analyticsConfigLogged = true;
  }

  if (useTagManagerRuntime && gtmId && !gtmLoaded && hasCurrentTrackingConsent('analytics')) {
    try {
      await appendExternalScript(`https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(gtmId)}`);
      gtmLoaded = true;
    } catch (error) {
      console.warn('[analytics] GTM load failed', error);
    }
  }

  if (!useTagManagerRuntime && gaId && !gaLoaded && hasCurrentTrackingConsent('analytics')) {
    try {
      await appendExternalScript(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(gaId)}`);
      gaLoaded = true;
    } catch (error) {
      console.warn('[analytics] Google Analytics load failed', error);
    }
  }

  // Consent may be withdrawn while Google is still loading. Re-check before
  // every subsequent vendor so a started request never opens the next one.
  if (!useTagManagerRuntime && ymId && !ymLoaded && hasCurrentTrackingConsent('analytics')) {
    try {
      await appendExternalScript('https://mc.yandex.ru/metrika/tag.js');
      ymLoaded = true;
    } catch (error) {
      console.warn('[analytics] Yandex Metrika load failed', error);
    }
  }

  setAnalyticsRuntimeStatus({
    runtime: useTagManagerRuntime ? 'gtm' : 'direct',
    gaLoaded,
    ymLoaded,
    gtmLoaded,
    gaId,
    ymId,
    gtmId,
    updatedAt: new Date().toISOString(),
  });
}

export function ensureAnalyticsLoaded(): Promise<void> {
  if (analyticsLoadPromise) return analyticsLoadPromise;
  analyticsLoadPromise = loadAnalyticsRuntimes().finally(() => {
    analyticsLoadPromise = null;
  });
  return analyticsLoadPromise;
}

async function loadMarketingRuntimes(): Promise<void> {
  const metaId = getMetaPixelId();
  const tiktokId = getTiktokPixelId();

  prepareMetaQueue(metaId);
  prepareTiktokQueue(tiktokId);

  // The queue already contains init and any early events; loading the runtime
  // later flushes them without making the pixel part of the render path.
  if (metaId && !metaLoaded && hasCurrentTrackingConsent('marketing')) {
    try {
      await appendExternalScript('https://connect.facebook.net/en_US/fbevents.js');
      metaLoaded = true;
    } catch (error) {
      console.warn('[marketing] Meta Pixel load failed', error);
    }
  }

  // A consent change while Meta is loading must stop the TikTok request.
  if (tiktokId && !ttLoaded && hasCurrentTrackingConsent('marketing')) {
    const win = window as Window & { ttq?: any };
    // Защита стоит на самом `ttq`, а не только на `load`: если очередь по любой
    // причине не создалась, TypeError вылетел бы из loadMarketingRuntimes() уже
    // после загрузки пикселя Meta и отравил бы общий marketingLoadPromise.
    win.ttq?.load?.(tiktokId);
    ttLoaded = true;
  }
}

export function ensureMarketingLoaded(): Promise<void> {
  if (marketingLoadPromise) return marketingLoadPromise;
  marketingLoadPromise = loadMarketingRuntimes().finally(() => {
    marketingLoadPromise = null;
  });
  return marketingLoadPromise;
}

export type MetaBrowserContext = {
  page_title?: string;
  page_path?: string;
  page_location?: string;
  referrer?: string;
  external_id?: string;
  em?: string;
  ph?: string;
  fn?: string;
  ln?: string;
  zp?: string;
  ge?: 'm' | 'f';
  dobd?: string;
  dobm?: string;
  doby?: string;
  madid?: string;
  fbp?: string;
  fbc?: string;
  fbclid?: string;
  landing_page_url?: string;
  first_touch_url?: string;
  first_touch_at?: string;
  last_touch_url?: string;
  last_touch_at?: string;
  session_id?: string;
  browser_language?: string;
  screen_width?: number;
  screen_height?: number;
  viewport_width?: number;
  viewport_height?: number;
  device_pixel_ratio?: number;
  timezone_offset?: number;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_content?: string;
  utm_term?: string;
  utm_id?: string;
  gclid?: string;
  wbraid?: string;
  gbraid?: string;
  yclid?: string;
  analytics_consent?: boolean;
  marketing_consent?: boolean;
  consent_version?: number;
  consent_source?: ConsentRecord['source'];
  consent_region?: string;
  consent_timestamp?: number;
  event_time?: number;
  lead_id?: string;
  search_string?: string;
};


function safeReadLocalStorage(key: string): string | undefined {
  try {
    return localStorage.getItem(key) || undefined;
  } catch {
    return undefined;
  }
}

function safeWriteLocalStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage may be unavailable in private mode; analytics still works without it.
  }
}


type StoredMetaUserData = {
  em?: string;
  ph?: string;
  fn?: string;
  ln?: string;
  updatedAt: number;
  expiresAt: number;
};

const META_USER_DATA_TTL_MS = 180 * 24 * 60 * 60 * 1000;

function normalizeEmailForMeta(value: string): string {
  return value.trim().toLowerCase();
}

function normalizePhoneForMeta(value: string): string {
  return value.trim().replace(/\D/g, '');
}

function normalizeTextForMeta(value: string): string {
  return value.trim().toLowerCase().replace(/[\s\p{P}\p{S}_]+/gu, '');
}

/**
 * Имя и фамилия для ключей сопоставления Meta.
 *
 * Фамилия — **последнее** слово, а не всё после первого. «Иван Петрович
 * Сидоров» давал `ln` = «петровичсидоров»: Meta хеширует это целиком, и с
 * настоящей фамилией такой хеш не совпадает никогда. Отчество в ключах
 * сопоставления не участвует, поэтому его место — не в фамилии.
 *
 * Разбивка обязана совпадать во всех четырёх местах: пиксель здесь,
 * `/api/lead`, события качества и тестовое событие. Иначе хеши `fn`/`ln` одного
 * человека разойдутся между браузером и сервером и перестанут дедуплицироваться.
 */
function splitNameForMeta(name: string): { firstName?: string; lastName?: string } {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return {
    firstName: parts[0],
    lastName: parts.length > 1 ? parts[parts.length - 1] : undefined,
  };
}

function isSha256Hex(value: string | undefined): boolean {
  return Boolean(value && /^[a-f0-9]{64}$/i.test(value));
}

async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuffer)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function getStoredMetaUserData(now = Date.now()): Pick<StoredMetaUserData, 'em' | 'ph' | 'fn' | 'ln'> {
  const raw = safeReadLocalStorage(META_USER_DATA_KEY);
  if (!raw) return {};

  try {
    const parsed = JSON.parse(raw) as StoredMetaUserData;
    if (!parsed || parsed.expiresAt <= now) return {};
    return {
      em: isSha256Hex(parsed.em) ? parsed.em : undefined,
      ph: isSha256Hex(parsed.ph) ? parsed.ph : undefined,
      fn: isSha256Hex(parsed.fn) ? parsed.fn : undefined,
      ln: isSha256Hex(parsed.ln) ? parsed.ln : undefined,
    };
  } catch {
    return {};
  }
}

export async function rememberMetaLeadIdentifiers(input: { email?: string; phone?: string; name?: string }): Promise<void> {
  if (!hasMarketingConsent()) return;

  const now = Date.now();
  const existing = getStoredMetaUserData(now);
  const email = input.email ? normalizeEmailForMeta(input.email) : '';
  const phone = input.phone ? normalizePhoneForMeta(input.phone) : '';
  const { firstName, lastName } = input.name ? splitNameForMeta(input.name) : {};

  const [em, ph, fn, ln] = await Promise.all([
    email ? sha256Hex(email) : Promise.resolve(existing.em),
    phone ? sha256Hex(phone) : Promise.resolve(existing.ph),
    firstName ? sha256Hex(normalizeTextForMeta(firstName)) : Promise.resolve(existing.fn),
    lastName ? sha256Hex(normalizeTextForMeta(lastName)) : Promise.resolve(existing.ln),
  ]);

  // Consent may have been revoked in this tab or another tab while hashing.
  if (!hasMarketingConsent() || (!em && !ph && !fn && !ln)) return;

  safeWriteLocalStorage(META_USER_DATA_KEY, JSON.stringify({
    em,
    ph,
    fn,
    ln,
    updatedAt: now,
    expiresAt: now + META_USER_DATA_TTL_MS,
  } satisfies StoredMetaUserData));
}

function getCookieValue(name: string): string | undefined {
  const encodedName = `${name}=`;
  const pair = document.cookie
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(encodedName));
  if (!pair) return undefined;
  try {
    return decodeURIComponent(pair.slice(encodedName.length));
  } catch {
    return pair.slice(encodedName.length);
  }
}

function getUrlParam(url: URL, name: string): string | undefined {
  return url.searchParams.get(name)?.trim() || undefined;
}

function createFbcFromFbclid(fbclid: string | undefined, timestampMs = Date.now()): string | undefined {
  return fbclid ? `fb.1.${timestampMs}.${fbclid}` : undefined;
}

type StoredFbc = {
  fbclid: string;
  value: string;
  expiresAt: number;
};

function readStoredFbc(now = Date.now()): StoredFbc | undefined {
  const raw = safeReadLocalStorage(META_FBC_KEY);
  if (!raw) return undefined;

  try {
    const parsed = JSON.parse(raw) as StoredFbc;
    if (!parsed?.value || !parsed.fbclid || parsed.expiresAt <= now) return undefined;
    return parsed;
  } catch {
    return undefined;
  }
}

/**
 * `fbclidSeenAt` — когда этот `fbclid` впервые пришёл в адресе (CL-20). Meta
 * ждёт в `fbc` время появления клика, а не момент сборки события: иначе `fbc`,
 * пересобранный из сохранённой атрибуции, получал время заявки.
 */
function getOrCreateFbc(fbclid: string | undefined, fbclidSeenAt?: number): string | undefined {
  if (!hasMarketingConsent()) return undefined;
  const now = Date.now();
  const stored = readStoredFbc(now);

  if (!fbclid) return stored?.value;
  if (stored?.fbclid === fbclid && stored.expiresAt > now) return stored.value;

  const clickTime = fbclidSeenAt && fbclidSeenAt <= now && now - fbclidSeenAt < META_FBC_TTL_MS ? fbclidSeenAt : now;
  const value = createFbcFromFbclid(fbclid, clickTime);
  if (value) {
    safeWriteLocalStorage(META_FBC_KEY, JSON.stringify({
      fbclid,
      value,
      expiresAt: now + META_FBC_TTL_MS,
    } satisfies StoredFbc));
  }

  return value;
}

// Если пиксель заблокирован (ad blocker) или ещё не успел поставить cookie _fbp,
// генерируем fbp сами по официальному формату Meta (fb.1.{время в мс}.{случайное число})
// и сохраняем, чтобы значение было стабильным между страницами и визитами.
// Meta это явно разрешает; только при согласии на маркетинг.
function trySetFbpCookie(value: string): void {
  try {
    const host = window.location.hostname.toLowerCase();
    const isCanonicalDomain = host === 'whalewzrd.com' || host.endsWith('.whalewzrd.com');
    const domainAttr = isCanonicalDomain ? ' Domain=.whalewzrd.com;' : '';
    document.cookie = `_fbp=${encodeURIComponent(value)}; Max-Age=${90 * 24 * 60 * 60}; Path=/;${domainAttr} SameSite=Lax; Secure`;
  } catch {
    // cookie может быть недоступна — достаточно localStorage
  }
}

function getOrCreateFbp(): string | undefined {
  if (!hasMarketingConsent()) return undefined;
  const cookieFbp = getCookieValue('_fbp');
  if (cookieFbp) return cookieFbp;

  const stored = safeReadLocalStorage(META_FBP_KEY);
  if (stored) {
    trySetFbpCookie(stored);
    return stored;
  }

  const generated = `fb.1.${Date.now()}.${Math.floor(Math.random() * 2147483647)}`;
  safeWriteLocalStorage(META_FBP_KEY, generated);
  trySetFbpCookie(generated);
  return generated;
}

type StoredSession = {
  id: string;
  lastSeenAt: number;
  expiresAt: number;
};

function persistSession(id: string, now = Date.now()): string {
  safeWriteLocalStorage(META_SESSION_ID_KEY, JSON.stringify({
    id,
    lastSeenAt: now,
    expiresAt: now + META_SESSION_TTL_MS,
  } satisfies StoredSession));
  return id;
}

/**
 * Создаёт уникальный UUID v4 для дедупликации Pixel / CAPI / dataLayer.
 * Безопасен для старых окружений (Safari 11-15.3, WebView), где нет crypto.randomUUID (F-051).
 */
export function createEventId(): string {
  if (typeof crypto !== 'undefined') {
    if (typeof crypto.randomUUID === 'function') {
      try {
        return crypto.randomUUID();
      } catch {
        // Fallback to getRandomValues below
      }
    }
    if (typeof crypto.getRandomValues === 'function') {
      try {
        const bytes = new Uint8Array(16);
        crypto.getRandomValues(bytes);
        bytes[6] = (bytes[6] & 0x0f) | 0x40;
        bytes[8] = (bytes[8] & 0x3f) | 0x80;
        const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
        return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
      } catch {
        // Fallback
      }
    }
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function getOrCreateSessionId(): string | undefined {
  const now = Date.now();
  const existing = safeReadLocalStorage(META_SESSION_ID_KEY);

  if (existing) {
    try {
      const parsed = JSON.parse(existing) as StoredSession;
      if (parsed?.id && parsed.expiresAt > now) {
        return persistSession(parsed.id, now);
      }
    } catch {
      // Backward compatibility with the previous plain-string session ID format.
      return persistSession(existing, now);
    }
  }

  try {
    return persistSession(createEventId(), now);
  } catch {
    return undefined;
  }
}

type TouchPoint = {
  url: string;
  at: string;
};

function captureTouchPoint(url: string): { firstTouch: TouchPoint; lastTouch: TouchPoint } {
  const now = new Date().toISOString();
  const firstRaw = safeReadLocalStorage(META_FIRST_TOUCH_KEY);
  let firstTouch: TouchPoint | undefined;
  if (firstRaw) {
    try {
      firstTouch = JSON.parse(firstRaw) as TouchPoint;
    } catch {
      firstTouch = undefined;
    }
  }

  if (firstTouch?.url) {
    const clean = safeTrackingUrl(firstTouch.url);
    if (clean) firstTouch = { url: clean, at: firstTouch.at };
    else firstTouch = undefined;
  }
  if (!firstTouch?.url) {
    firstTouch = { url, at: now };
    safeWriteLocalStorage(META_FIRST_TOUCH_KEY, JSON.stringify(firstTouch));
  }

  const lastTouch = { url, at: now };
  safeWriteLocalStorage(META_LAST_TOUCH_KEY, JSON.stringify(lastTouch));
  return { firstTouch, lastTouch };
}

function getOrCreateMetaExternalId(): string | undefined {
  if (!hasMarketingConsent()) return undefined;
  const existing = safeReadLocalStorage(META_EXTERNAL_ID_KEY);
  if (existing) return existing;

  try {
    const id = createEventId();
    safeWriteLocalStorage(META_EXTERNAL_ID_KEY, id);
    return id;
  } catch {
    return undefined;
  }
}

type StoredAttribution = {
  values: Partial<Record<'utm_source' | 'utm_medium' | 'utm_campaign' | 'utm_content' | 'utm_term' | 'utm_id' | 'fbclid' | 'gclid' | 'wbraid' | 'gbraid' | 'yclid', string>>;
  expiresAt: number;
  /** Время, когда сохранённый `fbclid` впервые пришёл в адресе (CL-20). */
  fbclidAt?: number;
};

function readStoredAttributionRecord(now = Date.now()): StoredAttribution | null {
  const raw = safeReadLocalStorage(META_ATTRIBUTION_KEY);
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as StoredAttribution;
    if (!parsed?.values || parsed.expiresAt <= now) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Атрибуция и время первого появления её `fbclid`. */
function getAttributionWithFallback(currentUrl: URL): StoredAttribution['values'] & { fbclidAt?: number } {
  const current = {
    utm_source: getUrlParam(currentUrl, 'utm_source'),
    utm_medium: getUrlParam(currentUrl, 'utm_medium'),
    utm_campaign: getUrlParam(currentUrl, 'utm_campaign'),
    utm_content: getUrlParam(currentUrl, 'utm_content'),
    utm_term: getUrlParam(currentUrl, 'utm_term'),
    utm_id: getUrlParam(currentUrl, 'utm_id'),
    fbclid: getUrlParam(currentUrl, 'fbclid'),
    gclid: getUrlParam(currentUrl, 'gclid'),
    wbraid: getUrlParam(currentUrl, 'wbraid'),
    gbraid: getUrlParam(currentUrl, 'gbraid'),
    yclid: getUrlParam(currentUrl, 'yclid'),
  };

  const storedRecord = readStoredAttributionRecord();
  const stored = Object.fromEntries(Object.entries(storedRecord?.values ?? {}).flatMap(([key, raw]) => {
    const safe = safeAttributionValue(key, raw);
    return safe ? [[key, safe]] : [];
  })) as StoredAttribution['values'];
  const merged = { ...stored };
  let hasCurrentValue = false;

  for (const [key, value] of Object.entries(current)) {
    if (value) {
      merged[key as keyof StoredAttribution['values']] = value;
      hasCurrentValue = true;
    }
  }

  // Новый `fbclid` получает текущее время, прежний сохраняет своё.
  const fbclidAt = merged.fbclid
    ? (merged.fbclid === stored.fbclid && storedRecord?.fbclidAt ? storedRecord.fbclidAt : Date.now())
    : undefined;

  if (hasCurrentValue) {
    safeWriteLocalStorage(META_ATTRIBUTION_KEY, JSON.stringify({
      values: merged,
      expiresAt: Date.now() + META_FBC_TTL_MS,
      ...(fbclidAt ? { fbclidAt } : {}),
    } satisfies StoredAttribution));
  }

  return { ...merged, fbclidAt };
}

function getConsentSnapshot(): Pick<MetaBrowserContext, 'analytics_consent' | 'marketing_consent' | 'consent_version' | 'consent_source' | 'consent_region' | 'consent_timestamp'> {
  const consent = loadConsent();
  return {
    analytics_consent: consent?.categories.analytics === true,
    marketing_consent: consent?.categories.marketing === true,
    consent_version: consent?.version,
    consent_source: consent?.source,
    consent_region: consent?.region,
    consent_timestamp: consent?.timestamp,
  };
}

function hasMarketingConsent(): boolean {
  return getConsentSnapshot().marketing_consent === true;
}

function hasAnalyticsConsent(): boolean {
  return loadConsent()?.categories.analytics === true;
}

function getTrackingPageUrl(rawUrl = window.location.href): string {
  return safeTrackingUrl(rawUrl) || window.location.origin + '/';
}

function trackingReferrer(): string | undefined {
  return safeTrackingUrl(document.referrer, 'referrer');
}

export function getMetaBrowserContext(pagePath = window.location.pathname): MetaBrowserContext {
  pagePath = safeTrackingPath(pagePath) || '/';
  const currentUrl = new URL(window.location.href);
  const trackingPageUrl = getTrackingPageUrl(currentUrl.href);
  const trackingUrl = new URL(trackingPageUrl);
  const consentSnapshot = getConsentSnapshot();
  const baseContext: MetaBrowserContext = {
    page_title: document.title || undefined,
    page_path: pagePath,
    page_location: `${trackingUrl.origin}${trackingUrl.pathname}`,
    referrer: trackingReferrer(),
    ...consentSnapshot,
    event_time: Math.floor(Date.now() / 1000),
  };

  // До согласия не создаём и не читаем рекламные идентификаторы, сессии,
  // touch-points и атрибуцию из localStorage. Базовый контекст нужен форме,
  // но не превращает отказ от маркетинга в скрытое профилирование.
  if (!consentSnapshot.marketing_consent) return baseContext;

  const { fbclidAt, ...attribution } = getAttributionWithFallback(trackingUrl);
  const fbclid = attribution.fbclid;
  const { firstTouch, lastTouch } = captureTouchPoint(trackingPageUrl);
  const storedUserData = getStoredMetaUserData();

  return {
    ...baseContext,
    page_location: trackingPageUrl,
    external_id: getOrCreateMetaExternalId(),
    em: storedUserData.em,
    ph: storedUserData.ph,
    fn: storedUserData.fn,
    ln: storedUserData.ln,
    fbp: getOrCreateFbp(),
    fbc: getCookieValue('_fbc') || getOrCreateFbc(fbclid, fbclidAt),
    fbclid,
    ...consentSnapshot,
    landing_page_url: firstTouch.url,
    first_touch_url: firstTouch.url,
    first_touch_at: firstTouch.at,
    last_touch_url: lastTouch.url,
    last_touch_at: lastTouch.at,
    session_id: getOrCreateSessionId(),
    browser_language: navigator.language || undefined,
    screen_width: window.screen?.width,
    screen_height: window.screen?.height,
    viewport_width: window.innerWidth,
    viewport_height: window.innerHeight,
    device_pixel_ratio: window.devicePixelRatio,
    timezone_offset: new Date().getTimezoneOffset(),
    utm_source: attribution.utm_source,
    utm_medium: attribution.utm_medium,
    utm_campaign: attribution.utm_campaign,
    utm_content: attribution.utm_content,
    utm_term: attribution.utm_term,
    utm_id: attribution.utm_id,
    gclid: attribution.gclid,
    wbraid: attribution.wbraid,
    gbraid: attribution.gbraid,
    yclid: attribution.yclid,
  };
}

type ServerPageViewPayload = MetaBrowserContext & {
  event_id: string;
  page_url: string;
  content_name?: string;
  content_category?: string;
  content_type?: string;
  content_ids?: string[];
  service?: string;
  service_slug?: string;
  stats_only?: boolean;
  /** Просмотр этой навигации уже посчитан во внутренней статистике (DA-147). */
  skip_stats?: boolean;
};

/**
 * Тело отложенного повтора по выбору cookie на момент повтора (DA-146).
 *
 * Первый запрос мог уйти с маркетинговым согласием, а человек за 800 мс до
 * повтора его отозвал. Повтор не должен везти в Meta старое разрешение:
 * при оставшейся аналитике он становится внутренним `stats_only` без
 * маркетинговых полей, без аналитики — не отправляется вовсе.
 */
function pageViewPayloadForCurrentConsent(payload: ServerPageViewPayload): ServerPageViewPayload | null {
  const analytics = hasAnalyticsConsent();
  if (payload.stats_only) return analytics ? payload : null;
  if (payload.marketing_consent !== true || hasMarketingConsent()) return payload;
  if (!analytics || payload.skip_stats) return null;
  return {
    event_id: payload.event_id,
    page_url: payload.page_url,
    page_path: payload.page_path,
    marketing_consent: false,
    stats_only: true,
  };
}

function sendServerPageView(payload: ServerPageViewPayload): void {
  const body = JSON.stringify(payload);

  // 1) Prefer sendBeacon when available to survive quick navigations/unloads.
  if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    try {
      const blob = new Blob([body], { type: 'application/json' });
      const queued = navigator.sendBeacon('/api/pageview', blob);
      if (queued) return;
    } catch {
      // fallback to fetch below
    }
  }

  // 2) keepalive fetch + single retry for transient failures.
  fetch('/api/pageview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
    keepalive: true,
    credentials: 'same-origin',
  })
    .then((res) => {
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
    })
    .catch((e) => {
      console.warn('[PageView] Failed to send server event, retrying once', e);
      window.setTimeout(() => {
        const retryPayload = pageViewPayloadForCurrentConsent(payload);
        if (!retryPayload) return;
        fetch('/api/pageview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: retryPayload === payload ? body : JSON.stringify(retryPayload),
          keepalive: true,
          credentials: 'same-origin',
        }).catch((err) => console.warn('[PageView] Retry failed', err));
      }, 800);
    });
}


type MetaEventName = 'ViewContent' | 'FormStart' | 'Contact' | 'LeadFormView' | 'EngagedView';

type ServerMetaEventPayload = MetaBrowserContext & {
  event_name: MetaEventName;
  event_id: string;
  page_url: string;
  service?: string;
  service_slug?: string;
  form_id?: string;
  form_step?: string;
  form_field?: string;
  engagement_type?: string;
  engagement_seconds?: number;
  scroll_depth?: number;
  contact_channel?: string;
  placement?: string;
  content_name?: string;
  content_category?: string;
  content_type?: string;
  content_ids?: string[];
  value?: number;
  currency?: string;
  order_id?: string;
  contents?: Array<{ id?: string; quantity?: number; item_price?: number; delivery_category?: string }>;
  num_items?: number;
  search_string?: string;
  predicted_ltv?: number;
  status?: string;
};

type MetaPageContent = {
  service: string;
  content_name: string;
  content_category: string;
  content_type: string;
  content_ids: string[];
};

const SERVICE_CONTENT: Record<string, MetaPageContent> = {
  '/': {
    service: 'WhaleWzrd main landing',
    content_name: 'WhaleWzrd main landing',
    content_category: 'main_landing',
    content_type: 'website',
    content_ids: ['home'],
  },
  '/meta-ads': {
    service: 'Meta Ads',
    content_name: 'Meta Ads audit landing',
    content_category: 'paid_social_service',
    content_type: 'service',
    content_ids: ['meta-ads'],
  },
  '/meta-apps': {
    service: 'Meta App Traffic',
    content_name: 'Meta app growth landing',
    content_category: 'mobile_app_growth_service',
    content_type: 'service',
    content_ids: ['meta-apps'],
  },
  '/reels': {
    service: 'Создание Reels с ИИ',
    content_name: 'AI Reels production',
    content_category: 'video_production_service',
    content_type: 'service',
    content_ids: ['reels'],
  },
  '/online-schools': {
    service: 'Продвижение онлайн-школ',
    content_name: 'Online schools ads landing',
    content_category: 'edtech_acquisition_service',
    content_type: 'service',
    content_ids: ['online-schools'],
  },
  '/google-ads': {
    service: 'Google Ads',
    content_name: 'Google Ads audit landing',
    content_category: 'paid_search_service',
    content_type: 'service',
    content_ids: ['google-ads'],
  },
  '/consult': {
    service: 'Консультация',
    content_name: 'Expert consultation landing',
    content_category: 'consulting_service',
    content_type: 'service',
    content_ids: ['consult'],
  },
  '/calculator': {
    service: 'Budget calculator',
    content_name: 'Budget calculator page',
    content_category: 'calculator',
    content_type: 'tool',
    content_ids: ['calculator'],
  },
  '/roi-calculator': {
    service: 'ROI calculator',
    content_name: 'ROI calculator page',
    content_category: 'calculator',
    content_type: 'tool',
    content_ids: ['roi-calculator'],
  },
  '/thank-you': {
    service: 'Lead confirmation',
    content_name: 'Thank you page',
    content_category: 'conversion_confirmation',
    content_type: 'page',
    content_ids: ['thank-you'],
  },
  '/blog': {
    service: 'Marketing blog',
    content_name: 'Blog listing page',
    content_category: 'blog',
    content_type: 'article_index',
    content_ids: ['blog'],
  },
  '/cases': {
    service: 'Marketing case library',
    content_name: 'Case study library',
    content_category: 'case_library',
    content_type: 'article_index',
    content_ids: ['cases'],
  },
  '/faq': {
    service: 'FAQ',
    content_name: 'FAQ page',
    content_category: 'support_content',
    content_type: 'page',
    content_ids: ['faq'],
  },
  '/marketing-glossary': {
    service: 'Marketing glossary',
    content_name: 'Marketing glossary page',
    content_category: 'education_content',
    content_type: 'page',
    content_ids: ['marketing-glossary'],
  },
  '/about': {
    service: 'Обо мне',
    content_name: 'About Whale Wizard page',
    content_category: 'author_profile',
    content_type: 'page',
    content_ids: ['about'],
  },
  '/privacy-policy': {
    service: 'Privacy policy',
    content_name: 'Privacy policy page',
    content_category: 'legal_page',
    content_type: 'page',
    content_ids: ['privacy-policy'],
  },
  '/offer': {
    service: 'Offer',
    content_name: 'Offer page',
    content_category: 'legal_page',
    content_type: 'page',
    content_ids: ['offer'],
  },
  '/cookie-policy': {
    service: 'Cookie policy',
    content_name: 'Cookie policy page',
    content_category: 'legal_page',
    content_type: 'page',
    content_ids: ['cookie-policy'],
  },
};

function normalizePathnameForMeta(path: string): string {
  const pathname = path.split('?')[0].split('#')[0] || '/';
  if (pathname === '/') return pathname;
  return pathname.replace(/\/$/, '');
}

function slugifyContentId(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^\/+|\/+$/g, '')
    .replace(/[^a-z0-9а-яё_-]+/giu, '-')
    .replace(/-+/g, '-')
    .slice(0, 120) || 'unknown-page';
}

function getMetaPageContent(path: string): MetaPageContent {
  const pathname = normalizePathnameForMeta(path);
  const staticContent = SERVICE_CONTENT[pathname];
  if (staticContent) return staticContent;

  if (pathname.startsWith('/blog/')) {
    const articleSlug = slugifyContentId(pathname.slice('/blog/'.length));
    return {
      service: 'Marketing blog article',
      content_name: document.title || `Blog article ${articleSlug}`,
      content_category: 'blog_article',
      content_type: 'article',
      content_ids: [`blog-${articleSlug}`],
    };
  }

  if (pathname.startsWith('/cases/')) {
    const caseSlug = slugifyContentId(pathname.slice('/cases/'.length));
    return {
      service: 'Marketing case study',
      content_name: document.title || `Case study ${caseSlug}`,
      content_category: 'case_article',
      content_type: 'article',
      content_ids: [`case-${caseSlug}`],
    };
  }

  const genericId = slugifyContentId(pathname);
  return {
    service: 'WhaleWzrd site page',
    content_name: document.title || `WhaleWzrd ${genericId}`,
    content_category: 'site_page',
    content_type: 'page',
    content_ids: [`page-${genericId}`],
  };
}

function sendServerMetaEvent(payload: ServerMetaEventPayload): void {
  if (!payload.marketing_consent) return;

  const body = JSON.stringify(payload);
  fetch('/api/meta-event', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
    keepalive: true,
    credentials: 'same-origin',
  }).catch((err) => console.warn(`[Meta ${payload.event_name}] Server event failed`, err));
}

function sendDirectFunnelAnalytics(eventName: string, params: Record<string, unknown>): void {
  if (shouldUseTagManagerForAnalytics()) return;
  const win = window as Window & {
    gtag?: (...args: unknown[]) => void;
    ym?: (...args: unknown[]) => void;
  };
  const gaId = getGoogleAnalyticsId();
  const ymId = getYandexMetrikaId();
  if (win.gtag && gaId) {
    win.gtag('event', eventName, { send_to: gaId, ...params });
  }
  if (win.ym && ymId) {
    win.ym(ymId, 'reachGoal', eventName, params);
  }
}

export function trackServiceViewContent(path: string, options: { marketing?: boolean; analytics?: boolean } = {}): void {
  if (!isMeaningfulContentPath(path)) return;

  const content = getMetaPageContent(path);
  const eventId = createEventId();
  const browserContext = getMetaBrowserContext(path);
  const analyticsAllowed = options.analytics !== false && hasAnalyticsConsent();
  const marketingAllowed = options.marketing !== false && browserContext.marketing_consent;
  if (!analyticsAllowed && !marketingAllowed) return;

  const eventData = {
    ...content,
    service_slug: content.content_ids[0],
    page_path: browserContext.page_path,
    page_location: browserContext.page_location,
  };

  const win = window as Window & {
    fbq?: (...args: unknown[]) => void;
    dataLayer?: unknown[];
  };

  if (analyticsAllowed) {
    if (Array.isArray(win.dataLayer)) {
      win.dataLayer.push({ event: 'view_content', event_id: eventId, ...eventData });
    }
    sendDirectFunnelAnalytics('view_content', eventData);
  }

  if (!marketingAllowed) return;
  if (!browserContext.marketing_consent) return;

  win.fbq?.('track', 'ViewContent', eventData, { eventID: eventId });

  sendServerMetaEvent({
    event_name: 'ViewContent',
    event_id: eventId,
    page_url: getTrackingPageUrl(),
    ...browserContext,
    ...eventData,
  });
}

export function trackFormStart(serviceSlug: string, extraData: Record<string, unknown> = {}): boolean {
  const browserContext = getMetaBrowserContext(window.location.pathname);
  const analyticsAllowed = hasAnalyticsConsent();
  if (!analyticsAllowed && !browserContext.marketing_consent) return false;

  const eventId = createEventId();
  const serviceContent = getMetaPageContent(window.location.pathname);
  const eventData = {
    form_id: 'service_landing_form',
    form_step: 'first_interaction',
    service_slug: serviceSlug,
    service: serviceContent?.service || serviceSlug,
    content_name: serviceContent?.content_name || document.title,
    content_category: serviceContent?.content_category || 'lead_form',
    content_type: serviceContent?.content_type || 'service',
    content_ids: serviceContent?.content_ids || [serviceSlug],
    page_path: browserContext.page_path,
    page_location: browserContext.page_location,
    ...extraData,
  };

  const win = window as Window & {
    fbq?: (...args: unknown[]) => void;
    dataLayer?: unknown[];
  };

  if (analyticsAllowed) {
    if (Array.isArray(win.dataLayer)) {
      win.dataLayer.push({ event: 'form_start', event_id: eventId, ...eventData });
    }
    sendDirectFunnelAnalytics('form_start', eventData);
  }

  if (!browserContext.marketing_consent) return analyticsAllowed;

  win.fbq?.('trackCustom', 'FormStart', eventData, { eventID: eventId });

  sendServerMetaEvent({
    event_name: 'FormStart',
    event_id: eventId,
    page_url: getTrackingPageUrl(),
    ...browserContext,
    ...(eventData as Omit<ServerMetaEventPayload, keyof MetaBrowserContext | 'event_name' | 'event_id' | 'page_url'>),
  });

  return true;
}


export const TRACKING_CONSENT_GRANTED = 'ww:tracking-consent-granted';

// A form can already be visible when the visitor makes their choice. Take
// a fresh intersection sample on grant instead of replaying the entrance.
export function observeLeadForm(
  section: HTMLElement | null,
  onView: () => void,
  rootMargin: string,
): (() => void) | undefined {
  const form = section?.querySelector('form');
  if (!form) return;
  const path = window.location.pathname;
  const eligible = () => !document.hidden && form.isConnected && path === window.location.pathname
    && (hasAnalyticsConsent() || hasMarketingConsent());
  const report = () => {
    if (!eligible()) return;
    const rect = form.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight
      && rect.right > 0 && rect.left < window.innerWidth) onView();
  };
  const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
    if (entries.at(-1)?.isIntersecting) report();
  }, { rootMargin });
  const refresh = () => {
    observer?.disconnect();
    observer?.takeRecords?.();
    if (!eligible()) return;
    if (observer) observer.observe(form);
    else report();
  };
  refresh();
  window.addEventListener(TRACKING_CONSENT_GRANTED, refresh);
  document.addEventListener('visibilitychange', refresh);
  if (!observer) window.addEventListener('scroll', report, { passive: true });
  return () => {
    observer?.disconnect();
    window.removeEventListener(TRACKING_CONSENT_GRANTED, refresh);
    document.removeEventListener('visibilitychange', refresh);
    if (!observer) window.removeEventListener('scroll', report);
  };
}

const leadFormViewAnalyticsTracked = new Set<string>();
const leadFormViewMarketingTracked = new Set<string>();
const engagedViewAnalyticsTracked = new Set<string>();
const engagedViewMarketingTracked = new Set<string>();
let lastAnalyticsReferrer = '';

export function trackLeadFormView(serviceSlug: string): boolean {
  const key = `${window.location.pathname}:${serviceSlug}`;
  const analyticsAllowed = hasAnalyticsConsent() && !leadFormViewAnalyticsTracked.has(key);
  const marketingAllowed = hasMarketingConsent() && !leadFormViewMarketingTracked.has(key);
  if (!analyticsAllowed && !marketingAllowed) return false;
  const browserContext = getMetaBrowserContext(window.location.pathname);

  const eventId = createEventId();
  const serviceContent = getMetaPageContent(window.location.pathname);
  const eventData = {
    form_id: serviceSlug === 'home' ? 'home_contact_form' : 'service_landing_form',
    form_step: 'view',
    service_slug: serviceSlug,
    service: serviceContent?.service || serviceSlug,
    content_name: serviceContent?.content_name || document.title,
    content_category: serviceContent?.content_category || 'lead_form',
    content_type: serviceContent?.content_type || 'service',
    content_ids: serviceContent?.content_ids || [serviceSlug],
    page_path: browserContext.page_path,
    page_location: browserContext.page_location,
  };

  const win = window as Window & { fbq?: (...args: unknown[]) => void; dataLayer?: unknown[] };
  if (analyticsAllowed) {
    leadFormViewAnalyticsTracked.add(key);
    if (Array.isArray(win.dataLayer)) {
      win.dataLayer.push({ event: 'lead_form_view', event_id: eventId, ...eventData });
    }
    sendDirectFunnelAnalytics('lead_form_view', eventData);
  }

  if (!marketingAllowed) return analyticsAllowed;
  if (!browserContext.marketing_consent) return analyticsAllowed;
  leadFormViewMarketingTracked.add(key);
  win.fbq?.('trackCustom', 'LeadFormView', eventData, { eventID: eventId });

  sendServerMetaEvent({
    event_name: 'LeadFormView',
    event_id: eventId,
    page_url: getTrackingPageUrl(),
    ...browserContext,
    ...(eventData as Omit<ServerMetaEventPayload, keyof MetaBrowserContext | 'event_name' | 'event_id' | 'page_url'>),
  });

  return true;
}

export function trackEngagedView(reason: 'time_10s' | 'scroll_50' | 'form_view', extraData: Record<string, unknown> = {}): boolean {
  if (!isMeaningfulContentPath(window.location.pathname)) return false;
  const browserContext = getMetaBrowserContext(window.location.pathname);
  const key = `${window.location.pathname}:${reason}`;
  const analyticsAllowed = hasAnalyticsConsent() && !engagedViewAnalyticsTracked.has(key);
  const marketingAllowed = browserContext.marketing_consent && !engagedViewMarketingTracked.has(key);
  if (!analyticsAllowed && !marketingAllowed) return false;

  const eventId = createEventId();
  const serviceContent = getMetaPageContent(window.location.pathname);
  const eventData = {
    engagement_type: reason,
    service: serviceContent?.service,
    service_slug: serviceContent?.content_ids?.[0],
    content_name: serviceContent?.content_name || document.title,
    content_category: serviceContent?.content_category || 'engagement',
    content_type: serviceContent?.content_type || 'page',
    content_ids: serviceContent?.content_ids,
    page_path: browserContext.page_path,
    page_location: browserContext.page_location,
    ...extraData,
  };

  const win = window as Window & { fbq?: (...args: unknown[]) => void; dataLayer?: unknown[] };
  if (analyticsAllowed) {
    engagedViewAnalyticsTracked.add(key);
    if (Array.isArray(win.dataLayer)) {
      win.dataLayer.push({ event: 'engaged_view', event_id: eventId, ...eventData });
    }
    sendDirectFunnelAnalytics('engaged_view', eventData);
  }

  if (!marketingAllowed) return analyticsAllowed;
  engagedViewMarketingTracked.add(key);
  win.fbq?.('trackCustom', 'EngagedView', eventData, { eventID: eventId });

  sendServerMetaEvent({
    event_name: 'EngagedView',
    event_id: eventId,
    page_url: getTrackingPageUrl(),
    ...browserContext,
    ...(eventData as Omit<ServerMetaEventPayload, keyof MetaBrowserContext | 'event_name' | 'event_id' | 'page_url'>),
  });

  return true;
}

export function trackContact(channel: 'telegram' | 'whatsapp' | 'email' | 'phone' | 'social', placement: string, extraData: Record<string, unknown> = {}): boolean {
  const browserContext = getMetaBrowserContext(window.location.pathname);
  const analyticsAllowed = hasAnalyticsConsent();
  if (!analyticsAllowed && !browserContext.marketing_consent) return false;

  const eventId = createEventId();
  const serviceContent = getMetaPageContent(window.location.pathname);
  const eventData = {
    contact_channel: channel,
    placement,
    service: serviceContent?.service,
    service_slug: serviceContent?.content_ids?.[0],
    content_name: serviceContent?.content_name || document.title,
    content_category: 'contact_intent',
    content_type: 'contact_link',
    content_ids: serviceContent?.content_ids,
    page_path: browserContext.page_path,
    page_location: browserContext.page_location,
    ...extraData,
  };

  const win = window as Window & { fbq?: (...args: unknown[]) => void; dataLayer?: unknown[] };
  if (analyticsAllowed) {
    if (Array.isArray(win.dataLayer)) {
      win.dataLayer.push({ event: 'contact', event_id: eventId, ...eventData });
    }
    sendDirectFunnelAnalytics('contact', eventData);
  }

  if (!browserContext.marketing_consent) return analyticsAllowed;
  win.fbq?.('track', 'Contact', eventData, { eventID: eventId });

  sendServerMetaEvent({
    event_name: 'Contact',
    event_id: eventId,
    page_url: getTrackingPageUrl(),
    ...browserContext,
    ...(eventData as Omit<ServerMetaEventPayload, keyof MetaBrowserContext | 'event_name' | 'event_id' | 'page_url'>),
  });

  return true;
}

export function trackPageView(path: string, options: { marketing?: boolean; analytics?: boolean; countStats?: boolean } = {}): void {
  if (engagedViewTimerId !== undefined) {
    window.clearTimeout(engagedViewTimerId);
    engagedViewTimerId = undefined;
  }
  if (isTrackingExcludedPath(path)) return;

  const now = Date.now();
  path = safeTrackingPath(path) || '/';
  const shouldTrackMarketing = options.marketing !== false && hasMarketingConsent();
  const shouldTrackAnalytics = options.analytics !== false && hasAnalyticsConsent();
  if (!shouldTrackMarketing && !shouldTrackAnalytics) return;
  // Внутренний просмотр считается один раз на навигацию: при включении
  // маркетинга поверх уже учтённой аналитики уходит только событие для Meta.
  const skipStats = options.countStats === false;
  const trackingKey = `${path}|marketing:${shouldTrackMarketing ? 'on' : 'off'}|analytics:${shouldTrackAnalytics ? 'on' : 'off'}`;
  if (trackingKey === lastTrackedPath && now - lastTrackedAt < 1200) return;
  lastTrackedPath = trackingKey;
  lastTrackedAt = now;

  // Пользователь ушёл со страницы раньше 10 секунд — отменяем отложенный
  // engaged_view предыдущей страницы, иначе он засчитается новой.
  const eventId = createEventId(); // уникальный ID для дедупликации

  const win = window as Window & {
    gtag?: (...args: unknown[]) => void;
    ym?: (...args: unknown[]) => void;
    fbq?: (...args: unknown[]) => void;
    ttq?: { page?: (...args: unknown[]) => void; track?: (...args: unknown[]) => void };
    dataLayer?: unknown[];
  };

  const gaId = getGoogleAnalyticsId();
  const ymId = getYandexMetrikaId();
  const analyticsPageUrl = new URL(getTrackingPageUrl());
  const analyticsPagePath = `${analyticsPageUrl.pathname}${analyticsPageUrl.search}`;

  if (shouldTrackAnalytics) {
    if (!shouldUseTagManagerForAnalytics() && win.gtag && gaId) {
      // Повторный `config` на смене SPA-роута не создаёт хит в GA4 (это устаревший
      // паттерн из Universal Analytics) — данные тихо не долетали до Google.
      // Нужен именно gtag('event', 'page_view', ...).
      win.gtag('event', 'page_view', {
        send_to: gaId,
        page_path: analyticsPagePath,
        page_location: analyticsPageUrl.href,
        page_referrer: lastAnalyticsReferrer || trackingReferrer() || '',
        page_title: document.title,
      });
    }

    if (!shouldUseTagManagerForAnalytics() && win.ym && ymId) {
      const hitReferer = lastAnalyticsReferrer || trackingReferrer();
      win.ym(ymId, 'hit', analyticsPageUrl.href, {
        title: document.title,
        ...(hitReferer ? { referer: hitReferer } : {}),
      });
    }
    lastAnalyticsReferrer = analyticsPageUrl.href;

    if (Array.isArray(win.dataLayer)) {
      win.dataLayer.push({
        event: 'virtual_pageview',
        event_id: eventId,
        page_path: path,
        page_location: getTrackingPageUrl(),
      });
    }
  }

  if (!shouldTrackMarketing) {
    if (shouldTrackAnalytics && !skipStats) {
      sendServerPageView({
        event_id: eventId,
        page_url: getTrackingPageUrl(),
        page_path: path,
        marketing_consent: false,
        stats_only: true,
      });
    }
      if (shouldTrackAnalytics && isMeaningfulContentPath(path)) {
        engagedViewTimerId = window.setTimeout(() => {
          engagedViewTimerId = undefined;
          trackEngagedView('time_10s', { engagement_seconds: 10 });
        }, 10_000);
      }
    return;
  }

  const browserContext = getMetaBrowserContext(path);
  if (!browserContext.marketing_consent) return;

  const pageViewData = {
    page_title: browserContext.page_title,
    page_path: browserContext.page_path,
    page_location: browserContext.page_location,
    referrer: browserContext.referrer,
  };
  const pageContent = getMetaPageContent(path);

  // Браузерный PageView с eventID для дедупликации
  win.fbq?.('track', 'PageView', pageViewData, { eventID: eventId });
  win.ttq?.page?.();

  // Отправляем серверный PageView через наш API (устойчиво к быстрым переходам)
  sendServerPageView({
    event_id: eventId,
    page_url: getTrackingPageUrl(),
    ...(skipStats ? { skip_stats: true } : {}),
    service: pageContent.service,
    service_slug: pageContent.content_ids?.[0],
    content_name: pageContent.content_name,
    content_category: pageContent.content_category,
    content_type: pageContent.content_type,
    content_ids: pageContent.content_ids,
    ...browserContext,
  });

  if (isMeaningfulContentPath(path)) {
    engagedViewTimerId = window.setTimeout(() => {
      engagedViewTimerId = undefined;
      trackEngagedView('time_10s', { engagement_seconds: 10 });
    }, 10_000);
  }
}

export function trackFaqOpen(question: string): void {
  if (!hasAnalyticsConsent()) return;
  const win = window as Window & {
    gtag?: (...args: unknown[]) => void;
    ym?: (...args: unknown[]) => void;
    dataLayer?: unknown[];
  };

  const gaId = getGoogleAnalyticsId();
  const ymId = getYandexMetrikaId();

  if (!shouldUseTagManagerForAnalytics() && win.gtag && gaId) {
    win.gtag('event', 'faq_open', {
      send_to: gaId,
      faq_question: question,
    });
  }

  if (!shouldUseTagManagerForAnalytics() && win.ym && ymId) {
    win.ym(ymId, 'reachGoal', 'faq_open');
    win.ym(ymId, 'params', { faq_question: question });
  }

  if (Array.isArray(win.dataLayer)) {
    win.dataLayer.push({
      event: 'faq_open',
      faq_question: question,
    });
  }
}

export function trackLead(eventId?: string, eventData: Record<string, unknown> = {}): void {
  const win = window as Window & {
    gtag?: (...args: unknown[]) => void;
    fbq?: (...args: unknown[]) => void;
    ttq?: { track?: (...args: unknown[]) => void };
    ym?: (...args: unknown[]) => void;
    dataLayer?: unknown[];
  };

  const hasLeadMarketingConsent = eventData.marketing_consent === true && hasMarketingConsent();
  const gaId = getGoogleAnalyticsId();
  const ymId = getYandexMetrikaId();

  // Browser analytics & Pixel Lead payload must be minimal and never contain raw PII.
  const browserLeadEventData = {
    service: eventData.service,
    service_slug: eventData.service_slug,
    form_id: eventData.form_id,
    form_variant: eventData.form_variant,
    contact_method: eventData.contact_method,
    page_path: eventData.page_path,
    page_title: eventData.page_title,
    page_location: safeTrackingUrl(eventData.page_location),
  };

  if (hasAnalyticsConsent()) {
    if (!shouldUseTagManagerForAnalytics() && win.gtag && gaId) {
      win.gtag('event', 'generate_lead', { send_to: gaId, ...browserLeadEventData });
      win.gtag('event', 'form_submit', { send_to: gaId, ...browserLeadEventData });
    }

    if (!shouldUseTagManagerForAnalytics() && win.ym && ymId) {
      win.ym(ymId, 'reachGoal', 'lead', browserLeadEventData);
      win.ym(ymId, 'reachGoal', 'form_submit', browserLeadEventData);
    }

    if (Array.isArray(win.dataLayer)) {
      win.dataLayer.push({ event: 'lead_submitted', ...browserLeadEventData, event_id: eventId });
      win.dataLayer.push({ event: 'form_submit', ...browserLeadEventData, event_id: eventId });
    }
  }

  if (!hasLeadMarketingConsent) return;

  // Передаём eventID 4-м аргументом fbq для дедупликации с серверным событием
  if (eventId) {
    win.fbq?.('track', 'Lead', browserLeadEventData, { eventID: eventId });
  } else {
    win.fbq?.('track', 'Lead', browserLeadEventData);
  }
  win.ttq?.track?.('SubmitForm');
}

// GA4/Yandex client_id — нужны на бэкенде, чтобы можно было сопоставить лид
// (пришедший через /api/lead) с конкретным браузерным визитом в GA4/Метрике.
// Оба вызова асинхронные callback-based API — оборачиваем в Promise с таймаутом,
// чтобы зависший gtag/ym не задерживал отправку формы.
/**
 * Согласие заявки на момент отправки, а не начала (DA-54).
 *
 * Между нажатием «Отправить» и запросом форма ждёт проверку Turnstile, и
 * человек успевает отозвать маркетинг в настройках cookie (в этой или
 * соседней вкладке). Поля, собранные `getMetaBrowserContext` при нажатии,
 * удаляются целиком и собираются заново: при отзыве в заявку не попадают ни
 * `marketing_consent: true`, ни `fbp`/`fbc`/`external_id`. Идентификаторы
 * GA и Метрики остаются только при действующем согласии на аналитику.
 * Возвращает свежий контекст — по нему форма пересчитывает свои поля.
 */
export function refreshLeadConsentContext(
  payload: Record<string, unknown>,
  captured: MetaBrowserContext,
  pagePath = window.location.pathname,
): MetaBrowserContext {
  for (const key of Object.keys(captured)) delete payload[key];
  const current = getMetaBrowserContext(pagePath);
  // page_url is an alias outside captured. Do not retain its previous click IDs.
  Object.assign(payload, current, { page_url: current.page_location, analytics_consent: hasAnalyticsConsent() });
  if (!hasAnalyticsConsent()) {
    delete payload.ga_client_id;
    delete payload.yandex_client_id;
  }
  return current;
}

function parseGaCookieClientId(): string | undefined {
  const raw = getCookieValue('_ga');
  if (!raw) return undefined;
  const match = raw.match(/^GA\d+\.\d+\.(\d+\.\d+)$/i);
  return match?.[1] || undefined;
}

export async function getAnalyticsClientIds(): Promise<{ ga_client_id?: string; yandex_client_id?: string }> {
  if (!hasAnalyticsConsent()) return {};
  const win = window as Window & {
    gtag?: (...args: unknown[]) => void;
    ym?: (...args: unknown[]) => void;
  };

  const gaId = getGoogleAnalyticsId();
  const ymId = getYandexMetrikaId();
  const cookieGaId = parseGaCookieClientId();
  const cookieYmId = getCookieValue('_ym_uid') || undefined;

  const gaClientId = new Promise<string | undefined>((resolve) => {
    if (cookieGaId) return resolve(cookieGaId);
    if (!gaLoaded || !win.gtag || !gaId) return resolve(undefined);
    const timer = setTimeout(() => resolve(cookieGaId), 250);
    try {
      win.gtag('get', gaId, 'client_id', (clientId: string) => {
        clearTimeout(timer);
        resolve(clientId || cookieGaId);
      });
    } catch {
      clearTimeout(timer);
      resolve(cookieGaId);
    }
  });

  const yandexClientId = new Promise<string | undefined>((resolve) => {
    if (cookieYmId) return resolve(cookieYmId);
    if (!ymLoaded || !win.ym || !ymId) return resolve(undefined);
    const timer = setTimeout(() => resolve(cookieYmId), 250);
    try {
      win.ym(ymId, 'getClientID', (clientId: string) => {
        clearTimeout(timer);
        resolve(clientId || cookieYmId);
      });
    } catch {
      clearTimeout(timer);
      resolve(cookieYmId);
    }
  });

  const [ga_client_id, yandex_client_id] = await Promise.all([gaClientId, yandexClientId]);
  return hasAnalyticsConsent() ? { ga_client_id, yandex_client_id } : {};
}

// Точное значение фильтра передаём во внешнюю аналитику только для заранее
// проверенного нейтрального списка. Свободные CMS-значения остаются в UI.
const META_SAFE_CASE_FILTER_VALUES = new Set([
  'google',
  'meta',
  'tiktok',
  'e-commerce',
  'инфопродукты',
  'премиум-сервисы',
  'b2c-услуги',
  'лидогенерация',
  'квалификация',
  'продажи',
  'рост roi',
  'снижение cpl',
]);

export function isMetaSafeCaseFilterValue(value: string): boolean {
  return META_SAFE_CASE_FILTER_VALUES.has(value.trim().toLocaleLowerCase('ru'));
}

export function trackCaseFilter(kind: 'niche' | 'source' | 'result', value: string): void {
  const win = window as Window & { fbq?: (...args: unknown[]) => void; dataLayer?: unknown[] };
  const safeValue = isMetaSafeCaseFilterValue(value) ? value : undefined;
  const filterParams = {
    filter_kind: kind,
    ...(safeValue ? { filter_value: safeValue } : {}),
  };

  if (hasAnalyticsConsent()) {
    if (Array.isArray(win.dataLayer)) {
      win.dataLayer.push({
        event: 'case_filter',
        ...filterParams,
      });
    }
    sendDirectFunnelAnalytics('case_filter', filterParams);
  }

  if (!hasMarketingConsent()) return;
  const metaData: Record<string, string> = {
    content_category: 'cases',
    filter_kind: kind,
  };
  if (safeValue) metaData.filter_value = safeValue;
  win.fbq?.('trackCustom', 'CaseFilter', metaData);
}

export function trackThankYouConversion(): void {
  if (!hasAnalyticsConsent()) return;
  const win = window as Window & {
    gtag?: (...args: unknown[]) => void;
    ym?: (...args: unknown[]) => void;
    dataLayer?: unknown[];
  };

  const gaId = getGoogleAnalyticsId();
  const ymId = getYandexMetrikaId();

  if (!shouldUseTagManagerForAnalytics() && win.gtag && gaId) {
    win.gtag('event', 'thank_you_page_view', { send_to: gaId });
  }

  if (!shouldUseTagManagerForAnalytics() && win.ym && ymId) {
    win.ym(ymId, 'reachGoal', 'thank_you_page_view');
  }

  if (Array.isArray(win.dataLayer)) {
    win.dataLayer.push({ event: 'thank_you_page_view' });
  }
}
