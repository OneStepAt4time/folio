import { expect, test } from '@playwright/test'
import { makeEpub } from './fixtures'

test('settings scroll through the keyboard sequence and return focus at narrow heights', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 360 })
  await page.goto('./index.html')
  const settings = page.getByRole('button', { name: /Reading settings/ })
  await settings.press('Enter')
  const close = page.getByRole('button', { name: 'Close settings' })
  await expect(close).toBeFocused()
  for (const id of ['layout', 'font', 'smaller', 'larger', 'leading']) {
    await page.keyboard.press('Tab')
    await expect(page.locator('#' + id)).toBeFocused()
    await expect(page.locator('#' + id)).toBeInViewport()
  }
  for (const name of ['Light', 'Sepia', 'Dark', 'Reset settings']) {
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name, exact: true })).toBeFocused()
    await expect(page.getByRole('button', { name, exact: true })).toBeInViewport()
  }
  await page.keyboard.press('Escape')
  await expect(settings).toBeFocused()
  await expect(close).toBeHidden()
})

test('in a dark system the initial paint uses dark paper and a saved choice takes priority', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.addInitScript(() => {
    requestAnimationFrame(() => { document.documentElement.dataset.firstTheme = document.documentElement.dataset.theme })
  })
  await page.goto('./index.html')
  const root = page.locator('html')
  const themeColor = page.locator('meta[name=theme-color]')
  await expect(root).toHaveAttribute('data-first-theme', 'night')
  await expect(themeColor).toHaveAttribute('content', '#202122')
  await page.getByRole('button', { name: /Reading settings/ }).click()
  await page.getByRole('button', { name: 'Sepia' }).click()
  await expect(themeColor).toHaveAttribute('content', '#f5e9d1')
  await page.reload()
  await expect(root).toHaveAttribute('data-first-theme', 'sand')
  await expect(themeColor).toHaveAttribute('content', '#f5e9d1')
  await page.getByRole('button', { name: /Reading settings/ }).click()
  await page.getByRole('button', { name: 'Light' }).click()
  await expect(themeColor).toHaveAttribute('content', '#fffefa')
})

test('dragging a selection off a dialog keeps it open, but clicking the backdrop closes it', async ({ page }) => {
  await page.goto('./index.html')
  await page.getByRole('button', { name: 'Library' }).click()
  const shelf = page.getByRole('dialog', { name: 'Library' })
  await shelf.getByRole('heading').hover()
  await page.mouse.down()
  await page.mouse.move(8, 8, { steps: 4 })
  await page.mouse.up()
  await expect(shelf).toBeVisible()
  await page.mouse.click(8, 8)
  await expect(shelf).toBeHidden()
  await page.locator('#file').setInputFiles({ name: 'broken.epub', mimeType: 'application/epub+zip', buffer: Buffer.from('broken') })
  await expect(page.locator('#notice')).toBeVisible()
  await expect(page.locator('#notice')).toHaveCSS('pointer-events', 'none')
})

