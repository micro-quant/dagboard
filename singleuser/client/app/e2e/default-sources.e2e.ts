// The default sources, on a release built with APP_DEFAULT_SOURCES=on, which `APP_DEFAULT_SOURCES=on
// npm run e2e` builds; on any other release, these tests are skipped. A new workspace lists
// brickutils and the samples as default sources in Settings' Sources, at the release the app
// pins, read-only, with no Remove, and no built-in library beside them. A Python sample of the
// samples' source opens in it, read-only, from its row, and computes with no brick failing, and,
// once the release is installed, again after an offline reload. The fixtures check that no
// request leaves the origin. A library's brick opens at /<library>/bricks/<module.path>, read-only,
// where its earlier /microquant/<library>/bricks/<module.path> redirects, and the sidebar lists it there.
import type { Locator, Page } from '@playwright/test';
import { computed, expect, test, waitForCached, withDefaultSources } from './fixtures.ts';
import { openSourceRow } from './helpers.ts';

/** A Python sample whose bricks need no network. */
const TITLE = 'Prices and indicators';

/** Shows Settings' Sources, from the sidebar's gear. */
async function showSources(page: Page): Promise<Locator> {
  await page.getByTestId('sidebar').getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: /^Sources/ }).click();
  const section = page.getByTestId('settings-section');
  await expect(section.getByRole('heading', { name: 'Sources', exact: true })).toBeVisible();
  return section;
}

/** Waits for the dagboard's compute to end with no brick failing. */
async function computedWithoutFailing(page: Page): Promise<void> {
  await computed(page);
  await expect(page.locator('[data-tour="dagboard-error-details-button"]')).toHaveCount(0);
}

test.beforeEach(() => {
  test.skip(!withDefaultSources(), 'the release was built without APP_DEFAULT_SOURCES=on');
});

test("a new workspace has the default sources, and a Python sample opens from the samples' source, computes, and opens again offline", async ({ page, server }) => {
  await page.goto('/');
  const sources = await showSources(page);
  const row = (namespace: string) => sources.locator(`[data-testid="workspace-source"][data-source="${namespace}"]`);
  await expect(row('brickutils').getByTestId('source-line')).toHaveText(/^brickutils · Default · library\/v\d+\.\d+\.\d+$/);
  await expect(row('examples').getByTestId('source-line')).toHaveText(/^Samples · Default · library\/v\d+\.\d+\.\d+$/);
  await expect(row('examples').getByTestId('source-attention')).toHaveCount(0);
  await expect(sources.getByTestId('built-in-source')).toHaveCount(0);

  await openSourceRow(row('examples'));
  await expect(row('examples').getByTestId('source-default')).toBeVisible();
  await expect(row('examples').getByTestId('source-remove')).toHaveCount(0);
  await row('examples').getByTestId('source-dagboards-toggle').click();
  await row('examples').locator(`[data-dagboard="${TITLE}"]`).getByTestId('source-dagboard-open').click();

  await expect(page).toHaveURL(new RegExp(`/examples/dagboards/${encodeURIComponent(TITLE)}(\\?|$)`));
  await expect(page.getByTestId('read-only-source-banner')).toContainText("the app's default sources are never written to");
  await computedWithoutFailing(page);

  await waitForCached(page);
  // The server refuses every request from here
  server.offline = true;
  await page.reload();
  await expect(page.getByTestId('read-only-source-banner')).toBeVisible();
  await computedWithoutFailing(page);
});

test("a default source's library's brick opens at its library's page, read-only, and its built-in page redirects there", async ({ page }) => {
  await page.goto('/microquant/brickutils/bricks/txt.uppercase');
  await expect(page).toHaveURL(/\/brickutils\/bricks\/txt\.uppercase$/);
  await expect(page.getByTestId('read-only-source-banner')).toContainText("the app's default sources are never written to");
  // The sidebar's recent bricks list it by the id the app gives it
  await page.goto('/');
  const bricks = page.getByTestId('sidebar').getByRole('region', { name: 'Bricks', exact: true });
  await expect(bricks.getByRole('link', { name: 'txt.uppercase' })).toHaveAttribute('href', '/brickutils/bricks/txt.uppercase');
});
