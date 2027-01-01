import { stat } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import metadata from '../package.json' with { type: 'json' }
import budget from '../scripts/budget.json' with { type: 'json' }
import sample from '../src/verne.json' with { type: 'json' }

test('the sealed file stays within its offline distribution budget', async () => {
  const html = await stat(new URL('../dist/index.html', import.meta.url))
  expect(html.size).toBeLessThanOrEqual(budget.bytes)
})

test('every bundled chapter preserves its original paragraphs offline', async ({ page, context }) => {
  await context.setOffline(true)
  await page.goto('./index.html')
  const article = page.getByRole('article')
  expect(sample).toHaveLength(37)
  for (const [index, { title, paragraphs }] of sample.entries()) {
    if (index) await page.getByRole('button').filter({ hasText: title }).click()
    await expect(article.getByRole('heading', { name: title, exact: true })).toBeVisible()
    expect(await article.getByRole('paragraph').allTextContents(), title).toEqual(paragraphs)
  }
})

test('the About dialog identifies the build and makes the licenses readable offline', async ({ page }) => {
  await page.goto('./index.html')
  await page.getByRole('button', { name: /Reading settings/ }).click()
  const about = page.getByRole('button', { name: 'About Folio' })
  await expect(about).toBeVisible()
  await about.click()
  const dialog = page.getByRole('dialog', { name: 'About Folio' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('Folio ' + metadata.version, { exact: false })).toBeVisible()
  await expect(dialog.locator('#build')).toHaveText(/build [0-9a-f]{12}/)
  await expect(dialog.locator('#credits')).toBeVisible()
  await expect(dialog.locator('#credits')).toContainText('MIT License')
  await page.keyboard.press('Escape')
  await expect(page.locator('#appearance')).toBeFocused()
  await expect(page.locator('#startup-error')).toBeHidden()
})

test('a module failure leaves recovery instructions in the static page', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'ResizeObserver', { value: undefined })
  })
  await page.goto('./index.html')
  await expect(page.getByText(/Folio could not start/)).toBeVisible()
  await expect(page.locator('#startup-error')).toContainText('download')
})
