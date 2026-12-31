import { indexChapter } from './chapter-view'
import { EpubSession } from './epub-session'
import type { XmlNode } from './epub-archive'
import { MAX_CHAPTERS, MAX_IMAGE_BYTES, MAX_XML_DEPTH, MAX_XML_NODES } from './epub-limits'
import type { Catalog, ChapterData, PublicationMetadata } from './epub-worker'

export interface Illustration { blob: Blob; pixels: number }

export interface Book extends PublicationMetadata {
  warnings?: string[]
  cover?: Blob
  chapters: Catalog['chapters']
  /** Clone before mounting. Appending a DocumentFragment consumes it. */
  read(index: number, signal?: AbortSignal): Promise<DocumentFragment>
  /** A note may point into a later section of a shared XHTML file. */
  resolve?(index: number, signal: AbortSignal, fragment: string): Promise<{ index: number; content: DocumentFragment }>
  image?(path: string, signal: AbortSignal): Promise<Illustration | null>
  note?(path: string, signal: AbortSignal): Promise<DocumentFragment>
  close?(): void
}

const formatting = new Set([
  'p', 'div', 'span', 'br', 'wbr', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'b', 'i', 'strong', 'em', 'u', 's', 'sub', 'sup', 'small', 'cite', 'q',
  'blockquote', 'code', 'pre', 'samp', 'kbd', 'ruby', 'rp', 'rt', 'bdi',
  'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'figure', 'figcaption', 'section', 'aside',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption',
])

type NodeHeader = Omit<XmlNode, 'children'> & { children: unknown[] }

function isNode(value: unknown): value is NodeHeader {
  return !!value && typeof value === 'object'
    && 'tag' in value && typeof value.tag === 'string'
    && 'attrs' in value && !!value.attrs && typeof value.attrs === 'object'
    && Object.values(value.attrs).every(attr => typeof attr === 'string')
    && 'children' in value && Array.isArray(value.children)
}

function isCatalog(value: unknown): value is Catalog {
  return !!value && typeof value === 'object'
    && 'title' in value && typeof value.title === 'string' && value.title.length <= 512
    && 'author' in value && typeof value.author === 'string' && value.author.length <= 512
    && (!('creators' in value) || (Array.isArray(value.creators) && value.creators.length <= 16
      && value.creators.every((name: unknown) => typeof name === 'string' && name.length <= 512)))
    && (!('language' in value) || (typeof value.language === 'string' && value.language.length <= 64))
    && (!('subtitle' in value) || (typeof value.subtitle === 'string' && value.subtitle.length <= 512))
    && (!('series' in value) || (typeof value.series === 'string' && value.series.length <= 512))
    && (!('identifier' in value) || (typeof value.identifier === 'string' && value.identifier.length <= 512))
    && (!('sequence' in value) || (typeof value.sequence === 'number' && Number.isFinite(value.sequence)))
    && (!('edition' in value) || (typeof value.edition === 'string' && /^[a-f0-9]{64}$/.test(value.edition)))
    && (!('legacyCompatible' in value) || typeof value.legacyCompatible === 'boolean')
    && 'warnings' in value && Array.isArray(value.warnings) && value.warnings.length <= 16
    && value.warnings.every((warning: unknown) => typeof warning === 'string' && warning.length <= 256)
    && 'notes' in value && Array.isArray(value.notes) && value.notes.length <= MAX_CHAPTERS
    && value.notes.every((path: unknown) => typeof path === 'string' && path.length <= 2048)
    && 'fingerprint' in value && typeof value.fingerprint === 'string' && /^[a-f0-9]{64}$/.test(value.fingerprint)
    && (!('cover' in value) || (value.cover instanceof Blob && value.cover.size <= MAX_IMAGE_BYTES))
    && 'chapters' in value && Array.isArray(value.chapters)
    && value.chapters.length > 0 && value.chapters.length <= MAX_CHAPTERS
    && value.chapters.every((chapter: unknown) => !!chapter && typeof chapter === 'object'
      && 'title' in chapter && typeof chapter.title === 'string'
      && 'path' in chapter && typeof chapter.path === 'string')
}

