import { normalizeFormState, renderPageLockResponse } from './_lib/page-lock-page';
import { createFormStamp, resolvePreviewAccess } from './_lib/page-lock-preview';
import {
  findPageLock,
  normalizePagePath,
  readPageLockSnapshot,
  readSubscriberFields,
  serializeLockPaths,
  type PageLockSnapshot,
} from './_lib/page-locks';
import type { Env } from './_lib/types';
import { staticPageCacheKey } from './_lib/static-page-cache-key';
import { isBotRequest } from './_lib/seo';
import { CHUNK_RECOVERY_QUERY, isRecentChunkRecovery } from '../shared/chunk-recovery';

import { serviceRedirect } from '../shared/service-redirects.mjs';

const CANONICAL_HOST = 'www.whalewzrd.com';
const LEGACY_HOSTS = new Set(['whalewzrd.com']);

/**
 * Канал для сообщений о найденных уязвимостях (RFC 9116).
 *
 * Без этого файла адрес отдавал разметку главной страницы: исследователю
 * некуда написать, а мониторинг считает несуществующий путь живым.
 */
const SECURITY_TXT_PATH = '/.well-known/security.txt';

function renderSecurityTxt(): Response {
  const expires = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const body = [
    'Contact: mailto:white@whalewzrd.com',
    'Contact: https://t.me/white_rsh',
    `Expires: ${expires}`,
    'Preferred-Languages: ru, en',
    'Canonical: https://www.whalewzrd.com/.well-known/security.txt',
    '',
  ].join('\n');

  return new Response(body, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=86400',
    },
  });
}

const IS_DEV = false;

/** Как отработала форма на заглушке: ?ww=ok, ?ww=email и так далее. */
const LOCK_STATE_QUERY = 'ww';

function buildCsp(): string {
  const directives = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    // Плеер Вебвизора и карты кликов/скроллинга Метрики загружают публичные страницы во фрейме.
    // Для `/admin` и `/api/*` в `withSecurityHeaders()` политика всё равно сжимается до `'self'`.
    "frame-ancestors 'self' https://metrika.yandex.ru https://metrika.yandex.by https://metrika.yandex.kz https://metrika.yandex.uz https://metrika.yandex.com https://metrika.yandex.com.tr https://metrica.yandex.com https://metrica.yandex.com.tr https://metrica.yandex.kz https://metrica.yandex.uz https://metrica.ya.ru https://webvisor.com https://*.webvisor.com",
    // Формы сайта уходят через fetch на собственный /api/lead и никуда больше,
    // поэтому GTM и прочие домены здесь не нужны.
    //
    // Facebook — исключение, и оно доказано консолью живого сайта: пиксель
    // отправляет событие обычным GET-пикселем, но когда параметров много и
    // адрес перестаёт помещаться в лимит длины URL, fbevents.js переключается
    // на отправку формой на https://www.facebook.com/tr/. С `form-action 'self'`
    // такие события молча блокировались — по три штуки на одну загрузку
    // главной, — и терялись именно самые богатые из них.
    //
    // На защиту это не влияет: тот же адрес уже разрешён в connect-src, то есть
    // сценарий с внедрённым скриптом отправил бы туда данные и без формы.
    // Запрет не закрывал утечку, а только ломал трекинг.
    "form-action 'self' https://www.facebook.com",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    // Тегов Google Ads (конверсия, ремаркетинг) в контейнере GTM сейчас нет.
    // Если их добавят, им нужны googleads.g.doubleclick.net и
    // www.googleadservices.com в script-src и connect-src, а td.doubleclick.net —
    // в frame-src: без них браузер молча заблокирует теги (CL-21). Заранее не
    // открываем — лишний домен в политике только расширяет поверхность атаки.
    "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com https://www.googletagmanager.com https://www.google-analytics.com https://mc.yandex.ru https://mc.yandex.com https://mc.webvisor.org https://mc.webvisor.com https://yastatic.net https://connect.facebook.net https://analytics.tiktok.com",
    "connect-src 'self' https://challenges.cloudflare.com https://www.google-analytics.com https://region1.google-analytics.com https://stats.g.doubleclick.net https://www.googletagmanager.com https://www.google.com https://mc.yandex.ru https://mc.yandex.com wss://mc.yandex.ru wss://mc.yandex.com https://mc.webvisor.org https://mc.webvisor.com wss://mc.webvisor.org wss://mc.webvisor.com https://yastatic.net https://connect.facebook.net https://www.facebook.com https://graph.facebook.com https://analytics.tiktok.com https://ipwho.is",
    // Вебвизор 2.0, карты кликов и скроллинга используют blob-воркеры и фреймы,
    // а без `child-src` / `worker-src` с `blob:` Chrome откатывается к `script-src` и режет запись.
    "child-src 'self' blob: https://mc.yandex.ru https://mc.yandex.com https://mc.webvisor.org https://mc.webvisor.com",
    "worker-src 'self' blob:",
    // Метрика ставит собственный кадр на mc.yandex.ru и без него писала в
    // консоль ошибку CSP на каждой странице: домены счётчика есть в script-src
    // и connect-src, а во frame-src их забыли. Вебвизор живёт на своих доменах,
    // поэтому они здесь тоже нужны.
    "frame-src 'self' blob: https://challenges.cloudflare.com https://www.googletagmanager.com https://www.facebook.com https://connect.facebook.net https://www.youtube.com https://www.youtube-nocookie.com https://player.vimeo.com https://mc.yandex.ru https://mc.yandex.com https://mc.webvisor.org https://mc.webvisor.com",
    "manifest-src 'self'",
    'upgrade-insecure-requests',
  ];

  if (IS_DEV) directives.push("script-src-elem 'self' 'unsafe-inline' 'unsafe-eval'");

  return directives.join('; ');
}

