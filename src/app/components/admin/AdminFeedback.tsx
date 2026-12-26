import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Toaster, toast } from 'sonner';
import { AlertTriangle, HelpCircle } from 'lucide-react';
import WhaleMark from '../brand/WhaleMark';
import AdminOverlay from './AdminOverlay';
import { useDialogFocus, useDialogScrollLock } from '../hooks/useDialogFocus';
import { useIsMobile } from '../ui/use-mobile';

/**
 * Общий слой обратной связи админки: тосты вместо системных `alert`,
 * диалог подтверждения вместо `confirm`, единые пустые состояния и
 * скелетоны. До этого каждый раздел показывал браузерные окна — они
 * не подчиняются теме и выглядят как незаконченный прототип.
 */

export const notify = {
  success: (message: string, description?: string) => toast.success(message, { description }),
  error: (message: string, description?: string) => toast.error(message, { description, duration: 6000 }),
  info: (message: string, description?: string) => toast(message, { description }),
};

export function AdminToaster({ theme }: { theme: 'light' | 'dark' }) {
  const mobile = useIsMobile();
  const bottom = 'calc(12px + env(safe-area-inset-bottom, 0px))';
  return (
    <Toaster
      theme={theme}
      // Sonner light success text was 4.26:1 on its own background (13px).
      // Keep the familiar green hue with a stronger 5.50:1 contrast.
      style={theme === 'light' ? ({ '--success-text': '#007627' } as CSSProperties) : undefined}
      position="bottom-right"
      offset={mobile ? { bottom } : undefined}
      mobileOffset={{ bottom }}
      closeButton
      richColors
      toastOptions={{ closeButtonAriaLabel: 'Закрыть уведомление', style: { fontFamily: 'inherit' } }}
    />
  );
}

interface ConfirmOptions {
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'default' | 'danger';
}

type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

interface ConfirmRequest {
  options: ConfirmOptions;
  resolve: (value: boolean) => void;
}

// Императивный вызов, как у тостов: диалог нужен и в самом компоненте,
// который рендерит провайдер, а через контекст он себя не увидел бы.
let openConfirm: ((request: ConfirmRequest) => void) | null = null;

export const confirmAsk: ConfirmFn = (options) => new Promise<boolean>((resolve) => {
  if (!openConfirm) {
    // Хост не смонтирован — лучше системное окно, чем молчаливое «нет».
    const fallback = options.description ? `${options.title}\n\n${options.description}` : options.title;
    resolve(window.confirm(fallback));
    return;
  }
  openConfirm({ options, resolve });
});

/** Совместимость с обычным использованием внутри дерева. */
export function useConfirm(): ConfirmFn {
  return confirmAsk;
}

export function AdminConfirmProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<ConfirmRequest | null>(null);
  const pending = useRef<ConfirmRequest | null>(null);
  const titleId = useId();
  const descriptionId = useId();
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const confirmButtonRef = useRef<HTMLButtonElement>(null);
  const initialFocus = state?.options.tone === 'danger' ? cancelButtonRef : confirmButtonRef;
  const dialogRef = useDialogFocus<HTMLDivElement>(Boolean(state), () => close(false), initialFocus);
  useDialogScrollLock(Boolean(state));

  useEffect(() => {
    openConfirm = (request) => {
      if (pending.current) {
        request.resolve(false);
        return;
      }
      pending.current = request;
      setState(request);
    };
    return () => {
      openConfirm = null;
      pending.current?.resolve(false);
      pending.current = null;
    };
  }, []);

  const close = useCallback((value: boolean) => {
    const request = pending.current;
    pending.current = null;
    setState(null);
    request?.resolve(value);
  }, []);

  return (
    <>
      {children}
      {state && <AdminOverlay>
        <div
          className={`admin-confirm${state.options.tone === 'danger' ? ' admin-confirm--danger' : ''}`}
          role="alertdialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={state.options.description ? descriptionId : undefined}
          onClick={(event) => { if (event.target === event.currentTarget) close(false); }}
        >
          <div ref={dialogRef} tabIndex={-1} className="admin-confirm__card">
            <div className="admin-confirm__head">
              <span className="admin-confirm__icon" aria-hidden="true">
                {state.options.tone === 'danger' ? <AlertTriangle /> : <HelpCircle />}
              </span>
              <div>
                <h2 id={titleId} className="admin-confirm__title">{state.options.title}</h2>
                {state.options.description ? <p id={descriptionId} className="admin-confirm__text">{state.options.description}</p> : null}
              </div>
            </div>
            <div className="admin-confirm__actions">
              <button ref={cancelButtonRef} type="button" className="admin-button admin-button--quiet" onClick={() => close(false)}>
                {state.options.cancelLabel || 'Отмена'}
              </button>
              <button
                ref={confirmButtonRef}
                type="button"
                className={`admin-button ${state.options.tone === 'danger' ? 'admin-button--danger-solid' : 'admin-button--primary'}`}
                onClick={() => close(true)}
              >
                {state.options.confirmLabel || 'Подтвердить'}
              </button>
            </div>
          </div>
        </div>
      </AdminOverlay>}
    </>
  );
}

