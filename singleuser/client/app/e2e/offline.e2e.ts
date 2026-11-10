// The release offline, in its own browser and a new, empty context: once installed, an
// offline reload, and a page opened once the network drops with the app open. The fixtures check
// that no request leaves the origin.
import { computed, expect, openSample, test, waitForCached } from './fixtures.ts';
import { PRICES } from './helpers.ts';

test('once the release is installed, an offline reload opens a sample that still recomputes', async ({ page, server }) => {
  await openSample(page, PRICES);
  await computed(page);
  await waitForCached(page);

  // The server refuses every request from here
  server.offline = true;
  await page.reload();
  await page.locator('#snapshot-shown').waitFor({ state: 'attached' });
  // Another symbol, so the values can only come from Python
  const symbol = page.getByRole('textbox', { name: 'Symbol' });
  await symbol.fill('XYZ');
  await symbol.press('Enter');
  await expect(page.getByRole('button', { name: 'Show XYZ' })).toHaveCount(3);
});

test('a dagboard opened after the network drops, with the app open, opens', async ({ page, server }) => {
  // Cached before the second sample opens: until the release is ready, the Service Worker leaves
  // navigations to the network, and Firefox never shows a page it left as controlled
  await openSample(page, 'portfolio-and-pnl');
  await waitForCached(page);
  await openSample(page, PRICES);
  await computed(page);
  await waitForCached(page);

  // The network drops with the page open: the browser says it's offline
  server.offline = true;
  await page.context().setOffline(true);
  // The workspace's other dagboard, which the page hasn't read, opened in the page, as a link in it does
  await page.evaluate(() => {
    history.pushState({}, '', '/dagboards/Portfolio%20and%20PnL');
    dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(page.getByText('Portfolio and PnL', { exact: true }).first()).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.mq-brand-loader')).toHaveCount(0);
});
