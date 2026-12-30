import { Buffer } from 'node:buffer'
import { TextReader, Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js'

type Resource = string | Uint8Array
interface Package {
  metadata?: string
  manifest?: string
  spine?: string
  body?: string
  files?: Record<string, Resource>
  root?: string
  bookType?: string
  packageAttrs?: string
  store?: string[]
}

/** Small, deterministic local packages. Overrides can supply non-UTF-8 bytes. */
export async function publication({
  metadata = '<title>Voyage</title>', manifest = '', spine = '<itemref idref="a"/>',
  body = '<p>Leaving port</p>', files = {},
  root = 'Book/package.opf', bookType = 'application/xhtml+xml', packageAttrs = '', store = [],
}: Package = {}) {
  const zip = new ZipWriter(new Uint8ArrayWriter(), {
    useWebWorkers: false, lastModDate: new Date('2024-01-01T00:00:00Z'),
  })
  const mimeType = 'application/epub+zip'
  await zip.add('mimetype', new TextReader(mimeType), { level: 0 })
  const resources: Record<string, Resource> = {
    'META-INF/container.xml': `<container><rootfiles><rootfile full-path="${root}"/></rootfiles></container>`,
    'Book/package.opf': `<package ${packageAttrs}><metadata>${metadata}</metadata>
      <manifest><item id="a" href="a.xhtml" media-type="${bookType}"/>${manifest}</manifest>
      <spine>${spine}</spine></package>`,
    'Book/a.xhtml': `<html><body>${body}</body></html>`,
    ...files,
  }
  for (const [path, content] of Object.entries(resources)) {
    await zip.add(path, typeof content === 'string' ? new TextReader(content) : new Uint8ArrayReader(content),
      { level: store.includes(path) ? 0 : 6 })
  }
  return { name: 'voyage.epub', mimeType, buffer: Buffer.from(await zip.close()) }
}
