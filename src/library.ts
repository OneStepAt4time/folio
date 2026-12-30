import { MAX_FILE_BYTES, TOO_LARGE_MESSAGE, parseEpub, type Book } from './epub'
import sampleCover from './cover.webp'
import {
  deleteBook, fileId, getFile, listBooks, putBook, recent, remember, sampleId, type Entry,
} from './storage'
import { el, notify, textElement, setCover, removeButton } from './ui'

/** Parse, identify and store the same snapshot. The library never needs a local path. */
async function importBook(input: File, signal: AbortSignal) {
  if (input.size > MAX_FILE_BYTES) throw new Error(TOO_LARGE_MESSAGE)
  // Remote HTTP pages lack the Web Crypto API used to identify a book.
  if (!window.isSecureContext || !('subtle' in crypto)) {
    throw new Error('To import books, open the local HTML file or use Folio over HTTPS.')
  }
  const bytes = await input.arrayBuffer()
  signal.throwIfAborted()
  const file = new File([bytes], 'book.epub', { type: 'application/epub+zip' })
  const [book, id] = await Promise.all([parseEpub(file, signal), fileId(bytes)])
  signal.throwIfAborted()

  const entry: Entry = { id, title: book.title, author: book.author }
  if (book.cover) entry.cover = book.cover
  try {
    await putBook(entry, file)
    return { id, book, stored: true }
  } catch {
    // A full or disabled IndexedDB should still allow reading this file.
    return { id, book, stored: false }
  }
}

async function restoreBook(id: string, signal: AbortSignal) {
  const file = await getFile(id)
  return { id, book: await parseEpub(file, signal), stored: true }
}

/** Only the last requested book can replace the current one. */
export function initLibrary(sample: Book, display: (id: string, book: Book) => void) {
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
    const loading = typeof input === 'string' ? restoreBook(input, signal) : importBook(input, signal)
    loading.then(({ id, book, stored }) => {
      if (signal.aborted) return
      current = id
      if (stored) remember('current', id)
      notify(stored ? '' : 'Reading this copy temporarily. Free up browser storage and reopen the EPUB to keep it.')
      display(id, book)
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
    button.onclick = () => {
      if (entry.id === current) shelf.close()
      else open(entry.id)
    }
    row.append(button)
    if (entry.id !== sampleId) {
      row.append(removeButton(`Remove ${entry.title}`, () => confirmDelete(entry, row)))
    }
    books.append(row)
  }

  let shelfRequest = 0
  el('library').onclick = () => {
    const request = ++shelfRequest
    books.replaceChildren()
    shelf.showModal()
    renderEntry({ id: sampleId, title: sample.title, author: sample.author })
    listBooks().then(entries => {
      if (shelf.open && request === shelfRequest) entries.forEach(renderEntry)
    }).catch(() => {
      if (shelf.open && request === shelfRequest) {
        books.append(textElement('p', 'Your library is unavailable. You can still open an EPUB from this device.'))
      }
    })
  }
  shelf.onclose = () => {
    covers.forEach(src => URL.revokeObjectURL(src))
    covers.length = 0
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
  const last = recent()
  if (last !== sampleId) open(last)
}
