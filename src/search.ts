import { el, textElement } from './ui'
import { searchable } from './pagination'
import type { Book } from './epub'

const resultLimit = 100

function summary(count: number) {
  if (!count) return 'No results. Try a different word or phrase.'
  if (count === resultLimit) return `Showing the first ${resultLimit} results. Try a more specific phrase.`
  return count === 1 ? '1 result' : `${count} results`
}

function excerpt(text: string, start: number, match: string) {
  const end = start + match.length
  const snippet = document.createElement('span')
  snippet.append(
    (start > 36 ? '…' : '') + text.slice(Math.max(0, start - 36), start),
    textElement('mark', match),
    text.slice(end, end + 52) + (text.length > end + 52 ? '…' : ''),
  )
  return snippet
}

/** Search literal text in reading order. Stop indexing once the result list is full. */
export function initSearch(current: () => Book, go: (chapter: number, offset: number, length: number) => void) {
  const dialog = el('find', HTMLDialogElement)
  const query = el('query', HTMLInputElement)
  const results = el('results')
  const matches = el('matches')
  let timer: number

  function render() {
    results.replaceChildren()
    const term = query.value.trim()
    matches.textContent = ''
    if (!term) return

    const pattern = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')
    const list = document.createDocumentFragment()
    for (const [index, chapter] of current().chapters.entries()) {
      const text = searchable(chapter.content)
      for (const match of text.matchAll(pattern)) {
        const button = document.createElement('button')
        button.append(textElement('strong', chapter.title), excerpt(text, match.index, match[0]))
        button.onclick = () => {
          dialog.close()
          go(index, match.index, match[0].length)
        }
        list.append(button)
        if (list.childElementCount === resultLimit) break
      }
      if (list.childElementCount === resultLimit) break
    }
    matches.textContent = summary(list.childElementCount)
    results.append(list)
  }

  query.oninput = () => {
    clearTimeout(timer)
    timer = window.setTimeout(render, 150)
  }
  dialog.onclose = () => {
    clearTimeout(timer)
    results.replaceChildren()
    matches.textContent = ''
  }
  el('search').onclick = () => {
    dialog.showModal()
    render()
    query.select()
  }
}
