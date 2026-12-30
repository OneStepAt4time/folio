import { expect, test } from '@playwright/test'
import { makeEpub } from './fixtures'

test('a late duplicate cannot replace the next worker reply', async ({ page }) => {
  await page.addInitScript(() => {
    window.Worker = class extends Worker {
      private prior: MessageEvent<unknown> | undefined

      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options)
        this.addEventListener('message', event => { this.prior = event })
      }

      override postMessage(message: unknown, transfer: Transferable[] | StructuredSerializeOptions = []) {
        if (Array.isArray(transfer)) super.postMessage(message, transfer)
        else super.postMessage(message, transfer)
        if (this.prior) {
          this.dispatchEvent(new MessageEvent('message', { data: this.prior.data }))
          document.body.dataset.duplicate = 'delivered'
        }
      }
    }
  })
  await page.goto('./index.html')
  await page.locator('#file').setInputFiles(await makeEpub(3))
  await expect(page.locator('body')).toHaveAttribute('data-duplicate', 'delivered')
  await page.getByRole('link', { name: 'Go ashore' }).click({ timeout: 5000 })
  await expect(page.getByText('At last, dry land!')).toBeInViewport()
  await expect(page.getByRole('status').filter({ hasText: /could not/ })).toHaveCount(0)
})
