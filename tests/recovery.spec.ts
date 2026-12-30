import { expect, test, type Page } from '@playwright/test'
import { makeEpub } from './fixtures'

const imported = 'Wind & Sea'
const sample = 'Around the World in Eighty Days'

async function open(page: Page) {
  await page.goto('./index.html')
  await expect(page.locator('#content')).not.toBeEmpty()
}

test('a blocked upgrade explains how to release the other connection', async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('held')) return
    sessionStorage.setItem('held', 'yes')
    const request = indexedDB.open('folio', 1)
    request.onsuccess = () => document.addEventListener('release', () => request.result.close(), { once: true })
  })
  await open(page)
  await expect(page.locator('#storage-state')).toContainText('Close other Folio tabs')
  await page.evaluate(() => document.dispatchEvent(new Event('release')))
  await page.reload()
  await expect(page.locator('#content')).not.toBeEmpty()
  await expect(page.locator('#storage-state')).toBeEmpty()
})

test('an incomplete v1 library upgrades without losing a Blob or its bookmarks', async ({ page }) => {
  const { buffer } = await makeEpub(3)
  await page.addInitScript(bytes => {
    const id = 'a'.repeat(64)
    const location = { chapter: 1, offset: 0 }
    const request = indexedDB.open('folio', 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('books').put({ id, title: 'Wind & Sea', author: 'Léna Reed' }, id)
      request.result.createObjectStore('files').put(new Blob([Uint8Array.from(bytes)]), id)
      localStorage.setItem('folio.v1.current', JSON.stringify(id))
      localStorage.setItem('folio.v1.' + id, JSON.stringify({ location, marks: [location] }))
    }
    request.onsuccess = () => request.result.close()
  }, Array.from(buffer))
  await open(page)
  await expect(page.getByText('At last, dry land!')).toBeInViewport()
  await expect(page.locator('#bookmark')).toHaveAttribute('aria-pressed', 'true')
  await page.reload()
  await expect(page.getByText('At last, dry land!')).toBeInViewport()
  await expect(page.locator('#bookmark')).toHaveAttribute('aria-pressed', 'true')
})

test('an incomplete v2 database adds missing stores without resetting existing data', async ({ page }) => {
  await page.addInitScript(() => {
    const request = indexedDB.open('folio', 2)
    request.onupgradeneeded = () => {
      const reading = request.result.createObjectStore('reading')
      const location = { chapter: 1, offset: 0 }
      reading.put({ schema: 2, renderer: 2, location, marks: [location] }, 'verne-en-towle')
    }
    request.onsuccess = () => request.result.close()
  })
  await open(page)
  await expect(page.locator('#chapter-count')).toHaveText(/Chapter 2 /)
  await expect(page.locator('#bookmark')).toHaveAttribute('aria-pressed', 'true')
  await page.locator('#file').setInputFiles(await makeEpub(3))
  await expect(page.locator('#book-title')).toHaveText(imported)
  await page.locator('#library').click()
  await expect(page.locator('#books').getByText(imported)).toBeVisible()
})

test('an unknown renderer never silently applies old chapter offsets', async ({ page }) => {
  await open(page)
  await page.evaluate(() => {
    const location = { chapter: 8, offset: 30 }
    localStorage.setItem('folio.v1.verne-en-towle', JSON.stringify({ schema: 2, renderer: 99, location, marks: [location] }))
  })
  await page.reload()
  await expect(page.locator('#chapter-count')).toHaveText(/Chapter 1 /)
  await expect(page.locator('#storage-state')).toContainText(/different book layout/)
  await expect(page.locator('#bookmark')).toHaveAttribute('aria-pressed', 'false')
})

test('two files dropped together receive one explicit refusal', async ({ page }) => {
  await open(page)
  const { buffer } = await makeEpub(3)
  const transfer = await page.evaluateHandle(bytes => {
    const data = new DataTransfer()
    for (const name of ['first.epub', 'second.epub']) data.items.add(new File([Uint8Array.from(bytes)], name))
    return data
  }, Array.from(buffer))
  await page.locator('body').dispatchEvent('drop', { dataTransfer: transfer })
  await expect(page.locator('#notice')).toContainText('one EPUB at a time')
  await expect(page.locator('#book-title')).toHaveText(sample)
})

test('denied local storage is visible and IndexedDB keeps bookmarks usable', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Denied', 'SecurityError') } })
  })
  await open(page)
  await expect(page.locator('#storage-state')).toContainText(/permissions/)
  await page.locator('#bookmark').click()
  await page.reload()
  await expect(page.locator('#bookmark')).toHaveAttribute('aria-pressed', 'true')
})

test('failure to access IndexedDB keeps sample and EPUB session changes separate', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', { get() { throw new DOMException('Denied', 'NotAllowedError') } })
  })
  await open(page)
  await page.locator('#bookmark').click()
  await expect(page.locator('#storage-state')).toContainText(/not saved/i)
  await page.locator('#file').setInputFiles(await makeEpub(3))
  await expect(page.locator('#book-title')).toHaveText(imported)
  await expect(page.locator('#bookmark')).toHaveAttribute('aria-pressed', 'false')
  await page.locator('#library').click()
  await page.locator('#books').getByText(sample).click()
  await expect(page.locator('#bookmark')).toHaveAttribute('aria-pressed', 'true')
})
