import { expect, test, type Page } from '@playwright/test'
import { publication } from './publication'

const metadata = '<title>Voyage</title><creator>Alex</creator><identifier>urn:test</identifier>'
const body = '<p>Leaving port</p>'.repeat(120)
const store = ['Book/a.xhtml']

async function seed(page: Page) {
  await page.goto('./index.html')
  await page.locator('#file').setInputFiles(await publication({ metadata, body }))
  await expect(page.locator('#book-title')).toHaveText('Voyage')
  await page.locator('#next').click()
  await page.locator('#bookmark').click()
  await page.locator('#library').click()
  await page.locator('#books').getByText('Around the World in Eighty Days').click()
  await expect(page.locator('#book-title')).toHaveText('Around the World in Eighty Days')
}

test('recompression offers a choice and confirmation preserves existing progress', async ({ page }) => {
  await seed(page)
  await page.locator('#file').setInputFiles(await publication({ metadata, body, store }))
  await expect(page.locator('#duplicate')).toBeVisible()
  await page.getByRole('button', { name: 'Use saved copy' }).click()
  await expect(page.locator('#book-title')).toHaveText('Voyage')
  await expect(page.locator('#progress')).toHaveValue('2')
  await expect(page.locator('#bookmark')).toHaveAttribute('aria-pressed', 'true')
  await page.locator('#library').click()
  await expect(page.locator('#books').getByText('Voyage')).toHaveCount(1)
})

test('declining a merge keeps both identical editions and their separate progress', async ({ page }) => {
  await seed(page)
  await page.locator('#file').setInputFiles(await publication({ metadata, body, store }))
  await page.getByRole('button', { name: 'Keep both' }).click()
  await expect(page.locator('#book-title')).toHaveText('Voyage')
  await expect(page.locator('#progress')).toHaveValue('1')
  await expect(page.locator('#bookmark')).toHaveAttribute('aria-pressed', 'false')
  await page.locator('#library').click()
  await expect(page.locator('#books').getByText('Voyage')).toHaveCount(2)
  await page.locator('#books').getByText('Voyage').last().click()
  await expect(page.locator('#progress')).toHaveValue('2')
  await expect(page.locator('#bookmark')).toHaveAttribute('aria-pressed', 'true')
})

test('a different chapter with the same identifier remains a separate edition', async ({ page }) => {
  await seed(page)
  await page.locator('#file').setInputFiles(await publication({ metadata, body: '<p>New edition</p>' }))
  await expect(page.getByText('New edition')).toBeInViewport()
  await expect(page.locator('#duplicate')).toBeHidden()
  await page.locator('#library').click()
  await expect(page.locator('#books').getByText('Voyage')).toHaveCount(2)
})
test('a changed chapter split preserves old offsets for recovery without silently applying them', async ({ page }) => {
  const { buffer } = await publication({
    metadata,
    body: '<p>Preface</p><section><h2 id="a">First</h2><h2 id="b">Second</h2></section>',
    manifest: '<item id="nav" properties="nav" media-type="application/xhtml+xml" href="toc.xhtml"/>',
    files: { 'Book/toc.xhtml': '<nav><a href="a.xhtml#b">Beta</a><a href="a.xhtml#a">Alpha</a></nav>' },
  })
  await page.addInitScript(bytes => {
    const request = indexedDB.open('folio', 1)
    request.onupgradeneeded = () => {
      const id = 'a'.repeat(64)
      const location = { chapter: 1, offset: 0 }
      request.result.createObjectStore('books').put({ id, title: 'Voyage', author: 'Alex' }, id)
      request.result.createObjectStore('files').put(new Blob([Uint8Array.from(bytes)]), id)
      localStorage.setItem('folio.v1.current', JSON.stringify(id))
      localStorage.setItem('folio.v1.' + id, JSON.stringify({ location, marks: [location] }))
    }
    request.onsuccess = () => request.result.close()
  }, Array.from(buffer))
  await page.goto('./index.html')
  await expect(page.getByText('Preface')).toBeInViewport()
  await expect(page.locator('#storage-state')).toContainText('different book layout')
  await expect(page.locator('#bookmark')).toHaveAttribute('aria-pressed', 'false')
  expect(await page.evaluate(() => new Promise<unknown>((resolve, reject) => {
    const db = indexedDB.open('folio')
    db.onerror = () => reject(new Error('Database failed'))
    db.onsuccess = () => {
      const old = db.result.transaction('recovery').objectStore('recovery').get('a'.repeat(64))
      old.onsuccess = () => { db.result.close(); resolve(old.result) }
    }
  }))).toEqual({ location: { chapter: 1, offset: 0 }, marks: [{ chapter: 1, offset: 0 }] })
})
