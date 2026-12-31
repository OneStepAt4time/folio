import { Buffer } from 'node:buffer'
import { expect, test } from '@playwright/test'
import { TextReader, Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js'
import { makeEpub } from './fixtures'

async function withText(content: string) {
  const { name, mimeType, buffer } = await makeEpub(3)
  const zip = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false })
  const path = 'Book/Text/a.xhtml'
  await zip.appendZip(new Uint8ArrayReader(buffer), { filter: e => e.filename !== path })
  await zip.add(path, new TextReader('<html><body>' + content + '</body></html>'), { level: 0 })
  return { name, mimeType, buffer: Buffer.from(await zip.close()) }
}

test('block boundaries separate words without changing saved character offsets', async ({ page }) => {
  const start = '<h2>First</h2><p>Blue<strong>bell</strong></p><p>Evening<br/>mist</p>'
  const middle = '<ul><li>Sea</li><li>foam</li></ul><table><tr><td>Cold</td><td>water</td></tr></table>'
  const end = '<p>Map<img src="../Images/map.png" alt="Shore"/>Key</p>'
  await page.goto('./index.html')
  await page.locator('#file').setInputFiles(await withText(start + middle + end))
  await expect(page.getByText('First', { exact: true })).toBeVisible()
  await page.locator('#bookmark').click()
  await page.locator('#saved').click()
  await expect(page.locator('#marks')).toContainText('First Bluebell Evening mist Sea foam Cold water Map Key')
  await page.locator('#search').click()
  const query = page.locator('#query')
  await query.fill('BluebellEvening')
  await expect(page.locator('#matches')).toContainText('No results')
  await query.fill('Bluebell Evening mist Sea foam Cold water Map Key')
  await page.locator('#results button').click()
  await expect.poll(() => page.evaluate(() => {
    const range = CSS.highlights.get('found')?.values().next().value
    return range instanceof Range ? range.toString() : ''
  })).toBe('BluebellEveningmistSeafoamColdwaterMapKey')
})

test('replacing a rare search in a dense chapter leaves only the current result', async ({ page }) => {
  const paragraphs = Array.from({ length: 6000 }, (_, i) => '<p>Day ' + String(i) + ' at sea.</p>').join('')
  await page.goto('./index.html')
  await page.locator('#file').setInputFiles(await withText(paragraphs + '<p>Final observation</p>'))
  await expect(page.locator('#content p').first()).toHaveText('Day 0 at sea.')
  await page.locator('#search').click()
  await page.locator('#query').fill('Missing term')
  await expect(page.locator('#matches')).toContainText(/Searching|No results/)
  await page.locator('#query').fill('Final observation')
  await expect(page.locator('#results button')).toHaveCount(1)
  await page.locator('#results button').click()
  await expect(page.getByText('Final observation', { exact: true })).toBeInViewport()
  await page.reload()
  await expect(page.getByText('Final observation', { exact: true })).toBeInViewport()
})

test('a large single text node is scanned off-thread and can be superseded after dispatch', async ({ page }) => {
  await page.addInitScript(() => {
    window.Worker = class extends Worker {
      private scanning = false
      override postMessage(value: unknown, transfer: Transferable[] | StructuredSerializeOptions = []) {
        if (Array.isArray(transfer)) super.postMessage(value, transfer)
        else super.postMessage(value, transfer)
        if (!value || typeof value !== 'object' || !('term' in value) || value.term !== 'Obsolete') return
        this.scanning = true
        const input = document.querySelector<HTMLInputElement>('#query')
        if (input) {
          input.value = 'Last port'
          input.dispatchEvent(new Event('input'))
        }
      }
      override terminate() {
        if (this.scanning) document.body.dataset.cancelScan = 'yes'
        super.terminate()
      }
    }
  })
  await page.goto('./index.html')
  await page.locator('#file').setInputFiles(await withText('<p>Obsolete ' + 'Calm sea. '.repeat(60_000) + 'Last port</p>'))
  await expect(page.locator('#content p').first()).toContainText('Obsolete')
  await page.locator('#search').click()
  await page.locator('#query').fill('Obsolete')
  await expect(page.locator('body')).toHaveAttribute('data-cancel-scan', 'yes')
  await expect(page.locator('#results button')).toHaveCount(1)
  await expect(page.locator('#results mark')).toHaveText('Last port')
  await page.locator('#results button').click()
  await expect(page.locator('#content p')).toContainText('Last port')
  await expect(page.locator('#chapter-count')).toHaveText(/Part (\d+)\/\1$/)
})
