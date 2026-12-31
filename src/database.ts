const stores = ['books', 'files', 'covers', 'reading', 'settings', 'recovery'] as const
type Store = typeof stores[number]
let connection: Promise<IDBDatabase> | undefined

export function storageMessage(error: unknown) {
  switch (error instanceof Error || error instanceof DOMException ? error.name : '') {
    case 'QuotaExceededError': return 'Storage is full. Free up space, then try again.'
    case 'BlockedError': return 'Close other Folio tabs to finish the library upgrade, then reload.'
    case 'VersionError': return 'This library needs a newer version of Folio. Open the latest copy.'
    case 'SecurityError':
    case 'NotAllowedError': return 'Allow browser storage in your site permissions, then try again.'
    case 'DataError':
    case 'NotFoundError':
    case 'UnknownError': return 'Library data is unavailable. Try a regular browser window or export a backup and reopen the EPUB.'
    case 'AbortError': return 'Saving was interrupted. Try opening the EPUB again.'
    default: return 'Browser storage is unavailable. Check your site permissions and reload.'
  }
}

function open(version?: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('folio', version)
    let expired = false
    const fail = (error: Error | DOMException) => {
      clearTimeout(timer)
      expired = true
      reject(error)
    }
    const timer = setTimeout(() => fail(new DOMException('Storage timed out', 'TimeoutError')), 5000)
    request.onblocked = () => fail(new DOMException('Upgrade blocked', 'BlockedError'))
    request.onerror = () => fail(request.error ?? new DOMException('Open failed', 'UnknownError'))
    request.onupgradeneeded = () => {
      if (expired) { request.transaction?.abort(); return }
      const db = request.result
      for (const name of stores) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name)
      // Move the existing Blob handles, never decode an old library at startup.
      const tx = request.transaction
      if (!tx) return
      const cursor = tx.objectStore('books').openCursor()
      cursor.onsuccess = () => {
        const row = cursor.result
        if (!row) return
        const value: unknown = row.value
        if (value && typeof value === 'object' && 'cover' in value && value.cover instanceof Blob) {
          tx.objectStore('covers').put(value.cover, row.key)
          Reflect.deleteProperty(value, 'cover')
          row.update(value)
        }
        row.continue()
      }
    }
    request.onsuccess = () => {
      clearTimeout(timer)
      const db = request.result
      if (expired) { db.close(); return }
      db.onversionchange = db.onclose = () => {
        db.close()
        connection = undefined
      }
      resolve(db)
    }
  })
}

async function connect() {
  let db = await open()
  if (db.version < 2 || (db.version === 2 && stores.some(name => !db.objectStoreNames.contains(name)))) {
    db.close()
    // Version 3 is reserved for additive repair of a partial v2 database.
    db = await open(db.version + 1)
  }
  if (db.version > 3 || stores.some(name => !db.objectStoreNames.contains(name))) {
    db.close()
    throw new DOMException('Unsupported schema', 'VersionError')
  }
  return db
}

export class Queries {
  constructor(private tx: IDBTransaction, private fail: (error: unknown) => void) {}

  store(name: Store) { return this.tx.objectStore(name) }

  /** Keep dependent requests in the transaction's active event handler. */
  on<T>(request: IDBRequest<T>, visit: (value: T) => void) {
    request.onsuccess = () => {
      try { visit(request.result) } catch (error) { this.fail(error) }
    }
  }

  get(name: Store, key: IDBValidKey, visit: (value: unknown) => void) {
    this.on<unknown>(this.store(name).get(key), visit)
  }
}

export async function transaction(
  mode: 'readonly' | 'readwrite',
  enqueue: (queries: Queries) => void,
  signal?: AbortSignal,
) {
  const db = await (connection ??= connect().catch((error: unknown) => {
    // A blocked request cannot be cancelled. Avoid queuing more requests
    // behind it while the user is closing other tabs.
    if (!(error instanceof DOMException && error.name === 'BlockedError')) connection = undefined
    throw error
  }))
  signal?.throwIfAborted()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([...stores], mode)
    const abort = () => {
      try { tx.abort() } catch { /* Already committed. The oncomplete handler owns the result. */ }
    }
    const fail = (error: unknown) => {
      abort()
      reject(error instanceof Error || error instanceof DOMException ? error : new Error('Storage failed'))
    }
    const timeout = setTimeout(() => fail(new DOMException('Storage timed out', 'TimeoutError')), 30_000)
    signal?.addEventListener('abort', abort, { once: true })
    function cleanup() {
      clearTimeout(timeout)
      signal?.removeEventListener('abort', abort)
    }
    tx.onabort = () => {
      cleanup()
      reject(tx.error ?? new DOMException('Interrupted', 'AbortError'))
    }
    tx.oncomplete = () => { cleanup(); resolve() }
    try { enqueue(new Queries(tx, fail)) } catch (error) { fail(error) }
  })
}

export async function lookup(name: Store, key: IDBValidKey) {
  let value: unknown
  await transaction('readonly', q => q.get(name, key, result => { value = result }))
  return value
}
