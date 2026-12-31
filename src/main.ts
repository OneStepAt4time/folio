import './style.css'
import './panels.css'
import { chapterLength, chapterView } from './chapter-view'
import { initAbout } from './about'
import type { Book } from './epub'
import { initReferences } from './epub-references'
import { SessionError } from './epub-session'
import { example } from './example'
import { followHistory, readingLink, recordPosition } from './history'
import sampleCover from './cover.webp'
import { watchImages } from './images'
import { initLibrary } from './library'
import { initNavigation } from './navigation'
import { initTabs, renderBookmarks, renderContents, selectChapter } from './sidebar'
import { Pagination, textLength } from './pagination'
import { bookmarkExcerpt } from './text-index'
import { initSearch } from './search'
import { maxMarks, persistLocation, persistMark, readingState, sampleId, validateChapter, type ReadingPosition } from './storage'
import { el, initAppearance, initControls, initPanel, notify, setCover } from './ui'

const reader = el('reader')
const viewport = el('viewport')
const article = el('content')
const bookWarnings = document.createElement('div')
bookWarnings.setAttribute('role', 'status')
el('author').after(bookWarnings)
const drawer = el('drawer', HTMLDialogElement)
const prev = el('prev', HTMLButtonElement)
const next = el('next', HTMLButtonElement)
const progress = el('progress', HTMLInputElement)
const pages = new Pagination(viewport, article)
const sample = example()
let book = sample
let id = sampleId
let state = readingState(id)
let coverUrl: string | undefined
let stopImages: (() => void) | undefined
let navigation: AbortController | undefined
let source: DocumentFragment | undefined
let part: { start: number; index: number; count: number; length?: number | undefined } = { start: 0, index: 0, count: 1 }

function lengthOf(content: DocumentFragment) {
  return chapterLength(content) ?? textLength(content)
}
// A reload resumes the library, including repairs or changes from another tab.
// A pasted link has no history state. On reload the URL can lag behind
// the current entry if a deferred scroll update ran during navigation.
let requested = history.state === null ? readingLink() : undefined

function save() {
  persistLocation(id, state.location)
}

function currentMark() {
  return state.marks.find(mark => mark.chapter === state.location.chapter && mark.offset === state.location.offset)
}

function bookmarkStatus() {
  const saved = Boolean(currentMark())
  el('bookmark').ariaPressed = String(saved)
}

function renderMarks() {
  renderBookmarks(book, state.marks, mark => openChapter(mark.chapter, mark.offset), toggleMark)
}

function toggleMark(mark: ReadingPosition | undefined) {
  if (mark) state.marks = state.marks.filter(item => item !== mark)
  else {
    if (state.marks.length >= maxMarks) {
      notify('You have 1,000 bookmarks. Export a backup and remove a bookmark before adding another.')
      return
    }
    const excerpt = source ? bookmarkExcerpt(source, state.location.offset) : ''
    const added = { ...state.location, excerpt: excerpt || 'Illustration' }
    state.marks.push(added)
    persistMark(id, added, true)
    state.marks.sort((a, b) => a.chapter - b.chapter || a.offset - b.offset)
  }
  if (mark) persistMark(id, mark, false)
  bookmarkStatus()
  renderMarks()
}

// Replacing an unchanged text node can interrupt an assistive technology's
// queued page announcement, especially for the region's accessible name.
function setCounter(element: HTMLElement, value: string) {
  if (element.textContent !== value) element.textContent = value
}