const STRICT_FRAME_ANCESTORS_PATHS = /^\/(?:admin|api)(?:\/|$)/;
const YANDEX_METRIKA_FRAME_HOSTS = new Set([
  'metrika.yandex.ru',
  'metrika.yandex.by',
  'metrika.yandex.kz',
  'metrika.yandex.uz',
  'metrika.yandex.com',
  'metrika.yandex.com.tr',
  'metrica.yandex.com',
  'metrica.yandex.com.tr',
  'metrica.yandex.kz',
  'metrica.yandex.uz',
  'metrica.ya.ru',
  'webvisor.com',
]);

function isYandexMetrikaReferer(referer: string | null): boolean {
  if (!referer) return false;
  try {
    const { protocol, hostname } = new URL(referer);
    if (protocol !== 'https:' && protocol !== 'http:') return false;
    const lower = hostname.toLowerCase();
    return YANDEX_METRIKA_FRAME_HOSTS.has(lower) || lower.endsWith('.webvisor.com');
  } catch {
    return false;
  }
}

/** Ответ 200 с HTML из статики Pages — то, что можно положить в кэш дата-центра. */
function isCacheableStaticPage(response: Response, request: Request, previewActive: boolean): boolean {
  if (previewActive || response.status !== 200 || request.method !== 'GET') return false;
  if (!(response.headers.get('Content-Type') || '').includes('text/html')) return false;
  // Только ответ статики Pages: у неё заголовок из public/_headers без
  // s-maxage. Всё, что отдали Functions (статьи человеку с no-store, бот-версия
  // статьи со своим s-maxage и Vary, служебные ответы), остаётся как есть.
  const cacheControl = response.headers.get('Cache-Control') || '';
  return /^public, max-age=0, must-revalidate$/i.test(cacheControl.trim()) && !response.headers.has('Vary');
}

