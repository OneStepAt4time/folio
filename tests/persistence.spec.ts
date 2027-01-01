import { expect, test, type Page } from '@playwright/test'
import { makeEpub } from './fixtures'

const sample = 'Around the World in Eighty Days'
const imported = 'Wind & Sea'

async function open(page: Page) {
  await page.goto('./index.html')
  await expect(page.locator('#content')).not.toBeEmpty()
}

async function library(page: Page) {
  await page.locator('#library').click()
  return page.locator('#books')
}

async function remove(page: Page) {
  await (await library(page)).getByRole('button', { name: 'Remove Wind & Sea' }).click()
  await page.locator('#remove').click()
  await expect(page.locator('#confirm')).not.toBeVisible()
}

async function returnToSample(page: Page) {
  const shelf = await library(page)
  await expect(shelf.getByText(imported, { exact: true })).toBeVisible()
  await shelf.getByRole('button', { name: new RegExp(sample) }).click()
  await expect(page.locator('#book-title')).toHaveText(sample)
}

test('removing a book while its worker is opening it cannot restore it as current', async ({ page }) => {
  await open(page)
  await page.locator('#file').setInputFiles(await makeEpub(3))
  await returnToSample(page)
  await page.evaluate(() => {
    const post = Reflect.get(Worker.prototype, 'postMessage')
    Worker.prototype.postMessage = function (message: unknown) {
      if (!(message instanceof File)) { post.call(this, message); return }
      document.body.dataset.paused = 'yes'
      document.addEventListener('resume', () => post.call(this, message), { once: true })
    }
  })
  await (await library(page)).getByRole('button', { name: /^Wind & Sea/ }).click()
  await expect(page.locator('body')).toHaveAttribute('data-paused', 'yes')
  await remove(page)
  await page.evaluate(() => document.dispatchEvent(new Event('resume')))
  await expect.poll(() => page.workers().length).toBe(0)
  await expect(page.locator('#book-title')).toHaveText(sample)
  await page.reload()
  await expect(page.locator('#book-title')).toHaveText(sample)
  await expect((await library(page)).getByText(imported)).toHaveCount(0)
})

test('a second tab turning pages preserves a bookmark and its removal', async ({ page, context }) => {
  const other = await context.newPage()
  await open(page)
  await open(other)
  await page.locator('#bookmark').click()
  await other.locator('#next').click()
  await page.reload()
  await expect(page.locator('#progress')).toHaveValue('2')
  await page.locator('#saved').click()
  await expect(page.locator('#marks > div:not(.empty)')).toHaveCount(1)
  await page.locator('#marks button').last().click()
  await other.locator('#next').click()
  await other.reload()
  await expect(other.locator('#progress')).toHaveValue('3')
  await other.locator('#saved').click()
  await expect(other.getByText('No bookmarks yet')).toBeVisible()
})

test('a missing current pointer is repaired once, without retrying on the next launch', async ({ page }) => {
  await open(page)
  await page.evaluate(() => localStorage.setItem('folio.v1.current', JSON.stringify('a'.repeat(64))))
  await page.reload()
  await expect(page.locator('#notice')).toContainText(/missing/)
  expect(await page.evaluate(() => localStorage.getItem('folio.v1.current'))).toBeNull()
  await page.reload()
  await expect(page.locator('#content')).not.toBeEmpty()
  await expect(page.locator('#notice')).toBeEmpty()
  await expect(page.locator('#book-title')).toHaveText(sample)
})

test('quota failures keep a visible unsaved status and recover on a successful write', async ({ page }) => {
  await open(page)
  await page.evaluate(() => {
    const set = Reflect.get(Storage.prototype, 'setItem')
    const put = Reflect.get(IDBObjectStore.prototype, 'put')
    const fail = () => { throw new DOMException('Full', 'QuotaExceededError') }
    Storage.prototype.setItem = fail
    IDBObjectStore.prototype.put = fail
    document.addEventListener('recover', () => {
      Storage.prototype.setItem = set
      IDBObjectStore.prototype.put = put
    })
  })
  await page.locator('#next').click()
  await page.locator('#bookmark').click()
  await expect(page.locator('#storage-state')).toContainText(/not saved/i)
  await page.evaluate(() => document.dispatchEvent(new Event('recover')))
  await page.locator('#prev').click()
  await expect(page.locator('#storage-state')).toBeEmpty()
  await page.reload()
  await page.locator('#saved').click()
  await expect(page.locator('#marks > div:not(.empty)')).toHaveCount(1)
})

