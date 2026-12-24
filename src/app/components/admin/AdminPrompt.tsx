import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { PenLine } from 'lucide-react';
import { useDialogFocus, useDialogScrollLock } from '../hooks/useDialogFocus';
import AdminOverlay from './AdminOverlay';

/**
 * Окно с полем ввода — замена системному `prompt()`.
 *
 * Подтверждение (`confirmAsk`) у админки своё давно, а вот спросить строку
 * было нечем, и медиатека звала браузерный `prompt`: серое окно вверху экрана,
 * чужой шрифт, не подчиняется теме и блокирует страницу.
 *
 * Устроено так же, как `confirmAsk`: вызов императивный, потому что окно нужно
 * и тому компоненту, который сам рендерит провайдера.
 */

interface PromptOptions {
  title: string;
  description?: string;
  label?: string;
  placeholder?: string;
  initialValue?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  maxLength?: number;
  /** Проверка перед закрытием: вернуть текст ошибки или пустую строку. */
  validate?: (value: string) => string;
}

interface PromptRequest {
  options: PromptOptions;
  resolve: (value: string | null) => void;
}

let openPrompt: ((request: PromptRequest) => void) | null = null;

/** Спросить строку. `null` — человек отказался. */
export function promptAsk(options: PromptOptions): Promise<string | null> {
  return new Promise((resolve) => {
    if (!openPrompt) {
      // Хост не смонтирован — системное окно лучше, чем молчаливый отказ.
      resolve(window.prompt(options.title, options.initialValue || ''));
      return;
    }
    openPrompt({ options, resolve });
  });
}

export function AdminPromptProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<PromptRequest | null>(null);
  const pending = useRef<PromptRequest | null>(null);
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useDialogFocus<HTMLFormElement>(Boolean(state), () => close(null));
  useDialogScrollLock(Boolean(state));

  useEffect(() => {
    openPrompt = (request) => {
      if (pending.current) {
        request.resolve(null);
        return;
      }
      pending.current = request;
      setValue(request.options.initialValue || '');
      setError('');
      setState(request);
    };
    return () => {
      openPrompt = null;
      pending.current?.resolve(null);
      pending.current = null;
    };
  }, []);

  const close = useCallback((result: string | null) => {
    const request = pending.current;
    pending.current = null;
    setState(null);
    request?.resolve(result);
  }, []);

  useEffect(() => {
    if (!state) return undefined;
    // Keep the useful prompt behaviour (select the old value) after the shared
    // focus hook has placed focus inside the dialog.
    const frame = window.requestAnimationFrame(() => inputRef.current?.select());
    return () => window.cancelAnimationFrame(frame);
  }, [state]);

  // Сохраняем позицию children при открытии и закрытии окна, иначе React
  // перемонтирует раздел и оборвёт действие, которое ждёт ответа.
  const options = state?.options;

  return (
    <>
      {children}
      {options && <AdminOverlay>
      <div
        className="admin-confirm"
        role="dialog"
        aria-modal="true"
        aria-label={options.title}
        onClick={(event) => { if (event.target === event.currentTarget) close(null); }}
      >
        <form
          ref={dialogRef}
          tabIndex={-1}
          className="admin-confirm__card"
          onSubmit={(event) => {
            event.preventDefault();
            const trimmed = value.trim();
            const message = options.validate ? options.validate(trimmed) : '';
            if (message) { setError(message); return; }
            close(trimmed);
          }}
        >
          <div className="admin-confirm__head">
            <span className="admin-confirm__icon" aria-hidden="true"><PenLine /></span>
            <div>
              <h2 className="admin-confirm__title">{options.title}</h2>
              {options.description ? <p className="admin-confirm__text">{options.description}</p> : null}
            </div>
          </div>

          <label className="admin-field">
            {options.label ? <span className="admin-label">{options.label}</span> : null}
            <input
              ref={inputRef}
              id="admin-prompt-input"
              name="promptValue"
              className="admin-input"
              value={value}
              maxLength={options.maxLength}
              placeholder={options.placeholder}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "admin-prompt-error" : undefined}
              onChange={(event) => { setValue(event.target.value); if (error) setError(''); }}
            />
            {error ? <span id="admin-prompt-error" className="admin-hint admin-state--danger" role="alert">{error}</span> : null}
          </label>

          <div className="admin-confirm__actions">
            <button type="button" className="admin-button admin-button--quiet" onClick={() => close(null)}>
              {options.cancelLabel || 'Отмена'}
            </button>
            <button type="submit" className="admin-button admin-button--primary">
              {options.confirmLabel || 'Сохранить'}
            </button>
          </div>
        </form>
      </div>
      </AdminOverlay>}
    </>
  );
}
