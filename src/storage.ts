import { lookup, storageMessage, transaction, type Queries } from './database'
import { MAX_CHAPTERS, MiB } from './epub-limits'

/** UTF-16 code units and one unit per image in a zero-based chapter. */
export interface ReadingPosition {
  chapter: number
  offset: number
  excerpt?: string
}

export interface ReadingState {
  location: ReadingPosition
  marks: ReadingPosition[]
}

export const sampleId = 'verne-en-towle'
export const fontSize = { min: 15, max: 32 } as const
export const defaults = { theme: 'paper', font: 'serif', size: 21, leading: '1.65', layout: 'pages' }
export const maxMarks = 1000
const prefix = 'folio.v1.'
const warnings = new Map<string, string>()
const channel = (() => {
  try { return new BroadcastChannel('folio.state.v2') } catch { return undefined }
})()

export function status(key: string, message = '') {
  if (message) warnings.set(key, message)
  else warnings.delete(key)
  const text = [...new Set(warnings.values())].join(' ')
  for (const id of ['storage-state', 'shelf-warning']) {
    const target = document.getElementById(id)
    if (target && target.textContent !== text) target.textContent = text
  }
}

export function remember(key: string, value: unknown): boolean {
  try {
    if (value === null) localStorage.removeItem(prefix + key)
    else localStorage.setItem(prefix + key, JSON.stringify(value))
    status('local:' + key)
    return true
  } catch (error) {
    status('local:' + key, (key === 'appearance' ? 'Settings not saved. ' : 'Old data could not be cleared. ') + storageMessage(error))
    return false
  }
}

export function legacy(key: string): unknown {
  try {
    const raw = localStorage.getItem(prefix + key)
    if (raw && raw.length > 1024 * 1024) throw new RangeError('Oversize reading data')
    return JSON.parse(raw ?? 'null')
  } catch (error) {
    status('legacy', error instanceof SyntaxError || error instanceof RangeError
      ? 'Some old data is unreadable. Keep a copy of your browser data before making changes.'
      : 'Old progress and settings are unavailable. ' + storageMessage(error))
    return null
  }
}

export function isFileId(id: unknown): id is string {
  return typeof id === 'string' && /^[0-9a-f]{64}$/.test(id)
}

export function isId(id: unknown): id is string {
  return id === sampleId || isFileId(id)
}

export function appearance(saved: unknown) {
  if (saved && typeof saved === 'object'
    && 'theme' in saved && typeof saved.theme === 'string' && ['paper', 'sand', 'night'].includes(saved.theme)
    && 'font' in saved && typeof saved.font === 'string' && ['serif', 'georgia', 'sans'].includes(saved.font)
    && 'size' in saved && typeof saved.size === 'number' && Number.isInteger(saved.size)
    && saved.size >= fontSize.min && saved.size <= fontSize.max
    && 'leading' in saved && typeof saved.leading === 'string' && ['1.4', '1.65', '1.95'].includes(saved.leading)
    && (!('layout' in saved) || saved.layout === 'pages' || saved.layout === 'scroll')) {
    return { theme: saved.theme, font: saved.font, leading: saved.leading, size: saved.size,
      layout: 'layout' in saved && saved.layout === 'scroll' ? 'scroll' : 'pages' }
  }
}

export function preferences() {
  return appearance(legacy('appearance')) ?? { ...defaults, theme: matchMedia('(prefers-color-scheme: dark)').matches ? 'night' : 'paper' }
}

export async function recent() {
  const id = await lookup('settings', 'current') ?? legacy('current')
  return isId(id) ? id : sampleId
}

export class Removed extends Error {}

export async function generation() {
  const epoch = await lookup('settings', 'generation')
  return typeof epoch === 'number' ? epoch : 0
}

/** A deleted ID stays fenced even when a later import uses the same key. */
export function guard(q: Queries, id: string, epoch: number, change: (deleted: boolean) => void) {
  q.get('settings', ['deleted', id], last => {
    if (typeof last === 'number' && last > epoch) throw new Removed()
    change(typeof last === 'number')
  })
}