test('impossible offsets and duplicate bookmarks recover independently of valid marks', async ({ page }) => {
  await open(page)
  await page.evaluate(() => {
    const location = { chapter: 0, offset: 10_000_000 }
    const valid = { chapter: 0, offset: 3 }
    localStorage.setItem('folio.v1.verne-en-towle', JSON.stringify({ location, marks: [location, valid, valid] }))
  })
  await page.reload()
  await expect(page.locator('#progress')).toHaveValue('1')
  await page.locator('#saved').click()
  await expect(page.locator('#marks > div:not(.empty)')).toHaveCount(1)
})

test('permission denial during import permits temporary reading with specific advice', async ({ page }) => {
  await open(page)
  await page.evaluate(() => {
    const put = Reflect.get(IDBObjectStore.prototype, 'put')
    IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
      if (this.name === 'files') throw new DOMException('Denied', 'NotAllowedError')
      return put.call(this, value, key)
    }
  })
  await page.locator('#file').setInputFiles(await makeEpub(3))
  await expect(page.locator('#book-title')).toHaveText(imported)
  await expect(page.locator('#storage-state')).toContainText(/permission/i)
  await page.getByRole('link', { name: 'Go ashore' }).click()
  await expect(page.getByText('At last, dry land!')).toBeInViewport()
})
async function pauseChunk(page: Page) {
  await page.evaluate(() => {
    const read = Reflect.get(Blob.prototype, 'arrayBuffer')
    Blob.prototype.arrayBuffer = async function () {
      Blob.prototype.arrayBuffer = read
      document.body.dataset.saving = 'yes'
      await new Promise<void>(resolve => document.addEventListener('resume', () => resolve(), { once: true }))
      return read.call(this)
    }
  })
}

async function interruptCommit(page: Page, action: 'cancel' | 'open') {
  await page.evaluate(action => {
    const put = Reflect.get(IDBObjectStore.prototype, 'put')
    IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
      if (this.name === 'files' && typeof key === 'string') {
        IDBObjectStore.prototype.put = put
        // The manifest is durable, but the first import has not handled completion yet.
        const tx = this.transaction
        const finish = tx.oncomplete
        tx.oncomplete = event => {
          if (action === 'cancel') document.getElementById('cancel-import')?.click()
          else {
            const dataTransfer = new DataTransfer()
            dataTransfer.items.add(new File(['broken'], 'broken.epub'))
            document.dispatchEvent(new DragEvent('drop', { dataTransfer }))
          }
          finish?.call(tx, event)
        }
      }
      return put.call(this, value, key)
    }
  }, action)
  await page.locator('#file').setInputFiles(await makeEpub(3))
}

test('a failed second import cannot undo a book that just committed', async ({ page }) => {
  await open(page)
  await interruptCommit(page, 'open')
  await expect(page.locator('#notice')).toContainText('Invalid EPUB')
  await expect(page.locator('#book-title')).toHaveText(imported)
  await page.getByRole('link', { name: 'Go ashore' }).click()
  await expect(page.getByText('At last, dry land!')).toBeInViewport()
  await page.goto('about:blank')
  await open(page)
  await expect(page.getByText('At last, dry land!')).toBeInViewport()
})

test('explicit cancellation still rolls back the just-committed import', async ({ page }) => {
  await open(page)
  await interruptCommit(page, 'cancel')
  await expect(page.locator('#import')).toBeHidden()
  await expect(page.locator('#book-title')).toHaveText(sample)
  await expect.poll(() => page.workers().length).toBe(0)
  await page.reload()
  await expect(page.locator('#book-title')).toHaveText(sample)
  await expect((await library(page)).getByText(imported)).toHaveCount(0)
})

