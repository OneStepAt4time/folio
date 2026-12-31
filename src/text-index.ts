/**
 * Search sees spaces at block boundaries. Pagination and saved positions
 * still count only UTF-16 text units and one unit per image. Keep a sparse
 * list of synthetic spaces so existing bookmarks never move.
 */
const blocks = 'p,div,section,aside,li,dt,dd,td,th,caption,h1,h2,h3,h4,h5,h6,blockquote,pre,figure,figcaption,header'
const cache = new WeakMap<DocumentFragment, ChapterText>()

export class ChapterText {
  constructor(readonly text: string, private spaces: number[]) {}

  private before(position: number, original: boolean) {
    let lo = 0
    let hi = this.spaces.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      const space = this.spaces[mid]
      if (space !== undefined && space - (original ? mid : 0) < position) lo = mid + 1
      else hi = mid
    }
    return lo
  }

  toOffset(index: number) {
    return index - this.before(index, false)
  }

  excerpt(offset: number) {
    const start = offset + this.before(offset, true)
    return this.text.slice(start, start + 80).trim()
  }
}

function* build(fragment: DocumentFragment): Generator<void, ChapterText> {
  const walker = document.createTreeWalker(fragment, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  const pieces: string[] = []
  const spaces: number[] = []
  let previous: Element | null = null
  let pending = false
  let length = 0
  let nodes = 0
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (++nodes % 1024 === 0) yield
    if (node instanceof HTMLBRElement || node instanceof HTMLHRElement) pending = true
    const value = node instanceof Text ? node.data : node instanceof HTMLImageElement ? ' ' : ''
    if (!value) continue
    const block = node.parentElement?.closest(blocks) ?? null
    if (length && (pending || block !== previous) && !/\s$/u.test(pieces.at(-1) ?? '') && !/^\s/u.test(value)) {
      spaces.push(length++)
      pieces.push(' ')
    }
    previous = block
    pending = false
    pieces.push(value)
    length += value.length
  }
  const result = new ChapterText(pieces.join(''), spaces)
  cache.set(fragment, result)
  return result
}

/** A toolbar click needs an immediate snippet from the mounted source. */
export function bookmarkExcerpt(fragment: DocumentFragment, offset: number) {
  const existing = cache.get(fragment)
  if (existing) return existing.excerpt(offset)
  const iterator = build(fragment)
  let step = iterator.next()
  while (!step.done) step = iterator.next()
  return step.value.excerpt(offset)
}

export async function searchIndex(fragment: DocumentFragment, signal: AbortSignal) {
  const existing = cache.get(fragment)
  if (existing) return existing
  const iterator = build(fragment)
  let started = performance.now()
  for (;;) {
    signal.throwIfAborted()
    const step = iterator.next()
    if (step.done) return step.value
    if (performance.now() - started > 8) {
      await new Promise(resolve => setTimeout(resolve, 0))
      started = performance.now()
    }
  }
}
