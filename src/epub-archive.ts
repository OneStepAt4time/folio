import { Reader, ZipReader, type FileEntry } from '@zip.js/zip.js/lib/zip-core-native.js'
import { imageDimensionsFromData } from 'image-dimensions'
import { SaxesParser } from 'saxes'
import {
  MAX_IMAGE_BYTES, MAX_SVG_BYTES, MAX_XML_DEPTH, MAX_XML_WORK, MAX_XML_ATTRIBUTES, MAX_RECORDS, MiB, type XmlRole,
} from './epub-limits'

// This entry point runs in a dedicated worker. The project also uses DOM types.
declare function postMessage(value: unknown, transfer: Transferable[]): void

const decoder = new TextDecoder('utf-8', { fatal: true })
export const INVALID_EPUB = 'Invalid EPUB. Choose another file.'
export const PROTECTED_EPUB = 'This book is protected. Choose a DRM-free EPUB.'

/** Only messages from this class are safe to display outside the worker. */
export class BookError extends Error {}
export class LimitError extends BookError {}

function checkSize(valid: boolean): void {
  if (!valid) throw new LimitError('This EPUB exceeds the reader’s limits. Try a smaller or simpler book.')
}

export function invalid(): never {
  throw new BookError(INVALID_EPUB)
}

function safePath(path: string): boolean {
  return path.length <= 2048 && !/[\\:\p{Cc}]/u.test(path)
    && path.split('/').every(part => part && part !== '.' && part !== '..')
}

/** Resolve a link relative to its source file. Reject references outside the archive. */
export function resolveRef(from: string, href?: string, cipher = false) {
  if (!href || href.length > 4096) return
  href = href.trim()
  const hash = href.indexOf('#')
  const target = hash < 0 ? href : href.slice(0, hash)
  try {
    let ref = decodeURIComponent(target.split('?', 1)[0] ?? '')
    const fragment = hash < 0 ? '' : decodeURIComponent(href.slice(hash + 1))
    if (!ref) return { path: from, fragment }
    // Cipher URIs are declarations, never links. Match even noncanonical
    // Windows paths to avoid displaying text declared protected.
    if (cipher) ref = ref.replace(/[\\/]+/gu, '/')
    if (ref.startsWith('//')) return
    const parts = ref.startsWith('/') ? [] : from.split('/').slice(0, -1)
    if (ref.startsWith('/')) ref = ref.slice(1)
    for (const part of ref.split('/')) {
      if (part === '..') {
        if (!parts.pop()) return
      } else if (part !== '.') {
        parts.push(part)
      }
    }
    const path = parts.join('/').normalize('NFC')
    if (safePath(path)) return { path, fragment }
  } catch (error) {
    if (!(error instanceof URIError)) throw error
  }
}

export interface XmlNode {
  tag: string
  attrs: Record<string, string>
  children: (XmlNode | string)[]
}

// Older XHTML books may use HTML entities. Register these names locally.
// Saxes does not fetch external DTDs, and we reject internal DTD subsets.
const entities = {
  hellip: '…', ndash: '–', mdash: '—', bull: '•', euro: '€', trade: '™', dagger: '†', Dagger: '‡',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', lsaquo: '‹', rsaquo: '›', sbquo: '‚', bdquo: '„',
  emsp: '\u2003', ensp: '\u2002', thinsp: '\u2009', OElig: 'Œ', oelig: 'œ', Yuml: 'Ÿ',
}
// ISO 8859-1 names in code point order, U+00A0 to U+00FF (HTML 4 §24.2).
const latin1 = [
  'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr',
  'deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest',
  'Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml',
  'ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig',
  'agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml',
  'eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml',
].join(' ').split(' ')

