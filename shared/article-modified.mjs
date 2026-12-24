// Editorial timestamps are dates in the owner's timezone, consistently for the
// browser, edge HTML, generated files and sitemap. This never writes into CMS.
const ownerDay = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Tashkent',year:'numeric',month:'2-digit',day:'2-digit'});
function calendarDay(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const ms = Date.parse(day+'T00:00:00.000Z');
  return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(day) ? day : null;
}
function validDay(value) {
  if (typeof value!=='string') return null;
  const raw=value.trim(), iso=calendarDay(raw);
  if (iso) return iso;
  const legacy=/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(raw);
  if (legacy) return calendarDay(legacy[3]+'-'+legacy[2].padStart(2,'0')+'-'+legacy[1].padStart(2,'0'));
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(raw) || !calendarDay(raw.slice(0,10))) return null;
  // SQLite timestamps without offset are UTC, not the computer's timezone.
  const withZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw) ? raw : raw.replace(' ','T')+'Z';
  const ms=Date.parse(withZone);
  return Number.isFinite(ms) ? ownerDay.format(ms) : null;
}
export function effectiveArticleModified(article) {
  const published=validDay(article?.publishedAt) || validDay(article?.date);
  const updated=validDay(article?.updatedAt);
  return updated && (!published || updated >= published) ? updated : published;
}
