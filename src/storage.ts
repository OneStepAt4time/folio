/** A zero-based location in the publication, independent of screen size. */
export interface ReadingPosition {
  chapter: number
  offset: number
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
}

// A different edition has different offsets. Keep imported books and their
// existing keys intact when replacing the bundled novel.
export const sampleId = 'verne-en-towle'
export const fontSize = { min: 15, max: 32 } as const
export const defaults = { theme: 'paper', font: 'serif', size: 21, leading: '1.65' }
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
    return { theme: saved.theme, font: saved.font, leading: saved.leading, size: saved.size }
  }
  return { ...defaults }
}

/** Validate the position and each bookmark independently to salvage valid marks. */
export function readingState(id: string, count: number): ReadingState {
  function valid(location: unknown): location is ReadingPosition {
    return !!location && typeof location === 'object'
      && 'chapter' in location && typeof location.chapter === 'number'
      && Number.isInteger(location.chapter) && location.chapter >= 0 && location.chapter < count
      && 'offset' in location && typeof location.offset === 'number'
      && Number.isSafeInteger(location.offset) && location.offset >= 0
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

export function putBook(entry: Entry, file: File) {
  return transaction('readwrite', tx => {
    tx.objectStore('books').put(entry, entry.id)
    return tx.objectStore('files').put(file, entry.id)
  })
}

export function deleteBook(id: string) {
  return transaction('readwrite', tx => {
    tx.objectStore('books').delete(id)
    return tx.objectStore('files').delete(id)
  })
}

export async function listBooks() {
  const entries: unknown[] = await transaction('readonly', tx => tx.objectStore('books').getAll())
  return entries.filter((v): v is Entry => !!v && typeof v === 'object'
    && 'id' in v && isFileId(v.id) && 'title' in v && typeof v.title === 'string'
    && 'author' in v && typeof v.author === 'string' && (!('cover' in v) || v.cover instanceof Blob))
}

export async function getFile(id: string) {
  const file: unknown = await transaction('readonly', tx => tx.objectStore('files').get(id))
  if (!(file instanceof File)) throw new Error('This book is missing from your library. Open the EPUB again.')
  return file
}

/** Identical file contents share progress even if the filename changes. */
export async function fileId(bytes: ArrayBuffer) {
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')
}