function updatePage() {
  const chapter = state.location.chapter
  prev.disabled = chapter === 0 && !part.index && pages.page === 0
  const last = part.index === part.count - 1
  next.disabled = chapter === book.chapters.length - 1 && last && pages.page === pages.count - 1
  const min = pages.continuous ? 0 : 1
  progress.min = String(min)
  progress.max = String(pages.count - 1 + min)
  progress.value = String(pages.page + min)
  const unit = part.count > 1 ? 'part' : 'chapter'
  progress.ariaLabel = (pages.continuous ? 'Position in ' : 'Page in ') + unit
  progress.disabled = pages.count === 1
  const ratio = pages.count === 1 ? 1 : pages.page / (pages.count - 1)
  progress.style.setProperty('--progress', `${ratio * 100}%`)
  const suffix = part.count > 1 ? ` · Part ${part.index + 1}/${part.count}` : ''
  setCounter(el('chapter-count'), `Chapter ${chapter + 1} of ${book.chapters.length}` + suffix)
  // Weight chapters equally to keep unopened chapters out of memory.
  const fraction = last && pages.page === pages.count - 1 ? 1 : state.location.offset / Math.max(1, part.length ?? pages.length)
  const total = (chapter + Math.min(1, fraction)) / book.chapters.length
  setCounter(el('book-progress'), `${Math.floor(total * 100)}% of book`)
  const position = pages.continuous ? `${Math.round(ratio * 100)}% of ${unit}` : `Page ${pages.page + 1} of ${pages.count}`
  const counter = el('page-count')
  counter.ariaLive = pages.continuous ? 'off' : 'polite'
  setCounter(counter, position)
  progress.setAttribute('aria-valuetext', position)
  bookmarkStatus()
}

function reflow() {
  if (!source || !viewport.clientHeight || !viewport.clientWidth) return
  pages.measure()
  pages.show(pages.pageAt(state.location.offset - part.start))
  updatePage()
}

function turnTo(page: number, transient = false) {
  if ('highlights' in CSS) CSS.highlights.delete('found')
  pages.show(page)
  state.location.offset = part.start + pages.firstOffset(pages.page)
  updatePage()
  save()
  recordPosition(id, state.location, transient ? 'scroll' : 'push')
}

/** Commit a fully loaded chapter in one step. A failed or outdated read
 * leaves the existing text, images, progress and keyboard focus untouched. */
function mount(chapter: number, content: DocumentFragment, offset: number | 'end', restore: boolean,
  fragment?: string, highlight?: number, partIndex?: number) {
  const section = book.chapters[chapter]
  if (!section) return
  drawer.close()
  if ('highlights' in CSS) CSS.highlights.delete('found')
  stopImages?.()
  // The library can still be restoring a book after the toolbar appears.
  // Bind shortcuts only once an actual chapter can receive a page turn.
  if (!source) {
    initNavigation(turn, turnTo)
    el('bookmark', HTMLButtonElement).disabled = false
    el('search', HTMLButtonElement).disabled = false
  }
  source = content
  if (offset !== 'end' && (offset || state.marks.some(mark => mark.chapter === chapter))) {
    offset = validateChapter(id, chapter, lengthOf(content), offset)
  }
  article.lang = section.lang ?? (id === sampleId ? 'en' : 'und')
  article.dir = section.dir ?? 'ltr'
  bookWarnings.textContent = book.warnings?.join(' ') ?? ''
  const view = chapterView(content, offset, fragment, partIndex)
  part = view
  article.replaceChildren(view.content)
  stopImages = book.image ? watchImages(book, viewport, reflow) : undefined
  pages.index()
  pages.measure()
  const anchor = fragment ? document.getElementById(fragment) : null
  const start = anchor ? pages.offsetOf(anchor)
    : offset === 'end' ? pages.firstOffset(pages.count - 1) : Math.max(0, offset - part.start)
  state.location = { chapter, offset: start + part.start }
  pages.show(offset === 'end' ? pages.count - 1 : pages.pageAt(start))
  updatePage()
  if (!restore) save()
  if (!restore || !requested) recordPosition(id, state.location, restore ? 'replace' : 'push')
  if (highlight && 'highlights' in CSS) {
    const match = pages.range(start, highlight)
    if (match) CSS.highlights.set('found', new Highlight(match))
  }
  selectChapter(chapter)
  document.title = `${section.title} · ${book.title} — Folio`
  if (!restore) reader.focus({ preventScroll: true })
}

