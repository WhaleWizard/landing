import { lazy, Suspense } from 'react';
import ClientOnly from './ClientOnly';

const Footer = lazy(() => import('./Footer'));

/**
 * Ленивый подвал с зарезервированной высотой, соответствующей реальному подвалу
 * на мобильном и десктопе (без сдвига макета и скачков скролла при подгрузке).
 */
export default function DeferredFooter() {
  return (
    <ClientOnly>
      <Suspense
        fallback={
          <div
            className="min-h-[1058px] border-t border-border bg-card/30 md:min-h-[515px] lg:min-h-[483px]"
            aria-hidden="true"
          />
        }
      >
        <Footer />
      </Suspense>
    </ClientOnly>
  );
}
