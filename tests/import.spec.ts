import { Buffer } from 'node:buffer'
import { expect, test } from '@playwright/test'
import { makeEpub } from './fixtures'

const openingLine = 'The ship left Québec at dawn.'

// Exercises the bundled reader, its worker and persisted state together.
test.beforeEach(async ({ page }) => {
  await page.goto('./index.html')
})

for (const version of [2, 3] as const) {
  test(`EPUB ${version} uses the spine for reading order and the table of contents for titles`, async ({ page }) => {
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: 'Open EPUB', exact: true }).click(),
    ])
    await chooser.setFiles(await makeEpub(version))

    await expect(page.getByRole('heading', { name: 'Wind & Sea' })).toBeVisible()
    await expect(page.getByText('Léna Reed')).toBeVisible()
    await expect(page.getByRole('navigation').getByRole('button')).toHaveText([/Setting Sail/, /Landfall/])
    await expect(page.getByText(openingLine)).toBeInViewport()
  })
}

test('following a chapter link updates the position restored on reload', async ({ page }) => {
  await page.locator('#file').setInputFiles(await makeEpub(3))
  await page.getByRole('link', { name: 'Go ashore' }).click()
  const destination = page.getByText('At last, dry land!')
  await expect(destination).toBeInViewport()

  await page.reload()
  await expect(destination).toBeInViewport()
})

test('renaming the same EPUB preserves its reading position and library entry', async ({ page }) => {
  const book = await makeEpub(3)
  const file = page.locator('#file')
  const library = page.getByRole('button', { name: 'Library' })
  await file.setInputFiles(book)
  await page.getByRole('link', { name: 'Go ashore' }).click()
  await library.click()
  await page.getByRole('button', { name: /Around the World in Eighty Days/ }).click()
  await expect(page.getByRole('heading', { name: 'Mr. Phileas Fogg' })).toBeInViewport()

  await file.setInputFiles({ ...book, name: 'renamed.epub' })
  await expect(page.getByText('At last, dry land!')).toBeInViewport()
  await library.click()
  await expect(page.getByRole('dialog').getByText('Wind & Sea', { exact: true })).toHaveCount(1)
})

test('the browser decodes local images and ignores remote and unsupported content', async ({ page }) => {
  const remoteRequests: string[] = []
  await page.context().route('https://example.invalid/**', async (route) => {
    remoteRequests.push(route.request().url())
    await route.abort()
  })

  await page.locator('#file').setInputFiles(await makeEpub(3, { includeExtras: true }))
  const content = page.getByRole('article')
  const map = content.getByRole('img', { name: 'Harbor map' })
  await expect(map).toHaveJSProperty('naturalWidth', 1)
  await expect(content.locator('img')).toHaveCount(1)
  await expect(content.locator('script')).toHaveCount(0)
  await expect(content).not.toContainText('hidden metadata')
  await expect(content.getByRole('link')).toHaveText(['Go ashore'])
  expect(remoteRequests).toEqual([])
})

test('dropping a file over the size limit leaves the reader usable', async ({ page }) => {
  const transfer = await page.evaluateHandle(() => {
    const data = new DataTransfer()
    const block = new Blob([new Uint8Array(1024 * 1024)])
    const blocks = Array.from({ length: 64 }, () => block)
    data.items.add(new File([...blocks, 'x'], 'oversized.epub'))
    return data
  })
  await page.locator('body').dispatchEvent('drop', { dataTransfer: transfer })
  await expect(page.getByRole('status').filter({ hasText: '64 MiB' })).toBeVisible()
  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(page.getByText(/^Page 2 of /)).toBeVisible()
})

for (const kind of ['mislabeled text', 'truncated ZIP'] as const) {
  test(`a ${kind} file reports an error without replacing the open book`, async ({ page }) => {
    const file = page.locator('#file')
    const book = await makeEpub(2)
    await file.setInputFiles(book)
    const start = page.getByText(openingLine)
    await expect(start).toBeInViewport()
    const buffer = kind === 'mislabeled text' ? Buffer.from('Notes') : book.buffer.subarray(0, 100)

    await file.setInputFiles({ ...book, name: 'broken.epub', buffer })
    await expect(page.getByRole('status').filter({ hasText: 'Invalid EPUB' })).toBeVisible()
    await expect(start).toBeInViewport()
  })
}
