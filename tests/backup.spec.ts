import { Buffer } from 'node:buffer'
import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { makeEpub } from './fixtures'

async function open(page: Page) {
  await page.goto('./index.html')
  await expect(page.locator('#content')).not.toBeEmpty()
}

async function settings(page: Page) {
  await page.locator('#library').click()
  await page.getByText('Storage and backup', { exact: true }).click()
}

async function download(page: Page) {
  const [backup] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('#backup-download').click(),
  ])
  return { name: backup.suggestedFilename(), mimeType: 'application/json', buffer: await readFile(await backup.path()) }
}

test('a fresh browser restores settings, the sample and an EPUB after reopening the original', async ({ browser, page }) => {
  const book = await makeEpub(3)
  await open(page)
  await page.locator('#next').click()
  await page.locator('#bookmark').click()
  await page.locator('#appearance').click()
  await page.locator('#larger').click()
  await page.keyboard.press('Escape')
  await page.locator('#file').setInputFiles(book)
  await page.getByRole('link', { name: 'Go ashore' }).click()
  await page.locator('#bookmark').click()
  await settings(page)
  await expect(page.locator('#books').getByText('Wind & Sea')).toBeVisible()
  const file = await download(page)
  expect(file.name).toBe('folio-backup.json')
  expect(file.buffer.toString()).not.toContain('application/epub')
  const fresh = await browser.newPage()
  try {
    await fresh.goto(page.url())
    await expect(fresh.locator('#content')).not.toBeEmpty()
    await settings(fresh)
    await fresh.locator('#backup-file').setInputFiles(file)
    await fresh.locator('#backup-confirm').click()
    await expect(fresh.locator('#backup-result')).toContainText('Backup merged')
    await expect(fresh.locator('#books')).toContainText('Reopen original EPUB')
    await fresh.keyboard.press('Escape')
    await expect(fresh.locator('#bookmark')).toHaveAttribute('aria-pressed', 'true')
    await fresh.locator('#appearance').click()
    await expect(fresh.locator('#size')).toHaveText('22 px')
    await fresh.keyboard.press('Escape')
    await fresh.locator('#file').setInputFiles(book)
    await expect(fresh.getByText('At last, dry land!')).toBeInViewport()
    await expect(fresh.locator('#bookmark')).toHaveAttribute('aria-pressed', 'true')
    await fresh.locator('#library').click()
    await expect(fresh.locator('#books')).not.toContainText('Reopen original EPUB')
  } finally { await fresh.close() }
})

test('malformed, future and corrupt backups leave the existing book untouched', async ({ page }) => {
  await open(page)
  await page.locator('#bookmark').click()
  await settings(page)
  const file = await download(page)
  const backup = file.buffer.toString()
  for (const text of ['{', backup.replace('"version":1', '"version":99'), backup.replace('"offset":0', '"offset":-1')]) {
    expect(text).not.toEqual(backup)
    await page.locator('#backup-file').setInputFiles({ ...file, buffer: Buffer.from(text) })
    await expect(page.locator('#backup-result')).toContainText('Invalid or incompatible')
    await expect(page.locator('#backup-confirm')).toBeHidden()
  }
  await page.reload()
  await expect(page.locator('#bookmark')).toHaveAttribute('aria-pressed', 'true')
})

test('merging the same backup keeps local position and unique bookmarks', async ({ page }) => {
  await open(page)
  await page.locator('#bookmark').click()
  await settings(page)
  const file = await download(page)
  await page.keyboard.press('Escape')
  await page.locator('#next').click()
  await page.locator('#bookmark').click()
  await page.locator('#library').click()
  await page.locator('#backup-file').setInputFiles(file)
  await page.locator('#backup-confirm').click()
  await expect(page.locator('#backup-result')).toContainText('Backup merged')
  await page.reload()
  await expect(page.locator('#progress')).toHaveValue('2')
  await page.locator('#saved').click()
  await expect(page.locator('#marks > div:not(.empty)')).toHaveCount(2)
})

test('an offline session can export unsaved bookmarks even when storage is denied', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', { get() { throw new DOMException('Denied', 'NotAllowedError') } })
  })
  await open(page)
  await page.locator('#bookmark').click()
  await settings(page)
  const file = await download(page)
  expect(file.buffer.toString()).toContain('"marks":[{"chapter":0')
  await expect(page.locator('#backup-result')).toContainText('Only this session')
})

for (const granted of [true, false]) {
  test(`persistence ${granted ? 'granted' : 'denied'} still reports estimated storage`, async ({ page }) => {
    await page.addInitScript(persist => {
      let requested = false
      Object.defineProperty(navigator, 'storage', { value: {
        persisted: () => Promise.resolve(requested && persist),
        persist: () => {
          document.body.dataset.requested = 'yes'
          requested = true
          return Promise.resolve(persist)
        },
        estimate: () => Promise.resolve({ usage: 1024 * 1024, quota: 4 * 1024 * 1024 }),
      } })
    }, granted)
    await open(page)
    await page.locator('#file').setInputFiles(await makeEpub(3))
    await expect(page.locator('body')).toHaveAttribute('data-requested', 'yes')
    await settings(page)
    await expect(page.locator('#storage-usage')).toContainText('1.0 of 4.0 MiB')
    await expect(page.locator('#storage-usage')).toContainText(granted ? 'Persistent storage granted' : 'Keep a backup')
  })
}
