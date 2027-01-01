import { lookup, transaction } from './database'
import { validCreators } from './epub-limits'
import { forget, guard, isFileId, legacy, remember, sampleId } from './storage'

export interface Entry {
  id: string
  title: string
  author: string
  creators?: string[]
  fingerprint?: string
  identifier?: string
  edition?: string
  language?: string
  series?: string
  sequence?: number
  subtitle?: string
  detached?: boolean
  added?: number
  opened?: number
}

const chunkBytes = 4 * 1024 * 1024

function chunkRange(id: string, batch?: string) {
  const prefix = batch ? [id, batch] : [id]
  return IDBKeyRange.bound(prefix, [...prefix, []])
}

// Closing a tab can interrupt a multi-transaction save. Never collect a
// published batch or an active save in another tab.
async function reclaimInterruptedSaves() {
  const cutoff = Date.now() - 24 * 60 * 60 * 1000
  await transaction('readwrite', q => {
    const files = q.store('files')
    q.on(files.openCursor(chunkRange('pending')), row => {
      if (!row) return
      const key = row.key
      if (typeof row.value === 'number' && row.value < cutoff && Array.isArray(key)
        && isFileId(key[1]) && typeof key[2] === 'string') {
        const id = key[1]
        const batch = key[2]
        q.get('files', id, published => {
          if (!isManifest(published) || published.batch !== batch) files.delete(chunkRange(id, batch))
        })
        row.delete()
      }
      row.continue()
    })
  })
}

interface SavedCopy { batch: string; previous?: Entry }

export async function putBook(entry: Entry, file: File, epoch: number, signal: AbortSignal,
  progress: (percent: number) => void, cover?: Blob) {
  const { id } = entry
  const batch = crypto.randomUUID()
  const saved: SavedCopy = { batch }
  const pending = ['pending', id, batch]
  await reclaimInterruptedSaves()
  try {
    for (let offset = 0; offset < file.size; offset += chunkBytes) {
      signal.throwIfAborted()
      const bytes = await file.slice(offset, offset + chunkBytes).arrayBuffer()
      const chunk = new Blob([bytes])
      await transaction('readwrite', q => guard(q, id, epoch, () => {
        q.store('files').put(Date.now(), pending)
        q.store('files').put(chunk, [id, batch, offset])
      }), signal)
      progress(Math.floor((offset + chunk.size) / file.size * 100))
    }
    await transaction('readwrite', q => guard(q, id, epoch, () => {
      const files = q.store('files')
      files.delete(pending)
      q.get('files', id, old => {
        if (old !== undefined) {
          // A competing import published first. Never overwrite another
          // book just because its ZIP directory fingerprint is the same.
          throw new DOMException('Already saved', 'ConstraintError')
        }
        // The metadata can predate the file when restoring from a backup.
        // Capture it in the same transaction that publishes the replacement.
        q.get('books', id, previous => {
          if (isEntry(id, previous) && previous.detached) saved.previous = previous
        })
        const now = Date.now()
        q.store('books').put({ ...entry, opened: now, added: now }, id)
        if (cover) q.store('covers').put(cover, id)
        files.put({ batch, size: file.size }, id)
        q.store('settings').put(id, 'current')
      })
    }), signal)
  } catch (error) {
    await transaction('readwrite', q => {
      q.store('files').delete(pending)
      q.store('files').delete(chunkRange(id, batch))
    })
    throw error
  }
  clearLegacyCurrent()
  return saved
}

function isManifest(value: unknown): value is { batch: string; size: number } {
  return !!value && typeof value === 'object'
    && 'batch' in value && typeof value.batch === 'string' && /^[a-f0-9-]{36}$/.test(value.batch)
    && 'size' in value && typeof value.size === 'number' && Number.isSafeInteger(value.size) && value.size > 0
}

function clearLegacyCurrent() {
  if (legacy('current') !== null) remember('current', null)
}