test('cancelling a reattachment preserves the restored entry and its bookmarks', async ({ page, browser }) => {
  const book = await makeEpub(3)
  await open(page)
  await page.locator('#file').setInputFiles(book)
  await page.getByRole('link', { name: 'Go ashore' }).click()
  await expect(page.getByText('At last, dry land!')).toBeInViewport()
  await page.locator('#bookmark').click()
  await library(page)
  await page.getByText('Storage and backup', { exact: true }).click()
  const download = page.waitForEvent('download')
  await page.locator('#backup-download').click()
  const backup = await (await download).path()
  const restored = await browser.newPage({ offline: true })
  try {
    await open(restored)
    await library(restored)
    await restored.getByText('Storage and backup', { exact: true }).click()
    await restored.locator('#backup-file').setInputFiles(backup)
    await restored.locator('#backup-confirm').click()
    await expect(restored.locator('#books')).toContainText('Reopen original EPUB')
    await restored.keyboard.press('Escape')
    await interruptCommit(restored, 'cancel')
    await expect(restored.locator('#import')).toBeHidden()
    await expect.poll(() => restored.workers().length).toBe(0)
    await restored.reload()
    await expect(await library(restored)).toContainText('Reopen original EPUB')
    await restored.keyboard.press('Escape')
    await restored.locator('#file').setInputFiles(book)
    await expect(restored.getByText('At last, dry land!')).toBeInViewport()
    await expect(restored.locator('#bookmark')).toHaveAttribute('aria-pressed', 'true')
  } finally { await restored.close() }
})

test('cancelling while a chunk is being read leaves no saved copy or active worker', async ({ page }) => {
  await open(page)
  await pauseChunk(page)
  await page.locator('#file').setInputFiles(await makeEpub(3))
  await expect(page.locator('body')).toHaveAttribute('data-saving', 'yes')
  await expect(page.locator('#book-title')).toHaveText(imported)
  const cancel = page.getByRole('button', { name: 'Cancel import' })
  await expect(cancel).toBeVisible()
  await cancel.click()
  await page.evaluate(() => document.dispatchEvent(new Event('resume')))
  await expect.poll(() => page.workers().length).toBe(0)
  await expect(page.locator('#book-title')).toHaveText(sample)
  await page.reload()
  await expect(page.locator('#book-title')).toHaveText(sample)
  await expect((await library(page)).getByText(imported)).toHaveCount(0)
})

test('another tab deleting the same book wins over a paused import', async ({ page, context }) => {
  await open(page)
  const other = await context.newPage()
  await open(other)
  const book = await makeEpub(3)
  await pauseChunk(page)
  await page.locator('#file').setInputFiles(book)
  await expect(page.locator('body')).toHaveAttribute('data-saving', 'yes')
  await other.locator('#file').setInputFiles(book)
  await expect(other.locator('#book-title')).toHaveText(imported)
  await remove(other)
  await page.evaluate(() => document.dispatchEvent(new Event('resume')))
  await expect(page.locator('#book-title')).toHaveText(sample)
  await page.reload()
  await expect(page.locator('#book-title')).toHaveText(sample)
  await expect((await library(page)).getByText(imported)).toHaveCount(0)
})
test('a stale tab cannot recreate progress after another tab deletes and reimports the EPUB', async ({ page, context }) => {
  await open(page)
  const book = await makeEpub(3)
  await page.locator('#file').setInputFiles(book)
  await expect((await library(page)).getByText(imported)).toBeVisible()
  await page.keyboard.press('Escape')
  const stale = await context.newPage()
  // Suppress live updates. The database transaction must defend itself.
  await stale.addInitScript(() => { Reflect.deleteProperty(window, 'BroadcastChannel') })
  await open(stale)
  await expect(stale.locator('#book-title')).toHaveText(imported)
  await remove(page)
  await expect(page.locator('#book-title')).toHaveText(sample)
  await page.locator('#file').setInputFiles(book)
  await expect((await library(page)).getByText(imported)).toBeVisible()
  await stale.locator('#bookmark').click()
  await expect(stale.locator('#book-title')).toHaveText(sample)
  await page.reload()
  await expect(page.locator('#book-title')).toHaveText(imported)
  await expect(page.locator('#bookmark')).toHaveAttribute('aria-pressed', 'false')
})

