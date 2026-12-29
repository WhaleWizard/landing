import variants from './variants.json';

// Use only variants of known artwork. A custom CMS image keeps its original URL.
export function bookImage(src: string, sizes: string) {
  if (!Object.prototype.hasOwnProperty.call(variants, src)) return { src };
  const variant = variants[src as keyof typeof variants];
  return {
    src,
    srcSet: variant.src + ' ' + variant.width + 'w, ' + src + ' ' + variant.originalWidth + 'w',
    sizes,
  };
}
