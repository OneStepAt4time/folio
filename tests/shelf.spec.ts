import { expect, test } from '@playwright/test'
import { makeEpub, png } from './fixtures'

test('a large shelf reads metadata and only visible thumbnails, with deterministic search and sorting', async ({ page }, testInfo) => {
  await page.goto('./index.html')
  await expect(page.locator('#content')).not.toBeEmpty()
  await page.evaluate(async bytes => {
    const cover = new Blob([new Uint8Array(1024 * 1024)], { type: 'image/png' })
    const small = new Blob([Uint8Array.from(bytes)], { type: 'image/png' })
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('folio')
      request.onerror = () => reject(new Error('Could not open database'))
      request.onsuccess = () => {
        const db = request.result
        const tx = db.transaction(['books', 'covers', 'files'], 'readwrite')
        for (let i = 1; i <= 200; i++) {
          const id = i.toString(16).padStart(64, '0')
          tx.objectStore('books').put({
            id, title: `Voyage ${i}`, author: i === 51 ? 'Léna Reed' : `Alice ${201 - i}`, added: 201 - i, opened: i,
          }, id)
          tx.objectStore('files').put(new Blob(['reserved']), id)
          tx.objectStore('covers').put(i === 200 ? small : cover, id)
        }
        tx.oncomplete = () => { db.close(); resolve() }
        tx.onabort = () => reject(new Error('Could not seed shelf'))
      }
    })
    let images = 0
    const get = Reflect.get(IDBObjectStore.prototype, 'get')
    const getAll = Reflect.get(IDBObjectStore.prototype, 'getAll')
    const cursor = Reflect.get(IDBObjectStore.prototype, 'openCursor')
    IDBObjectStore.prototype.get = function (key) {
      if (this.name === 'files') document.body.dataset.epubRead = 'yes'
      if (this.name === 'covers') document.body.dataset.images = String(++images)
      return get.call(this, key)
    }
    IDBObjectStore.prototype.getAll = function (...args) {
      document.body.dataset.eager = this.name
      return getAll.apply(this, args)
    }
    IDBObjectStore.prototype.openCursor = function (...args) {
      if (this.name === 'files') document.body.dataset.epubRead = 'yes'
      return cursor.apply(this, args)
    }
  }, Array.from(png))
  const start = await page.evaluate(() => performance.now())
  await page.locator('#library').click()
  const books = page.locator('#books strong')
  await expect(books).toHaveCount(24)
  const elapsed = await page.evaluate(() => performance.now()) - start
  await expect(books.first()).toHaveText('Voyage 200')
  await expect(page.locator('#books img').first()).toHaveJSProperty('naturalWidth', 1)
  const images = Number(await page.locator('body').getAttribute('data-images'))
  await testInfo.attach('shelf-200', { body: JSON.stringify({ elapsed, images }), contentType: 'application/json' })
  expect(elapsed).toBeLessThan(5000)
  expect(images).toBeGreaterThan(0)
  expect(images).toBeLessThan(24)
  await page.locator('#library-next').click()
  await expect(books.first()).toHaveText('Voyage 176')
  await page.locator('#library-sort').selectOption('added')
  await expect(books.first()).toHaveText('Voyage 1')
  await page.locator('#library-sort').selectOption('title')
  await expect(books.first()).toHaveText('Around the World in Eighty Days')
  await page.locator('#library-sort').selectOption('author')
  await expect(books.first()).toHaveText('Voyage 200')
  await page.locator('#library-search').fill('lena')
  await expect(books).toHaveText(['Voyage 51'])
  await page.locator('#library-search').fill('no such title')
  await expect(page.locator('#library-range')).toHaveText('No matching books')
  await expect(page.locator('body')).not.toHaveAttribute('data-epub-read')
  await expect(page.locator('body')).not.toHaveAttribute('data-eager')
})

test('repair targets the physical key of a mismatched entry and leaves the other book readable', async ({ page }) => {
  const { buffer } = await makeEpub(3)
  await page.addInitScript(bytes => {
    const request = indexedDB.open('folio', 1)
    request.onupgradeneeded = () => {
      const id = 'a'.repeat(64)
      const books = request.result.createObjectStore('books')
      const files = request.result.createObjectStore('files')
      books.put({ id, title: 'Wind & Sea', author: 'Léna Reed' }, id)
      books.put({ id, title: 'Mismatch', author: '' }, 'b'.repeat(64))
      for (const token of ['a', 'b', 'c']) files.put(new Blob([Uint8Array.from(bytes)]), token.repeat(64))
    }
    request.onsuccess = () => request.result.close()
  }, Array.from(buffer))
  await page.goto('./index.html')
  await page.locator('#library').click()
  await expect(page.locator('#library-help')).toContainText('incomplete')
  await expect(page.locator('#books')).not.toContainText('Mismatch')
  for (const token of ['b', 'c']) {
    await page.getByRole('button', { name: 'Remove Damaged record ' + token.repeat(10) }).click()
    await page.locator('#remove').click()
    await expect(page.locator('#confirm')).toBeHidden()
  }
  await expect(page.locator('#library-help')).toBeEmpty()
  await page.locator('#books').getByText('Wind & Sea').click()
  await expect(page.getByText('The ship left Québec at dawn.')).toBeInViewport()
  expect(await page.evaluate(() => new Promise<IDBValidKey[]>((resolve, reject) => {
    const db = indexedDB.open('folio')
    db.onerror = () => reject(new Error('Database failed'))
    db.onsuccess = () => {
      const keys = db.result.transaction('files').objectStore('files').getAllKeys()
      keys.onsuccess = () => { db.result.close(); resolve(keys.result) }
    }
  }))).toEqual(['a'.repeat(64)])
})

test('library controls stay reachable in a narrow, short window', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 360 })
  await page.goto('./index.html')
  await page.locator('#library').click()
  await page.getByText('Storage and backup', { exact: true }).click()
  await page.locator('#library-search').fill('verne')
  await page.locator('#books').getByRole('button', { name: /Around the World/ }).focus()
  await expect(page.locator('#books').getByRole('button')).toBeInViewport()
  const overflow = await page.locator('#shelf').evaluate(el => el.scrollWidth - el.clientWidth)
  expect(overflow).toBeLessThanOrEqual(1)
})
