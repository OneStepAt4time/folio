import { defineConfig, devices } from '@playwright/test'

const smoke = /compatibility\.spec\.ts/
const matrix = process.env.FOLIO_MATRIX === '1'

export default defineConfig({
  testDir: './tests',
  forbidOnly: !!process.env.CI,
  projects: matrix ? [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'firefox', testMatch: smoke, use: { browserName: 'firefox' } },
    { name: 'webkit', testMatch: smoke, use: { browserName: 'webkit' } },
    { name: 'phone', testMatch: smoke, use: { ...devices['Pixel 7'], browserName: 'chromium' } },
    { name: 'ios-layout', testMatch: smoke, use: { ...devices['iPhone 13'], browserName: 'webkit' } },
  ] : [
    { name: 'desktop', use: { channel: process.env.PLAYWRIGHT_CHANNEL ?? 'chrome' } },
  ],
  use: {
    baseURL: new URL('./dist/', import.meta.url).href,
    locale: 'en-US',
    trace: 'retain-on-failure',
  },
})
