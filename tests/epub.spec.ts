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

test('only visible illustrations hold image URLs, including on a return visit', async ({ page }) => {
  const paragraphs = Array.from({ length: 60 }, (_, i) => `<p>Field notes ${i}.</p>`)
  const book = await personalBook(`
    <img src="photo.png" alt="Opening"/>
    ${paragraphs.join('')}
    <img src="photo.png" alt="Closing"/>
  `)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('./index.html')
  await page.locator('#file').setInputFiles(book)
  const opening = page.getByRole('img', { name: 'Opening' })
  const closing = page.getByRole('img', { name: 'Closing' })
  await expect(opening).toHaveJSProperty('naturalWidth', 1)
  await expect(closing).not.toHaveAttribute('src')
  await page.keyboard.press('End')
  await expect(closing).toHaveJSProperty('naturalWidth', 1)
  await expect(opening).not.toHaveAttribute('src')
  await page.keyboard.press('Home')
  await expect(opening).toHaveJSProperty('naturalWidth', 1)
  await expect(closing).not.toHaveAttribute('src')
})

test('links can open another section inside a single XHTML file', async ({ page }) => {
  const zip = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false })
  const add = (path: string, value: string) => zip.add(path, new TextReader(value), { level: 0 })
  const mimeType = 'application/epub+zip'
  await add('mimetype', mimeType)
  await add('META-INF/container.xml', '<container><rootfiles><rootfile full-path="package.opf"/></rootfiles></container>')
  await add('package.opf', `<package>
    <metadata/><manifest>
      <item id="front" href="cover.xhtml" media-type="application/xhtml+xml"/>
      <item id="cover" href="cover.png" media-type="image/png" properties="cover-image"/>
      <item id="story" href="story.xhtml" media-type="application/xhtml+xml"/>
      <item id="toc" href="toc.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    </manifest><spine><itemref idref="front"/><itemref idref="story"/></spine>
  </package>`)
  await zip.add('cover.png', new Uint8ArrayReader(png))
  await add('cover.xhtml', '<html><body><img src="cover.png" alt="Front cover"/></body></html>')
  await add('toc.xhtml', `<html><body><nav>
    <a href="story.xhtml#intro">Introduction</a>
    <a href="story.xhtml#end">Epilogue</a>
  </nav></body></html>`)
  await add('story.xhtml', `<html><body><div>
    <h1 id="intro">Introduction</h1><a href="#note">Jump to note</a>
    <h1 id="end">Epilogue</h1><p id="note">Closing note.</p>
  </div></body></html>`)
  await page.goto('./index.html')
  await page.locator('#file').setInputFiles({ name: 'shared.epub', mimeType, buffer: Buffer.from(await zip.close()) })
  await expect(page.getByText('Chapter 1 of 2')).toBeVisible()
  await expect(page.getByText('Closing note.')).toHaveCount(0)
  await page.getByRole('link', { name: 'Jump to note' }).click()
  await expect(page.getByText('Chapter 2 of 2')).toBeVisible()
  await expect(page.getByText('Closing note.')).toBeInViewport()
  await page.getByRole('button', { name: 'Previous page' }).click()
  await expect(page.getByRole('link', { name: 'Jump to note' })).toBeInViewport()
})
