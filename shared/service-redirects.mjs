// Canonical pages keep their original URLs. Only exact navigation aliases
// redirect. Leave paths below them and unrecognised URLs to the usual 404.
const services = new Map([
  ['/ai-reels', '/reels/'],
  ['/consultation', '/consult/'],
  ['/online-school', '/online-schools/'],
]);

export function serviceRedirect(pathname) {
  return services.get(pathname.replace(/\/$/, ''));
}
