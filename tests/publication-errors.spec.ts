import { expect, test } from '@playwright/test'
import { publication } from './publication'

test.beforeEach(async ({ page }) => {
  await page.context().setOffline(true)
  await page.goto('./index.html')
})

test('malformed navigation and an unused invalid name are isolated from the readable chapter', async ({ page }) => {
  await page.locator('#file').setInputFiles(await publication({
    manifest: '<item id="nav" properties="nav" media-type="application/xhtml+xml" href="toc.xhtml"/>',
    files: { 'Book/toc.xhtml': '<nav><a>Unclosed', 'vendor:unused': 'Unused' },
  }))
  await expect(page.getByText('Leaving port')).toBeInViewport()
  await expect(page.getByText(/navigation.*unavailable/i)).toBeVisible()
  await expect(page.getByText(/archive entries/i)).toBeVisible()
})

test('an oversized image degrades to alternative text with a notice', async ({ page }) => {
  await page.locator('#file').setInputFiles(await publication({
    manifest: '<item id="large" media-type="image/png" href="large.png"/>',
    files: { 'Book/large.png': new Uint8Array(16 * 1024 * 1024 + 1) },
    body: '<p>Leaving port</p><p><img src="large.png" alt="Uncharted sea"/></p>',
  }))
  await expect(page.getByText('Leaving port')).toBeInViewport()
  await expect(page.getByText('Uncharted sea')).toBeVisible()
  await expect(page.getByText(/illustrations.*unavailable/i)).toBeVisible()
})

for (const [roles, resource] of Object.entries({
  'container and package': { root: 'META-INF/container.xml' },
  'package and chapter': {
    manifest: '<item id="b" media-type="application/xhtml+xml" href="package.opf"/>', spine: '<itemref idref="b"/>',
  },
  'chapter and image': { manifest: '<item id="b" media-type="image/png" href="a.xhtml"/>' },
  'encryption and chapter': {
    manifest: '<item id="b" media-type="application/xhtml+xml" href="../META-INF/encryption.xml"/>',
    spine: '<itemref idref="b"/>', files: { 'META-INF/encryption.xml': '<encryption/>' },
  },
})) {
  test(`conflicting roles are reported for ${roles}`, async ({ page }) => {
    await page.locator('#file').setInputFiles(await publication(resource))
    await expect(page.getByRole('status').filter({ hasText: /conflicting roles/i })).toBeVisible()
  })
}

test('a document can be read again after eviction from the fragment cache', async ({ page }) => {
  await page.locator('#file').setInputFiles(await publication({
    manifest: '<item id="b" href="b.xhtml" media-type="application/xhtml+xml"/><item id="c" href="c.xhtml" media-type="application/xhtml+xml"/>',
    spine: '<itemref idref="a"/><itemref idref="b"/><itemref idref="c"/>',
    body: '<a href="b.xhtml">East</a>',
    files: {
      'Book/b.xhtml': '<html><body><a href="c.xhtml">South</a></body></html>',
      'Book/c.xhtml': '<html><body><a href="a.xhtml">West</a></body></html>',
    },
  }))
  for (const name of ['East', 'South', 'West']) {
    await page.getByRole('link', { name }).click()
  }
  await expect(page.getByRole('link', { name: 'East' })).toBeInViewport()
})

test('invalid encryption metadata prevents displaying text of unknown protection status', async ({ page }) => {
  await page.locator('#file').setInputFiles(await publication({
    files: { 'META-INF/encryption.xml': '<encryption><CipherReference URI="Book/a.xhtml"/>' },
  }))
  await expect(page.getByRole('status').filter({ hasText: /could not verify/ })).toBeVisible()
  await expect(page.getByText('Leaving port')).toHaveCount(0)
})