function openChapter(chapter: number, offset: number | 'end' = 0, fragment?: string, restore = false, highlight?: number,
  linked = false) {
  if (!book.chapters[chapter]) return
  navigation?.abort()
  navigation = new AbortController()
  const { signal } = navigation
  reader.setAttribute('aria-busy', 'true')
  const loading = fragment && book.resolve
    ? book.resolve(chapter, signal, fragment.slice('epub-'.length))
    : book.read(chapter, signal).then(content => ({ index: chapter, content }))
  loading.then(({ index, content }) => {
    if (signal.aborted) return
    if (linked && typeof offset === 'number' && offset > lengthOf(content)) {
      notify('This link points past the chapter. Choose a passage from Contents.')
      openChapter(state.location.chapter, state.location.offset, undefined, true)
      return
    }
    mount(index, content, offset, restore, fragment, highlight)
  }).catch((error: unknown) => {
    if (signal.aborted) return
    drawer.close()
    notify(error instanceof SessionError ? 'Could not open this chapter. Reopen the book from Library.'
      : 'Could not open this chapter. Choose another chapter from Contents.')
  }).finally(() => {
    if (!signal.aborted) {
      navigation = undefined
      reader.removeAttribute('aria-busy')
    }
  })
}

function turn(step: -1 | 1) {
  const distance = pages.continuous ? Math.max(1, Math.floor(viewport.clientHeight * 0.9)) : 1
  const target = Math.min(pages.count - 1, Math.max(0, pages.page + step * distance))
  if (target !== pages.page) turnTo(target)
  else if (source && part.index + step >= 0 && part.index + step < part.count) {
    navigation?.abort()
    reader.removeAttribute('aria-busy')
    mount(state.location.chapter, source, step > 0 ? 0 : 'end', false, undefined, undefined, part.index + step)
  } else openChapter(state.location.chapter + step, step > 0 ? 0 : 'end')
}

function display(key: string, selected: Book) {
  resetSearch()
  navigation?.abort()
  stopImages?.()
  stopImages = undefined
  book.close?.()
  if (coverUrl) URL.revokeObjectURL(coverUrl)
  coverUrl = selected.cover ? URL.createObjectURL(selected.cover) : undefined
  id = key
  book = selected
  state = readingState(id)
  article.classList.toggle('sample', id === sampleId)
  el('book-title').textContent = book.title
  el('reader-title').textContent = 'Reading ' + book.title
  el('author').textContent = book.author
  setCover(el('cover'), id === sampleId ? sampleCover : coverUrl)
  el('query', HTMLInputElement).value = ''
  renderContents(book, openChapter)
  if (requested?.id === id) {
    const target = requested
    requested = undefined
    if (book.chapters[target.chapter]) {
      openChapter(target.chapter, target.offset, undefined, false, undefined, true)
      return
    }
    notify('This link points to a missing chapter. Choose a chapter from Contents.')
  }
  openChapter(state.location.chapter, state.location.offset, undefined, true)
}

initControls()
initPanel()
initAppearance(reflow)
const resetSearch = initSearch(() => book, (chapter, offset, length) => {
  openChapter(chapter, offset, undefined, false, length)
})
const openBook = initLibrary(sample, display, requested?.id, key => {
  if (key !== id) return
  bookmarkStatus()
  renderMarks()
})
initReferences(article, () => book, (chapter, fragment) => openChapter(chapter, 0, fragment))
followHistory(link => {
  if (link.id !== id) {
    requested = link
    openBook(link.id)
  } else if (book.chapters[link.chapter]) {
    requested = undefined
    openChapter(link.chapter, link.offset, undefined, false, undefined, true)
  }
})
el('skip').onclick = event => {
  event.preventDefault()
  reader.focus({ preventScroll: true })
}
initTabs(renderMarks)
el('bookmark').onclick = () => toggleMark(currentMark())
article.onclick = event => {
  const link = event.target instanceof Element && event.target.closest<HTMLAnchorElement>('a[data-chapter]')
  if (link) {
    event.preventDefault()
    openChapter(Number(link.dataset.chapter), 0, link.dataset.fragment)
  }
}
article.addEventListener('focusin', event => {
  if (event.target instanceof HTMLAnchorElement || event.target instanceof HTMLButtonElement) {
    if (pages.continuous) event.target.scrollIntoView({ block: 'nearest' })
    else turnTo(pages.containing(event.target))
  }
})

viewport.addEventListener('scroll', () => {
  const page = pages.externalPosition()
  if (page !== undefined) turnTo(page, true)
})

new ResizeObserver(reflow).observe(viewport)
document.fonts.addEventListener('loadingdone', reflow)
initAbout()
