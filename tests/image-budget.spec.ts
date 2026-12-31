import { Buffer } from 'node:buffer'
import { test, expect } from '@playwright/test'
import { publication } from './publication'

test('many simultaneous illustrations stay inside the aggregate pixel limit', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('./index.html')
  const drawing = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 2048
    canvas.height = 1536
    return canvas.toDataURL()
  })
  const bytes = Buffer.from(drawing.slice(drawing.indexOf(',') + 1), 'base64')
  await page.addStyleTag({ content: '#content img { display:inline; width:12px; height:12px }' })
  const image = '<img src="chart.png" alt="Chart"/>'
  await page.locator('#file').setInputFiles(await publication({
    manifest: '<item id="chart" media-type="image/png" href="chart.png"/>',
    body: image.repeat(12) + '<p>Illustration key</p>',
    files: { 'Book/chart.png': bytes }, store: ['Book/chart.png'],
  }))
  const key = page.getByText('Illustration key')
  await expect(key).toBeInViewport()
  // Eight resized 1,920 × 1,440 bitmaps fit under 24 MP. A ninth would exceed it.
  await expect(page.locator('#content img[src]')).toHaveCount(8, { timeout: 15_000 })
  await expect(page.locator('#content img[data-image]')).toHaveCount(8, { timeout: 15_000 })
  await expect(page.locator('#content img[src]').last()).toHaveJSProperty('naturalWidth', 1920)
  const sizes = await page.locator('#content img[src]').evaluateAll(images =>
    images.reduce((sum, node) => sum + (node instanceof HTMLImageElement ? node.naturalWidth * node.naturalHeight : 0), 0))
  expect(sizes).toBe(22_118_400)
  await expect(key).toBeInViewport()
  await page.locator('#bookmark').click()
  await expect(page.locator('#bookmark')).toHaveAttribute('aria-pressed', 'true')
})

test('GIF input is converted to a still before it reaches the page', async ({ page }) => {
  await page.goto('./index.html')
  await page.evaluate(() => {
    const create = URL.createObjectURL.bind(URL)
    URL.createObjectURL = source => {
      if (source instanceof Blob && source.type.startsWith('image/')) document.body.dataset.format = source.type
      return create(source)
    }
  })
  const pixel = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64')
  await page.locator('#file').setInputFiles(await publication({
    manifest: '<item id="point" media-type="image/gif" href="point.gif"/>',
    body: '<img src="point.gif" alt="Point"/>', files: { 'Book/point.gif': pixel },
  }))
  await expect(page.getByRole('img', { name: 'Point' })).toHaveJSProperty('naturalWidth', 1)
  await expect(page.locator('body')).toHaveAttribute('data-format', /^image\/(webp|png)$/)
})
