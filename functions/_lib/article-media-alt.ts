import type { Article, Env } from './types';
import { isSafeUploadKey } from './media-folders';

const DEFAULT_MEDIA_ORIGIN = 'https://pub-0c68f065a6a3442c97a55535ba03e377.r2.dev';

export function articleMediaKey(src: string | null, pageUrl: string, host?: string): string | null {
  if (!src) return null;
  try {
    const url = new URL(src, pageUrl);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    const site = new URL(pageUrl);
    const media = new URL(host || DEFAULT_MEDIA_ORIGIN);
    const prefix = media.pathname.replace(/\/*$/, '/') || '/';
    const key = url.origin === site.origin && url.pathname.startsWith('/api/media/')
      ? url.pathname.slice('/api/media/'.length)
      : url.origin === media.origin && url.pathname.startsWith(prefix)
        ? url.pathname.slice(prefix.length) : '';
    const decoded = decodeURIComponent(key);
    return isSafeUploadKey(decoded) ? decoded : null;
  } catch { return null; }
}

export async function withManagedArticleAlt(env: Env, article: Article, pageUrl: string): Promise<{
  article: Article; dynamic: boolean;
}> {
  if (!env.DB || !/<img\b/i.test(article.content) || typeof HTMLRewriter === 'undefined') return { article, dynamic: false };
  const keys = new Set<string>();
  const keyFor = (el: HTMLRewriterElement) => el.getAttribute('alt') !== null
    || el.getAttribute('role') === 'presentation' || el.getAttribute('aria-hidden') === 'true'
    ? null : articleMediaKey(el.getAttribute('src'), pageUrl, env.R2_PUBLIC_HOST);
  try {
    // Parse real elements; strings within comments/scripts or data-src are not sources.
    await new HTMLRewriter().on('img', { element(el) { const key = keyFor(el); if (key) keys.add(key); } })
      .transform(new Response(article.content)).text();
    if (!keys.size) return { article, dynamic: false };
    const result = await env.DB.prepare("SELECT object_key,alt FROM media_alt WHERE object_key IN (SELECT value FROM json_each(?)) AND alt != ''")
      .bind(JSON.stringify([...keys])).all<{object_key:string;alt:string}>();
    const byKey = new Map((result.results || []).map(row => [row.object_key, row.alt]));
    if (!byKey.size) return { article, dynamic: true };
    const content = await new HTMLRewriter().on('img', { element(el) {
      const key = keyFor(el); const alt = key ? byKey.get(key) : null;
      if (alt) el.setAttribute('alt', alt);
    } }).transform(new Response(article.content)).text();
    return { article: { ...article, content }, dynamic: true };
  } catch { return { article, dynamic: true }; } // Optional metadata, not a 5xx.
}
