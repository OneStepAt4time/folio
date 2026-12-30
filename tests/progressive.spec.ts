import { Buffer } from 'node:buffer'
import { open, rm, stat } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { TextReader, Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js'
import { makeEpub } from './fixtures'

const MiB = 1024 * 1024
const firstLine = 'The ship left Québec at dawn.'
const lastLine = 'At last, dry land!'

/** Cross both previous size limits without sending a large buffer through Playwright. */
async function writeLargeBook(path: string) {
  const { buffer } = await makeEpub(3)
  const file = await open(path, 'wx')
  try {
    const stream = new WritableStream<Uint8Array>({ write: chunk => file.writeFile(chunk) })
    const zip = new ZipWriter(stream, { useWebWorkers: false })
    await zip.appendZip(new Uint8ArrayReader(buffer))

    // Keep each entry below the expansion ratio guard. Store 64 MiB verbatim
    // and compress 128 MiB of additional resources the reader never needs.
    const block = new Uint8Array(4 * MiB)
    for (let offset = 0; offset < block.length; offset += 64 * 1024) block.set(buffer, offset)
    for (let i = 0; i < 48; i++) {
      await zip.add(`resources/${i}.bin`, new Uint8ArrayReader(block), { level: i < 16 ? 0 : 6 })
    }
    await zip.close()
  } finally {
    await file.close()
  }
}

test('a large book opens and resumes at phone width without a whole-file buffer', async ({ page }, testInfo) => {
  const path = testInfo.outputPath('large.epub')
  try {
    await writeLargeBook(path)
    expect((await stat(path)).size).toBeGreaterThan(64 * MiB)
    await page.setViewportSize({ width: 390, height: 844 })
    // Apply the same guard to both the file picker and the restored library copy.
    await page.addInitScript(limit => {
      File.prototype.arrayBuffer = function () {
        if (this.size > limit) throw new Error('Attempted to buffer the whole EPUB on the main thread.')
        return Blob.prototype.arrayBuffer.call(this)
      }
    }, 64 * MiB)
    await page.goto('./index.html')
    await page.locator('#file').setInputFiles(path)
    await expect(page.getByText(firstLine)).toBeInViewport()
    await page.getByRole('link', { name: 'Go ashore' }).click()
    await expect(page.getByText(lastLine)).toBeInViewport()
    // Saving a large publication can finish after the first page appears.
    await page.getByRole('button', { name: 'Library' }).click()
    await expect(page.getByRole('dialog').getByText('Wind & Sea', { exact: true })).toBeVisible()
    await rm(path)
    await page.reload()
    await expect(page.getByText(lastLine)).toBeInViewport()
  } finally {
    await rm(path, { force: true })
  }
})

test('search finds a chapter before its first visit and allows a return to the opening', async ({ page }) => {
  await page.goto('./index.html')
  await page.locator('#file').setInputFiles(await makeEpub(3))
  await expect(page.getByText(firstLine)).toBeInViewport()
  await page.getByRole('button', { name: 'Search book' }).click()
  await page.getByRole('searchbox').fill('dry land')
  await page.getByRole('dialog').getByRole('button', { name: /dry land/ }).click()
  await expect(page.getByText(lastLine)).toBeInViewport()
  await page.getByRole('button', { name: 'Previous page' }).click()
  await expect(page.getByText(firstLine)).toBeInViewport()
  await expect(page.getByRole('img', { name: 'Harbor map' })).toHaveJSProperty('naturalWidth', 1)
})

test('a broken later chapter reports an error only when requested and leaves the first readable', async ({ page }) => {
  const { buffer, name, mimeType } = await makeEpub(3)
  const zip = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false })
  const broken = 'Book/Text/b.xhtml'
  await zip.appendZip(new Uint8ArrayReader(buffer), { filter: entry => entry.filename !== broken })
  await zip.add(broken, new TextReader('<html><body><p>Unfinished'))

  await page.goto('./index.html')
  await page.locator('#file').setInputFiles({ name, mimeType, buffer: Buffer.from(await zip.close()) })
  await expect(page.getByText(firstLine)).toBeInViewport()
  await page.getByRole('button', { name: /Landfall/ }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Could not open this chapter.' })).toBeVisible()
  await expect(page.getByText(firstLine)).toBeInViewport()
})

test('a renamed file keeps the bookmarks of a library created before progressive loading', async ({ page }) => {
  const { buffer, mimeType } = await makeEpub(3)
  await page.goto('./index.html')
  // Seed the earlier format: a whole-file SHA-256 key and no directory fingerprint.
  await page.evaluate(async bytes => {
    const data = Uint8Array.from(bytes)
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
    const id = Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('')
    const location = { chapter: 1, offset: 0 }
    localStorage.setItem('folio.v1.' + id, JSON.stringify({ location, marks: [location] }))
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('folio', 1)
      request.onupgradeneeded = () => {
        request.result.createObjectStore('books')
        request.result.createObjectStore('files')
      }
      request.onerror = () => reject(new Error('Could not open the fixture database'))
      request.onsuccess = () => {
        const db = request.result
        const tx = db.transaction(['books', 'files'], 'readwrite')
        tx.objectStore('books').put({ id, title: 'Wind & Sea', author: 'Léna Reed' }, id)
        tx.objectStore('files').put(new File([data], 'book.epub'), id)
        tx.oncomplete = () => { db.close(); resolve() }
        tx.onabort = () => reject(new Error('Could not insert the fixture'))
      }
    })
  }, Array.from(buffer))
  await page.locator('#file').setInputFiles({ name: 'renamed.epub', mimeType, buffer })
  await expect(page.getByText(lastLine)).toBeInViewport()
  await expect(page.getByRole('button', { name: 'Bookmark this position', pressed: true })).toBeVisible()
  await page.getByRole('button', { name: 'Library' }).click()
  await expect(page.getByRole('dialog').getByText('Wind & Sea', { exact: true })).toHaveCount(1)
})

test('switching to the sample releases the EPUB worker', async ({ page }) => {
  await page.goto('./index.html')
  await page.locator('#file').setInputFiles(await makeEpub(3))
  await expect(page.getByText(firstLine)).toBeInViewport()
  expect(page.workers()).toHaveLength(1)
  await page.getByRole('button', { name: 'Library' }).click()
  await page.getByRole('button', { name: /Around the World in Eighty Days/ }).click()
  await expect(page.getByRole('heading', { name: 'Mr. Phileas Fogg' })).toBeVisible()
  await expect.poll(() => page.workers().length).toBe(0)
})
