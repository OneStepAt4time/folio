import { expect, test } from '@playwright/test'
import { png } from './fixtures'
import { publication } from './publication'

test.beforeEach(async ({ page }) => {
  await page.context().setOffline(true)
  await page.goto('./index.html')
})

test('spans, linked column headers and image sizes survive without active attributes', async ({ page }) => {
  const remote: string[] = []
  page.on('request', request => { if (/^https?:/u.test(request.url())) remote.push(request.url()) })
  await page.locator('#file').setInputFiles(await publication({
    body: `<table><caption>Distance</caption>
      <tr><th scope="colgroup" colspan="2" id="group">Travel</th></tr>
      <tr><th id="a" scope="col">City</th><th id="b" scope="col">Miles</th></tr>
      <tr><td rowspan="2" headers="group a" onclick="bad()">Naples</td><td>33</td></tr>
      <tr><td colspan="-1" rowspan="1000000">34</td></tr></table>
      <img alt="Map" src="map.png" width="64" height="32" onload="bad()" style="display:none"/>
      <img alt="Web" src="https://example.invalid/map.png"/>`,
    manifest: '<item id="m" media-type="image/png" href="map.png"/>',
    files: { 'Book/map.png': png },
  }))
  const table = page.getByRole('table', { name: 'Distance' })
  const header = table.getByText('Travel')
  await expect(header).toHaveAttribute('scope', 'colgroup')
  await expect(header).toHaveJSProperty('colSpan', 2)
  await expect(header).toHaveAttribute('id', 'epub-group')
  const city = table.getByText('Naples')
  await expect(city).toHaveAttribute('headers', 'epub-group epub-a')
  await expect(city).toHaveJSProperty('rowSpan', 2)
  await expect(city).not.toHaveAttribute('onclick')
  await expect(table.getByText('34')).toHaveJSProperty('rowSpan', 1)
  await expect(table.getByText('34')).toHaveJSProperty('colSpan', 1)
  const map = page.getByRole('img', { name: 'Map' })
  await expect(map).toHaveJSProperty('naturalWidth', 1)
  await expect(map).toHaveAttribute('width', '64')
  await expect(map).toHaveAttribute('height', '32')
  await expect(map).not.toHaveAttribute('onload')
  await expect(map).toBeInViewport()
  expect(remote).toEqual([])
})

test('omit hidden and graphical text while exposing details as static prose', async ({ page }) => {
  await page.locator('#file').setInputFiles(await publication({
    body: `<p>Visible passage</p><p aria-hidden="true">Hidden duplicate</p>
      <dialog>Hidden prompt</dialog><map><p>Hidden hotspot</p></map><p hidden="">Hidden paragraph</p>
      <svg><metadata>Hidden data</metadata><defs>Hidden definition</defs><text>Hidden chart</text></svg>
      <math><mi>Hidden formula</mi><annotation>Hidden annotation</annotation></math>
      <details><summary>Weather</summary><p>Moderate wind.</p></details>`,
  }))
  const article = page.getByRole('article')
  await expect(article.getByText('Visible passage')).toBeInViewport()
  await expect(article).not.toContainText('Hidden')
  await expect(article.getByText('Weather')).toBeInViewport()
  await expect(article.getByText('Moderate wind.')).toBeInViewport()
})

