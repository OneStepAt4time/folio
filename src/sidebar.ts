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

export function renderContents(book: Book, open: (chapter: number) => void) {
  chapters.replaceChildren()
  marks.replaceChildren()
  for (const [index, chapter] of book.chapters.entries()) {
    const button = document.createElement('button')
    button.title = chapter.title
    button.append(textElement('span', String(index + 1).padStart(2, '0')), textElement('span', chapter.title))
    button.onclick = () => open(index)
    chapters.append(button)
  }
  showContents(true)
}

export function selectChapter(index: number, title: string) {
  const active = chapters.querySelector('[aria-current]')
  active?.removeAttribute('aria-current')
  active?.querySelector('svg')?.remove()
  const button = chapters.children[index]
  if (button instanceof HTMLButtonElement && button.lastElementChild) {
    button.title = title
    button.lastElementChild.textContent = title
  }
  button?.setAttribute('aria-current', 'location')
  button?.append(icon(BookOpen))
  button?.scrollIntoView({ block: 'nearest' })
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
