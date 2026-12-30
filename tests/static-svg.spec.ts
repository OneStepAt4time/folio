import { expect, test, type Locator } from '@playwright/test'
import { publication } from './publication'

const manifest = '<item id="art" href="chart.svg" media-type="image/svg+xml" properties="cover-image"/>'
const drawing = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="80" viewBox="0 0 160 80">
  <title>Sea chart</title><rect width="160" height="80" fill="#227799"/>
  <g fill="#ee9933"><circle cx="80" cy="40" r="20"/></g><path fill="#ffffff" d="M0 0 L40 0 L0 40 Z"/>
</svg>`

async function samples(image: Locator) {
  await expect(image).toHaveJSProperty('naturalWidth', 160)
  return image.evaluate(node => {
    if (!(node instanceof HTMLImageElement)) throw new Error('Expected a rasterized image')
    const canvas = document.createElement('canvas')
    canvas.width = 160
    canvas.height = 80
    const context = canvas.getContext('2d')
    if (!context) throw new Error('A canvas context is required for this check')
    context.drawImage(node, 0, 0)
    return [10, 80, 145].map(x => Array.from(context.getImageData(x, 10, 1, 1).data))
      .concat([Array.from(context.getImageData(80, 40, 1, 1).data)])
  })
}

test.beforeEach(async ({ page }) => {
  await page.context().setOffline(true)
  await page.goto('./index.html')
})

test('a manifest illustration and cover use the same local drawing', async ({ page }) => {
  await page.locator('#file').setInputFiles(await publication({
    manifest, files: { 'Book/chart.svg': drawing }, body: '<p>Leaving port</p><img alt="Route" src="chart.svg"/>',
  }))
  const expected = [[255, 255, 255, 255], [34, 119, 153, 255], [34, 119, 153, 255], [238, 153, 51, 255]]
  expect(await samples(page.getByRole('img', { name: 'Route' }))).toEqual(expected)
  expect(await samples(page.locator('#cover img'))).toEqual(expected)
})

test('a static SVG spine document retains its own accessible title', async ({ page }) => {
  await page.locator('#file').setInputFiles(await publication({
    manifest, spine: '<itemref idref="art"/>', files: { 'Book/chart.svg': drawing },
  }))
  const image = page.getByRole('article').getByRole('img', { name: 'Sea chart' })
  expect((await samples(image))[3]).toEqual([238, 153, 51, 255])
  await expect(page.getByRole('article').locator('svg')).toHaveCount(0)
})

test('an excessive number of vector elements cannot allocate an image', async ({ page }) => {
  const large = drawing.replace('</svg>', '<circle r="2"/>'.repeat(257) + '</svg>')
  await page.locator('#file').setInputFiles(await publication({
    files: { 'Book/chart.svg': large }, manifest,
    body: '<p>Leaving port</p><img alt="Too detailed" src="chart.svg"/>',
  }))
  await expect(page.getByText('Leaving port')).toBeInViewport()
  await expect(page.getByText('The cover is unavailable.')).toBeVisible()
  const image = page.getByRole('img', { name: 'Too detailed' })
  await expect(image).not.toHaveAttribute('data-image')
  await expect(image).toHaveJSProperty('naturalWidth', 0)
})

test('inline illustrations keep their title and cannot execute, link, animate or fetch', async ({ page }) => {
  const requests: string[] = []
  page.on('request', request => { if (/^https?:/u.test(request.url())) requests.push(request.url()) })
  const hostile = drawing.replace('</svg>', `<script>document.title = 'Unexpected'</script>
    <foreignObject><p>Hidden SVG content</p></foreignObject>
    <style>rect { fill: url(https://example.invalid/color) }</style>
    <a href="https://example.invalid/"><rect width="160" height="80" fill="red"/></a>
    <animate attributeName="fill" to="red" dur="1s"/>
    <use href="https://example.invalid/icon.svg#shape"/></svg>`)
  await page.locator('#file').setInputFiles(await publication({ body: '<p>Leaving port</p>' + hostile }))
  const image = page.getByRole('img', { name: 'Sea chart' })
  expect(await samples(image)).toEqual([[255, 255, 255, 255], [34, 119, 153, 255],
    [34, 119, 153, 255], [238, 153, 51, 255]])
  const article = page.getByRole('article')
  await expect(article.locator('svg, script, style, a, animate, foreignObject')).toHaveCount(0)
  await expect(article).not.toContainText('Hidden SVG content')
  await expect(page).not.toHaveTitle('Unexpected')
  expect(requests).toEqual([])
})

test('oversized vector data degrades independently without hiding the chapter', async ({ page }) => {
  await page.locator('#file').setInputFiles(await publication({
    manifest, files: { 'Book/chart.svg': drawing.replace('</svg>', '<!--' + 'x'.repeat(512 * 1024) + '--></svg>') },
    body: '<p>Leaving port</p><img alt="Map unavailable" src="chart.svg"/>',
  }))
  await expect(page.getByText('Leaving port')).toBeInViewport()
  await expect(page.getByText('Map unavailable')).toBeVisible()
  await expect(page.getByText(/illustrations.*unavailable/i)).toBeVisible()
})
