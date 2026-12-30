import { expect, test } from '@playwright/test'
import { ZipReader } from '@zip.js/zip.js/lib/zip-core-native.js'
import { openArchive, PROTECTED_EPUB, LimitError } from '../src/epub-archive'
import { publication } from './publication'

/** Exercise the worker parser directly so the DOM and browser launch stay
 * outside these measurements. RSS includes the Playwright worker and ZIP code. */
test('attribute and navigation work limits stop XML processing within the operation budget', async () => {
  const attrs = Array.from({ length: 50 }, (_, i) => ` a${i}="value"`).join('')
  const toc = Array.from({ length: 8193 }, (_, i) => `<a href="#frag${i}">Line ${i}</a>`).join('')
  const { buffer } = await publication({
    body: `<span${attrs}/>`.repeat(2100), store: ['Book/a.xhtml'],
    files: { 'Book/toc.xhtml': `<nav>${toc}</nav>` },
  })
  const archive = await openArchive(new File([buffer], 'work.epub'))
  for (const [path, role] of [['Book/a.xhtml', 'chapter'], ['Book/toc.xhtml', 'navigation']] as const) {
    const elapsed: number[] = []
    const baseline = process.resourceUsage().maxRSS
    for (let i = 0; i < 6; i++) {
      const start = performance.now()
      await expect(archive.document(path, role)).rejects.toBeInstanceOf(LimitError)
      if (i > 0) elapsed.push(performance.now() - start)
    }
    elapsed.sort((a, b) => a - b)
    const rssGrowthKiB = process.resourceUsage().maxRSS - baseline
    await test.info().attach(role, { body: JSON.stringify({ elapsed, rssGrowthKiB }), contentType: 'application/json' })
    expect(elapsed.at(-1)).toBeLessThan(30_000)
    expect(rssGrowthKiB).toBeLessThan(128 * 1024)
  }
})

test('a cleanup error cannot mask the primary archive error', async () => {
  const { buffer } = await publication({})
  const raw = Uint8Array.from(buffer)
  const target = raw.findIndex((byte, i) => i > 0 && byte === 0x50 && raw[i + 1] === 0x4b && raw[i + 2] === 1)
  expect(target).toBeGreaterThan(0)
  raw[6] = 1
  raw[target + 8] = 1
  const close = Object.getOwnPropertyDescriptor(ZipReader.prototype, 'close')
  if (!close) throw new Error('Expected a close method on ZipReader')
  let closed = false
  ZipReader.prototype.close = () => {
    closed = true
    return Promise.reject(new Error('Cleanup failure'))
  }
  try {
    await expect(openArchive(new File([raw], 'protected.epub'))).rejects.toThrow(PROTECTED_EPUB)
    expect(closed).toBe(true)
  } finally {
    Object.defineProperty(ZipReader.prototype, 'close', close)
  }
})
