import { MAX_CHAPTERS, MAX_CREATORS, MAX_LABEL, MAX_XML_NODES } from './epub-limits'
import { rasterize } from './epub-vector'
import {
  BookError, LimitError, INVALID_EPUB, PROTECTED_EPUB, invalid, openArchive, resolveRef,
  type Archive, type XmlNode,
} from './epub-archive'

/** Data sent to the main thread. All file references are archive-relative keys. */
export interface PublicationMetadata {
  title: string
  author: string
  language?: string
  creators?: string[]
  subtitle?: string
  identifier?: string
  series?: string
  sequence?: number
  edition?: string
  legacyCompatible?: boolean
}

export interface Catalog extends PublicationMetadata {
  fingerprint: string
  warnings: string[]
  notes: string[]
  cover?: Blob
  chapters: { title: string; path: string; lang?: string; dir?: string }[]
}

export interface ChapterData {
  index: number
  title: string
  body: XmlNode
  siblings?: { start: number; titles: string[] }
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

function* strings(node: XmlNode): Generator<string> {
  const stack = [node.children.values()]
  while (stack.length) {
    const child = stack.at(-1)?.next().value
    if (child === undefined) stack.pop()
    else if (typeof child === 'string') yield child
    else stack.push(child.children.values())
  }
}

function hasText(node: XmlNode) {
  for (const text of strings(node)) if (/\S/u.test(text)) return true
  return false
}

function label(node?: XmlNode | string) {
  let value = ''
  let space = false
  let remaining = 8192
  if (!node) return value
  for (const text of typeof node === 'string' ? [node] : strings(node)) {
    for (const char of text) {
      if (--remaining < 0) return value
      if (/[\u200b\u202a-\u202e\u2066-\u2069\ufeff]/u.test(char)) continue
      if (/\s/u.test(char)) {
        space = value.length > 0
        continue
      }
      if (value.length + Number(space) + char.length > MAX_LABEL) return value
      value += space ? ' ' + char : char
      space = false
    }
  }
  return value
}

function hasToken(list: string | undefined, token: string) {
  return list?.split(/\s+/u).includes(token)
}

// The spine controls reading order. Use the EPUB 3 navigation document or
// EPUB 2 NCX for labels. Either can omit front matter and notes.
async function navigation(archive: Archive, warnings: Set<string>, nav?: string, ncx?: string) {
  async function optional(path: string) {
    try {
      return await archive.document(path, 'navigation')
    } catch (error) {
      warnings.add(error instanceof LimitError ? 'Navigation exceeds reader limits.' : 'Book navigation is unavailable.')
      return undefined
    }
  }
  const titles = new Map<string, Map<string, string>>()
  const remember = (path: string, href: string | undefined, title: string) => {
    const ref = resolveRef(path, href)
    if (!title || !ref) return
    const anchors = titles.get(ref.path) ?? new Map<string, string>()
    if (!anchors.has(ref.fragment)) anchors.set(ref.fragment, title)
    titles.set(ref.path, anchors)
  }
  const menu = nav && await optional(nav)
  if (nav && menu) {
    const menus = Array.from(elements(menu, 'nav'))
    const toc = menus.find(m => hasToken(m.attrs['epub:type'], 'toc')) ?? menus[0]
    if (toc) {
      for (const a of elements(toc, 'a')) remember(nav, a.attrs.href, label(a))
    }
  }
  const doc = !titles.size && ncx && await optional(ncx)
  if (ncx && doc) {
    for (const point of elements(doc, 'navpoint')) {
      remember(ncx, first(point, 'content')?.attrs.src, label(first(point, 'navlabel')))
    }
  }
  return titles
}

// A publisher can put multiple TOC entries inside a single XHTML wrapper.
// At a boundary, carry only the formatting ancestors into the new part.
// Each text node belongs to a single part, even for nested headings.
function sections(body: XmlNode, titles?: Map<string, string>) {
  const title = titles?.values().next().value
  if (!titles || titles.size < 2) return [{ body, title }]
  // Keep the chapter count stable without eagerly reading later documents.
  // An unlabelled preface belongs with the first named section. A whole-file
  // navigation entry, when present, gives the preface its own section.
  const parts = Array.from(titles.keys(), (): { title: string; body: XmlNode } => {
    const attrs = { ...body.attrs }
    delete attrs.id
    return { title: '', body: { tag: 'body', attrs, children: [] } }
  })
  const pending = new Map(titles)
  const opening = parts[0]
  if (!opening) invalid()
  opening.body.attrs = body.attrs
  opening.title = pending.get('') ?? pending.get(body.attrs.id ?? '') ?? ''
  pending.delete('')
  if (body.attrs.id) pending.delete(body.attrs.id)
  let index = opening.title ? 1 : 0
  let stack = [opening.body]
  let copies = 0
  function visit(parent: XmlNode) {
    for (const child of parent.children) {
      if (typeof child === 'string') {
        stack.at(-1)?.children.push(child)
        continue
      }
      const id = child.attrs.id
      const name = id ? pending.get(id) : undefined
      if (id && name) {
        pending.delete(id)
        const part = parts[index++]
        if (!part) invalid()
        part.title = name
        if (part !== opening) {
          const ancestors = stack.slice(1)
          stack = [part.body]
          for (const node of ancestors) {
            if (++copies > MAX_XML_NODES) invalid()
            const attrs = { ...node.attrs }
            delete attrs.id
            const wrapper: XmlNode = { tag: node.tag, attrs, children: [] }
            stack.at(-1)?.children.push(wrapper)
            stack.push(wrapper)
          }
        }
      }
      const element: XmlNode = { tag: child.tag, attrs: child.attrs, children: [] }
      stack.at(-1)?.children.push(element)
      stack.push(element)
      visit(child)
      stack.pop()
    }
  }
  visit(body)
  return parts
}

const omit = new Set(['script', 'style', 'iframe', 'object', 'embed', 'template', 'noscript',
  'input', 'textarea', 'button', 'select', 'source', 'audio', 'video', 'canvas', 'title', 'desc',
  'map', 'area', 'dialog', 'math', 'annotation', 'metadata', 'defs', 'symbol', 'foreignobject', 'foreign'])
const vectorMime = 'image/svg+xml'
const maxInlineVectors = 512
const imageTypes = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', vectorMime])

function language(tag?: string) {
  if (!tag || tag.length > 64) return
  try {
    return Intl.getCanonicalLocales(tag)[0]
  } catch {
    return undefined
  }
}

function languageAttributes(source: XmlNode['attrs'], target: XmlNode['attrs']) {
  const lang = language(source['xml:lang'] ?? source.lang)
  const dir = source.dir?.toLowerCase()
  if (lang) target.lang = lang
  if (dir === 'ltr' || dir === 'rtl' || dir === 'auto') target.dir = dir
}

function describe(pkg: XmlNode, metadata: XmlNode): PublicationMetadata {
  const refinements = new Map<string, Map<string, string>>()
  const series: XmlNode[] = []
  let calibreSeries: string | undefined
  let calibreIndex: string | undefined
  for (const meta of elements(metadata, 'meta')) {
    const { name, content, property, refines } = meta.attrs
    if (name === 'calibre:series') calibreSeries = label(content)
    if (name === 'calibre:series_index') calibreIndex = content
    if (property === 'belongs-to-collection') series.push(meta)
    if (!property || !refines?.startsWith('#')) continue
    const key = refines.slice(1)
    const properties = refinements.get(key) ?? new Map<string, string>()
    properties.set(property, label(meta))
    refinements.set(key, properties)
  }
  const get = (node: XmlNode, property: string) => refinements.get(node.attrs.id ?? '')?.get(property)
  const titles = Array.from(elements(metadata, 'title'))
  const main = titles.find(title => get(title, 'title-type') === 'main')
  const subtitle = titles.find(title => get(title, 'title-type') === 'subtitle')
  const creators: string[] = []
  for (const node of elements(metadata, 'creator')) {
    const creator = label(node)
    if (creator) creators.push(creator)
    if (creators.length === MAX_CREATORS) break
  }
  const result: PublicationMetadata = {
    title: label(main ?? titles.find(title => title !== subtitle) ?? titles[0]) || 'Untitled',
    author: creators.join(', ').slice(0, MAX_LABEL).replace(/[\uD800-\uDBFF]$/u, '') || 'Unknown author',
    creators,
  }
  if (subtitle && titles.length > 1) result.subtitle = label(subtitle)
  const lang = language(label(first(metadata, 'language')))
  if (lang) result.language = lang
  const uid = first(pkg, 'package')?.attrs['unique-identifier']
  const ids = Array.from(elements(metadata, 'identifier'))
  const identifier = label(ids.find(id => uid && id.attrs.id === uid) ?? ids[0])
  if (identifier) result.identifier = identifier
  const collection = series.find(series => get(series, 'collection-type') === 'series')
    ?? series.find(series => !get(series, 'collection-type'))
  const name = label(collection) || calibreSeries
  if (name) {
    result.series = name
    const raw = collection ? get(collection, 'group-position') : calibreIndex
    if (raw && /^\d{1,8}(?:\.\d{1,8})?$/u.test(raw)) result.sequence = Number(raw)
  }
  return result
}

function bounded(value: string | undefined, max: number) {
  return value && /^\d{1,5}$/u.test(value) && Number(value) > 0 && Number(value) <= max
}

function webAddress(href?: string) {
  if (!href || href.length > 4096 || !/^https?:\/\//iu.test(href) || /[\\\p{Cc}\p{Cf}]/u.test(href)) return
  try {
    const url = new URL(href)
    if (url.username || url.password || url.href.length > 4096) return
    return url.href
  } catch {
    return undefined
  }
}

function vectorTitle(node: XmlNode) {
  for (const tag of ['title', 'desc']) {
    const child = node.children.find(item => typeof item !== 'string' && item.tag === tag)
    if (child && typeof child !== 'string') return label(child)
  }
  return ''
}

const spacing = new Set([
  'br', 'p', 'div', 'section', 'span', 'b', 'i', 'strong', 'em', 'u', 's', 'sub', 'sup', 'small',
])

// Count plain spacing bottom-up. A single text unit, anchor, label or semantic
// child protects its ancestors. Compact in place without rescanning subtrees.
function compactSpacing(node: XmlNode): number {
  const { children } = node
  let plain = spacing.has(node.tag) && !Object.keys(node.attrs).length
  let write = 0
  let siblings = 0
  let size = 0
  let keep = 0
  for (const child of children) {
    const count = typeof child === 'string' ? 0 : compactSpacing(child)
    if (count) {
      size += count
      // Allow 64 ordinary <p><br/></p> spacers. Keep up to four from a
      // longer run, provided those four fit the same total node budget.
      siblings++
      if (siblings <= 4 && size <= 128) keep = write + 1
      if (siblings > 64 || size > 128) {
        write = keep
        continue
      }
    } else {
      plain = false
      size = 0
      siblings = 0
      keep = write + 1
    }
    children[write++] = child
  }
  children.length = write
  return plain ? size + 1 : 0
}

// Retain only validated semantics. Details are always expanded, so hidden
// descendants cannot be indexed without being readable on the page.
function content(node: XmlNode, path: string, localImage: (key: string) => boolean,
  vectors: Map<XmlNode, string>, graphic = false): XmlNode {
  const source = node.attrs
  const attrs: Record<string, string> = {}
  const children: XmlNode['children'] = []
  const tag = node.tag === 'image' ? 'img'
    : node.tag === 'details' ? 'section' : node.tag === 'summary' ? 'strong' : node.tag
  languageAttributes(source, attrs)
  if (source.title) attrs.title = source.title.slice(0, 512)
  const id = source.id ?? source['xml:id'] ?? (tag === 'a' ? source.name : undefined)
  if (id && id.length <= 2048) attrs.id = id
  const drawing = vectors.get(node)
  // Raster-only SVG wrappers keep their existing local image path. Inline
  // shapes use an opaque key. The main thread receives no vector markup.
  if (drawing && !first(node, 'image')) {
    attrs.image = drawing
    attrs.alt = source['aria-label']?.slice(0, 512) || vectorTitle(node)
    return { tag: 'img', attrs, children }
  }
  if (tag === 'th' || tag === 'td') {
    for (const name of ['colspan', 'rowspan']) {
      const value = source[name]
      if (value && bounded(value, 100)) attrs[name] = value
    }
    if (tag === 'th' && source.scope && /^(?:row|col|rowgroup|colgroup)$/u.test(source.scope)) attrs.scope = source.scope
    if (source.headers && source.headers.length <= 2048) {
      const ids = source.headers.trim().split(/\s+/u)
      if (ids.length <= 64 && ids[0]) attrs.headers = ids.map(id => 'epub-' + id).join(' ')
    }
  } else if (tag === 'img') {
    const ref = resolveRef(path, source.src ?? source['xlink:href'] ?? source.href)
    if (ref && localImage(ref.path)) attrs.image = ref.path
    attrs.alt = source.alt?.slice(0, 1024) ?? ''
    if (source.width && source.height && bounded(source.width, 16_384) && bounded(source.height, 16_384)
      && Number(source.width) * Number(source.height) <= 24_000_000) {
      attrs.width = source.width
      attrs.height = source.height
    }
  } else if (tag === 'a') {
    const ref = resolveRef(path, source.href)
    if (ref) {
      attrs.path = ref.path
      attrs.fragment = ref.fragment
    } else {
      const external = webAddress(source.href)
      if (external) attrs.external = external
    }
  }
  const inSvg = graphic || tag === 'svg'
  for (const child of node.children) {
    if (typeof child === 'string') {
      if (!inSvg) children.push(child)
    } else if (!omit.has(child.tag) && child.attrs.hidden === undefined && child.attrs['aria-hidden'] !== 'true') {
      if (inSvg && !['image', 'g', 'svg'].includes(child.tag)) continue
      children.push(content(child, path, localImage, vectors, inSvg))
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
    const mime = attrs['media-type']?.split(';', 1)[0]?.trim().toLowerCase()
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
async function checkEncryption(archive: Archive, docs: Set<string>, items: Map<string, string>, spine: XmlNode) {
  if (!archive.has('META-INF/encryption.xml')) return
  const reading = new Set(docs)
  for (const { attrs } of elements(spine, 'itemref')) {
    const path = items.get(attrs.idref ?? '')
    if (path) reading.add(path)
  }
  const encryption = await archive.document('META-INF/encryption.xml', 'control').catch(() => {
    throw new BookError('Folio could not verify this book’s protection. Choose a DRM-free EPUB.')
  })
  for (const { attrs } of elements(encryption, 'cipherreference')) {
    const path = resolveRef('', attrs.URI, true)?.path
    if (!path || reading.has(path)) throw new BookError(PROTECTED_EPUB)
  }
}

type DocumentParts = ReturnType<typeof sections>
interface SpineItem {
  path: string
  start: number
  titles: Map<string, string> | undefined
}

/** Downsample large artwork before the main thread and shelf see it. */
async function picture(archive: Archive, path: string, mime: string, maxSide: number, inline?: XmlNode) {
  let vector = inline
  if (!vector && mime === vectorMime) {
    const doc = await archive.document(path, 'vector')
    vector = doc.children.find(child => typeof child !== 'string')
    if (!vector || vector.tag !== 'svg') return null
  }
  const source = vector ? await rasterize(vector, maxSide) : await archive.image(path, mime)
  if (!source) return null
  const { blob, width, height } = source
  const scale = Math.min(1, maxSide / Math.max(width, height))
  const original = source.freeze ? null : { blob, pixels: width * height }
  if ((scale === 1 && !source.freeze) || typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') return original

  const w = Math.max(1, Math.round(width * scale))
  const h = Math.max(1, Math.round(height * scale))
  const canvas = new OffscreenCanvas(w, h)
  const context = canvas.getContext('2d')
  if (!context) return original
  const bitmap = await createImageBitmap(blob, { resizeWidth: w, resizeHeight: h })
  try {
    context.drawImage(bitmap, 0, 0, w, h)
    const resized = await canvas.convertToBlob({ type: 'image/webp', quality: 0.88 })
    return { blob: resized, pixels: w * h }
  } finally {
    bitmap.close()
  }
}

async function publication(archive: Archive) {
  const warnings = new Set<string>()
  if (archive.skipped) warnings.add('Some archive entries were ignored.')
  const container = await archive.document('META-INF/container.xml', 'control')
  const root = first(container, 'rootfile')?.attrs['full-path']
  const opf = resolveRef('', root)?.path
  if (!opf) invalid()
  const reserved = new Set(['mimetype', 'META-INF/container.xml', 'META-INF/encryption.xml'])
  const conflict = 'This EPUB assigns conflicting roles to the same file. Choose another copy.'
  if (reserved.has(opf)) throw new BookError(conflict)
  reserved.add(opf)
  const pkg = await archive.document(opf, 'package')
  const metadata = first(pkg, 'metadata')
  const manifest = first(pkg, 'manifest')
  const spine = first(pkg, 'spine')
  if (!metadata || !manifest || !spine) invalid()
  const { items, docs, imageMime, cover, nav, ncx } = readManifest(opf, manifest, metadata)
  for (const path of items.values()) {
    if (reserved.has(path) || (docs.has(path) && imageMime.has(path))) throw new BookError(conflict)
  }
  const description = describe(pkg, metadata)
  const defaults: XmlNode['attrs'] = { lang: description.language ?? 'und' }
  languageAttributes(first(pkg, 'package')?.attrs ?? {}, defaults)
  await checkEncryption(archive, docs, items, spine)
  const titles = await navigation(archive, warnings, nav, ncx)
  const chapters: Catalog['chapters'] = []
  const sources: SpineItem[] = []
  const seen = new Set<string>()
  const notes = new Set<string>()
  let missing = 0
  let legacyCompatible = true
  const localImage = (key: string) => {
    if (archive.hasImage(key, imageMime.get(key) === vectorMime) && imageMime.has(key)) return true
    warnings.add('Some illustrations are unavailable.')
    return false
  }

  // XHTML files are the random-access unit in an EPUB. Keep a split document
  // only until another file is requested, even during a book-wide search.
  let previous: { path: string; parts: DocumentParts } | undefined
  let inline: { path: string; drawings: XmlNode[] } | undefined
  function collectVectors(body: XmlNode) {
    const drawings: XmlNode[] = []
    for (const vector of elements(body, 'svg')) {
      if (drawings.length >= maxInlineVectors) {
        warnings.add('Some illustrations are unavailable.')
        break
      }
      drawings.push(vector)
    }
    return drawings
  }
  async function load(item: SpineItem): Promise<DocumentParts> {
    if (previous?.path === item.path) return previous.parts
    previous = undefined
    inline = undefined
    if (imageMime.get(item.path) === vectorMime) {
      const doc = await archive.document(item.path, 'vector')
      const vector = doc.children.find(child => typeof child !== 'string')
      if (!vector || vector.tag !== 'svg') invalid()
      const attrs = { ...defaults }
      languageAttributes(vector.attrs, attrs)
      const title = vectorTitle(vector)
      const image = { tag: 'img', attrs: { image: item.path, alt: title }, children: [] }
      return [{ body: { tag: 'body', attrs, children: [image] }, title }]
    }
    const doc = await archive.document(item.path)
    const raw = first(doc, 'body') ?? invalid()
    if (raw.attrs.hidden !== undefined || raw.attrs['aria-hidden'] === 'true') invalid()
    const drawings = collectVectors(raw)
    if (drawings.length) inline = { path: item.path, drawings }
    const keys = new Map(drawings.map((node, i) => [node, `inline:${i}:${item.path}`]))
    const body = content(raw, item.path, localImage, keys)
    compactSpacing(body)
    const inherited = { ...defaults }
    languageAttributes(first(doc, 'html')?.attrs ?? {}, inherited)
    body.attrs = { ...inherited, ...body.attrs }
    const parts = sections(body, item.titles)
    const fallback = label(first(doc, 'title'))
    for (const part of parts) {
      if (!part.title) {
        const heading = first(part.body, 'h1') ?? first(part.body, 'h2') ?? first(part.body, 'h3')
        part.title = label(heading) || fallback
      }
    }
    if (parts.length > 1 || !chapters.length) previous = { path: item.path, parts }
    return parts
  }

  let coverPath = cover
  let openingIsCover = false
  for (const { attrs } of elements(spine, 'itemref')) {
    const path = items.get(attrs.idref ?? '')
    if (path && path === nav) continue
    const vector = path && imageMime.get(path) === vectorMime
    if (!path || (!docs.has(path) && !vector) || !archive.has(path) || (vector && !localImage(path))) {
      missing++
      legacyCompatible = false
      continue
    }
    if (attrs.linear?.trim().toLowerCase() === 'no') {
      notes.add(path)
      legacyCompatible = false
      continue
    }
    if (seen.has(path) || vector) legacyCompatible = false
    seen.add(path)
    const item = { path, start: chapters.length, titles: vector ? undefined : titles.get(path) }
    let names = Array.from(item.titles?.values() ?? [])
    if (names.length > 1) legacyCompatible = false
    // Inspect only the opening page to recognize an image-only cover or
    // empty front matter. Later documents are left compressed in the file.
    if (!chapters.length) {
      const parts = await load(item)
      const opening = parts[0]
      if (!opening) invalid()
      if (parts.length === 1 && !hasText(opening.body)) {
        const local = Array.from(elements(opening.body, 'img'), img => img.attrs.image).filter(Boolean)
        if (!local.length) continue
        if (local.length === 1 && local[0] && (cover === local[0] || (!cover && /cover/i.test(path)))) {
          coverPath = local[0]
          openingIsCover = true
        }
      }
      names = parts.map(part => part.title ?? '')
    } else if (names.length > 1) {
      // The order of nested anchors can differ from the TOC order. Use
      // neutral placeholders until that document is actually requested.
      names.fill('')
    }
    if (!names.length) names.push('')
    for (const name of names) {
      if (chapters.length >= MAX_CHAPTERS) throw new BookError('Too many chapters. Choose an EPUB with up to 8,192 chapters.')
      chapters.push({ path, title: name || `Chapter ${chapters.length + 1}` })
      sources.push(item)
    }
  }
  if (!chapters.length) throw new BookError('No readable chapters found. Choose a reflowable EPUB.')

  if (missing) warnings.add(missing === 1 ? '1 reading order entry is missing or unsupported.'
    : `${missing} reading order entries are missing or unsupported.`)
  for (const path of seen) notes.delete(path)
  const catalog: Catalog = {
    ...description,
    fingerprint: archive.fingerprint,
    warnings: Array.from(warnings),
    notes: Array.from(notes),
    legacyCompatible,
    chapters,
  }
  const coverMime = coverPath && imageMime.get(coverPath)
  if (catalog.identifier && !warnings.size) {
    const edition = await archive.edition(catalog.identifier, Array.from(new Set(sources), item => item.path))
    if (edition) catalog.edition = edition
  }
  if (coverPath && coverMime) {
    // A damaged cover should not prevent reading the text.
    const thumbnail = await picture(archive, coverPath, coverMime, 320).catch(() => null)
    if (!thumbnail) catalog.warnings.push('The cover is unavailable.')
    else {
      catalog.cover = thumbnail.blob
      // Keep reading positions compatible with editions that use the first
      // spine document solely to display their catalog cover.
      if (openingIsCover && sources.length > 1) {
        chapters.shift()
        sources.shift()
        for (const item of new Set(sources)) item.start--
        previous = undefined
      }
    }
  }

  async function chapter(index: number, fragment?: string): Promise<ChapterData> {
    const item = sources[index]
    if (!item) invalid()
    const parts = await load(item)
    if (parts.length === 1) previous = undefined
    let at = index - item.start
    if (fragment && parts.length > 1) {
      const target = parts.findIndex(part => containsId(part.body, fragment))
      if (target !== -1) at = target
    }
    const part = parts[at]
    if (!part?.body.children.length) throw new BookError('This chapter is missing. Choose another chapter from Contents.')
    const result: ChapterData = { index: item.start + at, title: part.title ?? '', body: part.body }
    if (parts.length > 1) {
      result.siblings = { start: item.start, titles: parts.map(part => part.title ?? '') }
    }
    return result
  }

  async function note(path: string) {
    if (!notes.has(path)) invalid()
    const parts = await load({ path, start: 0, titles: undefined })
    return parts[0]?.body ?? invalid()
  }

  async function image(path: string) {
    // At most one chapter's inline diagrams are retained. Reread from
    // the archive if an older cached fragment comes back into view.
    const match = /^inline:(\d{1,6}):(.+)$/u.exec(path)
    const sourcePath = match?.[2]
    if (sourcePath && docs.has(sourcePath) && Number(match[1]) < maxInlineVectors) {
      if (inline?.path !== sourcePath) {
        const doc = await archive.document(sourcePath)
        const raw = first(doc, 'body') ?? invalid()
        inline = { path: sourcePath, drawings: collectVectors(raw) }
      }
      const drawing = inline.drawings[Number(match[1])]
      if (!drawing) invalid()
      return picture(archive, sourcePath, vectorMime, 1920, drawing)
    }
    const mime = imageMime.get(path)
    if (!mime) invalid()
    return picture(archive, path, mime, 1920)
  }
  return { catalog, chapter, image, note }
}

function containsId(node: XmlNode, id: string): boolean {
  return node.attrs.id === id || node.children.some(child => typeof child !== 'string' && containsId(child, id))
}

// The client dispatches one operation at a time. Terminating this worker drops
// the ZIP directory, file handle and any pending decompression together.
let current: Awaited<ReturnType<typeof publication>> | undefined
async function respond(request: unknown) {
  if (!current && request instanceof File) {
    current = await publication(await openArchive(request))
    return current.catalog
  }
  if (!current || !request || typeof request !== 'object') invalid()
  if ('chapter' in request && typeof request.chapter === 'number' && Number.isInteger(request.chapter)) {
    const fragment = 'fragment' in request && typeof request.fragment === 'string' ? request.fragment : undefined
    return current.chapter(request.chapter, fragment)
  }
  if ('image' in request && typeof request.image === 'string') return current.image(request.image)
  if ('note' in request && typeof request.note === 'string') return current.note(request.note)
  invalid()
}

let expected = 0
let busy = false
self.onmessage = ({ data }: MessageEvent<unknown>) => {
  const id = data instanceof File ? 0 : data && typeof data === 'object' && 'id' in data ? data.id : undefined
  if (busy || id !== expected) return
  busy = true
  expected++
  respond(data).then(result => postMessage({ id, result })).catch((error: unknown) => {
    postMessage({ id, error: error instanceof BookError ? error.message : INVALID_EPUB })
  }).finally(() => { busy = false })
}
