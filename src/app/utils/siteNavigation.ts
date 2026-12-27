import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { isPathLocked } from './pageLocks';
import { hasGeneratedFirstScreen } from './firstScreen';

// Единая карта разделов сайта. Отсюда берутся подписи для хлебных крошек
// и для кнопки «Назад в …», поэтому названия должны совпадать с тем, как
// раздел называется в навбаре и футере.
export const ROUTE_LABELS: Record<string, string> = {
  '/': 'Главная',
  '/meta-ads': 'Meta Ads',
  '/meta-apps': 'Продвижение приложений',
  '/online-schools': 'Онлайн-школы',
  '/reels': 'Reels с ИИ',
  '/google-ads': 'Google Ads',
  '/consult': 'Консультация',
  '/blog': 'Блог',
  '/cases': 'Кейсы',
  '/about': 'Обо мне',
  '/faq': 'FAQ',
  '/marketing-glossary': 'Словарь метрик',
  '/calculator': 'Калькулятор бюджета',
  '/roi-calculator': 'Калькулятор ROI',
  '/privacy-policy': 'Политика конфиденциальности',
  '/offer': 'Публичная оферта',
  '/cookie-policy': 'Политика Cookie',
  '/thank-you': 'Заявка отправлена',
};

// Короткие варианты для узких мест: мобильные крошки и подписи.
const SHORT_LABELS: Record<string, string> = {
  '/meta-apps': 'Meta Apps',
  '/online-schools': 'Онлайн-школы',
  '/reels': 'Reels с ИИ',
  '/marketing-glossary': 'Словарь',
  '/calculator': 'Калькулятор',
  '/roi-calculator': 'Калькулятор ROI',
};

// Готовая надпись кнопки «Назад». Отдельной картой, потому что по-русски
// нужен разный предлог и падеж: «в блог», но «к кейсам».
const BACK_LABELS: Record<string, string> = {
  '/': 'На главную',
  '/meta-ads': 'Назад в Meta Ads',
  '/meta-apps': 'Назад в Meta Apps',
  '/reels': 'Назад к созданию Reels',
  '/online-schools': 'Назад к онлайн-школам',
  '/google-ads': 'Назад в Google Ads',
  '/consult': 'Назад к консультации',
  '/blog': 'Назад в блог',
  '/cases': 'Назад к кейсам',
  '/about': 'Назад на страницу «Обо мне»',
  '/faq': 'Назад в FAQ',
  '/marketing-glossary': 'Назад в словарь',
  '/calculator': 'Назад в калькулятор',
  '/roi-calculator': 'Назад в калькулятор ROI',
  '/privacy-policy': 'Назад к политике',
  '/offer': 'Назад к оферте',
  '/cookie-policy': 'Назад к политике cookie',
  '/thank-you': 'Назад',
};

export function backLabel(pathOrUrl: string): string {
  const path = normalizePath(pathOrUrl.split('?')[0].split('#')[0]);
  if (BACK_LABELS[path]) return BACK_LABELS[path];
  if (path.startsWith('/blog/')) return 'Назад к статье';
  if (path.startsWith('/cases/')) return 'Назад к кейсу';
  return 'Назад';
}

// Короткие псевдонимы для ?from=. Появились на странице кейсов
// (/cases?from=meta-apps) и теперь работают на всём сайте.
export const FROM_ALIASES: Record<string, string> = {
  home: '/',
  'meta-ads': '/meta-ads/',
  'meta-apps': '/meta-apps/',
  reels: '/reels/',
  'online-schools': '/online-schools/',
  'google-ads': '/google-ads/',
  consult: '/consult/',
  blog: '/blog/',
  cases: '/cases/',
  about: '/about/',
  faq: '/faq/',
  glossary: '/marketing-glossary/',
  calculator: '/calculator/',
  roi: '/roi-calculator/',
};

