import { Buffer } from 'node:buffer'
import { expect, test } from '@playwright/test'
import { TextReader, Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js'
import { makeEpub } from './fixtures'

async function illustrated(body: string) {
  const { name, mimeType, buffer } = await makeEpub(3)
  const zip = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false })
  const chapter = 'Book/Text/a.xhtml'
  await zip.appendZip(new Uint8ArrayReader(buffer), { filter: e => e.filename !== chapter })
  await zip.add(chapter, new TextReader('<html><body>' + body + '</body></html>'), { level: 0 })
  return { name, mimeType, buffer: Buffer.from(await zip.close()) }
}

test('illustrations visible together have a bound on live URLs', async ({ page }) => {
  const icons = Array.from({ length: 60 }, (_, i) =>
    '<img src="../Images/map.png" alt="Symbol ' + String(i) + '"/>')
  await page.goto('./index.html')
  // Put many small illustrations on one page, independent of placeholder sizing.
  await page.addStyleTag({ content: '#content img[data-image] { display:inline; width:12px; height:12px }' })
  await page.locator('#file').setInputFiles(await illustrated(icons.join('') + '<p>Illustration key</p>'))
  await expect(page.getByText('Illustration key')).toBeInViewport()
  await expect(page.getByRole('img', { name: 'Symbol 0', exact: true })).toHaveJSProperty('naturalWidth', 1)
  await expect(page.locator('#content img[src]')).toHaveCount(16)
  await expect(page.getByText('Illustration key')).toBeInViewport()
  await page.locator('#next').click()
  await expect(page.getByText('At last, dry land!')).toBeInViewport()
  await expect(page.locator('#content img[src]')).toHaveCount(0)
})

test('a dense chapter yields while its detached DOM is being built', async ({ page }) => {
  await page.goto('./index.html')
  await expect(page.locator('#content.sample h2')).toBeVisible()
  await page.evaluate(() => {
    let count = 0
    const original = document.createElement.bind(document)
    document.createElement = function (tag: string, options?: ElementCreationOptions) {
      if (tag === 'p' && ++count === 500) {
        setTimeout(() => { document.body.dataset.firstYield = String(count) }, 0)
      }
      return original(tag, options)
    }
  })
  const text = '<p>Record</p>'.repeat(12000) + '<p>Last record</p>'
  await page.locator('#file').setInputFiles(await illustrated(text))
  await expect(page.locator('#content p').last()).toHaveText('Last record', { timeout: 15_000 })
  await expect(page.locator('body')).toHaveAttribute('data-first-yield', /\d+/)
  expect(Number(await page.locator('body').getAttribute('data-first-yield'))).toBeLessThan(12_000)
})
