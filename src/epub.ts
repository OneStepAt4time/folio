import EpubWorker from './epub-worker?worker&inline'
import type { XmlNode } from './epub-archive'
import { MAX_XML_DEPTH } from './epub-limits'
import type { ParsedBook } from './epub-worker'

export { MAX_FILE_BYTES, TOO_LARGE_MESSAGE } from './epub-limits'

/** Multiple chapters can share a path when an XHTML file has several TOC entries. */
export interface Chapter {
  title: string
  path: string
  /** Clone before mounting. Appending a DocumentFragment consumes it. */
  content: DocumentFragment
}

export interface Book {
  title: string
  author: string
  cover?: Blob
  chapters: Chapter[]
  /** Archive paths referenced by data-image. The reader owns object URL cleanup. */
  images: Map<string, Blob>
}

const formatting = new Set([
  'p', 'div', 'span', 'br', 'wbr', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'b', 'i', 'strong', 'em', 'u', 's', 'sub', 'sup', 'small', 'cite', 'q',
  'blockquote', 'code', 'pre', 'samp', 'kbd', 'ruby', 'rp', 'rt', 'bdi',
  'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'figure', 'figcaption', 'section', 'aside',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption',
])

function isNode(value: unknown, depth = 0): value is XmlNode {
  return depth <= MAX_XML_DEPTH && !!value && typeof value === 'object'
    && 'tag' in value && typeof value.tag === 'string'
    && 'attrs' in value && !!value.attrs && typeof value.attrs === 'object'
    && Object.values(value.attrs).every(attr => typeof attr === 'string')
    && 'children' in value && Array.isArray(value.children)
    && value.children.every((child: unknown) => typeof child === 'string' || isNode(child, depth + 1))
}

function isBook(value: unknown): value is ParsedBook {
  return !!value && typeof value === 'object'
    && 'title' in value && typeof value.title === 'string'
    && 'author' in value && typeof value.author === 'string'
    && (!('cover' in value) || value.cover instanceof Blob)
    && 'images' in value && value.images instanceof Map
    && Array.from(value.images).every(([path, image]) => typeof path === 'string' && image instanceof Blob)
    && 'chapters' in value && Array.isArray(value.chapters) && value.chapters.length > 0
    && value.chapters.every((chapter: unknown) => !!chapter && typeof chapter === 'object'
      && 'title' in chapter && typeof chapter.title === 'string'
      && 'path' in chapter && typeof chapter.path === 'string'
      && 'body' in chapter && isNode(chapter.body))
}

// A file can span several chapters. The empty fragment targets its first
// chapter, while each named anchor points to the chapter containing it.
function indexAnchors(chapters: ParsedBook['chapters']) {
  const index = new Map<string, Map<string, number>>()
  for (const [i, { path, body }] of chapters.entries()) {
    const anchors = index.get(path) ?? new Map([['', i]])
    function register(node: XmlNode) {
      if (node.attrs.id) anchors.set(node.attrs.id, i)
      for (const child of node.children) if (typeof child !== 'string') register(child)
    }
    register(body)
    index.set(path, anchors)
  }
  return index
}

function render({ chapters, images, ...metadata }: ParsedBook): Book {
  const index = indexAnchors(chapters)

  function localLink(path: string, fragment?: string) {
    const anchors = index.get(path)
    const target = anchors?.get(fragment ?? '') ?? anchors?.get('')
    if (target === undefined) return

    // Keep native keyboard activation. The reader handles the actual jump.
    const link = document.createElement('a')
    link.dataset.chapter = String(target)
    if (fragment) link.dataset.fragment = 'epub-' + fragment
    link.href = '#' + encodeURIComponent(link.dataset.fragment ?? 'epub-' + link.dataset.chapter)
    return link
  }

  function append(parent: ParentNode, node: XmlNode): void {
    const { tag, attrs } = node
    let element: HTMLElement | undefined
    if (tag === 'img') {
      if (!attrs.image || !images.has(attrs.image)) {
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
    const target = element ?? parent
    for (const child of node.children) {
      if (typeof child === 'string') target.append(child)
      else append(target, child)
    }
  }

  return {
    ...metadata, images,
    chapters: chapters.map(({ body, path, title }) => {
      const content = document.createDocumentFragment()
      append(content, body)
      return { title, path, content }
    }),
  }
}

/**
 * Import a local, DRM-free EPUB. Each book gets its own worker, so a timeout
 * or cancellation stops decompression and parsing together. The main thread
 * validates its reply and builds fresh elements from a small set of tags.
 */
export async function parseEpub(file: File, signal?: AbortSignal): Promise<Book> {
  signal?.throwIfAborted()
  const deadline = AbortSignal.timeout(30_000)
  const stop = signal ? AbortSignal.any([signal, deadline]) : deadline
  const worker = new EpubWorker()
  let cancel: (() => void) | undefined
  try {
    const parsed = await new Promise<ParsedBook>((resolve, reject) => {
      cancel = () => reject(signal?.aborted
        ? new DOMException('Import canceled.', 'AbortError')
        : new Error('Opening this book took too long. Try a smaller EPUB.'))
      stop.addEventListener('abort', cancel, { once: true })
      const failure = () => reject(new Error('Folio could not open this book. Try another EPUB.'))
      worker.onerror = failure
      worker.onmessageerror = failure
      worker.onmessage = ({ data }: MessageEvent<unknown>) => {
        if (isBook(data)) resolve(data)
        else if (data && typeof data === 'object' && 'error' in data && typeof data.error === 'string') {
          reject(new Error(data.error))
        } else failure()
      }
      worker.postMessage(file)
    })
    return render(parsed)
  } finally {
    if (cancel) stop.removeEventListener('abort', cancel)
    worker.terminate()
  }
}
