/** Browser writes must originate on this origin. Non-browser callers have no Origin. */
export function isAllowedAdminOrigin(request: Request): boolean {
  if (['GET','HEAD','OPTIONS'].includes(request.method.toUpperCase())) return true;
  if (request.headers.get('Sec-Fetch-Site') === 'cross-site') return false;
  const origin = request.headers.get('Origin');
  return origin === null || origin === new URL(request.url).origin;
}
