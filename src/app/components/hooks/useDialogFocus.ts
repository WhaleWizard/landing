import { useEffect, useRef, type RefObject } from 'react';

/** Elements that can receive keyboard focus inside an open dialog. */
export const DIALOG_FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  '[href]',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function getFocusable(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>(DIALOG_FOCUSABLE_SELECTOR)).filter((element) => {
    if (element.tabIndex < 0 || element.closest('[inert], [hidden], [aria-hidden="true"]')) return false;
    const style = window.getComputedStyle(element);
    // Opacity is deliberately not a visibility test: a dialog can be entering
    // with opacity: 0 and still needs a real first focus target. Waiting for
    // the animation to finish leaves keyboard focus on the page behind it.
    return style.display !== 'none'
      && style.visibility !== 'hidden'
      && element.getClientRects().length > 0;
  });
}

/**
 * Safari не ставит фокус на кнопку или ссылку при клике мышью (DA-165): к
 * моменту открытия окна в фокусе <body>, и после закрытия следующий Tab
 * уводил в шапку страницы. Последний нажатый элемент, который может принять
 * фокус, запоминается и служит запасной точкой возврата.
 */
let lastPointerTarget: HTMLElement | null = null;
if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', (event) => {
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>(DIALOG_FOCUSABLE_SELECTOR) : null;
    lastPointerTarget = target;
  }, true);
}

function focusReturnTarget(): HTMLElement | null {
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  if (active && active !== document.body) return active;
  return lastPointerTarget?.isConnected ? lastPointerTarget : null;
}

export type DialogFocusOptions = {
  /**
   * Диалог остаётся открытым, но поверх него открыт вложенный (документ из
   * окна cookie). На паузе он не ловит Escape и Tab — ими владеет вложенное
   * окно — и не переставляет фокус заново, когда вложенное закрывается:
   * возврат фокуса на кнопку, которой открыли документ, делает само вложенное
   * окно. Раньше внешний диалог «закрывался» на это время и при возврате
   * снова ставил фокус на свой первый переключатель.
   */
  paused?: boolean;
};

/**
 * Keep keyboard focus inside a custom dialog and return it to the opener.
 * Native-looking overlays in the public app use this instead of relying on
 * browser focus heuristics, which otherwise leave focus on <body> or behind
 * an aria-modal surface on touch/keyboard navigation.
 */
export function useDialogFocus<T extends HTMLElement>(
  isOpen: boolean,
  onClose: () => void,
  initialFocusRef?: RefObject<HTMLElement | null>,
  options: DialogFocusOptions = {},
) {
  const dialogRef = useRef<T>(null);
  const closeRef = useRef(onClose);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  closeRef.current = onClose;
  const paused = options.paused === true;

  // Захват и возврат фокуса привязаны только к открытию/закрытию: пауза ради
  // вложенного окна не должна ни трогать запомненный opener, ни повторять
  // начальную установку фокуса.
  useEffect(() => {
    if (!isOpen) return undefined;

    restoreFocusRef.current = focusReturnTarget();

    const focusFrame = window.requestAnimationFrame(() => {
      const dialog = dialogRef.current;
      const nodes = getFocusable(dialog);
      const preferred = initialFocusRef?.current;
      const first = preferred && nodes.includes(preferred) ? preferred : nodes[0];
      if (first) first.focus();
      else dialog?.focus();
    });

    return () => {
      window.cancelAnimationFrame(focusFrame);
      const restoreTarget = restoreFocusRef.current;
      restoreFocusRef.current = null;
      restoreTarget?.focus({ preventScroll: true });
    };
  }, [initialFocusRef, isOpen]);

  useEffect(() => {
    if (!isOpen || paused) return undefined;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const activeModal = event.target instanceof Element && event.target.closest('[role="dialog"], [role="alertdialog"], dialog[open]');
      if (activeModal && dialogRef.current && !activeModal.contains(dialogRef.current) && !dialogRef.current.contains(activeModal)) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        closeRef.current();
        return;
      }

      if (event.key !== 'Tab') return;
      const dialog = dialogRef.current;
      const nodes = getFocusable(dialog);
      if (!nodes.length) return;

      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (!dialog?.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isOpen, paused]);

  return dialogRef;
}

/**
 * Freeze the document under a custom dialog while preserving the exact scroll
 * position. A history navigation while the dialog is open must not be undone
 * when its unmounted cleanup runs, hence the same-entry guard.
 */
export function useDialogScrollLock(isOpen: boolean) {
  useEffect(() => {
    if (!isOpen) return undefined;

    const previousOverflow = document.body.style.overflow;
    const previousPaddingRight = document.body.style.paddingRight;
    const previousPosition = document.body.style.position;
    const previousTop = document.body.style.top;
    const previousWidth = document.body.style.width;

    // A public modal or cookie documents may already own the lock. Do not
    // overwrite its top offset or restore it prematurely on close.
    if (previousPosition === 'fixed' && previousOverflow === 'hidden') return undefined;

    const scrollY = window.scrollY;
    const historyKey = window.history.state?.key;
    const href = window.location.href;
    const rootGutter = getComputedStyle(document.documentElement).scrollbarGutter;
    const bodyGutter = getComputedStyle(document.body).scrollbarGutter;
    const gutter = rootGutter.includes('stable') || bodyGutter.includes('stable')
      ? 0
      : Math.max(0, window.innerWidth - document.documentElement.clientWidth);

    document.body.style.overflow = 'hidden';
    document.body.style.position = 'fixed';
    document.body.style.top = `-${scrollY}px`;
    document.body.style.width = '100%';
    if (gutter > 0) document.body.style.paddingRight = `${gutter}px`;

    return () => {
      document.body.style.overflow = previousOverflow;
      document.body.style.paddingRight = previousPaddingRight;
      document.body.style.position = previousPosition;
      document.body.style.top = previousTop;
      document.body.style.width = previousWidth;
      const sameEntry = historyKey ? window.history.state?.key === historyKey : window.location.href === href;
      if (sameEntry) window.scrollTo({ top: scrollY, left: 0, behavior: 'auto' });
    };
  }, [isOpen]);
}
