/** A zero-based location in the publication, independent of screen size. */
export interface ReadingPosition {
  chapter: number
  offset: number
  excerpt?: string
}

export interface ReadingState {
  location: ReadingPosition
  marks: ReadingPosition[]
}

export interface Entry {
  id: string
  title: string
  author: string
  cover?: Blob
  fingerprint?: string
}

// A different edition has different offsets. Keep imported books and their
// existing keys intact when replacing the bundled novel.
export const sampleId = 'verne-en-towle'
export const fontSize = { min: 15, max: 32 } as const
export const defaults = { layout: 'pages', theme: 'paper', font: 'serif', size: 21, leading: '1.65' }
const prefix = 'folio.v1.'

/** Storage can be blocked or full. Callers decide what the reader can still do. */
export function remember(key: string, value: unknown): boolean {
  try {
    if (value === null) localStorage.removeItem(prefix + key)
    else localStorage.setItem(prefix + key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

function read(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(prefix + key) ?? 'null')
  } catch {
    return null
  }
}

function isFileId(id: unknown): id is string {
  return typeof id === 'string' && /^[0-9a-f]{64}$/.test(id)
}

export function recent() {
  const id = read('current')
  return isFileId(id) ? id : sampleId
}

export function preferences() {
  const saved = read('appearance')
  if (saved && typeof saved === 'object'
    && 'theme' in saved && typeof saved.theme === 'string' && ['paper', 'sand', 'night'].includes(saved.theme)
    && 'font' in saved && typeof saved.font === 'string' && ['serif', 'georgia', 'sans'].includes(saved.font)
    && 'size' in saved && typeof saved.size === 'number' && Number.isInteger(saved.size)
    && saved.size >= fontSize.min && saved.size <= fontSize.max
    && 'leading' in saved && typeof saved.leading === 'string' && ['1.4', '1.65', '1.95'].includes(saved.leading)) {
    const layout = 'layout' in saved && saved.layout === 'scroll' ? 'scroll' : 'pages'
    return { layout, theme: saved.theme, font: saved.font, leading: saved.leading, size: saved.size }
  }
  return { ...defaults, theme: matchMedia('(prefers-color-scheme: dark)').matches ? 'night' : 'paper' }
}

/** Validate the position and each bookmark independently to salvage valid marks. */
export function readingState(id: string, count: number): ReadingState {
  function valid(location: unknown): location is ReadingPosition {
    return !!location && typeof location === 'object'
      && 'chapter' in location && typeof location.chapter === 'number'
      && Number.isInteger(location.chapter) && location.chapter >= 0 && location.chapter < count
      && 'offset' in location && typeof location.offset === 'number'
      && Number.isSafeInteger(location.offset) && location.offset >= 0
      && (!('excerpt' in location) || (typeof location.excerpt === 'string' && location.excerpt.length <= 100))
  }
  const state = read(id)
  const start = { chapter: 0, offset: 0 }
  if (!state || typeof state !== 'object') return { location: start, marks: [] }
  const marks: unknown[] = 'marks' in state && Array.isArray(state.marks) ? state.marks : []
  return {
    location: 'location' in state && valid(state.location) ? state.location : start,
    marks: marks.filter(valid),
  }
}

function storageError() {
  return new Error('Browser storage is unavailable. Check your site permissions.')
}

function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('folio', 1)
    let expired = false
    const timeout = setTimeout(() => {
      expired = true
      reject(storageError())
    }, 5000)
    open.onupgradeneeded = () => {
      // Keep metadata separate so opening the library never reads every EPUB.
      open.result.createObjectStore('books')
      open.result.createObjectStore('files')
    }
    open.onerror = () => {
      clearTimeout(timeout)
      reject(storageError())
    }
    open.onsuccess = () => {
      clearTimeout(timeout)
      if (expired) open.result.close()
      else resolve(open.result)
    }
  })
}

/** Enqueue operations synchronously and resolve only after the whole transaction commits. */
async function transaction<T>(mode: IDBTransactionMode, enqueue: (tx: IDBTransaction) => IDBRequest<T>) {
  const db = await database()
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(['books', 'files'], mode)
      tx.onabort = () => reject(tx.error ?? storageError())
      try {
        const request = enqueue(tx)
        tx.oncomplete = () => resolve(request.result)
      } catch (error) {
        tx.abort()
        reject(error instanceof Error ? error : storageError())
      }
    })
  } finally {
    db.close()
  }
}

// A file-backed Blob may still depend on the user's original path, even
// after an IndexedDB put. Persist independent, bounded chunks instead.
const chunkBytes = 4 * 1024 * 1024

function chunkRange(id: string, batch?: string) {
  const prefix = batch ? [id, batch] : [id]
  return IDBKeyRange.bound(prefix, [...prefix, []])
}