export async function selectBook(id: string, epoch: number, signal: AbortSignal, updated?: Entry) {
  await transaction('readwrite', q => guard(q, id, epoch, () => {
    if (id !== sampleId) q.get('books', id, entry => {
      if (!isEntry(id, entry)) throw new MissingBook()
      q.store('books').put({ ...entry, ...updated, opened: Date.now() }, id)
    })
    q.store('settings').put(id, 'current')
  }), signal)
  clearLegacyCurrent()
}

export async function repairCurrent(id: string) {
  await transaction('readwrite', q => {
    q.get('settings', 'current', current => {
      if ((current ?? legacy('current')) === id) q.store('settings').put(sampleId, 'current')
    })
  })
  if (legacy('current') === id) remember('current', null)
}

export async function deleteBook(id: string, undo?: SavedCopy, damaged = false) {
  let epoch = 0
  await transaction('readwrite', q => {
    q.get('files', id, value => {
      if (undo && (!isManifest(value) || value.batch !== undo.batch)) return
      if (damaged) q.get('books', id, entry => {
        if (isEntry(id, entry) && (value !== undefined || entry.detached)) {
          throw new DOMException('Record repaired in another tab', 'InvalidStateError')
        }
      })
      if (!/^[0-9a-f]{64}$/.test(id)) {
        // Invalid keys can coincide with reserved settings or the sample.
        // Never allow them to select state or a chunk range for deletion.
        for (const name of ['books', 'covers', 'files'] as const) q.store(name).delete(id)
        return
      }
      q.get('settings', 'generation', generation => {
        epoch = typeof generation === 'number' ? generation + 1 : 1
        q.store('settings').put(epoch, 'generation')
        q.store('settings').put(epoch, ['deleted', id])
      })
      q.get('settings', 'current', current => {
        if ((current ?? legacy('current')) === id) q.store('settings').put(sampleId, 'current')
      })
      q.store('files').delete(id)
      q.store('covers').delete(id)
      if (undo?.previous) q.store('books').put(undo.previous, id)
      else q.store('books').delete(id)
      if (undo) {
        // Cancel only the new copy. Other tabs can still be saving their own
        // batches and restored positions belong to the existing library.
        q.store('files').delete(chunkRange(id, undo.batch))
        return
      }
      q.store('reading').delete(id)
      q.store('recovery').delete(id)
      q.store('files').delete(chunkRange(id))
      q.store('files').delete(chunkRange('pending', id))
    })
  })
  if (epoch) {
    if (legacy('current') === id) remember('current', null)
    if (!undo && legacy(id) !== null) remember(id, null)
    forget(id, epoch)
  }
}

export function metadata(source: Entry) {
  const { id, title, author } = source
  const item: Entry = { id, title, author }
  if (source.creators?.length) item.creators = source.creators
  for (const field of ['fingerprint', 'edition', 'identifier', 'subtitle', 'series', 'language'] as const) {
    if (source[field]) item[field] = source[field]
  }
  for (const field of ['added', 'opened', 'sequence'] as const) {
    if (source[field] !== undefined) item[field] = source[field]
  }
  return item
}

function short(value: unknown) {
  return typeof value === 'string' && value.length <= 1024
}

export function isEntry(key: unknown, value: unknown): value is Entry {
  return isFileId(key) && !!value && typeof value === 'object'
    && 'id' in value && value.id === key
    && (!('fingerprint' in value) || isFileId(value.fingerprint))
    && 'title' in value && short(value.title)
    && 'author' in value && typeof value.author === 'string' && value.author.length <= 4096
    && (!('creators' in value) || validCreators(value.creators))
    && (!('identifier' in value) || short(value.identifier))
    && (!('edition' in value) || isFileId(value.edition))
    && (!('series' in value) || short(value.series))
    && (!('subtitle' in value) || short(value.subtitle))
    && (!('language' in value) || short(value.language))
    && (!('sequence' in value) || Number.isFinite(value.sequence))
    && (!('detached' in value) || typeof value.detached === 'boolean')
    && (!('opened' in value) || Number.isSafeInteger(value.opened))
    && (!('added' in value) || Number.isSafeInteger(value.added))
}

