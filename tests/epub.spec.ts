import { Buffer } from 'node:buffer'
import { expect, test } from '@playwright/test'
import { TextReader, Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js'
import { png } from './fixtures'

/** An EPUB with no title, author or navigation labels, like a personal export. */
async function personalBook(body: string) {
  const zip = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false })
  const mimeType = 'application/epub+zip'
  await zip.add('mimetype', new TextReader(mimeType), { level: 0 })
  await zip.add('META-INF/container.xml', new TextReader(
    '<container><rootfiles><rootfile full-path="package.opf"/></rootfiles></container>',
  ))
  await zip.add('package.opf', new TextReader(`<package>
    <metadata/>
    <manifest>
      <item id="story" href="story.xhtml" media-type="application/xhtml+xml"/>
      <item id="photo" href="photo.png" media-type="image/png"/>
    </manifest>
    <spine><itemref idref="story"/></spine>
  </package>`))
  await zip.add('story.xhtml', new TextReader(`<html><body>${body}</body></html>`))
  await zip.add('photo.png', new Uint8ArrayReader(png))
  return { name: 'personal.epub', mimeType, buffer: Buffer.from(await zip.close()) }
}

test('books without catalog information have English fallback labels', async ({ page }) => {
  await page.goto('./index.html')
  await page.locator('#file').setInputFiles(await personalBook('<p>Before dawn.</p>'))
  await expect(page.getByText('Before dawn.')).toBeVisible()
  await expect(page.locator('#book-title')).toHaveText('Untitled')
  await expect(page.locator('#author')).toHaveText('Unknown author')
  await expect(page.locator('#chapters button')).toContainText('Chapter 1')
})

test('an image-only section survives a missing first illustration', async ({ page }) => {
  const book = await personalBook('<img src="missing.png"/><img src="photo.png" alt="Orchard"/>')
  await page.goto('./index.html')
  await page.locator('#file').setInputFiles(book)
  await expect(page.getByRole('img', { name: 'Orchard' })).toHaveJSProperty('naturalWidth', 1)
})

test('a note remains reachable even if its own link is missing', async ({ page }) => {
  const paragraphs = Array.from({ length: 60 }, (_, i) => `<p>Observation ${i}.</p>`)
  const book = await personalBook(`
    <p><a href="#note">Read note</a></p>
    ${paragraphs.join('')}
    <p><a id="note" href="missing.xhtml">Field note</a></p>
  `)
  await page.goto('./index.html')
  await page.locator('#file').setInputFiles(book)
  const note = page.getByText('Field note', { exact: true })
  await expect(note).toBeAttached()
  await expect(note).not.toBeInViewport()
  await page.getByRole('link', { name: 'Read note' }).click()
  await expect(note).toBeInViewport()
  await expect(page.getByRole('link', { name: 'Field note' })).toHaveCount(0)
})
