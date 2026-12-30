import { stat } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { publication } from './publication'

const verse = `<p><span class="byline">Closing night, London.</span>
  The river was gold before sunset and grey by the time the last boat came in.
  <em>Be careful</em>, she said. The forecast was <strong>wrong</strong>.</p>`
const body = '<h2>A letter</h2><pre>At dawn\n   by the pier</pre>' + verse.repeat(40)
const publisher = `<html><head><link rel="stylesheet" href="book.css"/></head>
  <body style="font-size:9px;color:white">${body}</body></html>`
const css = `@import "https://example.invalid/fonts.css";
  @font-face { font-family: Book; src: url(https://example.invalid/book.woff2) }
  body { font-family: Book }
  .byline { font-variant-caps: small-caps; font-weight: 700; letter-spacing: 0.1em }
  h2 { text-align: center }`

for (const width of [390, 1280]) {
  test(`semantic emphasis and stable pagination without publisher CSS at ${width}px`, async ({ page }) => {
    const requests: string[] = []
    await page.setViewportSize({ width, height: 844 })
    await page.context().setOffline(true)
    page.on('request', request => { if (/^https?:/u.test(request.url())) requests.push(request.url()) })
    await page.goto('./index.html')
    const styled = await publication({
      metadata: '<title>Styled voyage</title>',
      files: { 'Book/a.xhtml': publisher, 'Book/book.css': css },
      manifest: '<item id="style" media-type="text/css" href="book.css"/>',
    })
    const plain = await publication({ body })
    const article = page.getByRole('article')
    const file = page.locator('#file')
    await file.setInputFiles(plain)
    await expect(article.getByRole('heading', { name: 'A letter' })).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    const measure = () => article.evaluate(node => {
      const gap = Number.parseFloat(getComputedStyle(node).columnGap)
      const stride = node.getBoundingClientRect().width + gap
      return 1 + Math.round((node.scrollWidth - node.clientWidth) / stride)
    })
    const control = await measure()
    expect(control).toBeGreaterThan(1)

    await file.setInputFiles({ ...styled, name: 'styled.epub' })
    await expect(page.locator('#book-title')).toHaveText('Styled voyage')
    await expect(page.locator('#reader')).not.toHaveAttribute('aria-busy', 'true')
    await expect(article.getByRole('heading', { name: 'A letter' })).toBeVisible()
    await expect(article.locator('style, link, [style], [class]')).toHaveCount(0)
    const font = await article.evaluate(node => Number.parseFloat(getComputedStyle(node).fontSize))
    expect(font).toBeGreaterThanOrEqual(16)
    await expect(article.locator('em').first()).toHaveCSS('font-style', 'italic')
    await expect(article.locator('strong').first()).toHaveCSS('font-weight', '700')
    await expect(article.locator('pre')).toHaveCSS('white-space', 'pre-wrap')
    await expect(article.locator('span').first()).toHaveCSS('font-variant-caps', 'normal')
    const pages = await measure()
    expect(pages).toBe(control)

    // Controlled comparison only. Apply four known values directly, without
    // allowing the browser to load any of the publisher's code or styles.
    const bylines = article.locator('span')
    await expect(bylines).toHaveCount(40)
    await bylines.evaluateAll(nodes => {
      for (const node of nodes) {
        node.style.letterSpacing = '0.1em'
        node.style.fontVariantCaps = 'small-caps'
        node.style.fontWeight = '700'
      }
    })
    const heading = article.locator('h2')
    await heading.evaluate(node => { node.style.textAlign = 'center' })
    await expect(bylines.first()).toHaveCSS('font-variant-caps', 'small-caps')
    const comparison = await measure()
    await article.locator('[style]').evaluateAll(nodes => nodes.forEach(node => { node.removeAttribute('style') }))
    expect(await measure()).toBe(control)
    expect(requests).toEqual([])
    const bytes = (await stat(new URL('../dist/index.html', import.meta.url))).size
    await test.info().attach('typography', {
      body: JSON.stringify({ width, font, pages, comparison, control, bytes,
        plain: plain.buffer.length, styled: styled.buffer.length, requests }), contentType: 'application/json',
    })
  })
}
