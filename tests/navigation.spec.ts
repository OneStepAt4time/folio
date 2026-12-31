import { expect, test, type Page } from '@playwright/test'
import { makeEpub } from './fixtures'

test.use({ hasTouch: true })

test.beforeEach(async ({ page }) => {
  await page.goto('./index.html')
  await page.getByRole('heading', { name: 'Mr. Phileas Fogg' }).waitFor()
  await page.evaluate(() => document.fonts.ready)
})

test('page keys stay inside the reader and leave toolbar, tabs, links, slider and dialogs alone', async ({ page }) => {
  const progress = page.getByRole('slider')
  await page.getByRole('button', { name: 'Search book' }).press('ArrowRight')
  await expect(progress).toHaveValue('1')
  await page.getByRole('button', { name: /The Wager/ }).press('End')
  await expect(progress).toHaveValue('1')
  await page.getByRole('button', { name: 'Search book' }).click()
  await page.getByRole('searchbox').press('PageDown')
  await page.keyboard.press('Escape')
  await expect(progress).toHaveValue('1')
  await progress.press('ArrowRight')
  await expect(progress).toHaveValue('2')
  await page.getByRole('main').press('Space')
  await expect(progress).toHaveValue('3')
  await page.keyboard.press('Shift+Space')
  await expect(progress).toHaveValue('2')

  const firstBody = '<p><a href="b.xhtml">First link</a></p>' + '<p>Weather.</p>'.repeat(80)
  await page.locator('#file').setInputFiles(await makeEpub(3, { firstBody }))
  await page.getByRole('link', { name: 'First link' }).press('ArrowRight')
  await expect(progress).toHaveValue('1')
  await page.keyboard.press('Enter')
  await expect(page.getByText('At last, dry land!')).toBeInViewport()
})

test('Contents and Bookmarks present one selected tab with matching panels and roving focus', async ({ page }) => {
  const tabs = page.getByRole('tablist')
  const contents = tabs.getByRole('tab', { name: 'Contents' })
  const saved = tabs.getByRole('tab', { name: 'Bookmarks' })
  await expect(contents).toHaveAttribute('aria-selected', 'true')
  await contents.press('ArrowRight')
  await expect(saved).toBeFocused()
  await expect(saved).toHaveAttribute('aria-selected', 'true')
  await expect(contents).toHaveAttribute('tabindex', '-1')
  await expect(page.getByRole('tabpanel', { name: 'Bookmarks' })).toContainText('No bookmarks yet')
  await page.keyboard.press('ArrowRight')
  await expect(contents).toBeFocused()
  await expect(page.getByRole('tabpanel', { name: 'Contents' })).toBeVisible()
  await page.keyboard.press('End')
  await expect(saved).toBeFocused()
  await page.keyboard.press('Home')
  await expect(contents).toBeFocused()
  await expect(page.getByRole('slider')).toHaveValue('1')
})

test('focus follows the sidebar across the drawer breakpoint and closed drawers stay closed on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 861, height: 600 })
  const chapter = page.getByRole('button', { name: /The Wager/ })
  const drawer = page.getByRole('dialog', { name: 'Contents and bookmarks' })
  await chapter.focus()
  await page.setViewportSize({ width: 859, height: 600 })
  await expect(drawer).toBeVisible()
  await expect(chapter).toBeFocused()
  await page.setViewportSize({ width: 861, height: 600 })
  await expect(drawer).toBeHidden()
  await expect(chapter).toBeFocused()
  await expect(page.getByRole('button', { name: 'Hide sidebar' })).toHaveAttribute('aria-expanded', 'true')

  await page.getByRole('button', { name: 'Hide sidebar' }).click()
  await page.setViewportSize({ width: 859, height: 600 })
  await expect(drawer).toBeHidden()
  await page.getByRole('button', { name: 'Show contents and bookmarks' }).click()
  await chapter.focus()
  await page.setViewportSize({ width: 861, height: 600 })
  await expect(chapter).toBeFocused()
  await expect(chapter).toBeInViewport()
})

test('wheel bursts turn once over text, never from controls, zoom or selected text', async ({ page }) => {
  const progress = page.getByRole('slider')
  await progress.hover()
  await page.mouse.wheel(0, 100)
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => { requestAnimationFrame(resolve) })))
  await expect(progress).toHaveValue('1')
  const article = page.getByRole('article')
  await article.dispatchEvent('wheel', { deltaY: 3, deltaMode: 1, ctrlKey: true })
  await expect(progress).toHaveValue('1')
  await article.evaluate(node => { window.getSelection()?.selectAllChildren(node) })
  await article.dispatchEvent('wheel', { deltaY: 1, deltaMode: 2 })
  await expect(progress).toHaveValue('1')
  await article.evaluate(() => { window.getSelection()?.removeAllRanges() })
  await article.evaluate(node => {
    for (const deltaY of [1, 1, 1, 3, 2, 1]) node.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY, deltaMode: 1 }))
  })
  await expect(progress).toHaveValue('2')
})

