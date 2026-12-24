import { safeTrackingUrl, safeTrackingPath, safeAttributionValue } from '../../../shared/tracking-url';

export type RetryConsentSnapshot = {
  categories: { marketing: boolean; analytics?: boolean };
} | null;

const MARKETING_CONTEXT_FIELDS = [
  'external_id',
  'em',
  'ph',
  'fn',
  'ln',
  'zp',
  'ge',
  'dobd',
  'dobm',
  'doby',
  'madid',
  'fbp',
  'fbc',
  'fbclid',
  'landing_page_url',
  'entry_path',
  'first_touch_url',
  'first_touch_at',
  'last_touch_url',
  'last_touch_at',
  'session_id',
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
  'page_url',
  'page_location',
  'page_path',
  'page_title',
  'lead_source_page',
  'referrer',
  'event_source_url',
  'browser_language',
  'screen_width',
  'screen_height',
  'viewport_width',
  'viewport_height',
  'device_pixel_ratio',
  'timezone_offset',
  'value',
  'currency',
  'order_id',
  'contents',
  'num_items',
  'predicted_ltv',
  'status',
  'lead_id',
  'search_string',
  'content_ids',
  'content_type',
] as const;

function isPayloadRecord(payload: unknown): payload is Record<string, unknown> {
  return typeof payload === 'object' && payload !== null && !Array.isArray(payload);
}

export function applyConsentDowngrade(payload: unknown, consent: RetryConsentSnapshot): unknown {
  if (!isPayloadRecord(payload)) return payload;

  const nextPayload: Record<string, unknown> = { ...payload };
  const originallyGranted = payload.marketing_consent === true;
  const currentlyGranted = consent?.categories.marketing === true;
  const hasMarketingConsent = originallyGranted && currentlyGranted;
  nextPayload.marketing_consent = hasMarketingConsent;
  const analytics = payload.analytics_consent === true && consent?.categories.analytics === true;
  nextPayload.analytics_consent = analytics;
  if (!analytics) {
    delete nextPayload.ga_client_id;
    delete nextPayload.yandex_client_id;
  }

  if (hasMarketingConsent) {
    for (const key of ['page_url', 'page_location', 'first_touch_url', 'last_touch_url', 'landing_page_url', 'event_source_url']) {
      if (key in nextPayload) nextPayload[key] = safeTrackingUrl(nextPayload[key]);
    }
    for (const key of ['page_path', 'entry_path', 'lead_source_page']) {
      if (key in nextPayload) nextPayload[key] = safeTrackingPath(nextPayload[key], key === 'lead_source_page');
    }
    for (const key of ['utm_source','utm_medium','utm_campaign','utm_content','utm_term','utm_id','gclid','fbclid','wbraid','gbraid','yclid']) {
      if (key in nextPayload) nextPayload[key] = safeAttributionValue(key, nextPayload[key]);
    }
    if ('referrer' in nextPayload) nextPayload.referrer = safeTrackingUrl(nextPayload.referrer, 'referrer');
  }
  if (!hasMarketingConsent) {
    // Preserve the original consent receipt for audit, but only allow consent
    // to move from granted to denied. Contact and form fields stay intact;
    // marketing identifiers, attribution, page/referrer and device context do not.
    for (const field of MARKETING_CONTEXT_FIELDS) delete nextPayload[field];
  }

  return nextPayload;
}
