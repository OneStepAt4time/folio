import {
  BookError, INVALID_EPUB, PROTECTED_EPUB, invalid, readArchive, resolveRef,
  type Archive, type XmlNode,
} from './epub-archive'

/** Data sent to the main thread. All file references are archive-relative keys. */
export interface ParsedBook {
  title: string
  author: string
  cover?: Blob
  images: Map<string, Blob>
  chapters: { title: string; path: string; body: XmlNode }[]
}

function* elements(node: XmlNode, tag: string): Generator<XmlNode, undefined> {
  for (const child of node.children) {
    if (typeof child === 'string') continue
    if (child.tag === tag) yield child
    yield* elements(child, tag)
  }
}

function first(node: XmlNode, tag: string): XmlNode | undefined {
  return elements(node, tag).next().value
}

function text(node?: XmlNode): string {
  return node?.children.map(child => typeof child === 'string' ? child : text(child)).join('') ?? ''
}

function label(node?: XmlNode) {
  return text(node).replace(/[\u200b\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .trim().replace(/\s+/gu, ' ').slice(0, 512)
}

function hasToken(list: string | undefined, token: string) {
  return list?.split(/\s+/u).includes(token)
}

// The spine controls reading order. Use the EPUB 3 navigation document or
// EPUB 2 NCX for labels. Either can omit front matter and notes.
async function navigation(archive: Archive, nav?: string, ncx?: string) {
  const titles = new Map<string, Map<string, string>>()
  const remember = (path: string, href: string | undefined, title: string) => {
    const ref = resolveRef(path, href)
    if (!title || !ref) return
    const anchors = titles.get(ref.path) ?? new Map<string, string>()
    if (!anchors.has(ref.fragment)) anchors.set(ref.fragment, title)
    titles.set(ref.path, anchors)
  }
  if (nav && archive.has(nav)) {
    const doc = await archive.document(nav)
    const menus = Array.from(elements(doc, 'nav'))
    const toc = menus.find(m => hasToken(m.attrs['epub:type'], 'toc')) ?? menus[0]
    if (toc) {
      for (const a of elements(toc, 'a')) remember(nav, a.attrs.href, label(a))
    }
  }
  if (!titles.size && ncx && archive.has(ncx)) {
    const doc = await archive.document(ncx)
    for (const point of elements(doc, 'navpoint')) {
      remember(ncx, first(point, 'content')?.attrs.src, label(first(point, 'navlabel')))
    }
  }
  return titles
}

// Only direct children of the XHTML body can start a new chapter. Nested
// anchors still work as link targets without splitting their parent element.
function sections(body: XmlNode, titles?: Map<string, string>) {
  const firstAnchor = titles?.entries().next().value
  let title = firstAnchor?.[1]
  if (!titles || titles.size < 2) return [{ body, title }]
  const parts = []
  let start = 0
  function section(end: number) {
    const children = body.children.slice(start, end)
    const attrs = start === 0 ? body.attrs : {}
    return { title, body: { tag: 'body', attrs, children } }
  }
  for (const [i, child] of body.children.entries()) {
    if (typeof child === 'string') continue
    const id = child.attrs.id
    if (!id || id === firstAnchor?.[0]) continue
    const next = titles.get(id)
    if (!next) continue
    const previous = section(i)
    if (previous.body.children.some(node => typeof node !== 'string' || node.trim())) {
      parts.push(previous)
      start = i
    }
    title = next
  }
  parts.push(section(body.children.length))
  return parts
}

const omit = new Set(['script', 'style', 'iframe', 'object', 'embed', 'template', 'noscript',
  'input', 'textarea', 'button', 'select', 'source', 'audio', 'video', 'canvas', 'title', 'desc'])
const imageTypes = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif'])

// Emit a data tree. No source attribute, style or URL is copied wholesale.
// In particular, SVG wrappers contribute their raster <image> only.
function content(node: XmlNode, path: string, pictures: Set<string>): XmlNode {
  const source = node.attrs
  const attrs: Record<string, string> = {}
  const children: XmlNode['children'] = []
  const tag = node.tag === 'image' ? 'img' : node.tag
  const id = source.id ?? source['xml:id'] ?? (tag === 'a' ? source.name : undefined)
  if (id && id.length <= 2048) attrs.id = id
  if (tag === 'img') {
    const ref = resolveRef(path, source.src ?? source['xlink:href'] ?? source.href)
    if (ref) {
      attrs.image = ref.path
      pictures.add(ref.path)
    }
    attrs.alt = source.alt?.slice(0, 1024) ?? ''
  } else if (tag === 'a') {
    const ref = resolveRef(path, source.href)
    if (ref) {
      attrs.path = ref.path
      attrs.fragment = ref.fragment
    }
  }
  for (const child of node.children) {
    if (typeof child === 'string') children.push(child)
    else if (!omit.has(child.tag) && child.attrs.hidden === undefined) {
      children.push(content(child, path, pictures))
    }
  }
  return { tag, attrs, children }
}

function readManifest(opf: string, manifest: XmlNode, metadata: XmlNode) {
  const items = new Map<string, string>()
  const imageMime = new Map<string, string>()
  const docs = new Set<string>()
  let cover: string | undefined
  let nav: string | undefined
  let ncx: string | undefined
  for (const { attrs } of elements(manifest, 'item')) {
    const path = resolveRef(opf, attrs.href)?.path
    if (!path || !attrs.id) continue
    if (items.has(attrs.id)) invalid()
    items.set(attrs.id, path)
    const mime = attrs['media-type']?.toLowerCase()
    if (hasToken(attrs.properties, 'nav')) nav = path
    if (mime === 'application/x-dtbncx+xml') ncx = path
    if (mime === 'application/xhtml+xml' || mime === 'text/html') docs.add(path)
    if (mime && imageTypes.has(mime)) {
      imageMime.set(path, mime)
      if (hasToken(attrs.properties, 'cover-image')) cover = path
    }
  }
  if (!cover) {
    const meta = Array.from(elements(metadata, 'meta')).find(m => m.attrs.name === 'cover')
    const image = items.get(meta?.attrs.content ?? 'cover')
    if (image && imageMime.has(image)) cover = image
  }
  return { items, docs, imageMime, cover, nav, ncx }
}

// Publishers may obfuscate embedded fonts even when the text is readable.
// Reject encrypted reading documents while ignoring fonts we never load.
async function checkEncryption(archive: Archive, docs: Set<string>) {
  if (!archive.has('META-INF/encryption.xml')) return
  const encryption = await archive.document('META-INF/encryption.xml')
  for (const { attrs } of elements(encryption, 'cipherreference')) {
    const path = resolveRef('', attrs.URI)?.path
    if (path && docs.has(path)) throw new BookError(PROTECTED_EPUB)
  }
}

async function parse(archive: Archive): Promise<ParsedBook> {
  const container = await archive.document('META-INF/container.xml')
  const root = first(container, 'rootfile')?.attrs['full-path']
  const opf = resolveRef('', root)?.path
  if (!opf) invalid()
  const pkg = await archive.document(opf)
  const metadata = first(pkg, 'metadata')
  const manifest = first(pkg, 'manifest')
  const spine = first(pkg, 'spine')
  if (!metadata || !manifest || !spine) invalid()
  const title = label(first(metadata, 'title')) || 'Untitled'
  const author = label(first(metadata, 'creator')) || 'Unknown author'
  const { items, docs, imageMime, cover, nav, ncx } = readManifest(opf, manifest, metadata)
  await checkEncryption(archive, docs)
  const titles = await navigation(archive, nav, ncx)
  const pictures = new Set<string>()
  const chapters: ParsedBook['chapters'] = []
  const seen = new Set<string>()
  let firstPageCover: string | undefined
  for (const { attrs } of elements(spine, 'itemref')) {
    const path = items.get(attrs.idref ?? '')
    if (!path || path === nav || !docs.has(path) || seen.has(path)) continue
    seen.add(path)
    const doc = await archive.document(path)
    const body = content(first(doc, 'body') ?? invalid(), path, pictures)
    if (!text(body).trim()) {
      // Missing illustrations must not hide a later image on the same page.
      const local = Array.from(elements(body, 'img'), img => img.attrs.image)
        .filter(image => image && imageMime.has(image) && archive.has(image))
      if (!local.length) continue
      const image = local[0]
      if (!chapters.length && local.length === 1 && image && (cover === image || (!cover && /cover/i.test(path)))) {
        firstPageCover = image
      }
    }
    const fallback = label(first(doc, 'title'))
    for (const part of sections(body, titles.get(path))) {
      if (chapters.length >= 8192) throw new BookError('Too many chapters. Choose an EPUB with up to 8,192 chapters.')
      const heading = first(part.body, 'h1') ?? first(part.body, 'h2') ?? first(part.body, 'h3')
      const name = part.title || label(heading) || fallback || `Chapter ${chapters.length + 1}`
      chapters.push({ path, title: name, body: part.body })
    }
  }
  if (!chapters.length) throw new BookError('No readable chapters found. Choose a reflowable EPUB.')
  if (cover) pictures.add(cover)
  const images = new Map<string, Blob>()
  for (const path of pictures) {
    const mime = imageMime.get(path)
    if (!mime) continue
    const blob = await archive.image(path, mime)
    if (blob) images.set(path, blob)
  }
  const book: ParsedBook = { title, author, chapters, images }
  const coverPath = cover ?? firstPageCover
  const coverImage = coverPath && images.get(coverPath)
  if (coverImage) {
    book.cover = coverImage
    if (firstPageCover && chapters.length > 1) chapters.shift()
  }
  return book
}

self.onmessage = ({ data }: MessageEvent<unknown>) => {
  if (!(data instanceof File)) {
    postMessage({ error: 'Choose an EPUB file.' })
    return
  }
  readArchive(data, parse).then(book => postMessage(book)).catch((error: unknown) => {
    postMessage({ error: error instanceof BookError ? error.message : INVALID_EPUB })
  })
}
