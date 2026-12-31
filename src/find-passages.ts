/** Bound returned data even if whitespace inside the match spans a whole chapter. */
export function findPassages(text: string, term: string, limit: number) {
  const pattern = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/gu, '\\s+'), 'giu')
  const hits: { index: number; length: number }[] = []
  for (const match of text.matchAll(pattern)) {
    hits.push({ index: match.index, length: match[0].length })
    if (hits.length >= limit) break
  }
  return hits
}
