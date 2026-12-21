// The dagboard.ai site's docs, legal pages and gallery in the release, as static pages of
// their own: each loads without the app, with the site's headers and no cross-origin isolation, a
// folder's path without its `/` redirects to it, a legal page frames its Termly document, which the
// test fakes, in every browser, and a card of the gallery, with its picture, opens its sample in
// the app at /samples/<file>. A returning visitor, whose page the Service Worker controls, still gets the
// static pages from the host. The gallery's search and filters narrow its cards. The fixtures check that no request leaves the origin but the fake
// Termly's.
import type { Page } from '@playwright/test';
import { siteHeaders } from '../../../site/vite/headers.ts';
import { LEGAL, TERMLY } from '../src/legal.ts';
import { expect, test } from './fixtures.ts';

/** A Termly document, as the fake Termly serves it. */
const DOCUMENT = '<!doctype html><title>Privacy</title><h1 id="doc">The fake Termly\'s privacy policy</h1>';

/** Waits until the Service Worker holds a ready release, whose release.json it puts in last. */
const releaseReady = (page: Page) =>
  page.waitForFunction(async () => {
    for (const name of await caches.keys()) {
      if (await (await caches.open(name)).match(new URL('/release.json', location.origin).href)) {
        return true;
      }
    }
    return false;
  }, null, { timeout: 120_000, polling: 500 });

/** Expects `page` to show one of the site's static pages, with the heading `heading`, and not the app. */
async function expectStatic(page: Page, heading: string | RegExp) {
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
  await expect(page.locator('header.site-header')).toBeVisible();
  await expect(page.locator('#root')).toHaveCount(0);
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(false);
}

test("the site's docs, legal pages and gallery load as static pages, with the site's headers, and a legal page frames Termly's document", async ({ newContext, fakeHosts }) => {
  const asked: string[] = [];
  const context = await newContext(
    await fakeHosts([TERMLY], (url) => {
      asked.push(url.pathname);
      return { headers: { 'Content-Type': 'text/html; charset=utf-8' }, body: DOCUMENT };
    }),
  );
  const page = await context.newPage();
  for (const [path, heading] of [['/docs/', 'Docs'], ['/docs/bricks/', 'Logic Bricks'], ['/legal/privacy/', 'Privacy Policy'], ['/samples/', 'Samples']] as const) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBe(200);
    const headers = await response!.allHeaders();
    for (const [name, value] of Object.entries(siteHeaders())) expect(headers[name.toLowerCase()], `${path}: ${name}`).toBe(value);
    expect(headers['cross-origin-embedder-policy'], path).toBeUndefined();
    expect(headers['cross-origin-opener-policy'], path).toBeUndefined();
    await expectStatic(page, heading);
  }

  // The privacy policy's frame, of Termly's document
  const privacy = LEGAL.find(({ path }) => path === 'privacy')!;
  await page.goto('/legal/privacy/');
  await expect(page.frameLocator('iframe.legal-frame').locator('#doc')).toHaveText("The fake Termly's privacy policy");
  expect(asked).toContain(new URL(privacy.document).pathname);

  // A folder's path without its `/`
  await page.goto('/docs');
  await expect(page).toHaveURL(/\/docs\/$/);
  await expectStatic(page, 'Docs');
});

test("the gallery's search and filters narrow its cards, under the site's policy, and keep them in the page's address", async ({ page }) => {
  await page.goto('/samples/');
  const cards = page.locator('li.card');
  const total = await cards.count();
  const search = page.getByRole('searchbox', { name: 'Search the samples' });
  await expect(search).toBeVisible();
  await search.fill('Mauna Loa');
  await expect(page.locator('li.card:visible')).toHaveCount(1);
  await expect(page.locator('li.card[data-sample="co2-at-mauna-loa"]')).toBeVisible();
  await expect(page.getByRole('status')).toHaveText(`1 of ${total} samples`);
  await expect(page).toHaveURL(/\?q=Mauna\+Loa$/);
  // A topic it isn't in leaves none, and Clear shows them all again
  await page.getByRole('radio', { name: 'Finance' }).check();
  await expect(page.locator('li.card:visible')).toHaveCount(0);
  await expect(page.getByText('No sample matches.')).toBeVisible();
  await page.getByRole('button', { name: 'Clear the search and filters' }).click();
  await expect(page.locator('li.card:visible')).toHaveCount(total);
  await expect(page.getByRole('status')).toHaveText(`${total} samples`);
  // The address gives them back
  await page.goto('/samples/?language=r');
  await expect(page.getByLabel('Language')).toHaveValue('r');
  await expect(page.locator('li.card[data-language="python"]:visible')).toHaveCount(0);
});

test("a card of the gallery opens its sample in the app, and the Service Worker leaves the static pages to the host", async ({ page }) => {
  await page.goto('/samples/');
  const card = page.locator('li.card[data-sample="co2-at-mauna-loa"]');
  // Its picture, the app's own file beside the sample
  await card.scrollIntoViewIfNeeded();
  await expect.poll(() => card.locator('img').evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  await card.getByRole('link').click();
  await expect(page).not.toHaveURL(/\/samples\/$/);
  await page.locator('#snapshot-shown').waitFor({ state: 'attached' });
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);

  // Once the Service Worker holds the release and serves the app's pages, it still leaves the
  // static pages to the host, which Firefox then shows as not controlled
  await releaseReady(page);
  await expect.poll(async () => {
    await page.goto('/about');
    return page.evaluate(() => navigator.serviceWorker.controller !== null);
  }, { timeout: 30_000 }).toBe(true);
  await page.goto('/docs/');
  await expectStatic(page, 'Docs');
  await page.goto('/samples');
  await expect(page).toHaveURL(/\/samples\/$/);
  await expectStatic(page, 'Samples');
});
