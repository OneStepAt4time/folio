import { Buffer } from 'node:buffer'
import { expect, test } from '@playwright/test'
import { TextReader, Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js'
import { makeEpub } from './fixtures'

async function illustrated(body: string) {
  const { name, mimeType, buffer } = await makeEpub(3)
  const zip = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false })
  const chapter = 'Book/Text/a.xhtml'
  await zip.appendZip(new Uint8ArrayReader(buffer), { filter: e => e.filename !== chapter })
  await zip.add(chapter, new TextReader('<html><body>' + body + '</body></html>'), { level: 0 })
  return { name, mimeType, buffer: Buffer.from(await zip.close()) }
}

test('illustrations visible together have a bound on live URLs', async ({ page }) => {
  const icons = Array.from({ length: 60 }, (_, i) =>
    '<img src="../Images/map.png" alt="Symbol ' + String(i) + '"/>')
  await page.goto('./index.html')
  // Put many small illustrations on one page, independent of placeholder sizing.
  await page.addStyleTag({ content: '#content img[data-image] { display:inline; width:12px; height:12px }' })
  await page.locator('#file').setInputFiles(await illustrated(icons.join('') + '<p>Illustration key</p>'))
  await expect(page.getByText('Illustration key')).toBeInViewport()
  await expect(page.getByRole('img', { name: 'Symbol 0', exact: true })).toHaveJSProperty('naturalWidth', 1)
  await expect(page.locator('#content img[src]')).toHaveCount(16)
  await expect(page.getByText('Illustration key')).toBeInViewport()
  await page.locator('#next').click()
  await expect(page.getByText('At last, dry land!')).toBeInViewport()
  await expect(page.locator('#content img[src]')).toHaveCount(0)
})

test('a dense chapter yields while its detached DOM is being built', async ({ page }) => {
  await page.goto('./index.html')
  await expect(page.locator('#content.sample h2')).toBeVisible()
  await page.evaluate(() => {
    let count = 0
    const original = document.createElement.bind(document)
    document.createElement = function (tag: string, options?: ElementCreationOptions) {
      if (tag === 'p' && ++count === 500) {
        setTimeout(() => { document.body.dataset.firstYield = String(count) }, 0)
      }
      return original(tag, options)
    }
  })
  const text = '<p>Record</p>'.repeat(12000) + '<p>Last record</p>'
  await page.locator('#file').setInputFiles(await illustrated(text))
  await expect(page.locator('#content p').first()).toHaveText('Record', { timeout: 15_000 })
  await expect(page.locator('#chapter-count')).toContainText('Part 1/')
  await page.locator('#search').click()
  await page.locator('#query').fill('Last record')
  await page.locator('#results button').click()
  await expect(page.locator('#content p').last()).toHaveText('Last record')
  await expect(page.getByText('Last record', { exact: true })).toBeInViewport()
  await expect(page.locator('body')).toHaveAttribute('data-first-yield', /\d+/)
  expect(Number(await page.locator('body').getAttribute('data-first-yield'))).toBeLessThan(12_000)
})

test('a long contents list can be paged without rendering thousands of buttons', async ({ page }) => {
  const zip = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false })
  const mimeType = 'application/epub+zip'
  const add = (name: string, value: string) => zip.add(name, new TextReader(value), { level: 0 })
  await add('mimetype', mimeType)
  await add('META-INF/container.xml', '<container><rootfiles><rootfile full-path="main.opf"/></rootfiles></container>')
  const ids = Array.from({ length: 270 }, (_, i) => 'ch' + String(i + 1))
  const items = ids.map(id => '<item id="' + id + '" href="' + id + '.xhtml" media-type="application/xhtml+xml"/>')
  const spine = ids.map(id => '<itemref idref="' + id + '"/>')
  await add('main.opf', '<package><metadata/><manifest>' + items.join('') + '</manifest><spine>' + spine.join('') + '</spine></package>')
  for (const id of ids) await add(id + '.xhtml', '<html><body><p>Text of ' + id + '</p></body></html>')
  await page.goto('./index.html')
  await page.locator('#file').setInputFiles({ name: 'long.epub', mimeType, buffer: Buffer.from(await zip.close()) })
  await expect(page.getByText('Text of ch1', { exact: true })).toBeVisible()
  expect(await page.locator('#chapters button').count()).toBeLessThan(140)
  await page.getByRole('button', { name: 'Next chapters' }).click()
  await page.getByRole('button', { name: /Chapter 130$/ }).click()
  await expect(page.getByText('Text of ch130')).toBeInViewport()
  await page.getByRole('button', { name: 'Previous chapters' }).click()
  await page.locator('#chapters button').first().click()
  await expect(page.getByText('Text of ch1', { exact: true })).toBeInViewport()
})

