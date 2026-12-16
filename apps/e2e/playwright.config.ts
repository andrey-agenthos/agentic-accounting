import { defineConfig, devices } from '@playwright/test';
import type { Locale } from '@sp/messages';
import { API_URL, WEB_PORT, WEB_URL } from './support/env';

/**
 * Browser tests of the whole app. `pnpm e2e` starts its own stack (fresh database, API, Vite) unless one is already
 * running on the e2e ports. Projects: desktop in `ba` (the full suite), phone in `ba` and desktop in `en` (the specs
 * tagged @phone and @en). Specs share one seeded database and run in file order, so each creates its own records.
 */
export default defineConfig<{ lang: Locale }>({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: WEB_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    locale: 'bs-BA',
    timezoneId: 'Europe/Sarajevo',
  },
  projects: [
    { name: 'setup', testMatch: /global\.setup\.ts/ },
    { name: 'desktop-ba', dependencies: ['setup'], use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 860 } } },
    { name: 'phone-ba', dependencies: ['setup'], grep: /@phone/, use: { ...devices['Pixel 7'], viewport: { width: 375, height: 812 } } },
    { name: 'desktop-en', dependencies: ['setup'], grep: /@en/, use: { ...devices['Desktop Chrome'], lang: 'en', locale: 'en-GB', viewport: { width: 1280, height: 860 } } },
  ],
  webServer: [
    { command: 'tsx scripts/start-api.ts', url: `${API_URL}/health`, reuseExistingServer: !process.env.CI, timeout: 180_000, stdout: 'ignore', stderr: 'pipe' },
    {
      command: `pnpm --filter @sp/web exec vite --port ${WEB_PORT} --strictPort --bypass-lock`,
      url: WEB_URL,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: { API_PROXY: API_URL },
    },
  ],
});
