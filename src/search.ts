import { findPassages } from './find-passages'
import SearchWorker from './search-worker?worker&inline'
import { el, textElement } from './ui'
import { searchIndex } from './text-index'
import type { Book } from './epub'

const resultLimit = 100

function summary(count: number, skipped: number, total: number) {
  if (skipped === total) return 'Could not search this book. Try reopening it.'
  if (!count && !skipped) return 'No results. Try a different word or phrase.'
  const found = count === 1 ? '1 result' : `${count} results`
  if (skipped === 1) return `${found}. 1 chapter could not be searched.`
  if (skipped) return `${found}. ${skipped} chapters could not be searched.`
  if (count === resultLimit) return `Showing the first ${resultLimit} results. Try a more specific phrase.`
  return found
}

function excerpt(text: string, start: number, length: number) {
  const end = start + length
  const match = text.slice(start, Math.min(end, start + 256)) + (length > 256 ? '…' : '')
  const snippet = document.createElement('span')
  snippet.append(
    (start > 36 ? '…' : '') + text.slice(Math.max(0, start - 36), start),
    textElement('mark', match),
    text.slice(end, end + 52) + (text.length > end + 52 ? '…' : ''),
  )
  return snippet
}

/** Large single-node chapters have no traversal yield points. Run their
 * literal match off-thread so closing the dialog can stop it immediately. */
async function scan(text: string, term: string, limit: number, signal: AbortSignal) {
  signal.throwIfAborted()
  if (text.length <= 64 * 1024) return findPassages(text, term, limit)
  const worker = new SearchWorker()
  type Hits = ReturnType<typeof findPassages>
  let timeout: number | undefined
  let stop: (() => void) | undefined
  try {
    return await new Promise<Hits>((resolve, reject) => {
      stop = () => reject(new Error('Search interrupted.'))
      timeout = window.setTimeout(stop, 30_000)
      signal.addEventListener('abort', stop, { once: true })
      worker.onerror = worker.onmessageerror = stop
      worker.onmessage = ({ data }: MessageEvent<Hits>) => resolve(data)
      worker.postMessage({ text, term, limit })
    })
  } finally {
    clearTimeout(timeout)
    if (stop) signal.removeEventListener('abort', stop)
    worker.terminate()
  }
}

/** Search in reading order. Each chapter can be discarded after its matches are rendered. */
export function initSearch(current: () => Book, go: (chapter: number, offset: number, length: number) => void) {
  const dialog = el('find', HTMLDialogElement)
  const query = el('query', HTMLInputElement)
  const results = el('results')
  const matches = el('matches')
  let timer: number
  let active: AbortController | undefined

  function clear() {
    clearTimeout(timer)
    active?.abort()
    active = undefined
    results.replaceChildren()
    matches.textContent = ''
  }

  // Capturing a RegExp match would retain its entire input string.
  function select(index: number, offset: number, length: number) {
    return () => {
      clear()
      dialog.close()
      go(index, offset, length)
    }
  }

  async function search(book: Book, term: string, signal: AbortSignal) {
    let skipped = 0
    let lastYield = performance.now()
    let lastUpdate = lastYield
    for (const [index, chapter] of book.chapters.entries()) {
      // Even cached reads can occupy the event loop for a large book.
      if (performance.now() - lastYield > 16) {
        await new Promise(resolve => window.setTimeout(resolve, 0))
        if (signal.aborted) return
        lastYield = performance.now()
        if (lastYield - lastUpdate > 1000) {
          matches.textContent = `Searching chapter ${index + 1} of ${book.chapters.length}…`
          lastUpdate = lastYield
        }
      }
      let source: DocumentFragment
      try {
        source = await book.read(index, signal)
      } catch {
        if (signal.aborted) return
        skipped++
        continue
      }
      if (signal.aborted) return
      const mapped = await searchIndex(source, signal)
      signal.throwIfAborted()
      const { text } = mapped
      const hits = await scan(text, term, resultLimit - results.childElementCount, signal)
      signal.throwIfAborted()
      for (const match of hits) {
        const button = document.createElement('button')
        button.append(textElement('strong', chapter.title), excerpt(text, match.index, match.length))
        const offset = mapped.toOffset(match.index)
        button.onclick = select(index, offset, mapped.toOffset(match.index + match.length) - offset)
        results.append(button)
        if (results.childElementCount === resultLimit) break
      }
      if (results.childElementCount === resultLimit) break
    }
    matches.textContent = summary(results.childElementCount, skipped, book.chapters.length)
  }

  function start() {
    const term = query.value.trim()
    if (!term || !dialog.open) return
    active = new AbortController()
    const { signal } = active
    matches.textContent = 'Searching…'
    search(current(), term, signal).catch(() => {
      if (!signal.aborted) matches.textContent = 'Search stopped. Try another word or phrase.'
    })
  }

  query.oninput = () => {
    clear()
    timer = window.setTimeout(start, 150)
  }
  dialog.onclose = () => { if (!dialog.open) clear() }
  el('search').onclick = () => {
    clear()
    dialog.showModal()
    start()
    query.select()
  }

  return function resetSearch() {
    clear()
    dialog.close()
    query.value = ''
  }
}
