const TWO_PI = Math.PI * 2;
const ALPHA_BUCKET_STEPS = 16;

/**
 * Группировка 2D-частиц по квантованным корзинам прозрачности (IMP-02).
 *
 * Квантование и группировка по `fillStyle` сокращают число строковых
 * аллокаций `rgba(...)` и переключений состояния контекста за кадр до
 * нескольких бакетов при сохранении компактного bbox для каждого круга.
 */
export function drawBatchedParticles<T extends { x: number; y: number; r: number }>(
  ctx: CanvasRenderingContext2D,
  particles: readonly T[],
  hueOf: (item: T) => string,
  alphaOf: (item: T) => number,
): void {
  const buckets = new Map<string, { hue: string; alpha: number; items: T[] }>();
  for (const item of particles) {
    const hue = hueOf(item);
    const quantized = Math.max(
      0,
      Math.min(1, Math.round(alphaOf(item) * ALPHA_BUCKET_STEPS) / ALPHA_BUCKET_STEPS),
    );
    const key = `${hue}|${quantized}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { hue, alpha: quantized, items: [] };
      buckets.set(key, bucket);
    }
    bucket.items.push(item);
  }

  for (const bucket of buckets.values()) {
    ctx.fillStyle = `rgba(${bucket.hue},${bucket.alpha.toFixed(3)})`;
    for (const item of bucket.items) {
      ctx.beginPath();
      ctx.arc(item.x, item.y, item.r, 0, TWO_PI);
      ctx.fill();
    }
  }
}
