import { sampleId, type ReadingPosition } from './storage'
import { notify } from './ui'

/** Only the local library key and text coordinates enter the fragment.
 * The version identifies the coordinate system, independent of the UI. */
export function readingLink() {
  const match = /^#folio=1\/([a-z0-9-]{1,64})\/(\d{1,8})\/(\d{1,12})$/.exec(location.hash)
  if (!match) return
  const id = match[1]
  if (!id || (id !== sampleId && !/^[a-f0-9]{64}$/.test(id))) return
  return { id, chapter: Number(match[2]), offset: Number(match[3]) }
}

let pending: number | undefined
let unavailable = false

/** Explicit jumps form a trail. Scrolling and slider drags refine the
 * current entry without creating a Back step or a history write per pixel. */
export function recordPosition(id: string, position: ReadingPosition, mode: 'push' | 'replace' | 'scroll') {
  clearTimeout(pending)
  const hash = `#folio=1/${id}/${position.chapter}/${position.offset}`
  if (hash === location.hash || unavailable) return
  function write() {
    try {
      if (mode === 'push') history.pushState(hash, '', hash)
      else history.replaceState(hash, '', hash)
    } catch {
      unavailable = true
      notify('This browser blocked reading links. Use Bookmarks to return to a passage.')
    }
  }
  if (mode === 'scroll') pending = window.setTimeout(write, 200)
  else write()
}

export function followHistory(visit: (link: NonNullable<ReturnType<typeof readingLink>>) => void) {
  history.scrollRestoration = 'manual'
  window.addEventListener('popstate', () => {
    clearTimeout(pending)
    const link = readingLink()
    if (link) visit(link)
  })
}
