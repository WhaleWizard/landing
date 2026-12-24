import { fetchArticleBodiesBySlugs } from './d1';
import { filterVisibleArticles } from './articles';
import type { Article, Env } from './types';

export const EXPORT_BATCH_SIZE = 64;

// No premature "success" for a primary outage: caller fetches a first batch
// before committing headers. Failure mid-stream aborts rather than producing
// a syntactically complete but truncated export. Cancellation stops new reads.
export async function streamArticleExport(
  env: Env, summaries: readonly Article[], start: string, end: string,
  render: (a: Article, previous: number) => string,
  include: (a: Article) => boolean = () => true,
): Promise<ReadableStream<Uint8Array>> {
  const encoder = new TextEncoder();
  let index = 0;
  let rendered = 0;
  let cancelled = false;
  const readBatch = async () => {
    const slugs = summaries.slice(index, index + EXPORT_BATCH_SIZE).map(a => a.slug);
    index += slugs.length;
    return filterVisibleArticles(await fetchArticleBodiesBySlugs(env, slugs)).filter(include);
  };
  let batch: Article[] | null = await readBatch();
  let first = true;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (cancelled) return;
      if (first) { first = false; controller.enqueue(encoder.encode(start)); return; }
      try {
        if (!batch && index < summaries.length) batch = await readBatch();
        if (cancelled) return;
        if (batch) {
          const chunk = batch.map(article => render(article, rendered++)).join('');
          batch = null;
          controller.enqueue(encoder.encode(chunk));
        } else { controller.enqueue(encoder.encode(end)); controller.close(); }
      } catch (error) { if (!cancelled) controller.error(error); }
    },
    cancel() { cancelled = true; batch = null; },
  });
}

export async function readLlmsPreamble(response: Response): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let header = '';
  try {
    while (header.length < 65536) {
      const { done, value } = await reader.read();
      if (done) break;
      header += decoder.decode(value.subarray(0, 65536), { stream: true });
      const marker = header.match(/(?:^|\r?\n)---(?:\r?\n|$)/);
      if (marker) return header.slice(0, marker.index).trimEnd();
      if (value.byteLength > 65536) break;
    }
    return header.slice(0, 65536).trimEnd();
  } finally { void reader.cancel().catch(() => undefined); }
}
