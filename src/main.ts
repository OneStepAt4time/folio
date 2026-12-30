import './style.css'
import './panels.css'
import type { Book } from './epub'
import { example } from './example'
import sampleCover from './cover.webp'
import { initLibrary } from './library'
import { initNavigation } from './navigation'
import { renderBookmarks, renderContents, selectChapter, showContents } from './sidebar'
import { Pagination } from './pagination'
import { initSearch } from './search'
import { readingState, remember, sampleId, type ReadingPosition } from './storage'
import { el, initAppearance, initControls, initPanel, label, notify, setCover } from './ui'

const reader = el('reader')
const viewport = el('viewport')
const article = el('content')
const drawer = el('drawer', HTMLDialogElement)
const prev = el('prev', HTMLButtonElement)
const next = el('next', HTMLButtonElement)
const progress = el('progress', HTMLInputElement)
const pages = new Pagination(viewport, article)
const sample = example()
let book = sample
let id = sampleId
let state = readingState(id, book.chapters.length)
let warned = false
const objects = new Map<Blob, string>()

function imageUrl(image: Blob) {
  const url = objects.get(image) ?? URL.createObjectURL(image)
  objects.set(image, url)
  return url
}

function save() {
  if (!remember(id, state) && !warned) {
    notify('Could not save your place. Allow browser storage to keep your progress.')
    warned = true
  }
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
    state.marks.push({ ...state.location })
    state.marks.sort((a, b) => a.chapter - b.chapter || a.offset - b.offset)
  }
  save()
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

/** Reflow restores the same offset. Only deliberate navigation writes a new position. */
function openChapter(chapter: number, offset: number | 'end' = 0, fragment?: string, restore = false) {
  const section = book.chapters[chapter]
  if (!section) return
  drawer.close()
  if ('highlights' in CSS) CSS.highlights.delete('found')
  article.replaceChildren(section.content.cloneNode(true))
  for (const img of article.querySelectorAll<HTMLImageElement>('img[data-image]')) {
    const source = book.images.get(img.dataset.image ?? '')
    if (source) img.src = imageUrl(source)
    img.addEventListener('load', reflow, { once: true })
  }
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
  }
  selectChapter(chapter)
  document.title = `${section.title} · ${book.title} — Folio`
  if (!restore) reader.focus({ preventScroll: true })
}

function turn(step: -1 | 1) {
  const target = pages.page + step
  if (target >= 0 && target < pages.count) turnTo(target)
  else openChapter(state.location.chapter + step, step > 0 ? 0 : 'end')
}

function display(key: string, selected: Book) {
  for (const url of objects.values()) URL.revokeObjectURL(url)
  objects.clear()
  id = key
  book = selected
  state = readingState(id, book.chapters.length)
  article.classList.toggle('sample', id === sampleId)
  el('book-title').textContent = book.title
  el('author').textContent = book.author
  setCover(el('cover'), id === sampleId ? sampleCover : book.cover && imageUrl(book.cover))
  el('query', HTMLInputElement).value = ''
  renderContents(book, openChapter)
  openChapter(state.location.chapter, state.location.offset, undefined, true)
}

initControls()
initPanel()
initAppearance(reflow)
initLibrary(sample, display)
initSearch(() => book, (chapter, offset, length) => {
  openChapter(chapter, offset)
  const match = pages.range(offset, length)
  if (match && 'highlights' in CSS) CSS.highlights.set('found', new Highlight(match))
})

initNavigation(turn, turnTo)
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
