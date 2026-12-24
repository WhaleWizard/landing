// Only campaign attribution belongs in tracking URLs. Never retain login info,
// arbitrary query strings, fragments, contact values, or external referral paths.
const ATTRIBUTION_KEYS = /^(utm_(source|medium|campaign|content|term|id)|gclid|fbclid|yclid|wbraid|gbraid)$/i;

export function safeAttributionValue(key: string, value: unknown): string | undefined {
  if (!ATTRIBUTION_KEYS.test(key) || typeof value !== 'string') return undefined;
  const v = value.trim();
  if (!v || v.length > 250 || /[@?#&=\\/]/u.test(v) || Array.from(v).some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127) || /%[0-9a-f]{2}/i.test(v)) return undefined;
  if (/^\+?[\d\s().-]{9,20}$/.test(v) && !/^(utm_id|fbclid|gclid|yclid)$/i.test(key)) return undefined;
  return v;
}

export function safeTrackingUrl(raw: unknown, kind: 'page' | 'referrer' = 'page'): string | undefined {
  if (typeof raw !== 'string' || !raw) return undefined;
  try {
    const url = new URL(raw);
    if (kind === 'referrer' && url.protocol === 'android-app:' && url.hostname === 'com.google.android.googlequicksearchbox') return 'android-app://com.google.android.googlequicksearchbox/';
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
    if (kind === 'referrer') {
      // Avoid counting Google Maps/News as search without retaining private path content.
      if (/^(?:www\.)?google\.(?:com|[a-z]{2}|(?:com|co)\.[a-z]{2})$/i.test(url.hostname)) {
        return url.origin + (['/', '/search', '/url'].includes(url.pathname) ? url.pathname : '/other');
      }
      return url.origin + '/';
    }
    const clean = new URL(url.origin);
    const decoded = decodeURIComponent(url.pathname);
    clean.pathname = /[@?#]|%[0-9a-f]{2}|(?:^|\/)\+?\d[\d() .-]{7,}\d(?:\/|$)/i.test(decoded) ? '/' : url.pathname;
    for (const [key, value] of url.searchParams) {
      const safe = safeAttributionValue(key, value);
      if (safe) clean.searchParams.set(key.toLowerCase(), safe);
    }
    return clean.href;
  } catch {
    return undefined;
  }
}

// Unlike a URL sent for attribution, a tracking path never contains query,
// fragment or a user-controlled host. Only fixed non-path source labels survive.
export function safeTrackingPath(value: unknown, allowSourceLabel = false): string | undefined {
  if (typeof value !== 'string') return undefined;
  const raw = value.trim();
  if (allowSourceLabel && /^(?:home|contact|landing|calculator|service|blog|cases|footer)$/i.test(raw)) return raw;
  if (raw.length > 2048 || (!raw.startsWith('/') && !/^https?:\/\//i.test(raw)) || raw.startsWith('//') || raw.includes('\\')) return undefined;
  try {
    const clean = safeTrackingUrl(new URL(raw, 'https://local.invalid').href);
    return clean ? new URL(clean).pathname : undefined;
  } catch { return undefined; }
}