export function AdminBlank({
  icon,
  title,
  text,
  actions,
  inline = false,
}: {
  icon?: ReactNode;
  title: string;
  text?: ReactNode;
  actions?: ReactNode;
  inline?: boolean;
}) {
  // Пустой раздел — единственное место, где интерфейсу нечего показать по делу.
  // Вместо очередной серой иконки здесь стоит кит: это не «ошибка», а просто
  // экран, до которого ещё не дошли данные. Иконку можно передать явно —
  // например, лупу там, где пусто именно из-за поиска.
  return (
    <div className={`admin-blank${inline ? ' admin-blank--inline' : ''}`}>
      <span className={`admin-blank__art${icon ? '' : ' admin-blank__art--whale'}`} aria-hidden="true">
        {icon || <WhaleMark size={inline ? '46px' : '62px'} />}
      </span>
      <div>
        <p className="admin-blank__title">{title}</p>
        {text ? <p className="admin-blank__text">{text}</p> : null}
      </div>
      {actions ? <div className="admin-blank__actions">{actions}</div> : null}
    </div>
  );
}

export function AdminSkeleton({ variant = 'text', width, count = 1 }: {
  variant?: 'text' | 'title' | 'tile' | 'row' | 'chart';
  width?: string;
  count?: number;
}) {
  return (
    <>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className={`admin-skeleton admin-skeleton--${variant}`} style={width ? { width } : undefined} />
      ))}
    </>
  );
}

/** Заглушка раздела на время первой загрузки: без прыжка контента. */
export function AdminSectionSkeleton({ tiles = 4, rows = 4 }: { tiles?: number; rows?: number }) {
  return (
    <div className="admin-stack admin-stack--lg" role="status" aria-live="polite" aria-label="Загрузка раздела">
      <div className="admin-skeleton-stack">
        <AdminSkeleton variant="title" />
        <AdminSkeleton variant="text" width="62%" />
      </div>
      {tiles > 0 && (
        <div className="admin-skeleton-grid">
          <AdminSkeleton variant="tile" count={tiles} />
        </div>
      )}
      <div className="admin-skeleton-stack">
        <AdminSkeleton variant="row" count={rows} />
      </div>
    </div>
  );
}

/** Контурная заглушка детальной карточки или сайд-панели (CRM, клиенты) */
export function AdminDetailSkeleton() {
  return (
    <div className="admin-detail-skeleton admin-panel space-y-4 p-6" role="status" aria-live="polite" aria-label="Загрузка данных">
      <div className="admin-skeleton-stack">
        <AdminSkeleton variant="title" />
        <AdminSkeleton variant="text" width="45%" />
      </div>
      <div className="grid grid-cols-2 gap-3 pt-2">
        <AdminSkeleton variant="row" count={2} />
      </div>
      <div className="admin-skeleton-stack pt-2">
        <AdminSkeleton variant="row" count={3} />
      </div>
    </div>
  );
}