function decodeXml(bytes: Uint8Array) {
  const signature = (bytes[0] === 255 && bytes[1] === 254) || (bytes[0] === 60 && bytes[1] === 0) ? 'utf-16le'
    : (bytes[0] === 254 && bytes[1] === 255) || (bytes[0] === 0 && bytes[1] === 60) ? 'utf-16be'
      : bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191 ? 'utf-8' : undefined
  try {
    // XML declarations are ASCII in single-byte encodings. Decode the rest
    // once, strictly, with the encoding selected by the declaration and BOM.
    const prefix = new TextDecoder(signature ?? 'windows-1252').decode(bytes.subarray(0, 1024))
    let encoding = signature ?? 'utf-8'
    if (/^<\?xml\s/u.test(prefix)) {
      const end = prefix.indexOf('?>')
      if (end < 0) throw new RangeError()
      const declared = /\sencoding\s*=\s*['"]([^'"]+)['"]/u.exec(prefix.slice(0, end))?.[1]
      if (declared) {
        const name = declared.toLowerCase()
        encoding = name === 'utf-16' && signature?.startsWith('utf-16') ? signature : new TextDecoder(name).encoding
        if (signature && signature !== encoding) throw new RangeError()
      }
    }
    return new TextDecoder(encoding, { fatal: true }).decode(bytes)
  } catch {
    throw new BookError('Unsupported or invalid text encoding. Choose another EPUB.')
  }
}

const namespaces = {
  epub: 'http://www.idpf.org/2007/ops', opf: 'http://www.idpf.org/2007/opf',
  dc: 'http://purl.org/dc/elements/1.1/', xlink: 'http://www.w3.org/1999/xlink',
}
const prefixes = new Map(Object.entries({
  ...namespaces, xml: 'http://www.w3.org/XML/1998/namespace',
}).map(([prefix, uri]) => [uri, prefix]))
const understood = new Set([
  '', namespaces.opf, namespaces.dc, 'urn:oasis:names:tc:opendocument:xmlns:container',
  'http://www.w3.org/2001/04/xmlenc#', 'http://www.w3.org/1999/xhtml',
  'http://www.daisy.org/z3986/2005/ncx/', 'http://www.w3.org/2000/svg',
  'http://www.w3.org/1998/Math/MathML',
])

function xml(bytes: Uint8Array, role: XmlRole): XmlNode {
  let work = MAX_XML_WORK[role]
  let manifest = 0
  let spine = 0
  let links = 0
  const source = decodeXml(bytes)
  const parser = new SaxesParser({ xmlns: true, additionalNamespaces: namespaces })
  Object.assign(parser.ENTITIES, entities)
  for (const [i, name] of latin1.entries()) parser.ENTITIES[name] = String.fromCharCode(0xa0 + i)
  const root: XmlNode = { tag: '', attrs: {}, children: [] }
  const stack = [root]
  const add = (child: XmlNode | string) => {
    checkSize(--work >= 0)
    stack.at(-1)?.children.push(child)
  }
  let attributes = 0
  let totalAttributes = 0
  parser.on('doctype', value => { if (value.includes('[')) invalid() })
  parser.on('attribute', attr => {
    checkSize(--work >= 0 && ++totalAttributes <= MAX_XML_ATTRIBUTES
      && ++attributes <= 64 && attr.name.length <= 256 && attr.value.length <= 65536)
  })
  parser.on('opentag', ({ name, attributes: source, local, uri }) => {
    checkSize(stack.length <= MAX_XML_DEPTH && name.length <= 256)
    attributes = 0
    const tag = understood.has(uri) ? local.toLowerCase() : 'foreign'
    if (role === 'package' && tag === 'item') checkSize(++manifest <= MAX_RECORDS)
    if (role === 'package' && tag === 'itemref') checkSize(++spine <= MAX_RECORDS)
    if (role === 'navigation' && (tag === 'a' || tag === 'navpoint')) checkSize(++links <= MAX_RECORDS)
    const attrs: Record<string, string> = {}
    for (const attr of Object.values(source)) {
      if (!attr.uri) {
        if (!(attr.local in Object.prototype)) attrs[attr.local] = attr.value
      } else {
        const prefix = prefixes.get(attr.uri)
        if (prefix) attrs[prefix + ':' + attr.local] = attr.value
      }
    }
    const node: XmlNode = { tag, attrs, children: [] }
    add(node)
    stack.push(node)
  })
  parser.on('closetag', () => { stack.pop() })
  parser.on('text', add)
  parser.on('cdata', add)
  parser.write(source).close()
  return root
}