for (const current of [true, false]) {
  test(`keyboard removal leaves focus on a visible control for a ${current ? 'current' : 'different'} book`, async ({ page }) => {
    await page.goto('./index.html')
    await page.locator('#file').setInputFiles(await makeEpub(3))
    await expect(page.getByText('The ship left Québec at dawn.')).toBeInViewport()
    const library = page.getByRole('button', { name: 'Library', exact: true })
    await library.press('Enter')
    const shelf = page.getByRole('dialog', { name: 'Library' })
    if (!current) {
      await shelf.getByRole('button', { name: /Around the World/ }).press('Enter')
      await expect(page.getByText('Chapter 1 of 37')).toBeVisible()
      await library.press('Enter')
    }
    await shelf.getByRole('button', { name: 'Remove Wind & Sea' }).press('Enter')
    const modal = page.getByRole('alertdialog', { name: 'Remove book?' })
    await expect(modal).toHaveAccessibleDescription(/Wind & Sea.*bookmarks/)
    await expect(modal.getByRole('button', { name: 'Cancel' })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(modal.getByRole('button', { name: 'Remove book' })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(modal).toBeHidden()
    const target = current ? library : shelf.getByRole('button', { name: 'Open EPUB' })
    await expect(target).toBeFocused()
    await expect(target).toBeInViewport()
  })
}

test('book metadata and long chapter names wrap in one scrollable sidebar', async ({ page }) => {
  const title = 'A winter at sea '.repeat(16).trim()
  const author = 'The Oceanographic Society '.repeat(8).trim()
  const firstChapter = 'AnUnbrokenChapterTitle'.repeat(8)
  await page.goto('./index.html')
  await page.locator('#file').setInputFiles(await makeEpub(3, { title, author, firstChapter }))
  await expect(page.getByRole('heading', { name: title })).toBeVisible()
  for (const width of [1120, 320]) {
    await page.setViewportSize({ width, height: 560 })
    if (width === 320) await page.getByRole('button', { name: 'Show contents and bookmarks' }).click()
    const sidebar = page.getByRole('complementary', { name: 'Book navigation' })
    for (const value of [title, author, firstChapter]) {
      const field = sidebar.getByText(value, { exact: true })
      await field.scrollIntoViewIfNeeded()
      await expect(field).toBeInViewport()
      expect(await field.evaluate(node => node.scrollHeight - node.clientHeight)).toBeLessThanOrEqual(1)
      expect(await field.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1)
    }
    expect(await sidebar.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1)
  }
})

test.describe('touch controls', () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 360 } })

  test('toolbar, settings, page turns and drawer remain reachable through rotation', async ({ page }) => {
    await page.goto('./index.html')
    for (const size of [{ width: 320, height: 360 }, { width: 740, height: 320 }]) {
      await page.setViewportSize(size)
      if (size.width > size.height) {
        // Simulate landscape side notches and a bottom gesture area.
        await page.evaluate(() => {
          const root = document.documentElement.style
          root.setProperty('--safe-left', '44px')
          root.setProperty('--safe-right', '44px')
          root.setProperty('--safe-bottom', '20px')
        })
      }
      for (const control of await page.getByRole('banner').getByRole('button').all()) {
        await expect(control).toBeInViewport({ ratio: 1 })
        const box = await control.evaluate(node => {
          if (!(node instanceof HTMLButtonElement)) throw new Error('Expected a toolbar button')
          return { width: node.offsetWidth, height: node.offsetHeight }
        })
        expect(box.width).toBeGreaterThanOrEqual(44)
        expect(box.height).toBeGreaterThanOrEqual(44)
        const bounds = await control.boundingBox()
        const inset = size.width > size.height ? 44 : 0
        expect(bounds?.x).toBeGreaterThanOrEqual(inset)
        expect(bounds && bounds.x + bounds.width).toBeLessThanOrEqual(size.width - inset)
      }
      await page.getByRole('button', { name: 'Next page' }).tap()
      await page.getByRole('button', { name: /Reading settings/ }).tap()
      await page.getByRole('button', { name: 'Increase font size' }).tap()
      await page.getByRole('button', { name: 'Reset settings' }).tap()
      await page.getByRole('button', { name: 'Close settings' }).tap()
      await page.getByRole('button', { name: 'Show contents and bookmarks' }).tap()
      await page.getByRole('button', { name: 'Close sidebar' }).tap()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(size.width)
    }
  })
})

test('forced colors keep keyboard focus and the selected tab visible', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' })
  await page.goto('./index.html')
  await page.getByRole('heading', { name: 'Mr. Phileas Fogg' }).waitFor()
  await page.getByRole('tab', { name: 'Contents' }).press('ArrowRight')
  const selected = page.getByRole('tab', { name: 'Bookmarks', selected: true })
  await expect(selected).toBeFocused()
  await expect(selected).toHaveCSS('outline-style', 'solid')
  await page.getByRole('button', { name: /Reading settings/ }).press('Enter')
  await expect(page.getByRole('button', { name: 'Close settings' })).toBeInViewport()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: /Reading settings/ })).toBeFocused()
})
