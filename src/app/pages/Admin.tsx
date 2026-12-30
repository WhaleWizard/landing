import { AdminPublicationRequestError, type ScheduleRequestItem } from '../components/hooks/useArticlesApi';
// Стили админки живут здесь, а не в глобальном index.css: иначе их 74 КБ
// попадают в блокирующую рендер таблицу стилей каждой публичной страницы.
//
// Шрифты подключены здесь же и по той же причине: Onest и Inter нужны только
// админке, публичные страницы остаются на системном стеке. Пакеты отдают
// woff2 из проекта — со сторонних доменов ничего не грузится, поэтому CSP
// трогать не пришлось. Браузер скачивает только кириллицу и латиницу:
// подмножества разделены unicode-range.
import '@fontsource-variable/onest';
import '@fontsource-variable/inter';
import '../../styles/admin-tailwind.css';
import '../../styles/admin-ui.css';
// Строго после admin-ui.css: слой темы переопределяет её поверхности.
import '../../styles/admin-theme.css';
import '../../styles/admin-workspace.css';
import '../../styles/admin-orbit.css';
import '../../styles/admin-orbit-today.css';
import '../../styles/admin-orbit-planner.css';
import '../../styles/admin-orbit-crm.css';
import '../../styles/admin-orbit-analytics.css';
import '../../styles/admin-orbit-editor.css';
import '../../styles/admin-twilight.css';
import * as Dialog from '@radix-ui/react-dialog';
import type { WorkspaceTarget } from '../../../shared/admin-workspace';
import { WorkspaceGuardContext } from '../components/admin/workspace/useWorkspaceGuard';
import { Component, lazy, memo, Suspense, useEffect, useState, useMemo, useCallback, useDeferredValue, useRef, createContext, useContext, type ErrorInfo, type ReactNode } from 'react';
import { useBlocker, useNavigate } from 'react-router';
import type { ArticleEditorHandle } from '../components/ArticleEditor';
import { m, useReducedMotion } from 'motion/react';
import {
  LogIn, LogOut, Save, Plus, Trash2, Sun, Moon,
  Search, Copy, Calendar, EyeOff, Upload, Pin, PinOff, ArrowUp, ArrowDown,
  ExternalLink, History, RotateCcw,
  LayoutDashboard, Newspaper, Briefcase, Inbox, Images, Stethoscope,
  Activity, BarChart3, PanelsTopLeft, Gauge, CalendarCheck, RefreshCw, Target, FileText,
  Rows2, Rows3, LayoutGrid, Users, Wallet, Lock, Radio, Database, Globe, Rocket, Calculator, Bell,
  PanelLeftClose, PanelLeftOpen, X, Grid3X3, ArrowLeft,
  Keyboard, CheckCircle2, Clock3, AlertTriangle, Radar,
  type LucideIcon
} from 'lucide-react';
import { useArticles } from '../context/ArticlesContext';
import { HOME_ARTICLES_LIMIT } from '../utils/homeArticles';
import { appendImageUpload, prepareImageUpload, uploadIdFor } from '../utils/prepareImageUpload';
import { ARTICLE_CATEGORY_VALUES, sectionForCategory, sectionOfArticle, BLOG_SECTIONS } from '../data/blogSections';
import { withPlural } from '../utils/plural';
import { articleImageAttributes } from '../utils/articleImages';
import { isCaseArticle } from '../utils/articleCategory';
import type { Article, CaseData } from '../components/hooks/useArticlesApi';
import { AdminSelect } from '../components/admin/AdminUI';
import { AdminConfirmProvider, AdminSectionSkeleton, AdminToaster, notify, useConfirm } from '../components/admin/AdminFeedback';
import { AdminPromptProvider } from '../components/admin/AdminPrompt';
import { useDialogFocus, useDialogScrollLock } from '../components/hooks/useDialogFocus';
import AdminCommandPalette, { type AdminCommandGroup } from '../components/admin/AdminCommandPalette';
import AdminShortcutsModal, { useAdminKeyboardShortcuts } from '../components/admin/AdminShortcutsModal';
import WhaleMark from '../components/brand/WhaleMark';
import SEO from '../components/SEO';

const ArticleEditor = lazy(() => import('../components/ArticleEditor'));
const PublishSchedulePanel = lazy(() => import('../components/admin/PublishSchedulePanel'));
const CaseFieldsEditor = lazy(() => import('../components/CaseFieldsEditor'));
const AdminLeads = lazy(() => import('../components/admin/AdminLeads'));
const AdminClients = lazy(() => import('../components/admin/AdminClients'));
const AdminWorkspace = lazy(() => import('../components/admin/AdminWorkspace'));
const AdminFinance = lazy(() => import('../components/admin/AdminFinance'));
const AdminMedia = lazy(() => import('../components/admin/AdminMedia'));
const AdminHealth = lazy(() => import('../components/admin/AdminHealth'));
const AdminSecurity = lazy(() => import('../components/admin/AdminSecurity'));
const AdminPageLocks = lazy(() => import('../components/admin/AdminPageLocks'));
const AdminDataLayer = lazy(() => import('../components/admin/AdminDataLayer'));
const AdminMigrations = lazy(() => import('../components/admin/AdminMigrations'));
const AdminToday = lazy(() => import('../components/admin/AdminToday'));
const AdminMetaCenter = lazy(() => import('../components/admin/AdminMetaCenter'));
const AdminAttribution = lazy(() => import('../components/admin/AdminAttribution'));
const RulePreview = lazy(() => import('../components/admin/RulePreview'));
const AdminGoals = lazy(() => import('../components/admin/AdminGoals'));
const AdminReport = lazy(() => import('../components/admin/AdminReport'));
const ContentPerformance = lazy(() => import('../components/admin/ContentPerformance'));
const SeoAssistant = lazy(() => import('../components/admin/SeoAssistant'));
const AdminContentControl = lazy(() => import('../components/admin/AdminContentControl'));
const AdminPerformance = lazy(() => import('../components/admin/AdminPerformance'));
const PlannerHome = lazy(() => import('../components/admin/PlannerHome'));
const ArticleCalendar = lazy(() => import('../components/admin/ArticleCalendar'));
const AdminSearchConsole = lazy(() => import('../components/admin/AdminSearchConsole'));
const AdminIndexing = lazy(() => import('../components/admin/AdminIndexing'));
const AdminLaunchpad = lazy(() => import('../components/admin/AdminLaunchpad'));
const AdminUnitEconomics = lazy(() => import('../components/admin/AdminUnitEconomics'));
const AdminAlerts = lazy(() => import('../components/admin/AdminAlerts'));
const AdminAuditTrail = lazy(() => import('../components/admin/AdminAuditTrail'));

const ARTICLE_PAGE_SIZE = 40;

class AdminSectionErrorBoundary extends Component<
  { children: ReactNode; sectionKey: string },
  { hasError: boolean; message: string }
> {
  state = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message || 'Непредвиденная ошибка' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.warn(`[admin] section "${this.props.sectionKey}" crashed:`, error, info);
  }

  componentDidUpdate(prevProps: { sectionKey: string }) {
    if (prevProps.sectionKey !== this.props.sectionKey && this.state.hasError) {
      this.setState({ hasError: false, message: '' });
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="admin-panel admin-stack p-6" role="alert">
          <div className="admin-notice admin-notice--danger">
            <strong>Раздел временно не отображается</strong>
            <br />
            {this.state.message || 'Произошла ошибка при отрисовке раздела.'}
          </div>
          <div>
            <button
              type="button"
              className="admin-button"
              onClick={() => this.setState({ hasError: false, message: '' })}
            >
              Попробовать снова
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

type AdminView = 'dashboard' | 'planner' | 'articles' | 'leads' | 'clients' | 'projects' | 'finance' | 'media' | 'health' | 'access' | 'meta' | 'attribution' | 'content' | 'performance' | 'goals' | 'report' | 'events' | 'migrations' | 'seo' | 'indexing' | 'launchpad' | 'unit_econ' | 'alerts' | 'audit';
type AdminNavKey = AdminView | 'cases';

function preloadAdminSection(destination: AdminNavKey): Promise<unknown> {
  switch (destination) {
    case 'dashboard': return import('../components/admin/AdminToday');
    case 'planner': return import('../components/admin/PlannerHome');
    case 'goals': return import('../components/admin/AdminGoals');
    case 'report': return import('../components/admin/AdminReport');
    case 'attribution': return import('../components/admin/AdminAttribution');
    case 'seo': return import('../components/admin/AdminSearchConsole');
    case 'indexing': return import('../components/admin/AdminIndexing');
    case 'launchpad': return import('../components/admin/AdminLaunchpad');
    case 'unit_econ': return import('../components/admin/AdminUnitEconomics');
    case 'alerts': return import('../components/admin/AdminAlerts');
    case 'audit': return import('../components/admin/AdminAuditTrail');
    case 'meta': return import('../components/admin/AdminMetaCenter');
    case 'performance': return import('../components/admin/AdminPerformance');
    case 'content': return import('../components/admin/AdminContentControl');
    case 'leads': return import('../components/admin/AdminLeads');
    case 'clients': return import('../components/admin/AdminClients');
    case 'projects': return import('../components/admin/AdminWorkspace');
    case 'finance': return import('../components/admin/AdminFinance');
    case 'media': return import('../components/admin/AdminMedia');
    case 'health': return import('../components/admin/AdminHealth');
    case 'access': return import('../components/admin/AdminPageLocks');
    case 'events': return import('../components/admin/AdminDataLayer');
    case 'migrations': return import('../components/admin/AdminMigrations');
    case 'articles':
    case 'cases':
      return Promise.all([
        import('../components/ArticleEditor'),
        import('../components/CaseFieldsEditor'),
        import('../components/admin/ContentPerformance'),
        import('../components/admin/SeoAssistant'),
        import('../components/admin/ArticleCalendar'),
      ]);
  }
}

/**
 * Адрес в процессе набора. Дефис в конце остаётся: иначе он стирался на
 * каждом нажатии, и «plan-zapuska» получался «planzapuska». Крайний дефис
 * срезает `transliterate` — при уходе из поля и при сохранении.
 */
export function slugDraft(text: string): string {
  const map: Record<string, string> = {
    'а': 'a', 'б': 'b', 'в': 'v', 'г': 'g', 'д': 'd', 'е': 'e', 'ё': 'e',
    'ж': 'zh', 'з': 'z', 'и': 'i', 'й': 'y', 'к': 'k', 'л': 'l', 'м': 'm',
    'н': 'n', 'о': 'o', 'п': 'p', 'р': 'r', 'с': 's', 'т': 't', 'у': 'u',
    'ф': 'f', 'х': 'h', 'ц': 'ts', 'ч': 'ch', 'ш': 'sh', 'щ': 'sch', 'ъ': '',
    'ы': 'y', 'ь': '', 'э': 'e', 'ю': 'yu', 'я': 'ya', ' ': '-'
  };
  return text.toLowerCase().split('').map(ch => map[ch] || ch).join('')
    .replace(/[^a-z0-9-]/g, '').replace(/-+/g, '-').replace(/^-/, '');
}

/** Готовый адрес: такой же, как черновик, но без дефиса в конце — сервер его не примет. */
export function transliterate(text: string): string {
  return slugDraft(text).replace(/-$/, '');
}

interface AdminLoginResult {
  ok: boolean;
  /** Пароль верный, но нужен одноразовый код из приложения. */
  codeRequired?: boolean;
  error?: string;
}

const LOGIN_ERROR_TEXT: Record<string, string> = {
  invalid_credentials: 'Неверный пароль',
  invalid_code: 'Неверный код. Проверьте время на телефоне и введите свежий код',
  code_already_used: 'Этим кодом уже входили. Дождитесь следующего',
  password_required: 'Введите пароль',
  admin_password_not_configured: 'На сервере не задан пароль администратора',
};

/**
 * Поиск по карте значением из ответа: без проверки собственного ключа код
 * ответа `toString` вернул бы функцию, и на экран входа попал бы не текст.
 */
function loginErrorText(code: unknown): string {
  const key = String(code ?? '');
  if (Object.prototype.hasOwnProperty.call(LOGIN_ERROR_TEXT, key)) return LOGIN_ERROR_TEXT[key];
  return 'Не удалось войти';
}

/**
 * Вход отдаёт подписанную сессию в cookie. Пароль после этого в запросах не
 * участвует, поэтому перезагрузка страницы больше не разлогинивает.
 */
async function adminLogin(password: string, code: string): Promise<AdminLoginResult> {
  const res = await fetch('/api/admin/auth', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ action: 'login', password, code: code || undefined }),
  });
  const payload = await res.json().catch(() => null) as { success?: boolean; codeRequired?: boolean; error?: string } | null;

  if (res.ok && payload?.success) return { ok: true };
  if (payload?.codeRequired) return { ok: false, codeRequired: true };
  if (res.status === 429) return { ok: false, error: 'Слишком много попыток. Подождите и попробуйте снова' };
  return { ok: false, error: loginErrorText(payload?.error) };
}

/**
 * Дата публикации для поля `datetime-local` — по местному времени владельца.
 * Раньше подставлялись первые символы ISO-строки, то есть время по Гринвичу:
 * в UTC+5 поле показывало публикацию на пять часов раньше настоящей, а
 * «поправка» сдвигала её вперёд.
 */
function toDateTimeLocalValue(iso?: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * Состояние сессии: жива, кончилась или сервер не ответил по существу (сеть,
 * 5xx). Третий исход отличается от второго нарочно: по обрыву сети окно
 * повторного входа показывать нельзя.
 */
async function fetchAdminSessionStatus(): Promise<'alive' | 'expired' | 'unknown'> {
  try {
    const res = await fetch('/api/admin/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ action: 'status' }),
    });
    if (!res.ok) return 'unknown';
    const payload = await res.json().catch(() => null) as { authenticated?: boolean } | null;
    if (!payload) return 'unknown';
    return payload.authenticated === true ? 'alive' : 'expired';
  } catch {
    return 'unknown';
  }
}

/** Жива ли сессия с прошлого раза — проверяется один раз при открытии. */
async function checkAdminSession(): Promise<boolean> {
  return (await fetchAdminSessionStatus()) === 'alive';
}

/** Сервер хранит не больше 12 тегов статьи (`extractTags` в `_lib/jsonbin.ts`) — DA-58. */
const ARTICLE_MAX_TAGS = 12;

/**
 * Ответ сервера админки, за которым стоит потерянная сессия, а не ошибка
 * действия. `SESSION_EXPIRED` ставит `api/admin/_middleware.ts` при включённой
 * двухфакторной защите; без неё разделы отвечают голым `Unauthorized`, и это
 * значит «сессии нет» только когда пароля нет и в памяти вкладки — после
 * перезагрузки. Сам вход (`/api/admin/auth`) не трогается: его 401 — это
 * неверный пароль.
 */
export function isLostAdminSession(
  url: string,
  status: number,
  payload: { code?: unknown; error?: unknown } | null,
  hasPassword: boolean,
): boolean {
  if (status !== 401) return false;
  let pathname = url;
  try {
    pathname = new URL(url, 'http://localhost').pathname;
  } catch {
    // относительный адрес без схемы — сравниваем как есть
  }
  // Кнопка «Тестовое событие» ходит в /api/meta-test-event вне /api/admin/,
  // и её истёкшая сессия раньше не открывала повторный вход (DA-118).
  if (pathname === '/api/meta-test-event') return payload?.code === 'SESSION_EXPIRED';
  if (!pathname.startsWith('/api/admin/') || pathname === '/api/admin/auth') return false;
  if (payload?.code === 'SESSION_EXPIRED') return true;
  return !hasPassword && payload?.error === 'Unauthorized';
}

/**
 * Повторный вход поверх раздела. Сессия живёт 12 часов и не продлевается
 * (docs/SECURITY.md); когда она кончается посреди работы, разделы отвечают
 * «Сессия истекла», а экран входа заменил бы раздел целиком — вместе с
 * несохранёнными правками. Окно рисуется теми же классами, что диалог
 * подтверждения, и ничего под собой не размонтирует. Сессия не продлевается
 * сама и пароль в заголовке второй фактор не обходит — это модель защиты
 * владельца, а не упущение.
 */
