import './library.css'
import { initBackup } from './backup'
import { storageUsage } from './usage'
import { parseEpub, type Book } from './epub'
import sampleCover from './cover.webp'
import {
  deleteBook, getFile, identify, listBooks, MissingBook, putBook, repairCurrent, selectBook, type Entry,
} from './catalog'
import { storageMessage } from './database'
import { activate, generation, prepare, recent, Removed, sampleId, status, watchState } from './storage'
import { el, notify, textElement, setCover, removeButton } from './ui'

export function initLibrary(sample: Book, display: (id: string, book: Book) => void,
  initialId?: string, refresh: (id: string) => void = () => undefined) {
  const file = el('file', HTMLInputElement)
  const shelf = el('shelf', HTMLDialogElement)
  const dialog = el('confirm', HTMLDialogElement)
  const books = el('books')
  const drop = el('drop')
  const progress = el('import-progress')
  const panel = el('import')
  const temporary = new Map<string, Entry>()
  let current = sampleId
  let opening: AbortController | undefined
  let target: string | undefined
  let previous = sampleId

  function stop() {
    opening?.abort()
    opening = undefined
    target = undefined
    panel.hidden = true
  }

  function show(id: string, book: Book) {
    current = id
    display(id, book)
  }

  watchState(refresh, id => {
    temporary.delete(id)
    if (target === id) stop()
    if (current === id) {
      show(sampleId, sample)
      if (shelf.open) {
        shelf.close()
        el('library').focus()
      }
    } else if (shelf.open) renderShelf()
  })

  async function load(input: File | string, signal: AbortSignal) {
    const epoch = await generation().catch((error: unknown) => {
      status('database', storageMessage(error))
      return -1
    })
    signal.throwIfAborted()
    if (input === sampleId) {
      await selectBook(sampleId, epoch, signal).catch((error: unknown) => status('current', storageMessage(error)))
      signal.throwIfAborted()
      show(sampleId, sample)
      return
    }
    if (!window.isSecureContext || !('subtle' in crypto)) {
      throw new Error('To import books, open the local HTML file or use Folio over HTTPS.')
    }
    const source = typeof input === 'string' ? await getFile(input)
      : new File([input], 'book.epub', { type: 'application/epub+zip' })
    const book = await parseEpub(source, signal)
    signal.addEventListener('abort', book.close, { once: true })
    try {
      const { id, stored } = typeof input === 'string' ? { id: input, stored: true } : await identify(source, book, signal)
      signal.throwIfAborted()
      target = id
      const { location } = await prepare(id, book.chapters.length, epoch, stored,
        !('legacyCompatible' in book) || book.legacyCompatible !== false)
      await book.read(location.chapter, signal)
      if (stored) await selectBook(id, epoch, signal)
      signal.throwIfAborted()
      signal.removeEventListener('abort', book.close)
      show(id, book)
      if (stored) return
      // The book remains usable while one bounded chunk at a time is saved.
      const entry: Entry = { id, title: book.title, author: book.author, fingerprint: book.fingerprint }
      temporary.set(id, entry)
      progress.textContent = 'Saving book…'
      try {
        await putBook(entry, source, epoch, signal, percent => {
          if (!signal.aborted) progress.textContent = `Saving book… ${percent}%`
        }, book.cover)
        signal.throwIfAborted()
        activate(id)
        temporary.delete(id)
        void storageUsage(true)
        if (shelf.open) renderShelf()
      } catch (error) {
        if (error instanceof Removed) {
          show(sampleId, sample)
          return
        }
        if (!signal.aborted) status(id, 'Temporary copy. Changes not saved. ' + storageMessage(error) + ' Export a backup in Library.')
      }
    } catch (error) {
      book.close()
      throw error
    } finally {
      signal.removeEventListener('abort', book.close)
    }
  }

  function open(input: File | string) {
    stop()
    shelf.close()
    previous = current
    target = typeof input === 'string' ? input : undefined
    opening = new AbortController()
    const { signal } = opening
    notify('')
    progress.textContent = 'Opening book…'
    panel.hidden = false
    load(input, signal).catch(async (error: unknown) => {
      if (signal.aborted || error instanceof Removed) return
      if (error instanceof MissingBook && typeof input === 'string') {
        await repairCurrent(input).catch((reason: unknown) => status('current', storageMessage(reason)))
      }
      if (opening?.signal === signal) notify(error instanceof Error && !(error instanceof DOMException)
        ? error.message : storageMessage(error))
    }).finally(() => {
      if (!signal.aborted) {
        panel.hidden = true
        opening = undefined
        target = undefined
      }
    })
  }

  el('cancel-import').onclick = () => {
    const restore = target === current && current !== sampleId
    stop()
    if (restore) open(previous === current ? sampleId : previous)
    else notify('Opening cancelled.')
  }

  function confirmDelete(entry: Entry) {
    const remove = el('remove', HTMLButtonElement)
    const message = el('remove-message')
    message.textContent = `Remove “${entry.title}” and its bookmarks from this browser? Your original file will stay on your device.`
    remove.onclick = () => {
      remove.disabled = true
      const active = current === entry.id
      if (target === entry.id) stop()
      deleteBook(entry.id).then(() => {
        if (!dialog.open) return
        dialog.close()
        if (active) el('library').focus()
        else if (shelf.open) el('add').focus()
      }).catch((error: unknown) => {
        const warning = 'Could not remove the book. ' + storageMessage(error)
        if (dialog.open) message.textContent = warning
        else status('remove', warning)
      }).finally(() => { remove.disabled = false })
    }
    dialog.showModal()
  }

  function renderEntry(entry: Entry) {
    const row = document.createElement('div')
    const button = document.createElement('button')
    const cover = document.createElement('div')
    if (entry.id === sampleId) setCover(cover, sampleCover)
    else setCover(cover, undefined)
    const label = document.createElement('span')
    label.append(textElement('strong', entry.title), textElement('span', entry.author))
    if (entry.id === current) button.setAttribute('aria-current', 'true')
    button.append(cover, label)
    if (entry.detached) label.append(textElement('span', 'Reopen original EPUB'))
    button.onclick = () => entry.detached ? file.click() : open(entry.id)
    row.append(button)
    if (entry.id !== sampleId) {
      row.append(removeButton(`Remove ${entry.title}`, () => confirmDelete(entry)))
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
    books.replaceChildren()
  }
  el('library').onclick = () => {
    shelf.showModal()
    void storageUsage(false)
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
    if ((event.dataTransfer?.files.length ?? 0) > 1) {
      shelf.close()
      notify('Drop one EPUB at a time. No books were added.')
      return
    }
    const selected = event.dataTransfer?.files[0]
    if (selected) open(selected)
  }


  initBackup(temporary, () => {
    renderShelf()
    if (current === sampleId) show(sampleId, sample)
    else open(current)
  })
  // Do not overwrite a saved current book while displaying the sample at startup.
  const loading = new AbortController()
  opening = loading
  prepare(sampleId, sample.chapters.length, 0, true).then(async () => {
    const last = initialId ?? await recent().catch((error: unknown) => {
      status('database', storageMessage(error))
      return sampleId
    })
    if (loading.signal.aborted) return
    show(sampleId, sample)
    if (last !== sampleId) open(last)
  }).catch((error: unknown) => {
    status('database', storageMessage(error))
    if (!loading.signal.aborted) show(sampleId, sample)
  })
  return open
}
