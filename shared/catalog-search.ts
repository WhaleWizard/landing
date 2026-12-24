// Both the browser grid and the edge-rendered listing must interpret a query identically.
export function catalogTokens(value: unknown): string[] {
  return String(value ?? '').normalize('NFKC').toLowerCase().replace(/ё/g, 'е')
    .replace(/\ba\s*\/\s*b\b/gu, 'ab')
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ').split(/\s+/u)
    .filter((token) => token.length >= 2);
}

export function matchesCatalogQuery(terms: readonly string[], words: readonly string[]): boolean {
  return terms.every((term) => words.some((word) => term.length === 2 ? word === term : word.startsWith(term)));
}
