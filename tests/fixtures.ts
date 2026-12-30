import { Buffer } from 'node:buffer'
import { TextReader, Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js'

const container = `<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="Book/main.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`

const ncx = `<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="urn:example:wind-and-sea"/>
    <meta name="dtb:depth" content="1"/>
    <meta name="dtb:totalPageCount" content="0"/>
    <meta name="dtb:maxPageNumber" content="0"/>
  </head>
  <docTitle><text>Wind &amp; Sea</text></docTitle>
  <navMap>
    <navPoint id="n1" playOrder="1">
      <navLabel><text>Setting Sail</text></navLabel><content src="../Text/a.xhtml"/>
    </navPoint>
    <navPoint id="n2" playOrder="2">
      <navLabel><text>Landfall</text></navLabel><content src="../Text/b.xhtml#shore"/>
    </navPoint>
  </navMap>
</ncx>`

const nav = `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
  <head><title>Contents</title></head>
  <body><nav epub:type="toc"><ol>
    <li><a href="../Text/a.xhtml">Setting Sail</a></li>
    <li><a href="../Text/b.xhtml#shore">Landfall</a></li>
  </ol></nav></body>
</html>`

/** A 1×1 image that the browser can decode without a network request. */
export const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
)

/** Both the manifest and ZIP list B before A. Only the spine gives the reading order. */
export async function makeEpub(version: 2 | 3, {
  includeExtras = false, firstBody = '', title = 'Wind &amp; Sea', author = 'Léna Reed', firstChapter = 'Setting Sail',
} = {}) {
  const zip = new ZipWriter(new Uint8ArrayWriter(), {
    useWebWorkers: false,
    extendedTimestamp: false,
    dataDescriptor: false,
    lastModDate: new Date('2024-01-01T00:00:00Z'),
  })
  const mimeType = 'application/epub+zip'
  await zip.add('mimetype', new TextReader(mimeType), { level: 0 })
  const add = (path: string, text: string) => zip.add(path, new TextReader(text))
  await add('META-INF/container.xml', container)
  await add('Book/main.opf', `<package version="${version}.0" unique-identifier="uid"
      xmlns="http://www.idpf.org/2007/opf">
    <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
      <dc:title>${title}</dc:title>
      <dc:creator>${author}</dc:creator>
      <dc:identifier id="uid">urn:example:wind-and-sea</dc:identifier>
      <dc:language>en</dc:language>
      ${version === 3 ? '<meta property="dcterms:modified">2024-01-01T00:00:00Z</meta>' : ''}
    </metadata>
    <manifest>
      ${version === 3
        ? '<item id="toc" href="Toc/nav.xhtml" properties="nav" media-type="application/xhtml+xml"/>'
        : '<item id="toc" href="Toc/toc.ncx" media-type="application/x-dtbncx+xml"/>'}
      <item id="b" href="Text/b.xhtml" media-type="application/xhtml+xml"/>
      <item id="a" href="Text/a.xhtml" media-type="application/xhtml+xml"/>
      <item id="map" href="Images/map.png" media-type="image/png"/>
    </manifest>
    <spine${version === 2 ? ' toc="toc"' : ''}>
      <itemref idref="a"/><itemref idref="b"/>
    </spine>
  </package>`)
  if (version === 3) await add('Book/Toc/nav.xhtml', nav.replace('Setting Sail', firstChapter))
  else await add('Book/Toc/toc.ncx', ncx)
  await add('Book/Text/b.xhtml', `<html xmlns="http://www.w3.org/1999/xhtml">
    <head><title>II</title></head>
    <body><p id="shore">At last, dry land!</p></body>
  </html>`)
  const extras = includeExtras ? `
    <script type="application/json">{"extra":"hidden metadata"}</script>
    <img alt="Remote photo" src="https://example.invalid/photo.png"/>
    <a href="https://example.invalid/">Online journal</a>` : ''
  await add('Book/Text/a.xhtml', `<html xmlns="http://www.w3.org/1999/xhtml">
    <head><title>I</title></head>
    <body>${firstBody}
      <p>The ship left Québec at dawn.</p>
      <p><a href="b.xhtml#shore">Go ashore</a></p>
      <p><img src="../Images/map.png" alt="Harbor map"/>${extras}</p>
    </body>
  </html>`)
  await zip.add('Book/Images/map.png', new Uint8ArrayReader(png))
  return { name: 'wind-and-sea.epub', mimeType, buffer: Buffer.from(await zip.close()) }
}