function isChapter(value: unknown): value is Omit<ChapterData, 'body'> & { body: NodeHeader } {
  return !!value && typeof value === 'object'
    && 'index' in value && typeof value.index === 'number' && Number.isInteger(value.index)
    && 'title' in value && typeof value.title === 'string'
    && 'body' in value && isNode(value.body)
    && (!('siblings' in value) || (!!value.siblings && typeof value.siblings === 'object'
      && 'start' in value.siblings && typeof value.siblings.start === 'number' && Number.isInteger(value.siblings.start)
      && 'titles' in value.siblings && Array.isArray(value.siblings.titles)
      && value.siblings.titles.length <= MAX_CHAPTERS
      && value.siblings.titles.every((title: unknown) => typeof title === 'string' && title.length <= 512)))
}

async function render(body: NodeHeader, starts: Map<string, number>, notes: Set<string>, note = false, signal?: AbortSignal) {
  const prefix = note ? 'note-' : 'epub-'
  function localLink(path: string, fragment?: string) {
    const target = starts.get(path)
    if (notes.has(path)) {
      const button = document.createElement('button')
      button.dataset.note = path
      button.setAttribute('aria-haspopup', 'dialog')
      if (fragment) button.dataset.fragment = 'note-' + fragment
      return button
    }
    if (target === undefined) return

    // Keep native keyboard activation. The reader handles the actual jump.
    const link = document.createElement('a')
    link.dataset.chapter = String(target)
    if (fragment) link.dataset.fragment = 'epub-' + fragment
    link.href = '#' + encodeURIComponent(link.dataset.fragment ?? 'epub-' + link.dataset.chapter)
    return link
  }

  function append(parent: ParentNode, node: NodeHeader): ParentNode | undefined {
    const { tag, attrs } = node
    let element: HTMLElement | undefined
    if (tag === 'img') {
      if (!attrs.image) {
        if (attrs.alt) parent.append(attrs.alt)
        return
      }
      const img = document.createElement('img')
      img.alt = attrs.alt ?? ''
      img.dataset.image = attrs.image
      img.decoding = 'async'
      if (attrs.width && attrs.height) {
        img.width = Number(attrs.width)
        img.height = Number(attrs.height)
      }
      element = img
    } else if (tag === 'a' && attrs.external) {
      const button = document.createElement('button')
      button.dataset.external = attrs.external
      button.setAttribute('aria-haspopup', 'dialog')
      button.setAttribute('aria-description', 'Inspect web address')
      element = button
    } else if (tag === 'a' && attrs.path) {
      element = localLink(attrs.path, attrs.fragment)
    } else if (formatting.has(tag)) {
      element = document.createElement(tag)
      if (element instanceof HTMLTableCellElement) {
        if (attrs.colspan) element.colSpan = Number(attrs.colspan)
        if (attrs.rowspan) element.rowSpan = Number(attrs.rowspan)
        if (attrs.scope) element.scope = attrs.scope
        if (attrs.headers) element.headers = note ? attrs.headers.replace(/\bepub-/gu, prefix) : attrs.headers
      }
    }
    // Preserve inbound references even if the destination has a broken link.
    if (!element && (attrs.id || (tag !== 'body' && (attrs.lang || attrs.dir)))) element = document.createElement('span')
    if (element) {
      if (attrs.id) element.id = prefix + attrs.id
      if (attrs.lang) element.lang = attrs.lang
      if (attrs.dir) element.dir = attrs.dir
      if (attrs.title) element.title = attrs.title
      parent.append(element)
    }
    return element ?? parent
  }

  const content = document.createDocumentFragment()
  let root: ParentNode = content
  if (note) {
    const wrapper = document.createElement('div')
    wrapper.lang = body.attrs.lang ?? 'und'
    wrapper.dir = body.attrs.dir ?? 'ltr'
    content.append(wrapper)
    root = wrapper
  }
  const stack = [{ target: root, children: [body] as unknown[], next: 0 }]
  let count = 0
  let images = 0
  let slice = performance.now()
  const deadline = slice + 30_000
  // Validate and render one depth-first pass. Yield on large documents before
  // they can monopolize input, keeping the previous page mounted throughout.
  for (let frame = stack.at(-1); frame; frame = stack.at(-1)) {
    if (frame.next === frame.children.length) {
      stack.pop()
      continue
    }
    if (++count > MAX_XML_NODES * 2 || stack.length > MAX_XML_DEPTH + 1) throw new Error('Chapter too complex.')
    if (count % 512 === 0 && (count === 1024 || performance.now() - slice > 8)) {
      await new Promise(resolve => setTimeout(resolve, 0))
      signal?.throwIfAborted()
      slice = performance.now()
      if (slice > deadline) throw new Error('This chapter took too long to render.')
    }
    const child = frame.children[frame.next++]
    if (typeof child === 'string') {
      frame.target.append(child)
      continue
    }
    if (!isNode(child)) throw new Error('Invalid chapter content.')
    if (child.tag === 'img' && ++images > 2048) throw new Error('Too many illustrations in this chapter.')
    const target = append(frame.target, child)
    if (target && child.children.length) stack.push({ target, children: child.children, next: 0 })
  }
  signal?.throwIfAborted()
  if (!note) await indexChapter(content, signal)
  return content
}

