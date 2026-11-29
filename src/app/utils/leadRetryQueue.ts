import { CONSENT_KEY, loadConsent, MARKETING_CONSENT_REVOKED_EVENT } from '../consent/consentStorage';
import { createEventId } from '../consent/consent';
import { applyConsentDowngrade } from './leadRetryConsent';

const QUEUE_KEY = 'ww_lead_retry_queue_v1';
const MAX_QUEUE_SIZE = 10;
const MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;
const RETRY_DELAYS = [10_000, 30_000, 120_000, 300_000];

type QueuedLead = {
  id: string;
  endpoint: string;
  payload: unknown;
  queuedAt: number;
  retryAt?: number;
};

function readQueue(): QueuedLead[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) => item && typeof item.id === 'string'
      && typeof item.endpoint === 'string' && Number.isFinite(item.queuedAt));
  } catch {
    return [];
  }
}

function isCurrent(item: QueuedLead): boolean {
  return Date.now() - item.queuedAt < MAX_AGE_MS;
}

async function updateQueue(update: (queue: QueuedLead[]) => QueuedLead[] | null): Promise<boolean> {
  const write = () => {
    const next = update(readQueue());
    if (!next) return false;
    localStorage.setItem(QUEUE_KEY, JSON.stringify(next));
    return true;
  };

  try {
    const locks = typeof window !== 'undefined' ? navigator.locks : undefined;
    return locks ? await locks.request(`${QUEUE_KEY}:write`, write) : write();
  } catch {
    return false;
  }
}

function dueAt(item: QueuedLead): number {
  return typeof item.retryAt === 'number' && Number.isFinite(item.retryAt) ? item.retryAt : 0;
}

export function readLeadRetryAfter(header: string | null): number | undefined {
  const value = header?.trim();
  if (!value) return undefined;
  const now = Date.now();
  const time = /^\d+$/.test(value) ? now + Number(value) * 1000 : Date.parse(value);
  return Number.isFinite(time) && time > now ? Math.min(time, now + MAX_AGE_MS) : undefined;
}

function deferEndpoint(queue: QueuedLead[], endpoint: string, retryAt: number): QueuedLead[] {
  return queue.map((item) => item.endpoint === endpoint && dueAt(item) < retryAt
    ? { ...item, retryAt }
    : item);
}

export function queueLeadForRetry(endpoint: string, payload: unknown, retryAt?: number): Promise<boolean> {
  return updateQueue((queue) => {
    const current = queue.filter(isCurrent);
    // Preserve already confirmed records when the queue is full.
    if (current.length >= MAX_QUEUE_SIZE) return null;
    const next = [...current, {
      id: createEventId(),
      endpoint,
      payload: applyConsentDowngrade(payload, loadConsent()),
      queuedAt: Date.now(),
    }];
    const notBefore = Math.max(retryAt ?? 0, ...current.filter((item) => item.endpoint === endpoint).map(dueAt));
    return notBefore ? deferEndpoint(next, endpoint, notBefore) : next;
  });
}

/**
 * Сервер подтвердил, что заявка записана (DA-40).
 *
 * Одного `res.ok` мало: 200 с HTML (страница-заглушка прокси, оболочка сайта
 * вместо API) или `success: false` очищали форму и удаляли заявку из очереди,
 * хотя в базе её не было. Принятой считается только JSON с `success: true` и
 * `durable: true`. Исключение — `ignored: true`: так сервер отвечает ловушке
 * для ботов, и форма не должна выдавать боту, что его распознали.
 */
type LeadConfirmation = {
  confirmed: boolean;
  ignored: boolean;
};

async function readLeadConfirmation(res: Response): Promise<LeadConfirmation> {
  if (!res.ok) return { confirmed: false, ignored: false };
  if (!(res.headers.get('content-type') || '').includes('application/json')) {
    return { confirmed: false, ignored: false };
  }
  const payload = await res.json().catch(() => null) as { success?: unknown; durable?: unknown; ignored?: unknown } | null;
  if (payload?.success !== true) return { confirmed: false, ignored: false };
  const ignored = payload.ignored === true;
  return { confirmed: payload.durable === true || ignored, ignored };
}

export async function isLeadSaveConfirmed(res: Response): Promise<boolean> {
  return (await readLeadConfirmation(res)).confirmed;
}

const NON_PII_EVENT_DATA_FIELDS = [
  'service',
  'service_slug',
  'form_id',
  'form_variant',
  'website_domain',
  'lead_source_page',
  'page_path',
  'page_title',
  'page_location',
  'referrer',
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
  'utm_id',
  'gclid',
  'wbraid',
  'gbraid',
  'yclid',
  'fbclid',
  'fbp',
  'fbc',
  'external_id',
  'session_id',
  'first_touch_url',
  'first_touch_at',
  'last_touch_url',
  'last_touch_at',
  'consent_version',
  'consent_source',
  'consent_region',
  'consent_timestamp',
] as const;

function asOptionalText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

