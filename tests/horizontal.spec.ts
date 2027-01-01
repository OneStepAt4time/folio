import { expect, test, type Page } from '@playwright/test'
import { makeEpub } from './fixtures'

// Keep Chromium's native scrollbar available to the drag test in headless CI.
test.use({ offline: true, launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } })

test.beforeEach(async ({ page }) => {
  // Give each passage its own column, independent of platform font metrics.
  await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style')
    style.textContent = 'article p + p { break-before: column }'
    document.head.append(style)
  }))
  await page.goto('./index.html')
  await page.getByRole('heading', { name: 'Mr. Phileas Fogg' }).waitFor()
  const firstBody = '<p>Passage 1</p><p>Passage 2</p><p>Passage 3</p><p>Passage 4</p>'
  await page.locator('#file').setInputFiles(await makeEpub(3, { firstBody }))
  await expectColumn(page, 1)
})

async function expectColumn(page: Page, number: number) {
  await expect(page.getByRole('article').getByText(`Passage ${number}`)).toBeInViewport({ ratio: 0.99 })
  await expect(page.getByRole('slider')).toHaveValue(String(number))
  await expect(page.getByText(`Page ${number} of 7`, { exact: true })).toBeVisible()
}

async function checkResume(page: Page, number: number) {
  await expectColumn(page, number)
  await expect(page).toHaveURL(/\/0\/[1-9]\d*$/)
  const position = page.url()
  // Reopen without a fragment so only the saved library position can restore us.
  await page.goto('about:blank')
  await page.goto('./index.html')
  await expectColumn(page, number)
  await expect(page).toHaveURL(position)
  await page.getByRole('button', { name: 'Previous page', exact: true }).click()
  await expectColumn(page, number - 1)
  await page.getByRole('button', { name: 'Next page', exact: true }).click()
  await expectColumn(page, number)
}

test('horizontal wheel input turns once and restores the visible passage', async ({ page }) => {
  await page.getByRole('article').hover()
  await page.mouse.wheel(800, 0)
  await checkResume(page, 2)
})

test('horizontal keys on the chapter viewport restore the visible passage', async ({ page }) => {
  const viewport = page.getByRole('region', { name: 'Chapter 1 of 2' })
  await viewport.press('ArrowRight')
  await viewport.press('ArrowRight')
  await expectColumn(page, 3)
  await viewport.press('ArrowLeft')
  await checkResume(page, 2)
})

test('a native scrollbar drag between columns snaps and restores the nearest passage', async ({ page }) => {
  // Pages hides the bar by design. Expose just its track and thumb for this input.
  await page.addStyleTag({ content: `
    #viewport { scrollbar-width: auto !important }
    #viewport::-webkit-scrollbar { height: 12px }
    #viewport::-webkit-scrollbar-thumb { background: gray }
  ` })
  const viewport = page.getByRole('region', { name: 'Chapter 1 of 2' })
  const { x, y, travel } = await viewport.evaluate(el => {
    const rect = el.getBoundingClientRect()
    const thumb = el.clientWidth ** 2 / el.scrollWidth
    return { x: rect.left + thumb / 2, y: rect.bottom - 6, travel: el.clientWidth - thumb }
  })
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + travel * 2.8 / 6, y)
  await page.mouse.up()
  await checkResume(page, 4)
})