export interface ImportedBook extends Book {
  fingerprint: string
  close: () => void
}

function reader(catalog: Catalog, session: EpubSession): ImportedBook {
  const starts = new Map<string, number>()
  const notes = new Set(catalog.notes)
  const cache = new Map<number, DocumentFragment>()
  for (const [i, chapter] of catalog.chapters.entries()) {
    if (!starts.has(chapter.path)) starts.set(chapter.path, i)
  }

  async function load(index: number, signal?: AbortSignal, fragment?: string) {
    signal?.throwIfAborted()
    const cached = cache.get(index)
    if (cached && !fragment) {
      cache.delete(index)
      cache.set(index, cached)
      return { index, content: cached }
    }
    const result = await session.request(fragment ? { chapter: index, fragment } : { chapter: index }, signal)
    signal?.throwIfAborted()
    if (!isChapter(result)) throw new Error('Folio could not read this chapter.')
    const chapter = catalog.chapters[result.index]
    if (!chapter || chapter.path !== catalog.chapters[index]?.path) throw new Error('Invalid chapter destination.')
    if (result.title) chapter.title = result.title
    if (result.siblings) {
      for (const [offset, title] of result.siblings.titles.entries()) {
        const sibling = catalog.chapters[result.siblings.start + offset]
        if (title && sibling?.path === chapter.path) sibling.title = title
      }
    }
    chapter.lang = result.body.attrs.lang ?? 'und'
    chapter.dir = result.body.attrs.dir ?? 'ltr'
    const content = await render(result.body, starts, notes, false, signal)
    cache.delete(result.index)
    cache.set(result.index, content)
    // Keep the last two source fragments. No image bytes or URLs enter the cache.
    const oldest = cache.keys().next().value
    if (cache.size > 2 && oldest !== undefined) cache.delete(oldest)
    return { index: result.index, content }
  }

  return {
    ...catalog,
    async read(index, signal) { return (await load(index, signal)).content },
    resolve: load,
    async note(path, signal) {
      const result = await session.request({ note: path }, signal)
      signal.throwIfAborted()
      if (!isNode(result)) throw new Error('Folio could not read this note.')
      return render(result, starts, notes, true, signal)
    },
    async image(path, signal) {
      const result = await session.request({ image: path }, signal)
      if (!result || typeof result !== 'object' || !('blob' in result) || !('pixels' in result)) return null
      const { blob, pixels } = result
      return blob instanceof Blob && blob.size <= MAX_IMAGE_BYTES
        && typeof pixels === 'number' && Number.isSafeInteger(pixels) && pixels > 0 && pixels <= 24_000_000
        && /^image\/(?:png|jpeg|webp|avif)$/.test(blob.type) ? { blob, pixels } : null
    },
    close() {
      cache.clear()
      session.close()
    },
  }
}

/** Open only the ZIP index, publication metadata and the opening page. */
export async function parseEpub(file: File, signal?: AbortSignal): Promise<ImportedBook> {
  signal?.throwIfAborted()
  const session = new EpubSession()
  signal?.addEventListener('abort', session.close, { once: true })
  try {
    const catalog = await session.request(file, signal)
    signal?.throwIfAborted()
    if (!isCatalog(catalog)) throw new Error('Folio could not open this book. Try another EPUB.')
    return reader(catalog, session)
  } catch (error) {
    session.close()
    throw error
  } finally {
    signal?.removeEventListener('abort', session.close)
  }
}
