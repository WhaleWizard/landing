import { m, AnimatePresence } from 'motion/react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useDialogFocus, useDialogScrollLock } from './hooks/useDialogFocus';
import { useManagedTitleFit } from '../utils/contentTypography';

// Заголовок окна умещается не больше чем в две строки целиком: «Политика
// конфиденциальности и обработки персональных данных» на телефоне уходила в
// три-четыре. Кегль уменьшается только когда иначе не помещается, и не ниже
// 12px; обрезки и многоточия нет — весь текст остаётся на экране.
const MODAL_TITLE_FIT = { maxLines: 2, minFontSize: 12 } as const;

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  onBack?: () => void;
  title: string;
  children: React.ReactNode;
  dialogClassName?: string;
  bodyClassName?: string;
  size?: 'default' | 'wide';
  hideFooter?: boolean;
  mobileFullscreen?: boolean;
  flushBody?: boolean;
}

export default function Modal({
  isOpen,
  onClose,
  onBack,
  title,
  children,
  dialogClassName,
  bodyClassName,
  size = 'default',
  hideFooter = false,
  mobileFullscreen = false,
  flushBody = false,
}: ModalProps) {
  const [isMounted, setIsMounted] = useState(false);
  // A lazily mounted modal has no portal on its first render. Wait for
  // that portal before scheduling focus or its first frame can miss the ref.
  const modalRef = useDialogFocus<HTMLDivElement>(isMounted && isOpen, onBack ?? onClose);
  const titleRef = useManagedTitleFit<HTMLHeadingElement>(undefined, MODAL_TITLE_FIT);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  useDialogScrollLock(isOpen);

  if (!isMounted) return null;

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <>
          <m.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22, ease: 'easeOut' }}
            onClick={onClose}
            className="fixed inset-0 bg-black/70 backdrop-blur-sm z-[1000]"
          />
          <m.div
            initial={{ opacity: 0, scale: 0.9, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.9, y: 20 }}
            transition={{ type: 'spring', stiffness: 300, damping: 28, mass: 0.8 }}
            ref={modalRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label={title}
            className={`fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 bg-card border border-primary/25 shadow-2xl z-[1001] overflow-hidden flex flex-col ${
              size === 'wide' ? 'sm:w-[96vw] sm:max-w-7xl' : 'sm:w-[90vw] sm:max-w-2xl'
            } ${
              mobileFullscreen
                ? 'h-[100dvh] max-h-[100dvh] w-full rounded-none sm:h-auto sm:max-h-[92vh] sm:rounded-2xl'
                : 'w-[calc(100vw-1.5rem)] max-h-[calc(100dvh-1.5rem)] rounded-2xl md:max-h-[85vh]'
            } ${dialogClassName ?? ''}`}
          >
            <div className="flex justify-between items-start gap-3 p-4 sm:p-5 border-b border-border">
              <h2 ref={titleRef} className="min-w-0 flex-1 break-words text-balance text-lg sm:text-xl font-semibold leading-tight bg-gradient-to-r from-primary to-accent bg-clip-text text-transparent">
                {title}
              </h2>
              <m.button
                type="button"
                whileHover={{ rotate: 90 }}
                whileTap={{ scale: 0.95 }}
                transition={{ duration: 0.2 }}
                onClick={onClose}
                aria-label="Закрыть окно"
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl hover:bg-primary/10 transition-colors"
              >
                <X className="w-5 h-5 text-muted-foreground" />
              </m.button>
            </div>
            <div className={`${flushBody ? 'modal-scroll-flush' : 'p-4 sm:p-6 pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-[max(1.5rem,env(safe-area-inset-bottom))]'} overflow-y-auto overscroll-contain modal-scroll ${bodyClassName ?? ''}`}>
              {children}
            </div>
            {!hideFooter && (
              <div className="p-4 border-t border-border flex justify-end gap-2">
                {onBack && (
                  <button type="button" data-legal-back onClick={onBack} className="mr-auto min-h-11 px-3 rounded-lg hover:bg-primary/10">
                    ← Назад
                  </button>
                )}
                <button type="button" onClick={onClose} className="min-h-11 px-4 py-2 rounded-lg border border-primary/30 hover:bg-primary/10 transition-colors">
                  Закрыть
                </button>
              </div>
            )}
          </m.div>
        </>
      )}
    </AnimatePresence>,
    document.body
  );
}
