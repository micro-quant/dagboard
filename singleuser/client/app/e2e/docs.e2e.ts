// The docs on the release, the dagboard.ai site's pages, which the release carries:
// the home loads none of them; Learn more's Docs loads the site's /docs/ in the same tab, a page of
// its own with no app, whose links open the other pages, and which fits a phone's screen; and Search
// finds a heading, which loads its page scrolled to it. Each look, light and dark, is
// attached to the test.
import type { Page, TestInfo } from '@playwright/test';
import { expect, test } from './fixtures.ts';

const WIDE = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

/** Attaches the page as it looks, light and dark, by `name`, which the test's output keeps as `<name>.png` and `<name>-dark.png`. */
async function attach(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    const path = testInfo.outputPath(`${name}${colorScheme === 'dark' ? '-dark' : ''}.png`);
    await page.screenshot({ path });
    await testInfo.attach(`${name}${colorScheme === 'dark' ? '-dark' : ''}`, { path, contentType: 'image/png' });
  }
  await page.emulateMedia({ colorScheme: 'light' });
}

/** Whether the page is no wider than the screen. */
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

/** Expects `page` to show the site's page with the heading `heading`, and not the app. */
async function expectSitePage(page: Page, heading: string) {
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
  await expect(page.locator('header.site-header')).toBeVisible();
  await expect(page.locator('#root')).toHaveCount(0);
}

test("Learn more's Docs loads the site's docs in this tab, whose links open the other pages, at 1440 px and 390 px, and none loads with the home", async ({ page }, testInfo) => {
  const scripts: string[] = [];
  page.on('request', (request) => {
    if (request.resourceType() === 'script') scripts.push(new URL(request.url()).pathname);
  });
  await page.setViewportSize(WIDE);
  await page.goto('/~');
  await expect(page.getByTestId('sidebar')).toBeVisible();
  expect(scripts.filter((path) => /\/Docs[A-Z]\w*-[\w-]+\.js$/.test(path))).toEqual([]);

  await page.getByTestId('sidebar').getByRole('button', { name: 'Learn more' }).click();
  const item = page.getByRole('menuitem', { name: 'Docs' });
  await expect(item).toHaveAttribute('href', '/docs/');
  await expect(item).not.toHaveAttribute('target');
  await item.click();
  await expect(page).toHaveURL(/\/docs\/$/);
  await expectSitePage(page, 'Docs');
  expect(page.context().pages()).toHaveLength(1);
  await attach(page, testInfo, 'docs-1440');

  await page.locator('main').getByRole('link', { name: 'Logic Bricks' }).first().click();
  await expect(page).toHaveURL(/\/docs\/bricks\/$/);
  await expectSitePage(page, 'Logic Bricks');
  await expect(page.getByRole('heading', { level: 2, name: 'Write a Logic Brick' })).toBeVisible();
  await attach(page, testInfo, 'docs-bricks-1440');

  await page.setViewportSize(PHONE);
  expect(await fits(page)).toBe(true);
  await attach(page, testInfo, 'docs-bricks-390');
});

test("Search finds a heading of the docs, after the dagboards and bricks, which loads the site's page scrolled to it", async ({ page }, testInfo) => {
  await page.setViewportSize(WIDE);
  await page.goto('/~');
  await page.getByTestId('sidebar').getByRole('button', { name: 'Search' }).click();
  await page.getByPlaceholder('Search...').fill('kept');
  const docs = page.getByTestId('spotlight-docs');
  await expect(docs.locator('.mantine-Spotlight-action')).toContainText(['Where your work is kept', 'Where the key is kept']);
  await docs.scrollIntoViewIfNeeded();
  await attach(page, testInfo, 'docs-search-1440');

  await docs.locator('.mantine-Spotlight-action', { hasText: 'Where the key is kept' }).click();
  await expect(page).toHaveURL(/\/docs\/assistant\/#where-the-key-is-kept$/);
  await expectSitePage(page, 'Set up AI');
  await expect(page.getByRole('heading', { level: 3, name: 'Where the key is kept' })).toBeInViewport();
});
