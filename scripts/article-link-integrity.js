// Check the data that will ship, not an ignored file left over from an earlier build.
export function inspectArticleLinks(articles, aliases) {
  const slugs = new Set(articles.map(({ slug }) => slug));
  const brokenLinks = [];
  const invalidAliases = [];
  const missingAliasTargets = [];
  for (const article of articles) {
    for (const [, target] of String(article.content || '').matchAll(/href=["']\/(?:blog|cases)\/([^"\u0027#?/]+)/gi)) {
      if (!slugs.has(aliases[target] || target)) brokenLinks.push(`${article.slug} → ${target}`);
    }
  }
  for (const [source, target] of Object.entries(aliases)) {
    if (source === target || Object.hasOwn(aliases, target)) invalidAliases.push(`${source} → ${target}`);
    if (!slugs.has(target)) missingAliasTargets.push(`${source} → ${target}`);
  }
  return { brokenLinks, invalidAliases, missingAliasTargets };
}