function AdminSessionDialog({ open, initialPassword, onClose, onRestored }: {
  open: boolean;
  initialPassword: string;
  onClose: () => void;
  onRestored: (password: string) => void;
}) {
  const [password, setPassword] = useState(initialPassword);
  const [code, setCode] = useState('');
  const [codeRequired, setCodeRequired] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const dialogRef = useDialogFocus<HTMLDivElement>(open, onClose);
  const errorRef = useRef<HTMLParagraphElement>(null);
  useDialogScrollLock(open);

  // Каждое открытие начинается с чистого листа: старый код уже не подойдёт.
  useEffect(() => {
    if (!open) return;
    setPassword(initialPassword);
    setCode('');
    setCodeRequired(false);
    setError('');
  }, [initialPassword, open]);

  useEffect(() => {
    if (open && error) errorRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [open, error]);

  if (!open) return null;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!password.trim()) {
      setError('Введите пароль');
      return;
    }
    if (codeRequired && !code.trim()) {
      setError('Введите код из приложения');
      return;
    }
    setBusy(true);
    try {
      const result = await adminLogin(password, code.trim());
      if (result.ok) {
        onRestored(password);
      } else if (result.codeRequired) {
        setCodeRequired(true);
        setError('');
      } else {
        setCode('');
        setError(result.error || 'Не удалось войти');
      }
    } catch {
      setError('Ошибка сети. Попробуйте еще раз.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="admin-confirm" role="dialog" aria-modal="true" aria-label="Сессия истекла">
      <div ref={dialogRef} tabIndex={-1} className="admin-confirm__card admin-session-dialog__card">
        <div className="admin-confirm__head">
          <span className="admin-confirm__icon" aria-hidden="true"><LogIn /></span>
          <div>
            <h2 className="admin-confirm__title">Сессия истекла — войдите снова</h2>
            <p className="admin-confirm__text">Раздел и несохранённые правки остаются на месте. После входа повторите последнее действие.</p>
          </div>
        </div>
        <form onSubmit={submit} className="admin-stack">
          <input
            type="text"
            name="username"
            autoComplete="username"
            defaultValue="admin@whalewzrd.com"
            readOnly
            tabIndex={-1}
            aria-hidden="true"
            className="sr-only"
          />
          <div className="admin-field">
            <label htmlFor="admin-session-password" className="admin-label">Пароль</label>
            <input
              id="admin-session-password"
              name="password"
              type="password"
              autoComplete="current-password"
              className="admin-input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          {codeRequired && (
            <div className="admin-field">
              <label htmlFor="admin-session-code" className="admin-label">Код из приложения</label>
              <input
                id="admin-session-code"
                type="text"
                inputMode="text"
                autoComplete="one-time-code"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                placeholder="6 цифр или резервный код"
                className="admin-input"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                autoFocus
              />
            </div>
          )}
          {error && <p ref={errorRef} className="admin-login__error" role="alert">{error}</p>}
          <div className="admin-confirm__actions">
            <button type="button" className="admin-button admin-button--quiet" onClick={onClose} disabled={busy}>Позже</button>
            <button type="submit" className="admin-button admin-button--primary" disabled={busy}>
              <LogIn aria-hidden="true" /> {busy ? 'Проверяю' : 'Войти'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

const PROTECTED_ARTICLE_SLUG = 'kak-meta-ads-i-google-ads-sozdayut-effektivnuyu-voronku-prodazh';
const CASES_CATEGORY = 'Кейсы';

/**
 * Разделы для редактора: восемь из справочника блога. Старую категорию
 * статьи (например, «Meta Ads») показываем отдельным пунктом, чтобы поле не
 * выглядело пустым и сохранение ничего не меняло без ведома владельца.
 */
function articleCategoryOptions(current: string | undefined): Array<{ value: string; label: string }> {
  const options = ARTICLE_CATEGORY_VALUES.map((value) => ({ value, label: value }));
  const legacy = String(current || '').trim();
  if (legacy && !ARTICLE_CATEGORY_VALUES.includes(legacy)) {
    const section = sectionForCategory(legacy);
    options.push({ value: legacy, label: section ? `${legacy} — старая, это «${section.label}»` : `${legacy} — старая категория` });
  }
  return options;
}

function isProtectedArticle(article?: Pick<Article, 'slug'> | null): boolean {
  return article?.slug === PROTECTED_ARTICLE_SLUG;
}

function stripHtmlToText(html = ''): string {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function countWords(text = ''): number {
  const normalized = text.trim();
  return normalized ? normalized.split(/\s+/).length : 0;
}


function snapshotArticle(article: Article | null): string {
  if (!article) return '';
  return JSON.stringify({
    id: article.id || 0,
    slug: article.slug || '',
    title: article.title || '',
    category: article.category || '',
    readTime: article.readTime || '',
    date: article.date || '',
    description: article.description || '',
    summary: article.summary || '',
    content: article.content || '',
    image: article.image || '',
    seoTitle: article.seoTitle || '',
    seoDescription: article.seoDescription || '',
    publishedAt: article.publishedAt || '',
    status: article.status || 'published',
    tags: article.tags || [],
    keyTakeaways: article.keyTakeaways || [],
    faq: article.faq || [],
    caseData: article.caseData || null,
  });
}

// Автосохранение черновика: страховка от закрытия вкладки/падения браузера.
// Копия хранится по ключу статьи, а не одним общим ключом: иначе открытие
// другой статьи затирало копию первой, как только владелец трогал вторую.
const EDITOR_BACKUP_LEGACY_KEY = 'ww-admin-editor-backup-v1';
const EDITOR_BACKUP_PREFIX = 'ww-admin-editor-backup-v2:';

type EditorBackup = { key: string; article: Article; savedAt: number };

type EditorBackupStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

/** Ключ копии: сохранённая статья — по id (адрес менять нельзя), новая — одна на всех. */
export function editorBackupKey(article: Pick<Article, 'id'>): string {
  return `${EDITOR_BACKUP_PREFIX}${Number(article.id) > 0 ? `id-${Number(article.id)}` : 'new'}`;
}

function parseEditorBackup(key: string, raw: string | null): EditorBackup | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<EditorBackup> | null;
    if (!parsed?.article || typeof parsed.article !== 'object' || !parsed.savedAt) return null;
    return { key, article: parsed.article as Article, savedAt: Number(parsed.savedAt) };
  } catch {
    return null;
  }
}

/**
 * Все копии, свежие сверху. Копия старого формата (один общий ключ)
 * переезжает под ключ своей статьи, чтобы не пропасть при выкладке.
 */
export function readEditorBackups(storage?: EditorBackupStorage): EditorBackup[] {
  const backups: EditorBackup[] = [];
  try {
    const store = storage ?? localStorage;
    const legacy = parseEditorBackup(EDITOR_BACKUP_LEGACY_KEY, store.getItem(EDITOR_BACKUP_LEGACY_KEY));
    if (legacy) {
      const key = editorBackupKey({ id: Number(legacy.article.id) || 0 });
      if (!store.getItem(key)) store.setItem(key, JSON.stringify({ article: legacy.article, savedAt: legacy.savedAt }));
      store.removeItem(EDITOR_BACKUP_LEGACY_KEY);
    }
    for (let index = 0; index < store.length; index += 1) {
      const key = store.key(index);
      if (!key || !key.startsWith(EDITOR_BACKUP_PREFIX)) continue;
      const backup = parseEditorBackup(key, store.getItem(key));
      if (backup) backups.push(backup);
    }
  } catch {
    // Хранилище недоступно (приватный режим) — копий просто нет.
  }
  return backups.sort((a, b) => b.savedAt - a.savedAt);
}

/** Та же статья, что уже открыта: сохранённые сравниваются по id, остальные — по адресу. */
export function isSameArticle(current: Pick<Article, 'id' | 'slug'> | null, article: Pick<Article, 'id' | 'slug'>): boolean {
  if (!current) return false;
  if (Number(current.id) > 0 && Number(article.id) > 0) return Number(current.id) === Number(article.id);
  return Boolean(current.slug) && current.slug === article.slug;
}

function formatVersionDate(raw: string): string {
  // SQLite CURRENT_TIMESTAMP отдаёт UTC без таймзоны — приводим к ISO с Z
  const isoCandidate = raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`;
  const parsed = new Date(isoCandidate);
  return Number.isNaN(parsed.getTime()) ? raw : parsed.toLocaleString('ru-RU');
}

type ArticleVersionRow = { id: number; slug: string; version_data: string; created_at: string };

interface ArticleVersionsPanelProps {
  slug: string;
  password: string;
  onRestore: (article: Article) => void;
}

function ArticleVersionsPanel({ slug, password, onRestore }: ArticleVersionsPanelProps) {
  const confirmDialog = useConfirm();
  const [versions, setVersions] = useState<ArticleVersionRow[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const loadVersions = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/admin/article-versions?slug=${encodeURIComponent(slug)}`, {
        headers: { 'X-Admin-Password': password },
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok || !payload?.success) {
        throw new Error(res.status === 503 ? 'История версий доступна только на продакшене (нужна база D1)' : payload?.error || `HTTP ${res.status}`);
      }
      setVersions(Array.isArray(payload.versions) ? payload.versions : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить версии');
      setVersions(null);
    } finally {
      setLoading(false);
    }
  }, [password, slug]);

  const restoreVersion = async (row: ArticleVersionRow) => {
    let parsed: Article;
    try {
      parsed = JSON.parse(row.version_data) as Article;
      if (!parsed || typeof parsed !== 'object' || !parsed.title) throw new Error('invalid payload');
    } catch {
      notify.error('Не удалось прочитать данные этой версии');
      return;
    }
    const confirmed = await confirmDialog({
      title: `Восстановить версию от ${formatVersionDate(row.created_at)}?`,
      description: 'Текущие несохранённые изменения в редакторе будут заменены.',
      confirmLabel: 'Восстановить',
    });
    if (confirmed) onRestore(parsed);
  };

  return (
    <details className="adm-inset">
      <summary
        onClick={() => { if (versions === null && !loading) void loadVersions(); }}
        className="flex cursor-pointer items-center gap-2 px-4 py-3 text-sm font-semibold text-[var(--adm-fg)]/90"
      >
        <History className="w-4 h-4" /> История версий
      </summary>
      <div className="space-y-2 px-4 pb-4">
        {loading && <div className="text-sm text-[var(--adm-fg)]/60">Загрузка…</div>}
        {error && (
          <div className="flex flex-wrap items-center gap-3 text-sm text-[var(--adm-danger)]">
            <span>{error}</span>
            <button type="button" onClick={() => void loadVersions()} className="rounded-lg border border-[var(--adm-border)] px-3 py-1 text-xs text-[var(--adm-fg)]/80 hover:bg-[var(--adm-muted)]/50">Повторить</button>
          </div>
        )}
        {versions?.length === 0 && !loading && !error && (
          <div className="text-sm text-[var(--adm-fg)]/60">Версий пока нет — они появляются после каждого сохранения.</div>
        )}
        {(versions || []).map((row) => (
          <div key={row.id} className="flex items-center justify-between gap-3 rounded-lg border border-[var(--adm-border)] bg-[var(--adm-card)] px-3 py-2">
            <span className="text-sm text-[var(--adm-fg)]/80">{formatVersionDate(row.created_at)}</span>
            <button
              type="button"
              onClick={() => void restoreVersion(row)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--adm-border)] px-3 py-1.5 text-xs text-[var(--adm-fg)] hover:bg-[var(--adm-primary)]/10 hover:text-[var(--adm-primary)] transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Восстановить
            </button>
          </div>
        ))}
      </div>
    </details>
  );
}

type AdminDensity = 'cozy' | 'compact';

interface AdminThemeContextValue {
  mode: 'light' | 'dark';
  toggleMode: () => void;
  density: AdminDensity;
  setDensity: (value: AdminDensity) => void;
  sidebarCollapsed: boolean;
  toggleSidebar: () => void;
  sidebarHidden: boolean;
  toggleVisibility: () => void;
}

const AdminThemeContext = createContext<AdminThemeContextValue | null>(null);

function useAdminTheme() {
  const context = useContext(AdminThemeContext);
  if (!context) {
    return {
      mode: 'light' as const,
      toggleMode: () => {},
      density: 'cozy' as const,
      setDensity: () => {},
      sidebarCollapsed: false,
      toggleSidebar: () => {},
      sidebarHidden: true,
      toggleVisibility: () => {},
    };
  }
  return context;
}

/*
 * Свет за курсором. Обработчик один на всю админку и только пишет две
 * координаты в CSS-переменные ближайшей карточки — рисует уже CSS. Слушатель
 * пассивный и с кадровым троттлингом, поэтому прокрутка не проседает; при
 * системной настройке «меньше движения» он вообще не подключается.
 */
function useCardSpotlight() {
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    if (window.matchMedia?.('(hover: none)').matches) return;

    const selector = '.adm-tile, .today-card, .crm-card, .admin-action-card, .clients__card, .fin-card, .admin-card, .today-quick, .planner-stat, .media-card, .admin-panel--interactive';
    // Наклон намеренно мелкий. Уже на 6-7° карточка начинает вести себя как
    // игрушка, текст на дальнем краю плывёт и читается хуже; 3° дают ощущение
    // отзывчивой поверхности, но буквы остаются на месте.
    const MAX_TILT = 3;
    let frame = 0;
    let last: MouseEvent | null = null;
    let active: HTMLElement | null = null;

    const clear = (element: HTMLElement) => {
      element.style.removeProperty('--adm-tilt-x');
      element.style.removeProperty('--adm-tilt-y');
    };

    const paint = () => {
      frame = 0;
      const event = last;
      if (!event) return;
      const target = event.target instanceof Element ? event.target.closest(selector) : null;

      if (active && active !== target) {
        clear(active);
        active = null;
      }
      if (!(target instanceof HTMLElement)) return;

      const box = target.getBoundingClientRect();
      const x = event.clientX - box.left;
      const y = event.clientY - box.top;
      target.style.setProperty('--adm-spot-x', `${Math.round(x)}px`);
      target.style.setProperty('--adm-spot-y', `${Math.round(y)}px`);

      // Доля смещения от центра: -1 у одного края, +1 у противоположного.
      const offsetX = box.width ? (x / box.width - 0.5) * 2 : 0;
      const offsetY = box.height ? (y / box.height - 0.5) * 2 : 0;
      target.style.setProperty('--adm-tilt-y', `${(offsetX * MAX_TILT).toFixed(2)}deg`);
      target.style.setProperty('--adm-tilt-x', `${(-offsetY * MAX_TILT).toFixed(2)}deg`);
      active = target;
    };

    const handleMove = (event: MouseEvent) => {
      last = event;
      if (frame) return;
      frame = requestAnimationFrame(paint);
    };

    // Уход курсора за пределы окна не даёт mousemove, и карточка осталась бы
    // наклонённой навсегда.
    const handleLeave = () => {
      if (active) {
        clear(active);
        active = null;
      }
    };

    document.addEventListener('mousemove', handleMove, { passive: true });
    document.addEventListener('mouseleave', handleLeave);
    return () => {
      document.removeEventListener('mousemove', handleMove);
      document.removeEventListener('mouseleave', handleLeave);
      if (frame) cancelAnimationFrame(frame);
      if (active) clear(active);
    };
  }, []);
}

/*
 * Фактическая высота шапки — в переменную. На неё опираются липкие панели
 * внутри разделов (--adm-sticky-top), а записана она была числом 60px. Стоило
 * шапке стать выше — на узком экране она переносится в две строки — и панели
 * уезжали под неё. Наблюдатель за размером снимает вопрос навсегда: любая
 * будущая правка шапки больше не ломает липкие панели.
 */
function useTopbarHeight() {
  // Ref-функция, а не useRef: до входа шапки в разметке нет, и эффект с
  // обычным ref отработал бы один раз на пустоте и больше не запустился —
  // объект ref не меняется, зависимость не срабатывает. Состояние меняется
  // ровно тогда, когда узел появляется и исчезает.
  const [node, setNode] = useState<HTMLElement | null>(null);

  useEffect(() => {
    if (!node) return undefined;
    // Переменную нужно писать на .admin-root: она же объявляет её значение по
    // умолчанию, и запись на body ниже по каскаду просто не видна.
    const scope = node.closest('.admin-root') as HTMLElement | null;
    if (!scope) return undefined;

    // Пишем в отдельную переменную, а не в --adm-topbar-height. Та задаёт
    // шапке min-height: записав в неё измеренную высоту, наблюдатель получал
    // петлю — шапка запоминала свой самый высокий размер и уже не могла стать
    // ниже при возврате на широкий экран.
    let frame = 0;
    let previousHeight = 0;
    const apply = () => {
      const height = Math.round(node.getBoundingClientRect().height);
      if (height <= 0 || height === previousHeight) return;
      previousHeight = height;
      scope.style.setProperty('--adm-topbar-measured', `${height}px`);
    };
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        apply();
      });
    };
    apply();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
    observer?.observe(node);
    if (!observer) window.addEventListener('resize', schedule);
    return () => {
      observer?.disconnect();
      if (!observer) window.removeEventListener('resize', schedule);
      if (frame) cancelAnimationFrame(frame);
      scope.style.removeProperty('--adm-topbar-measured');
    };
  }, [node]);

  return setNode;
}

/**
 * Браузер с запретом на данные сайта не просто возвращает пустоту — обращение
 * к localStorage бросает исключение. Здесь это особенно опасно: тема и
 * плотность читаются в самом верхнем провайдере, и ошибка гасила бы всю
 * админку белым экраном. Остальные разделы уже читают память через try.
 */
function readAdminSetting(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeAdminSetting(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Приватный режим: настройка не переживёт перезагрузку, но интерфейс цел.
  }
}

function AdminThemeProvider({ children, writing = false }: { children: React.ReactNode; writing?: boolean }) {
  useCardSpotlight();
  const [mode, setMode] = useState<'light' | 'dark'>(() => {
    const stored = readAdminSetting('ww-admin-theme');
    if (stored === 'light' || stored === 'dark') return stored;
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });

  // Атрибут на body — единственное, что ставит JS. Сами значения живут в
  // admin-theme.css: инлайновые стили побеждали бы таблицу стилей, и обе темы
  // пришлось бы держать в двух местах сразу.
  useEffect(() => {
    writeAdminSetting('ww-admin-theme', mode);
    document.body.dataset.adminTheme = mode;
    return () => {
      delete document.body.dataset.adminTheme;
    };
  }, [mode]);

  const toggleMode = useCallback(() => {
    setMode((current) => (current === 'dark' ? 'light' : 'dark'));
  }, []);

  // Плотность списков: «просторно» удобно читать, «плотно» — когда заявок или
  // файлов много и важнее увидеть больше строк за один экран.
  const [density, setDensityState] = useState<AdminDensity>(() => (
    readAdminSetting('ww-admin-density') === 'compact' ? 'compact' : 'cozy'
  ));

  const setDensity = useCallback((value: AdminDensity) => setDensityState(value), []);

  useEffect(() => {
    writeAdminSetting('ww-admin-density', density);
  }, [density]);

  const [sidebarCollapsed, setSidebarCollapsedState] = useState<boolean>(() => (
    readAdminSetting('ww-admin-sidebar-collapsed') === 'true'
  ));

  // Редактор запоминает свой режим независимо от остальной админки.
  const [hidden, setHidden] = useState(() => readAdminSetting('ww-admin-sidebar-hidden') !== 'false');
  const [editorHidden, setEditorHidden] = useState(() => readAdminSetting('ww-admin-editor-hidden') !== 'false');
  const sidebarHidden = writing ? editorHidden : hidden;
  const toggleVisibility = useCallback(() => {
    if (writing) setEditorHidden((value) => !value);
    else setHidden((value) => !value);
  }, [writing]);
  useEffect(() => {
    writeAdminSetting('ww-admin-sidebar-hidden', String(hidden));
    writeAdminSetting('ww-admin-editor-hidden', String(editorHidden));
  }, [hidden, editorHidden]);
  const toggleSidebar = useCallback(() => setSidebarCollapsedState((c) => !c), []);

  useEffect(() => {
    writeAdminSetting('ww-admin-sidebar-collapsed', sidebarCollapsed ? 'true' : 'false');
  }, [sidebarCollapsed]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || (e.target instanceof Element && e.target.closest('[role="dialog"], [role="alertdialog"]'))) return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.code === 'BracketLeft' || e.key === '[')) {
        e.preventDefault();
        toggleVisibility();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [toggleVisibility]);

  return (
    <AdminThemeContext.Provider value={{ mode, toggleMode, density, setDensity, sidebarCollapsed, toggleSidebar, sidebarHidden, toggleVisibility }}>
      <div style={{ minHeight: '100vh' }} className="admin-root transition-colors duration-300" data-theme={mode} data-density={density} data-sidebar-hidden={sidebarHidden} data-sidebar-collapsed={sidebarCollapsed ? 'true' : 'false'}>
        <div className="admin-shell bg-[var(--adm-bg)] text-[var(--adm-fg)] min-h-screen">
          <AdminConfirmProvider><AdminPromptProvider>{children}</AdminPromptProvider></AdminConfirmProvider>
          <AdminToaster theme={mode} />
        </div>
        <div id="ww-admin-overlays" />
      </div>
    </AdminThemeContext.Provider>
  );
}

