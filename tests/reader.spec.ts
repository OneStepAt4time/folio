import { expect, test, type Page } from '@playwright/test'
import { makeEpub } from './fixtures'

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true })
}

test.beforeEach(async ({ page }) => {
  await page.goto('./index.html')
  await page.getByRole('heading', { name: 'Mr. Phileas Fogg' }).waitFor()
  await page.evaluate(() => document.fonts.ready)
})

test('keyboard navigation crosses a chapter boundary in both directions', async ({ page }) => {
  await expect(button(page, 'Previous page')).toBeDisabled()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByText(/^Page 2 of /)).toBeVisible()

  await page.keyboard.press('End')
  const lastPage = await page.locator('#page-count').innerText()
  await page.keyboard.press('PageDown')
  await expect(page.getByRole('heading', { name: 'The House on Saville Row' })).toBeInViewport()
  await expect(page.getByText(/^Page 1 of /)).toBeVisible()

  await page.keyboard.press('ArrowLeft')
  await expect(page.getByText(lastPage, { exact: true })).toBeVisible()
  await expect(page.getByText('Chapter 1 of 37')).toBeVisible()
})

test('a literal search jumps to the same passage after reflow and reload', async ({ page }) => {
  // A short, unique line well past page one avoids matching a paragraph that spans several pages.
  const passage = 'A young man of thirty advanced and bowed.'
  const line = page.getByRole('article').getByText(passage, { exact: true })
  await expect(line).not.toBeInViewport()
  await button(page, 'Search book').click()
  const query = page.getByRole('searchbox', { name: 'Search book' })
  await query.fill('[.*]')
  await expect(page.getByText(/No results\./)).toBeVisible()

  await query.fill(passage.toUpperCase())
  await page.getByRole('dialog').getByRole('button').filter({ hasText: passage }).click()
  await expect(line).toBeInViewport()
  await button(page, 'Aa — Reading settings').click()
  await button(page, 'Increase font size').click()
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(line).toBeInViewport()
  await page.reload()
  await expect(line).toBeInViewport()
})

test('reading settings persist across reloads', async ({ page }) => {
  await button(page, 'Aa — Reading settings').click()
  await button(page, 'Dark').click()
  await button(page, 'Increase font size').click()

  await page.reload()
  await button(page, 'Aa — Reading settings').click()
  await expect(button(page, 'Dark')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText('22 px')).toBeVisible()
})

test('a damaged position does not discard the other valid bookmarks', async ({ page }) => {
  await page.evaluate(() => {
    localStorage.setItem('folio.v1.verne-en-towle', JSON.stringify({
      location: { chapter: -1, offset: 100 },
      marks: [null, { chapter: 2, offset: 0 }, { chapter: 999, offset: 0 }],
    }))
  })
  await page.reload()
  await expect(page.getByText('Chapter 1 of 37')).toBeVisible()
  await page.getByRole('tab', { name: 'Bookmarks' }).click()
  await expect(page.getByRole('button', { name: /Remove bookmark \d+/ })).toHaveCount(1)
  await page.getByRole('button', { name: /The Wager/ }).click()
  await expect(page.getByText('Chapter 3 of 37')).toBeVisible()
})

test('bookmarks survive a reload and lead back to the marked page', async ({ page }) => {
  await button(page, 'Next page').click()
  await page.getByRole('button', { name: 'Bookmark this position', pressed: false }).click()
  await page.getByRole('button', { name: /The Wager/ }).click()
  await expect(page.getByText('Chapter 3 of 37')).toBeVisible()
  await page.reload()
  await expect(page.getByText('Chapter 3 of 37')).toBeVisible()

  await page.getByRole('tab', { name: 'Bookmarks' }).click()
  await page.getByRole('button', { name: /Mr\. Phileas Fogg/ }).click()
  await expect(page.getByText(/^Page 2 of /)).toBeVisible()
  await page.getByRole('button', { name: 'Bookmark this position', pressed: true }).click()
  await expect(page.getByText('No bookmarks yet')).toBeVisible()
})

test('the library keeps each book’s reading position and bookmarks separate', async ({ page }) => {
  await page.keyboard.press('ArrowRight')
  await page.getByRole('button', { name: 'Bookmark this position', pressed: false }).click()
  await page.locator('#file').setInputFiles(await makeEpub(3))
  await expect(page.getByRole('heading', { name: 'Wind & Sea' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Bookmark this position', pressed: false })).toBeVisible()
  await page.getByRole('tab', { name: 'Bookmarks' }).click()
  await expect(page.getByText('No bookmarks yet')).toBeVisible()

  await button(page, 'Library').click()
  await page.getByRole('button', { name: /Around the World in Eighty Days/ }).click()
  await expect(page.getByText(/^Page 2 of /)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Bookmark this position', pressed: true })).toBeVisible()
})

test('removing a book clears its saved position even when the file is opened again', async ({ page }) => {
  const book = await makeEpub(3)
  await page.locator('#file').setInputFiles(book)
  await page.getByRole('link', { name: 'Go ashore' }).click()
  await expect(page.getByText('At last, dry land!')).toBeInViewport()

  await button(page, 'Library').click()
  await button(page, 'Remove Wind & Sea').click()
  await expect(page.getByRole('alertdialog', { name: 'Remove book?' })).toBeVisible()
  await button(page, 'Remove book').click()
  await expect(page.getByRole('heading', { name: 'Around the World in Eighty Days' })).toBeVisible()

  await page.reload()
  await page.locator('#file').setInputFiles(book)
  await expect(page.getByText('The ship left Québec at dawn.')).toBeInViewport()
})

test('the phone drawer closes after selecting a chapter and the page buttons remain accessible', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await button(page, 'Show contents and bookmarks').click()
  await page.getByRole('button', { name: /A Telegram from Suez/ }).click()
  await expect(page.getByRole('dialog')).not.toBeVisible()
  await expect(page.getByRole('heading', { name: 'A Telegram from Suez' })).toBeInViewport()

  await button(page, 'Next page').click()
  await expect(page.getByText(/^Page 2 of /)).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
})

test('the final page aligns with the viewport at fractional column widths', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(button(page, 'Show contents and bookmarks')).toBeVisible()
  await page.keyboard.press('End')
  await expect(page.getByRole('article').getByRole('paragraph').last()).toBeInViewport()
  const drift = await page.locator('#viewport').evaluate(viewport =>
    viewport.scrollWidth - viewport.clientWidth - viewport.scrollLeft,
  )
  expect(Math.abs(drift)).toBeLessThanOrEqual(1)
})
