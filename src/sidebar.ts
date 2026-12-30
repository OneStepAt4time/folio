import { Bookmark, BookOpen } from 'lucide'
import type { Book } from './epub'
import type { ReadingPosition } from './storage'
import { el, icon, removeButton, textElement } from './ui'

const chapters = el('chapters')
const marks = el('marks')

export function showContents(visible: boolean) {
  chapters.hidden = !visible
  marks.hidden = visible
  el('index').ariaPressed = String(visible)
  el('saved').ariaPressed = String(!visible)
  if (visible) chapters.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' })
}

const batchSize = 128
let select: (index: number) => void

/** Keep only one window of a large contents list in the DOM. */
export function renderContents(book: Book, open: (chapter: number) => void) {
  marks.replaceChildren()
  let start = 0
  let current = -1
  const rows = new Map<number, HTMLButtonElement>()

  function more(label: string, offset: number) {
    const button = textElement('button', label)
    button.onclick = () => {
      draw(offset)
      rows.get(offset)?.focus()
      chapters.scrollTop = 0
    }
    chapters.append(button)
  }

  function refresh() {
    // One XHTML read can resolve several titles in a split document.
    for (const [index, button] of rows) {
      const title = book.chapters[index]?.title
      if (title && title !== button.title && button.children[1]) {
        button.children[1].textContent = title
        button.title = title
      }
      if (index === current) {
        if (!button.hasAttribute('aria-current')) {
          button.setAttribute('aria-current', 'location')
          button.append(icon(BookOpen))
        }
      } else if (button.hasAttribute('aria-current')) {
        button.removeAttribute('aria-current')
        button.querySelector('svg')?.remove()
      }
    }
  }

  function draw(offset: number) {
    start = offset
    rows.clear()
    chapters.replaceChildren()
    if (start) more('Previous chapters', start - batchSize)
    const end = Math.min(start + batchSize, book.chapters.length)
    for (let index = start; index < end; index++) {
      const button = document.createElement('button')
      const title = textElement('span', '')
      title.dir = 'auto'
      button.append(textElement('span', String(index + 1).padStart(2, '0')), title)
      button.onclick = () => open(index)
      rows.set(index, button)
      chapters.append(button)
    }
    if (end < book.chapters.length) more('Next chapters', end)
    refresh()
  }

  select = index => {
    current = index
    if (!rows.has(current)) draw(Math.floor(index / batchSize) * batchSize)
    else refresh()
    rows.get(index)?.scrollIntoView({ block: 'nearest' })
  }
  draw(0)
  showContents(true)
}

export function selectChapter(index: number) {
  select(index)
}

export function renderBookmarks(
  book: Book,
  bookmarks: readonly ReadingPosition[],
  jump: (position: ReadingPosition) => void,
  remove: (position: ReadingPosition) => void,
) {
  if (marks.hidden) return
  marks.replaceChildren()
  if (!bookmarks.length) {
    const empty = document.createElement('div')
    empty.className = 'empty'
    empty.append(
      icon(Bookmark),
      textElement('strong', 'No bookmarks yet'),
      textElement('p', 'Select the bookmark in the toolbar to save your place.'),
    )
    marks.append(empty)
    return
  }

  for (const [i, mark] of bookmarks.entries()) {
    const chapter = book.chapters[mark.chapter]
    if (!chapter) continue
    const row = document.createElement('div')
    const button = document.createElement('button')
    // Older marks have no excerpt. Listing them should never open a chapter.
    button.append(textElement('strong', chapter.title), textElement('span', mark.excerpt || 'Saved passage'))
    button.onclick = () => jump(mark)
    row.append(button, removeButton(`Remove bookmark ${i + 1}`, () => {
      remove(mark)
      const next = marks.children[Math.min(i, marks.children.length - 1)]?.querySelector('button')
      const target = next ?? el('saved')
      target.focus()
    }))
    marks.append(row)
  }
}
