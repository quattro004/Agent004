import { expect, test, type ConsoleMessage, type Request } from '@playwright/test';

/**
 * Check 5 of post-release verification (research R11): the deployed page loads
 * every same-origin asset it references and starts without an error. It does
 * not sign in, so it cannot tell a working conversation from a broken one;
 * that stays a human check.
 */
test('the entry page loads its assets and starts without errors', async ({ page, baseURL }) => {
  const origin = new URL(baseURL ?? '').origin;
  const failedAssets: string[] = [];
  const startupErrors: string[] = [];

  page.on('response', (response) => {
    const url = new URL(response.url());
    if (url.origin === origin && response.status() >= 400) {
      failedAssets.push(`${response.status()} ${url.pathname}`);
    }
  });
  page.on('requestfailed', (request: Request) => {
    const url = new URL(request.url());
    if (url.origin === origin) failedAssets.push(`failed ${url.pathname}`);
  });
  page.on('pageerror', (error) => startupErrors.push(`page error: ${error.name}`));
  page.on('console', (message: ConsoleMessage) => {
    if (message.type() === 'error') startupErrors.push(`console error: ${message.text()}`);
  });

  await page.goto('/', { waitUntil: 'networkidle' });

  // Asset failures first: they are the cause, and an empty page is only the symptom.
  expect(failedAssets, 'same-origin requests that failed').toEqual([]);
  await expect(page.locator('#root')).not.toBeEmpty();
  expect(startupErrors, 'errors during startup').toEqual([]);
});
