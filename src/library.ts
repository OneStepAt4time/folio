import { parseEpub, type Book } from './epub'
import sampleCover from './cover.webp'
import {
  deleteBook, getFile, identify, listBooks, putBook, readingState, recent, remember, sampleId, type Entry,
} from './storage'
import { el, notify, textElement, setCover, removeButton } from './ui'

/** File slices share the browser's backing store. Neither the reader nor
 * IndexedDB needs a JS buffer containing the original publication. */
async function loadBook(input: File | string, signal: AbortSignal) {
  if (!window.isSecureContext || !('subtle' in crypto)) {
    throw new Error('To import books, open the local HTML file or use Folio over HTTPS.')
  }
  const file = typeof input === 'string' ? await getFile(input)
    : new File([input], 'book.epub', { type: 'application/epub+zip' })
  const book = await parseEpub(file, signal)
  signal.addEventListener('abort', book.close, { once: true })
  try {
    const { id, stored } = typeof input === 'string' ? { id: input, stored: true } : await identify(file, book, signal)
    // Resolve the initial chapter before replacing a working book.
    const { location } = readingState(id, book.chapters.length)
    await book.read(location.chapter, signal)
    signal.throwIfAborted()
    if (stored) return { id, book, saved: Promise.resolve(true) }

    const entry: Entry = { id, title: book.title, author: book.author, fingerprint: book.fingerprint }
    if (book.cover) entry.cover = book.cover
    // Let the reader show the first page while the browser persists the file.
    const saved = putBook(entry, file).then(() => true, () => false)
    return { id, book, saved }
  } catch (error) {
    book.close()
    throw error
  } finally {
    signal.removeEventListener('abort', book.close)
  }
}

/** Only the last requested book can replace the current one. */
export function initLibrary(sample: Book, display: (id: string, book: Book) => void, initialId?: string) {
  const file = el('file', HTMLInputElement)
  const shelf = el('shelf', HTMLDialogElement)
  const dialog = el('confirm', HTMLDialogElement)
  const books = el('books')
  const drop = el('drop')
  const covers: string[] = []
  let current = sampleId
  let opening: AbortController | undefined

  function open(input: File | string) {
    opening?.abort()
    shelf.close()
    if (input === sampleId) {
      current = sampleId
      remember('current', sampleId)
      notify('')
      display(current, sample)
      return
    }

    opening = new AbortController()
    const { signal } = opening
    notify('Opening book…', 0)
    loadBook(input, signal).then(async ({ id, book, saved }) => {
      if (signal.aborted) {
        book.close()
        return
      }
      current = id
      notify('')
      display(id, book)
      const progress = 'Saving book to your library…'
      const saving = window.setTimeout(() => {
        if (!signal.aborted && !el('notice').textContent) notify(progress, 0)
      }, 800)
      const stored = await saved
      if (stored && shelf.open && typeof input !== 'string') renderShelf()
      clearTimeout(saving)
      if (current !== id) return
      if (stored) remember('current', id)
      if (opening?.signal !== signal) return
      if (!stored) {
        notify('Reading this copy temporarily. Free up browser storage and reopen the EPUB to keep it.')
      } else if (el('notice').textContent === progress) {
        notify('Book saved to your library.', 1800)
      }
    }).catch((error: unknown) => {
      if (signal.aborted) return
      notify(error instanceof Error && !(error instanceof DOMException)
        ? error.message : 'Could not open this book. Try another EPUB.')
    })
  }

  function confirmDelete(entry: Entry, row: HTMLElement) {
    const remove = el('remove', HTMLButtonElement)
    const message = el('remove-message')
    message.textContent = `Remove “${entry.title}” and its bookmarks from this browser? Your original file will stay on your device.`
    remove.onclick = () => {
      remove.disabled = true
      deleteBook(entry.id).then(() => {
        remember(entry.id, null)
        dialog.close()
        if (entry.id === current) open(sampleId)
        row.remove()
        el('add').focus()
      }).catch(() => {
        message.textContent = 'Could not remove the book. Check your browser storage settings and try again.'
      }).finally(() => { remove.disabled = false })
    }
    dialog.showModal()
  }

  function renderEntry(entry: Entry) {
    const row = document.createElement('div')
    const button = document.createElement('button')
    const cover = document.createElement('div')
    if (entry.id === sampleId) setCover(cover, sampleCover)
    else {
      const src = entry.cover ? URL.createObjectURL(entry.cover) : undefined
      if (src) covers.push(src)
      setCover(cover, src)
    }
    const label = document.createElement('span')
    label.append(textElement('strong', entry.title), textElement('span', entry.author))
    if (entry.id === current) button.setAttribute('aria-current', 'true')
    button.append(cover, label)
    button.onclick = () => open(entry.id)
    row.append(button)
    if (entry.id !== sampleId) {
      row.append(removeButton(`Remove ${entry.title}`, () => confirmDelete(entry, row)))
    }
    books.append(row)
  }

  let shelfRequest = 0
  function renderShelf() {
    const request = ++shelfRequest
    clearShelf()
    renderEntry({ id: sampleId, title: sample.title, author: sample.author })
    listBooks().then(entries => {
      if (shelf.open && request === shelfRequest) entries.forEach(renderEntry)
    }).catch(() => {
      if (shelf.open && request === shelfRequest) {
        books.append(textElement('p', 'Your library is unavailable. You can still open an EPUB from this device.'))
      }
    })
  }
  function clearShelf() {
    covers.forEach(src => URL.revokeObjectURL(src))
    covers.length = 0
    books.replaceChildren()
  }
  el('library').onclick = () => {
    shelf.showModal()
    renderShelf()
  }
  shelf.onclose = () => {
    if (!shelf.open) clearShelf()
  }
  el('add').onclick = el('open').onclick = () => file.click()
  file.onchange = () => {
    const selected = file.files?.[0]
    file.value = ''
    if (selected) open(selected)
  }
  document.ondragover = event => {
    if (!event.dataTransfer?.types.includes('Files')) return
    event.preventDefault()
    drop.hidden = false
  }
  document.ondragleave = event => { if (!event.relatedTarget) drop.hidden = true }
  document.ondrop = event => {
    event.preventDefault()
    drop.hidden = true
    if (document.querySelector('dialog[open]:not(#shelf)')) return
    const selected = event.dataTransfer?.files[0]
    if (selected) open(selected)
  }

  // Showing the sample during startup must not overwrite the last successful import.
  display(sampleId, sample)
  const last = initialId ?? recent()
  if (last !== sampleId) open(last)
  return open
}
