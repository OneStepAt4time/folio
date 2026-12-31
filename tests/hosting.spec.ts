import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { makeEpub } from './fixtures'

const origin = 'https://reader.test'
const reader = origin + '/folio.html'

// Run the actual copy-paste example against the sealed release.
async function hostedBuild() {
  const guide = await readFile(new URL('../docs/hosting.md', import.meta.url), 'utf8')
  const block = /```http\r?\n([\s\S]+?)\r?\n```/.exec(guide)?.[1]
  if (!block) throw new Error('Missing HTTP response headers in hosting.md')
  const headers: Record<string, string> = {}
  for (const line of block.split(/\r?\n/)) {
    const colon = line.indexOf(':')
    const name = line.slice(0, colon).toLowerCase()
    const value = line.slice(colon + 1).trim()
    if (!/^[a-z-]+$/.test(name) || colon < 1 || !value || name in headers) {
      throw new Error('Invalid or duplicate header in hosting.md: ' + line)
    }
    headers[name] = value
  }
  // Fulfilling from a path makes Playwright infer a MIME type and drop the charset.
  return { headers, body: await readFile('dist/index.html') }
}

test('the hosted reader works offline and paths on one origin share a library', async ({ context, page }) => {
  test.setTimeout(60_000)
  const build = await hostedBuild()
  const sibling = origin + '/another/folio.html'
  const separate = 'https://separate.test/'
  const traffic: string[] = []
  await context.route(/^https?:/, async route => {
    const request = route.request()
    traffic.push(request.url())
    if (request.isNavigationRequest() && [reader, sibling].includes(request.url())) {
      await route.fulfill(build)
    } else if (request.isNavigationRequest() && request.url() === separate) {
      // Inspect a clean origin before the reader opens a new database there.
      await route.fulfill({ contentType: 'text/html', body: '<title>Separate origin</title>' })
    } else {
      await route.abort()
    }
  })
  const response = await page.goto(reader)
  if (!response) throw new Error('Missing document response')
  expect(response.headers()).toMatchObject({
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': expect.stringContaining("frame-ancestors 'none'"),
    'x-frame-options': 'DENY',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'permissions-policy': 'camera=(), microphone=(), geolocation=()',
    'cross-origin-opener-policy': 'same-origin',
    'cross-origin-resource-policy': 'same-origin',
    'strict-transport-security': 'max-age=31536000',
    'cache-control': 'no-cache, no-transform',
  })
  expect((await response.body()).equals(build.body)).toBe(true)
  expect(response.headers()['content-security-policy']).toContain("connect-src 'none'")
  await context.setOffline(true)
  await expect(page.getByRole('heading', { name: 'Mr. Phileas Fogg' })).toBeVisible()
  await page.evaluate(() => localStorage.setItem('test-marker', 'reader'))
  await page.locator('#file').setInputFiles(await makeEpub(3, { includeExtras: true }))
  await expect(page.getByRole('img', { name: 'Harbor map' })).toHaveJSProperty('naturalWidth', 1)
  await page.getByRole('link', { name: 'Go ashore' }).click()
  const destination = page.getByText('At last, dry land!')
  await expect(destination).toBeInViewport()
  await page.locator('#library').click()
  await expect(page.getByRole('dialog').getByText('Wind & Sea', { exact: true })).toBeVisible()

  await context.setOffline(false)
  await page.goto(sibling)
  await expect(destination).toBeInViewport({ timeout: 15_000 })
  expect(await page.evaluate(() => localStorage.getItem('test-marker'))).toBe('reader')
  expect(await page.evaluate(() => indexedDB.databases())).not.toHaveLength(0)
  await page.goto(separate)
  expect(await page.evaluate(() => indexedDB.databases())).toHaveLength(0)
  expect(await page.evaluate(() => localStorage.getItem('test-marker'))).toBeNull()
  expect(traffic).toEqual([reader, sibling, separate])
})

for (const parent of [origin, 'https://separate.test']) {
  test('CSP and X-Frame-Options each prevent framing by ' + parent, async ({ context, page }) => {
    const build = await hostedBuild()
    const variants = ['control', 'csp', 'xfo', 'both']
    const served: string[] = []
    await context.route(/^https?:/, async route => {
      const url = route.request().url()
      if (url === parent + '/') {
        const body = variants.map(name => `<iframe title="${name}" src="${origin}/${name}"></iframe>`).join('')
        await route.fulfill({ body, contentType: 'text/html' })
        return
      }
      const variant = variants.find(name => url === origin + '/' + name)
      if (!variant) return route.abort()
      const policy = { ...build.headers }
      if (variant === 'control' || variant === 'xfo') delete policy['content-security-policy']
      if (variant === 'control' || variant === 'csp') delete policy['x-frame-options']
      await route.fulfill({ body: build.body, headers: policy })
      served.push(variant)
    })
    await page.goto(parent)
    // The control retains the reader's embedded meta CSP and all unrelated headers.
    await expect(page.frameLocator('[title=control]').getByRole('heading', { name: 'Mr. Phileas Fogg' })).toBeVisible()
    expect(served.sort()).toEqual(variants.sort())
    // The control may already have written the current reading position.
    // Compare document URLs so hashes cannot mask a loaded blocked page.
    const frames = page.frames().map(frame => frame.url().split('#')[0])
    expect(frames).toContain(origin + '/control')
    for (const blocked of ['csp', 'xfo', 'both']) expect(frames).not.toContain(origin + '/' + blocked)
  })
}