test('one wheel page unit advances a page', async ({ page }) => {
  await page.getByRole('article').dispatchEvent('wheel', { deltaMode: 2, deltaY: 1 })
  await expect(page.getByRole('slider')).toHaveValue('2')
})

test('horizontal wheel turns do not also scroll natively or block zoom and continuous reading', async ({ page }) => {
  const allowsPan = (ctrlKey = false) => page.getByRole('article').evaluate((node, zoom) => {
    const wheel = new WheelEvent('wheel', { deltaX: 800, bubbles: true, cancelable: true, ctrlKey: zoom })
    return node.dispatchEvent(wheel)
  }, ctrlKey)
  expect(await allowsPan()).toBe(false)
  await expect(page.getByRole('slider')).toHaveValue('2')
  expect(await allowsPan(true)).toBe(true)
  await page.getByRole('button', { name: /Reading settings/ }).click()
  await page.getByRole('combobox', { name: 'Reading mode' }).selectOption({ label: 'Continuous' })
  await page.keyboard.press('Escape')
  expect(await allowsPan()).toBe(true)
})

test('a cancelled swipe or pinch clears touch state before the next gesture', async ({ page }) => {
  // Synthetic touch lists also exercise the cancellation path in desktop
  // engines where Playwright does not expose a native swipe.
  const gesture = (interruption: string) => page.getByRole('article').evaluate((target, event) => {
    const start = { identifier: 0, clientX: 250, clientY: 150 }
    const end = { ...start, clientX: 80 }
    const send = (type: string, touches: object[]) => target.dispatchEvent(
      Object.assign(new Event(type, { bubbles: true }), { touches, changedTouches: [end] }),
    )
    send('touchstart', [start])
    if (event === 'cancel') send('touchcancel', [])
    if (event === 'pinch') send('touchmove', [start, { ...end, identifier: 1 }])
    send('touchend', [])
  }, interruption)
  const progress = page.getByRole('slider')
  await gesture('cancel')
  await expect(progress).toHaveValue('1')
  await gesture('pinch')
  await expect(progress).toHaveValue('1')
  await gesture('swipe')
  await expect(progress).toHaveValue('2')
})

async function find(page: Page, phrase: string) {
  await page.getByRole('button', { name: 'Search book' }).click()
  await page.getByRole('searchbox').fill(phrase)
  await page.getByRole('dialog').getByRole('button').filter({ hasText: phrase }).click()
  await expect(page.getByRole('main')).toBeFocused()
}

test('two searched passages keep independent bookmarks when reflow puts both on a single page', async ({ page }) => {
  const firstBody = '<p>Morning tide.</p>' + '<p>Quiet sea.</p>'.repeat(7) + '<p>Evening tide.</p>'
  await page.setViewportSize({ width: 861, height: 360 })
  await page.locator('#file').setInputFiles(await makeEpub(3, { firstBody }))
  await expect(page.getByText('Morning tide.')).toBeInViewport()
  await expect(page.getByText('Evening tide.')).not.toBeInViewport()
  const mark = page.locator('#bookmark')
  await find(page, 'Morning tide')
  await mark.click()
  await expect(mark).toHaveAttribute('aria-pressed', 'true')
  await page.setViewportSize({ width: 1280, height: 960 })
  await expect(page.getByText('Evening tide.')).toBeInViewport()
  await find(page, 'Evening tide')
  await expect(mark).toHaveAttribute('aria-pressed', 'false')
  await expect(mark).toHaveAccessibleName('Bookmark this position')
  await mark.click()
  await expect(mark).toHaveAccessibleName('Bookmark this position')
  await page.getByRole('button', { name: 'Aa — Reading settings' }).click()
  await page.getByRole('button', { name: 'Increase font size' }).click()
  await page.keyboard.press('Escape')
  await expect(mark).toHaveAttribute('aria-pressed', 'true')
  await page.reload()
  await expect(page.getByText('Morning tide.')).toBeInViewport()
  await expect(page.getByText('Evening tide.')).toBeInViewport()
  await expect(mark).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('tab', { name: 'Bookmarks' }).click()
  const marks = page.getByRole('tabpanel', { name: 'Bookmarks' })
  await expect(marks.getByRole('button', { name: /Remove bookmark/ })).toHaveCount(2)
  await marks.getByRole('button', { name: /Morning tide/ }).click()
  await expect(mark).toHaveAttribute('aria-pressed', 'true')
  await mark.click()
  await expect(marks.getByRole('button', { name: /Remove bookmark/ })).toHaveCount(1)
  await expect(marks.getByText(/Evening tide/)).toBeVisible()
  await marks.getByRole('button', { name: 'Remove bookmark 1' }).click()
  await expect(marks.getByText('No bookmarks yet')).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Bookmarks' })).toBeFocused()
})