function AdminThemeToggleButton() {
  const { mode, toggleMode } = useAdminTheme();
  return (
    <button
      type="button"
      onClick={toggleMode}
      className="admin-button h-10 w-10 p-0"
      title={mode === 'dark' ? 'Включить светлую тему' : 'Включить темную тему'}
      aria-label={mode === 'dark' ? 'Включить светлую тему' : 'Включить темную тему'}
    >
      {mode === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
    </button>
  );
}

function AdminPanelToggle() {
  const { sidebarHidden, toggleVisibility } = useAdminTheme();
  const label = sidebarHidden ? 'Показать боковую панель' : 'Скрыть боковую панель';
  return (
    <button type="button" className="orbit-panel-toggle" aria-label={label} aria-controls="admin-sidebar"
      title={label + ' (Ctrl+[)'} aria-expanded={!sidebarHidden} onClick={toggleVisibility}>
      {sidebarHidden ? <PanelLeftOpen aria-hidden /> : <PanelLeftClose aria-hidden />}
    </button>
  );
}

function AdminSidebarCollapseButton() {
  const { sidebarCollapsed, toggleSidebar } = useAdminTheme();
  return (
    <button
      type="button"
      className="admin-sidebar__collapse-btn"
      onClick={toggleSidebar}
      title={sidebarCollapsed ? 'Развернуть меню' : 'Свернуть меню'}
      aria-label={sidebarCollapsed ? 'Развернуть меню' : 'Свернуть меню'}
      aria-expanded={!sidebarCollapsed}
    >
      {sidebarCollapsed ? <PanelLeftOpen aria-hidden="true" /> : <PanelLeftClose aria-hidden="true" />}
    </button>
  );
}



/**
 * Палитра живёт внутри провайдера темы — только отсюда виден переключатель,
 * поэтому команду «сменить тему» дописываем здесь, а не в теле Admin.
 */
function AdminCommandHost({ open, onOpenChange, groups, password, onNavigate }: {
  password: string;
  onNavigate: (target:WorkspaceTarget)=>void;
  open: boolean;
  onOpenChange: (value: boolean) => void;
  groups: AdminCommandGroup[];
}) {
  const { mode, toggleMode, density, setDensity, sidebarHidden, toggleVisibility } = useAdminTheme();
  const withTheme = groups.map((group) => (group.heading !== 'Действия' ? group : {
    ...group,
    items: [
      ...group.items,
      {
        id: 'sidebar-collapse',
        label: sidebarHidden ? 'Показать боковую панель' : 'Скрыть боковую панель',
        searchText: 'Боковое меню сайдбар свернуть развернуть навигация',
        keywords: ['sidebar', 'меню', 'сайдбар', 'навигация'],
        icon: sidebarHidden ? <PanelLeftOpen /> : <PanelLeftClose />,
        run: toggleVisibility,
      },
      {
        id: 'density',
        label: density === 'compact' ? 'Просторные списки' : 'Плотные списки',
        searchText: 'Плотность списков просторно плотно',
        keywords: ['density', 'компактно', 'строки'],
        icon: density === 'compact' ? <Rows3 /> : <Rows2 />,
        run: () => setDensity(density === 'compact' ? 'cozy' : 'compact'),
      },
      {
        id: 'theme',
        label: mode === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему',
        // Ищется по «тема», а не по «включить»: иначе совпадение начинается
        // с середины строки и команда тонет под статьями.
        searchText: 'Тема оформления светлая тёмная',
        keywords: ['theme', 'dark', 'light', 'оформление'],
        icon: mode === 'dark' ? <Sun /> : <Moon />,
        run: toggleMode,
      },
    ],
  }));
  return <AdminCommandPalette open={open} onOpenChange={onOpenChange} groups={withTheme} password={password} onNavigate={onNavigate} />;
}

// Синонимы для поиска: «лиды» должны находить «Заявки», «pagespeed» — «Скорость».
// Само название раздела сюда не дублируется: поиск нечёткий, и повтор слова
// создаёт лишние совпадения (запрос «тема» находил «Медиатека медиатека»).
const ADMIN_NAV_KEYWORDS: Record<string, string[]> = {
  dashboard: ['главная', 'дашборд', 'старт', 'dashboard'],
  planner: ['неделя', 'задачи', 'привычки', 'planner'],
  leads: ['лиды', 'crm', 'сделки', 'контакты'],
  clients: ['абонентка', 'договор', 'отчёты', 'доступы', 'продление'],
  goals: ['план', 'выручка', 'бюджет', 'romi'],
  finance: ['счета', 'оплаты', 'налог', 'прибыль', 'часы', 'расходы'],
  attribution: ['атрибуция', 'конверсия', 'источники', 'utm', 'расходы'],
  seo: ['поиск', 'google', 'search console', 'gsc', 'позиции', 'запросы', 'сео', 'seo', 'клики'],
  indexing: ['индексация', 'sitemap', 'карта сайта', 'google', 'bing', 'яндекс', 'indexnow', 'крон', 'поисковики'],
  launchpad: ['запуск', 'чек-лист', 'префлайт', 'проверка кампании', 'launchpad', 'meta', 'google', 'трафик'],
  unit_econ: ['юнит экономика', 'калькулятор', 'cpl', 'cac', 'ltv', 'медиаплан', 'бюджет', 'окупаемость', 'unit economics'],
  alerts: ['уведомления', 'алерты', 'сообщения', 'telegram', 'звонки', 'alerts', 'колокольчик', 'важное'],
  audit: ['аудит', 'журнал', 'история', 'действия', 'логи', 'хронология', 'кто изменил', 'audit trail'],
  meta: ['пиксель', 'события', 'facebook', 'фейсбук'],
  events: ['datalayer', 'gtm', 'tag manager', 'триггер', 'аналитика', 'ga4'],
  migrations: ['база', 'd1', 'схема', 'sql', 'миграция'],
  performance: ['pagespeed', 'vitals', 'производительность', 'lcp'],
  report: ['итоги', 'report'],
  articles: ['блог', 'публикации'],
  cases: ['портфолио', 'примеры'],
  content: ['редактор сайта', 'страницы', 'тексты', 'лендинг', 'шрифты', 'faq'],
  media: ['файлы', 'картинки', 'изображения', 'загрузки'],
  health: ['здоровье', 'диагностика', 'health'],
  access: ['блокировка', 'закрыть страницу', 'заглушка', 'разработка', 'доступ'],
};

function AdminDensitySwitch() {
  const { density, setDensity } = useAdminTheme();
  return (
    <div className="admin-density" role="group" aria-label="Плотность длинных списков">
      <span className="admin-density__label">Списки</span>
      <div className="admin-density__options">
        <button type="button" className="admin-density__option" aria-pressed={density === 'cozy'} onClick={() => setDensity('cozy')}>
          Просторно
        </button>
        <button type="button" className="admin-density__option" aria-pressed={density === 'compact'} onClick={() => setDensity('compact')}>
          Плотно
        </button>
      </div>
    </div>
  );
}

// Полгода без правок — материал пора перечитать: цифры, цены и скриншоты
// в маркетинговых статьях устаревают быстрее, чем сам текст.
const STALE_AFTER_DAYS = 180;

function daysSinceUpdate(article: Article): number | null {
  const raw = article.updatedAt || article.publishedAt;
  if (!raw) return null;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return null;
  return Math.max(0, Math.floor((Date.now() - parsed.getTime()) / 86_400_000));
}

/**
 * Порядок публикаций для палитры Ctrl+K: от свежих к старым. Список в
 * админке идёт по id — это порядок создания, и первыми шли самые старые.
 * Без запроса владелец видит то, над чем работал вчера; поиск идёт по всем.
 */
export function sortArticlesForPalette(articles: Article[]): Article[] {
  const stamp = (article: Article) => Date.parse(article.updatedAt || article.publishedAt || '') || 0;
  return [...articles].sort((a, b) => (stamp(b) - stamp(a)) || ((b.id || 0) - (a.id || 0)));
}

function formatStaleAge(days: number): string {
  const months = Math.floor(days / 30);
  if (months < 12) return `${months} мес.`;
  const years = Math.floor(months / 12);
  return withPlural(years, ['год', 'года', 'лет']);
}

interface AdminArticleItemProps {
  article: Article;
  /** Позиция среди закреплённых на главной (с нуля) или null, если не закреплена. */
  featuredIndex: number | null;
  featuredCount: number;
  canFeature: boolean;
  featuredSaving: boolean;
  onEdit: (article: Article) => void;
  onDuplicate: (article: Article) => void;
  onDelete: (slug: string) => void;
  onToggleFeatured: (article: Article) => void;
  onMoveFeatured: (article: Article, direction: -1 | 1) => void;
  locked: boolean;
}


// memo: при 600 статьях каждое нажатие клавиши в редакторе перерисовывало
// весь список. Обработчики строк приходят стабильными (useCallback), статья
// меняется только вместе со списком — строка перерисовывается лишь тогда,
// когда изменилась она сама.
function publicationStatus(article: Article, now = Date.now()) {
  if (article.status === 'draft') return 'draft';
  return article.publishedAt && Date.parse(article.publishedAt) > now ? 'planned' : 'published';
}

const publicationFilters = [
  ['all', 'Всего', <Newspaper aria-hidden="true" />],
  ['published', 'На сайте', <CheckCircle2 aria-hidden="true" />],
  ['draft', 'Черновики', <FileText aria-hidden="true" />],
  ['planned', 'В плане', <CalendarCheck aria-hidden="true" />],
] as const;

const AdminArticleItem = memo(function AdminArticleItem({ article, featuredIndex, featuredCount, canFeature, featuredSaving, onEdit, onDuplicate, onDelete, onToggleFeatured, onMoveFeatured, locked }: AdminArticleItemProps) {
  const staleDays = daysSinceUpdate(article);
  const isFeatured = featuredIndex !== null;

  return (
    <m.div
      layout
      transition={{ duration: 0.18, ease: 'easeOut' }}
      className="admin-article-row p-2.5 rounded-xl border border-[var(--adm-border)] bg-[var(--adm-card)] hover:bg-[var(--adm-muted)]/50"
    >
      {/* На месте ручки перетаскивания — кнопка «на главной». Порядок
          закреплённых меняется стрелками у бейджа: перетаскивание списка
          отправляло бы на сервер все статьи целиком, а список теперь без
          текстов. */}
      <button
        type="button"
        onClick={() => onToggleFeatured(article)}
        disabled={!canFeature || featuredSaving}
        className={`admin-article-row__grab p-1.5 rounded-lg ${isFeatured ? 'text-[var(--adm-primary)]' : 'text-[var(--adm-fg)]/50'} ${canFeature ? 'hover:bg-[var(--adm-primary)]/10' : 'cursor-not-allowed opacity-50'}`}
        title={!canFeature ? 'Кейсы на главную не закрепляются' : isFeatured ? 'Убрать с главной' : 'Закрепить на главной'}
        aria-label={!canFeature ? 'Кейсы на главную не закрепляются' : isFeatured ? 'Убрать с главной' : 'Закрепить на главной'}
        aria-pressed={isFeatured}
      >
        {isFeatured ? <Pin className="w-4 h-4" /> : <PinOff className="w-4 h-4" />}
      </button>
      <button type="button" onClick={() => onEdit(article)} className="admin-article-row__main" aria-label={`Редактировать: ${article.title}`}>
        <span className="publication-thumb" aria-hidden="true">
          {article.image
            ? <img {...articleImageAttributes(article.image, '80px')} alt="" loading="lazy" decoding="async" />
            : <Newspaper className="w-5 h-5" />}
        </span>
        <span className="min-w-0">
          <span className="admin-article-row__title">{article.title}</span>
          <span className="admin-article-row__slug">{article.category && <>{article.category} · </>}{article.slug}</span>
        </span>
      </button>
      <div className="admin-article-row__badges">
        {locked && (
          <span className="text-xs px-1.5 py-0.5 rounded bg-[var(--adm-primary)]/20 text-[var(--adm-primary)]">защищена</span>
        )}
        {featuredIndex !== null && (
          <span className="inline-flex items-center gap-1 text-xs px-1.5 py-0.5 rounded bg-[var(--adm-primary)]/20 text-[var(--adm-primary)]">
            на главной · {featuredIndex + 1}
            <button
              type="button"
              onClick={() => onMoveFeatured(article, -1)}
              disabled={featuredSaving || featuredIndex === 0}
              className="p-0.5 rounded hover:bg-[var(--adm-primary)]/20 disabled:opacity-40 disabled:cursor-not-allowed"
              title="Выше на главной"
              aria-label="Выше на главной"
            >
              <ArrowUp className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => onMoveFeatured(article, 1)}
              disabled={featuredSaving || featuredIndex >= featuredCount - 1}
              className="p-0.5 rounded hover:bg-[var(--adm-primary)]/20 disabled:opacity-40 disabled:cursor-not-allowed"
              title="Ниже на главной"
              aria-label="Ниже на главной"
            >
              <ArrowDown className="w-3 h-3" />
            </button>
          </span>
        )}
        {staleDays !== null && staleDays >= STALE_AFTER_DAYS && article.status !== 'draft' && (
          <span
            className="admin-article-row__stale"
            title={`Последнее изменение: ${new Date(article.updatedAt || article.publishedAt || '').toLocaleDateString('ru-RU')}`}
          >
            не обновлялась {formatStaleAge(staleDays)}
          </span>
        )}
        <span className="publication-status" data-status={publicationStatus(article)}>
          {article.status === 'draft' ? 'Черновик' : publicationStatus(article) === 'planned' ? 'В плане' : 'На сайте'}
        </span>
      </div>
      <div className="admin-article-row__actions">
      <button
        type="button"
        onClick={() => onDuplicate(article)}
        disabled={locked}
        className="p-1.5 rounded-lg hover:bg-[var(--adm-primary)]/10 text-[var(--adm-fg)]/60 disabled:opacity-40 disabled:cursor-not-allowed"
        title={locked ? 'Защищенную статью нельзя дублировать' : 'Дублировать'}
      >
        <Copy className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={() => onDelete(article.slug)}
        disabled={locked}
        className="p-1.5 rounded-lg hover:bg-[var(--adm-danger)]/10 text-[var(--adm-danger)] transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
        title={locked ? 'Защищенную статью нельзя удалить' : 'Удалить'}
      >
        <Trash2 className="w-4 h-4" />
      </button>
      </div>
    </m.div>
  );
});

