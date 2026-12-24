import { createElement, lazy, type ComponentType, type FunctionComponent } from 'react';

export type MemoizedLoader<T> = (() => Promise<T>) & {
  /** Fulfilled value for a synchronous first render after preloading. */
  resolved?: T;
};

/** Share both the pending promise and fulfilled value; failures stay retryable. */
export function memoizedImport<T>(loader: () => Promise<T>): MemoizedLoader<T> {
  let pending: Promise<T> | undefined;
  const load = (() => {
    if (pending) return pending;
    pending = loader().then(
      (value) => {
        load.resolved = value;
        return value;
      },
      (error) => {
        pending = undefined;
        throw error;
      },
    );
    return pending;
  }) as MemoizedLoader<T>;
  return load;
}

const lazyResetters = new Set<() => void>();

export function resetRetryableLazyComponents(): void {
  for (const reset of lazyResetters) reset();
}

/**
 * Обёртка над React.lazy для отложенных секций под SectionErrorBoundary (F-MP04-012).
 * Стандартный React.lazy навсегда кэширует отклонённый статус внутри своего _payload,
 * поэтому повторная попытка в SectionErrorBoundary без пересоздания lazy-обёртки
 * выбрасывала старую ошибку без нового сетевого запроса.
 */
export function lazyWithRetry<P extends object>(
  loader: MemoizedLoader<{ default: ComponentType<P> }>,
): ComponentType<P> {
  let Inner = lazy(loader);
  lazyResetters.add(() => {
    if (!loader.resolved) {
      Inner = lazy(loader);
    }
  });
  return function RetryableLazySection(props: P) {
    return createElement(Inner as unknown as FunctionComponent<P>, props);
  };
}