// zip.js reads directory metadata before yielding entries. Bound these reads
// at the source, including ZIP64 fields, before allocating a directory buffer.
class ArchiveReader extends Reader<File> {
  private relay = false

  constructor(private file: File) {
    super(file)
    this.size = file.size
  }

  override async readUint8Array(offset: number, length: number): Promise<Uint8Array<ArrayBuffer>> {
    checkSize(Number.isSafeInteger(offset) && offset >= 0 && Number.isSafeInteger(length)
      && length >= 0 && length <= 4 * MiB && offset <= this.size - length)
    if (!this.relay) {
      try {
        return new Uint8Array(await this.file.slice(offset, offset + length).arrayBuffer())
      } catch (error) {
        // Some WebKit file origins cannot dereference a File cloned into a
        // blob worker. Let its owner read just this range on our behalf.
        if (!(error instanceof DOMException) || error.name !== 'NotReadableError') throw error
        this.relay = true
      }
    }
    const { port1, port2 } = new MessageChannel()
    try {
      const bytes = await new Promise<unknown>(resolve => {
        port1.onmessage = ({ data }: MessageEvent<unknown>) => resolve(data)
        postMessage({ offset, length }, [port2])
      })
      if (!(bytes instanceof ArrayBuffer) || bytes.byteLength !== length) invalid()
      return new Uint8Array(bytes)
    } finally {
      port1.close()
    }
  }
}

/** Keep seekable entry handles for the lifetime of the book's worker. */
export async function openArchive(file: File) {
  const reader = new ArchiveReader(file)
  const magic = new DataView((await reader.readUint8Array(0, 4)).buffer)
  if (magic.byteLength !== 4 || magic.getUint32(0) !== 0x504b0304) invalid()
  const zip = new ZipReader(reader, {
    useWebWorkers: false, checkCrc32: true, checkOverlappingEntry: true, strictness: 'strict',
  })
  try {
    const files = new Map<string, FileEntry>()
    let count = 0
    let skipped = false
    for await (const entry of zip.getEntriesGenerator()) {
      checkSize(++count <= MAX_RECORDS)
      const path = entry.filename.normalize('NFC')
      if (entry.symlink || !safePath(entry.directory ? path.replace(/\/$/, '') : path)) {
        if (path === 'META-INF/encryption.xml') invalid()
        skipped = true
        continue
      }
      if (entry.directory) continue
      if (files.has(path)) invalid()
      const { uncompressedSize: size, compressedSize: packed } = entry
      checkSize(Number.isSafeInteger(size) && size >= 0 && Number.isSafeInteger(packed)
        && packed >= 0 && packed <= file.size)
      files.set(path, entry)
    }
    const { directoryOffset, directoryLength } = zip
    if (directoryOffset === undefined || directoryLength === undefined || !directoryLength) invalid()
    checkSize(directoryLength <= 4 * MiB && directoryOffset <= file.size - directoryLength)
    // The directory includes entry names, sizes and checksums. Its digest is
    // a lookup hint only. The library checks duplicates against the saved file.
    const directory = await reader.readUint8Array(directoryOffset, directoryLength)
    const digest = await crypto.subtle.digest('SHA-256', directory)
    const fingerprint = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
    const archive = new Archive(files, fingerprint, skipped)
    if (decoder.decode(await archive.read('mimetype', 64)).trim() !== 'application/epub+zip') invalid()
    return archive
  } catch (error) {
    // The failed session's worker will be terminated. Keep the primary
    // diagnostic even if the underlying reader also fails to release.
    await zip.close().catch(() => undefined)
    throw error
  }
}