test('near-limit nested chapters only lay out the part in view, preserving full chapter coordinates', async ({ page }) => {
  const part = '<p>Text</p>'.repeat(48000)
  const source = '<section lang="fr"><p><a href="#end">Go to the last record</a></p>' +
    part + '<p id="end">End of the log</p></section>'
  await page.goto('./index.html')
  await page.locator('#file').setInputFiles(await illustrated(source))
  await expect(page.getByRole('link', { name: 'Go to the last record' })).toBeVisible({ timeout: 25_000 })
  expect(await page.locator('#content p').count()).toBeLessThan(1100)
  await page.getByRole('link', { name: 'Go to the last record' }).click()
  await expect(page.getByText('End of the log')).toBeInViewport()
  await expect(page.locator('#content section')).toHaveAttribute('lang', 'fr')
  await expect(page).toHaveURL(/\/0\/192021$/)
  await page.locator('#bookmark').click()
  await page.reload()
  await expect(page.getByText('End of the log')).toBeInViewport({ timeout: 15_000 })
  await expect(page.locator('#bookmark')).toHaveAttribute('aria-pressed', 'true')
})

test('excessive blank paragraphs leave the first text readable and preserve link offsets', async ({ page }) => {
  const body = '<p><br/></p>'.repeat(12000) +
    '<p><a href="#end">Next</a></p><p id="end">Full text</p>'
  await page.goto('./index.html')
  await page.locator('#file').setInputFiles(await illustrated(body))
  const link = page.getByRole('link', { name: 'Next', exact: true })
  await expect(link).toBeVisible()
  expect(await page.locator('#content p').count()).toBeLessThan(20)
  await expect(link).toBeInViewport()
  await link.click()
  await expect(page.getByText('Full text')).toBeInViewport()
  await expect(page).toHaveURL(/\/0\/4$/)
})

test('nested empty groups preserve link, bookmark and search coordinates offline', async ({ page, context }) => {
  await context.setOffline(true)
  // Both runs exceed 1,800 elements. In the second, no parent has over 64 children.
  const before = '<div><span/></div>'.repeat(901)
  const group = '<section>' + '<em><strong/></em>'.repeat(32) + '</section>'
  const body = before + '<p><a href="#landing">Jump</a></p>' +
    '<p>Line</p>'.repeat(100) + group.repeat(32) +
    '<p id="landing"><span>Harbor lights</span></p>'
  await page.goto('./index.html')
  await page.locator('#file').setInputFiles(await illustrated(body))
  const jump = page.getByRole('link', { name: 'Jump' })
  const landing = page.getByText('Harbor lights', { exact: true })
  await expect(jump).toBeInViewport()
  await expect(page.locator('#content div')).toHaveCount(4)
  await expect(page.locator('#content section')).toHaveCount(1)
  await expect(landing).not.toBeInViewport()
  await jump.click()
  await expect(landing).toBeInViewport()
  await expect(page).toHaveURL(/\/0\/404$/)
  await page.locator('#bookmark').click()
  // A fresh start without a fragment must restore the saved position itself.
  await page.goto('about:blank')
  await page.goto('./index.html')
  await expect(landing).toBeInViewport()
  await expect(page.locator('#bookmark')).toHaveAttribute('aria-pressed', 'true')

  await page.locator('#reader').focus()
  await page.keyboard.press('Home')
  await expect(jump).toBeInViewport()
  await page.locator('#search').click()
  await page.locator('#query').fill('Harbor lights')
  await page.locator('#results button').click()
  await expect(landing).toBeInViewport()
  await expect(page).toHaveURL(/\/0\/404$/)
  await expect(page.locator('#bookmark')).toHaveAttribute('aria-pressed', 'true')
})

