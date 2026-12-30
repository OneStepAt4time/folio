import { readdir } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { makeEpub } from './fixtures'

test('the distributable is one HTML file with its own policy and credits', async ({ page }) => {
  expect(await readdir(new URL('../dist/', import.meta.url))).toEqual(['index.html'])
  await page.goto('./index.html')
  await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveAttribute('content', /script-src 'sha256-/)
  await expect(page.locator('script[src], link[rel="stylesheet"]')).toHaveCount(0)
  const notices = page.locator('#credits')
  await expect(notices).toContainText('Folio contributors')
  await expect(notices).toContainText('George M. Towle')
  await expect(notices).toContainText('SIL OPEN FONT LICENSE')
})

test('the sample and an imported book work offline without network requests', async ({ context, page }) => {
  const network: string[] = []
  context.on('request', request => {
    if (/^https?:/i.test(request.url())) network.push(request.url())
  })
  await context.setOffline(true)
  await page.goto('./index.html')
  await expect(page.getByRole('heading', { name: 'Mr. Phileas Fogg' })).toBeVisible()
  await page.locator('#file').setInputFiles(await makeEpub(3, { includeExtras: true }))
  await expect(page.getByRole('img', { name: 'Harbor map' })).toHaveJSProperty('naturalWidth', 1)
  await page.reload()
  await expect(page.getByText('The ship left Québec at dawn.')).toBeInViewport()
  expect(network).toEqual([])
})

test('opening a book on an insecure host explains how to enable imports', async ({ page }) => {
  // Serve the build in a non-loopback HTTP context without contacting a server.
  await page.route('http://folio.invalid/', route => route.fulfill({ path: 'dist/index.html' }))
  await page.goto('http://folio.invalid/')
  await page.locator('#file').setInputFiles(await makeEpub(3))
  await expect(page.getByRole('status').filter({ hasText: 'HTTPS' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Mr. Phileas Fogg' })).toBeVisible()
})
