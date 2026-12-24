import { API_ROUTES } from '../../config';

export interface CaseMetric {
  value: string;
  label: string;
}

export interface CaseBeforeAfter {
  label: string;
  from: string;
  to: string;
  delta?: string;
}

// Структурированные поля кейса (заполняются в админке, категория «Кейсы»).
export interface CaseData {
  niche?: string;
  sources?: string[];
  period?: string;
  budgetLabel?: string;
  budgetValue?: number;
  leadsValue?: number;
  roiValue?: number;
  headline?: string;
  headlineLabel?: string;
  trend?: string;
  metrics?: CaseMetric[];
  beforeAfter?: CaseBeforeAfter;
  chartPoints?: number[];
  featured?: boolean;
}

export interface Article {
  id: number;
  slug: string;
  title: string;
  category: string;
  readTime: string;
  date: string;
  description: string;
  content: string;
  image: string;
  seoTitle?: string;
  seoDescription?: string;
  publishedAt?: string;
  updatedAt?: string;
  tags?: string[];
  summary?: string;
  keyTakeaways?: string[];
  faq?: Array<{
    question: string;
    answer: string;
  }>;
  status?: 'draft' | 'published';
  caseData?: CaseData;
  /** Порядок на главной (1..15); пусто — не закреплена. */
  featuredOrder?: number | null;
  /** Public listing payloads omit the heavy article body. */
  _summary?: boolean;
}

interface ArticlesResponse {
  articles: Article[];
}

interface ArticleResponse {
  article: Article;
}

interface AdminUpdateResponse {
  success: boolean;
  articles: Article[];
  cacheInvalidationAttempted?: boolean;
  siteUrlUsed?: string;
  requestOrigin?: string;
  invalidatedPathsCount?: number;
  invalidationTargetsCount?: number;
  invalidationFailedCount?: number;
}

interface AdminArticlesResponse {
  success: boolean;
  articles: Article[];
  error?: string;
  code?: string;
}

export class AdminPublicationRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
    this.name = 'AdminPublicationRequestError';
  }
}

function articleIdentityKey(article: Article, index: number): string {
  const slug = String(article?.slug || '').trim();
  if (slug) return `slug:${slug}`;

  const id = Number(article?.id);
  if (Number.isFinite(id) && id > 0) return `id:${id}`;

  const title = String(article?.title || '').trim().toLowerCase();
  if (title) return `title:${title}`;

  return `index:${index}`;
}

function dedupeBySlug(articles: Article[]): Article[] {
  const map = new Map<string, Article>();
  const source = Array.isArray(articles) ? articles : [];

  source.forEach((article, index) => {
    map.set(articleIdentityKey(article, index), article);
  });

  return Array.from(map.values());
}

function asArticleArray(value: unknown): Article[] {
  return Array.isArray(value) ? (value as Article[]) : [];
}


function hasValidSlug(slug?: string): boolean {
  const normalized = String(slug || '').trim();
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(normalized);
}

function sanitizeAdminArticles(source: Article[]): Article[] {
  const unique = dedupeBySlug(asArticleArray(source));
  return unique.filter((article) => hasValidSlug(article?.slug));
}

/**
 * Запросы списка, которые сейчас в полёте.
 *
 * Список публикаций первого экрана запрашивают несколько мест сразу, и в
 * замерах браузера на главной видно два одинаковых обращения к `/api/articles`
 * с разницей в три миллисекунды. Пока запрос не завершился, повторный вызов
 * получает тот же промис вместо второго обращения к сети — ровно так же это
 * уже сделано для текстов страницы в `useServiceContent`.
 *
 * Ключ учитывает страницу: запрос, начатый на другой странице до перехода,
 * не считается повторной проверкой на новом маршруте.
 */
const ARTICLE_SUMMARY_CACHE_TTL_MS = 15_000;
const pendingArticleRequests = new Map<string, Promise<Article[]>>();
let summaryListCache: { articles: Article[]; fetchedAt: number } | null = null;

export const fetchArticles = (options?: { bypassCache?: boolean; publicPath?: string }): Promise<Article[]> => {
  if (!options?.bypassCache && summaryListCache && Date.now() - summaryListCache.fetchedAt < ARTICLE_SUMMARY_CACHE_TTL_MS) {
    return Promise.resolve(summaryListCache.articles);
  }
  const params = new URLSearchParams({ view: 'summary' });
  if (options?.bypassCache) params.set('_', String(Date.now()));
  const endpoint = `${API_ROUTES.articles}?${params.toString()}`;
  const requestKey = options?.bypassCache ? `${options?.publicPath ?? ''}:${endpoint}` : endpoint;

  const inFlight = pendingArticleRequests.get(requestKey);
  if (inFlight) return inFlight;

  const request = requestArticles(endpoint, options)
    .then((articles) => {
      if (!options?.bypassCache) {
        summaryListCache = { articles, fetchedAt: Date.now() };
      }
      return articles;
    })
    .finally(() => {
      // Неудачу не кэшируем: следующая попытка должна сходить в сеть заново.
      pendingArticleRequests.delete(requestKey);
    });
  pendingArticleRequests.set(requestKey, request);
  return request;
};

