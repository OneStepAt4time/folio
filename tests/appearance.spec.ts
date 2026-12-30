import axe from 'axe-core'
import { expect, test, type Page } from '@playwright/test'

declare global {
  interface Window { axe: typeof axe }
}

async function accessible(page: Page) {
  // Inject the test engine only in the automation context. The reader ships
  // with no audit dependencies and runs with its original policy enabled.
  await page.evaluate(axe.source)
  const violations = await page.evaluate(async () => {
    const report = await window.axe.run()
    return report.violations.map(v => ({
      rule: v.id, elements: v.nodes.map(n => n.target), help: v.help,
    }))
  })
  expect(violations).toEqual([])
}

for (const [theme, width, height] of [
  ['paper', 1280, 828], ['sand', 390, 844], ['night', 1280, 828], ['night', 320, 568],
] as const) {
  test(theme + ' at ' + String(width) + 'px is readable and accessible', async ({ page }, info) => {
    await page.setViewportSize({ width, height })
    await page.goto('./index.html')
    await page.locator('#appearance').click()
    await page.locator('button[data-theme="' + theme + '"]').click()
    await page.keyboard.press('Escape')
    await page.evaluate(() => document.fonts.ready)
    await expect(page.getByRole('heading', { name: 'Mr. Phileas Fogg' })).toBeInViewport()
    await expect(page.locator('#next')).toBeInViewport({ ratio: 1 })
    await expect(page.locator('#open')).toBeInViewport({ ratio: 1 })
    await accessible(page)
    // Keep pixel comparisons on a single OS and Playwright's pinned Chromium.
    if (process.platform === 'linux' && info.project.name === 'chromium') {
      await expect(page).toHaveScreenshot(theme + '-' + String(width) + '.png', {
        animations: 'disabled', maxDiffPixelRatio: 0.001,
      })
    }
  })
}

test('forced colors and a 200% page zoom equivalent keep controls usable', async ({ page }) => {
  // 1280x800 physical pixels give 640x400 CSS pixels at 200% browser zoom.
  await page.setViewportSize({ width: 640, height: 400 })
  await page.emulateMedia({ forcedColors: 'active' })
  await page.goto('./index.html')
  await page.locator('#appearance').click()
  await page.locator('#reset').focus()
  await expect(page.locator('#reset')).toBeInViewport()
  await page.keyboard.press('Escape')
  await page.locator('#library').click()
  await expect(page.locator('#add')).toBeInViewport()
  await accessible(page)
})
