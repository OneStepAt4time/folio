import { expect, test } from '@playwright/test'
import { publication } from './publication'

const navigation = '<item id="nav" href="toc.xhtml" media-type="application/xhtml+xml" properties="nav"/>'

test.beforeEach(async ({ page }) => {
  await page.context().setOffline(true)
  await page.goto('./index.html')
})

test('XML work includes attributes even when node count is small', async ({ page }) => {
  const attrs = Array.from({ length: 50 }, (_, i) => ` a${i}="value"`).join('')
  await page.locator('#file').setInputFiles(await publication({
    body: `<p>Text</p>${`<span${attrs}/>`.repeat(2100)}`, store: ['Book/a.xhtml'],
  }))
  await expect(page.getByRole('status').filter({ hasText: /limits/ })).toBeVisible()
})

test('excessive manifest records trigger a limit before reading a chapter', async ({ page }) => {
  const manifest = Array.from({ length: 8193 }, (_, i) => `<item id="s${i}" href="s${i}.png" media-type="image/png"/>`)
  await page.locator('#file').setInputFiles(await publication({ manifest: manifest.join('') }))
  await expect(page.getByRole('status').filter({ hasText: /limits/ })).toBeVisible()
})

test('too many navigation entries leave an independent budget for reading the chapter', async ({ page }) => {
  const toc = Array.from({ length: 8193 }, (_, i) => `<a href="a.xhtml#frag${i}">Line ${i}</a>`).join('')
  await page.locator('#file').setInputFiles(await publication({
    manifest: navigation, files: { 'Book/toc.xhtml': `<nav>${toc}</nav>` },
  }))
  await expect(page.getByText('Leaving port')).toBeInViewport()
  await expect(page.getByText(/navigation.*limit/i)).toBeVisible()
})

test('deep navigation labels and long headings are shortened at a character boundary', async ({ page }) => {
  const prefix = 'A'.repeat(511)
  const text = prefix + '🛶' + 'Long heading '.repeat(4000)
  const markup = '<a href="a.xhtml">'.repeat(70) + text + '</a>'.repeat(70)
  await page.locator('#file').setInputFiles(await publication({
    manifest: navigation, files: { 'Book/toc.xhtml': `<nav>${markup}</nav>` },
    store: ['Book/toc.xhtml', 'Book/a.xhtml'], body: `<h1>${text}</h1>`,
  }))
  await expect(page.getByRole('heading', { name: /^AAAAA/ })).toBeVisible()
  await expect(page.locator('#chapters button')).toHaveAttribute('title', prefix)
})

test('high-ratio XML imports under the per-document byte and work limits', async ({ page }) => {
  const source = '<p>Leaving port</p>' + '<!--' + 'A'.repeat(1024 * 1024) + '-->'
  const book = await publication({ body: source })
  expect(book.buffer.length * 200).toBeLessThan(source.length)
  await page.locator('#file').setInputFiles(book)
  await expect(page.getByText('Leaving port')).toBeInViewport()
})

test('high-ratio XML remains subject to the decompressed byte budget', async ({ page }) => {
  await page.locator('#file').setInputFiles(await publication({ body: 'a'.repeat(4 * 1024 * 1024) }))
  await expect(page.getByRole('status').filter({ hasText: /limits/ })).toBeVisible()
})