test('interleaved edits to different marks retain both and keep the latest page turn', async ({ page, context }) => {
  await open(page)
  const other = await context.newPage()
  await open(other)
  await other.locator('#next').click()
  await Promise.all([page.locator('#bookmark').click(), other.locator('#bookmark').click()])
  await page.reload()
  await expect(page.locator('#progress')).toHaveValue('2')
  await page.locator('#saved').click()
  await expect(page.locator('#marks > div:not(.empty)')).toHaveCount(2)
})

test('a legacy offset within the file limit is checked against the actual chapter', async ({ page }) => {
  await open(page)
  await page.evaluate(() => {
    const location = { chapter: 0, offset: 200_000 }
    localStorage.setItem('folio.v1.verne-en-towle', JSON.stringify({
      location, marks: [location, { chapter: 0, offset: 105 }],
    }))
  })
  await page.reload()
  await expect(page.locator('#progress')).toHaveValue('1')
  await page.locator('#saved').click()
  await expect(page.locator('#marks > div:not(.empty)')).toHaveCount(1)
  await page.reload()
  await page.locator('#saved').click()
  await expect(page.locator('#marks > div:not(.empty)')).toHaveCount(1)
})
test('reload behind a busy database preserves an in-flight turn and a queued bookmark', async ({ page, context }) => {
  await open(page)
  const other = await context.newPage()
  await open(other)
  const blocker = await other.evaluateHandle(() => new Promise<() => void>((resolve, reject) => {
    const request = indexedDB.open('folio')
    request.onerror = () => reject(new Error('Cannot open database'))
    request.onsuccess = () => {
      const db = request.result
      const tx = db.transaction('reading', 'readwrite')
      const until = performance.now() + 10_000
      let active = true
      function hold() {
        if (active && performance.now() < until) tx.objectStore('reading').count().onsuccess = hold
      }
      tx.oncomplete = () => db.close()
      tx.objectStore('reading').count().onsuccess = () => {
        hold()
        resolve(() => { active = false })
      }
    }
  }))
  try {
    await page.locator('#next').click()
    await page.locator('#bookmark').click()
    await expect(page.locator('#progress')).toHaveValue('2')
    await expect(page.locator('#bookmark')).toHaveAttribute('aria-pressed', 'true')
    await page.reload()
  } finally { await blocker.evaluate(release => release()) }
  await expect(page.locator('#progress')).toHaveValue('2')
  await expect(page.locator('#bookmark')).toHaveAttribute('aria-pressed', 'true')
  await page.reload()
  await expect(page.locator('#progress')).toHaveValue('2')
  await expect(page.locator('#bookmark')).toHaveAttribute('aria-pressed', 'true')
})
test('an acknowledged journal entry cannot undo a later removal from another tab', async ({ page, context }) => {
  await open(page)
  const journal = await page.evaluate(() => {
    document.getElementById('bookmark')?.click()
    return sessionStorage.getItem('folio.v2.pending.verne-en-towle')
  })
  expect(journal).toBeTruthy()
  const other = await context.newPage()
  await open(other)
  await expect(other.locator('#bookmark')).toHaveAttribute('aria-pressed', 'true')
  await other.locator('#bookmark').click()
  await expect(page.locator('#bookmark')).toHaveAttribute('aria-pressed', 'false')
  // Simulate unloading between durable commit and the acknowledgement callback.
  await page.evaluate(value => {
    if (value) sessionStorage.setItem('folio.v2.pending.verne-en-towle', value)
  }, journal)
  await page.reload()
  await expect(page.locator('#content')).not.toBeEmpty()
  await expect(page.locator('#bookmark')).toHaveAttribute('aria-pressed', 'false')
  expect(await page.evaluate(() => sessionStorage.getItem('folio.v2.pending.verne-en-towle'))).toBeNull()
})