// Closing the tab can interrupt a multi-transaction save. A heartbeat lets
// the next import reclaim abandoned chunks without touching published books
// or an active save in another tab.
async function reclaimInterruptedSaves() {
  const cutoff = Date.now() - 24 * 60 * 60 * 1000
  await transaction('readwrite', tx => {
    const files = tx.objectStore('files')
    const cursor = files.openCursor(chunkRange('pending'))
    cursor.onsuccess = () => {
      const row = cursor.result
      if (!row) return
      const key = row.key
      if (typeof row.value === 'number' && row.value < cutoff && Array.isArray(key)
        && isFileId(key[1]) && typeof key[2] === 'string') {
        files.delete(chunkRange(key[1], key[2]))
        row.delete()
      }
      row.continue()
    }
    return cursor
  })
}

export async function putBook(entry: Entry, file: File) {
  const { id } = entry
  const batch = crypto.randomUUID()
  const pending = ['pending', id, batch]
  await reclaimInterruptedSaves()
  try {
    for (let offset = 0; offset < file.size; offset += chunkBytes) {
      const bytes = await file.slice(offset, offset + chunkBytes).arrayBuffer()
      const chunk = new Blob([bytes])
      // Wait for the browser to commit each chunk before allocating the next.
      await transaction('readwrite', tx => {
        const files = tx.objectStore('files')
        files.put(Date.now(), pending)
        return files.put(chunk, [id, batch, offset])
      })
    }
    // The catalog entry and its pointer become visible together. A concurrent
    // import can win the race, but cannot mix chunks with this one.
    await transaction('readwrite', tx => {
      const files = tx.objectStore('files')
      files.delete(pending)
      const previous: IDBRequest<unknown> = files.get(id)
      previous.onsuccess = () => {
        const old = previous.result
        if (isManifest(old)) files.delete(chunkRange(id, old.batch))
      }
      tx.objectStore('books').put(entry, id)
      return files.put({ batch, size: file.size }, id)
    })
  } catch (error) {
    await transaction('readwrite', tx => {
      tx.objectStore('files').delete(pending)
      return tx.objectStore('files').delete(chunkRange(id, batch))
    })
    throw error
  }
}

function isManifest(value: unknown): value is { batch: string; size: number } {
  return !!value && typeof value === 'object'
    && 'batch' in value && typeof value.batch === 'string' && /^[a-f0-9-]{36}$/.test(value.batch)
    && 'size' in value && typeof value.size === 'number' && Number.isSafeInteger(value.size) && value.size > 0
}

export function deleteBook(id: string) {
  return transaction('readwrite', tx => {
    tx.objectStore('books').delete(id)
    tx.objectStore('files').delete(chunkRange(id))
    return tx.objectStore('files').delete(id)
  })
}

export async function listBooks() {
  const entries: unknown[] = await transaction('readonly', tx => tx.objectStore('books').getAll())
  return entries.filter((v): v is Entry => !!v && typeof v === 'object'
    && 'id' in v && isFileId(v.id) && (!('fingerprint' in v) || isFileId(v.fingerprint)) && 'title' in v && typeof v.title === 'string'
    && 'author' in v && typeof v.author === 'string' && (!('cover' in v) || v.cover instanceof Blob))
}

export async function getFile(id: string) {
  const record: unknown = await transaction('readonly', tx => tx.objectStore('files').get(id))
  // Legacy records contain a File directly.
  if (record instanceof File) return record
  if (isManifest(record)) {
    const chunks: unknown[] = await transaction('readonly', tx =>
      tx.objectStore('files').getAll(chunkRange(id, record.batch)))
    // Blob handles are cheap. Concatenating them keeps reads seekable without
    // materializing all the chunks as JavaScript byte arrays.
    if (chunks.length === Math.ceil(record.size / chunkBytes)
      && chunks.every((part): part is Blob => part instanceof Blob && part.size <= chunkBytes)) {
      const file = new File(chunks, 'book.epub', { type: 'application/epub+zip' })
      if (file.size === record.size) return file
    }
  }
  throw new Error('This book is missing from your library. Open the EPUB again.')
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
  const entries = await listBooks().catch(() => [])
  for (const entry of entries) {
    signal.throwIfAborted()
    const candidate = entry.fingerprint ? entry.fingerprint === book.fingerprint
      : entry.title === book.title && entry.author === book.author
    if (!candidate) continue
    const saved = await getFile(entry.id).catch(() => undefined)
    if (saved && await sameFile(file, saved, signal)) return { id: entry.id, stored: true }
  }
  if (!entries.some(entry => entry.id === book.fingerprint)) return { id: book.fingerprint, stored: false }
  const id = crypto.getRandomValues(new Uint8Array(32))
  return { id: Array.from(id, byte => byte.toString(16).padStart(2, '0')).join(''), stored: false }
}
