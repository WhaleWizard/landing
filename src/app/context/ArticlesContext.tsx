import type { ScheduleRequestItem } from '../components/hooks/useArticlesApi';
// src/app/context/ArticlesContext.tsx
import { createContext, useCallback, useContext, useState, useEffect, useRef, startTransition, ReactNode } from 'react';
import {
  deleteArticle,
  fetchAdminArticle,
  fetchAdminArticles,
  fetchArticle,
  fetchArticles,
  saveArticle,
  type SaveArticleOptions,
  saveArticles,
  saveFeaturedOrder,
  saveSchedule,
  Article,
} from '../components/hooks/useArticlesApi';

interface ArticlesContextType {
  articles: Article[];
  loading: boolean;
  error: string | null;
  /** Список пришёл с сервера в этом заходе, а не из снимка сборки. */
  listFresh: boolean;
  /** Обновить список не удалось: на экране сохранённая копия (DA-144). */
  listStale: boolean;
  refreshArticles: () => Promise<void>;
  loadArticle: (slug: string) => Promise<Article | null>;
  forceRefreshArticles: () => Promise<void>;
  forceRefreshAdminArticles: (password: string) => Promise<void>;
  updateArticles: (newArticles: Article[], password: string) => Promise<boolean>;
  updateArticle: (article: Article, password: string, options?: SaveArticleOptions) => Promise<Article | null>;
  loadAdminArticle: (slug: string, password: string) => Promise<Article>;
  removeArticle: (slug: string, password: string) => Promise<void>;
  setFeaturedArticles: (slugs: string[], password: string) => Promise<void>;
  scheduleArticles: (items: ScheduleRequestItem[], password: string) => ReturnType<typeof saveSchedule>;
}

const ArticlesContext = createContext<ArticlesContextType | undefined>(undefined);

export const useArticles = () => {
  const context = useContext(ArticlesContext);
  if (!context) throw new Error('useArticles must be used within ArticlesProvider');
  return context;
};

type InitialLoadMode = 'immediate' | 'deferred' | 'manual';

export function articleVersion(article?: Article | null): number {
  for (const value of [article?.updatedAt, article?.publishedAt]) {
    if (!value) continue;
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }

  const legacyDate = String(article?.date || '').match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  return legacyDate
    ? Date.UTC(Number(legacyDate[3]), Number(legacyDate[2]) - 1, Number(legacyDate[1]))
    : 0;
}

export function mergePublicArticleSummaries(current: Article[], incoming: Article[], activeSlug?: string): Article[] {
  const currentBySlug = new Map(current.map((article) => [article.slug, article]));
  const merged = incoming.map((article) => {
    const existing = currentBySlug.get(article.slug);
    if (!existing) return article;

    const existingVersion = articleVersion(existing);
    const incomingVersion = articleVersion(article);
    // A late cache hit must not roll either a loaded body or a newer summary
    // back to an older CMS revision.
    if (incomingVersion < existingVersion) return existing;
    if (!article._summary || existing._summary) return article;
    // A build-time seed is safe to keep only while it describes the same CMS
    // revision. If the article changed after the deploy, keep the summary
    // marker so BlogPage requests the current body by slug.
    if (incomingVersion > existingVersion) return article;
    return {
      ...existing,
      ...article,
      content: existing.content,
      _summary: false,
    };
  });

  // A live article page can be newer than an edge-cached summary list. Keep
  // the body only while that detail is open. On a list, missing entries must
  // disappear even if the visitor previously loaded their full body.
  const activeArticle = activeSlug ? currentBySlug.get(activeSlug) : undefined;
  if (activeArticle && !activeArticle._summary && !incoming.some((article) => article.slug === activeSlug)) {
    merged.push(activeArticle);
  }
  return merged;
}