async function trackConfirmedRetryLead(payload: unknown): Promise<void> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return;
  const record = payload as Record<string, unknown>;
  const consent = loadConsent();
  const marketingGranted = consent?.categories.marketing === true && record.marketing_consent === true;
  const analyticsGranted = consent?.categories.analytics === true;
  if (!marketingGranted && !analyticsGranted) return;

  try {
    const { prepareTrackingQueues, rememberMetaLeadIdentifiers, trackLead } = await import('../consent/consent');
    if (marketingGranted) {
      await rememberMetaLeadIdentifiers({
        email: asOptionalText(record.email),
        phone: asOptionalText(record.phone),
        name: asOptionalText(record.name),
      }).catch(() => {});
    }

    if (typeof window !== 'undefined' && typeof document !== 'undefined' && window.location) {
      try {
        prepareTrackingQueues({ analytics: analyticsGranted, marketing: marketingGranted });
      } catch {
        // Queue initialization must not block lead tracking after confirmed delivery.
      }
    }

    const eventData: Record<string, unknown> = {
      marketing_consent: marketingGranted,
    };
    for (const field of NON_PII_EVENT_DATA_FIELDS) {
      if (record[field] !== undefined) eventData[field] = record[field];
    }
    const contactMethod = asOptionalText(record.contact_method) || asOptionalText(record.contactMethod);
    if (contactMethod) eventData.contact_method = contactMethod;
    const phone = asOptionalText(record.phone);
    if (phone !== undefined) eventData.phone_collected = Boolean(phone.trim());

    trackLead(asOptionalText(record.event_id), eventData);
  } catch {
    // A browser analytics failure must never requeue a server-confirmed lead.
  }
}

export function isRetryableLeadStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

function isPermanentRejection(status: number): boolean {
  return status >= 400 && status < 500 && !isRetryableLeadStatus(status);
}

function scrubMarketingConsent(): void {
  void updateQueue((queue) => queue.length
    ? queue.map((item) => ({ ...item, payload: applyConsentDowngrade(item.payload, null) }))
    : null);
}

async function sendQueuedLeads(): Promise<void> {
  let stored = readQueue();
  if (stored.some((item) => !isCurrent(item))) {
    await updateQueue((current) => current.filter(isCurrent));
    stored = readQueue();
  }
  if (navigator.onLine === false || !stored.some((item) => isCurrent(item) && dueAt(item) <= Date.now())) return;

  // Deferred submissions always need a fresh one-time Turnstile token.
  const { mintDetachedTurnstileToken } = await import('../components/hooks/useTurnstile');
  for (const item of stored) {
    if (!isCurrent(item) || dueAt(item) > Date.now()) continue;
    try {
      const freshToken = await mintDetachedTurnstileToken();
      if (!freshToken) {
        continue;
      }

      // Consent, expiry, and a server delay can change during verification.
      const current = readQueue().find((record) => record.id === item.id);
      if (!current || !isCurrent(current) || dueAt(current) > Date.now()) continue;
      const payload = applyConsentDowngrade(current.payload, loadConsent());
      const res = await fetch(current.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(payload as Record<string, unknown>), turnstile_token: freshToken }),
      });
      const confirmation = await readLeadConfirmation(res);
      if (confirmation.confirmed || isPermanentRejection(res.status)) {
        await updateQueue((queue) => queue.filter((record) => record.id !== current.id));
        if (confirmation.confirmed && !confirmation.ignored) {
          await trackConfirmedRetryLead(payload);
        }
      } else {
        const retryAt = readLeadRetryAfter(res.headers.get('Retry-After'));
        if (retryAt) {
          await updateQueue((queue) => deferEndpoint(queue, current.endpoint, retryAt));
          break;
        }
      }
    } catch {
      // Keep the entry for the next retry.
    }
  }
}

let flushing = false;

export async function flushLeadQueue(): Promise<void> {
  if (flushing || !readQueue().length) return;
  flushing = true;
  try {
    if (navigator.locks) {
      await navigator.locks.request(`${QUEUE_KEY}:send`, { ifAvailable: true }, async (lock) => {
        if (lock) await sendQueuedLeads();
      });
    } else {
      // Older browsers still have server-side idempotency by event ID.
      await sendQueuedLeads();
    }
  } catch {
    // A blocked lock manager or unavailable verification leaves the queue intact.
  } finally {
    flushing = false;
  }
}

let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retryAttempt = 0;

export function scheduleLeadRetry(): void {
  if (retryTimer !== null) clearTimeout(retryTimer);
  retryTimer = null;
  const queue = readQueue();
  if (!queue.length) {
    retryAttempt = 0;
    return;
  }
  if (navigator.onLine === false) return;
  const now = Date.now();
  const backoff = RETRY_DELAYS[Math.min(retryAttempt, RETRY_DELAYS.length - 1)];
  const wake = Math.min(...queue.map((item) => Math.min(item.queuedAt + MAX_AGE_MS, Math.max(now + backoff, dueAt(item)))));
  retryTimer = setTimeout(() => {
    retryTimer = null;
    retryAttempt += 1;
    retry();
  }, Math.max(1000, wake - now));
}

function retry(): void {
  void flushLeadQueue().then(scheduleLeadRetry);
}

let initialized = false;

export function initLeadRetryQueue(): void {
  if (initialized) return;
  initialized = true;
  if (readQueue().length && !loadConsent()?.categories.marketing) scrubMarketingConsent();
  retry();
  window.addEventListener('online', retry);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') retry();
  });
  window.addEventListener(MARKETING_CONSENT_REVOKED_EVENT, scrubMarketingConsent);
  window.addEventListener('storage', (event) => {
    if (event.key !== CONSENT_KEY && !(event.key === null && event.storageArea === localStorage)) return;
    try {
      if (JSON.parse(event.newValue || 'null')?.categories?.marketing === true) return;
    } catch { /* Invalid consent cannot grant marketing. */ }
    scrubMarketingConsent();
  });
}
