import { safeTrackingUrl } from '../../shared/tracking-url';

export function sanitizeUrlQueryParams(rawUrl: string | undefined): string | undefined {
  return safeTrackingUrl(rawUrl);
}

export function sanitizeTrackingReferrer(rawUrl: string | undefined): string | undefined {
  return safeTrackingUrl(rawUrl, 'referrer');
}