const requestArticles = async (endpoint: string, options?: { bypassCache?: boolean }): Promise<Article[]> => {
  try {
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      cache: options?.bypassCache ? 'no-store' : 'default',
    });

    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      throw new Error(`Expected JSON response but received ${contentType || 'non-JSON'}`);
    }

    const json = (await res.json()) as ArticlesResponse;
    if (!Array.isArray(json?.articles)) throw new Error('Invalid articles response');
    const primaryArticles = dedupeBySlug(asArticleArray(json.articles));

    if (primaryArticles.length > 0) {
      return primaryArticles;
    }

    return [];
  } catch (error) {
    console.error('fetchArticles error:', error);
    // Runtime Pages Functions already maintain an authoritative last-known-good
    // D1 snapshot. A second client fallback to old seed/JSONBin would resurrect
    // deleted posts exactly when the server intentionally returns 503.
    throw error instanceof Error ? error : new Error('Failed to load articles');
  }
};

export const fetchArticle = async (
  slug: string,
  options?: { bypassCache?: boolean },
): Promise<Article | null> => {
  const normalizedSlug = String(slug || '').trim();
  if (!hasValidSlug(normalizedSlug)) return null;

  const params = new URLSearchParams({ slug: normalizedSlug });
  if (options?.bypassCache) params.set('cache', 'no-store');
  const response = await fetch(`${API_ROUTES.articles}?${params.toString()}`, {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    cache: options?.bypassCache ? 'no-store' : 'default',
  });

  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new Error(`Expected JSON response but received ${contentType || 'non-JSON'}`);
  }

  const payload = (await response.json()) as ArticleResponse;
  if (!payload?.article || payload.article.slug !== normalizedSlug) {
    throw new Error('Invalid article response');
  }
  return { ...payload.article, _summary: false };
};

// Список для админки приходит без текстов: тела статей грузятся по одной при
// открытии редактора (fetchAdminArticle).
export const fetchAdminArticles = async (password: string): Promise<Article[]> => {
  const res = await fetch(`${API_ROUTES.adminArticles}?view=summary&_=${Date.now()}`, {
    method: 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(password ? { 'X-Admin-Password': password } : {}),
    },
    credentials: 'same-origin',
    cache: 'no-store',
  });

  const payload = (await res.json().catch(() => null)) as AdminArticlesResponse | null;
  if (!res.ok || !payload?.success) {
    throw new AdminPublicationRequestError(payload?.error || `HTTP ${res.status}`, res.status, payload?.code);
  }

  return sanitizeAdminArticles(asArticleArray(payload.articles));
};

export const fetchAdminArticle = async (slug: string, password: string): Promise<Article> => {
  const normalizedSlug = String(slug || '').trim();
  if (!hasValidSlug(normalizedSlug)) throw new Error('Invalid article slug');

  const params = new URLSearchParams({ slug: normalizedSlug, _: String(Date.now()) });
  const res = await fetch(`${API_ROUTES.adminArticles}?${params.toString()}`, {
    method: 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(password ? { 'X-Admin-Password': password } : {}),
    },
    credentials: 'same-origin',
    cache: 'no-store',
  });

  const payload = (await res.json().catch(() => null)) as { success?: boolean; article?: Article; error?: string } | null;
  if (!res.ok || !payload?.success || !payload.article) {
    throw new Error(payload?.error || `HTTP ${res.status}`);
  }
  return { ...payload.article, _summary: false };
};

export const deleteArticle = async (slug: string, password: string): Promise<void> => {
  const params = new URLSearchParams({ slug: String(slug || '').trim() });
  const res = await fetch(`${API_ROUTES.adminArticles}?${params.toString()}`, {
    method: 'DELETE',
    headers: {
      'Content-Type': 'application/json',
      ...(password ? { 'X-Admin-Password': password } : {}),
    },
    credentials: 'same-origin',
  });
  const payload = (await res.json().catch(() => null)) as { success?: boolean; error?: string } | null;
  if (!res.ok || !payload?.success) {
    throw new Error(payload?.error || `HTTP ${res.status}`);
  }
};

