import { defineConfig, devices } from '@playwright/test';

/**
 * Post-release smoke test against the deployed site (research R11, check 5).
 * The default `playwright.config.ts` runs `tests/e2e` against the dev server;
 * this one runs only `tests/deployed` against `DEPLOYED_BASE_URL` and starts nothing.
 */
const baseURL = process.env.DEPLOYED_BASE_URL;
if (!baseURL) {
  throw new Error('Set DEPLOYED_BASE_URL to the site to check, e.g. https://example.test');
}

export default defineConfig({
  testDir: './tests/deployed',
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL,
    trace: 'off',
    headless: true,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