/**
 * Псевдоним из `?from=` — только свой ключ карты.
 *
 * Значение приходит прямо из адресной строки, а обычный поиск по объекту
 * находит и унаследованные свойства: `FROM_ALIASES['constructor']` возвращает
 * функцию `Object`, `FROM_ALIASES['__proto__']` — прототип. Дальше по коду у
 * такого «адреса» вызывается `.split`, которого у них нет, и страница падала
 * прямо во время отрисовки — от одной ссылки вида `/cases?from=constructor`.
 *
 * Остальные карты этого файла ищутся по пути с ведущей косой чертой
 * (`/__proto__`), поэтому им такая подмена не грозит.
 */
function resolveFromAlias(value: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(FROM_ALIASES, value)
    ? FROM_ALIASES[value]
    : undefined;
}

export function normalizePath(pathname: string): string {
  if (!pathname || pathname === '/') return '/';
  return pathname.replace(/\/+$/, '') || '/';
}

/**
 * Пропускает только внутренние адреса. Пустая строка, внешний хост
 * и протокол-относительный «//evil.com» отбрасываются.
 */
function asInternalPath(value?: string | null): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return null;
  return trimmed;
}

/** Родительский раздел: /blog/статья → /blog, /cases/кейс → /cases. */
export function parentRouteOf(pathname: string): string {
  const path = normalizePath(pathname);
  if (path.startsWith('/blog/')) return '/blog/';
  if (path.startsWith('/cases/')) return '/cases/';
  return '/';
}

export function routeLabel(pathOrUrl: string, short = false): string {
  const path = normalizePath(pathOrUrl.split('?')[0].split('#')[0]);
  if (short && SHORT_LABELS[path]) return SHORT_LABELS[path];
  if (ROUTE_LABELS[path]) return ROUTE_LABELS[path];
  if (path.startsWith('/blog/')) return 'Блог';
  if (path.startsWith('/cases/')) return 'Кейсы';
  return 'Главная';
}

const LAST_ROUTE_STORAGE_KEY = 'ww_last_public_route_v1';
const LAST_ROUTE_MAX_AGE_MS = 6 * 60 * 60 * 1000;

type RememberedRoute = {
  path: string;
  label: string;
  savedAt: number;
};

function isTrackablePublicPath(pathname: string): boolean {
  const path = normalizePath(pathname);
  // Закрытая страница не может стать адресом кнопки «Назад в …»: человек
  // вернулся бы на заглушку.
  if (isPathLocked(path)) return false;
  return Boolean(ROUTE_LABELS[path])
    || /^\/(?:blog|cases)\/[^/]+$/.test(path);
}

function documentRouteLabel(pathname: string): string {
  if (typeof document === 'undefined') return routeLabel(pathname);
  const normalizedPath = normalizePath(pathname);
  const isArticlePath = /^\/(?:blog|cases)\/[^/]+$/.test(normalizedPath);

  // Для разделов и услуг короткое название быстрее считывается в CTA.
  // Полный document.title нужен только статьям и кейсам, где он и есть контекст.
  if (!isArticlePath) return routeLabel(normalizedPath);

  const title = document.title
    .replace(/\s*\|\s*Whale Wizard\s*$/i, '')
    .trim();

  // Такой заголовок лежит в index.html до загрузки ленивой страницы. На
  // внутренних маршрутах он не должен становиться подписью возврата.
  const isShellTitle = pathname !== '/' && /^Whale Wizard\s*[—-]/i.test(title);

  if (title && !isShellTitle && title !== 'Whale Wizard' && title !== 'Страница не найдена') {
    return title;
  }

  return routeLabel(pathname);
}

