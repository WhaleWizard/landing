// Used by the Worker, build and browser. Only suppress an *identical* authored
// question + complete answer; alternative explanations are not disposable.
function visibleText(input) {
  return String(input || '').replace(/<[^>]+>/g, ' ')
    .replace(/(?:&nbsp;|&#160;|&#xA0;)/gi, ' ').replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/gu, ' ').trim();
}

export function supplementaryArticleFaq(html, faq) {
  if (!Array.isArray(faq) || !faq.length) return [];
  const complete = faq.filter((item) => item?.question?.trim() && item?.answer?.trim());
  const body = String(html || '').replace(/<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  if (!/FAQ|част(?:ые|о задаваемые)\s+вопросы/i.test(body)) return complete;
  const existing = new Set();
  for (const section of body.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>([\s\S]*?)(?=<h[12]\b|$)/gi)) {
    if (!/^(?:част(?:ые|о задаваемые) вопросы(?:\s*\(FAQ\))?|FAQ)[:.]?$/i.test(visibleText(section[1]))) continue;
    // Hidden or malformed CMS cards are not sufficient proof of a visible answer.
    if (/\bhidden\b|aria-hidden\s*=|display:\s*none|visibility:\s*hidden/i.test(section[2])) continue;
    for (const pair of section[2].matchAll(/<(?:strong|b)\b[^>]*>([^<>]+)<\/(?:strong|b)>\s*<br\s*\/?>\s*([\s\S]*?)<\/p>/gi)) {
      existing.add(visibleText(pair[1]) + '\n' + visibleText(pair[2]));
    }
    for (const pair of section[2].matchAll(/<summary\b[^>]*>([\s\S]*?)<\/summary>\s*<p\b[^>]*>([\s\S]*?)<\/p>\s*<\/details>/gi)) {
      existing.add(visibleText(pair[1]) + '\n' + visibleText(pair[2]));
    }
  }
  return complete.filter((item) => !existing.has(visibleText(item.question) + '\n' + visibleText(item.answer)));
}