export function position(value: unknown, count = MAX_CHAPTERS): value is ReadingPosition {
  return !!value && typeof value === 'object'
    && 'chapter' in value && typeof value.chapter === 'number'
    && Number.isInteger(value.chapter) && value.chapter >= 0 && value.chapter < count
    && 'offset' in value && typeof value.offset === 'number'
    && Number.isInteger(value.offset) && value.offset >= 0 && value.offset <= 4 * MiB
    && (!('excerpt' in value) || (typeof value.excerpt === 'string' && value.excerpt.length <= 100))
}

export function key(mark: ReadingPosition) { return `${mark.chapter}:${mark.offset}` }
export function order(a: ReadingPosition, b: ReadingPosition) { return a.chapter - b.chapter || a.offset - b.offset }
const start = () => ({ chapter: 0, offset: 0 })

export function clean(raw: unknown, count = MAX_CHAPTERS): ReadingState {
  if (!raw || typeof raw !== 'object') return { location: start(), marks: [] }
  const unique = new Map<string, ReadingPosition>()
  if ('marks' in raw && Array.isArray(raw.marks)) {
    for (const mark of raw.marks) {
      if (position(mark, count)) unique.set(key(mark), mark)
      if (unique.size >= maxMarks) break
    }
  }
  return {
    location: 'location' in raw && position(raw.location, count) ? raw.location : start(),
    marks: [...unique.values()].sort(order),
  }
}

export function compatible(value: unknown) {
  return !!value && typeof value === 'object' && 'schema' in value && value.schema === 2
    && 'renderer' in value && value.renderer === 2
}

export function oldLayout(value: unknown) {
  return !!value && typeof value === 'object' && 'schema' in value && value.schema === 2
    && 'renderer' in value && value.renderer === 1
}

export function record(state: ReadingState, renderer: 1 | 2 = 2) {
  return { schema: 2, renderer, location: state.location, marks: state.marks }
}

interface Session {
  state: ReadingState
  epoch: number
  count: number
  stored: boolean
  writing: boolean
  edits: Map<string, ReadingPosition | null>
  location?: ReadingPosition
}

const sessions = new Map<string, Session>()
let redraw: ((id: string) => void) | undefined
let deletion: ((id: string) => void) | undefined

export function readingState(id: string) {
  return sessions.get(id)?.state ?? clean(null)
}

export function watchState(refresh: (id: string) => void, removed: (id: string) => void) {
  redraw = refresh
  deletion = removed
  if (channel) channel.onmessage = ({ data }: MessageEvent<unknown>) => {
    if (!data || typeof data !== 'object' || !('id' in data) || !isId(data.id)) return
    const { id } = data
    const session = sessions.get(id)
    if ('epoch' in data && typeof data.epoch === 'number') {
      if (!session || data.epoch > session.epoch) forget(id)
    } else if (session?.stored) {
      lookup('reading', id).then(raw => {
        if (session !== sessions.get(id) || session.writing || session.edits.size || !compatible(raw)) return
        session.state.marks = clean(raw, session.count).marks
        redraw?.(id)
      }).catch((error: unknown) => status(id, storageMessage(error)))
    }
  }
}

export function forget(id: string, epoch?: number) {
  sessions.delete(id)
  status(id)
  if (epoch !== undefined) channel?.postMessage({ id, epoch })
  deletion?.(id)
}

/** Migrate on access. Incompatible coordinates stay available for recovery,
 * but cannot silently take the reader to a different passage. */
export async function prepare(id: string, count: number, epoch: number, stored: boolean, legacyCompatible = true) {
  const session = sessions.get(id)
  if (session && (session.writing || session.edits.size || session.location || !session.stored)) return session.state
  let state = clean(null)
  try {
    const migration = { committed: false }
    const old = legacy(id)
    await transaction('readwrite', q => guard(q, id, epoch, deleted => {
      q.get('reading', id, current => {
        const raw = current ?? (deleted ? null : old)
        if (!raw) return
        const v1 = oldLayout(raw)
          || (current === undefined && typeof raw === 'object' && !('schema' in raw) && !('renderer' in raw))
        if (!compatible(raw) && !(v1 && legacyCompatible)) {
          status('migration', 'Saved positions use a different book layout. The originals are in your recovery backup. Start from Contents.')
          q.store('recovery').put(raw, id)
        } else {
          state = clean(raw, count)
          if (typeof raw === 'object' && 'marks' in raw && Array.isArray(raw.marks) && raw.marks.length > maxMarks) {
            q.store('recovery').put(raw, id)
            status('migration', 'Showing up to 1,000 bookmarks per book. Export a backup to keep the original list.')
          } else if (!v1) return
        }
        q.store('reading').put(record(state), id)
        migration.committed = v1
      })
    }))
    if (migration.committed) remember(id, null)
  } catch (error) {
    if (error instanceof Removed) throw error
    status(id, storageMessage(error))
  }
  sessions.set(id, { state, count, epoch, stored, writing: false, edits: new Map() })
  return state
}

