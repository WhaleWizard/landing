import { restoreCareerStat } from '../../../shared/career.mjs';
import { typographContent } from '../utils/typography';
import { createContext, useContext, startTransition, useEffect, useMemo, useRef, useState } from 'react';
import { readInlineSiteContentSeed } from '../utils/siteContentSeed';

export const SITE_CONTENT_CACHE_TTL_MS = 15_000;
// Повторная проверка при монтировании хука отдыхает столько же, сколько живёт
// кэш. Раньше пауза была в одну секунду: секции одной страницы («Услуги»,
// «Кейсы», «Отзывы», форма) монтируются по мере прокрутки, и каждая, опоздав
// на секунду, заново качала тот же `site:home` — на боевом сайте тексты
// главной уходили с сервера дважды на каждом заходе.
const SITE_CONTENT_REVALIDATE_COOLDOWN_MS = SITE_CONTENT_CACHE_TTL_MS;

type ServiceContentCacheEntry = {
  content: Record<string, unknown> | null;
  version: number | null;
  fetchedAt: number;
  network?: boolean;
};

const serviceContentCache = new Map<string, ServiceContentCacheEntry>();
const serviceContentPending = new Map<string, Promise<unknown>>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function mergeContent<T>(base: T, override: unknown): T {
  if (Array.isArray(base)) {
    if (!Array.isArray(override)) return base;
    if (base.every((item) => !isRecord(item))) return override as T;
    // Arrays of CMS blocks are authoritative: their length and order come
    // from the editor. Visual-only fields (icons, gradients, case images) are
    // still inherited from a protected source slot instead of being stored in
    // D1. `visualSlot` survives reordering, while old snapshots fall back to
    // their positional slot. New rows reuse the available visual palette.
    if (base.length === 0) return override as T;
    return override.map((item, index) => {
      const requestedSlot = isRecord(item) && Number.isInteger(item.visualSlot)
        ? Number(item.visualSlot)
        : index;
      const safeSlot = requestedSlot >= 0 ? requestedSlot % base.length : index % base.length;
      return mergeContent(base[safeSlot], item);
    }) as T;
  }
  if (isRecord(base)) {
    if (!isRecord(override)) return base;
    const next: Record<string, unknown> = { ...base };
    Object.entries(override).forEach(([key, value]) => {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') return;
      if (key === 'titleLines' && Array.isArray(value)) {
        next[key] = value;
        return;
      }
      next[key] = key in base ? mergeContent(base[key], value) : value;
    });
    return next as T;
  }
  return (override === undefined || override === null ? base : override) as T;
}

function publishedVersion(value: unknown): number | null {
  const version = Number(value);
  return Number.isSafeInteger(version) && version > 0 ? version : null;
}

function cacheResponse(
  cacheKey: string,
  content: Record<string, unknown> | null,
  version: number | null,
): Record<string, unknown> | null {
  const current = serviceContentCache.get(cacheKey);
  // A delayed edge response must never downgrade content already observed by
  // this tab at a newer published version.
  if (current && current.version !== null && (version === null || version < current.version)) {
    serviceContentCache.set(cacheKey, { ...current, fetchedAt: Date.now(), network: true });
    return current.content;
  }
  if (current && current.version !== null && version === current.version) {
    serviceContentCache.set(cacheKey, { ...current, fetchedAt: Date.now(), network: true });
    return current.content;
  }
  serviceContentCache.set(cacheKey, { content, version, fetchedAt: Date.now(), network: true });
  return content;
}

function loadSiteContent(cacheKey: string, revalidate = false): Promise<unknown> {
  // `null` — тоже завершённый и валидный ответ («для ключа нет CMS override»).
  // Проверка по truthiness раньше не кэшировала его, поэтому Home параллельно
  // запрашивал один и тот же site:home из SEO и Hero.
  let cached = serviceContentCache.get(cacheKey);
  if (!cached) {
    const seed = readInlineSiteContentSeed(cacheKey);
    if (seed !== undefined) {
      cached = { content: seed, version: null, fetchedAt: 0, network: false };
      serviceContentCache.set(cacheKey, cached);
    }
  }
  // Статический seed разметки (network !== true) не является подтверждённым
  // ответом D1: при явной ревалидации на монтировании он обязан запросить живые данные.
  const isNetworkFresh = Boolean(cached?.network);
  const cacheTtl = revalidate ? SITE_CONTENT_REVALIDATE_COOLDOWN_MS : SITE_CONTENT_CACHE_TTL_MS;
  if (isNetworkFresh && Date.now() - cached!.fetchedAt < cacheTtl) {
    return Promise.resolve(cached!.content);
  }
  const pending = serviceContentPending.get(cacheKey);
  if (pending) return pending;

  const request = fetch(`/api/site-content?key=${encodeURIComponent(cacheKey)}`, {
    credentials: 'same-origin',
    cache: 'no-cache',
  })
    .then(async (response) => {
      if (!response.ok) throw new Error(`site content request failed: ${response.status}`);
      return response.json();
    })
    .then((payload) => {
      if (!isRecord(payload) || payload.success !== true) {
        throw new Error('site content response is invalid');
      }
      const loaded = payload.content === null
        ? null
        : isRecord(payload.content)
          ? payload.content
          : undefined;
      if (loaded === undefined) throw new Error('site content payload is invalid');
      // До обновления кэша на CDN может прийти старый слепок с тем же номером версии.
      return cacheResponse(cacheKey, loaded && restoreCareerStat(loaded), publishedVersion(payload.version));
    })
    .finally(() => serviceContentPending.delete(cacheKey));

  serviceContentPending.set(cacheKey, request);
  return request;
}

