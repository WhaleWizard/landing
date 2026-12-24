import { safeAttributionValue, safeTrackingPath } from '../../shared/tracking-url';
import { json, readRequestText } from '../_lib/http';
import { CACHE_CONTROL } from '../_lib/cache';
import type { Env } from '../_lib/types';
import { enforceRateLimit } from '../_lib/rate-limit';
import { markMetaEventSent, recordMetaDiagnostics, wasMetaEventAlreadySent } from '../_lib/meta-diagnostics';
import { postMetaEvents, isConfirmedMetaReceipt, isRetryableMetaResponse, isTrustedTrackingRequest, parseMetaApiReceipt, type MetaApiReceipt } from '../_lib/meta-capi';
import { enqueueMetaEvent, getOutboxRetryDelaySeconds, markOutboxDeadLetter, markOutboxRetry, markOutboxSent } from '../_lib/meta-outbox';
import { redactSensitiveText } from '../_lib/redact';
import { getTrackingSignatureMode, recordTrackingSignatureAudit, shouldRejectBySignature, verifyTrackingSignature } from '../_lib/tracking-signature';
import { sanitizeTrackingReferrer, sanitizeUrlQueryParams } from '../_lib/url-sanitize';
import { buildExternalIdSeed, createFbcFromFbclid, createFbcFromPageUrl, extractRequestContext, getMetaCookies, getMetaDataProcessingOptions, hasAnyUtm, isSha256Hex, normalizeDobPart, normalizeGender, normalizeLocationForMeta, normalizeMadidForMeta, normalizePagePath, normalizeTextForMeta, resolveEventTime, sanitizeNumber, sanitizeText, sanitizeTextArray, sanitizeUrlForMeta, sha256Normalized } from '../_lib/meta-request';

const MAX_META_EVENT_BODY_BYTES = 32 * 1024;

type MetaEventName = 'ViewContent' | 'FormStart' | 'Contact' | 'LeadFormView' | 'EngagedView';

interface MetaEventPayload {
  event_name?: MetaEventName;
  event_id?: string;
  event_time?: number;
  page_url?: string;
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
  marketing_consent?: boolean;
  landing_page_url?: string;
  first_touch_url?: string;
  first_touch_at?: string;
  last_touch_url?: string;
  last_touch_at?: string;
  session_id?: string;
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
  page_title?: string;
  page_path?: string;
  browser_language?: string;
  screen_width?: number;
  screen_height?: number;
  viewport_width?: number;
  viewport_height?: number;
  device_pixel_ratio?: number;
  timezone_offset?: number;
  consent_version?: number;
  consent_source?: string;
  consent_region?: string;
  consent_timestamp?: number;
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
  lead_id?: string;
}

const ALLOWED_EVENTS = new Set<MetaEventName>(['ViewContent', 'FormStart', 'Contact', 'LeadFormView', 'EngagedView']);

function sanitizeContents(value: unknown): Array<{ id?: string; quantity?: number; item_price?: number; delivery_category?: string }> | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value.slice(0, 50).map((raw) => {
    const item = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
    return {
      id: sanitizeText(String(item.id || ''), 120) || undefined,
      quantity: sanitizeNumber(item.quantity),
      item_price: sanitizeNumber(item.item_price),
      delivery_category: sanitizeText(String(item.delivery_category || ''), 80) || undefined,
    };
  }).filter((item) => item.id || item.quantity !== undefined || item.item_price !== undefined || item.delivery_category);
  return items.length ? items : undefined;
}

