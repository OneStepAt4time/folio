import { imageDimensionsFromData } from 'image-dimensions'
import { listBooks, type Entry } from './catalog'
import { lookup, storageMessage } from './database'
import sampleCover from './cover.webp'
import { el, removeButton, setCover, textElement } from './ui'

const pageSize = 24
const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true })

function authors(entry: Entry) {
  return entry.creators?.join(', ') || entry.author
}

function compare(by: string, a: Entry, b: Entry) {
  if (by === 'recent' && a.opened !== b.opened) return (b.opened ?? 0) - (a.opened ?? 0)
  if (by === 'added' && a.added !== b.added) return (b.added ?? 0) - (a.added ?? 0)
  if (by === 'series') {
    if (Boolean(a.series) !== Boolean(b.series)) return a.series ? -1 : 1
    if (a.series && b.series) {
      const name = collator.compare(a.series, b.series)
      if (name) return name
      // Unnumbered volumes follow the numbered run, including volume zero.
      if (a.sequence !== b.sequence) return (a.sequence ?? Infinity) - (b.sequence ?? Infinity)
    }
  }
  const author = () => collator.compare(authors(a), authors(b))
  return (by === 'author' ? author() : 0)
    || collator.compare(a.title, b.title) || author() || a.id.localeCompare(b.id, 'en')
}

function searchText(text: string) {
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
}

// Bound the preview without hiding the full title, creator list or series.
const previewLength = 96
function preview(value: string) {
  return value.length > previewLength
    ? value.slice(0, previewLength).replace(/[\uD800-\uDBFF]$/u, '') + '…' : value
}

function bookDetails(entry: Entry) {
  const fields = document.createElement('dl')
  function field(name: string, ...values: string[]) {
    fields.append(textElement('dt', name))
    for (const value of values) {
      const text = textElement('dd', value)
      text.dir = 'auto'
      fields.append(text)
    }
  }
  if (entry.title.length > previewLength) field('Title', entry.title)
  if (entry.subtitle) field('Subtitle', entry.subtitle)
  if (entry.creators && entry.creators.length > 1) field('Creators', ...entry.creators)
  else if (entry.author.length > previewLength) field('Author', entry.author)
  if (entry.series && entry.series.length > previewLength) field('Series', entry.series)
  if (entry.language) field('Language', entry.language)
  if (entry.identifier) field('Identifier', entry.identifier)
  if (!fields.childElementCount) return
  const details = document.createElement('details')
  const summary = textElement('summary', 'Book details')
  summary.setAttribute('aria-label', 'Book details for ' + entry.title)
  details.append(summary, fields)
  return details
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
      const title = textElement('strong', preview(entry.title))
      title.dir = 'auto'
      const author = textElement('span', preview(entry.author))
      author.dir = 'auto'
      label.append(title, author)
      if (entry.series) {
        const order = entry.sequence === undefined ? '' : ` · ${entry.sequence}`
        const series = textElement('span', preview(entry.series) + order)
        series.dir = 'auto'
        label.append(series)
      }
      if (entry.detached) label.append(textElement('span', 'Reopen original EPUB'))
      if (entry.id === current()) button.setAttribute('aria-current', 'true')
      button.append(cover, label)
      button.onclick = () => entry.detached ? locate() : open(entry.id)
      wrapper.append(button)
      if (entry !== sample) wrapper.append(removeButton('Remove ' + entry.title, () => remove(entry, false)))
      const details = bookDetails(entry)
      if (details) wrapper.append(details)
    }
    list.append(wrapper)
  }

  function render() {
    clear()
    const term = searchText(search.value.trim())
    const matches = term ? entries.filter(entry => searchText([entry.title, entry.subtitle, authors(entry),
      entry.series, entry.sequence, entry.language, entry.identifier].join(' ')).includes(term)) : entries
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