/** Закрепление на главной: весь список слагов в нужном порядке одним запросом. */
export const saveFeaturedOrder = async (slugs: string[], password: string): Promise<void> => {
  const res = await fetch(API_ROUTES.adminArticlesFeatured, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      ...(password ? { 'X-Admin-Password': password } : {}),
    },
    credentials: 'same-origin',
    body: JSON.stringify({ password, slugs }),
  });
  const payload = (await res.json().catch(() => null)) as { success?: boolean; error?: string; code?: string; migration?: string } | null;
  if (!res.ok || !payload?.success) {
    if (payload?.code === 'MIGRATION_REQUIRED') {
      throw new Error(payload.error || `Примените миграцию ${payload.migration}`);
    }
    throw new Error(payload?.error || `HTTP ${res.status}`);
  }
};

export const saveArticles = async (articles: Article[], password: string): Promise<AdminUpdateResponse> => {
  try {
    const res = await fetch(API_ROUTES.adminArticles, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        // Заголовок нужен восстановленной сессии: пароль в памяти вкладки
        // после перезагрузки пустой, а сервер подставляет его именно сюда.
        ...(password ? { 'X-Admin-Password': password } : {}),
      },
      credentials: 'same-origin',
      body: JSON.stringify({
        password,
        articles,
      }),
    });

    if (!res.ok) {
      const errorPayload = await res.json().catch(() => null);
      throw new Error(errorPayload?.error || `HTTP ${res.status}`);
    }

    const result = (await res.json()) as AdminUpdateResponse;
    if (result?.success) {
      const savedArticles = Array.isArray(result.articles) ? result.articles : articles;
      return { success: true, articles: savedArticles };
    }

    return { success: false, articles: [] };
  } catch (error) {
    console.error('saveArticles error:', error);
    throw error;
  }
};

export interface AdminSaveArticleResponse {
  success: boolean;
  article?: Article;
  created?: boolean;
  error?: string;
}

/**
 * Сохранение одной статьи (PATCH). Весь список больше не отправляется:
 * тринадцать статей уже весили 168 КБ при лимите тела 256 КБ.
 */
/**
 * `mode` и `expectedUpdatedAt` защищают от записи поверх чужих правок (DA-02)
 * и от воскрешения удалённой статьи (DA-03): сервер отвечает 409 с понятным
 * текстом, а редактор остаётся открытым вместе с текстом.
 */
export interface SaveArticleOptions {
  mode?: 'create' | 'update';
  expectedUpdatedAt?: string;
  /** Дату выхода в форме очистили (DA-45): пустое поле само по себе значит «не трогали». */
  clearPublishedAt?: boolean;
}

export const saveArticle = async (article: Article, password: string, options: SaveArticleOptions = {}): Promise<AdminSaveArticleResponse> => {
  const res = await fetch(API_ROUTES.adminArticles, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      // Заголовок нужен восстановленной сессии: пароль в памяти вкладки после
      // перезагрузки пустой, а сервер подставляет его именно сюда.
      ...(password ? { 'X-Admin-Password': password } : {}),
    },
    credentials: 'same-origin',
    body: JSON.stringify({
      password,
      article,
      ...(options.mode ? { mode: options.mode } : {}),
      ...(options.mode === 'update' && options.expectedUpdatedAt ? { expected_updated_at: options.expectedUpdatedAt } : {}),
      ...(options.clearPublishedAt ? { clear_published_at: true } : {}),
    }),
  });

  const payload = (await res.json().catch(() => null)) as AdminSaveArticleResponse | null;
  if (!res.ok || !payload?.success || !payload.article) {
    throw new Error(payload?.error || `HTTP ${res.status}`);
  }
  return payload;
};

/** Расписание: статус и дата выхода, текст статей не трогается. */
export type ScheduleRequestItem = { slug: string; publishedAt: string; expectedStatus?: 'draft' | 'published'; expectedPublishedAt?: string | null };
export type ScheduleSaveResult = { scheduled: string[]; skipped: string[]; skippedPast?: string[] };

export const saveSchedule = async (
  items: ScheduleRequestItem[],
  password: string,
): Promise<ScheduleSaveResult> => {
  const res = await fetch(API_ROUTES.adminArticlesSchedule, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      ...(password ? { 'X-Admin-Password': password } : {}),
    },
    credentials: 'same-origin',
    body: JSON.stringify({ password, items }),
  });
  const payload = (await res.json().catch(() => null)) as (Partial<ScheduleSaveResult> & { success?: boolean; error?: string }) | null;
  if (!res.ok || !payload?.success) {
    throw new Error(payload?.error || `HTTP ${res.status}`);
  }
  return { scheduled: payload.scheduled || [], skipped: payload.skipped || [], skippedPast: payload.skippedPast || [] };
};