export const AdminArticleCard = memo(function AdminArticleCard({
  article,
  featuredIndex,
  featuredCount,
  canFeature,
  featuredSaving,
  onEdit,
  onDuplicate,
  onDelete,
  onToggleFeatured,
  onMoveFeatured,
  locked,
}: AdminArticleItemProps) {
  const staleDays = daysSinceUpdate(article);
  const isFeatured = featuredIndex !== null;
  const isCase = article.category === CASES_CATEGORY;
  const badgeLabel = isCase
    ? (article.caseData?.niche || 'Кейс')
    : (sectionOfArticle(article)?.short || article.category || 'Блог');

  const statusLabel = article.status === 'draft'
    ? 'черновик'
    : article.publishedAt && new Date(article.publishedAt) > new Date()
      ? 'план'
      : 'опубл.';

  const statusBadgeClass = article.status === 'draft'
    ? 'bg-yellow-500/20 text-yellow-300 border-yellow-500/30'
    : article.publishedAt && new Date(article.publishedAt) > new Date()
      ? 'bg-blue-500/20 text-blue-300 border-blue-500/30'
      : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30';

  return (
    <m.div
      layout
      transition={{ duration: 0.18, ease: 'easeOut' }}
      className="admin-article-card group flex flex-col justify-between rounded-xl border border-[var(--adm-border)] bg-[var(--adm-card)] overflow-hidden hover:border-[var(--adm-primary)]/40 hover:shadow-md transition-all"
    >
      <div>
        <div className="relative aspect-[16/10] w-full overflow-hidden bg-[var(--adm-muted)]">
          {article.image ? (
            <img
              {...articleImageAttributes(article.image, '(max-width: 639px) 90vw, 420px')}
              alt={article.title}
              loading="lazy"
              decoding="async"
              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[var(--adm-primary)]/10 via-[var(--adm-card)] to-[var(--adm-muted)] p-4 text-center">
              <Newspaper className="h-8 w-8 text-[var(--adm-fg)]/20" />
            </div>
          )}

          <div className="absolute inset-x-2 top-2 flex items-center justify-between gap-1 pointer-events-none">
            <span className="pointer-events-auto max-w-[70%] truncate rounded-md border border-black/20 bg-black/60 px-2 py-0.5 text-[11px] font-medium text-white/90 backdrop-blur-md">
              {badgeLabel}
            </span>
            <div className="pointer-events-auto flex items-center gap-1">
              {locked && (
                <span className="rounded-md border border-[var(--adm-primary)]/30 bg-[var(--adm-primary)]/80 px-1.5 py-0.5 text-[10px] font-semibold text-white backdrop-blur-md">
                  защита
                </span>
              )}
              <span className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold backdrop-blur-md ${statusBadgeClass}`}>
                {statusLabel}
              </span>
            </div>
          </div>

          {isFeatured && (
            <div className="absolute bottom-2 left-2 flex items-center gap-1 rounded-md bg-[var(--adm-primary-solid)] px-2 py-0.5 text-[11px] font-bold text-white shadow-sm">
              <Pin className="h-3 w-3" />
              <span>Главная #{featuredIndex + 1}</span>
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onMoveFeatured(article, -1); }}
                disabled={featuredSaving || featuredIndex === 0}
                className="p-0.5 rounded hover:bg-white/20 disabled:opacity-30 disabled:cursor-not-allowed"
                title="Выше на главной"
                aria-label="Выше на главной"
              >
                <ArrowUp className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onMoveFeatured(article, 1); }}
                disabled={featuredSaving || featuredIndex >= featuredCount - 1}
                className="p-0.5 rounded hover:bg-white/20 disabled:opacity-30 disabled:cursor-not-allowed"
                title="Ниже на главной"
                aria-label="Ниже на главной"
              >
                <ArrowDown className="w-3 h-3" />
              </button>
            </div>
          )}
        </div>

        <div className="p-3">
          <button
            type="button"
            onClick={() => onEdit(article)}
            className="text-left w-full font-semibold text-sm text-[var(--adm-fg)] line-clamp-2 hover:text-[var(--adm-primary)] transition-colors leading-snug"
            title={article.title}
            aria-label={`Редактировать: ${article.title}`}
          >
            {article.title}
          </button>
          <div className="mt-1 flex items-center gap-2 text-xs text-[var(--adm-fg)]/50">
            <span className="font-mono truncate max-w-[180px]">{article.slug}</span>
            <span>·</span>
            <span>{article.publishedAt ? new Date(article.publishedAt).toLocaleDateString('ru-RU') : 'Черновик'}</span>
          </div>

          {staleDays !== null && staleDays >= STALE_AFTER_DAYS && article.status !== 'draft' && (
            <div className="mt-2 text-[11px] text-amber-400 bg-amber-500/10 border border-amber-500/20 px-2 py-0.5 rounded-md inline-block">
              не обновлялась {formatStaleAge(staleDays)}
            </div>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between border-t border-[var(--adm-border)]/60 bg-[var(--adm-surface-subtle)] px-3 py-2 text-xs">
        <button
          type="button"
          onClick={() => onEdit(article)}
          className="font-medium text-[var(--adm-primary)] hover:underline flex items-center gap-1"
        >
          Редактировать
        </button>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onToggleFeatured(article)}
            disabled={!canFeature || featuredSaving}
            className={`p-1.5 rounded-lg ${isFeatured ? 'text-[var(--adm-primary)] bg-[var(--adm-primary)]/10' : 'text-[var(--adm-fg)]/50 hover:bg-[var(--adm-muted)]'} ${!canFeature ? 'opacity-40 cursor-not-allowed' : ''}`}
            title={!canFeature ? 'Кейсы на главную не закрепляются' : isFeatured ? 'Убрать с главной' : 'Закрепить на главной'}
            aria-pressed={isFeatured}
          >
            {isFeatured ? <Pin className="w-3.5 h-3.5" /> : <PinOff className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => onDuplicate(article)}
            disabled={locked}
            className="p-1.5 rounded-lg text-[var(--adm-fg)]/60 hover:bg-[var(--adm-muted)] disabled:opacity-40"
            title="Дублировать"
          >
            <Copy className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onDelete(article.slug)}
            disabled={locked}
            className="p-1.5 rounded-lg text-[var(--adm-danger)] hover:bg-[var(--adm-danger)]/10 disabled:opacity-40"
            title="Удалить"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </m.div>
  );
});

function useFilteredArticles(articles: Article[]) {
  const [query, setQuery] = useState('');
  // Поле откликается сразу, список догоняет: фильтр по сотням статей не
  // должен задерживать букву в поле.
  const deferredQuery = useDeferredValue(query);
  const filtered = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    if (!q) return articles;
    return articles.filter(a =>
      a.title.toLowerCase().includes(q) ||
      a.slug.toLowerCase().includes(q)
    );
  }, [articles, deferredQuery]);
  return { query, setQuery, filtered };
}

export default function Admin() {
  const confirmDialog = useConfirm();
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [password, setPassword] = useState('');
  const [twoFactorCode, setTwoFactorCode] = useState('');
  const [codeRequired, setCodeRequired] = useState(false);
  // Пока идёт проверка живой сессии, форму входа показывать нельзя: иначе она
  // мелькает на долю секунды у того, кто уже вошёл.
  const [sessionChecking, setSessionChecking] = useState(true);
  const [error, setError] = useState('');
  const [authLoading, setAuthLoading] = useState(false);
  const { articles, loading, forceRefreshAdminArticles, updateArticle, loadAdminArticle, removeArticle, setFeaturedArticles, scheduleArticles } = useArticles();
  const [editingArticle, setEditingArticle] = useState<Article | null>(null);
  const [slugManuallyEdited, setSlugManuallyEdited] = useState(false);
  const [savedArticleSnapshot, setSavedArticleSnapshot] = useState('');
  const [sourceLabel, setSourceLabel] = useState<string>('unknown');
  const navigate = useNavigate();
  const faqText = editingArticle?.faq?.map((item) => `${item.question}::${item.answer}`).join('\n') || '';
  const takeawaysText = editingArticle?.keyTakeaways?.join('\n') || '';
  const tagsText = editingArticle?.tags?.join('\n') || '';

  // Черновик порядка на время перетаскивания: список перестраивается на лету
  // (с анимацией), в базу порядок уходит один раз — при отпускании.


  const { query, setQuery, filtered } = useFilteredArticles(articles);
  const [adminSectionFilter, setAdminSectionFilter] = useState<'all' | 'blog' | 'cases'>('all');
  const [articleSubFilter, setArticleSubFilter] = useState<string>('');
  const [publicationFilter, setPublicationFilter] = useState<typeof publicationFilters[number][0]>('all');
  const [articleViewMode, setArticleViewMode] = useState<'list' | 'grid'>(() => {
    try {
      return (localStorage.getItem('ww_admin_articles_view') as 'list' | 'grid') || 'list';
    } catch {
      return 'list';
    }
  });
  const [articleSort, setArticleSort] = useState<'date-desc' | 'date-asc' | 'title-asc' | 'title-desc' | 'stale'>('date-desc');
  const [articleLimit, setArticleLimit] = useState(ARTICLE_PAGE_SIZE);

  useEffect(() => {
    setArticleLimit(ARTICLE_PAGE_SIZE);
  }, [query, adminSectionFilter, articleSubFilter, articleSort, publicationFilter]);

  const changeArticleViewMode = (mode: 'list' | 'grid') => {
    setArticleViewMode(mode);
    try {
      localStorage.setItem('ww_admin_articles_view', mode);
    } catch {}
  };
  const [adminView, setAdminView] = useState<AdminView>('dashboard');
  const [workspaceTarget, setWorkspaceTarget] = useState<WorkspaceTarget | undefined>();
  const reduceMotion = useReducedMotion();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  useAdminKeyboardShortcuts(useCallback(() => setShortcutsOpen((v) => !v), []));
  const currentArticleSnapshot = useMemo(() => snapshotArticle(editingArticle), [editingArticle]);
  const hasUnsavedChanges = Boolean(editingArticle && currentArticleSnapshot !== savedArticleSnapshot);
  // Через ref читают обработчики списка: так они остаются стабильными и не
  // перерисовывают 600 строк на каждое нажатие клавиши в редакторе.
  const hasUnsavedChangesRef = useRef(false);
  hasUnsavedChangesRef.current = hasUnsavedChanges;
  const editingArticleRef = useRef<Article | null>(null);
  editingArticleRef.current = editingArticle;
  const articleBodyRef = useRef<ArticleEditorHandle>(null);
  const getCurrentArticle = useCallback(() => {
    const article = editingArticleRef.current;
    if (!article) return null;
    const content = articleBodyRef.current?.getContent() ?? article.content;
    return content === article.content ? article : { ...article, content };
  }, []);

  // Ниши для подсказки в редакторе кейса: собираются из уже существующих кейсов,
  // новую нишу можно просто вписать — она появится в списке после сохранения.
  const knownNiches = useMemo(() => {
    const set = new Set<string>();
    articles.forEach((article) => {
      const niche = article.caseData?.niche?.trim();
      if (article.category === CASES_CATEGORY && niche) set.add(niche);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'ru'));
  }, [articles]);
  const isEditingProtected = Boolean(
    editingArticle && (
      isProtectedArticle(editingArticle) ||
      articles.some((article) => article.id === editingArticle.id && isProtectedArticle(article))
    )
  );
  const filteredBySection = useMemo(() => {
    const list = filtered.filter((article) => (
      adminSectionFilter === 'all'
        ? true
        : adminSectionFilter === 'cases'
          ? article.category === CASES_CATEGORY
          : article.category !== CASES_CATEGORY
    ));
    if (!articleSubFilter) return list;
    if (adminSectionFilter === 'cases') {
      return list.filter((a) => (a.caseData?.niche || '').trim() === articleSubFilter);
    }
    if (adminSectionFilter === 'blog') {
      return list.filter((a) => sectionOfArticle(a)?.id === articleSubFilter);
    }
    return list;
  }, [adminSectionFilter, articleSubFilter, filtered]);

  const publicationGroups = useMemo(() => {
    const groups: Record<ReturnType<typeof publicationStatus>, Article[]> = { published: [], draft: [], planned: [] };
    const now = Date.now();
    for (const article of filteredBySection) groups[publicationStatus(article, now)].push(article);
    return { ...groups, all: filteredBySection };
  }, [filteredBySection]);
  const sortedArticles = useMemo(() => {
    const copy = [...publicationGroups[publicationFilter]];
    const dateScore = (article: Article) => Date.parse(article.publishedAt || article.updatedAt || '') || 0;
    switch (articleSort) {
      case 'date-desc':
        return copy.sort((a, b) => (dateScore(b) - dateScore(a)) || ((b.id || 0) - (a.id || 0)));
      case 'date-asc':
        return copy.sort((a, b) => (dateScore(a) - dateScore(b)) || ((a.id || 0) - (b.id || 0)));
      case 'title-asc':
        return copy.sort((a, b) => a.title.localeCompare(b.title, 'ru'));
      case 'title-desc':
        return copy.sort((a, b) => b.title.localeCompare(a.title, 'ru'));
      case 'stale':
        return copy.sort((a, b) => (daysSinceUpdate(b) ?? -1) - (daysSinceUpdate(a) ?? -1));
      default:
        return copy;
    }
  }, [publicationGroups, publicationFilter, articleSort]);
  const visibleArticles = useMemo(() => sortedArticles.slice(0, articleLimit), [sortedArticles, articleLimit]);
  const articleStats = useMemo(() => {
    const drafts = articles.filter((article) => article.status === 'draft').length;
    const planned = articles.filter((article) => (
      article.status !== 'draft' &&
      article.publishedAt &&
      new Date(article.publishedAt) > new Date()
    )).length;
    return { drafts, planned };
  }, [articles]);
  const contentStats = useMemo(() => {
    const text = stripHtmlToText(editingArticle?.content || '');
    return {
      words: countWords(text),
      chars: text.length,
      seoTitle: (editingArticle?.seoTitle || '').length,
      seoDescription: (editingArticle?.seoDescription || '').length,
      description: (editingArticle?.description || '').length,
    };
  }, [editingArticle?.content, editingArticle?.description, editingArticle?.seoDescription, editingArticle?.seoTitle]);

  // Номер «сеанса» редактора: растёт при каждом открытии и закрытии. Долгие
  // операции (загрузка обложки) запоминают его и применяют результат только
  // к той статье, с которой начинались, — иначе обложка одной статьи
  // прилетала в другую.
  const editorSessionRef = useRef(0);
  const coverUploadRef = useRef(0);
  const [isUploadingCover, setIsUploadingCover] = useState(false);
  const savingArticleRef = useRef(false);
  const [isSavingArticle, setIsSavingArticle] = useState(false);

  // Запросы тела статьи не должны открывать редактор в другом разделе.
  const articleRequestRef = useRef(0);
  const openArticleEditor = useCallback((article: Article, options?: { dirty?: boolean; slugEdited?: boolean }) => {
    articleRequestRef.current += 1;
    editorSessionRef.current += 1;
    setIsUploadingCover(false);
    const draft = { ...article };
    setEditingArticle(draft);
    setSavedArticleSnapshot(options?.dirty ? '' : snapshotArticle(draft));
    setSlugManuallyEdited(Boolean(options?.slugEdited));
  }, []);

  const [editorBackups, setEditorBackups] = useState<EditorBackup[]>(() => readEditorBackups());

  /** Удаляет копию одной статьи — только её, а не копии соседей. */
  const clearEditorBackup = useCallback((key: string) => {
    try {
      localStorage.removeItem(key);
    } catch {
      // storage может быть недоступен — не критично
    }
    setEditorBackups((current) => current.filter((backup) => backup.key !== key));
  }, []);

  const saveEditorBackup = useCallback((article: Article) => {
    const key = editorBackupKey(article);
    try {
      const backup: EditorBackup = { key, article, savedAt: Date.now() };
      localStorage.setItem(key, JSON.stringify({ article, savedAt: backup.savedAt }));
      setEditorBackups((current) => [backup, ...current.filter((item) => item.key !== key)]);
    } catch {
      // Storage can be unavailable or full.
    }
  }, []);

  const articleExit = useBlocker(({ nextLocation }) => (
    !/^\/admin(?:\/|$)/.test(nextLocation.pathname)
    && (hasUnsavedChangesRef.current || getCurrentArticle() !== editingArticleRef.current)
  ));
  useEffect(() => {
    if (articleExit.state !== 'blocked') return;
    void confirmDialog({
      title: 'Выйти из редактора?',
      description: 'Изменения не сохранены на сайте. Перед выходом браузер попробует сохранить локальную копию.',
      confirmLabel: 'Выйти и оставить копию',
    }).then((confirmed) => {
      if (!confirmed) {
        articleExit.reset();
        return;
      }
      const current = getCurrentArticle();
      if (current && (hasUnsavedChangesRef.current || current !== editingArticleRef.current)) saveEditorBackup(current);
      articleExit.proceed();
    });
  }, [articleExit, confirmDialog, getCurrentArticle, saveEditorBackup]);

  // Автосохранение открытого черновика раз в ~800мс после изменений
  useEffect(() => {
    if (!editingArticle || !hasUnsavedChanges || isEditingProtected) return;
    const timer = window.setTimeout(() => saveEditorBackup(editingArticle), 800);
    return () => window.clearTimeout(timer);
  }, [editingArticle, hasUnsavedChanges, isEditingProtected, saveEditorBackup]);

  const closeArticleEditor = useCallback(async () => {
    if (hasUnsavedChanges || getCurrentArticle() !== editingArticleRef.current) {
      const confirmed = await confirmDialog({
        title: 'Закрыть редактор?',
        description: 'Есть несохранённые изменения — они пропадут.',
        confirmLabel: 'Закрыть без сохранения',
        tone: 'danger',
      });
      if (!confirmed) return;
    }
    editorSessionRef.current += 1;
    const closing = editingArticleRef.current;
    setIsUploadingCover(false);
    setEditingArticle(null);
    setSavedArticleSnapshot('');
    setSlugManuallyEdited(false);
    if (closing) clearEditorBackup(editorBackupKey(closing));
  }, [confirmDialog, hasUnsavedChanges, clearEditorBackup, getCurrentArticle]);

  /**
   * Страж несохранённого: тот же вопрос, что у «Отмены», но перед открытием
   * другой статьи. Раньше клик по соседней статье в списке или в календаре
   * молча стирал полчаса правок. Состояние читается через ref, поэтому страж
   * сам не меняется и не тянет перерисовку списка.
   */
  const confirmLeaveEditor = useCallback(async () => (
    (!hasUnsavedChangesRef.current && getCurrentArticle() === editingArticleRef.current) || confirmDialog({
      title: 'Перейти без сохранения?',
      description: 'Есть несохранённые изменения — они пропадут.',
      confirmLabel: 'Перейти без сохранения',
      tone: 'danger',
    })
  ), [confirmDialog, getCurrentArticle]);

  const refreshHealth = useCallback(async () => {
    try {
      const res = await fetch(`/api/health/content?_=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) return;
      const payload = await res.json().catch(() => null) as { source?: string } | null;
      if (payload?.source) setSourceLabel(payload.source);
    } catch { /* noop */ }
  }, []);

  // Header, command palette and directory all refresh the same publication list.
  // Deduplicate repeated clicks and surface failures instead of dropping a rejected promise.
  const [sessionExpired, setSessionExpired] = useState(false);
  const refreshingPublications = useRef(false);
  const [isRefreshingPublications, setIsRefreshingPublications] = useState(false);
  const refreshPublications = useCallback(async () => {
    if (refreshingPublications.current) return;
    refreshingPublications.current = true;
    setIsRefreshingPublications(true);
    try {
      await forceRefreshAdminArticles(password);
      await refreshHealth();
      notify.success('Публикации обновлены');
    } catch (error) {
      if (error instanceof AdminPublicationRequestError && isLostAdminSession('/api/admin/articles', error.status, { code: error.code, error: error.message }, Boolean(password))) {
        // The sign-in dialog already tells the owner this exact failure and
        // to retry after login. A duplicate toast covers its controls on short screens.
        setSessionExpired(true);
        return;
      }
      notify.error('Не удалось обновить публикации', 'Проверьте соединение и попробуйте ещё раз.');
    } finally {
      refreshingPublications.current = false;
      setIsRefreshingPublications(false);
    }
  }, [forceRefreshAdminArticles, password, refreshHealth]);

  useEffect(() => {
    if (!isAuthenticated) return;
    void refreshHealth();
  }, [isAuthenticated, refreshHealth]);

  // Смена раздела начинается сверху: иначе после длинной страницы новый раздел
  // открывается где-то в середине, и кажется, что он загрузился неправильно.
  useEffect(() => {
    if (!isAuthenticated) return;
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [adminView, adminSectionFilter, isAuthenticated]);

  // Сессия кончилась посреди работы (12 часов, не продлевается). Раньше
  // разделы сыпали «session_required», формы входа не было, а перезагрузка
  // теряла несохранённые правки. Перехват смотрит только на /api/admin/*.
  const passwordRef = useRef(password);
  passwordRef.current = password;

  useEffect(() => {
    if (!isAuthenticated) return undefined;
    const original = window.fetch;
    const wrapped: typeof window.fetch = async (input, init) => {
      const response = await original.call(window, input, init);
      if (response.status === 401) {
        const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
        const payload = await response.clone().json().catch(() => null) as { code?: unknown; error?: unknown } | null;
        if (isLostAdminSession(url, response.status, payload, Boolean(passwordRef.current))) setSessionExpired(true);
      }
      return response;
    };
    window.fetch = wrapped;
    return () => {
      if (window.fetch === wrapped) window.fetch = original;
    };
  }, [isAuthenticated]);

  // Возврат на вкладку: если сессии уже нет, а пароля в памяти тоже нет
  // (вкладку перезагружали), окно входа показывается заранее, а не после
  // первого отказа. С паролем в памяти решает перехват выше: без второго
  // фактора разделы работают по заголовку, и спрашивать нечего.
  useEffect(() => {
    if (!isAuthenticated) return undefined;
    const check = () => {
      if (document.visibilityState !== 'visible' || passwordRef.current) return;
      void fetchAdminSessionStatus().then((status) => {
        if (status === 'expired') setSessionExpired(true);
      });
    };
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  }, [isAuthenticated]);

  // Сессия с прошлого визита восстанавливается при открытии страницы.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const alive = await checkAdminSession();
      if (cancelled) return;
      if (alive) {
        void preloadAdminSection('dashboard');
        setIsAuthenticated(true);
        // Публикации грузятся и здесь, а не только после ввода пароля. Пока
        // перезагрузка разлогинивала, вход всегда шёл через форму и список
        // приходил вместе с ним. С появлением сессии перезагрузка оставляла
        // «Статьи» и «Кейсы» пустыми при полной базе — раздел уверенно
        // показывал ноль вместо тринадцати.
        //
        // Пароль здесь пуст: он живёт в памяти вкладки и перезагрузку не
        // переживает. Запрос всё равно проходит — действующую сессию
        // проверяет `api/admin/_middleware.ts` и сам подставляет пароль.
        //
        // Отказ обязан быть слышен: молча оставить список пустым — это ровно
        // тот «уверенный ноль вместо тринадцати», который здесь и чинится.
        forceRefreshAdminArticles(password).catch((requestError) => {
          const message = requestError instanceof Error ? requestError.message : 'неизвестная причина';
          notify.error('Не удалось загрузить публикации', message);
        });
      }
      setSessionChecking(false);
    })();
    return () => { cancelled = true; };
    // Пустой список зависимостей намеренный: проверка сессии выполняется один
    // раз при открытии страницы.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password.trim()) {
      setError('Введите пароль');
      return;
    }
    if (codeRequired && !twoFactorCode.trim()) {
      setError('Введите код из приложения');
      return;
    }
    setAuthLoading(true);
    try {
      const result = await adminLogin(password, twoFactorCode.trim());
      if (result.ok) {
        void preloadAdminSection('dashboard');
        // Вход не зависит от списка публикаций. Раньше ожидание списка стояло
        // до входа: хранилище статей не ответило — и экран писал «Ошибка
        // сети», хотя сервер пароль и код уже принял, а повтор с тем же кодом
        // упирался в «Этим кодом уже входили». Список грузится так же, как
        // при восстановлении сессии, а отказ слышен тостом.
        setIsAuthenticated(true);
        setTwoFactorCode('');
        setError('');
        forceRefreshAdminArticles(password).catch((requestError) => {
          const message = requestError instanceof Error ? requestError.message : 'неизвестная причина';
          notify.error('Не удалось загрузить публикации', message);
        });
      } else if (result.codeRequired) {
        // Пароль принят, остался второй шаг.
        setCodeRequired(true);
        setError('');
      } else {
        setTwoFactorCode('');
        setError(result.error || 'Не удалось войти');
      }
    } catch {
      setError('Ошибка сети. Попробуйте еще раз.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleTitleChange = (title: string) => {
    if (!editingArticle) return;
    const shouldAutogenerateSlug = !slugManuallyEdited && (!editingArticle.id || !editingArticle.slug);
    const newSlug = shouldAutogenerateSlug ? transliterate(title) : editingArticle.slug;
    setEditingArticle({ ...editingArticle, title, slug: newSlug });
  };

  const handleSlugChange = (slug: string) => {
    if (!editingArticle) return;
    setSlugManuallyEdited(true);
    setEditingArticle({ ...editingArticle, slug: slugDraft(slug) });
  };

  const handleContentChange = (html: string) => {
    setEditingArticle((current) => current ? { ...current, content: html } : current);
  };

  const uploadFile = async (file: File): Promise<string | null> => {
    const form = new FormData();
    try {
      // Обложка из генератора весит 1–2 МБ PNG: браузер пережимает её в WebP
      // и делает копии под разные экраны, чтобы статья не ждала пересборки.
      appendImageUpload(form, await prepareImageUpload(file));
      const uploadId = await uploadIdFor(file);
      if (uploadId) form.append('upload_id', uploadId);
      form.append('password', password);
      const res = await fetch('/api/admin/upload', {
        method: 'POST',
        headers: { 'X-Admin-Password': password },
        body: form,
        credentials: 'same-origin',
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => ({}));
        throw new Error(payload?.error || `HTTP ${res.status}`);
      }
      const data = await res.json();
      return data.url || null;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Неизвестная ошибка';
      notify.error('Файл не загрузился', message);
      return null;
    }
  };

  const handleSave = async (status: Article['status'] = 'published') => {
    if (!editingArticle || savingArticleRef.current || isUploadingCover) return;
    if (isEditingProtected) {
      notify.error('Статья защищена', 'Её нельзя сохранять, удалять или перетаскивать через админку.');
      return;
    }
    if (!editingArticle.title.trim()) {
      notify.error('Нужен заголовок', 'Без него статью нельзя сохранить.');
      return;
    }
    // Сохранить можно и не уходя из поля адреса: дефис в конце, который
    // остаётся на время набора, здесь срезается — сервер такой адрес не примет.
    const slug = transliterate(editingArticle.slug);
    if (!slug) {
      notify.error('Нужен адрес страницы', 'Заполните поле slug — это часть ссылки на статью.');
      return;
    }
    if (!String(editingArticle.category || '').trim()) {
      notify.error('Выберите раздел', 'Без раздела статью не найти в фильтре блога.');
      return;
    }

    const content = articleBodyRef.current?.getContent() ?? editingArticle.content;
    const normalizedArticle: Article = {
      ...editingArticle,
      content,
      status,
      title: editingArticle.title.trim(),
      slug,
      description: editingArticle.description?.trim() || '',
      seoTitle: editingArticle.seoTitle?.trim() || undefined,
      seoDescription: editingArticle.seoDescription?.trim() || undefined,
      tags: (editingArticle.tags || []).map((item) => item.trim()).filter(Boolean).slice(0, ARTICLE_MAX_TAGS),
      summary: editingArticle.summary?.trim() || editingArticle.description?.trim() || '',
      keyTakeaways: (editingArticle.keyTakeaways || []).map((item) => item.trim()).filter(Boolean),
      faq: (editingArticle.faq || [])
        .map((item) => ({ question: item.question.trim(), answer: item.answer.trim() }))
        .filter((item) => item.question && item.answer),
      // Закреплением на главной управляет только булавка в списке (свой
      // эндпоинт). Статья открыта давно, и её копия помнит старый порядок:
      // отправить его — значит вернуть снятую с главной статью обратно.
      // JSON.stringify поле без значения не отправляет.
      featuredOrder: undefined,
    };

    // Адрес занят другой статьёй — сервер ответил бы тем же, но лучше сказать
    // до отправки, чем после.
    const conflictingArticle = articles.find((article) => (
      article.slug === normalizedArticle.slug && article.id !== normalizedArticle.id
    ));
    if (conflictingArticle) {
      notify.error('Такой адрес уже занят', `Slug «${normalizedArticle.slug}» стоит у статьи «${conflictingArticle.title}». Выберите другой.`);
      return;
    }

    const session = editorSessionRef.current;
    const submittedCoverUpload = coverUploadRef.current;
    const submittedSnapshot = snapshotArticle({ ...editingArticle, content });
    savingArticleRef.current = true;
    setIsSavingArticle(true);
    try {
      // Уходит одна статья, а не весь список: id новой статье выдаёт сервер.
      // Новая статья (id 0) — создание: занятый адрес не перезапишется.
      // Открытая — правка той версии, что была загружена в редактор.
      // Поле даты пустое, а у открытой статьи дата была — значит, её очистили.
      const loadedPublishedAt = articles.find((article) => article.id === normalizedArticle.id)?.publishedAt;
      const saved = await updateArticle(normalizedArticle, password, normalizedArticle.id
        ? { mode: 'update', expectedUpdatedAt: editingArticle.updatedAt, clearPublishedAt: Boolean(loadedPublishedAt && !normalizedArticle.publishedAt) }
        : { mode: 'create' });
      if (!saved) {
        notify.error('Не удалось сохранить', 'Попробуйте ещё раз. Правки остались в редакторе.');
        return;
      }

      const latest = getCurrentArticle();
      if (latest && editorSessionRef.current === session) {
        clearEditorBackup(editorBackupKey(editingArticle));
        if (snapshotArticle(latest) === submittedSnapshot && coverUploadRef.current === submittedCoverUpload) {
          editorSessionRef.current += 1;
          setEditingArticle(null);
          setSavedArticleSnapshot('');
          setSlugManuallyEdited(false);
        } else {
          // Edits made after the request began stay open, under the ID the
          // server assigned if this was the first save of a new draft.
          setEditingArticle({
            ...latest,
            id: saved.id,
            slug: saved.slug,
            updatedAt: saved.updatedAt,
            status: latest.status === editingArticle.status ? saved.status : latest.status,
          });
          setSavedArticleSnapshot(snapshotArticle(saved));
        }
      }
      notify.success(status === 'draft' ? 'Черновик сохранён' : 'Опубликовано');
      // Статья уже сохранена; версия для истории — отдельная запись. Если она
      // не легла, владелец узнаёт об этом, а не обнаруживает пропуск в
      // истории потом (DA-56).
      const versionSaved = await fetch('/api/admin/article-versions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Admin-Password': password,
        },
        credentials: 'same-origin',
        body: JSON.stringify({ password, slug: saved.slug, article: saved }),
      }).then((response) => response.ok).catch(() => false);
      if (!versionSaved) {
        notify.info('Статья сохранена, но версия не попала в историю', 'Текст на сайте и в базе актуальный. Пропущена только запись в «Историю версий».');
      }
      void forceRefreshAdminArticles(password).catch((error: unknown) => {
        notify.error('Не удалось обновить список публикаций', error instanceof Error ? error.message : undefined);
      });
      void refreshHealth();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Неизвестная ошибка';
      console.error('Ошибка при сохранении:', err);
      notify.error('Ошибка при сохранении', message);
    } finally {
      savingArticleRef.current = false;
      setIsSavingArticle(false);
    }
  };

  const handleDelete = useCallback(async (slug: string) => {
    if (slug === PROTECTED_ARTICLE_SLUG) {
      notify.error('Статья защищена от удаления');
      return;
    }
    const confirmed = await confirmDialog({
      title: 'Удалить статью?',
      description: 'Публикация исчезнет с сайта. Действие необратимо.',
      confirmLabel: 'Удалить',
      tone: 'danger',
    });
    if (!confirmed) return;
    try {
      // Удаляется одна статья, а не переотправляется весь список: список в
      // памяти без текстов, и отправка его целиком затёрла бы тела соседей.
      await removeArticle(slug, password);
      setEditingArticle((current) => (current?.slug === slug ? null : current));
      notify.success('Статья удалена');
      await refreshHealth();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Неизвестная ошибка';
      notify.error('Ошибка при удалении', message);
    }
  }, [confirmDialog, password, refreshHealth, removeArticle]);

  // Список приходит без текстов: перед редактором статья догружается целиком.
  const openArticleForEdit = useCallback(async (article: Article, confirmed = false) => {
    // Повторный клик по уже открытой статье не перечитывает её с сервера:
    // свежая копия затёрла бы правки.
    if (isSameArticle(editingArticleRef.current, article)) return;
    if (!confirmed && !(await confirmLeaveEditor())) return;
    const requestId = ++articleRequestRef.current;
    const hasBody = !article._summary && Boolean(article.content);
    if (!article.slug || article.id === 0 || hasBody) {
      openArticleEditor(article);
      return;
    }
    try {
      const loaded = await loadAdminArticle(article.slug, password);
      if (articleRequestRef.current === requestId) openArticleEditor(loaded);
    } catch (err) {
      if (articleRequestRef.current !== requestId) return;
      const message = err instanceof Error ? err.message : 'Неизвестная ошибка';
      notify.error('Не удалось открыть статью', message);
    }
  }, [confirmLeaveEditor, loadAdminArticle, openArticleEditor, password]);

  const duplicateArticle = useCallback(async (article: Article) => {
    if (isProtectedArticle(article)) {
      notify.error('Защищённую статью нельзя дублировать');
      return;
    }
    if (!(await confirmLeaveEditor())) return;
    const requestId = ++articleRequestRef.current;
    let source = article;
    if (article._summary || !article.content) {
      try {
        source = await loadAdminArticle(article.slug, password);
        if (articleRequestRef.current !== requestId) return;
      } catch (err) {
        if (articleRequestRef.current !== requestId) return;
        const message = err instanceof Error ? err.message : 'Неизвестная ошибка';
        notify.error('Не удалось открыть статью', message);
        return;
      }
    }
    // Копия — всегда новый черновик без даты оригинала и без закрепления:
    // иначе копия опубликованной статьи уходила на сайт сразу и со старой датой.
    openArticleEditor({
      ...source,
      id: 0,
      slug: `${source.slug}-copy`,
      title: `${source.title} (копия)`,
      status: 'draft',
      publishedAt: undefined,
      updatedAt: undefined,
      featuredOrder: undefined,
      _summary: false,
      date: new Date().toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' }),
    }, { dirty: true, slugEdited: true });
  }, [confirmLeaveEditor, loadAdminArticle, openArticleEditor, password]);

  // Закреплённые на главной — в порядке владельца. Кейсы не закрепляются:
  // у них своя витрина, а карусель главной показывает только статьи.
  const featuredSlugs = useMemo(() => (
    articles
      .filter((article) => (
        !isCaseArticle(article)
        && Number.isInteger(article.featuredOrder)
        && Number(article.featuredOrder) > 0
      ))
      .sort((a, b) => Number(a.featuredOrder) - Number(b.featuredOrder))
      .map((article) => article.slug)
  ), [articles]);

  const [featuredSaving, setFeaturedSaving] = useState(false);
  const featuredSavingRef = useRef(false);
  const applyFeatured = useCallback(async (slugs: string[], successMessage: string) => {
    if (featuredSavingRef.current) return;
    featuredSavingRef.current = true;
    setFeaturedSaving(true);
    try {
      await setFeaturedArticles(slugs, password);
      notify.success(successMessage);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Неизвестная ошибка';
      notify.error('Не удалось сохранить закрепление', message);
    } finally {
      featuredSavingRef.current = false;
      setFeaturedSaving(false);
    }
  }, [password, setFeaturedArticles]);

  const toggleFeatured = useCallback((article: Article) => {
    if (isCaseArticle(article)) {
      notify.error('Кейсы на главную не закрепляются', 'У них своя витрина на главной.');
      return;
    }
    if (featuredSlugs.includes(article.slug)) {
      void applyFeatured(featuredSlugs.filter((slug) => slug !== article.slug), 'Убрано с главной');
      return;
    }
    if (featuredSlugs.length >= HOME_ARTICLES_LIMIT) {
      notify.error(`На главной не больше ${HOME_ARTICLES_LIMIT} статей`, 'Сначала уберите одну из закреплённых.');
      return;
    }
    void applyFeatured([...featuredSlugs, article.slug], 'Закреплено на главной');
  }, [applyFeatured, featuredSlugs]);

  const moveFeatured = useCallback((article: Article, direction: -1 | 1) => {
    const index = featuredSlugs.indexOf(article.slug);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= featuredSlugs.length) return;
    const next = [...featuredSlugs];
    [next[index], next[target]] = [next[target], next[index]];
    void applyFeatured(next, 'Порядок на главной обновлён');
  }, [applyFeatured, featuredSlugs]);

  const schedulePlan = useCallback(
    (items: ScheduleRequestItem[]) => scheduleArticles(items, password),
    [password, scheduleArticles],
  );

  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      const current = getCurrentArticle();
      if (current && (hasUnsavedChangesRef.current || current !== editingArticleRef.current)) {
        saveEditorBackup(current);
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [getCurrentArticle, saveEditorBackup]);

  const currentNavKey: AdminNavKey = adminView === 'articles'
    ? (adminSectionFilter === 'cases' ? 'cases' : 'articles')
    : adminView;
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const sidebar = document.getElementById('admin-sidebar');
      const active = sidebar?.querySelector<HTMLElement>('[aria-current="page"]');
      if (!sidebar || !active || !sidebar.clientHeight) return;
      const box = sidebar.getBoundingClientRect(), row = active.getBoundingClientRect();
      if (row.bottom > box.bottom - 8) sidebar.scrollTop += row.bottom - box.bottom + 8;
      else if (row.top < box.top + 8) sidebar.scrollTop -= box.top - row.top + 8;
    });
    return () => cancelAnimationFrame(frame);
  }, [currentNavKey]);
  // Разделы сгруппированы по смыслу: одиннадцать пунктов подряд читаются
  // как список без приоритетов, а группами глаз находит нужное сразу.
  //
  // Тип задан явно. С `as const` без него каждая группа получала свой кортеж
  // с литеральными ключами, flatMap не выводил общий элемент и весь список
  // разделов становился unknown — а вместе с ним и подсветка активного пункта,
  // и заголовок раздела, и палитра команд.
  type AdminNavItem = {
    readonly key: AdminNavKey;
    readonly label: string;
    readonly icon: LucideIcon;
  };
  const adminNavGroups: ReadonlyArray<{ readonly title: string; readonly items: readonly AdminNavItem[] }> = [
    {
      title: 'Работа',
      items: [
        { key: 'dashboard', label: 'Сегодня', icon: LayoutDashboard },
        { key: 'planner', label: 'Планер', icon: CalendarCheck },
        { key: 'launchpad', label: 'Чек-листы запуска', icon: Rocket },
      ],
    },
    {
      title: 'CRM',
      items: [
        { key: 'leads', label: 'Заявки', icon: Inbox },
        { key: 'clients', label: 'Клиенты', icon: Users },
        { key: 'projects', label: 'Проекты', icon: Briefcase },
      ],
    },
    {
      title: 'Финансы',
      items: [
        { key: 'finance', label: 'Финансы', icon: Wallet },
        { key: 'goals', label: 'Цели и деньги', icon: Target },
        { key: 'unit_econ', label: 'Юнит-экономика', icon: Calculator },
      ],
    },
    {
      title: 'Контент',
      items: [
        { key: 'articles', label: 'Статьи', icon: Newspaper },
        { key: 'cases', label: 'Кейсы', icon: Briefcase },
        { key: 'media', label: 'Медиатека', icon: Images },
        { key: 'content', label: 'Редактор сайта', icon: PanelsTopLeft },
      ],
    },
    {
      title: 'Аналитика',
      items: [
        { key: 'attribution', label: 'Воронка', icon: BarChart3 },
        { key: 'seo', label: 'SEO и Поиск', icon: Globe },
        { key: 'indexing', label: 'Индексация и Sitemap', icon: Radar },
        { key: 'report', label: 'Отчёт за месяц', icon: FileText },
      ],
    },
    {
      title: 'Мониторинг',
      items: [
        { key: 'meta', label: 'Meta CAPI', icon: Activity },
        { key: 'events', label: 'События', icon: Radio },
        { key: 'performance', label: 'Скорость', icon: Gauge },
      ],
    },
    {
      title: 'Система',
      items: [
        { key: 'alerts', label: 'Уведомления', icon: Bell },
        { key: 'audit', label: 'Журнал аудита', icon: History },
        { key: 'access', label: 'Доступ к страницам', icon: Lock },
        { key: 'migrations', label: 'Миграции', icon: Database },
        { key: 'health', label: 'Проверка', icon: Stethoscope },
      ],
    },
  ];
  const activeGroup = adminNavGroups.find((group) => group.items.some((item) => item.key === currentNavKey))!;
  const primaryNav: { key: AdminNavKey; label: string }[] = [
    { key: 'dashboard', label: 'Сегодня' },
    { key: 'planner', label: 'Планер' },
    { key: 'leads', label: 'CRM' },
    { key: 'finance', label: 'Финансы' },
    { key: 'articles', label: 'Статьи' },
    { key: 'attribution', label: 'Аналитика' },
    { key: 'meta', label: 'Мониторинг' },
    { key: 'alerts', label: 'Система' },
  ];
  const [directoryOpen, setDirectoryOpen] = useState(false);
  const primaryKey = currentNavKey === 'planner' || currentNavKey === 'launchpad' ? 'planner' : activeGroup.items[0].key;
  const topbarRef = useTopbarHeight();
  const primaryRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const bar = primaryRef.current;
    const current = bar?.querySelector<HTMLElement>('[aria-current]');
    if (!bar || !current) return;
    const revealActive = () => {
      if (bar.scrollWidth <= bar.clientWidth) return;
      const offset = current.getBoundingClientRect().left - bar.getBoundingClientRect().left;
      bar.scrollLeft += offset - (bar.clientWidth - current.offsetWidth) / 2;
    };
    revealActive();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(revealActive);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [primaryKey, isAuthenticated]);

  const adminNavigation = adminNavGroups.flatMap((group) => group.items);

  /**
   * Страж несохранённого в разделе. Раздел регистрирует функцию, которая
   * спрашивает подтверждение (или сразу отвечает «можно»), а оболочка зовёт
   * её перед любым уходом: меню, палитра, «Сегодня», «На сайт». Так «Редактор
   * сайта» не теряет правки при переходе — раньше вопроса не было, а раздел
   * размонтировался вместе с черновиком. Разделы при этом не держатся
   * смонтированными: это сломало бы анимацию появления (key по разделу).
   */
  const leaveGuardRef = useRef<(() => Promise<boolean>) | null>(null);
  const registerLeaveGuard = useCallback((guard: (() => Promise<boolean>) | null) => {
    leaveGuardRef.current = guard;
  }, []);
  const confirmLeaveSection = useCallback(async () => (
    leaveGuardRef.current ? leaveGuardRef.current() : true
  ), []);

  const isEditingArticleOpen = Boolean(editingArticle);
  useEffect(() => {
    if (adminView !== 'articles' || !isEditingArticleOpen) return undefined;
    registerLeaveGuard(confirmLeaveEditor);
    return () => registerLeaveGuard(null);
  }, [adminView, confirmLeaveEditor, isEditingArticleOpen, registerLeaveGuard]);

  const leaveArticleView = useCallback(() => {
    articleRequestRef.current += 1;
    if (adminView === 'articles' && isEditingArticleOpen) {
      const draft = getCurrentArticle();
      if (draft && (hasUnsavedChangesRef.current || draft !== editingArticleRef.current)) saveEditorBackup(draft);
      editorSessionRef.current += 1;
      setIsUploadingCover(false);
      setEditingArticle(null);
      setSavedArticleSnapshot('');
      setSlugManuallyEdited(false);
    }
  }, [adminView, isEditingArticleOpen, getCurrentArticle, saveEditorBackup]);

  const navigateWorkspace = useCallback((target: WorkspaceTarget) => {
    void (async () => {
      if (!(await confirmLeaveSection())) return;
      leaveArticleView();
      setWorkspaceTarget({ ...target, nonce: Date.now() });
      setAdminView(target.section);
    })();
  }, [confirmLeaveSection, leaveArticleView]);

  const navigateToAdminSection = async (destination: AdminNavKey) => {
    void preloadAdminSection(destination);
    // Возврат из редактора в список — тоже уход, даже в пределах «Статей».
    if (destination === currentNavKey && !isEditingArticleOpen && !workspaceTarget) return;
    if (!(await confirmLeaveSection())) return;
    leaveArticleView();
    setWorkspaceTarget(undefined);
    if (destination === 'articles' || destination === 'cases') {
      setArticleSubFilter('');
      setAdminSectionFilter(destination === 'cases' ? 'cases' : 'blog');
      setAdminView('articles');
      return;
    }
    setAdminView(destination);
  };

  const createArticleDraft = useCallback(async (category: string, confirmed = false) => {
    if (!confirmed && !(await confirmLeaveEditor())) return;
    openArticleEditor({
      id: 0, slug: '', title: '', category, readTime: '5 мин',
      date: new Date().toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' }),
      description: '', summary: '', keyTakeaways: [], faq: [], tags: [], content: '', image: '',
      status: 'published',
    }, { dirty: true });
  }, [confirmLeaveEditor, openArticleEditor]);

  /**
   * Черновик кейса, собранный из помесячных результатов клиента.
   *
   * Раздел «Клиенты» считает числа, а редактор статей умеет их показывать —
   * здесь эти два места встречаются. Публикация не происходит: создаётся
   * черновик, который владелец дописывает своими словами и публикует сам.
   */
  const createCaseFromClient = async (payload: { caseData: CaseData; outline: string; title: string }) => {
    if (!(await confirmLeaveSection()) || !(await confirmLeaveEditor())) return false;
    setWorkspaceTarget(undefined);
    setAdminSectionFilter('cases');
    setAdminView('articles');
    openArticleEditor({
      id: 0,
      slug: '',
      title: payload.title,
      category: CASES_CATEGORY,
      readTime: '5 мин',
      date: new Date().toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' }),
      description: '',
      summary: '',
      keyTakeaways: [],
      faq: [],
      tags: [],
      content: payload.outline,
      image: '',
      // Черновик, а не публикация: цифры посчитаны, но история кейса ещё не
      // написана, и выкладывать такое на сайт нельзя.
      status: 'draft',
      caseData: payload.caseData,
    }, { dirty: true });
    notify.success('Черновик кейса собран', 'Цифры подставлены — допишите историю и опубликуйте');
    return true;
  };

  const openArticleFromPalette = useCallback(async (article: Article) => {
    if (isSameArticle(editingArticleRef.current, article)) return;
    if (!(await confirmLeaveSection())) return;
    leaveArticleView();
    setAdminSectionFilter(article.category === CASES_CATEGORY ? 'cases' : 'blog');
    setArticleSubFilter('');
    setAdminView('articles');
    void openArticleForEdit(article, true);
  }, [confirmLeaveSection, leaveArticleView, openArticleForEdit]);

  /** Уход на публичный сайт — тоже уход из раздела. */
  const openSite = () => {
    void (async () => {
      if (await confirmLeaveSection()) navigate('/');
    })();
  };

  // «Выйти» был только в разделе «Проверка» (CL-17): на чужом компьютере его
  // не найти. Теперь он есть в палитре (с телефона — через кнопку поиска) и
  // внизу бокового меню. Несохранённые правки спрашиваются, как при уходе.
  const signOut = () => {
    void (async () => {
      if (!(await confirmLeaveSection())) return;
      try {
        const response = await fetch('/api/admin/auth', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ action: 'logout' }),
        });
        const payload = await response.json().catch(() => null) as { success?: boolean } | null;
        if (response.ok && payload?.success) {
          window.location.reload();
          return;
        }
      } catch {
        // ниже — общее сообщение
      }
      notify.error('Не удалось выйти', 'Проверьте связь и попробуйте ещё раз.');
    })();
  };

  // Пункты палитры собираются один раз на список, а не на каждое нажатие
  // клавиши в редакторе: при 600 статьях это 600 объектов за рендер.
  const paletteItems = useMemo(() => sortArticlesForPalette(articles).map((article) => ({
    id: `article-${article.slug}`,
    label: article.title || 'Без названия',
    // Slug уникален — он же не даёт совпасть двум одинаковым заголовкам.
    searchText: `${article.title} ${article.slug}`,
    hint: article.category === CASES_CATEGORY ? 'кейс' : 'статья',
    icon: article.category === CASES_CATEGORY ? <Briefcase /> : <Newspaper />,
    run: () => { void openArticleFromPalette(article); },
  })), [articles, openArticleFromPalette]);

  const commandGroups: AdminCommandGroup[] = [
    {
      heading: 'Разделы',
      items: adminNavigation.map((item) => ({
        id: `nav-${item.key}`,
        label: item.label,
        keywords: ADMIN_NAV_KEYWORDS[item.key],
        icon: <item.icon />,
        run: () => { void navigateToAdminSection(item.key); },
      })),
    },
    {
      heading: 'Действия',
      items: [
        {
          id: 'shortcuts',
          label: 'Горячие клавиши (?)',
          searchText: 'Горячие клавиши шорткаты справка клавиатура помощь',
          keywords: ['шорткаты', 'горячие клавиши', 'shortcuts', 'клавиатура', 'help', 'помощь'],
          icon: <Keyboard />,
          run: () => setShortcutsOpen(true),
        },
        {
          id: 'new-article',
          label: 'Написать статью',
          keywords: ['новая', 'создать', 'пост', 'блог'],
          icon: <Plus />,
          run: () => {
            void (async () => {
              if (!(await confirmLeaveSection())) return;
              leaveArticleView();
              setAdminSectionFilter('blog');
              setAdminView('articles');
              void createArticleDraft('', true);
            })();
          },
        },
        {
          id: 'new-case',
          label: 'Добавить кейс',
          keywords: ['новый', 'создать', 'портфолио'],
          icon: <Briefcase />,
          run: () => {
            void (async () => {
              if (!(await confirmLeaveSection())) return;
              leaveArticleView();
              setAdminSectionFilter('cases');
              setAdminView('articles');
              void createArticleDraft(CASES_CATEGORY, true);
            })();
          },
        },
        {
          id: 'refresh',
          label: 'Обновить публикации',
          keywords: ['перезагрузить', 'обновить', 'refresh'],
          icon: <RefreshCw />,
          run: () => { void refreshPublications(); },
        },
        {
          id: 'open-site',
          label: 'Открыть сайт',
          keywords: ['сайт', 'главная', 'публичная'],
          icon: <ExternalLink />,
          run: openSite,
        },
        {
          id: 'sign-out',
          label: 'Выйти из админки',
          keywords: ['выход', 'выйти', 'logout', 'сессия'],
          icon: <LogOut />,
          run: signOut,
        },
      ],
    },
    {
      heading: 'CRM и Сделки',
      items: [
        {
          id: 'crm-leads',
          label: 'Все сделки в CRM',
          searchText: 'Все сделки в CRM лиды клиенты контакты воронка',
          keywords: ['crm', 'сделки', 'лиды', 'воронка'],
          icon: <Inbox />,
          run: () => { void navigateToAdminSection('leads'); },
        },
        {
          id: 'crm-overdue',
          label: 'Просроченные напоминания',
          searchText: 'Просроченные сделки напоминания дедлайн',
          keywords: ['просроченные', 'дедлайн', 'overdue'],
          icon: <Clock3 />,
          run: () => { navigateWorkspace({ section: 'leads', due: 'overdue' }); },
        },
        {
          id: 'crm-nostep',
          label: 'Сделки без следующего шага',
          searchText: 'Сделки без следующего шага зависшие касания',
          keywords: ['без шага', 'зависшие', 'касание'],
          icon: <AlertTriangle />,
          run: () => { navigateWorkspace({ section: 'leads', due: 'none' }); },
        },
        {
          id: 'crm-won',
          label: 'Выигранные сделки',
          searchText: 'Выигранные сделки оплаченные клиенты успех',
          keywords: ['выиграно', 'успех', 'оплата', 'won'],
          icon: <CheckCircle2 />,
          run: () => { navigateWorkspace({ section: 'leads', stage: 'won' }); },
        },
        {
          id: 'crm-clients',
          label: 'Постоянные клиенты (Абонентка)',
          searchText: 'Постоянные клиенты абонентка договор продление',
          keywords: ['клиенты', 'договор', 'абонентка', 'clients'],
          icon: <Users />,
          run: () => { void navigateToAdminSection('clients'); },
        },
      ],
    },
    {
      heading: 'Медиатека и файлы',
      items: [
        {
          id: 'media-all',
          label: 'Открыть медиатеку',
          searchText: 'Открыть медиатеку все файлы картинки загрузки',
          keywords: ['медиа', 'картинки', 'изображения', 'файлы', 'media'],
          icon: <Images />,
          run: () => { void navigateToAdminSection('media'); },
        },
        {
          id: 'media-heavy',
          label: 'Тяжёлые файлы (> 500 КБ)',
          searchText: 'Тяжёлые файлы медиатеки больше 500 КБ оптимизация',
          keywords: ['тяжелые', 'большие', 'вес', 'оптимизация'],
          icon: <Images />,
          run: () => { navigateWorkspace({ section: 'media', mediaFilter: 'heavy' }); },
        },
        {
          id: 'media-unused',
          label: 'Неиспользуемые файлы',
          searchText: 'Неиспользуемые файлы кандидаты на удаление очистка',
          keywords: ['мусор', 'кандидаты', 'очистка', 'удалить'],
          icon: <Trash2 />,
          run: () => { navigateWorkspace({ section: 'media', mediaFilter: 'unused' }); },
        },
      ],
    },
    {
      heading: 'Публикации',
      // Все публикации, а не первые 60: cmdk фильтрует сам, и 600 строк для
      // него немного. Без запроса палитра показывает 60 самых свежих.
      items: paletteItems,
      emptyQueryLimit: 60,
    },
  ];

  if (!isAuthenticated && sessionChecking) {
    return (
      <AdminThemeProvider>
        <SEO title="Admin" description="Admin panel" url="/admin" noIndex />
        <main className="admin-login ym-disable-keys ym-hide-content">
          <div className="admin-login__card">
            <div className="admin-login__head">
              <WhaleMark size="var(--adm-login-whale-size)" className="admin-brand-whale" priority />
            </div>
            <p className="admin-login__note">Проверяю сессию…</p>
          </div>
        </main>
      </AdminThemeProvider>
    );
  }

  if (!isAuthenticated) {
    return (
      <AdminThemeProvider>
        <SEO title="Admin" description="Admin panel" url="/admin" noIndex />
        <main className="admin-login ym-disable-keys ym-hide-content">
          <m.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.32, ease: [0.2, 0, 0, 1] }}
            className="admin-login__card"
          >
            <div className="admin-login__head">
              <WhaleMark size="var(--adm-login-whale-size)" className="admin-brand-whale" priority />
              {/* Кнопки «Клавиши» здесь больше нет: до входа ни одно сочетание
                  не работает, а окно справки на этом экране даже не смонтировано —
                  кнопка ничего не открывала. Внутри админки справка — по «?» и
                  в палитре Ctrl+K. */}
              <AdminThemeToggleButton />
            </div>
            <h1 className="admin-login__title">Вход в админку</h1>
            <p className="admin-login__note">Сайт, заявки и отчёты Whale Wizard.</p>
            <form onSubmit={handleLogin} className="admin-login__form">
              <input
                type="text"
                name="username"
                autoComplete="username"
                defaultValue="admin@whalewzrd.com"
                readOnly
                tabIndex={-1}
                aria-hidden="true"
                className="sr-only"
              />
              <div className="admin-field">
                <label htmlFor="admin-password" className="admin-label">Пароль</label>
                <input
                  id="admin-password"
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  placeholder="Введите пароль"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="admin-input"
                  autoFocus
                />
              </div>
              {codeRequired && (
                <div className="admin-field">
                  <label htmlFor="admin-2fa-code" className="admin-label">Код из приложения</label>
                  <input
                    id="admin-2fa-code"
                    name="one-time-code"
                    type="text"
                    // Не numeric: резервный код состоит из букв и дефиса, а
                    // цифровая клавиатура iPhone их не набирает. Автозамена
                    // выключена, чтобы телефон не правил hex-код на слова.
                    inputMode="text"
                    autoComplete="one-time-code"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    // Резервный код длиннее шести цифр, поэтому жёсткого
                    // ограничения по длине здесь нет.
                    placeholder="6 цифр или резервный код"
                    value={twoFactorCode}
                    onChange={(e) => setTwoFactorCode(e.target.value)}
                    className="admin-input"
                    autoFocus
                  />
                  <p className="admin-login__note">Google Authenticator на телефоне. Если телефона нет — введите один из резервных кодов.</p>
                </div>
              )}
              {error && <p className="admin-login__error" role="alert">{error}</p>}
              <button type="submit" disabled={authLoading} className="admin-button admin-button--primary admin-login__submit">
                <LogIn aria-hidden="true" /> {authLoading ? 'Проверяю' : 'Войти'}
              </button>
            </form>
          </m.div>
        </main>
      </AdminThemeProvider>
    );
  }

  return (
    <AdminThemeProvider writing={adminView === 'articles' && isEditingArticleOpen}>
      <SEO title="Admin" description="Admin panel" url="/admin" noIndex />
      <AdminCommandHost open={paletteOpen} onOpenChange={setPaletteOpen} groups={commandGroups} password={password} onNavigate={navigateWorkspace} />
      <AdminShortcutsModal open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
      <AdminSessionDialog
        open={sessionExpired}
        initialPassword={password}
        onClose={() => setSessionExpired(false)}
        onRestored={(restored) => {
          setPassword(restored);
          setSessionExpired(false);
          notify.success('Вход восстановлен', 'Повторите последнее действие');
        }}
      />
      {/* data-section красит обложку раздела и активный пункт меню: пара тонов
          задана в admin-theme.css, а не здесь, поэтому цвет и разметка не
          расходятся при добавлении раздела. */}
      <div className="admin-app ym-disable-keys ym-hide-content" data-section={currentNavKey} data-writing={adminView === 'articles' && isEditingArticleOpen}>
        {/*
          Световая волна при смене раздела. key по разделу обязателен:
          CSS-анимация запускается на монтировании узла, и без пересоздания
          она проиграла бы один раз за загрузку страницы, а не на каждом
          переходе.
        */}
        <span className="admin-sweep" key={`sweep-${currentNavKey}`} aria-hidden="true" />
        <header className="admin-topbar" ref={topbarRef}>
          <div className="admin-topbar__inner">
            <AdminPanelToggle />
            <div className="admin-topbar__brand">
              <WhaleMark size="var(--adm-header-whale-size)" className="admin-brand-whale" priority />
              <span className="admin-topbar__brand-copy">
                <span className="admin-topbar__brand-name">Whale Wizard</span>
              </span>
            </div>

            <nav ref={primaryRef} className="orbit-primary" aria-label="Основные разделы">
              {primaryNav.map(({ key, label }) => (
                <button key={key} type="button" data-primary={key} aria-current={key === primaryKey ? 'true' : undefined}
                  onPointerEnter={() => { void preloadAdminSection(key); }}
                  onFocus={() => { void preloadAdminSection(key); }}
                  onClick={() => { void navigateToAdminSection(key); }}>{label}</button>
              ))}
            </nav>
            <Dialog.Root open={directoryOpen} onOpenChange={setDirectoryOpen}>
              <Dialog.Trigger asChild>
                <button type="button" className="orbit-all" aria-label="Все разделы" title="Все разделы">
                  <Grid3X3 aria-hidden /><span>Все разделы</span>
                </button>
              </Dialog.Trigger>
              <Dialog.Portal>
                <Dialog.Overlay className="orbit-shade" />
                <Dialog.Content className="orbit-directory" aria-describedby={undefined}>
                  <div className="orbit-directory__head">
                    <Dialog.Title>Все разделы</Dialog.Title>
                    <Dialog.Close className="orbit-close" aria-label="Закрыть"><X aria-hidden /></Dialog.Close>
                  </div>
                  <div className="orbit-directory__groups">
                    {adminNavGroups.map((group) => (
                      <section key={group.title}>
                        <h3>{group.title}</h3>
                        {group.items.map((item) => (
                          <Dialog.Close key={item.key} asChild>
                            <button type="button" data-destination={item.key} aria-current={currentNavKey === item.key ? 'page' : undefined}
                              onClick={() => { void navigateToAdminSection(item.key); }}>
                              <item.icon aria-hidden />{item.label}
                            </button>
                          </Dialog.Close>
                        ))}
                      </section>
                    ))}
                  </div>
                  <div className="orbit-directory__foot">
                    <Dialog.Close asChild><button type="button" onClick={openSite}><ExternalLink aria-hidden />На сайт</button></Dialog.Close>
                    <Dialog.Close asChild><button type="button" onClick={() => setShortcutsOpen(true)}><Keyboard aria-hidden />Клавиши</button></Dialog.Close>
                    <Dialog.Close asChild><button type="button" disabled={isRefreshingPublications} onClick={() => { void refreshPublications(); }}><RefreshCw aria-hidden />Обновить публикации</button></Dialog.Close>
                    <Dialog.Close asChild><button type="button" onClick={signOut}><LogOut aria-hidden />Выйти</button></Dialog.Close>
                  </div>
                </Dialog.Content>
              </Dialog.Portal>
            </Dialog.Root>

            <div className="admin-topbar__actions">
              <button
                type="button"
                onClick={() => { void navigateToAdminSection('alerts'); }}
                className={`admin-button admin-button--quiet ${adminView === 'alerts' ? 'admin-button--active' : ''}`}
                title="Центр уведомлений и алертов"
                aria-label="Центр уведомлений и алертов"
              >
                <Bell aria-hidden="true" />
                <span className="admin-topbar__label">Алерты</span>
              </button>
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                className="admin-button admin-button--quiet admin-topbar__search"
                title="Поиск и команды (Ctrl+K)"
                aria-label="Поиск и команды"
              >
                <Search aria-hidden="true" />
                <span className="admin-topbar__label">Найти</span>
                <kbd className="admin-topbar__kbd" aria-hidden="true">Ctrl K</kbd>
              </button>
              <button
                type="button"
                onClick={() => { void refreshPublications(); }}
                disabled={isRefreshingPublications}
                aria-busy={isRefreshingPublications}
                data-toolbar-action="refresh"
                className="admin-button admin-button--quiet"
                aria-label="Обновить публикации"
                title={`Обновить публикации. Источник контента: ${sourceLabel}`}
              >
                <RefreshCw aria-hidden="true" /> <span className="admin-topbar__label">Обновить публикации</span>
              </button>
              <AdminThemeToggleButton />
              <button type="button" onClick={openSite} aria-label="Открыть сайт" className="admin-button admin-button--quiet" title="Открыть сайт">
                <ExternalLink aria-hidden="true" /> <span className="admin-topbar__label">На сайт</span>
              </button>
            </div>
          </div>
        </header>

        <div className="admin-app__body">
          <aside className="admin-sidebar" id="admin-sidebar">
            <div className="admin-sidebar__head">
              <span className="admin-sidebar__head-label">Разделы</span>
              <AdminSidebarCollapseButton />
            </div>
            <nav aria-label="Разделы админки" className="admin-sidebar__nav">
              {adminNavGroups.map((group) => (
                <div className="admin-sidebar__group" key={group.title}>
                  <p className="admin-sidebar__group-title">{group.title}</p>
                  {group.items.map((item) => {
                    const badgeCount = item.key === 'articles' && articleStats.drafts > 0 ? articleStats.drafts : undefined;
                    return (
                      <button
                        type="button"
                        key={item.key}
                        onClick={() => { void navigateToAdminSection(item.key); }}
                        onPointerEnter={() => { void preloadAdminSection(item.key); }}
                        onFocus={() => { void preloadAdminSection(item.key); }}
                        aria-current={currentNavKey === item.key ? 'page' : undefined}
                        className="admin-sidebar__link"
                        data-page={item.key}
                        aria-label={item.label}
                        title={item.label}
                      >
                        <span className="admin-sidebar__icon" aria-hidden="true"><item.icon /></span>
                        <span className="admin-sidebar__label">{item.label}</span>
                        {badgeCount !== undefined ? (
                          <span className="admin-sidebar__badge" aria-label={`Черновиков: ${badgeCount}`}>
                            {badgeCount}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              ))}
            </nav>
            <AdminDensitySwitch />
            <p className="admin-sidebar__foot">Источник контента: {sourceLabel}</p>
            <button type="button" className="admin-sidebar__signout" onClick={signOut} aria-label="Выйти из админки" title="Выйти из админки">
              <LogOut aria-hidden="true" /> <span>Выйти</span>
            </button>
          </aside>

          <main className="admin-content">
            {/*
              key по разделу заставляет React пересобрать поддерево при
              переключении — иначе браузер считает узлы теми же самыми и
              анимация появления проигрывается только один раз за загрузку.
            */}
            <div className="admin-content__inner" key={currentNavKey}>
              {currentNavKey !== 'dashboard' && !(adminView === 'articles' && isEditingArticleOpen) && (
                <nav className="orbit-secondary" aria-label={activeGroup.title}>
                  {activeGroup.items.map((item) => (
                    <button key={item.key} type="button" data-secondary={item.key}
                      aria-current={item.key === currentNavKey ? 'page' : undefined}
                      onPointerEnter={() => { void preloadAdminSection(item.key); }}
                      onClick={() => { void navigateToAdminSection(item.key); }}>
                      <item.icon aria-hidden />{item.label}
                      {item.key === 'articles' && articleStats.drafts > 0 && <small title="Черновики">{articleStats.drafts}</small>}
                    </button>
                  ))}
                  {adminView === 'planner' && <div id="planner-switch-slot" />}
                </nav>
              )}
            <WorkspaceGuardContext.Provider value={registerLeaveGuard}>
            {workspaceTarget?.returnTo && <button type="button" className="admin-button admin-button--quiet ws-return" onClick={()=>navigateWorkspace(workspaceTarget.returnTo!)}><ArrowLeft aria-hidden /> Назад</button>}
            <AdminSectionErrorBoundary sectionKey={adminView}>
            <Suspense fallback={<AdminSectionSkeleton />}>
              <m.div
                key={adminView}
                className="min-w-0"
                initial={false}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: reduceMotion ? 0 : 0.26, ease: [0.22, 0.61, 0.36, 1] }}
              >
              {adminView === 'dashboard' && (
                <AdminToday
                  password={password}
                  onWorkspaceNavigate={navigateWorkspace}
                  onNavigate={(destination) => {
                    void (async () => {
                      if (!(await confirmLeaveSection())) return;
                      if (destination === 'articles') {
                        setAdminSectionFilter('all');
                        setAdminView('articles');
                      } else {
                        setAdminView(destination);
                      }
                    })();
                  }}
                />
              )}
              {adminView === 'planner' && <PlannerHome password={password} target={workspaceTarget} onWorkspaceNavigate={navigateWorkspace} />}
              {adminView === 'projects' && <AdminWorkspace password={password} target={workspaceTarget} onNavigate={navigateWorkspace} onRegisterLeaveGuard={registerLeaveGuard} />}
              {adminView === 'launchpad' && <AdminLaunchpad />}
              {adminView === 'unit_econ' && <AdminUnitEconomics />}
              {adminView === 'audit' && (
                <AdminAuditTrail
                  password={password}
                  onOpenLead={(leadId) => { navigateWorkspace({ section: 'leads', leadId }); }}
                />
              )}
              {adminView === 'alerts' && (
                <AdminAlerts
                  standalone
                  password={password}
                  onNavigate={(destination) => { void navigateToAdminSection(destination as AdminNavKey); }}
                />
              )}
              {adminView === 'alerts' && <RulePreview password={password} onNavigate={navigateWorkspace} />}
              {adminView === 'goals' && <AdminGoals password={password} />}
              {adminView === 'report' && <AdminReport password={password} />}
              {adminView === 'attribution' && <AdminAttribution password={password} onNavigate={navigateWorkspace} creative={workspaceTarget?.creative} />}
              {adminView === 'seo' && <AdminSearchConsole password={password} onOpenIndexing={() => { void navigateToAdminSection('indexing'); }} />}
              {adminView === 'indexing' && <AdminIndexing password={password} />}
              {adminView === 'meta' && <AdminMetaCenter password={password} />}
              {adminView === 'performance' && <AdminPerformance password={password} />}
              {adminView === 'content' && <AdminContentControl password={password} onRegisterLeaveGuard={registerLeaveGuard} />}
              {adminView === 'leads' && <AdminLeads password={password} target={workspaceTarget} onNavigate={navigateWorkspace} onOpenClients={(leadId) => navigateWorkspace({ section: 'clients', leadId })} />}
              {adminView === 'clients' && (
                <AdminClients
                  password={password}
                  target={workspaceTarget}
                  onNavigate={navigateWorkspace}
                  onRegisterLeaveGuard={registerLeaveGuard}
                  onOpenLead={(leadId) => navigateWorkspace({ section: 'leads', leadId })}
                  onCreateCase={createCaseFromClient}
                />
              )}
              {adminView === 'finance' && <AdminFinance password={password} target={workspaceTarget} onNavigate={navigateWorkspace} onRegisterLeaveGuard={registerLeaveGuard} />}
              {adminView === 'media' && <AdminMedia password={password} articles={articles} target={workspaceTarget}
                onCreative={({url,name})=>navigateWorkspace({section:'attribution',creative:{url,name},returnTo:{section:'media'}})} />}
              {adminView === 'access' && <AdminPageLocks password={password} />}
              {adminView === 'events' && <AdminDataLayer />}
              {adminView === 'migrations' && <AdminMigrations password={password} />}
              {adminView === 'health' && (
                <div className="admin-stack admin-stack--lg">
                  {/* Настройки входа живут рядом с остальными проверками
                      здоровья: это тоже «всё ли в порядке», а не отдельный
                      раздел меню. */}
                  <h1 className="sr-only">Проверка сайта и безопасность</h1>
                  <AdminSecurity />
                  <AdminHealth password={password} />
                </div>
              )}

              {adminView === 'articles' && (
          <div className={`admin-editor-layout ${editingArticle ? 'is-editing' : 'is-browsing'}`}>
            <div className="admin-editor-list p-4 h-fit rounded-2xl bg-[var(--adm-card)] border border-[var(--adm-border)]">
              <div className="admin-publications-header">
                <h2 className="admin-title">
                  <AdminSelect
                    className="publication-kind"
                    ariaLabel="Тип публикации"
                    value={adminSectionFilter}
                    onValueChange={(value) => {
                      setAdminSectionFilter(value as typeof adminSectionFilter);
                      setArticleSubFilter('');
                    }}
                    options={[
                      { value: 'all', label: 'Все публикации' },
                      { value: 'blog', label: 'Статьи' },
                      { value: 'cases', label: 'Кейсы' },
                    ]}
                  />
                </h2>
                <div className="publication-search">
                  <Search aria-hidden="true" />
                  <input
                    id="admin-articles-search"
                    name="articlesSearch"
                    aria-label="Поиск публикаций"
                    type="search"
                    placeholder="Поиск по названию или адресу"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    className="admin-input"
                  />
                </div>
                <button type="button" onClick={() => {
                  // Раздел новой статьи подстраивается под активный фильтр:
                  // включён фильтр «Кейсы» — сразу создаём кейс
                  void createArticleDraft(adminSectionFilter === 'cases' ? CASES_CATEGORY : '');
                }} className="admin-button admin-button--primary admin-publications-create" aria-label="Создать публикацию" title="Создать публикацию">
                  <Plus className="w-4 h-4" />
                  <span>Создать публикацию</span>
                </button>
              </div>
              {!editingArticle && editorBackups.length > 0 && (
                <div className="grid gap-2 mb-4">
                  {editorBackups.map((backup) => (
                    <div key={backup.key} role="group" aria-label="Автосохранённый черновик" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-yellow-500/30 bg-yellow-500/10 px-4 py-3">
                      <div className="min-w-0 break-words text-sm text-[var(--adm-fg)]/85">
                        <p className="font-semibold">{backup.article.title || 'Без названия'}</p>
                        <p className="mt-1 text-xs text-[var(--adm-fg)]/70">Автосохранение · {new Date(backup.savedAt).toLocaleString('ru-RU')}</p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          onClick={() => openArticleEditor(backup.article, { dirty: true, slugEdited: true })}
                          className="rounded-lg bg-[var(--adm-primary-solid)] px-4 py-2 text-sm font-medium text-white hover:opacity-90 transition-opacity"
                        >
                          Восстановить
                        </button>
                        <button
                          onClick={() => { void confirmDialog({ title: 'Удалить автосохранённый черновик?', description: 'Восстановить его после этого будет нельзя.', confirmLabel: 'Удалить', tone: 'danger' }).then((ok) => { if (ok) clearEditorBackup(backup.key); }); }}
                          className="rounded-lg border border-[var(--adm-border)] px-4 py-2 text-sm text-[var(--adm-fg)]/70 hover:bg-[var(--adm-muted)]/50 transition-colors"
                        >
                          Удалить
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <div className="publication-controls">
                <div className="publication-filters" role="group" aria-label="Отбор по статусу в текущем разделе">
                  {publicationFilters.map(([value, label, icon]) => (
                    <button key={value} type="button" data-status={value} aria-pressed={publicationFilter === value}
                      onClick={() => setPublicationFilter(value)}>
                      {icon}
                      <span>{label}</span>
                      <strong>{publicationGroups[value].length}</strong>
                    </button>
                  ))}
                </div>
                <div className="publication-controls__sort">
                  {(adminSectionFilter === 'blog' || (adminSectionFilter === 'cases' && knownNiches.length > 0)) && (
                    <AdminSelect
                      ariaLabel={adminSectionFilter === 'blog' ? 'Темы статей' : 'Ниши кейсов'}
                      value={articleSubFilter ? 'item:' + articleSubFilter : 'all'}
                      onValueChange={(value) => setArticleSubFilter(value === 'all' ? '' : value.slice(5))}
                      options={adminSectionFilter === 'blog'
                        ? [{ value: 'all', label: 'Все темы' }, ...BLOG_SECTIONS.map((topic) => ({ value: 'item:' + topic.id, label: topic.short }))]
                        : [{ value: 'all', label: 'Все ниши' }, ...knownNiches.map((niche) => ({ value: 'item:' + niche, label: niche }))]}
                    />
                  )}
                  <AdminSelect
                    ariaLabel="Сортировка публикаций"
                    value={articleSort}
                    onValueChange={(value) => setArticleSort(value as typeof articleSort)}
                    options={[
                      { value: 'date-desc', label: 'Сначала новые' },
                      { value: 'date-asc', label: 'Сначала старые' },
                      { value: 'title-asc', label: 'По алфавиту (А–Я)' },
                      { value: 'title-desc', label: 'По алфавиту (Я–А)' },
                      { value: 'stale', label: 'Требуют обновления' },
                    ]}
                  />

                  <div className="publication-views" role="group" aria-label="Вид списка">
                    <button
                      type="button"
                      onClick={() => changeArticleViewMode('list')}
                      aria-pressed={articleViewMode === 'list'}
                      title="Вид: Список"
                      aria-label="Вид: Список"
                    >
                      <Rows3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => changeArticleViewMode('grid')}
                      aria-pressed={articleViewMode === 'grid'}
                      title="Карточки"
                      aria-label="Вид: Карточки"
                    >
                      <LayoutGrid className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>

              {loading ? (
                <p className="text-sm text-[var(--adm-fg)]/60">Загрузка...</p>
              ) : sortedArticles.length === 0 ? (
                <div className="adm-inset p-4 text-sm text-[var(--adm-fg)]/60">
                  Публикаций по этим условиям нет.{' '}
                  <button className="admin-button admin-button--quiet" type="button"
                    onClick={() => { setQuery(''); setPublicationFilter('all'); setArticleSubFilter(''); setAdminSectionFilter('all'); }}>
                    Сбросить фильтры
                  </button>
                </div>
              ) : articleViewMode === 'grid' ? (
                <>
                  <div className="admin-article-grid scrollbar-brand">
                    {visibleArticles.map((article) => {
                      const featuredIndex = featuredSlugs.indexOf(article.slug);
                      return (
                        <AdminArticleCard
                          key={article.slug}
                          article={article}
                          featuredIndex={featuredIndex >= 0 ? featuredIndex : null}
                          featuredCount={featuredSlugs.length}
                          canFeature={!isCaseArticle(article)}
                          featuredSaving={featuredSaving}
                          onEdit={openArticleForEdit}
                          onDuplicate={duplicateArticle}
                          onDelete={handleDelete}
                          onToggleFeatured={toggleFeatured}
                          onMoveFeatured={moveFeatured}
                          locked={isProtectedArticle(article)}
                        />
                      );
                    })}
                  </div>
                  {sortedArticles.length > visibleArticles.length && (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--adm-fg)]/65">
                      <span>Показано {visibleArticles.length} из {sortedArticles.length}</span>
                      <button type="button" onClick={() => setArticleLimit((n) => n + ARTICLE_PAGE_SIZE)} className="admin-button admin-button--quiet">
                        Показать ещё ({Math.min(ARTICLE_PAGE_SIZE, sortedArticles.length - visibleArticles.length)})
                      </button>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="admin-article-list space-y-2 max-h-[600px] overflow-y-auto scrollbar-brand">
                    {visibleArticles.map((article) => {
                      const featuredIndex = featuredSlugs.indexOf(article.slug);
                      return (
                        <AdminArticleItem
                          key={article.slug}
                          article={article}
                          featuredIndex={featuredIndex >= 0 ? featuredIndex : null}
                          featuredCount={featuredSlugs.length}
                          canFeature={!isCaseArticle(article)}
                          featuredSaving={featuredSaving}
                          onEdit={openArticleForEdit}
                          onDuplicate={duplicateArticle}
                          onDelete={handleDelete}
                          onToggleFeatured={toggleFeatured}
                          onMoveFeatured={moveFeatured}
                          locked={isProtectedArticle(article)}
                        />
                      );
                    })}
                  </div>
                  {sortedArticles.length > visibleArticles.length && (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--adm-fg)]/65">
                      <span>Показано {visibleArticles.length} из {sortedArticles.length}</span>
                      <button type="button" onClick={() => setArticleLimit((n) => n + ARTICLE_PAGE_SIZE)} className="admin-button admin-button--quiet">
                        Показать ещё ({Math.min(ARTICLE_PAGE_SIZE, sortedArticles.length - visibleArticles.length)})
                      </button>
                    </div>
                  )}
                </>
              )}

              {/* Окупаемость и календарь стоят под списком и свёрнуты: раньше
                  они занимали два экрана над списком, и до самих публикаций
                  приходилось долго скроллить. */}
              <details className="admin-disclosure mt-3">
                <summary>
                  <span>Что приносит заявки</span>
                  <span className="admin-meta">за 90 дней</span>
                </summary>
                <div className="px-3.5 pb-3.5">
                  <ContentPerformance
                    password={password}
                    articles={articles}
                    onOpen={openArticleFromPalette}
                  />
                </div>
              </details>

              <details className="admin-disclosure mt-2">
                <summary>
                  <span>Календарь публикаций</span>
                  <span className="admin-meta">{articleStats.planned} в плане</span>
                </summary>
                <div className="px-3.5 pb-3.5">
                  <ArticleCalendar
                    articles={articles}
                    onOpen={openArticleForEdit}
                  />
                </div>
              </details>

              {/* Расписание: черновики раскладываются по дням и выходят сами.
                  Меняется только статус и дата — текст статей не трогается. */}
              <details className="admin-disclosure mt-2">
                <summary>
                  <span>Расписание публикаций</span>
                  <span className="admin-meta">{withPlural(articleStats.drafts, ['черновик', 'черновика', 'черновиков'])}</span>
                </summary>
                <div className="px-3.5 pb-3.5">
                  <Suspense fallback={<AdminSectionSkeleton tiles={0} rows={3} />}>
                    <PublishSchedulePanel
                      articles={articles}
                      onSchedule={schedulePlan}
                    />
                  </Suspense>
                </div>
              </details>
            </div>

            <div className="admin-editor-main">
              {editingArticle ? (
                <div className="publication-desk">
                  <div className="publication-bar">
                    <button type="button" onClick={closeArticleEditor} className="admin-button admin-button--quiet"
                      title="К списку публикаций" aria-label="К списку публикаций">
                      <ArrowLeft aria-hidden="true" /> <span>К списку</span>
                    </button>
                    <fieldset disabled={isEditingProtected} className="publication-category">
                      <AdminSelect
                        ariaLabel="Раздел публикации"
                        value={editingArticle.category || ''}
                        placeholder="Выберите раздел"
                        options={articleCategoryOptions(editingArticle.category)}
                        onValueChange={(value) => setEditingArticle({ ...editingArticle, category: value })}
                      />
                    </fieldset>
                    <div className="publication-info">
                      {isEditingProtected ? <strong>Защищено</strong> : hasUnsavedChanges
                        ? <strong className="admin-status-warning">Есть изменения</strong>
                        : <strong>{!editingArticle.id ? 'Новая публикация' : publicationStatus(editingArticle) === 'draft'
                          ? 'Черновик' : publicationStatus(editingArticle) === 'planned' ? 'В плане' : 'На сайте'}</strong>}
                      <span>{withPlural(contentStats.words, ['слово', 'слова', 'слов'])} · {withPlural(contentStats.chars, ['знак', 'знака', 'знаков'])}</span>
                    </div>
                    <div className="publication-commands" aria-busy={isSavingArticle || isUploadingCover}>
                      {editingArticle.slug && (
                        <button
                          type="button"
                          onClick={() => window.open(
                            // Кейсы живут на /cases: раньше кнопка всегда вела на /blog
                            // и для кейса открывала несуществующий адрес.
                            `${isCaseArticle(editingArticle) ? '/cases' : '/blog'}/${editingArticle.slug}`,
                            '_blank',
                            'noopener,noreferrer',
                          )}
                          className="admin-button admin-button--quiet publication-link"
                          aria-label={isCaseArticle(editingArticle) ? 'Открыть кейс' : 'Открыть статью'}
                          title="Открыть на сайте"
                        >
                          <ExternalLink aria-hidden="true" />
                        </button>
                      )}
                      <button type="button" onClick={() => handleSave('draft')}
                        disabled={isEditingProtected || isSavingArticle || isUploadingCover}
                        className="admin-button admin-button--quiet" title="Сохранить как черновик">
                        <EyeOff aria-hidden="true" /> Черновик
                      </button>
                      <button type="button" onClick={() => handleSave('published')}
                        disabled={isEditingProtected || isSavingArticle || isUploadingCover}
                        className="admin-button admin-button--primary">
                        <Save aria-hidden="true" />
                        {isSavingArticle ? 'Сохраняю…' : isUploadingCover ? 'Загружаю…'
                          : editingArticle.publishedAt && Date.parse(editingArticle.publishedAt) > Date.now()
                            ? 'Запланировать' : 'Опубликовать'}
                      </button>
                    </div>
                  </div>
                  {isEditingProtected && (
                    <div className="rounded-xl border border-[var(--adm-primary)]/30 bg-[var(--adm-primary)]/10 px-4 py-3 text-sm text-[var(--adm-fg)]/80">
                      Эта статья защищена: ее нельзя сохранять, удалять, дублировать или перемещать. Можно только открыть и проверить содержимое.
                    </div>
                  )}

                  <ArticleEditor
                    editorRef={articleBodyRef}
                    content={editingArticle.content}
                    onChange={handleContentChange}
                    onUpload={uploadFile}
                    readOnly={isEditingProtected}
                    titleField={
                      <textarea id="admin-article-title" name="articleTitle" aria-label="Заголовок публикации"
                        rows={2} value={editingArticle.title} placeholder={isCaseArticle(editingArticle) ? 'Заголовок кейса' : 'Заголовок статьи'}
                        onChange={(e) => handleTitleChange(e.target.value)} />
                    }
                    previewHeader={
                      <header className="publication-preview__intro">
                        {editingArticle.image && /^(?:https?:\/\/|\/(?!\/))/i.test(editingArticle.image) && (
                          <img {...articleImageAttributes(editingArticle.image, '(max-width: 767px) 90vw, 680px')} alt="" decoding="async" referrerPolicy="no-referrer" />
                        )}
                        <div>{[editingArticle.category, editingArticle.date, editingArticle.readTime].filter(Boolean).join(' · ')}</div>
                        {editingArticle.title && <h2>{editingArticle.title}</h2>}
                      </header>
                    }
                    settingsLabel={isCaseArticle(editingArticle) ? 'Карточка кейса и SEO' : 'Параметры и SEO'}
                    settings={
                      <>
                        <fieldset disabled={isEditingProtected}>
                          {editingArticle.category === CASES_CATEGORY && (
                            <details className="publication-group">
                              <summary><Briefcase aria-hidden="true" /> Карточка кейса</summary>
                              <CaseFieldsEditor
                                value={editingArticle.caseData}
                                niches={knownNiches}
                                onChange={(caseData) => setEditingArticle({ ...editingArticle, caseData })}
                              />
                            </details>
                          )}
                          <details className="publication-group space-y-4" open>
                            <summary><Calendar aria-hidden="true" /> Публикация</summary>
                            <div className="flex flex-wrap items-center gap-4">
                              <label className="text-sm font-medium text-[var(--adm-fg)]/80">Статус</label>
                              <div className="min-w-[190px]">
                                <AdminSelect
                                  ariaLabel="Статус публикации"
                                  value={editingArticle.status || 'published'}
                                  options={[{ value: 'published', label: 'Опубликована' }, { value: 'draft', label: 'Черновик' }]}
                                  onValueChange={(value) => setEditingArticle({ ...editingArticle, status: value as Article['status'] })}
                                />
                              </div>
                              {editingArticle.publishedAt && new Date(editingArticle.publishedAt) > new Date() && editingArticle.status === 'published' && (
                                <span className="text-xs text-blue-400">(запланирована на {new Date(editingArticle.publishedAt).toLocaleString()})</span>
                              )}
                            </div>

                            <div>
                              <label className="block text-sm font-medium mb-1.5 text-[var(--adm-fg)]/80 flex items-center gap-2">
                                <Calendar className="w-4 h-4" /> Дата и время выхода
                              </label>
                              <input
                                id="admin-article-published-at"
                                name="articlePublishedAt"
                                aria-label="Дата и время публикации"
                                type="datetime-local"
                                value={toDateTimeLocalValue(editingArticle.publishedAt)}
                                onChange={(e) => setEditingArticle({ ...editingArticle, publishedAt: e.target.value ? new Date(e.target.value).toISOString() : undefined })}
                                className="w-full px-4 py-2.5 rounded-xl border border-[var(--adm-border)] bg-[var(--adm-input-bg)] text-[var(--adm-fg)] focus:outline-none focus:ring-2 focus:ring-[var(--adm-primary)]/50 transition-all"
                              />
                            </div>
                            <p className="admin-meta">Оставьте поле пустым для публикации сразу после сохранения.</p>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                              <div>
                                <label className="block text-sm font-medium mb-1.5 text-[var(--adm-fg)]/80">Время чтения</label>
                                <input id="admin-article-read-time" name="articleReadTime" aria-label="Время чтения" type="text" value={editingArticle.readTime} onChange={(e) => setEditingArticle({ ...editingArticle, readTime: e.target.value })} className="w-full px-4 py-2.5 rounded-xl border border-[var(--adm-border)] bg-[var(--adm-input-bg)] text-[var(--adm-fg)] focus:outline-none focus:ring-2 focus:ring-[var(--adm-primary)]/50 transition-all" />
                              </div>
                              <div>
                                <label className="block text-sm font-medium mb-1.5 text-[var(--adm-fg)]/80">Дата</label>
                                <input id="admin-article-date" name="articleDate" aria-label="Дата публикации текстом" type="text" value={editingArticle.date} onChange={(e) => setEditingArticle({ ...editingArticle, date: e.target.value })} className="w-full px-4 py-2.5 rounded-xl border border-[var(--adm-border)] bg-[var(--adm-input-bg)] text-[var(--adm-fg)] focus:outline-none focus:ring-2 focus:ring-[var(--adm-primary)]/50 transition-all" />
                              </div>
                            </div>
                          </details>
                          <details className="publication-group space-y-4">
                            <summary><Images aria-hidden="true" /> Обложка и адрес</summary>
                            <div>
                              <label className="block text-sm font-medium mb-1.5 text-[var(--adm-fg)]/80">URL обложки</label>
                              <div className="admin-mobile-stack flex gap-2">
                                <input id="admin-article-image-url" name="articleImageUrl" aria-label="URL обложки" type="text" value={editingArticle.image} onChange={(e) => {
                                  coverUploadRef.current += 1;
                                  setIsUploadingCover(false);
                                  setEditingArticle({ ...editingArticle, image: e.target.value });
                                }} className="flex-1 w-full px-4 py-2.5 rounded-xl border border-[var(--adm-border)] bg-[var(--adm-input-bg)] text-[var(--adm-fg)] focus:outline-none focus:ring-2 focus:ring-[var(--adm-primary)]/50 transition-all" />
                                <label className="cursor-pointer px-4 py-2.5 rounded-xl border border-[var(--adm-border)] bg-[var(--adm-card)] hover:bg-[var(--adm-muted)]/50 text-[var(--adm-fg)] transition-all flex items-center justify-center gap-2 whitespace-nowrap">
                                  <Upload className="w-4 h-4" aria-hidden="true" />
                                  <span className="sm:hidden">Загрузить файл</span>
                                  <input
                                    id="admin-article-cover-file"
                                    name="articleCoverFile"
                                    type="file"
                                    aria-label="Загрузить обложку"
                                    accept="image/*"
                                    className="sr-only"
                                    onChange={async (e) => {
                                      const file = e.target.files?.[0];
                                      // Сброс позволяет выбрать тот же файл повторно.
                                      e.target.value = '';
                                      if (!file) return;
                                      const session = editorSessionRef.current;
                                      const upload = ++coverUploadRef.current;
                                      setIsUploadingCover(true);
                                      const url = await uploadFile(file);
                                      // Обложка пишется поверх текущего состояния, а не
                                      // копии из замыкания: пока файл грузился, владелец
                                      // мог править заголовок и текст, и копия откатила
                                      // бы их. Другая статья за это время — результат
                                      // отбрасывается.
                                      if (editorSessionRef.current === session && coverUploadRef.current === upload) {
                                        setIsUploadingCover(false);
                                      }
                                      if (url) {
                                        setEditingArticle((current) => (
                                          current && editorSessionRef.current === session && coverUploadRef.current === upload
                                            ? { ...current, image: url }
                                            : current
                                        ));
                                      }
                                    }}
                                  />
                                </label>
                              </div>
                              {isUploadingCover && <p role="status" className="mt-1 text-sm text-[var(--adm-fg)]/70">Обложка загружается…</p>}
                            </div>

                            <div>
                              <label className="block text-sm font-medium mb-1.5 text-[var(--adm-fg)]/80">Slug (URL-адрес статьи)</label>
                              <input id="admin-article-slug" name="articleSlug" aria-label="Slug публикации" type="text" value={editingArticle.slug} readOnly={Boolean(editingArticle.id)} onChange={(e) => { if (!editingArticle.id) handleSlugChange(e.target.value); }} onBlur={() => { if (!editingArticle.id) setEditingArticle((current) => current ? { ...current, slug: transliterate(current.slug) } : current); }} className={`w-full px-4 py-2.5 rounded-xl border border-[var(--adm-border)] bg-[var(--adm-input-bg)] text-[var(--adm-fg)] focus:outline-none focus:ring-2 focus:ring-[var(--adm-primary)]/50 transition-all${editingArticle.id ? ' opacity-70 cursor-not-allowed' : ''}`} />
                              <p className="text-xs text-[var(--adm-fg)]/50 mt-1">
                                {editingArticle.id
                                  ? 'Адрес зафиксирован после создания публикации, чтобы не ломать существующие ссылки.'
                                  : 'Автоматически из заголовка (если не трогать вручную). Только латиница и дефисы.'}
                              </p>
                            </div>
                          </details>
                          <details className="publication-group space-y-4">
                            <summary><FileText aria-hidden="true" /> Описания</summary>
                            <div>
                              <label className="block text-sm font-medium mb-1.5 text-[var(--adm-fg)]/80">Краткое описание</label>
                              <textarea id="admin-article-description" name="articleDescription" aria-label="Краткое описание" value={editingArticle.description} onChange={(e) => setEditingArticle({ ...editingArticle, description: e.target.value })} rows={3} className="w-full px-4 py-2.5 rounded-xl border border-[var(--adm-border)] bg-[var(--adm-textarea-bg)] text-[var(--adm-fg)] resize-y leading-relaxed focus:outline-none focus:ring-2 focus:ring-[var(--adm-primary)]/50 transition-all" />
                            </div>
                            <div>
                              <label className="block text-sm font-medium mb-1.5 text-[var(--adm-fg)]/80">Краткое описание (AEO)</label>
                              <textarea id="admin-article-summary" name="articleSummary" aria-label="Краткое описание AEO" value={editingArticle.summary || ''} onChange={(e) => setEditingArticle({ ...editingArticle, summary: e.target.value })} rows={3} maxLength={350} className="w-full px-4 py-2.5 rounded-xl border border-[var(--adm-border)] bg-[var(--adm-textarea-bg)] text-[var(--adm-fg)] resize-y leading-relaxed focus:outline-none focus:ring-2 focus:ring-[var(--adm-primary)]/50 transition-all" />
                              <p className="mt-1 text-xs text-[var(--adm-fg)]/50">Ответ для поисковиков и ИИ: {(editingArticle.summary || '').length}/350 знаков — длиннее сервер обрежет.</p>
                            </div>
                          </details>
                          <details className="publication-group space-y-4">
                            <summary><Search aria-hidden="true" /> SEO и теги</summary>
                            <div className="text-xs text-[var(--adm-fg)]/55">
                              title {contentStats.seoTitle}/70 · description {contentStats.seoDescription}/170 · intro {contentStats.description}/160
                            </div>
                            <div>
                              <label className="block text-sm font-medium mb-1.5 text-[var(--adm-fg)]/80">SEO title</label>
                              <input
                                id="admin-article-seo-title"
                                name="articleSeoTitle"
                                aria-label="SEO title"
                                type="text"
                                value={editingArticle.seoTitle || ''}
                                maxLength={120}
                                onChange={(e) => setEditingArticle({ ...editingArticle, seoTitle: e.target.value })}
                                placeholder={editingArticle.title}
                                className="w-full px-4 py-2.5 rounded-xl border border-[var(--adm-border)] bg-[var(--adm-input-bg)] text-[var(--adm-fg)] focus:outline-none focus:ring-2 focus:ring-[var(--adm-primary)]/50 transition-all"
                              />
                              <p className="mt-1 text-xs text-[var(--adm-fg)]/50">Лучше держать в районе 50-70 знаков. API пропустит до 120.</p>
                            </div>
                            <div>
                              <label className="block text-sm font-medium mb-1.5 text-[var(--adm-fg)]/80">SEO description</label>
                              <textarea
                                id="admin-article-seo-description"
                                name="articleSeoDescription"
                                aria-label="SEO description"
                                value={editingArticle.seoDescription || ''}
                                maxLength={220}
                                onChange={(e) => setEditingArticle({ ...editingArticle, seoDescription: e.target.value })}
                                placeholder={editingArticle.description}
                                rows={3}
                                className="w-full px-4 py-2.5 rounded-xl border border-[var(--adm-border)] bg-[var(--adm-textarea-bg)] text-[var(--adm-fg)] resize-y leading-relaxed focus:outline-none focus:ring-2 focus:ring-[var(--adm-primary)]/50 transition-all"
                              />
                              <p className="mt-1 text-xs text-[var(--adm-fg)]/50">Лучше держать в районе 140-170 знаков. API пропустит до 220.</p>
                            </div>
                            <div>
                              <label className="block text-sm font-medium mb-1.5 text-[var(--adm-fg)]/80">Теги (по одному на строку, до {ARTICLE_MAX_TAGS})</label>
                              <textarea
                                id="admin-article-tags"
                                name="articleTags"
                                aria-label="Теги публикации"
                                value={tagsText}
                                onChange={(e) => {
                                  const tags = e.target.value.split('\n').map((line) => line.trim()).filter(Boolean);
                                  setEditingArticle({ ...editingArticle, tags });
                                }}
                                rows={3}
                                className="w-full px-4 py-2.5 rounded-xl border border-[var(--adm-border)] bg-[var(--adm-textarea-bg)] text-[var(--adm-fg)] resize-y leading-relaxed focus:outline-none focus:ring-2 focus:ring-[var(--adm-primary)]/50 transition-all"
                              />
                              {(editingArticle.tags || []).length > ARTICLE_MAX_TAGS ? (
                                <p className="mt-1 text-xs text-[var(--adm-warning)]" role="status">
                                  Тегов {(editingArticle.tags || []).length}, сохранятся первые {ARTICLE_MAX_TAGS}. Уберите лишние, чтобы выбрать самим.
                                </p>
                              ) : null}
                            </div>
                          </details>
                          <details className="publication-group space-y-4">
                            <summary><Rows3 aria-hidden="true" /> Тезисы и FAQ</summary>
                            <div>
                              <label className="block text-sm font-medium mb-1.5 text-[var(--adm-fg)]/80">Ключевые тезисы (по одному на строку)</label>
                              <textarea
                                id="admin-article-takeaways"
                                name="articleKeyTakeaways"
                                aria-label="Ключевые тезисы"
                                value={takeawaysText}
                                onChange={(e) => {
                                  const keyTakeaways = e.target.value.split('\n').map((line) => line.trim()).filter(Boolean);
                                  setEditingArticle({ ...editingArticle, keyTakeaways });
                                }}
                                rows={4}
                                className="w-full px-4 py-2.5 rounded-xl border border-[var(--adm-border)] bg-[var(--adm-textarea-bg)] text-[var(--adm-fg)] resize-y leading-relaxed focus:outline-none focus:ring-2 focus:ring-[var(--adm-primary)]/50 transition-all"
                              />
                            </div>

                            <div>
                              <label className="block text-sm font-medium mb-1.5 text-[var(--adm-fg)]/80">FAQ (формат: вопрос::ответ, каждая пара с новой строки)</label>
                              <textarea
                                id="admin-article-faq"
                                name="articleFaq"
                                aria-label="FAQ публикации"
                                value={faqText}
                                onChange={(e) => {
                                  const faq = e.target.value
                                    .split('\n')
                                    .map((line) => line.trim())
                                    .filter(Boolean)
                                    .map((line) => {
                                      const [question, ...rest] = line.split('::');
                                      return { question: question?.trim() || '', answer: rest.join('::').trim() };
                                    })
                                    .filter((item) => item.question && item.answer);
                                  setEditingArticle({ ...editingArticle, faq });
                                }}
                                rows={5}
                                className="w-full px-4 py-2.5 rounded-xl border border-[var(--adm-border)] bg-[var(--adm-textarea-bg)] text-[var(--adm-fg)] resize-y leading-relaxed focus:outline-none focus:ring-2 focus:ring-[var(--adm-primary)]/50 transition-all"
                              />
                            </div>
                          </details>
                        </fieldset>
                        <details className="publication-group">
                          <summary><CheckCircle2 aria-hidden="true" /> Проверка перед публикацией</summary>
                          <SeoAssistant article={editingArticle} knownArticles={articles} />
                        </details>
                        {Boolean(editingArticle.id) && editingArticle.slug && !isEditingProtected && (
                          <ArticleVersionsPanel
                            key={editingArticle.slug}
                            slug={editingArticle.slug}
                            password={password}
                            onRestore={(article) => {
                              // Восстановленная версия применяется как несохранённые изменения:
                              // snapshot не трогаем, чтобы сработала защита от случайного закрытия.
                              const current = editingArticleRef.current;
                              if (!current || !isSameArticle(current, editingArticle)) return;
                              editorSessionRef.current += 1;
                              setIsUploadingCover(false);
                              setEditingArticle({ ...article, id: current.id, slug: current.slug });
                            }}
                          />
                        )}
                      </>
                    }
                  />
                </div>
              ) : null}
            </div>
          </div>
              )}
              </m.div>
            </Suspense>
            </AdminSectionErrorBoundary>
            </WorkspaceGuardContext.Provider>
            </div>
          </main>
        </div>
      </div>
    </AdminThemeProvider>
  );
}