test('nested anchors follow document order and preserve wrappers, preface and links', async ({ page }) => {
  await page.locator('#file').setInputFiles(await publication({
    manifest: '<item id="nav" properties="nav" media-type="application/xhtml+xml" href="toc.xhtml"/>',
    files: { 'Book/toc.xhtml': '<nav><a href="a.xhtml#b">Beta</a><a href="a.xhtml#a">Alpha</a></nav>' },
    body: `<p>Preface</p><section dir="rtl" lang="ar"><h2 id="a">First</h2><p><a href="#b">Jump</a></p>
      <h2 id="b">Second</h2><p><a href="#a">Return</a></p></section>`,
  }))
  const article = page.getByRole('article')
  await expect(article.getByText('Preface')).toBeInViewport()
  await expect(page.locator('#chapters button')).toHaveText([/Alpha/, /Beta/])
  await expect(article.getByText('First')).toBeInViewport()
  await expect(article.getByText('Second')).toHaveCount(0)
  await page.getByRole('link', { name: 'Jump' }).click()
  await expect(article.getByText('Second')).toHaveCSS('direction', 'rtl')
  await expect(article.getByText('Preface')).toHaveCount(0)
  await page.getByRole('link', { name: 'Return' }).click()
  await expect(article.getByText('First')).toBeInViewport()
})

test('repeated spine documents remain reachable and missing resources produce a warning', async ({ page }) => {
  await page.locator('#file').setInputFiles(await publication({
    manifest: '<item id="missing" href="missing.xhtml" media-type="application/xhtml+xml"/>',
    spine: '<itemref idref="a"/><itemref idref="unknown"/><itemref idref="missing"/><itemref idref="a"/>',
  }))
  await expect(page.getByText('Leaving port')).toBeInViewport()
  await expect(page.locator('#chapters button')).toHaveCount(2)
  await expect(page.getByText(/2 reading order entries/i)).toBeVisible()
  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(page.locator('#chapter-count')).toContainText('2 of 2')
  await expect(page.getByText('Leaving port')).toBeInViewport()
})

test('auxiliary notes open on request without moving the primary reading position', async ({ page }) => {
  await page.locator('#file').setInputFiles(await publication({
    manifest: '<item id="note" href="n.xhtml" media-type="application/xhtml+xml"/>',
    spine: '<itemref idref="a"/><itemref idref="note" linear="no"/>',
    body: '<p id="return">Leaving port</p><a href="n.xhtml#note">Weather note</a>',
    files: { 'Book/n.xhtml': '<html lang="fr"><body><p id="note">Pluie.</p><a href="a.xhtml#return">Back to ship</a></body></html>' },
  }))
  await expect(page.getByText('Leaving port')).toBeInViewport()
  await expect(page.locator('#chapters button')).toHaveCount(1)
  const trigger = page.getByRole('button', { name: /Weather note/ })
  await trigger.press('Enter')
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('Pluie.')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  await trigger.click()
  await dialog.getByRole('link', { name: 'Back to ship' }).click()
  await expect(dialog).not.toBeVisible()
  await expect(page.getByText('Leaving port')).toBeInViewport()
  await expect(page.locator('#chapter-count')).toContainText('1 of 1')
})

test('web destinations can be inspected and selected without navigating or issuing requests', async ({ page }) => {
  const remote: string[] = []
  page.on('request', request => { if (/^https?:/u.test(request.url())) remote.push(request.url()) })
  await page.locator('#file').setInputFiles(await publication({
    body: `<p><a href="https://example.invalid/article?q=sea">Journal</a>
      <a href="javascript:bad()">Code</a><a href="file:///C:/test">File</a>
      <a href="https://name:password@example.invalid/">Credentials</a></p>`,
  }))
  const article = page.getByRole('article')
  await expect(article.getByText('Journal')).toBeInViewport()
  await expect(article.getByRole('button')).toHaveCount(1)
  await expect(article.getByRole('link')).toHaveCount(0)
  const trigger = article.getByRole('button', { name: /Journal/ })
  await trigger.press('Enter')
  const url = page.getByRole('textbox', { name: /web address/i })
  await expect(url).toHaveValue('https://example.invalid/article?q=sea')
  await expect(url).toBeFocused()
  expect(await url.evaluate(node => node instanceof HTMLInputElement && node.selectionEnd === node.value.length
    && node.selectionStart === 0)).toBe(true)
  await page.keyboard.press('ControlOrMeta+c')
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  await expect(article.getByText('Journal')).toBeInViewport()
  expect(remote).toEqual([])
})
