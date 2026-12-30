// Text offsets keep a position stable through reflow.
// Images count as one character so image-only pages can have bookmarks too.
interface Run {
  node: Node
  start: number
  end: number
}

function runsOf(root: Node) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  const runs: Run[] = []
  let length = 0
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const size = node instanceof Text ? node.length : Number(node instanceof HTMLImageElement)
    if (!size) continue
    runs.push({ node, start: length, end: length + size })
    length += size
  }
  return runs
}

// Only immutable source fragments are indexed. Their text can be collected
// with the book, and both search and bookmarks use the same offsets.
const chapterText = new WeakMap<DocumentFragment, string>()

export function searchable(chapter: DocumentFragment): string {
  const cached = chapterText.get(chapter)
  if (cached !== undefined) return cached
  const text = runsOf(chapter).map(({ node }) => node.nodeValue ?? ' ').join('')
  chapterText.set(chapter, text)
  return text
}

/** Maps zero-based CSS columns to offsets in the currently mounted chapter. */
export class Pagination {
  private runs: Run[] = []
  private width = 1
  private start = 0
  count = 1
  page = 0

  constructor(private viewport: HTMLElement, private article: HTMLElement) {}

  index() {
    this.runs = runsOf(this.article)
  }

  measure() {
    // The column gap is a buffer against subpixel rounding at the clip edge.
    // Keep fractional CSS pixels. An integer clientWidth would introduce a
    // growing alignment error on every subsequent page on narrow screens.
    const rect = this.article.getBoundingClientRect()
    this.width = rect.width + parseFloat(getComputedStyle(this.article).columnGap)
    this.start = rect.left + this.viewport.scrollLeft
    this.count = Math.max(1, Math.round((this.article.scrollWidth - this.article.clientWidth) / this.width) + 1)
  }

  private runAt(offset: number) {
    let lo = 0
    let hi = this.runs.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      const run = this.runs[mid]
      if (run && run.end <= offset) lo = mid + 1
      else hi = mid
    }
    return this.runs[lo]
  }

  range(offset: number, length = 1) {
    const a = this.runAt(offset)
    const b = this.runAt(offset + length - 1)
    if (!a || !b) return
    const range = document.createRange()
    if (a.node instanceof Text) range.setStart(a.node, offset - a.start)
    else range.setStartBefore(a.node)
    if (b.node instanceof Text) range.setEnd(b.node, offset + length - b.start)
    else range.setEndAfter(b.node)
    return range
  }

  containing(target: Element | Range) {
    const rect = target.getClientRects()[0] ?? target.getBoundingClientRect()
    return Math.max(0, Math.floor((rect.left + this.viewport.scrollLeft - this.start + 1) / this.width))
  }

  pageAt(offset: number) {
    if (offset === 0) return 0
    let range = this.range(offset)
    // Collapsed whitespace between block elements can have no rectangle.
    while (range && !range.getClientRects().length) {
      const run = this.runAt(offset)
      if (!run) break
      offset = run.end
      range = this.range(offset)
    }
    return range ? this.containing(range) : this.count - 1
  }

  /** Binary search avoids measuring every character on a page turn. */
  firstOffset(page: number) {
    if (page === 0) return 0
    let lo = 0
    let hi = this.runs.at(-1)?.end ?? 0
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (this.pageAt(mid) < page) lo = mid + 1
      else hi = mid
    }
    return lo
  }

  show(page: number) {
    this.page = Math.max(0, Math.min(page, this.count - 1))
    this.viewport.scrollLeft = this.page * this.width
  }
}