function withSecurityHeaders(response: Response, request: Request, previewActive = false): Response {
  const headers = new Headers(response.headers);
  const url = new URL(request.url);

  // JSON служебных эндпоинтов не должен попадать в поиск как отдельная
  // страница. Закрывать их в robots.txt нельзя: тогда Googlebot не сможет
  // прочитать /api/articles при рендеринге блога и увидит пустой список.
  // Технические Pages-адреса доступны для предпросмотра.
  if (
    url.pathname.startsWith('/api/')
    || url.pathname === '/admin'
    || url.pathname.startsWith('/admin/')
    || url.hostname.endsWith('.pages.dev')
  ) {
    headers.set('X-Robots-Tag', 'noindex, nofollow');
  }

  // Страница, открытая по ссылке предпросмотра, для всех остальных закрыта.
  // Её нельзя ни отдать из общего кэша, ни пустить в индекс.
  if (previewActive) {
    headers.set('X-Robots-Tag', 'noindex, nofollow');
    headers.set('Cache-Control', 'private, no-store');
  }

  const isRestrictedFrame = STRICT_FRAME_ANCESTORS_PATHS.test(url.pathname);
  const allowEditorFrame = /^\/admin\/content-preview\/?$/.test(url.pathname);
  const denyFrame = isRestrictedFrame && !allowEditorFrame;
  // A private document download must not inherit the interactive site CSP.
  const contractDownload = /^\/api\/admin\/contract-document\/?$/.test(url.pathname);
  const csp = buildCsp();
  headers.set('X-Content-Type-Options', 'nosniff');
  if (isRestrictedFrame || !isYandexMetrikaReferer(request.headers.get('Referer'))) {
    headers.set('X-Frame-Options', denyFrame ? 'DENY' : 'SAMEORIGIN');
  } else {
    headers.delete('X-Frame-Options');
  }
  headers.set('Referrer-Policy', contractDownload ? 'no-referrer' : 'strict-origin-when-cross-origin');
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  headers.set('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  headers.set(
    'Content-Security-Policy',
    contractDownload
      ? "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; sandbox"
      : isRestrictedFrame ? csp.replace(/frame-ancestors [^;]+/, denyFrame ? "frame-ancestors 'none'" : "frame-ancestors 'self'") : csp,
  );
  headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * Запрос за страницей сайта, а не за файлом, служебным адресом или админкой.
 *
 * Картинки, шрифты и скрипты проверку блокировок вообще не проходят — иначе
 * каждая мелочь на странице стоила бы лишней работы. `/admin` и `/api/*`
 * исключены жёстко: закрыть себе вход в админку или приём заявок нельзя.
 */
function isPageRequest(request: Request, url: URL): boolean {
  if (request.method !== 'GET' && request.method !== 'HEAD') return false;

  const path = url.pathname;
  if (path.startsWith('/api/')) return false;
  if (path === '/admin' || path.startsWith('/admin/')) return false;

  const lastSegment = path.slice(path.lastIndexOf('/') + 1);
  return !lastSegment.includes('.');
}

function escapeAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Вписывает список закрытых страниц в HTML.
 *
 * Внутри сайта переходы обрабатывает React и на сервер за новой страницей не
 * идёт. Список в разметке даёт ему знать о блокировках с нулевого байта: без
 * лишнего запроса, без мигания закрытой страницы и без загрузки её кода.
 */
function injectLockState(response: Response, snapshot: PageLockSnapshot, previewActive: boolean): Response {
  const contentType = response.headers.get('Content-Type') || '';
  if (!response.body || !contentType.includes('text/html')) return response;

  const locks = escapeAttribute(serializeLockPaths(snapshot.locks));
  const markup = `<meta name="ww-page-locks" content="${locks}">`
    + (previewActive ? '<meta name="ww-page-preview" content="1">' : '');

  return new HTMLRewriter()
    .on('head', {
      element(element) {
        element.append(markup, { html: true });
      },
    })
    .transform(response);
}

/**
 * Служебный адрес не должен отвечать разметкой главной страницы.
 *
 * Несуществующий `/api/...` попадал в общий фолбэк SPA и возвращал `200` с
 * HTML: клиент видел успех вместо ошибки, а мониторинг считал битый адрес
 * живым. Если у адреса есть функция, но нет нужного метода, Cloudflare Pages
 * сам отвечает `405` — сюда доходит только случай «такого адреса нет».
 */
async function ensureApiNotFound(url: URL, response: Response): Promise<Response> {
  if (!url.pathname.startsWith('/api/')) return response;
  if (!(response.headers.get('Content-Type') || '').includes('text/html')) return response;

  return new Response(JSON.stringify({ success: false, error: 'not_found' }), {
    status: 404,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

/**
 * Готовая страница со сборки — из кэша дата-центра, а не с диска Pages.
 *
 * Статические страницы идут через эту функцию только ради списка закрытых
 * страниц и заголовков, но каждый заход всё равно доезжал до воркера и
 * хранилища Pages (TTFB 0,2–0,45 с). Заголовок CDN-Cache-Control на ответ
 * Functions Cloudflare не применяет, поэтому кэш ведётся явно через Cache API,
 * как у бот-версии статей. Ключ — адрес без параметров: ?utm и прочие хвосты
 * не плодят копии. Кэшируется только ответ 200 статики (заголовок из
 * public/_headers, без Vary) — статьи, 404, редиректы и служебные ответы
 * проходят мимо. Ключ включает идентификатор выкладки, а закрытие страницы
 * применяется поверх кэшированного HTML.
 */
const STATIC_PAGE_CACHE_SECONDS = 300;

async function staticPage(
  request: Request,
  url: URL,
  next: () => Promise<Response>,
  waitUntil: (promise: Promise<unknown>) => void,
): Promise<Response> {
  // Article handlers and bot catalog handlers own their cache. A crawler's HTML
  // varies by User-Agent, so bots on /blog/ and /cases/ must bypass staticPage.
  if (
    request.method !== 'GET'
    || /^\/(?:blog|cases)\/[^/]+\/?$/.test(url.pathname)
    || (/^\/(?:blog|cases)\/?$/.test(url.pathname) && isBotRequest(request))
  ) {
    return next();
  }
  const key = staticPageCacheKey(url);
  const recovering = isRecentChunkRecovery(url.searchParams.get(CHUNK_RECOVERY_QUERY));
  try {
    const cached = recovering ? undefined : await caches.default.match(key);
    if (cached) {
      const headers = new Headers(cached.headers);
      // В Cache API действует срок хранения страницы; браузеру — прежнее
      // «всегда спроси сервер», иначе переход назад показал бы старую копию.
      headers.set('Cache-Control', 'public, max-age=0, must-revalidate');
      headers.set('X-WW-Static-Cache', 'hit');
      return new Response(cached.body, { status: cached.status, headers });
    }
  } catch {
    // Cache API недоступен — страница отдаётся как раньше.
  }

  const response = await next();
  if (!isCacheableStaticPage(response, request, false)) return response;

  const stored = new Response(response.clone().body, {
    status: response.status,
    headers: new Headers(response.headers),
  });
  stored.headers.set('Cache-Control', `public, max-age=${STATIC_PAGE_CACHE_SECONDS}`);
  stored.headers.set('X-WW-Static-Cache', 'stored');
  waitUntil(caches.default.put(key, stored).catch(() => undefined));

  const headers = new Headers(response.headers);
  headers.set('X-WW-Static-Cache', recovering ? 'refresh' : 'miss');
  return new Response(response.body, { status: response.status, headers });
}

export const onRequest: PagesFunction<Env> = async ({ request, env, next, waitUntil }) => {
  const url = new URL(request.url);

  if (url.pathname === '/BingSiteAuth.xml') {
    return withSecurityHeaders(new Response(
      '<?xml version="1.0"?>\n<users>\n\t<user>CF36E6767E3B180DA717B912B2B9EA84</user>\n</users>',
      {
        headers: {
          'Content-Type': 'application/xml; charset=utf-8',
          'Cache-Control': 'public, max-age=86400',
        },
      },
    ), request);
  }

  if (url.pathname === '/61487b66d6dc49dabfbd628839b66215.txt') {
    return withSecurityHeaders(new Response('61487b66d6dc49dabfbd628839b66215', {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'public, max-age=86400',
      },
    }), request);
  }

  const servicePath = request.method === 'GET' || request.method === 'HEAD'
    ? serviceRedirect(url.pathname)
    : undefined;
  if (LEGACY_HOSTS.has(url.hostname) || servicePath) {
    const redirectUrl = new URL(request.url);
    if (LEGACY_HOSTS.has(url.hostname)) {
      redirectUrl.hostname = CANONICAL_HOST;
      redirectUrl.protocol = 'https:';
    }
    if (servicePath) redirectUrl.pathname = servicePath;
    return withSecurityHeaders(Response.redirect(redirectUrl.toString(), 301), request);
  }

  if (url.pathname === SECURITY_TXT_PATH) {
    return withSecurityHeaders(renderSecurityTxt(), request);
  }

  if (!isPageRequest(request, url)) {
    return withSecurityHeaders(await ensureApiNotFound(url, await next()), request);
  }

  const preview = await resolvePreviewAccess(request, env, url);
  if (preview.redirect) return withSecurityHeaders(preview.redirect, request);

  const snapshot = await readPageLockSnapshot(env, waitUntil);
  if (snapshot.locks.length === 0 && !preview.active) {
    return withSecurityHeaders(await staticPage(request, url, next, waitUntil), request);
  }

  const lock = findPageLock(snapshot.locks, url.pathname);
  if (lock && !preview.active) {
    const response = renderPageLockResponse({
      lock,
      path: normalizePagePath(url.pathname),
      formState: normalizeFormState(url.searchParams.get(LOCK_STATE_QUERY)),
      formStamp: lock.showSubscribe ? await createFormStamp(env) : '',
      fields: lock.showSubscribe ? await readSubscriberFields(env) : undefined,
      // Подсказки «куда пойти» не должны вести на вторую заглушку подряд.
      otherLocks: snapshot.locks,
    });
    return withSecurityHeaders(response, request);
  }

  const response = preview.active ? await next() : await staticPage(request, url, next, waitUntil);
  return withSecurityHeaders(injectLockState(response, snapshot, preview.active), request, preview.active);
};