function readRememberedRoute(currentPath: string): RememberedRoute | null {
  if (typeof window === 'undefined') return null;

  try {
    const raw = window.sessionStorage.getItem(LAST_ROUTE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<RememberedRoute>;
    const path = asInternalPath(parsed.path);
    const label = typeof parsed.label === 'string' ? parsed.label.trim() : '';
    const savedAt = typeof parsed.savedAt === 'number' ? parsed.savedAt : 0;

    if (!path || !label || Date.now() - savedAt > LAST_ROUTE_MAX_AGE_MS) return null;
    if (normalizePath(path.split('?')[0].split('#')[0]) === normalizePath(currentPath)) return null;

    return { path, label, savedAt };
  } catch {
    return null;
  }
}

/**
 * Запоминает последний реально существующий публичный маршрут в пределах вкладки.
 * 404 намеренно не перезаписывает запись, поэтому страница ошибки знает, откуда
 * пользователь пришёл даже после SPA-перехода, где document.referrer не меняется.
 */
export function useRememberPublicRoute(): void {
  const location = useLocation();

  useEffect(() => {
    if (typeof window === 'undefined' || !isTrackablePublicPath(location.pathname)) return;

    const save = () => {
      try {
        const route: RememberedRoute = {
          path: `${location.pathname}${location.search || ''}${location.hash || ''}`,
          label: documentRouteLabel(location.pathname),
          savedAt: Date.now(),
        };
        window.sessionStorage.setItem(LAST_ROUTE_STORAGE_KEY, JSON.stringify(route));
      } catch {
        // Хранилище запрещено настройками браузера (cookie и данные сайтов
        // выключены). Раньше исключение из эффекта RootLayout ронял весь сайт в
        // «Страница не загрузилась»; кнопка «Назад» возьмёт реферер или
        // родительский раздел. Та же функция стоит в MutationObserver и таймере,
        // поэтому одна обёртка закрывает все три вызова.
      }
    };

    save();
    // SEO обновляет <title> эффектом дочерней страницы после загрузки ленивого
    // чанка. Наблюдатель забирает точный заголовок независимо от скорости сети.
    const titleElement = document.querySelector('title');
    const titleObserver = titleElement ? new MutationObserver(save) : null;
    if (titleElement) titleObserver?.observe(titleElement, { childList: true, subtree: true, characterData: true });

    const timer = window.setTimeout(save, 500);
    return () => {
      titleObserver?.disconnect();
      window.clearTimeout(timer);
    };
  }, [location.hash, location.pathname, location.search]);
}

function sameOriginReferrer(currentPath: string): string | null {
  if (typeof document === 'undefined' || typeof window === 'undefined' || !document.referrer) return null;
  try {
    const referrer = new URL(document.referrer);
    if (referrer.origin !== window.location.origin) return null;
    if (normalizePath(referrer.pathname) === normalizePath(currentPath)) return null;
    return `${referrer.pathname}${referrer.search}${referrer.hash}`;
  } catch {
    return null;
  }
}

export type ReturnTo = {
  /** Куда вернёт кнопка «Назад». */
  path: string;
  /** Подпись раздела без предлога: «Meta Ads», «Блог». */
  label: string;
  /** Готовая надпись кнопки: «Назад в Meta Ads», «Назад к кейсам», «На главную». */
  buttonLabel: string;
  /** true, если источник перехода известен точно (state, ?from= или история вкладки). */
  explicit: boolean;
  goBack: () => void;
};

/**
 * Откуда пользователь пришёл на текущую страницу. Порядок источников:
 * 1) state.from — его проставляют внутренние ссылки сайта;
 * 2) ?from= — переживает перезагрузку и работает в расшаренной ссылке;
 * 3) последний существующий маршрут в этой вкладке — работает для SPA-переходов;
 * 4) реферер того же домена — для переходов без явного контекста;
 * 5) fallback: родительский раздел, затем главная.
 */
export function useReturnTo(fallback?: string): ReturnTo {
  const navigate = useNavigate();
  const location = useLocation();
  const currentPath = normalizePath(location.pathname);

  // Гидратация готовой разметки: сборка знает только запасной адрес, а
  // браузер — ещё и историю, `?from=`, запомненный маршрут и реферер. Чтобы
  // первый рендер совпал с серверным, эти источники подключаются эффектом
  // сразу после гидратации; подпись кнопки «Назад» меняется в том же кадре.
  const [serverOnly, setServerOnly] = useState(() => hasGeneratedFirstScreen(location.pathname, location.key));
  useEffect(() => {
    if (serverOnly) setServerOnly(false);
  }, [serverOnly]);

  const resolved = useMemo(() => {
    // Закрытая страница не может стать адресом кнопки «Назад в …»: человек
    // вернулся бы на заглушку. Запомненный маршрут это уже проверяет при
    // записи, а `state.from`, `?from=` и реферер — нет: адрес в ссылке мог
    // пережить закрытие страницы, а `?from=` вообще приходит извне.
    type Resolved = { path: string; label?: string; explicit: boolean; viaHistory: boolean };
    const guard = (value: Resolved): Resolved => {
      if (!isPathLocked(value.path.split('?')[0])) return value;
      const safe = fallback && !isPathLocked(fallback.split('?')[0]) ? fallback : '/';
      // Подпись закрытой страницы вместе с ней и уходит: кнопка «Назад в блог»
      // над адресом главной сбивала бы с толку.
      return { path: safe, explicit: false, viaHistory: false };
    };

    if (!serverOnly) {
      const state = location.state as { from?: string; fromLabel?: string } | null;
      const stateFrom = asInternalPath(state?.from);
      if (stateFrom && normalizePath(stateFrom.split('?')[0]) !== currentPath) {
        const stateLabel = typeof state?.fromLabel === 'string' ? state.fromLabel.trim() : '';
        // state.from ставят только внутренние Link/navigate-переходы. Возврат по
        // истории сохраняет не только фильтры, но и точную позицию прокрутки;
        // повторный navigate(path) создавал новую запись и бросал список вверх.
        return guard({ path: stateFrom, label: stateLabel || undefined, explicit: true, viaHistory: true });
      }

      const rawFrom = new URLSearchParams(location.search).get('from');
      const queryFrom = rawFrom ? (resolveFromAlias(rawFrom) ?? asInternalPath(rawFrom)) : null;
      if (queryFrom && normalizePath(queryFrom.split('?')[0]) !== currentPath) {
        return guard({ path: queryFrom, explicit: true, viaHistory: false });
      }

      const remembered = readRememberedRoute(currentPath);
      if (remembered) {
        return guard({
          path: remembered.path,
          label: remembered.label,
          explicit: true,
          viaHistory: false,
        });
      }

      const referrer = sameOriginReferrer(currentPath);
      if (referrer) return guard({ path: referrer, explicit: false, viaHistory: true });
    }

    return guard({
      path: fallback ?? parentRouteOf(currentPath),
      explicit: false,
      viaHistory: false,
    });
  }, [currentPath, fallback, location.search, location.state, serverOnly]);

  const label = resolved.label ?? routeLabel(resolved.path, true);
  const buttonLabel = backLabel(resolved.path);
  const goBack = useCallback(() => {
    // Возврат по истории сохраняет позицию прокрутки на странице-источнике.
    if (resolved.viaHistory && typeof window !== 'undefined' && window.history.length > 1) {
      navigate(-1);
      return;
    }
    navigate(resolved.path);
  }, [navigate, resolved]);

  return {
    path: resolved.path,
    label,
    buttonLabel,
    explicit: resolved.explicit,
    goBack,
  };
}

/**
 * Ссылка внутрь сайта, которая помнит страницу-источник.
 * Использовать в `<Link to={...} state={withReturnTo(location)}>`.
 */
export function withReturnTo(
  location: { pathname: string; search?: string },
): { from: string; fromLabel: string } {
  return {
    from: `${location.pathname}${location.search || ''}`,
    fromLabel: documentRouteLabel(location.pathname),
  };
}
