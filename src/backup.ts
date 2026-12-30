import { isEntry, metadata, type Entry } from './catalog'
import { storageMessage, transaction } from './database'
import { MiB } from './epub-limits'
import {
  appearance, clean, compatible, isId, key, legacy, maxMarks, oldLayout, order, pendingStates,
  position, preferences, record, remember, restored, sampleId, type ReadingPosition, type ReadingState,
} from './storage'
import { el } from './ui'

const maxBytes = 8 * MiB
const maxBooks = 10_000
const maxBookmarks = 30_000

interface BackupItem {
  id: string
  entry?: Entry
  reading?: ReturnType<typeof record>
  recovery?: string
}

interface Backup {
  format: 'folio'
  version: 1
  appearance: ReturnType<typeof preferences>
  books: BackupItem[]
}

class BackupError extends Error {}

function reject(): never {
  throw new BackupError('Invalid or incompatible backup. Choose a Folio JSON backup from a supported version.')
}

function readPosition(value: unknown): ReadingPosition {
  if (!position(value)) reject()
  const { chapter, offset, excerpt } = value
  return excerpt ? { chapter, offset, excerpt } : { chapter, offset }
}

function readState(value: unknown) {
  if (!value || typeof value !== 'object' || (!compatible(value) && !oldLayout(value))
    || !('marks' in value) || !Array.isArray(value.marks) || value.marks.length > maxMarks
    || !('location' in value)) reject()
  return record(clean({ location: readPosition(value.location), marks: value.marks.map(readPosition) }), oldLayout(value) ? 1 : 2)
}

function validate(data: unknown): Backup {
  if (!data || typeof data !== 'object' || !('format' in data) || data.format !== 'folio'
    || !('version' in data) || data.version !== 1 || !('appearance' in data)
    || !('books' in data) || !Array.isArray(data.books) || !data.books.length || data.books.length > maxBooks) reject()
  const prefs = appearance(data.appearance)
  if (!prefs) reject()
  const books: BackupItem[] = []
  const ids = new Set<string>()
  let total = 0
  for (const value of data.books as unknown[]) {
    if (!value || typeof value !== 'object' || !('id' in value) || !isId(value.id) || ids.has(value.id)) reject()
    const { id } = value
    ids.add(id)
    const item: BackupItem = { id }
    if ('entry' in value) {
      if (!isEntry(id, value.entry)) reject()
      item.entry = metadata(value.entry)
    }
    if ('reading' in value) {
      item.reading = readState(value.reading)
      total += item.reading.marks.length
      if (total > maxBookmarks) reject()
    }
    // Archived positions are opaque text. They are never evaluated or navigated to.
    if ('recovery' in value) {
      if (typeof value.recovery !== 'string' || value.recovery.length > MiB) reject()
      item.recovery = value.recovery
    }
    if (!item.entry && !item.reading && !item.recovery) reject()
    books.push(item)
  }
  return { format: 'folio', version: 1, books, appearance: prefs }
}

async function exportData(temporary: Map<string, Entry>) {
  const items = new Map<string, BackupItem>()
  function item(id: string) {
    const row = items.get(id) ?? { id }
    items.set(id, row)
    return row
  }
  const sessionOnly = await transaction('readonly', q => {
    q.on(q.store('books').openCursor(), row => {
      if (!row) return
      const value: unknown = row.value
      if (isEntry(row.key, value)) item(value.id).entry = value
      row.continue()
    })
    q.on(q.store('reading').openCursor(), row => {
      if (!row) return
      if (isId(row.key)) {
        const value: unknown = row.value
        if (compatible(value) || oldLayout(value)) item(row.key).reading = record(clean(value), oldLayout(value) ? 1 : 2)
        else item(row.key).recovery = JSON.stringify(value)
      }
      row.continue()
    })
    q.on(q.store('recovery').openCursor(), row => {
      if (!row) return
      if (isId(row.key)) {
        const value: unknown = row.value
        item(row.key).recovery = typeof value === 'string' ? value : JSON.stringify(value)
      }
      row.continue()
    })
  }).then(() => false, () => true)
  for (const [id, entry] of temporary) item(id).entry = entry
  for (const [id, state] of pendingStates(sessionOnly)) item(id).reading = record(state)
  item(sampleId)
  for (const row of items.values()) {
    if (!row.reading) {
      const old = legacy(row.id)
      row.reading = record(clean(old), old && row.id !== sampleId ? 1 : 2)
    }
  }
  const json = JSON.stringify(validate({ format: 'folio', version: 1, appearance: preferences(), books: [...items.values()] }))
  const file = new Blob([json], { type: 'application/json' })
  if (file.size > maxBytes) throw new BackupError('This backup exceeds 8 MiB. Keep a copy of your browser data.')
  const link = document.createElement('a')
  link.download = 'folio-backup.json'
  link.href = URL.createObjectURL(file)
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(link.href), 30_000)
  return sessionOnly ? 'Storage unavailable. Only this session could be exported.' : 'Backup prepared. Keep it private with your original EPUB files.'
}

