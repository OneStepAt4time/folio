import { expect, test } from '@playwright/test'
import { publication } from './publication'

test.beforeEach(async ({ page }) => {
  await page.context().setOffline(true)
  await page.goto('./index.html')
})

test('package language reaches the article while Arabic and Latin spans keep their direction', async ({ page }) => {
  await page.locator('#file').setInputFiles(await publication({
    metadata: '<language>it-IT</language>',
    body: `<p>Buongiorno.</p><p xml:lang="ar" dir="rtl">سنة <span lang="en" dir="ltr">2024</span></p>
      <p lang="not a language" dir="sideways">A domani.</p>`,
  }))
  const article = page.getByRole('article')
  await expect(article.getByText('Buongiorno.')).toBeInViewport()
  await expect(article).toHaveAttribute('lang', 'it-IT')
  await expect(article.getByText('سنة')).toHaveAttribute('lang', 'ar')
  await expect(article.getByText('سنة')).toHaveCSS('direction', 'rtl')
  const year = article.getByText('2024')
  await expect(year).toHaveAttribute('lang', 'en')
  await expect(year).toHaveCSS('direction', 'ltr')
  await expect(article.getByText('A domani.')).not.toHaveAttribute('lang')
  await expect(article.getByText('A domani.')).not.toHaveAttribute('dir')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
})

test('XHTML overrides package language and direction for a chapter only', async ({ page }) => {
  await page.locator('#file').setInputFiles(await publication({
    metadata: '<language>it</language>',
    manifest: '<item id="b" href="b.xhtml" media-type="application/xhtml+xml"/>',
    spine: '<itemref idref="a"/><itemref idref="b"/>',
    files: {
      'Book/a.xhtml': '<html xml:lang="ar" dir="rtl"><body><p>صباح الخير</p></body></html>',
      'Book/b.xhtml': '<html lang="fr"><body xml:lang="de"><p>Guten Tag</p></body></html>',
    },
  }))
  const article = page.getByRole('article')
  await expect(article.getByText('صباح الخير')).toBeInViewport()
  await expect(article).toHaveAttribute('lang', 'ar')
  await expect(article).toHaveCSS('direction', 'rtl')
  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(article.getByText('Guten Tag')).toBeInViewport()
  await expect(article).toHaveAttribute('lang', 'de')
  await expect(article).toHaveCSS('direction', 'ltr')
})
