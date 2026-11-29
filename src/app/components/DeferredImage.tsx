import { useEffect, useRef, useState, type ImgHTMLAttributes } from 'react';

type DeferredImageProps = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> & {
  src: string;
  /** Запасной локальный файл при ошибке загрузки внешнего URL (как в ImageWithFallback). */
  fallback?: string;
  /** Начинать загрузку немного до появления изображения, чтобы оно успело декодироваться. */
  rootMargin?: string;
};

/**
 * Native loading="lazy" в Chromium намеренно имеет большой preload-порог и на
 * длинных лентах может сразу скачать десятки тяжёлых обложек. Здесь URL вообще
 * не попадает в DOM до приближения карточки к viewport; само изображение,
 * размеры и эффекты карточки при этом остаются прежними.
 *
 * `srcSet` откладывается вместе с `src`: иначе браузер выбрал бы вариант из
 * набора и начал загрузку, не дожидаясь появления карточки на экране.
 */
export default function DeferredImage({
  src,
  fallback = '/og-image-v2.jpg',
  srcSet,
  sizes,
  rootMargin = '320px 0px',
  loading = 'lazy',
  fetchPriority,
  onError,
  ...props
}: DeferredImageProps) {
  const imageRef = useRef<HTMLImageElement>(null);
  const eager = loading === 'eager' || fetchPriority === 'high';
  const [shouldLoad, setShouldLoad] = useState(eager);
  const [activeSrc, setActiveSrc] = useState(src);
  const [fallbackFailed, setFallbackFailed] = useState(false);

  useEffect(() => {
    setActiveSrc(src);
    setFallbackFailed(false);
  }, [fallback, src]);

  useEffect(() => {
    if (eager || typeof IntersectionObserver === 'undefined') {
      setShouldLoad(true);
      return;
    }

    const image = imageRef.current;
    if (!image) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setShouldLoad(true);
        observer.disconnect();
      },
      { rootMargin },
    );
    observer.observe(image);
    return () => observer.disconnect();
  }, [eager, rootMargin, src]);

  if (fallbackFailed) return null;

  const usingFallback = activeSrc === fallback && src !== fallback;

  return (
    <img
      {...props}
      ref={imageRef}
      src={shouldLoad ? activeSrc : undefined}
      srcSet={shouldLoad && !usingFallback ? srcSet : undefined}
      sizes={usingFallback ? undefined : sizes}
      data-deferred-src={shouldLoad ? undefined : src}
      loading={loading}
      fetchpriority={fetchPriority}
      onError={(event) => {
        onError?.(event);
        if (activeSrc !== fallback) {
          setActiveSrc(fallback);
          return;
        }
        setFallbackFailed(true);
      }}
    />
  );
}
