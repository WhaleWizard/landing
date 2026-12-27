import DOMPurify from 'dompurify';

const SAFE_IFRAME_HOSTS = new Set([
  'www.youtube.com',
  'youtube.com',
  'www.youtube-nocookie.com',
  'youtube-nocookie.com',
  'player.vimeo.com',
]);

const CONFIG = {
  ALLOWED_TAGS: [
    'p', 'br', 'hr',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'ul', 'ol', 'li', 'strong', 'em', 'b', 'i',
    'blockquote', 'pre', 'code',
    'a', 'img', 'figure', 'figcaption',
    'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'colgroup', 'col',
    'details', 'summary', 'aside', 'section', 'div', 'span',
    'video', 'source', 'iframe',
    'svg', 'defs', 'linearGradient', 'stop', 'path',
  ],
  ALLOWED_ATTR: [
    'href', 'src', 'alt', 'title', 'target', 'rel', 'class', 'style', 'loading', 'decoding', 'fetchpriority',
    'width', 'height', 'data-ww-block', 'data-ww-tone',
    'id', 'role', 'aria-label',
    'colspan', 'rowspan', 'scope',
    'srcset', 'sizes',
    'type', 'controls', 'autoplay', 'loop', 'muted', 'playsinline', 'poster', 'preload',
    'allow', 'allowfullscreen', 'frameborder', 'sandbox', 'referrerpolicy',
    'viewBox', 'preserveAspectRatio', 'd', 'fill', 'stroke', 'stroke-width',
    'stroke-linecap', 'x1', 'x2', 'y1', 'y2', 'offset', 'stop-color',
  ],
  ALLOWED_URI_REGEXP: /^(?:(?:https?):\/\/|data:image\/(?:png|jpe?g|webp|gif|avif);base64,|\/(?![/\\])|#)/i,
  /**
   * Все остальные разрешённые атрибуты — не ссылки, и проверять их адресной
   * регуляркой нельзя.
   *
   * DOMPurify отбрасывает атрибут, если его значение не прошло
   * ALLOWED_URI_REGEXP и сам атрибут не числится «неадресным». Своя строгая
   * регулярка выше требует https://, data:image или ведущую косую черту —
   * поэтому width="640", colspan="2", loading="lazy", d="M0 0" и ещё три
   * десятка атрибутов молча вырезались, хотя стоят в списке разрешённых.
   *
   * Список выводится из ALLOWED_ATTR, а не пишется руками: иначе новый атрибут
   * добавили бы в один список и забыли про второй — и он снова оказался бы
   * мёртвым без единой ошибки.
   */
  ADD_URI_SAFE_ATTR: [] as string[],
};

// Ссылочные атрибуты остаются под проверкой адреса, остальные — нет.
const URL_BEARING_ATTR = new Set(['href', 'src', 'srcset', 'poster']);
CONFIG.ADD_URI_SAFE_ATTR = CONFIG.ALLOWED_ATTR.filter((attr) => !URL_BEARING_ATTR.has(attr));

const CLOBBERED_DOM_IDS = new Set([
  'window', 'self', 'top', 'parent', 'frames', 'opener', 'document',
  'location', 'navigator', 'history', 'screen', 'localstorage', 'sessionstorage',
  'indexeddb', 'crypto', 'fetch', 'eval', 'cookie', 'domain', 'referrer', 'url',
  'body', 'head', 'title', 'forms', 'images', 'links', 'scripts', 'stylesheets',
  'anchors', 'all', 'getelementbyid', 'queryselector', 'queryselectorall',
  'attributes', 'children', 'childnodes', 'parentnode', 'innerhtml', 'outerhtml',
  'style', 'dataset', 'name', 'constructor', '__proto__', 'prototype', 'tostring', 'valueof',
]);

const SAFE_CSS_PROPERTIES = new Set([
  'align-items', 'aspect-ratio', 'backdrop-filter', '-webkit-backdrop-filter',
  'background', 'background-color', 'border', 'border-bottom', 'border-collapse',
  'border-color', 'border-left', 'border-radius', 'border-right', 'border-spacing',
  'border-style', 'border-top', 'border-width', 'bottom', 'box-shadow', 'box-sizing',
  'color', 'display', 'flex', 'flex-direction', 'flex-wrap', 'font-size',
  'font-style', 'font-weight', 'gap', 'grid-template-columns', 'height', 'inset',
  'justify-content', 'left', 'letter-spacing', 'line-height', 'list-style',
  'list-style-type', 'margin', 'margin-bottom', 'margin-left', 'margin-right',
  'margin-top', 'max-height', 'max-width', 'min-height', 'min-width',
  'object-fit', 'object-position', 'opacity', 'overflow', 'overflow-x',
  'overflow-y', 'padding', 'padding-bottom', 'padding-left', 'padding-right',
  'padding-top', 'position', 'right', 'text-align', 'text-decoration',
  'text-transform', 'top', 'transform', 'transition', 'vertical-align',
  'white-space', 'width', 'word-break',
]);

const UNSAFE_CSS_VALUE = /\/\*|\*\/|\\|[<>{}]|@(?:import|charset|font-face|keyframes|media|supports)|url\s*\(|image-set\s*\(|expression\s*\(|javascript:|vbscript:|progid:|behavior\s*:|-moz-binding/i;

function isSafeElementId(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 80) return false;
  if (!/^[a-zA-Z0-9\u0400-\u04FF][a-zA-Z0-9\u0400-\u04FF_:-]*$/.test(trimmed)) return false;
  const lower = trimmed.toLowerCase();
  if (CLOBBERED_DOM_IDS.has(lower)) return false;
  if (lower === 'root' || lower.startsWith('ww-') || lower.startsWith('ld-')) return false;
  return true;
}

function sanitizeInlineStyle(value: string): string {
  const safeDeclarations: string[] = [];
  for (const part of value.split(';')) {
    const colon = part.indexOf(':');
    if (colon <= 0) continue;
    const prop = part.slice(0, colon).trim().toLowerCase();
    const rawVal = part.slice(colon + 1).trim();
    if (!SAFE_CSS_PROPERTIES.has(prop) || !rawVal || UNSAFE_CSS_VALUE.test(rawVal)) continue;
    if (prop === 'position' && !/^(?:static|relative|absolute)$/i.test(rawVal)) continue;
    safeDeclarations.push(`${prop}:${rawVal}`);
  }
  return safeDeclarations.join(';');
}

function isAllowedUri(value: string): boolean {
  const normalized = value.replace(/[\u0000-\u0020\u00A0\u1680\u180E\u2000-\u2029\u205F\u3000]/g, '').trim();
  if (!normalized) return false;
  if (/^data:/i.test(normalized)) {
    return /^data:image\/(?:png|jpe?g|webp|gif|avif);base64,[a-z0-9+/=]+$/i.test(normalized);
  }
  return /^(?:(?:https?):\/\/|\/(?![/\\])|#)/i.test(normalized);
}

function isAllowedSrcSet(value: string): boolean {
  const candidates = value.split(',').map((part) => part.trim()).filter(Boolean);
  if (candidates.length === 0) return false;
  return candidates.every((candidate) => isAllowedUri(candidate.split(/\s+/)[0] || ''));
}

function isSafeIframeSrc(src: string): boolean {
  try {
    const url = new URL(src);
    return url.protocol === 'https:' && SAFE_IFRAME_HOSTS.has(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

type Purifier = typeof DOMPurify;

const STATIC_ROUTE_SLUGS = new Set([
  'meta-ads', 'meta-apps', 'online-schools', 'reels', 'google-ads', 'consult',
  'blog', 'cases', 'about', 'faq', 'marketing-glossary',
  'calculator', 'roi-calculator', 'privacy-policy', 'offer', 'cookie-policy',
]);

function normalizeInternalStaticHref(href: string): string {
  const match = href.match(/^(https?:\/\/(?:www\.)?whalewzrd\.com)?\/([a-z0-9-]+)([?#].*)?$/i);
  if (!match) return href;
  const [, origin = '', slug, suffix = ''] = match;
  if (!STATIC_ROUTE_SLUGS.has(slug.toLowerCase())) return href;
  const normalizedOrigin = origin ? 'https://www.whalewzrd.com' : '';
  return `${normalizedOrigin}/${slug.toLowerCase()}/${suffix}`;
}

function withHooks(instance: Purifier): Purifier {
  instance.addHook('uponSanitizeElement', (node, data) => {
    if (data.tagName === 'iframe') {
      const element = node as Element;
      const src = element.getAttribute('src') || '';
      if (!isSafeIframeSrc(src)) {
        element.remove();
      }
    }
  });

  instance.addHook('uponSanitizeAttribute', (_node, data) => {
    const attrName = String(data.attrName || '').toLowerCase();
    const attrValue = String(data.attrValue || '');

    if (attrName === 'id' || attrName === 'name') {
      if (!isSafeElementId(attrValue)) data.keepAttr = false;
      return;
    }

    if (attrName === 'style') {
      const cleanStyle = sanitizeInlineStyle(attrValue);
      if (!cleanStyle) data.keepAttr = false;
      else data.attrValue = cleanStyle;
      return;
    }

    if (attrName === 'fill' || attrName === 'stroke' || attrName === 'stop-color') {
      const trimmed = attrValue.replace(/[\u0000-\u001F\u007F]/g, '').trim();
      const localRef = attrName !== 'stop-color' ? trimmed.match(/^url\(\s*(['"]?)#([^)'"\s]+)\1\s*\)$/i) : null;
      const safePaint = Boolean(trimmed) && trimmed.length <= 120 && (
        localRef ? isSafeElementId(localRef[2] || '') : !UNSAFE_CSS_VALUE.test(trimmed)
      );
      if (!safePaint) data.keepAttr = false;
      return;
    }

    if (attrName === 'srcset') {
      if (!isAllowedSrcSet(attrValue)) data.keepAttr = false;
      return;
    }

    if (attrName === 'href' || attrName === 'src' || attrName === 'poster') {
      if (!isAllowedUri(attrValue)) data.keepAttr = false;
    }
  });

  instance.addHook('afterSanitizeAttributes', (node) => {
    if (node.nodeName?.toLowerCase() === 'a') {
      const element = node as Element;
      const rawHref = element.getAttribute('href') || '';
      const href = normalizeInternalStaticHref(rawHref);
      if (href && href !== rawHref) element.setAttribute('href', href);
      const target = element.getAttribute('target') || '';
      if (target === '_blank' || /^https?:\/\//i.test(href)) {
        element.setAttribute('rel', 'noopener noreferrer');
      }
    }

    if (node.nodeName?.toLowerCase() === 'iframe') {
      const element = node as Element;
      const src = element.getAttribute('src') || '';
      if (isSafeIframeSrc(src)) {
        element.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation');
        element.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
      }
    }
  });

  return instance;
}

/**
 * В браузере DOMPurify привязан к window при импорте. На сборке (Node) окна
 * нет: `isSupported` там false, а `sanitize` в этом состоянии возвращает
 * строку как есть — молча, без единой ошибки (так уже не работала серверная
 * очистка поверх linkedom). Поэтому без окна санитайзер не молчит, а падает,
 * а серверный рендер страницы статьи (`scripts/ssr-entry.tsx`) привязывает
 * окно jsdom через `bindSanitizerWindow`, не трогая глобальный `window`:
 * по нему код различает сервер и браузер.
 */
let purifier: Purifier | null = DOMPurify.isSupported ? withHooks(DOMPurify) : null;

export function bindSanitizerWindow(windowLike: Parameters<Purifier>[0]): void {
  const instance = DOMPurify(windowLike);
  if (!instance.isSupported) {
    throw new Error('sanitizeHtml: переданное окно не подходит DOMPurify — очистка статей невозможна');
  }
  purifier = withHooks(instance);
}

function requirePurifier(): Purifier {
  if (purifier) return purifier;
  // Модуль dompurify мог быть загружен раньше, чем появилось окно (в тестах
  // его делит серверный и клиентский бандл): тогда экземпляр по умолчанию
  // «не поддерживается», хотя окно уже есть. Привязываемся к нему сами.
  if (typeof window !== 'undefined') {
    const instance = DOMPurify(window);
    if (instance.isSupported) {
      purifier = withHooks(instance);
      return purifier;
    }
  }
  throw new Error('sanitizeHtml: нет DOM для очистки HTML — на сборке сначала bindSanitizerWindow(jsdom.window)');
}

export function sanitizeHtml(input: string): string {
  return requirePurifier().sanitize(input, CONFIG) as string;
}

/**
 * Та же очистка, но результат отдаётся деревом, а не строкой.
 *
 * Странице статьи нужно дописать якоря заголовкам и подменить картинки, а
 * потом снова прогнать разметку через санитайзер. Раньше между двумя
 * проходами стоял ещё один полный разбор строки через DOMParser — на
 * телефоне открытие статьи стоило лишних десятков миллисекунд главного
 * потока. Дерево из первого прохода можно править напрямую.
 */
export function sanitizeHtmlToBody(input: string): HTMLElement {
  return requirePurifier().sanitize(input, { ...CONFIG, RETURN_DOM: true }) as HTMLElement;
}
