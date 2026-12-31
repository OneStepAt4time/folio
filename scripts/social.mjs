import { mkdir, writeFile } from 'node:fs/promises'
import { chromium } from '@playwright/test'

// After npm run build, run node scripts/social.mjs from the repository root.
// Capture the bundled novel in a fresh, disconnected profile.
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL ?? 'chrome' })
try {
  const page = await browser.newPage({
    viewport: { width: 800, height: 620 },
    deviceScaleFactor: 0.8, // 640 px wide on the finished card, without resampling
    locale: 'en-US',
    colorScheme: 'light',
    offline: true,
  })
  await page.goto(new URL('../dist/index.html', import.meta.url).href)
  await page.getByRole('heading', { name: 'Mr. Phileas Fogg' }).waitFor()
  const illustration = page.locator('#content header img')
  await illustration.waitFor()
  await page.evaluate(() => document.fonts.ready)
  await illustration.evaluate(image => image.decode())
  const reader = await page.screenshot()

  // Use Folio's own wordmark and embedded fonts to match the reader.
  const brand = await page.locator('.brand').evaluate(element => element.outerHTML)
  const fonts = await page.evaluate(() => Array.from(document.styleSheets)
    .flatMap(sheet => Array.from(sheet.cssRules))
    .map(rule => rule.cssText)
    .filter(text => text.startsWith('@font-face'))
    .join('\n'))

  const card = await browser.newPage({ viewport: { width: 1280, height: 640 }, offline: true })
  await card.setContent(`<!doctype html>
    <html lang="en"><title>Folio</title>
    <style>
      ${fonts}
      body {
        --paper: #fffefa;
        --accent: #ffe1af;
        --cover: #832d1a;
        display: grid;
        grid-template-columns: 1fr 640px;
        align-items: center;
        margin: 0;
        padding-inline: 92px 72px;
        height: 100vh;
        background: linear-gradient(90deg, #0002, transparent 12px 32px, #0003 40px, #fff1 48px, transparent 52px),
          linear-gradient(125deg, #a3401e, var(--cover));
        color: var(--paper);
        font-family: "Source Serif", serif;
      }
      .brand {
        display: flex;
        align-items: center;
        gap: 16px;
        font-size: 84px;
        font-weight: 700;
        letter-spacing: -.06em;
      }
      .brand svg { width: 88px; height: auto; color: var(--accent) }
      h1 {
        margin: 44px 0 32px;
        font-size: 76px;
        font-weight: 460;
        line-height: 1;
        letter-spacing: -.04em;
      }
      em { color: var(--accent) }
      p { margin: 0; font: 32px "DM Sans", sans-serif }
      img {
        width: 100%;
        border-radius: 4px;
        box-shadow: 3px 4px #d4cbba, 6px 8px #fff5da, 0 16px 40px #39110666;
      }
    </style>
    <main>
      ${brand}
      <h1>Read EPUBs<br><em>offline.</em></h1>
      <p>One HTML file. No account.</p>
    </main>
    <img alt="Folio open to the illustrated first chapter of Around the World in Eighty Days"
      src="data:image/png;base64,${reader.toString('base64')}">
    </html>`)
  await card.evaluate(() => document.fonts.ready)
  const preview = await card.screenshot()
  if (preview.length >= 1_000_000) throw new Error('Social preview must be smaller than 1 MB')
  await mkdir('docs', { recursive: true })
  await writeFile('docs/social-preview.png', preview)
} finally {
  await browser.close()
}
