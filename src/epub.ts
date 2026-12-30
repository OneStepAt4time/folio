import { EpubSession } from './epub-session'
import type { XmlNode } from './epub-archive'
import { MAX_CHAPTERS, MAX_IMAGE_BYTES, MAX_XML_DEPTH, MAX_XML_NODES } from './epub-limits'
import type { Catalog, ChapterData } from './epub-worker'

export interface Illustration { blob: Blob; pixels: number }

export interface Book {
  title: string
  author: string
  cover?: Blob
  chapters: { title: string; path: string }[]
  /** Clone before mounting. Appending a DocumentFragment consumes it. */
  read(index: number, signal?: AbortSignal): Promise<DocumentFragment>
  /** A note may point into a later section of a shared XHTML file. */
  resolve?(index: number, signal: AbortSignal, fragment: string): Promise<{ index: number; content: DocumentFragment }>
  image?(path: string, signal: AbortSignal): Promise<Illustration | null>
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
    && 'title' in value && typeof value.title === 'string'
    && 'author' in value && typeof value.author === 'string'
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
}

async function render(body: NodeHeader, starts: Map<string, number>, signal?: AbortSignal) {
  function localLink(path: string, fragment?: string) {
    const target = starts.get(path)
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
      element = img
    } else if (tag === 'a' && attrs.path) {
      element = localLink(attrs.path, attrs.fragment)
    } else if (formatting.has(tag)) {
      element = document.createElement(tag)
    }
    // Preserve inbound references even if the destination has a broken link.
    if (!element && attrs.id) element = document.createElement('span')
    if (element) {
      if (attrs.id) element.id = 'epub-' + attrs.id
      parent.append(element)
    }
    return element ?? parent
  }

  const content = document.createDocumentFragment()
  const stack = [{ target: content as ParentNode, children: [body] as unknown[], next: 0 }]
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
  return content
}

export interface ImportedBook extends Book {
  fingerprint: string
  close: () => void
}

function reader(catalog: Catalog, session: EpubSession): ImportedBook {
  const starts = new Map<string, number>()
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
    if (!isChapter(result)) throw new Error('Folio could not read this chapter.')
    const chapter = catalog.chapters[result.index]
    if (!chapter || chapter.path !== catalog.chapters[index]?.path) throw new Error('Invalid chapter destination.')
    if (result.title) chapter.title = result.title
    const content = await render(result.body, starts, signal)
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
    if (!isCatalog(catalog)) throw new Error('Folio could not open this book. Try another EPUB.')
    return reader(catalog, session)
  } catch (error) {
    session.close()
    throw error
  } finally {
    signal?.removeEventListener('abort', session.close)
  }
}
