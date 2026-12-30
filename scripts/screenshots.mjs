import { mkdir } from 'node:fs/promises'
import { chromium } from '@playwright/test'

// Use a fresh profile so the documentation never captures a personal library.
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL ?? 'chrome' })
try {
  await mkdir('docs', { recursive: true })
  const page = await browser.newPage({ viewport: { width: 1280, height: 828 }, locale: 'en-US' })
  await page.goto(new URL('../dist/index.html', import.meta.url).href)
  await page.getByRole('heading', { name: 'Mr. Phileas Fogg' }).waitFor()
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: 'docs/folio-light.png' })

  await page.getByRole('button', { name: 'Reading settings' }).click()
  await page.getByRole('button', { name: 'Dark' }).click()
  await page.mouse.click(1, 1)
  await page.getByRole('button', { name: 'Dark' }).waitFor({ state: 'hidden' })
  await page.screenshot({ path: 'docs/folio-dark.png' })
} finally {
  await browser.close()
}
