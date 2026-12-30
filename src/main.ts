import './style.css'
import './panels.css'
import { initAbout } from './about'
import type { Book } from './epub'
import { initReferences } from './epub-references'
import { SessionError } from './epub-session'
import { example } from './example'
import sampleCover from './cover.webp'
import { watchImages } from './images'
import { initLibrary } from './library'
import { initNavigation } from './navigation'
import { renderBookmarks, renderContents, selectChapter, showContents } from './sidebar'
import { Pagination, searchable } from './pagination'
import { initSearch } from './search'
import { maxMarks, persistLocation, persistMark, readingState, sampleId, validateChapter, type ReadingPosition } from './storage'
import { el, initAppearance, initControls, initPanel, label, notify, setCover } from './ui'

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

function save() {
  persistLocation(id, state.location)
}

function currentMark() {
  return state.marks.find(mark => mark.chapter === state.location.chapter && pages.pageAt(mark.offset) === pages.page)
}

function bookmarkStatus() {
  const saved = Boolean(currentMark())
  el('bookmark').ariaPressed = String(saved)
  label(el('bookmark'), saved ? 'Remove bookmark' : 'Add bookmark')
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
    const text = source ? searchable(source) : ''
    const excerpt = text.slice(state.location.offset, state.location.offset + 80).trim()
    const added = { ...state.location, excerpt: excerpt || 'Illustration' }
    state.marks.push(added)
    persistMark(id, added, true)
    state.marks.sort((a, b) => a.chapter - b.chapter || a.offset - b.offset)
  }
  if (mark) persistMark(id, mark, false)
  bookmarkStatus()
  renderMarks()
}

function updatePage() {
  const chapter = state.location.chapter
  prev.disabled = chapter === 0 && pages.page === 0
  next.disabled = chapter === book.chapters.length - 1 && pages.page === pages.count - 1
  progress.max = String(pages.count)
  progress.value = String(pages.page + 1)
  progress.disabled = pages.count === 1
  const ratio = pages.count === 1 ? 1 : pages.page / (pages.count - 1)
  progress.style.setProperty('--progress', `${ratio * 100}%`)
  el('chapter-count').textContent = `Chapter ${chapter + 1} of ${book.chapters.length}`
  const position = `Page ${pages.page + 1} of ${pages.count}`
  el('page-count').textContent = position
  progress.setAttribute('aria-valuetext', position)
  bookmarkStatus()
}

function reflow() {
  if (!viewport.clientHeight || !viewport.clientWidth) return
  pages.measure()
  pages.show(pages.pageAt(state.location.offset))
  updatePage()
}

function turnTo(page: number) {
  if ('highlights' in CSS) CSS.highlights.delete('found')
  pages.show(page)
  state.location.offset = pages.firstOffset(pages.page)
  updatePage()
  save()
}

/** Commit a fully loaded chapter in one step. A failed or outdated read
 * leaves the existing text, images, progress and keyboard focus untouched. */
function mount(chapter: number, content: DocumentFragment, offset: number | 'end', restore: boolean,
  fragment?: string, highlight?: number) {
  const section = book.chapters[chapter]
  if (!section) return
  drawer.close()
  if ('highlights' in CSS) CSS.highlights.delete('found')
  stopImages?.()
  source = content
  if (offset !== 'end' && (offset || state.marks.some(mark => mark.chapter === chapter))) {
    offset = validateChapter(id, chapter, searchable(content).length, offset)
  }
  article.lang = section.lang ?? (id === sampleId ? 'en' : 'und')
  article.dir = section.dir ?? 'ltr'
  bookWarnings.textContent = book.warnings?.join(' ') ?? ''
  article.replaceChildren(content.cloneNode(true))
  stopImages = book.image ? watchImages(book, viewport, reflow) : undefined
  pages.index()
  pages.measure()
  const anchor = fragment ? document.getElementById(fragment) : null
  state.location = { chapter, offset: offset === 'end' ? 0 : offset }
  if (anchor) turnTo(pages.containing(anchor))
  else if (offset === 'end') turnTo(pages.count - 1)
  else {
    pages.show(pages.pageAt(offset))
    updatePage()
    if (!restore) save()
    if (highlight && 'highlights' in CSS) {
      const match = pages.range(offset, highlight)
      if (match) CSS.highlights.set('found', new Highlight(match))
    }
  }
  selectChapter(chapter, section.title)
  document.title = `${section.title} · ${book.title} — Folio`
  if (!restore) reader.focus({ preventScroll: true })
}

function openChapter(chapter: number, offset: number | 'end' = 0, fragment?: string, restore = false, highlight?: number) {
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
  const target = pages.page + step
  if (target >= 0 && target < pages.count) turnTo(target)
  else openChapter(state.location.chapter + step, step > 0 ? 0 : 'end')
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
  openChapter(state.location.chapter, state.location.offset, undefined, true)
}

initControls()
initPanel()
initAppearance(reflow)
const resetSearch = initSearch(() => book, (chapter, offset, length) => {
  openChapter(chapter, offset, undefined, false, length)
})
initLibrary(sample, display, undefined, key => {
  if (key !== id) return
  bookmarkStatus()
  renderMarks()
})
initNavigation(turn, turnTo)
initReferences(article, () => book, (chapter, fragment) => openChapter(chapter, 0, fragment))
el('index').onclick = () => showContents(true)
el('saved').onclick = () => {
  showContents(false)
  renderMarks()
}
el('bookmark').onclick = () => toggleMark(currentMark())
article.onclick = event => {
  const link = event.target instanceof Element && event.target.closest<HTMLAnchorElement>('a[data-chapter]')
  if (link) {
    event.preventDefault()
    openChapter(Number(link.dataset.chapter), 0, link.dataset.fragment)
  }
}
article.addEventListener('focusin', event => {
  if (event.target instanceof HTMLAnchorElement) turnTo(pages.containing(event.target))
})

new ResizeObserver(reflow).observe(viewport)
document.fonts.addEventListener('loadingdone', reflow)
initAbout()
