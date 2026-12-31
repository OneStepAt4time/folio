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

/** Maps the mounted chapter to text offsets. One unit is a CSS column in
 * Pages mode or a vertical CSS pixel in Continuous mode. */
export class Pagination {
  private runs: Run[] = []
  private width = 1
  private start = 0
  private viewportWidth = 0
  private viewportHeight = 0
  private rtl = false
  continuous = false
  count = 1
  page = 0

  constructor(private viewport: HTMLElement, private article: HTMLElement) {}

  index() {
    this.runs = runsOf(this.article)
  }

  get length() {
    return this.runs.at(-1)?.end ?? 0
  }

  offsetOf(target: Element) {
    return this.runs.find(run => target.contains(run.node))?.start ?? this.firstOffset(this.containing(target))
  }

  measure() {
    this.viewportWidth = this.viewport.clientWidth
    this.viewportHeight = this.viewport.clientHeight
    this.continuous = this.viewport.closest('[data-layout="scroll"]') !== null
    if (this.continuous) {
      this.count = Math.max(0, this.viewport.scrollHeight - this.viewport.clientHeight) + 1
      return
    }
    // The column gap is a buffer against subpixel rounding at the clip edge.
    // Keep fractional CSS pixels. An integer clientWidth would introduce a
    // growing alignment error on every subsequent page on narrow screens.
    const rect = this.article.getBoundingClientRect()
    this.width = rect.width + parseFloat(getComputedStyle(this.article).columnGap)
    this.rtl = getComputedStyle(this.article).direction === 'rtl'
    this.start = (this.rtl ? rect.right : rect.left) + this.viewport.scrollLeft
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
    if (this.continuous) {
      return Math.max(0, Math.round(rect.top - this.viewport.getBoundingClientRect().top + this.viewport.scrollTop))
    }
    const distance = this.rtl ? this.start - rect.right - this.viewport.scrollLeft
      : rect.left + this.viewport.scrollLeft - this.start
    return Math.max(0, Math.floor((distance + 1) / this.width))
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
    let hi = this.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (this.pageAt(mid) < page) lo = mid + 1
      else hi = mid
    }
    return lo
  }

  show(page: number) {
    this.page = Math.max(0, Math.min(page, this.count - 1))
    if (this.continuous) {
      if (Math.round(this.viewport.scrollTop) !== this.page) this.viewport.scrollTop = this.page
      this.viewport.scrollLeft = 0
    } else {
      this.viewport.scrollTop = 0
      this.viewport.scrollLeft = this.page * this.width * (this.rtl ? -1 : 1)
    }
  }

  /** Browser find, selection and assistive navigation can move even an
   * overflow-hidden viewport. Ignore our own scrolls (including rounding). */
  externalPosition() {
    // At a resize the browser can clamp the scroll offset before our resize
    // observer runs. Reflow from the saved text offset, not stale columns.
    if (this.viewportWidth !== this.viewport.clientWidth || this.viewportHeight !== this.viewport.clientHeight) return
    if (this.continuous) {
      const top = Math.max(0, Math.min(this.count - 1, Math.round(this.viewport.scrollTop)))
      return top === this.page ? undefined : top
    }
    const distance = Math.abs(this.viewport.scrollLeft)
    if (Math.abs(distance - this.page * this.width) <= 1 && !this.viewport.scrollTop) return
    return Math.round(distance / this.width)
  }
}
