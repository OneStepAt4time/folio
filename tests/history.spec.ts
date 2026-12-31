import { expect, test } from '@playwright/test'
import { makeEpub } from './fixtures'

test('reader controls wait for the first chapter while the library opens', async ({ page }) => {
  // Hold the first real database open request at its success event.
  await page.addInitScript(() => {
    const open = indexedDB.open.bind(indexedDB)
    indexedDB.open = (name, version) => {
      Reflect.deleteProperty(indexedDB, 'open')
      const request = open(name, version)
      request.addEventListener('success', event => {
        event.stopImmediatePropagation()
        document.addEventListener('resume', () => request.dispatchEvent(new Event('success')), { once: true })
        document.documentElement.dataset.waiting = 'yes'
      }, { once: true })
      return request
    }
  })
  await page.goto('./index.html')
  await expect(page.locator('html')).toHaveAttribute('data-waiting', 'yes')
  await page.keyboard.press('PageDown')
  await expect(page.getByRole('article')).toBeEmpty()
  await expect(page.getByRole('button', { name: 'Next page' })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Bookmark this position' })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Search book' })).toBeDisabled()
  await expect(page.getByRole('slider')).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Open EPUB' })).toBeEnabled()
  await page.evaluate(() => document.dispatchEvent(new Event('resume')))
  await page.getByRole('heading', { name: 'Mr. Phileas Fogg' }).waitFor()
  await page.evaluate(() => document.fonts.ready)
  await page.keyboard.press('PageDown')
  await expect(page.getByRole('slider')).toHaveValue('2')
  await expect(page.getByRole('button', { name: 'Bookmark this position' })).toBeEnabled()
})

test('Back, Forward and a copied reading link recover pages without opening other chapters', async ({ page, context }) => {
  await page.goto('./index.html')
  await page.getByRole('heading', { name: 'Mr. Phileas Fogg' }).waitFor()
  await page.evaluate(() => document.fonts.ready)
  await expect(page.getByText('0% of book', { exact: true })).toBeVisible()
  await page.keyboard.press('PageDown')
  await expect(page.getByRole('slider')).toHaveValue('2')
  await expect(page).toHaveURL(/#folio=1\/verne-en-towle\/0\/[1-9]\d*$/)
  const link = page.url()
  await page.getByRole('button', { name: /The Wager/ }).click()
  await expect(page.getByText('Chapter 3 of 37')).toBeVisible()
  await expect(page.getByText('5% of book', { exact: true })).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('slider')).toHaveValue('2')
  await expect(page.getByText('Chapter 1 of 37')).toBeVisible()
  await page.goForward()
  await expect(page.getByText('Chapter 3 of 37')).toBeVisible()
  const other = await context.newPage()
  await other.goto(link)
  await expect(other.getByRole('slider')).toHaveValue('2')
  await expect(other.getByText('Chapter 1 of 37')).toBeVisible()
})

test('a reload keeps the saved page if the fragment lags behind the history entry', async ({ page }) => {
  await page.goto('./index.html')
  await page.getByRole('heading', { name: 'Mr. Phileas Fogg' }).waitFor()
  await page.evaluate(() => document.fonts.ready)
  const first = page.url()
  await page.keyboard.press('PageDown')
  const progress = page.getByRole('slider')
  await expect(progress).toHaveValue('2')
  const second = page.url()
  expect(second).not.toBe(first)
  // Firefox can retain the earlier URL if replaceState races a reload.
  await page.evaluate(url => { history.replaceState(history.state, '', url) }, first)
  await page.reload()
  await expect(progress).toHaveValue('2')
  await expect(page).toHaveURL(second)
})

test('links resolve an imported book only from the same local library', async ({ page, context, browser }) => {
  await page.goto('./index.html')
  await page.locator('#file').setInputFiles(await makeEpub(3))
  await page.getByRole('link', { name: 'Go ashore' }).click()
  await expect(page.getByText('At last, dry land!')).toBeInViewport()
  await expect(page.getByText('100% of book', { exact: true })).toBeVisible()
  await expect(page).toHaveURL(/#folio=1\/[a-f0-9]{64}\/1\/\d+$/)
  const link = page.url()
  await page.getByRole('button', { name: 'Previous page' }).click()
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: /Around the World/ }).click()
  await expect(page.getByText('Chapter 1 of 37')).toBeVisible()
  const other = await context.newPage()
  await other.goto(link)
  await expect(other.getByText('At last, dry land!')).toBeInViewport()

  const empty = await browser.newContext({ offline: true })
  try {
    const fresh = await empty.newPage()
    await fresh.goto(link)
    await expect(fresh.getByText('Chapter 1 of 37')).toBeVisible()
    await expect(fresh.locator('#notice')).not.toBeEmpty()
  } finally {
    await empty.close()
  }
})

test('malformed reading links cannot navigate outside the mounted book', async ({ page }) => {
  await page.goto('./index.html#folio=1/verne-en-towle/9007199254740991/5')
  await expect(page.getByText('Chapter 1 of 37')).toBeVisible()
  await expect(page.getByRole('slider')).toHaveValue('1')
  await page.goto('./index.html#folio=1/verne-en-towle/0/999999999')
  await expect(page.getByRole('slider')).toHaveValue('1')
  await page.keyboard.press('PageDown')
  await expect(page.getByRole('slider')).toHaveValue('2')
})
