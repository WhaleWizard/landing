import { Component, lazy, Suspense, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { useIsomorphicLayoutEffect } from '../../utils/isomorphicLayoutEffect';
import Modal from '../Modal';
import { LegalDialogContext } from './LegalDoc';
import { LegalUpdatedAt } from './legalMeta';

const documents = {
  privacy: {
    title: 'Политика конфиденциальности и обработки персональных данных',
    Content: lazy(() => import('./PrivacyPolicyContent')),
  },
  cookie: { title: 'Политика cookie', Content: lazy(() => import('./CookiePolicyContent')) },
  pd: { title: 'Согласие на обработку персональных данных', Content: lazy(() => import('./PdConsentContent')) },
  offer: { title: 'Публичная оферта', Content: lazy(() => import('./OfferContent')) },
};

export type LegalDocument = keyof typeof documents;
const paths = new Map<string, LegalDocument>([
  ['/privacy-policy', 'privacy'], ['/cookie-policy', 'cookie'], ['/offer', 'offer'],
]);

// A failed lazy document request must never unmount a filled-in form.
class DocumentBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed
      ? <p role="alert">Не удалось загрузить документ. Данные формы остались на странице.</p>
      : this.props.children;
  }
}

type Entry = { key: LegalDocument; opener?: HTMLAnchorElement; scrollTop?: number };

export default function LegalDialog({ initial, onClose, cookie = false }: {
  initial: LegalDocument;
  onClose: () => void;
  cookie?: boolean;
}) {
  // Keep earlier disclosures mounted, including their expanded sections.
  // Visiting the same document again pops the stack instead of growing it.
  const [stack, setStack] = useState<Entry[]>([{ key: initial }]);
  const active = stack[stack.length - 1];
  const root = useRef<HTMLDivElement>(null);
  const returnTo = useRef<Entry | null>(null);

  function backTo(index: number) {
    returnTo.current = stack[index + 1];
    setStack(stack.slice(0, index + 1));
  }

  function follow(event: MouseEvent<HTMLDivElement>) {
    if (event.defaultPrevented || event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
    const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
    if (!link || link.hash || link.origin !== window.location.origin) return;
    const next = paths.get(link.pathname.replace(/\/+$/, ''));
    if (!next) return;
    event.preventDefault();
    const index = stack.findIndex((entry) => entry.key === next);
    if (index === stack.length - 1) return;
    if (index >= 0) backTo(index);
    else setStack([...stack, { key: next, opener: link, scrollTop: link.closest('.modal-scroll')?.scrollTop }]);
  }

  useIsomorphicLayoutEffect(() => {
    const scroll = root.current?.closest('.modal-scroll');
    if (!scroll) return;
    const previous = returnTo.current;
    returnTo.current = null;
    scroll.scrollTop = previous?.scrollTop ?? 0;
    const focus = previous?.opener ?? scroll.closest('[role="dialog"]')?.querySelector<HTMLElement>('button');
    focus?.focus({ preventScroll: true });
  }, [active]);

  return (
    <Modal
      isOpen
      onClose={onClose}
      onBack={stack.length > 1 ? () => backTo(stack.length - 2) : undefined}
      title={documents[active.key].title}
      dialogClassName="max-w-4xl"
      bodyClassName="prose prose-invert prose-sm max-w-none"
    >
      <div ref={root} tabIndex={-1} data-cookie-dialog={cookie || undefined} onClick={follow}>
        <LegalUpdatedAt className="mb-4" />
        <LegalDialogContext.Provider value>
          {stack.map(({ key }) => {
            const Content = documents[key].Content;
            return (
              <div key={key} hidden={active.key !== key}>
                <DocumentBoundary>
                  <Suspense fallback={<p role="status">Загружаю документ…</p>}>
                    <Content />
                  </Suspense>
                </DocumentBoundary>
              </div>
            );
          })}
        </LegalDialogContext.Provider>
      </div>
    </Modal>
  );
}
