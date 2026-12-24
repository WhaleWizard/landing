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

// Структурированные поля кейса для страницы /cases (статья категории «Кейсы»).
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
  /** Порядок на главной (1..15); пусто — не закреплена. Миграция 0042. */
  featuredOrder?: number | null;
}

export interface Env {
  DB?: D1Database;
  /** Dedicated private R2; never use public media as fallback. */
  PRIVATE_DOCUMENTS?: R2Bucket;
  ADMIN_SESSION_SIGNING_KEY?: string;
  ADMIN_PASSWORD_PREVIOUS?: string;
  TURNSTILE_REQUIRED?: string;
  BUCKET: R2Bucket;
  R2_PUBLIC_HOST?: string;
  USE_D1_ARTICLES?: string;
  ALLOW_EMERGENCY_ARTICLE_SEED?: string;
  JSONBIN_BIN_ID: string;
  JSONBIN_MASTER_KEY: string;
  JSONBIN_ACCESS_KEY?: string;
  JSONBIN_BACKUP_BIN_ID?: string;
  JSONBIN_BACKUP_MASTER_KEY?: string;
  JSONBIN_BACKUP_ACCESS_KEY?: string;
  ADMIN_PASSWORD: string;
  // Опциональные выделенные ключи для шифрования 2FA и ключа R2-снимка статей
  // (+ _PREVIOUS для бесшовной ротации без потери данных при смене ADMIN_PASSWORD).
  ADMIN_2FA_ENCRYPTION_KEY?: string;
  ADMIN_2FA_ENCRYPTION_KEY_PREVIOUS?: string;
  D1_SNAPSHOT_KEY_SECRET?: string;
  D1_SNAPSHOT_KEY_SECRET_PREVIOUS?: string;
  // Ключ подписи ссылок предпросмотра закрытых страниц. Задавать не обязательно:
  // без него ключ выводится из ADMIN_PASSWORD, и смена пароля убивает все
  // ранее выданные ссылки.
  PAGE_LOCK_PREVIEW_SECRET?: string;
  SITE_URL?: string;
  GSC_PROPERTY?: string;
  GSC_SERVICE_ACCOUNT_JSON?: string;
  GOOGLE_SEARCH_CONSOLE_KEY?: string;
  // Optional Google PageSpeed Insights API key for higher, predictable quota.
  // The admin performance checker also works without it under Google's shared quota.
  PAGESPEED_API_KEY?: string;
  INDEXNOW_KEY?: string;
  INDEXNOW_ENDPOINT?: string;
  BING_WEBMASTER_API_KEY?: string;
  YANDEX_WEBMASTER_TOKEN?: string;
  YANDEX_WEBMASTER_HOST_ID?: string;
  // Глобальная очистка кэша Cloudflare после сохранения статей (опционально):
  // без них чистится только кэш текущего дата-центра.
  CF_ZONE_ID?: string;
  CF_CACHE_PURGE_TOKEN?: string;
  // Production deploy hook: publishing site text triggers a fresh static SEO build.
  CF_PAGES_DEPLOY_HOOK_URL?: string;
  CF_PAGES_DEPLOY_HOOK_URI?: string;
  // Коммит текущей выкладки — Cloudflare Pages подставляет сам. Нужен, чтобы
  // кэш замеров PageSpeed в админке сбрасывался с каждой новой версией сайта.
  CF_PAGES_COMMIT_SHA?: string;
  // Meta Conversions API
  META_CAPI_ACCESS_TOKEN?: string;
  META_CAPI_TEST_CODE?: string;
  META_CAPI_API_VERSION?: string;
  META_CAPI_DIAGNOSTICS?: KVNamespace;
  META_CAPI_IDEMPOTENCY?: KVNamespace;
  META_CAPI_DEBUG_SECRET?: string;
  META_CAPI_DATA_PROCESSING_OPTIONS?: string;
  META_CAPI_DATA_PROCESSING_OPTIONS_COUNTRY?: string;
  META_CAPI_DATA_PROCESSING_OPTIONS_STATE?: string;
  META_CAPI_NONCE?: KVNamespace;
  TRACKING_HMAC_SECRET?: string;
  TRACKING_SIG_TTL_SEC?: string;
  TRACKING_SIGNATURE_MODE?: string;
  // Секретный ключ Turnstile. Пока не задан, проверка формы не выполняется:
  // защита включается самим фактом появления секрета, без правки кода.
  TURNSTILE_SECRET_KEY?: string;
  META_OUTBOX_MAX_ATTEMPTS?: string;
  // Pixel IDs
  VITE_META_PIXEL_ID?: string;
  VITE_GA_MEASUREMENT_ID?: string;
  VITE_YANDEX_METRIKA_ID?: string;
  VITE_GTM_ID?: string;
  VITE_TIKTOK_PIXEL_ID?: string;
  // Уведомления о заявках в Telegram (секреты Cloudflare Pages).
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
  // Опциональный резервный вебхук для заявок (если Telegram не настроен).
  LEAD_FALLBACK_WEBHOOK_URL?: string;
}