function normalizeMetaEventPayload(payload: MetaEventPayload): MetaEventPayload {
  const eventName = payload.event_name && ALLOWED_EVENTS.has(payload.event_name) ? payload.event_name : undefined;

  return {
    event_name: eventName,
    event_id: sanitizeText(payload.event_id || '', 64),
    event_time: sanitizeNumber(payload.event_time),
    page_url: sanitizeText(sanitizeUrlQueryParams(payload.page_url) || '', 2048),
    page_location: sanitizeText(sanitizeUrlQueryParams(payload.page_location) || '', 2048),
    referrer: sanitizeText(sanitizeTrackingReferrer(payload.referrer) || '', 2048),
    external_id: sanitizeText(payload.external_id || '', 128),
    em: sanitizeText(payload.em || '', 64),
    ph: sanitizeText(payload.ph || '', 64),
    fn: sanitizeText(payload.fn || '', 64),
    ln: sanitizeText(payload.ln || '', 64),
    zp: sanitizeText(payload.zp || '', 40),
    ge: normalizeGender(payload.ge),
    dobd: normalizeDobPart(payload.dobd, 2),
    dobm: normalizeDobPart(payload.dobm, 2),
    doby: normalizeDobPart(payload.doby, 4),
    madid: sanitizeText(payload.madid || '', 128),
    fbp: sanitizeText(payload.fbp || '', 128),
    fbc: sanitizeText(payload.fbc || '', 256),
    fbclid: sanitizeText(safeAttributionValue('fbclid', payload.fbclid) || '', 512),
    marketing_consent: payload.marketing_consent === true,
    landing_page_url: sanitizeText(sanitizeUrlQueryParams(payload.landing_page_url) || '', 2048),
    first_touch_url: sanitizeText(sanitizeUrlQueryParams(payload.first_touch_url) || '', 2048),
    first_touch_at: sanitizeText(payload.first_touch_at || '', 40),
    last_touch_url: sanitizeText(sanitizeUrlQueryParams(payload.last_touch_url) || '', 2048),
    last_touch_at: sanitizeText(payload.last_touch_at || '', 40),
    session_id: sanitizeText(payload.session_id || '', 128),
    utm_source: sanitizeText(safeAttributionValue('utm_source', payload.utm_source) || '', 200),
    utm_medium: sanitizeText(safeAttributionValue('utm_medium', payload.utm_medium) || '', 200),
    utm_campaign: sanitizeText(safeAttributionValue('utm_campaign', payload.utm_campaign) || '', 200),
    utm_content: sanitizeText(safeAttributionValue('utm_content', payload.utm_content) || '', 500),
    utm_term: sanitizeText(safeAttributionValue('utm_term', payload.utm_term) || '', 500),
    utm_id: sanitizeText(safeAttributionValue('utm_id', payload.utm_id) || '', 200),
    gclid: sanitizeText(safeAttributionValue('gclid', payload.gclid) || '', 512),
    wbraid: sanitizeText(safeAttributionValue('wbraid', payload.wbraid) || '', 512),
    gbraid: sanitizeText(safeAttributionValue('gbraid', payload.gbraid) || '', 512),
    yclid: sanitizeText(safeAttributionValue('yclid', payload.yclid) || '', 512),
    page_title: sanitizeText(payload.page_title || '', 200),
    page_path: sanitizeText(safeTrackingPath(payload.page_path) || '', 512),
    browser_language: sanitizeText(payload.browser_language || '', 40),
    screen_width: sanitizeNumber(payload.screen_width),
    screen_height: sanitizeNumber(payload.screen_height),
    viewport_width: sanitizeNumber(payload.viewport_width),
    viewport_height: sanitizeNumber(payload.viewport_height),
    device_pixel_ratio: sanitizeNumber(payload.device_pixel_ratio),
    timezone_offset: sanitizeNumber(payload.timezone_offset),
    consent_version: sanitizeNumber(payload.consent_version),
    consent_source: sanitizeText(payload.consent_source || '', 40),
    consent_region: sanitizeText(payload.consent_region || '', 40),
    consent_timestamp: sanitizeNumber(payload.consent_timestamp),
    service: sanitizeText(payload.service || '', 120),
    service_slug: sanitizeText(payload.service_slug || '', 120),
    form_id: sanitizeText(payload.form_id || '', 120),
    form_step: sanitizeText(payload.form_step || '', 120),
    form_field: sanitizeText(payload.form_field || '', 120),
    engagement_type: sanitizeText(payload.engagement_type || '', 120),
    engagement_seconds: sanitizeNumber(payload.engagement_seconds),
    scroll_depth: sanitizeNumber(payload.scroll_depth),
    contact_channel: sanitizeText(payload.contact_channel || '', 80),
    placement: sanitizeText(payload.placement || '', 120),
    content_name: sanitizeText(payload.content_name || '', 200),
    content_category: sanitizeText(payload.content_category || '', 120),
    content_type: sanitizeText(payload.content_type || '', 80),
    content_ids: sanitizeTextArray(payload.content_ids, 20, 120),
    value: sanitizeNumber(payload.value),
    currency: sanitizeText(payload.currency || '', 8).toUpperCase(),
    order_id: sanitizeText(payload.order_id || '', 128),
    contents: sanitizeContents(payload.contents),
    num_items: sanitizeNumber(payload.num_items) ?? (Array.isArray(payload.contents) ? payload.contents.length : undefined),
    search_string: sanitizeText(payload.search_string || '', 500),
    predicted_ltv: sanitizeNumber(payload.predicted_ltv),
    status: sanitizeText(payload.status || '', 80),
    lead_id: sanitizeText(payload.lead_id || '', 128),
  };
}

