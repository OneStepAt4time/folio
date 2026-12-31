import { expect, test as base, webkit } from '@playwright/test'
import { makeEpub } from './fixtures'

// WebKit's private browsing context cannot store Blob records on Windows.
// Exercise the same disk-backed library that a regular browser profile uses.
const test = base.extend({
  context: async ({ browserName, context }, use, info) => {
    if (browserName !== 'webkit') return use(context)
    const profile = await webkit.launchPersistentContext('', {
      viewport: info.project.use.viewport ?? { width: 1280, height: 720 },
      hasTouch: Boolean(info.project.use.hasTouch),
      isMobile: Boolean(info.project.use.isMobile),
    })
    try {
      await use(profile)
    } finally {
      await profile.close()
    }
  },
})

for (const target of ['file', 'https'] as const) {
  test(target + ' reads offline, follows a note and restores a saved position', async ({ context, page }, testInfo) => {
    test.setTimeout(60_000)
    const hosted = 'https://reader.test/'
    const traffic: string[] = []
    context.on('request', request => {
      if (/^https?:/.test(request.url()) && !(request.isNavigationRequest() && request.url() === hosted)) {
        traffic.push(request.url())
      }
    })
    // Only the document itself is fulfilled. No DNS, server, or external assets.
    await page.route(hosted, route => route.fulfill({ path: 'dist/index.html', contentType: 'text/html' }))
    if (target === 'file') await context.setOffline(true)
    await page.goto(target === 'https' ? hosted : new URL('../dist/index.html', import.meta.url).href)
    await context.setOffline(true)
    const touch = testInfo.project.use.hasTouch
    const activate = async (id: string) => touch ? page.locator(id).tap() : page.locator(id).click()
    await expect(page.getByRole('heading', { name: 'Mr. Phileas Fogg' })).toBeVisible()
    await activate('#next')
    await expect(page.locator('#progress')).toHaveValue('2')
    await page.locator('#file').setInputFiles(await makeEpub(3))
    await expect(page.getByText('The ship left Québec at dawn.')).toBeInViewport({ timeout: 15_000 })
    await expect(page.getByRole('img', { name: 'Harbor map' })).toHaveJSProperty('naturalWidth', 1)
    await activate('#content a')
    await expect(page.getByText('At last, dry land!')).toBeInViewport()
    await activate('#bookmark')
    await expect(page.locator('#bookmark')).toHaveAttribute('aria-pressed', 'true')
    await activate('#library')
    await expect(page.getByRole('dialog').getByText('Wind & Sea', { exact: true })).toBeVisible()
    if (target === 'https') await context.setOffline(false)
    await page.reload()
    await expect(page.getByText('At last, dry land!')).toBeInViewport({ timeout: 15_000 })
    await expect(page.locator('#bookmark')).toHaveAttribute('aria-pressed', 'true')
    expect(traffic).toEqual([])
  })
}