// A GIF or a container that declares a sequence must pass through a
// static bitmap before reaching an <img>. Never schedule animated playback.
function mayAnimate(bytes: Uint8Array, mime: string) {
  if (mime === 'image/gif') return true
  if (mime === 'image/webp') return Boolean((bytes[20] ?? 0) & 2) && bytes[15] === 88
  if (mime === 'image/avif') {
    const size = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0)
    return size < 16 || size > 4096 || new TextDecoder().decode(bytes.subarray(8, size)).includes('avis')
  }
  if (mime === 'image/png') {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    for (let at = 8; at + 12 <= bytes.length; at += 12 + view.getUint32(at)) {
      if (view.getUint32(at + 4) === 0x6163544c) return true // acTL
      if (view.getUint32(at + 4) === 0x49444154) return false // IDAT
    }
  }
  return false
}

export class Archive {
  constructor(private readonly files: Map<string, FileEntry>, readonly fingerprint: string, readonly skipped: boolean) {}

  has(path: string) {
    return this.files.has(path)
  }

  hasImage(path: string, vector = false) {
    const file = this.files.get(path)
    return !!file && !file.encrypted && file.uncompressedSize <= (vector ? MAX_SVG_BYTES : MAX_IMAGE_BYTES)
  }

  /** A recompression-independent candidate key, never proof of equality.
   * Bind both document order and content descriptors without opening chapters. */
  async edition(identifier: string, paths: string[]) {
    const references = new Map<string, number>()
    const records: [string, number, number][] = []
    const order: number[] = []
    for (const path of paths) {
      const file = this.files.get(path)
      if (!file || file.crc32 === undefined) return
      let index = references.get(path)
      if (index === undefined) {
        index = records.length
        references.set(path, index)
        records.push([path, file.uncompressedSize, file.crc32])
      }
      order.push(index)
    }
    const data = new TextEncoder().encode(JSON.stringify([identifier, records, order]))
    const digest = await crypto.subtle.digest('SHA-256', data)
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  }

  async read(path: string, limit: number, ratio = 200) {
    const item = this.files.get(path)
    if (!item) invalid()
    if (item.encrypted) throw new BookError(PROTECTED_EPUB)
    // Each operation has its own budget. Reading the same chapter twice
    // must cost no more memory than the first read.
    checkSize(item.uncompressedSize <= limit && item.compressedSize <= limit + MiB
      && item.uncompressedSize <= item.compressedSize * ratio)
    const bytes = new Uint8Array(item.uncompressedSize)
    let offset = 0
    await item.getData(new WritableStream<Uint8Array>({
      write(chunk) {
        checkSize(chunk.byteLength <= bytes.length - offset)
        bytes.set(chunk, offset)
        offset += chunk.byteLength
      },
    }))
    if (offset !== bytes.length) invalid()
    return bytes
  }

  async document(path: string, role: XmlRole = 'chapter') {
    // XML also has independent node, attribute, record and depth budgets.
    // Repetitive markup can compress much better than already encoded images.
    const bytes = await this.read(path, role === 'vector' ? MAX_SVG_BYTES : 4 * MiB, 2048)
    return xml(bytes, role)
  }

  async image(path: string, mime: string) {
    if (!this.files.has(path)) return
    const bytes = await this.read(path, MAX_IMAGE_BYTES)
    const size = imageDimensionsFromData(bytes)
    if (!size || 'image/' + size.type !== mime) return
    checkSize(size.width > 0 && size.height > 0 && size.width <= 16_384 && size.height <= 16_384
      && size.width * size.height <= 24_000_000)
    const blob = new Blob([bytes], { type: mime })
    return { blob, width: size.width, height: size.height, freeze: mayAnimate(bytes, mime) }
  }
}
