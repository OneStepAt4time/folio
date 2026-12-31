import { Buffer } from 'node:buffer'
import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { publication } from './publication'

const sample = 'Around the World in Eighty Days'
const firstCreator = 'A'.repeat(511)
const creators = [firstCreator, ...Array.from({ length: 14 }, (_, i) => 'Writer ' + String(i)), 'Zoë <script>']

async function save(page: Page, title: string, extra = '', identifier = true) {
  await page.locator('#file').setInputFiles(await publication({
    metadata: `<title>${title}</title>${identifier ? `<identifier>urn:catalog:${title}</identifier>` : ''}${extra}`,
  }))
  await expect(page.locator('#book-title')).toHaveText(title)
  await expect(page.locator('#import')).toBeHidden()
}

async function sorted(page: Page) {
  const shelf = page.locator('#books')
  const sort = page.getByRole('combobox', { name: 'Sort by' })
  await expect(sort.getByText('Series', { exact: true })).toHaveCount(1)
  await sort.selectOption({ label: 'Series' })
  await expect(shelf.locator('strong')).toHaveText(['Prelude', 'Crossing', 'Arrival', 'Atlas', 'Port', sample])
  await expect(shelf.getByText('East · 0', { exact: true })).toBeVisible()
  await expect(shelf.getByText('East · 2.5', { exact: true })).toBeVisible()
  const query = page.getByRole('searchbox', { name: 'Search library' })
  for (const term of ['East 0', 'zoe', 'chart', 'urn:catalog:prelude', 'pt-br']) {
    await query.fill(term)
    await expect(shelf.locator('strong')).toHaveText(['Prelude'])
  }
  await shelf.getByText('Book details', { exact: true }).press('Enter')
  const details = shelf.locator('details[open]')
  await expect(details.getByText('A chart <img src="https://unused.test/pixel">', { exact: true })).toBeVisible()
  await expect(details.getByText('pt-BR', { exact: true })).toBeVisible()
  await expect(details.getByText('urn:catalog:Prelude', { exact: true })).toBeVisible()
  await expect(details.getByText('Zoë <script>', { exact: true })).toBeVisible()
  await expect(details.locator('img, script, a')).toHaveCount(0)
  expect(await shelf.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1)
}

test('series order and searchable text metadata survive saving and restoring a local library', async ({ browser, page }) => {
  test.setTimeout(60_000)
  const requests: string[] = []
  async function offline(view: Page) {
    await view.context().setOffline(true)
    view.on('request', request => { if (/^https?:/i.test(request.url())) requests.push(request.url()) })
    await view.goto(new URL('../dist/index.html', import.meta.url).href)
    await expect(view.locator('#book-title')).toHaveText(sample)
  }
  await offline(page)
  const series = '<meta id="s" property="belongs-to-collection">East</meta>'
    + '<meta refines="#s" property="collection-type">series</meta>'
  const volume = (number: string) => series + `<meta refines="#s" property="group-position">${number}</meta>`
  await save(page, 'Arrival', volume('10'))
  await save(page, 'Port', '<meta name="calibre:series" content="West"/><meta name="calibre:series_index" content="1"/>')
  await save(page, 'Crossing', volume('2.5'))
  await save(page, 'Atlas', series)
  const names = [firstCreator + '🛶', ...creators.slice(1, -1), 'Zoë &lt;script&gt;', 'Beyond limit']
  await save(page, 'Prelude', volume('0') + `
    <title id="sub">A chart &lt;img src="https://unused.test/pixel"&gt;</title>
    <meta refines="#sub" property="title-type">subtitle</meta><language>pt-br</language>
    ${names.map(name => `<creator>${name}</creator>`).join('')}`)
  await page.reload()
  await expect(page.locator('#book-title')).toHaveText('Prelude')
  await page.locator('#library').click()
  await sorted(page)

  await page.getByText('Storage and backup').click()
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export backup' }).click()
  const buffer = await readFile(await (await pending).path())
  const backup: unknown = JSON.parse(buffer.toString())
  expect(backup).toMatchObject({
    books: expect.arrayContaining([expect.objectContaining({
      entry: expect.objectContaining({ title: 'Prelude', creators, sequence: 0 }),
    })]),
  })

  const fresh = await browser.newPage({ viewport: { width: 320, height: 640 } })
  try {
    await offline(fresh)
    await fresh.locator('#library').click()
    await fresh.getByText('Storage and backup').click()
    await fresh.locator('#backup-file').setInputFiles({ name: 'test.json', mimeType: 'application/json', buffer })
    await fresh.locator('#backup-confirm').click()
    await expect(fresh.locator('#backup-result')).toContainText('Backup merged')
    await fresh.getByText('Storage and backup').click()
    await expect(fresh.locator('#books').getByText('Reopen original EPUB')).toHaveCount(5)
    await sorted(fresh)
  } finally {
    await fresh.close()
  }
  expect(requests).toEqual([])
})

for (const [invalid, bad] of [
  ['more than 16 creators', [...creators, 'Extra']],
  ['a creator longer than 512 units', ['a'.repeat(513)]],
  ['a non-text creator', [{ name: 'Alex' }]],
] as const) {
  test('backup validation rejects ' + invalid, async ({ page }) => {
    await page.context().setOffline(true)
    await page.goto('./index.html')
    await page.locator('#library').click()
    await page.getByText('Storage and backup').click()
    const id = 'a'.repeat(64)
    const data = {
      format: 'folio', version: 1,
      appearance: { theme: 'paper', font: 'serif', size: 21, leading: '1.65' },
      books: [{ id, entry: { id, title: 'Voyage', author: 'Alex', creators: bad } }],
    }
    await page.locator('#backup-file').setInputFiles({
      name: 'test.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)),
    })
    await expect(page.locator('#backup-result')).toContainText('Invalid or incompatible backup')
    await expect(page.locator('#backup-confirm')).toBeHidden()
    await expect(page.locator('#books strong')).toHaveText([sample])
  })
}

test('a different coauthor beyond the byline limit keeps an otherwise identical edition separate', async ({ page }) => {
  await page.context().setOffline(true)
  await page.goto('./index.html')
  const by = (name: string) => `<creator>${firstCreator}</creator><creator>${name}</creator>`
  await save(page, 'Voyage', by('Alex'))
  await page.locator('#library').click()
  await page.locator('#books').getByText(sample).click()
  await expect(page.locator('#book-title')).toHaveText(sample)
  await save(page, 'Voyage', by('Dana'))
  await page.locator('#library').click()
  const shelf = page.locator('#books')
  await page.locator('#library-search').fill('Voyage')
  await page.locator('#library-sort').selectOption('author')
  await expect(shelf.locator('strong')).toHaveCount(2)
  await shelf.getByText('Book details').first().click()
  await expect(shelf.getByText('Alex', { exact: true })).toBeVisible()
  await shelf.getByText('Book details').last().click()
  await expect(shelf.getByText('Dana', { exact: true })).toBeVisible()
})

test('a single author without extra fields keeps a compact, readable entry', async ({ page }) => {
  await page.context().setOffline(true)
  await page.goto('./index.html')
  await save(page, 'Voyage', '<creator>Alex</creator>', false)
  await page.locator('#library').click()
  const shelf = page.locator('#books')
  await expect(shelf.getByText('Alex')).toBeVisible()
  await expect(shelf.locator('details')).toHaveCount(0)
  await shelf.getByText('Voyage').click()
  await expect(page.getByText('Leaving port')).toBeInViewport()
})