export function preloadSiteContent(cacheKey: string): Promise<unknown> {
  return loadSiteContent(cacheKey).catch(() => undefined);
}

/**
 * Кладёт опубликованный текст страницы в кэш до рендера.
 *
 * Нужно генератору страниц: на сборке нет ни `fetch`, ни встроенного в HTML
 * seed, а первый экран должен выйти ровно с тем текстом, который браузер
 * потом прочитает из `ww-site-content-seed` и которым React гидратирует
 * разметку. Расхождение здесь — это перестроенный первый экран.
 */
export function primeSiteContent(cacheKey: string, content: Record<string, unknown> | null): void {
  serviceContentCache.set(cacheKey, { content, version: null, fetchedAt: Date.now() });
}

/** Сбрасывает кэш между рендерами разных страниц на сборке. */
export function resetSiteContentCache(): void {
  serviceContentCache.clear();
  serviceContentPending.clear();
}

export function initialContentOverride(cacheKey: string): unknown {
  const cached = serviceContentCache.get(cacheKey);
  if (cached) return cached.content;
  const seed = readInlineSiteContentSeed(cacheKey);
  if (seed !== undefined) {
    serviceContentCache.set(cacheKey, { content: seed, version: null, fetchedAt: 0 });
    return seed;
  }
  return undefined;
}

function resolveContent<T>(cacheKey: string, fallback: T): T {
  const override = initialContentOverride(cacheKey);
  return override
    ? mergeContent(fallback, override)
    : fallback;
}

function isSameSerializedContent(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  try {
    return JSON.stringify(left) === JSON.stringify(right);
  } catch {
    return false;
  }
}

export function useSiteContent<T>(cacheKey: string | null, fallback: T): T {
  const [content, setContent] = useState<T>(() => {
    if (!cacheKey) return fallback;
    return resolveContent(cacheKey, fallback);
  });
  const initialMountArgsRef = useRef<{ cacheKey: string | null; fallback: T } | null>({ cacheKey, fallback });

  useEffect(() => {
    const isInitialMount = initialMountArgsRef.current !== null
      && initialMountArgsRef.current.cacheKey === cacheKey
      && initialMountArgsRef.current.fallback === fallback;
    initialMountArgsRef.current = null;

    if (!cacheKey) {
      if (!isInitialMount) {
        startTransition(() => {
          setContent((prev) => (isSameSerializedContent(prev, fallback) ? prev : fallback));
        });
      }
      return;
    }

    if (!isInitialMount) {
      const resolved = resolveContent(cacheKey, fallback);
      startTransition(() => {
        setContent((prev) => (isSameSerializedContent(prev, resolved) ? prev : resolved));
      });
    }
    let active = true;
    // Mounting a route revalidates an old module-cache entry. A fresh entry
    // (preload or a sibling section on the same page) is reused for the cache
    // TTL, and concurrent section hooks are still collapsed by
    // serviceContentPending.
    let retry: number | undefined;
    let refreshing = false;
    const refresh = async (retryOnFailure: boolean) => {
      if (refreshing) return;
      window.clearTimeout(retry);
      refreshing = true;
      try {
        const loaded = await loadSiteContent(cacheKey, true);
        if (!active) return;
        const nextContent = loaded
          ? mergeContent(fallback, loaded)
          : fallback;
        // Свежий текст CMS — несрочное обновление (DA-162): пришедшее до конца
        // гидратации обычное обновление заставляло React бросать серверную
        // разметку ленивой секции (ошибка #421) и рисовать её заново.
        startTransition(() => {
          setContent((prev) => (isSameSerializedContent(prev, nextContent) ? prev : nextContent));
        });
      } catch {
        // Keep the published snapshot on screen while the connection recovers.
        if (active && retryOnFailure) retry = window.setTimeout(() => { void refresh(false); }, 3_000);
      } finally {
        refreshing = false;
      }
    };
    const onOnline = () => { void refresh(true); };
    void refresh(true);
    window.addEventListener('online', onOnline);
    return () => {
      active = false;
      window.clearTimeout(retry);
      window.removeEventListener('online', onOnline);
    };
  }, [cacheKey, fallback]);

  // Неразрывные пробелы при выводе (CL-26, CL-30): тире не начинает строку,
  // числа и названия площадок не разрываются. Хранимый текст не меняется.
  return typographContent(content);
}

// Drafts stay inside the editor iframe. They must not prime or revalidate the public cache.
export const BookPreviewContent = createContext<Record<string, unknown> | null>(null);

export function useSiteSection<T>(cacheKey: string | null, section: string, fallback: T): T {
  const wrappedFallback = useMemo(() => ({ [section]: fallback }), [fallback, section]);
  const preview = useContext(BookPreviewContent);
  const draft = cacheKey === 'site:home' ? preview : null;
  const content = useSiteContent<Record<string, T>>(draft ? null : cacheKey, wrappedFallback);
  if (draft) return typographContent(mergeContent(fallback, draft[section]), section);
  return content[section] ?? fallback;
}

export default function useServiceContent<T>(service: string, fallback: T): T {
  return useSiteContent(`service:${service}`, fallback);
}