export function activate(id: string) {
  const session = sessions.get(id)
  if (!session) return
  session.stored = true
  status(id)
  flush(id, session)
}

export function persistLocation(id: string, location: ReadingPosition) {
  const session = sessions.get(id)
  if (!session) return
  session.location = { ...location }
  flush(id, session)
}

export function persistMark(id: string, mark: ReadingPosition, adding: boolean) {
  const session = sessions.get(id)
  if (!session) return
  session.edits.set(key(mark), adding ? mark : null)
  flush(id, session)
}

function flush(id: string, session: Session) {
  if (!session.stored || session.writing || (!session.edits.size && !session.location)) return
  session.writing = true
  const { location, edits } = session
  session.edits = new Map()
  delete session.location
  let next: ReadingState
  // Each command changes a single field in the latest committed record.
  // Never send this tab's snapshot of the other tab's location or marks.
  transaction('readwrite', q => guard(q, id, session.epoch, () => {
    q.get('reading', id, raw => {
      if (raw !== undefined && !compatible(raw)) throw new DOMException('Reading format changed', 'VersionError')
      next = clean(raw, session.count)
      if (location) next.location = location
      const marks = new Map(next.marks.map(mark => [key(mark), mark]))
      for (const [k, add] of edits) {
        if (add) marks.set(k, add)
        else marks.delete(k)
      }
      if (marks.size > maxMarks) throw new RangeError('Bookmark limit')
      next.marks = [...marks.values()].sort(order)
      q.store('reading').put(record(next), id)
    })
  })).then(() => {
    session.writing = false
    if (session !== sessions.get(id)) return
    status(id)
    if (!session.edits.size && (session.state.marks.length !== next.marks.length
      || session.state.marks.some((m, i) => key(m) !== key(next.marks[i] ?? start())))) {
      session.state.marks = next.marks
      redraw?.(id)
    }
    if (edits.size) channel?.postMessage({ id })
    flush(id, session)
  }).catch((error: unknown) => {
    session.writing = false
    if (session !== sessions.get(id)) return
    if (error instanceof Removed) { forget(id); return }
    // A later edit to the same position wins over a retried one.
    session.edits = new Map([...edits, ...session.edits])
    if (location) session.location ??= location
    status(id, error instanceof RangeError ? 'Bookmark not saved. Remove a bookmark to stay below 1,000.'
      : 'Changes not saved. ' + storageMessage(error) + ' Export a backup in Library.')
  })
}

export function validateChapter(id: string, chapter: number, length: number, offset: number) {
  const state = readingState(id)
  const valid = (value: number) => value === 0 || value < length
  for (const mark of state.marks) {
    if (mark.chapter === chapter && !valid(mark.offset)) persistMark(id, mark, false)
  }
  state.marks = state.marks.filter(mark => mark.chapter !== chapter || valid(mark.offset))
  if (valid(offset)) return offset
  persistLocation(id, { chapter, offset: 0 })
  return 0
}
/** Overlay only pending session changes. A clean, inactive tab must not
 * overwrite another tab's more recent position in an exported backup. */
export function pendingStates(includeClean = false) {
  const states = new Map<string, ReadingState>()
  for (const [id, session] of sessions) {
    if (includeClean || !session.stored || session.location || session.edits.size || session.writing) states.set(id, session.state)
  }
  return states
}

export function restored(id: string, value: ReadingState) {
  const session = sessions.get(id)
  if (session && !session.writing && !session.edits.size && !session.location) Object.assign(session.state, clean(value, session.count))
  channel?.postMessage({ id })
}