function getMetaEventDiagnosticsContext(payload: MetaEventPayload) {
  return {
    form_id: payload.form_id,
    contact_method: payload.contact_channel,
    lead_source_page: payload.page_path,
  };
}

/**
 * Событие, прошедшее проверку: имя и идентификатор точно есть.
 *
 * Обработчик отвечает 400, если их нет, но через границу функции TypeScript
 * этого не видит — отсюда отдельный тип и предикат ниже.
 */
type SendableMetaEvent = MetaEventPayload & { event_name: MetaEventName; event_id: string };

function isSendableMetaEvent(payload: MetaEventPayload): payload is SendableMetaEvent {
  return Boolean(payload.event_name && payload.event_id);
}

async function sendMetaEvent(
  payload: SendableMetaEvent,
  env: Env,
  request: Request,
  eventSourceUrl: string,
): Promise<void> {
  const token = env.META_CAPI_ACCESS_TOKEN;
  const pixelId = env.VITE_META_PIXEL_ID || '926332213606723';
  const apiVersion = env.META_CAPI_API_VERSION || 'v25.0';

  if (!token || !pixelId) {
    console.warn('[Meta CAPI] Missing token or pixel ID, skipping extra event');
    await recordMetaDiagnostics(env, {
      event_name: payload.event_name, event_id: payload.event_id, event_time: payload.event_time, status: 'skipped',
      error_message: 'missing_token_or_pixel_id', page_path: payload.page_path, page_url: payload.page_url, event_source_url: eventSourceUrl, page_path_normalized: normalizePagePath(payload.page_path), service: payload.service, ...getMetaEventDiagnosticsContext(payload),
      has_fbp: Boolean(payload.fbp), has_fbc: Boolean(payload.fbc), has_external_id: Boolean(payload.external_id),
      has_email: isSha256Hex(payload.em), has_phone: isSha256Hex(payload.ph),
      has_fbclid: Boolean(payload.fbclid), marketing_consent: payload.marketing_consent, consent_version: payload.consent_version,
      consent_source: payload.consent_source, consent_region: payload.consent_region, consent_timestamp: payload.consent_timestamp,
    });
    return;
  }

  const eventTime = resolveEventTime(payload.event_time);
  if (await wasMetaEventAlreadySent(env, payload.event_name, payload.event_id)) {
    await recordMetaDiagnostics(env, { event_name: payload.event_name, event_id: payload.event_id, event_time: eventTime, status: 'skipped', error_message: 'duplicate_event_id', page_path: payload.page_path, page_url: payload.page_url, event_source_url: eventSourceUrl, page_path_normalized: normalizePagePath(payload.page_path), service: payload.service, ...getMetaEventDiagnosticsContext(payload), marketing_consent: payload.marketing_consent });
    return;
  }
  const clientIp = request.headers.get('CF-Connecting-IP') || request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || '';
  const userAgent = request.headers.get('User-Agent') || '';
  const metaCookies = getMetaCookies(request);
  const fbp = payload.fbp || metaCookies.fbp;
  const fbc = payload.fbc || metaCookies.fbc || createFbcFromFbclid(payload.fbclid, eventTime) || createFbcFromPageUrl(eventSourceUrl, eventTime);
  const ctx = extractRequestContext(request, eventSourceUrl);

  const externalIdSeed = buildExternalIdSeed(payload, fbp);
  const [hashedExternalId, hashedCountry, hashedCity, hashedRegion, hashedZip, hashedDobd, hashedDobm, hashedDoby, hashedGe, madid] = await Promise.all([
    externalIdSeed ? sha256Normalized(normalizeTextForMeta(externalIdSeed)) : undefined,
    ctx.country ? sha256Normalized(normalizeLocationForMeta(ctx.country)) : undefined,
    ctx.city ? sha256Normalized(normalizeLocationForMeta(ctx.city)) : undefined,
    (ctx.regionCode || ctx.region) ? sha256Normalized(normalizeLocationForMeta(ctx.regionCode || ctx.region || '')) : undefined,
    payload.zp ? sha256Normalized(normalizeLocationForMeta(payload.zp)) : undefined,
    payload.dobd ? sha256Normalized(payload.dobd) : undefined,
    payload.dobm ? sha256Normalized(payload.dobm) : undefined,
    payload.doby ? sha256Normalized(payload.doby) : undefined,
    payload.ge ? sha256Normalized(payload.ge) : undefined,
    normalizeMadidForMeta(payload.madid),
  ]);

  const event = {
    event_name: payload.event_name,
    event_time: eventTime,
    action_source: 'website',
    event_id: payload.event_id || undefined,
    user_data: {
      client_ip_address: clientIp,
      client_user_agent: userAgent,
      fbp: fbp || undefined,
      fbc: fbc || undefined,
      external_id: hashedExternalId ? [hashedExternalId] : undefined,
      em: isSha256Hex(payload.em) ? [payload.em!.toLowerCase()] : undefined,
      ph: isSha256Hex(payload.ph) ? [payload.ph!.toLowerCase()] : undefined,
      fn: isSha256Hex(payload.fn) ? [payload.fn!.toLowerCase()] : undefined,
      ln: isSha256Hex(payload.ln) ? [payload.ln!.toLowerCase()] : undefined,
      country: hashedCountry ? [hashedCountry] : undefined,
      ct: hashedCity ? [hashedCity] : undefined,
      st: hashedRegion ? [hashedRegion] : undefined,
      zp: hashedZip ? [hashedZip] : undefined,
      dobd: hashedDobd ? [hashedDobd] : undefined,
      dobm: hashedDobm ? [hashedDobm] : undefined,
      doby: hashedDoby ? [hashedDoby] : undefined,
      ge: hashedGe ? [hashedGe] : undefined,
      madid: madid ? [madid] : undefined,
    },
    opt_out: payload.marketing_consent === false,
    referrer_url: sanitizeUrlForMeta(payload.referrer),
    custom_data: {
      service: payload.service,
      service_slug: payload.service_slug,
      form_id: payload.form_id,
      form_step: payload.form_step,
      form_field: payload.form_field,
      engagement_type: payload.engagement_type,
      engagement_seconds: payload.engagement_seconds,
      scroll_depth: payload.scroll_depth,
      contact_channel: payload.contact_channel,
      placement: payload.placement,
      content_name: payload.content_name || payload.page_title || payload.service,
      content_category: payload.content_category,
      content_type: payload.content_type,
      content_ids: payload.content_ids,
      value: payload.value,
      currency: payload.currency || undefined,
      order_id: payload.order_id || undefined,
      contents: payload.contents,
      num_items: payload.num_items,
      search_string: payload.search_string || undefined,
      predicted_ltv: payload.predicted_ltv,
      status: payload.status || undefined,
      lead_id: payload.lead_id || undefined,
      timezone: ctx.timezone,
      language: ctx.language,
      platform: ctx.platform,
      device_type: ctx.isMobile,
      utm_source: payload.utm_source || ctx.utmSource,
      utm_medium: payload.utm_medium || ctx.utmMedium,
      utm_campaign: payload.utm_campaign || ctx.utmCampaign,
      utm_content: payload.utm_content || ctx.utmContent,
      utm_term: payload.utm_term || ctx.utmTerm,
      utm_id: payload.utm_id || ctx.utmId,
      fbclid: payload.fbclid,
      landing_page_url: sanitizeUrlForMeta(payload.landing_page_url),
      first_touch_url: sanitizeUrlForMeta(payload.first_touch_url),
      first_touch_at: payload.first_touch_at,
      last_touch_url: sanitizeUrlForMeta(payload.last_touch_url),
      last_touch_at: payload.last_touch_at,
      page_title: payload.page_title,
      page_location: sanitizeUrlForMeta(payload.page_location || payload.page_url),
      page_path: payload.page_path,
      referrer: sanitizeUrlForMeta(payload.referrer),
      browser_language: payload.browser_language,
      screen_width: payload.screen_width,
      screen_height: payload.screen_height,
      viewport_width: payload.viewport_width,
      viewport_height: payload.viewport_height,
      device_pixel_ratio: payload.device_pixel_ratio,
      timezone_offset: payload.timezone_offset,
      event_time_client: payload.event_time,
      consent_version: payload.consent_version,
      consent_source: payload.consent_source,
      consent_region: payload.consent_region,
      consent_timestamp: payload.consent_timestamp,
    },
    event_source_url: eventSourceUrl,
    ...getMetaDataProcessingOptions(env),
  };

  const body = JSON.stringify({
    data: [event],
  });

  // В outbox кладём готовое тело запроса к Graph API: при сбое обработчик
  // очереди (processMetaOutbox) дошлёт его без контекста исходного запроса.
  const outboxId = `me:${payload.event_name}:${payload.event_id}`;
  const queued = await enqueueMetaEvent(env, { id: outboxId, event_name: payload.event_name || 'ViewContent', event_id: payload.event_id || outboxId, payload_json: body, retryDeadLetter: false });
  if (!queued.inserted && queued.state && ['sent', 'pending', 'retry', 'sending', 'dead_letter'].includes(queued.state.status)) {
    if (queued.state.status === 'sent') {
      await recordMetaDiagnostics(env, { event_name: payload.event_name, event_id: payload.event_id, event_time: eventTime, status: 'skipped', error_message: 'duplicate_event_id', page_path: payload.page_path, page_url: payload.page_url, event_source_url: eventSourceUrl, page_path_normalized: normalizePagePath(payload.page_path), service: payload.service, ...getMetaEventDiagnosticsContext(payload), marketing_consent: payload.marketing_consent });
    }
    return;
  }

  try {
    const response = await postMetaEvents(env, { apiVersion, pixelId, token, body });

    if (!response.ok) {
      const rawErrorText = await response.text();
      const errorReceipt = parseMetaApiReceipt(rawErrorText);
      const retryable = isRetryableMetaResponse(response.status, errorReceipt);
      const safeErrorText = redactSensitiveText(rawErrorText);
      const outboxMessage = `HTTP ${response.status}: ${safeErrorText.slice(0, 300)}`;
      if (retryable) {
        await markOutboxRetry(env, outboxId, 1, Math.floor(Date.now() / 1000) + getOutboxRetryDelaySeconds(1), outboxMessage);
      } else {
        await markOutboxDeadLetter(env, outboxId, 1, outboxMessage);
      }
      await recordMetaDiagnostics(env, { event_name: payload.event_name, event_id: payload.event_id, event_time: eventTime, status: 'failed', error_code: response.status, error_message: safeErrorText, page_path: payload.page_path, page_url: eventSourceUrl, event_source_url: eventSourceUrl, page_path_normalized: normalizePagePath(payload.page_path), service: payload.service, ...getMetaEventDiagnosticsContext(payload), has_fbp: Boolean(fbp), has_fbc: Boolean(fbc), has_external_id: Boolean(hashedExternalId), has_email: isSha256Hex(payload.em), has_phone: isSha256Hex(payload.ph), has_fbclid: Boolean(payload.fbclid), has_utm: hasAnyUtm(payload, ctx), marketing_consent: payload.marketing_consent, consent_version: payload.consent_version, consent_source: payload.consent_source, consent_region: payload.consent_region, consent_timestamp: payload.consent_timestamp });
      console.error(`[Meta CAPI] ${payload.event_name} event failed with HTTP ${response.status}: ${safeErrorText}`);
    } else {
      const result = await response.json().catch(() => null) as MetaApiReceipt | null;
      if (!isConfirmedMetaReceipt(result)) {
        const message = redactSensitiveText(`Meta 2xx without events_received confirmation: ${JSON.stringify(result).slice(0, 300)}`);
        await markOutboxRetry(env, outboxId, 1, Math.floor(Date.now() / 1000) + getOutboxRetryDelaySeconds(1), message);
        await recordMetaDiagnostics(env, { event_name: payload.event_name, event_id: payload.event_id, event_time: eventTime, status: 'failed', error_message: message, events_received: result?.events_received, fbtrace_id: result?.fbtrace_id, page_path: payload.page_path, page_url: eventSourceUrl, event_source_url: eventSourceUrl, page_path_normalized: normalizePagePath(payload.page_path), service: payload.service, ...getMetaEventDiagnosticsContext(payload), has_fbp: Boolean(fbp), has_fbc: Boolean(fbc), has_external_id: Boolean(hashedExternalId), has_email: isSha256Hex(payload.em), has_phone: isSha256Hex(payload.ph), has_fbclid: Boolean(payload.fbclid), has_utm: hasAnyUtm(payload, ctx), marketing_consent: payload.marketing_consent, consent_version: payload.consent_version, consent_source: payload.consent_source, consent_region: payload.consent_region, consent_timestamp: payload.consent_timestamp });
        console.error(`[Meta CAPI] ${payload.event_name} returned no delivery confirmation`);
      } else {
        const outboxPersisted = await markOutboxSent(env, outboxId);
        await markMetaEventSent(env, payload.event_name, payload.event_id, { d1Persisted: outboxPersisted });
        await recordMetaDiagnostics(env, { event_name: payload.event_name, event_id: payload.event_id, event_time: eventTime, status: 'sent', events_received: result?.events_received, fbtrace_id: result?.fbtrace_id, page_path: payload.page_path, page_url: eventSourceUrl, event_source_url: eventSourceUrl, page_path_normalized: normalizePagePath(payload.page_path), service: payload.service, ...getMetaEventDiagnosticsContext(payload), has_fbp: Boolean(fbp), has_fbc: Boolean(fbc), has_external_id: Boolean(hashedExternalId), has_email: isSha256Hex(payload.em), has_phone: isSha256Hex(payload.ph), has_fbclid: Boolean(payload.fbclid), has_utm: hasAnyUtm(payload, ctx), marketing_consent: payload.marketing_consent, consent_version: payload.consent_version, consent_source: payload.consent_source, consent_region: payload.consent_region, consent_timestamp: payload.consent_timestamp });
        console.log(`[Meta CAPI] ${payload.event_name} server event sent successfully`, {
          fbtrace_id: result?.fbtrace_id,
          events_received: result?.events_received,
        });
      }
    }
  } catch (error) {
    const message = redactSensitiveText(error instanceof Error ? error.message : String(error));
    await markOutboxRetry(env, outboxId, 1, Math.floor(Date.now() / 1000) + getOutboxRetryDelaySeconds(1), message);
    await recordMetaDiagnostics(env, { event_name: payload.event_name, event_id: payload.event_id, event_time: eventTime, status: 'failed', error_message: message, page_path: payload.page_path, page_url: eventSourceUrl, event_source_url: eventSourceUrl, page_path_normalized: normalizePagePath(payload.page_path), service: payload.service, ...getMetaEventDiagnosticsContext(payload), has_fbp: Boolean(fbp), has_fbc: Boolean(fbc), has_external_id: Boolean(hashedExternalId), has_email: isSha256Hex(payload.em), has_phone: isSha256Hex(payload.ph), has_fbclid: Boolean(payload.fbclid), has_utm: hasAnyUtm(payload, ctx), marketing_consent: payload.marketing_consent, consent_version: payload.consent_version, consent_source: payload.consent_source, consent_region: payload.consent_region, consent_timestamp: payload.consent_timestamp });
    console.error(`[Meta CAPI] Error sending ${payload.event_name} event:`, message);
  }
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  if (!isTrustedTrackingRequest(request, env)) {
    return json(
      { success: false, error: 'untrusted_request_origin' },
      { status: 403, headers: { 'Cache-Control': CACHE_CONTROL.noStore } },
    );
  }
  const rateLimited = await enforceRateLimit(request, 'meta_event');
  if (rateLimited) return rateLimited;

  const bodyResult = await readRequestText(request, MAX_META_EVENT_BODY_BYTES);
  if (bodyResult.ok === false) {
    return json({ success: false, error: bodyResult.error }, { status: 413, headers: { 'Cache-Control': CACHE_CONTROL.noStore } });
  }
  const rawBody = bodyResult.text;
  const signatureMode = getTrackingSignatureMode(env);
  const signature = signatureMode === 'off' ? undefined : await verifyTrackingSignature(request, env, rawBody);
  waitUntil(recordTrackingSignatureAudit(env, { endpoint: 'meta-event', mode: signatureMode, verification: signature }));
  if (shouldRejectBySignature(signatureMode, signature)) {
    return json(
      { success: false, error: signature?.ok === false ? signature.reason : 'signature_not_verified' },
      { status: 403, headers: { 'Cache-Control': CACHE_CONTROL.noStore } },
    );
  }

  let parsedBody: MetaEventPayload;
  try {
    parsedBody = JSON.parse(rawBody || '{}') as MetaEventPayload;
  } catch {
    return json(
      { success: false, error: 'invalid_json' },
      { status: 400, headers: { 'Cache-Control': CACHE_CONTROL.noStore } },
    );
  }
  const payload = normalizeMetaEventPayload(parsedBody);

  if (!isSendableMetaEvent(payload)) {
    return json(
      { success: false, error: 'event_name and event_id are required' },
      { status: 400, headers: { 'Cache-Control': CACHE_CONTROL.noStore } },
    );
  }

  // `page_url` и `page_location` уже прошли очистку в normalizeMetaEventPayload,
  // а `Referer` приходит прямо от браузера: очистка обязательна до любых веток
  // (включая отказ от маркетингового согласия), чтобы токены/почта из query
  // не утекли в диагностику.
  const eventSourceUrl = payload.page_url
    || payload.page_location
    || sanitizeUrlQueryParams(request.headers.get('Referer') || undefined)
    || request.url;

  if (!payload.marketing_consent) {
    waitUntil(recordMetaDiagnostics(env, { event_name: payload.event_name, event_id: payload.event_id, event_time: payload.event_time, status: 'skipped', error_message: 'marketing_consent_not_granted', page_path: payload.page_path, page_url: payload.page_url, event_source_url: eventSourceUrl, page_path_normalized: normalizePagePath(payload.page_path), service: payload.service, ...getMetaEventDiagnosticsContext(payload), marketing_consent: false, consent_version: payload.consent_version, consent_source: payload.consent_source, consent_region: payload.consent_region, consent_timestamp: payload.consent_timestamp }));
    return json(
      { success: true, skipped: true, reason: 'marketing_consent_not_granted' },
      { headers: { 'Cache-Control': CACHE_CONTROL.noStore } },
    );
  }

  // Запись в outbox и отметки sent/retry делает сам sendMetaEvent:
  // раньше событие помечалось «отправленным» даже при ошибке Meta.
  waitUntil(sendMetaEvent(payload, env, request, eventSourceUrl));

  return json(
    { success: true },
    { headers: { 'Cache-Control': CACHE_CONTROL.noStore } },
  );
};
