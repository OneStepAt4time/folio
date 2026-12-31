import { getFile, listBooks, type Entry } from './catalog'
import { lookup } from './database'
import { parseEpub, type ImportedBook } from './epub'
import { legacy, pendingStates } from './storage'
import { el, notify } from './ui'

function choose(entry: Entry, signal: AbortSignal) {
  const dialog = el('duplicate', HTMLDialogElement)
  el('duplicate-title').textContent = `Another copy of “${entry.title}”?`
  signal.throwIfAborted()
  return new Promise<boolean>((resolve, reject) => {
    const abort = () => dialog.close()
    signal.addEventListener('abort', abort, { once: true })
    dialog.onclose = () => {
      signal.removeEventListener('abort', abort)
      if (dialog.returnValue === 'saved') resolve(true)
      else if (dialog.returnValue === 'both') resolve(false)
      else reject(new Error('Opening cancelled.'))
    }
    dialog.returnValue = ''
    dialog.showModal()
  })
}

function matches(entry: Entry, book: ImportedBook) {
  return entry.identifier === book.identifier && entry.edition === book.edition
    && entry.title === book.title && entry.author === book.author
    && (!entry.creators || (entry.creators.length === book.creators?.length
      && entry.creators.every((name, i) => name === book.creators?.[i])))
    && entry.language === book.language && entry.subtitle === book.subtitle
    && entry.series === book.series && entry.sequence === book.sequence
}

/** Directory checksums only shortlist candidates. Check the actual rendered
 * chapters after consent, without retaining a second library or text index. */
async function verify(entry: Entry, book: ImportedBook, signal: AbortSignal) {
  const saved = await parseEpub(await getFile(entry.id), signal)
  signal.addEventListener('abort', saved.close, { once: true })
  try {
    if (!matches(entry, saved) || saved.chapters.length !== book.chapters.length) return false
    for (const [index, chapter] of book.chapters.entries()) {
      signal.throwIfAborted()
      el('import-progress').textContent = `Comparing chapters… ${index + 1} of ${book.chapters.length}`
      if (saved.chapters[index]?.path !== chapter.path) return false
      const left = await book.read(index, signal)
      const right = await saved.read(index, signal)
      if (!left.isEqualNode(right)) return false
    }
    return true
  } finally {
    signal.removeEventListener('abort', saved.close)
    saved.close()
  }
}

export async function savedEdition(book: ImportedBook, id: string, signal: AbortSignal) {
  // Existing local and restored progress always stays attached to its own ID.
  if (!book.identifier || !book.edition || legacy(id) || pendingStates().has(id)) return
  const catalog = await listBooks().catch(() => undefined)
  if (!catalog || catalog.books.some(entry => entry.id === id)) return
  const candidates = catalog.books.filter(entry => !entry.detached && matches(entry, book))
  const candidate = candidates[0]
  if (!candidate || candidates.length !== 1 || await lookup('reading', id)) return
  if (!await choose(candidate, signal)) return
  try {
    if (await verify(candidate, book, signal) && !await lookup('reading', id)) return candidate.id
  } catch {
    signal.throwIfAborted()
  }
  notify('Folio could not verify the same edition. Both copies will stay separate.')
}