export async function listBooks(checkFiles = false) {
  const entries: Entry[] = []
  const damaged = new Set<string>()
  const keys = new Set<string>()
  await transaction('readonly', q => {
    q.on(q.store('books').openCursor(), row => {
      if (!row) return
      const value: unknown = row.value
      if (isEntry(row.key, value)) entries.push({ ...metadata(value), detached: value.detached === true })
      else if (typeof row.key === 'string') damaged.add(row.key)
      row.continue()
    })
    // Only top-level keys, never files, manifests or chunk values.
    if (checkFiles) q.on(q.store('files').getAllKeys(IDBKeyRange.bound('', [], false, true)), ids => {
      for (const id of ids) if (typeof id === 'string') keys.add(id)
    })
  })
  const books = checkFiles ? entries.filter(entry => {
    if (keys.delete(entry.id) || entry.detached) return true
    damaged.add(entry.id)
    return false
  }) : entries
  for (const id of keys) damaged.add(id)
  return { books, damaged: [...damaged] }
}

export class MissingBook extends Error {
  constructor() { super('This book is missing from your library. Open the EPUB again.') }
}

export async function getFile(id: string) {
  const record = await lookup('files', id)
  if (record instanceof Blob) return new File([record], 'book.epub', { type: 'application/epub+zip' })
  if (isManifest(record)) {
    const chunks: Blob[] = []
    let size = 0
    await transaction('readonly', q => {
      q.on(q.store('files').openCursor(chunkRange(id, record.batch)), row => {
        if (!row) return
        const part: unknown = row.value
        if (!Array.isArray(row.key) || row.key[2] !== size || !(part instanceof Blob)
          || part.size !== Math.min(record.size - size, chunkBytes)) throw new MissingBook()
        chunks.push(part)
        size += part.size
        row.continue()
      })
    })
    if (size === record.size) return new File(chunks, 'book.epub', { type: 'application/epub+zip' })
  }
  throw new MissingBook()
}
/** Only reimports need byte comparison. Never allocate a whole file or
 * overwrite another book on the strength of ZIP checksums alone. */
async function sameFile(a: File, b: File, signal: AbortSignal) {
  if (a.size !== b.size) return false
  const block = 1024 * 1024
  for (let offset = 0; offset < a.size; offset += block) {
    signal.throwIfAborted()
    const left = new Uint8Array(await a.slice(offset, offset + block).arrayBuffer())
    const right = new Uint8Array(await b.slice(offset, offset + block).arrayBuffer())
    if (left.length !== right.length) return false
    for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return false
  }
  return true
}

/** Older catalog entries use whole-file IDs. Match those by title and
 * author first so their existing progress survives an upgrade or rename. */
export async function identify(file: File, book: { title: string; author: string; fingerprint: string }, signal: AbortSignal) {
  const { books: entries } = await listBooks().catch(() => ({ books: [] }))
  for (const entry of entries) {
    signal.throwIfAborted()
    const candidate = entry.fingerprint ? entry.fingerprint === book.fingerprint
      : entry.title === book.title && entry.author === book.author
    if (!candidate) continue
    if (entry.detached && entry.fingerprint === book.fingerprint && entry.title === book.title && entry.author === book.author) {
      return { id: entry.id, stored: false }
    }
    const saved = await getFile(entry.id).catch(() => undefined)
    if (saved && await sameFile(file, saved, signal)) return { id: entry.id, stored: true }
  }
  if (!entries.some(entry => entry.id === book.fingerprint)) return { id: book.fingerprint, stored: false }
  const id = crypto.getRandomValues(new Uint8Array(32))
  return { id: Array.from(id, byte => byte.toString(16).padStart(2, '0')).join(''), stored: false }
}
