import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests',
  use: {
    baseURL: new URL('./dist/', import.meta.url).href,
    channel: process.env.PLAYWRIGHT_CHANNEL ?? 'chrome',
    locale: 'en-US',
    trace: 'retain-on-failure',
  },
})