export function mergeArticleDetailResult(
  current: Article[],
  slug: string,
  incoming: Article | null,
  expected?: Article | null,
): Article[] {
  const index = current.findIndex((article) => article.slug === slug);
  const expectedVersion = articleVersion(expected);

  if (!incoming) {
    if (index < 0 || !expected) return current;
    const existing = current[index];
    // A 404 only applies to the summary revision that initiated this request.
    // It must never delete a newer summary or a full body loaded in parallel.
    if (!existing._summary || articleVersion(existing) > expectedVersion) return current;
    return current.filter((article) => article.slug !== slug);
  }

  const incomingVersion = articleVersion(incoming);
  if (incomingVersion < expectedVersion) return current;
  if (index < 0) {
    // The article disappeared from a newer list while this request was in
    // flight. Do not resurrect it with the old detail response.
    return expected ? current : [...current, incoming];
  }

  const existing = current[index];
  const existingVersion = articleVersion(existing);
  if (existingVersion > incomingVersion) return current;
  if (existingVersion === incomingVersion && !existing._summary) return current;

  const next = [...current];
  next[index] = incoming;
  return next;
}

export function shouldReuseArticleDetailRequest(pendingVersion: number, expectedVersion: number): boolean {
  return pendingVersion >= expectedVersion;
}

interface PendingArticleDetailRequest {
  id: symbol;
  expectedVersion: number;
  promise: Promise<Article | null>;
}