test('a nested anchor, label and image interrupt otherwise empty runs', async ({ page }) => {
  const spaces = '<span><em/></span>'.repeat(100)
  const body = '<p>Start' + spaces + '<span><em id="pin"/></span>' + spaces +
    '<span><em title="Label"/></span>' + spaces +
    '<span><img src="../Images/map.png" alt="Map"/></span>' + spaces + 'End</p>'
  await page.goto('./index.html')
  await page.locator('#file').setInputFiles(await illustrated(body))
  await expect(page.locator('#epub-pin')).toHaveCount(1)
  await expect(page.getByTitle('Label', { exact: true })).toHaveCount(1)
  await expect(page.getByRole('img', { name: 'Map', exact: true })).toBeInViewport()
  await expect(page.locator('#content p')).toHaveText('StartEnd')
})

test('excessive empty markup with anchors fails safely while normal breaks and anchors survive', async ({ page }) => {
  const anchors = Array.from({ length: 2000 }, (_, i) => '<br id="line' + String(i) + '"/>')
  await page.goto('./index.html')
  await expect(page.locator('#content.sample h2')).toBeVisible()
  await page.locator('#file').setInputFiles(await illustrated(anchors.join('') + '<p>After anchors</p>'))
  await expect(page.locator('#notice')).toContainText('Too many empty elements')
  await expect(page.locator('#content.sample h2')).toBeVisible()
  const control = '<p>One<br/><br/><br/><br/><br/><br id="line"/>Two</p>'
  await page.locator('#file').setInputFiles(await illustrated(control))
  await expect(page.locator('#content')).toHaveText('OneTwo')
  await expect(page.locator('#content br')).toHaveCount(6)
  await expect(page.locator('#epub-line')).toHaveCount(1)
})

test('an import can be cancelled during chapter construction before replacing the current book', async ({ page }) => {
  await page.goto('./index.html')
  await expect(page.locator('#content.sample h2')).toBeVisible()
  await page.evaluate(() => {
    let count = 0
    const original = document.createElement.bind(document)
    document.createElement = function (tag: string, options?: ElementCreationOptions) {
      if (tag === 'p' && ++count === 500) setTimeout(() => {
        document.querySelector<HTMLButtonElement>('#cancel-import')?.click()
        document.body.dataset.cancelledAt = String(count)
      }, 0)
      return original(tag, options)
    }
  })
  await page.locator('#file').setInputFiles(await illustrated('<p>Delayed import</p>'.repeat(12000)))
  await expect(page.locator('body')).toHaveAttribute('data-cancelled-at', /\d+/)
  await expect(page.locator('#import')).toBeHidden()
  await expect(page.locator('#content.sample h2')).toBeVisible()
  await page.locator('#file').setInputFiles(await makeEpub(3))
  await expect(page.getByText('The ship left Québec at dawn.')).toBeInViewport()
})

test('next and previous cross part boundaries without skipping or duplicating text', async ({ page }) => {
  const body = Array.from({ length: 1400 }, (_, i) => '<p>Line ' + String(i) + '</p>').join('')
  await page.setViewportSize({ width: 320, height: 360 })
  await page.goto('./index.html')
  await page.locator('#file').setInputFiles(await illustrated(body))
  await expect(page.locator('#chapter-count')).toContainText('Part 1/')
  const last = await page.locator('#content p').last().textContent()
  const n = Number(last?.split(' ')[1])
  await page.locator('#reader').focus()
  await page.keyboard.press('End')
  await expect(page.locator('#content p').last()).toBeInViewport()
  await page.keyboard.press('PageDown')
  await expect(page.locator('#chapter-count')).toContainText('Part 2/')
  await expect(page.locator('#content p').first()).toHaveText('Line ' + String(n + 1))
  await page.keyboard.press('PageUp')
  await expect(page.locator('#chapter-count')).toContainText('Part 1/')
  await expect(page.locator('#content p').last()).toBeInViewport()
  await expect(page.locator('#content p').last()).toHaveText('Line ' + String(n))
})
