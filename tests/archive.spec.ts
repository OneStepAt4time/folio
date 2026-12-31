import { Buffer } from 'node:buffer'
import { expect, test } from '@playwright/test'
import { png } from './fixtures'
import { publication } from './publication'

test.beforeEach(async ({ page }) => {
  await page.context().setOffline(true)
  await page.goto('./index.html')
})

test('namespace bindings disambiguate DC titles, OPF, navigation and XLink attributes', async ({ page }) => {
  const file = await publication({
    files: {
      'Book/package.opf': `<o:package xmlns:o="http://www.idpf.org/2007/opf"
          xmlns:d="http://purl.org/dc/elements/1.1/" xmlns:other="urn:other">
        <o:metadata><other:title>Unrelated title</other:title><d:title>Cloud atlas</d:title>
          <d:creator>Max</d:creator><d:language>fr</d:language></o:metadata>
        <o:manifest><o:item id="a" media-type="application/xhtml+xml" href="a.xhtml"/>
          <o:item id="nav" properties="nav" media-type="application/xhtml+xml" href="nav.xhtml"/>
          <o:item id="map" media-type="image/png" href="map.png"/></o:manifest>
        <o:spine><o:itemref idref="a"/></o:spine></o:package>`,
      'Book/nav.xhtml': `<html xmlns:book="http://www.idpf.org/2007/ops"><body>
        <nav book:type="landmarks"><a href="a.xhtml">Map</a></nav>
        <nav book:type="toc"><a href="a.xhtml">Forecast</a></nav></body></html>`,
      'Book/a.xhtml': `<html><body><svg xmlns="http://www.w3.org/2000/svg"
        xmlns:x="http://www.w3.org/1999/xlink"><image x:href="map.png" alt="Sky"/></svg></body></html>`,
      'Book/map.png': png,
    },
  })
  await page.locator('#file').setInputFiles(file)
  await expect(page.locator('#book-title')).toHaveText('Cloud atlas')
  await expect(page.locator('#author')).toHaveText('Max')
  await expect(page.getByRole('article')).toHaveAttribute('lang', 'fr')
  await expect(page.getByRole('button', { name: /Forecast/ })).toBeVisible()
  await expect(page.getByRole('img', { name: 'Sky' })).toHaveJSProperty('naturalWidth', 1)
})

test('media type parameters on HTML, NCX and raster images do not change their interpretation', async ({ page }) => {
  await page.locator('#file').setInputFiles(await publication({
    bookType: ' Application/XHTML+XML ; charset=utf-8 ',
    manifest: `<item id="nav" media-type=" Application/X-DTbncx+XML; charset=utf-8" href="toc.ncx"/>
      <item id="image" media-type=" Image/PNG ; version=1" href="map.png"/>`,
    files: {
      'Book/toc.ncx': '<ncx><navMap><navPoint><navLabel>Compass</navLabel><content src="a.xhtml"/></navPoint></navMap></ncx>',
      'Book/map.png': png,
    },
    body: '<p>Leaving port</p><img src="map.png" alt="Map"/>',
  }))
  await expect(page.getByRole('button', { name: /Compass/ })).toBeVisible()
  await expect(page.getByRole('img', { name: 'Map' })).toHaveJSProperty('naturalWidth', 1)
})

test('archive-root references resolve inside the book and do not escape the root', async ({ page }) => {
  await page.locator('#file').setInputFiles(await publication({
    root: '/Book/package.opf',
    manifest: `<item id="nav" media-type="application/xhtml+xml" href="/toc.xhtml" properties="nav"/>`,
    files: { 'toc.xhtml': '<html><body><nav><a href="/Book/a.xhtml">Sailing</a></nav></body></html>' },
    body: `<a href="/Book/a.xhtml#h">Return</a><a href="/../Book/a.xhtml">Escape</a>
      <a href="//Book/a.xhtml">Authority</a><a href="/%2e%2e/Book/a.xhtml">Encoded</a><p id="h">Pier</p>`,
  }))
  await expect(page.getByRole('button', { name: /Sailing/ })).toBeVisible()
  await expect(page.getByRole('article').getByRole('link')).toHaveText(['Return'])
})

for (const [kind, uri] of Object.entries({
  absolute: '/Book/a.xhtml', doubled: 'Book//a.xhtml', backslash: 'Book\\a.xhtml',
  encoded: 'Book/%61.xhtml', relative: './Book/a.xhtml',
})) {
  test(`protected spine item stays blocked for a ${kind} reference`, async ({ page }) => {
    await page.locator('#file').setInputFiles(await publication({
      files: { 'META-INF/encryption.xml': `<encryption><CipherReference URI="${uri}"/></encryption>` },
    }))
    await expect(page.getByRole('status').filter({ hasText: /book is protected/ })).toBeVisible()
    await expect(page.getByText('Leaving port')).toHaveCount(0)
  })
}

test('spine protection takes precedence over a misdeclared media type', async ({ page }) => {
  await page.locator('#file').setInputFiles(await publication({
    bookType: 'application/octet-stream',
    files: { 'META-INF/encryption.xml': '<encryption><CipherReference URI="Book/a.xhtml"/></encryption>' },
  }))
  await expect(page.getByRole('status').filter({ hasText: /book is protected/ })).toBeVisible()
})

test('obfuscated fonts do not prevent reading a plain chapter', async ({ page }) => {
  await page.locator('#file').setInputFiles(await publication({
    files: { 'META-INF/encryption.xml': '<encryption><CipherReference URI="/Book/font.otf"/></encryption>' },
  }))
  await expect(page.getByText('Leaving port')).toBeInViewport()
})

for (const encoding of ['UTF-8', 'UTF-16LE', 'UTF-16BE', 'ISO-8859-1']) {
  test(`text in ${encoding} follows the declaration`, async ({ page }) => {
    const xml = `<?xml version="1.0" encoding="${encoding}"?><html><body><p>Thé glacé</p></body></html>`
    const bytes = Buffer.from(xml, encoding.startsWith('UTF-16') ? 'utf16le' : encoding === 'UTF-8' ? 'utf8' : 'latin1')
    if (encoding === 'UTF-16BE') bytes.swap16()
    await page.locator('#file').setInputFiles(await publication({ files: { 'Book/a.xhtml': bytes } }))
    await expect(page.getByText('Thé glacé')).toBeInViewport()
  })
}

test('an unsupported declaration gives an encoding error instead of guessing', async ({ page }) => {
  const source = '<?xml version="1.0" encoding="Unknown-Encoding"?><html><body>ASCII</body></html>'
  await page.locator('#file').setInputFiles(await publication({ files: { 'Book/a.xhtml': source } }))
  await expect(page.getByRole('status').filter({ hasText: /encoding/ })).toBeVisible()
})