const INLINE_SUMMARY_STRING_FIELDS = [
  'slug',
  'title',
  'category',
  'readTime',
  'date',
  'description',
  'content',
  'image',
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function hasSeedSlug(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

function isInlineArticleSummary(value: unknown): value is Article {
  if (!isRecord(value) || value._summary !== true || value.content !== '') return false;
  if (!hasSeedSlug(value.slug)) return false;
  if (!INLINE_SUMMARY_STRING_FIELDS.every((field) => typeof value[field] === 'string')) return false;
  if (value.tags !== undefined && (!Array.isArray(value.tags) || value.tags.some((tag) => typeof tag !== 'string'))) {
    return false;
  }
  if (value.caseData !== undefined && !isRecord(value.caseData)) return false;
  return true;
}

export function toInlineArticleSummary(article: Article): Article {
  const summary: Article = {
    id: typeof article.id === 'number' ? article.id : (Number(article.id) || 0),
    _summary: true,
    content: '',
    slug: String(article.slug || ''),
    title: String(article.title || ''),
    category: String(article.category || ''),
    readTime: String(article.readTime || ''),
    date: String(article.date || ''),
    description: String(article.description || ''),
    image: String(article.image || ''),
  };
  if (article.tags !== undefined && Array.isArray(article.tags)) {
    summary.tags = article.tags.map(String);
  }
  if (article.caseData !== undefined && isRecord(article.caseData)) {
    summary.caseData = article.caseData;
  }
  if (article.publishedAt !== undefined) summary.publishedAt = String(article.publishedAt);
  if (article.updatedAt !== undefined) summary.updatedAt = String(article.updatedAt);
  return summary;
}

/**
 * Detail routes embed one complete article, while /blog and /cases embed a
 * compact array of public summaries. `null` distinguishes an invalid or
 * unrelated script from an intentionally empty, authoritative list (`[]`).
 */
export function parseArticleSeed(value: unknown): Article[] | null {
  if (Array.isArray(value)) {
    return value.every(isInlineArticleSummary) ? value : null;
  }

  // Keep the established detail-seed contract deliberately permissive: the
  // server owns the full Article shape and older generated pages may not have
  // fields added to the CMS later.
  if (isRecord(value) && hasSeedSlug(value.slug)) return [value as unknown as Article];
  return null;
}

export interface InlineArticleSeed {
  articles: Article[];
  present: boolean;
}

// Сборка рендерит страницы в Node, где нет document: ssr-entry кладёт сюда
// то же, что уедет в <script id="ww-article-seed"> — одну статью для
// /blog/:slug и /cases/:slug или список карточек для /blog и /cases, — и
// убирает после рендера.
let serverArticleSeed: Article[] | null = null;
let seedConsumed = false;

export function primeArticleSeed(articles: Article[] | null): void {
  serverArticleSeed = articles;
}

/** Сброс состояния использованного seed для изоляции в тестах. */
export function resetArticleSeedConsumptionForTests(): void {
  seedConsumed = false;
}

/**
 * Помечает встроенный seed как использованный и удаляет элемент из DOM (F-010).
 * Защищает от ситуации, когда возврат назад или повторное монтирование провайдера
 * подтягивают устаревшие данные статьи из первой загрузки страницы.
 */
export function consumeArticleSeed(): void {
  seedConsumed = true;
  if (typeof document !== 'undefined') {
    document.getElementById('ww-article-seed')?.remove();
  }
}

/**
 * Список для серверного рендера `/blog` и `/cases` — ровно в том виде, в каком
 * его прочитает браузер из `ww-article-seed` (после JSON). Невалидный список
 * браузер молча отбросил бы и показал скелетон вместо карточек, а сервер
 * нарисовал бы карточки — и React перестроил бы страницу. Поэтому здесь не
 * предупреждение, а ошибка сборки.
 */
export function assertInlineArticleSeedList(value: unknown): Article[] {
  if (!Array.isArray(value)) {
    throw new Error('Inline article seed for a list page must be an array of public summaries');
  }
  const parsed = parseArticleSeed(JSON.parse(JSON.stringify(value)));
  if (parsed === null) {
    const bad = value.findIndex((item) => !isInlineArticleSummary(JSON.parse(JSON.stringify(item))));
    const slug = isRecord(value[bad]) ? String(value[bad].slug ?? '') : '';
    throw new Error(`Inline article seed item #${bad}${slug ? ` ("${slug}")` : ''} is not a public summary: expected _summary: true, content: "" and string slug/title/category/readTime/date/description/image`);
  }
  return parsed;
}

/**
 * Страница статьи приезжает с полным материалом, а /blog и /cases — с лёгким
 * списком карточек. Оба варианта можно показать сразу; актуальная публичная
 * выдача догружается следом, не задерживая первую отрисовку.
 */
export function readArticleSeed(): InlineArticleSeed {
  const missing = { articles: [], present: false };
  if (typeof document === 'undefined') {
    return serverArticleSeed ? { articles: serverArticleSeed, present: true } : missing;
  }
  if (seedConsumed) return missing;
  const node = document.getElementById('ww-article-seed');
  if (!node?.textContent) return missing;
  try {
    const articles = parseArticleSeed(JSON.parse(node.textContent));
    return articles === null ? missing : { articles, present: true };
  } catch {
    return missing;
  }
}

interface Props {
  children: ReactNode;
  initialLoad?: InitialLoadMode;
  publicPath?: string;
}

export const ArticlesProvider = ({ children, initialLoad = 'immediate', publicPath }: Props) => {
  const [initialSeed] = useState<InlineArticleSeed>(() => {
    if (initialLoad === 'manual') return { articles: [], present: false };
    return readArticleSeed();
  });
  const [articles, setArticles] = useState<Article[]>(() => initialSeed.articles);
  const hasPublicList = useRef(initialSeed.present);
  const [loading, setLoading] = useState(!initialSeed.present);
  const [error, setError] = useState<string | null>(null);
  const [listFresh, setListFresh] = useState(false);
  const [listStale, setListStale] = useState(false);
  const requestSequence = useRef(0);
  const mountedRef = useRef(true);
  const detailRequests = useRef(new Map<string, PendingArticleDetailRequest>());
  useEffect(() => {
    mountedRef.current = true;
    if (initialLoad !== 'manual') consumeArticleSeed();
    return () => {
      mountedRef.current = false;
    };
  }, [initialLoad]);
  const activeDetailSlug = publicPath?.match(/^\/(?:blog|cases)\/([^/]+)$/)?.[1];

  const runArticlesRequest = useCallback(async (
    loader: () => Promise<Article[]>,
    silent = false,
    preserveLoadedDetails = false,
  ) => {
    const sequence = ++requestSequence.current;
    // Догрузка поверх вложенных в страницу данных идёт молча: включённый
    // индикатор подменил бы уже показанный текст статьи скелетоном.
    if (!silent) startTransition(() => setLoading(true));
    startTransition(() => setError(null));
    try {
      const data = await loader();
      if (!mountedRef.current || typeof window === 'undefined') return;
      // Быстрый переход или повторное обновление не должны позволять старому
      // медленному ответу перезаписать результат последнего действия.
      if (sequence === requestSequence.current) {
        if (preserveLoadedDetails) hasPublicList.current = true;
        startTransition(() => {
          setArticles((current) => {
            if (sequence !== requestSequence.current) return current;
            return preserveLoadedDetails ? mergePublicArticleSummaries(current, data, activeDetailSlug) : data;
          });
        });
      }
    } catch (requestError) {
      if (!mountedRef.current || typeof window === 'undefined') throw requestError;
      // Молчаливая догрузка не должна рушить уже показанную статью экраном
      // ошибки: на странице есть всё, что нужно читателю.
      if (sequence === requestSequence.current && !silent) {
        startTransition(() => {
          setError(requestError instanceof Error ? requestError.message : 'Не удалось загрузить публикации');
        });
      }
      throw requestError;
    } finally {
      if (mountedRef.current && typeof window !== 'undefined' && sequence === requestSequence.current) {
        startTransition(() => {
          setLoading(false);
        });
      }
    }
  }, [activeDetailSlug]);

  const loadArticles = useCallback(async () => {
    try {
      await runArticlesRequest(() => fetchArticles({ publicPath }), hasPublicList.current, true);
      if (!mountedRef.current || typeof window === 'undefined') return;
      startTransition(() => {
        setListFresh(true);
        setListStale(false);
      });
    } catch (loadError) {
      if (!mountedRef.current || typeof window === 'undefined') throw loadError;
      // Молчаливая догрузка поверх снимка не показывает экран ошибки, но
      // разделы должны знать, что видят сохранённую копию (DA-143, DA-144).
      startTransition(() => setListStale(true));
      throw loadError;
    }
  }, [publicPath, runArticlesRequest]);

  const refreshArticles = useCallback(async () => {
    await loadArticles();
  }, [loadArticles]);

  const forceRefreshArticles = useCallback(async () => {
    await runArticlesRequest(() => fetchArticles({ bypassCache: true }), false, true);
  }, [runArticlesRequest]);

  const forceRefreshAdminArticles = useCallback(async (password: string) => {
    await runArticlesRequest(() => fetchAdminArticles(password));
  }, [runArticlesRequest]);

  const loadArticle = useCallback((slug: string): Promise<Article | null> => {
    const normalizedSlug = String(slug || '').trim();
    const expected = articles.find((item) => item.slug === normalizedSlug);
    const expectedVersion = articleVersion(expected);
    const pending = detailRequests.current.get(normalizedSlug);
    if (pending && shouldReuseArticleDetailRequest(pending.expectedVersion, expectedVersion)) {
      return pending.promise;
    }

    const requestId = Symbol(normalizedSlug);
    const request = (async () => {
      startTransition(() => setError(null));
      try {
        let article = await fetchArticle(normalizedSlug);
        if (article && articleVersion(article) < expectedVersion) {
          // A cached body can lag behind the list. Read past the edge cache
          // only when the list has already seen a newer published revision.
          article = await fetchArticle(normalizedSlug, { bypassCache: true });
        }
        if (article && articleVersion(article) < expectedVersion) {
          throw new Error('Получена устаревшая версия публикации. Повторите загрузку.');
        }
        if (detailRequests.current.get(normalizedSlug)?.id === requestId && mountedRef.current && typeof window !== 'undefined') {
          startTransition(() => {
            setArticles((current) => mergeArticleDetailResult(current, normalizedSlug, article, expected));
          });
        }
        return article;
      } catch (requestError) {
        if (detailRequests.current.get(normalizedSlug)?.id === requestId && mountedRef.current && typeof window !== 'undefined') {
          startTransition(() => setError(requestError instanceof Error ? requestError.message : 'Не удалось загрузить публикацию'));
        }
        throw requestError;
      } finally {
        if (detailRequests.current.get(normalizedSlug)?.id === requestId) {
          detailRequests.current.delete(normalizedSlug);
        }
      }
    })();

    detailRequests.current.set(normalizedSlug, {
      id: requestId,
      expectedVersion,
      promise: request,
    });
    return request;
  }, [articles]);

  const updateArticles = useCallback(async (newArticles: Article[], password: string) => {
    const sequence = ++requestSequence.current;
    const result = await saveArticles(newArticles, password);
    if (result.success && sequence === requestSequence.current) {
      setArticles(result.articles);
    }
    return result.success;
  }, []);

  /**
   * Сохранение одной статьи. Список в памяти обновляется по слагу, порядок по
   * id сохраняется — так карточка новой статьи встаёт туда же, куда её поставит
   * следующая полная загрузка.
   */
  const updateArticle = useCallback(async (article: Article, password: string, options?: SaveArticleOptions) => {
    const sequence = ++requestSequence.current;
    const result = await saveArticle(article, password, options);
    const saved = result.article ?? null;
    if (saved && sequence === requestSequence.current) {
      setArticles((current) => {
        const rest = current.filter((item) => item.slug !== saved.slug);
        return [...rest, saved].sort((a, b) => Number(a.id || 0) - Number(b.id || 0));
      });
    }
    return saved;
  }, []);

  /** Полный текст одной статьи для редактора; список в памяти получает его же. */
  const loadAdminArticle = useCallback(async (slug: string, password: string) => {
    const article = await fetchAdminArticle(slug, password);
    setArticles((current) => current.map((item) => (
      item.slug === article.slug ? { ...item, ...article, _summary: false } : item
    )));
    return article;
  }, []);

  const removeArticle = useCallback(async (slug: string, password: string) => {
    await deleteArticle(slug, password);
    setArticles((current) => current.filter((item) => item.slug !== slug));
  }, []);

  const scheduleArticles = useCallback(async (items: ScheduleRequestItem[], password: string) => {
    const result = await saveSchedule(items, password);
    const planned = new Map(items.filter((item) => result.scheduled.includes(item.slug)).map((item) => [item.slug, item.publishedAt]));
    setArticles((current) => current.map((article) => {
      const at = planned.get(article.slug);
      return at ? { ...article, status: 'published' as const, publishedAt: at, updatedAt: at } : article;
    }));
    return result;
  }, []);

  const setFeaturedArticles = useCallback(async (slugs: string[], password: string) => {
    await saveFeaturedOrder(slugs, password);
    setArticles((current) => current.map((item) => {
      const index = slugs.indexOf(item.slug);
      return { ...item, featuredOrder: index >= 0 ? index + 1 : undefined };
    }));
  }, []);

  useEffect(() => {
    // Вход в админку не должен заранее тянуть публичную выдачу: после успешной
    // проверки пароля Admin сам загружает полный набор материалов.
    if (initialLoad === 'manual') {
      setLoading(false);
      setError(null);
      return;
    }

    // В блоге и кейсах материалы — основной контент первого экрана, поэтому
    // ожидание requestIdleCallback только ухудшает LCP и воспринимаемую скорость.
    if (initialLoad === 'immediate') {
      void loadArticles().catch(() => undefined);
      return;
    }

    if (typeof window === 'undefined') {
      void loadArticles().catch(() => undefined);
      return;
    }

    // Загрузку статей откладываем до простоя браузера НА ВСЕХ устройствах:
    // раньше мобильные (самые слабые) грузили список сразу, конкурируя
    // с отрисовкой первого экрана.
    let cancelled = false;
    const run = () => {
      if (cancelled || !mountedRef.current || typeof window === 'undefined') return;
      void loadArticles().catch(() => undefined);
    };

    const idleWindow = window as Window & typeof globalThis & {
      requestIdleCallback?: (callback: IdleRequestCallback, options?: IdleRequestOptions) => number;
      cancelIdleCallback?: (handle: number) => void;
    };

    if (typeof idleWindow.requestIdleCallback === 'function') {
      const idleId = idleWindow.requestIdleCallback(run, { timeout: 1200 });
      return () => {
        cancelled = true;
        idleWindow.cancelIdleCallback?.(idleId);
      };
    }

    const timer = globalThis.setTimeout(run, 600);
    return () => {
      cancelled = true;
      globalThis.clearTimeout(timer);
    };
  }, [initialLoad, loadArticles, publicPath]);

  useEffect(() => {
    const requests = detailRequests.current;
    return () => {
      if (activeDetailSlug) requests.delete(activeDetailSlug);
    };
  }, [activeDetailSlug]);

  useEffect(() => () => {
    requestSequence.current += 1;
  }, [publicPath]);

  return (
    <ArticlesContext.Provider value={{ articles, loading, error, listFresh, listStale, refreshArticles, loadArticle, forceRefreshArticles, forceRefreshAdminArticles, updateArticles, updateArticle, loadAdminArticle, removeArticle, setFeaturedArticles, scheduleArticles }}>
      {children}
    </ArticlesContext.Provider>
  );
};
