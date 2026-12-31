import { imageDimensionsFromData } from 'image-dimensions'
import { listBooks, type Entry } from './catalog'
import { lookup, storageMessage } from './database'
import sampleCover from './cover.webp'
import { el, removeButton, setCover, textElement } from './ui'

const pageSize = 24
const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true })

function compare(by: string, a: Entry, b: Entry) {
  if (by === 'recent' && a.opened !== b.opened) return (b.opened ?? 0) - (a.opened ?? 0)
  if (by === 'added' && a.added !== b.added) return (b.added ?? 0) - (a.added ?? 0)
  return (by === 'author' ? collator.compare(a.author, b.author) : 0)
    || collator.compare(a.title, b.title) || collator.compare(a.author, b.author) || collator.compare(a.id, b.id)
}

function searchText(text: string) {
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
}

/** The worker generates 320px thumbnails. Older oversized originals keep
 * a placeholder instead of allocating full-resolution pixels on the shelf. */
async function thumbnail(id: string) {
  const blob = await lookup('covers', id)
  if (!(blob instanceof Blob) || blob.size > 512 * 1024 || !/^image\/(?:png|webp|jpeg|gif|avif)$/.test(blob.type)) return
  const dimensions = imageDimensionsFromData(new Uint8Array(await blob.arrayBuffer()))
  if (dimensions && 'image/' + dimensions.type === blob.type
    && dimensions.width <= 320 && dimensions.height <= 320) return blob
}

export function initShelf(
  sample: Entry, open: (id: string) => void, current: () => string,
  remove: (entry: Entry, damaged: boolean) => void, locate: () => void,
) {
  const shelf = el('shelf', HTMLDialogElement)
  const list = el('books')
  const search = el('library-search', HTMLInputElement)
  const sort = el('library-sort', HTMLSelectElement)
  const before = el('library-prev', HTMLButtonElement)
  const after = el('library-next', HTMLButtonElement)
  const urls = new Set<string>()
  let request = 0
  let offset = 0
  let entries: Entry[] = []
  let damaged = new Set<string>()
  let message = ''

  const observer = new IntersectionObserver(records => {
    for (const { target, isIntersecting } of records) {
      if (!isIntersecting || !(target instanceof HTMLElement) || !target.dataset.id) continue
      observer.unobserve(target)
      thumbnail(target.dataset.id).then(blob => {
        if (!blob || !target.isConnected || !shelf.open) return
        const src = URL.createObjectURL(blob)
        urls.add(src)
        setCover(target, src)
      }).catch(() => { /* Keep the fallback icon for a damaged thumbnail. */ })
    }
  }, { root: list })

  function clear() {
    observer.disconnect()
    for (const src of urls) URL.revokeObjectURL(src)
    urls.clear()
    list.replaceChildren()
  }

  function row(entry: Entry) {
    const wrapper = document.createElement('div')
    const broken = damaged.has(entry.id) && entry !== sample
    if (broken) {
      wrapper.append(textElement('span', entry.title))
      wrapper.append(removeButton('Remove ' + entry.title, () => remove(entry, true)))
    } else {
      const button = document.createElement('button')
      const cover = document.createElement('div')
      setCover(cover, entry === sample ? sampleCover : undefined)
      if (entry !== sample && !entry.detached) {
        cover.dataset.id = entry.id
        observer.observe(cover)
      }
      const label = document.createElement('span')
      const title = textElement('strong', entry.title)
      title.dir = 'auto'
      const author = textElement('span', entry.author)
      author.dir = 'auto'
      label.append(title, author)
      if (entry.series) label.append(textElement('span', entry.series + (entry.sequence ? ` · ${entry.sequence}` : '')))
      if (entry.detached) label.append(textElement('span', 'Reopen original EPUB'))
      if (entry.id === current()) button.setAttribute('aria-current', 'true')
      button.append(cover, label)
      button.onclick = () => entry.detached ? locate() : open(entry.id)
      wrapper.append(button)
      if (entry !== sample) wrapper.append(removeButton('Remove ' + entry.title, () => remove(entry, false)))
    }
    list.append(wrapper)
  }

  function render() {
    clear()
    const term = searchText(search.value.trim())
    const matches = term ? entries.filter(entry => searchText([entry.title, entry.subtitle, entry.author,
      entry.series, entry.language, entry.identifier].join(' ')).includes(term)) : entries
    if (offset >= matches.length) offset = 0
    const end = Math.min(matches.length, offset + pageSize)
    for (const item of matches.slice(offset, end)) row(item)
    const result = matches.length ? `${offset + 1}–${end} of ${matches.length}` : 'No matching books'
    el('library-range').textContent = result
    el('library-help').textContent = message
    before.disabled = offset === 0
    after.disabled = end === matches.length
    before.hidden = after.hidden = matches.length <= pageSize
    list.scrollTop = 0
  }

  function reorder() {
    entries.sort((a, b) => compare(sort.value, a, b))
    offset = 0
    render()
  }

  search.oninput = () => { offset = 0; render() }
  sort.onchange = reorder
  before.onclick = () => { offset -= pageSize; render(); if (before.disabled) after.focus() }
  after.onclick = () => { offset += pageSize; render(); if (after.disabled) before.focus() }
  shelf.onclose = () => {
    if (shelf.open) return
    ++request
    clear()
    entries = []
    search.value = ''
  }

  return () => {
    const version = ++request
    entries = [sample]
    offset = 0
    damaged = new Set()
    message = ''
    render()
    listBooks(true).then(result => {
      if (!shelf.open || version !== request) return
      entries.push(...result.books)
      for (const id of result.damaged) {
        damaged.add(id)
        entries.push({ id, title: 'Damaged record ' + id.slice(0, 10), author: '' })
      }
      if (damaged.size) message = 'Some records are incomplete. Search for “Damaged record” to review them before removal.'
      reorder()
    }).catch((error: unknown) => {
      if (!shelf.open || version !== request) return
      message = storageMessage(error) + ' You can still open an EPUB from this device.'
      render()
    })
  }
}