function merge(existing: ReadingState, incoming: ReadingState) {
  const marks = new Map(existing.marks.map(mark => [key(mark), mark]))
  for (const mark of incoming.marks) if (!marks.has(key(mark))) marks.set(key(mark), mark)
  if (marks.size > maxMarks) throw new BackupError('Too many bookmarks to merge. No changes were made.')
  return record({ location: existing.location, marks: [...marks.values()].sort(order) })
}

async function restore(data: Backup) {
  const pending = pendingStates()
  if (data.books.some(item => pending.has(item.id))) {
    throw new BackupError('Unsaved changes are still open. Export them first, then retry after saving.')
  }
  const updated = new Map<string, ReadingState>()
  await transaction('readwrite', q => {
    for (const { id, entry, reading, recovery } of data.books) {
      if (entry) q.get('books', id, current => {
        if (current === undefined) q.store('books').add({ ...entry, detached: true }, id)
        else if (!isEntry(id, current) || (current.fingerprint && entry.fingerprint && current.fingerprint !== entry.fingerprint)) {
          throw new BackupError('Different editions share a library key. No changes were made.')
        }
      })
      if (recovery) q.get('recovery', id, current => {
        if (current === undefined) q.store('recovery').put(recovery, id)
      })
      if (reading) q.get('reading', id, raw => {
        if (raw !== undefined && !compatible(raw) && !oldLayout(raw)) reject()
        const previous = raw ?? legacy(id)
        const older = oldLayout(raw) || (raw === undefined && !!previous && id !== sampleId)
        if (previous && older !== oldLayout(reading)) {
          throw new BackupError('Open this book first to update its old reading positions, then retry. No changes were made.')
        }
        const next = previous ? record(merge(clean(previous), reading), older ? 1 : 2) : reading
        q.store('reading').put(next, id)
        updated.set(id, next)
      })
    }
  })
  for (const [id, next] of updated) restored(id, next)
  if (!appearance(legacy('appearance')) && remember('appearance', data.appearance)) {
    document.dispatchEvent(new Event('folio-preferences'))
  }
}

export function initBackup(temporary: Map<string, Entry>, complete: () => void) {
  const output = el('backup-result')
  const download = el('backup-download', HTMLButtonElement)
  const file = el('backup-file', HTMLInputElement)
  const confirm = el('backup-confirm', HTMLButtonElement)
  let pending: Backup | undefined
  function report(error: unknown) {
    output.textContent = error instanceof BackupError ? error.message : storageMessage(error)
  }
  download.onclick = () => {
    download.disabled = true
    exportData(temporary).then(message => { output.textContent = message }).catch(report)
      .finally(() => { download.disabled = false })
  }
  el('backup-choose').onclick = () => file.click()
  file.onchange = () => {
    const selected = file.files?.[0]
    file.value = ''
    confirm.hidden = true
    pending = undefined
    if (!selected) return
    if (selected.size > maxBytes) { output.textContent = 'Choose a JSON backup up to 8 MiB.'; return }
    selected.text().then(text => {
      let value: unknown
      try { value = JSON.parse(text) } catch { reject() }
      pending = validate(value)
      output.textContent = `Backup contains ${pending.books.length} titles. Merge adds missing bookmarks and keeps existing positions and settings. Reopen the original EPUBs to read them.`
      confirm.hidden = false
      confirm.focus()
    }).catch(report)
  }
  confirm.onclick = () => {
    if (!pending) return
    confirm.disabled = true
    restore(pending).then(() => {
      confirm.hidden = true
      pending = undefined
      output.textContent = 'Backup merged. Reopen any missing EPUBs.'
      complete()
    }).catch(report).finally(() => { confirm.disabled = false })
  }
}
