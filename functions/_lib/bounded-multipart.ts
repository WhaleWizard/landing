/** Count real bytes, including unknown Content-Length, before multipart buffering. */
export async function boundedMultipart(request: Request, limit: number): Promise<FormData | number> {
  const length = Number(request.headers.get('content-length') || 0);
  if (Number.isFinite(length) && length > limit) return 413;
  if (!/^multipart\/form-data\s*;/i.test(request.headers.get('content-type') || '')) return 415;
  if (!request.body) return 400;
  let bytes = 0;
  const counted = request.body.pipeThrough(new TransformStream<Uint8Array,Uint8Array>({
    transform(chunk, controller) {
      bytes += chunk.byteLength;
      if (bytes > limit) { controller.error(new Error('body_too_large')); return; }
      controller.enqueue(chunk);
    }
  }));
  try { return await new Response(counted, {headers: {'Content-Type':request.headers.get('content-type')!}}).formData(); }
  catch { return bytes > limit ? 413 : 400; }
}
