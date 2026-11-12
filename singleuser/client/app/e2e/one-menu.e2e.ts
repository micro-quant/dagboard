// The sidebar as the one menu, in a browser, where jsdom has no layout: at 1440 and 390 px,
// the home, a dagboard and a brick have no header's main menu; Make opens its dialog, as N and the
// rail's Make do (whose own flows are make.e2e.ts); the dagboard's toolbar
// ends with ⋯ and then the assistant, the rightmost icon, and its ⋯ has the dagboard's own entries;
// ⌘ + K opens Search; and on a phone the drawer is the only menu. Each page's look at both widths
// is attached to the test.
import type { Page, TestInfo } from '@playwright/test';
import { computed, expect, libraryBrickSave, openSample, test } from './fixtures.ts';

const PRICES = 'prices-and-indicators';
const WIDE = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const MAKE = ['Dagboard', 'Logic Brick', 'Link Brick', 'Input Brick', 'Viz Brick'];

/** Attaches the page as it looks, by `name`, which the test's output keeps as `<name>.png`. */
async function attach(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  const path = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ path });
  await testInfo.attach(name, { path, contentType: 'image/png' });
}

/** Waits for Make's dialog to show its choices, faded in. */
async function makeShown(page: Page): Promise<void> {
  const dialog = page.getByRole('dialog', { name: 'Make a…' });
  await expect(dialog.getByRole('radio')).toHaveText(MAKE.map((title) => new RegExp(`^${title}`)));
  await expect(dialog).toHaveCSS('opacity', '1');
}

/** The labels of the buttons in `selector`, in their order: their text, or else their name. */
async function buttonLabels(page: Page, selector: string): Promise<string[]> {
  return page
    .locator(selector)
    .locator('button')
    .evaluateAll((buttons) => buttons.map((button) => button.textContent?.trim() || button.getAttribute('aria-label') || ''));
}

test('the sidebar is the one menu at 1440 px: on the home, a dagboard and a brick, with N and ⌘ + K', async ({ page }, testInfo) => {
  await page.setViewportSize(WIDE);
  await page.goto('/');
  const sidebar = page.getByTestId('sidebar');
  const make = sidebar.getByRole('button', { name: 'Make', exact: true });
  await expect(make).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open main menu' })).toHaveCount(0);
  await expect(sidebar.getByRole('link', { name: 'Samples' })).toBeVisible();

  // Make opens its dialog
  await make.click();
  await makeShown(page);
  await attach(page, testInfo, 'home-1440-make');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // ⌘ + K opens Search
  await page.keyboard.press('ControlOrMeta+k');
  await expect(page.getByPlaceholder('Search...')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByPlaceholder('Search...')).toHaveCount(0);

  // N opens Make's dialog, whose Enter opens a new dagboard, its first choice
  await page.keyboard.press('n');
  await makeShown(page);
  await expect(page.getByRole('radio', { name: /^Dagboard/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/dagboards\/_new(\?|$)/);

  // A dagboard: the toolbar ends with ⋯, then the assistant, and the rail's Make opens the dialog
  await openSample(page, PRICES);
  // Its first-use tips, a dialog that Escape leaves while the focus is elsewhere, show once its first
  // compute ends, which may be at any of the steps below: put away before them
  await computed(page);
  await page.locator('[data-tip-set="dagboard-view"]').getByRole('button', { name: 'Got it' }).click();
  const toolbar = '[data-tour="dagboard-toolbar"]';
  expect((await buttonLabels(page, toolbar)).slice(-3)).toEqual(['Full screen', 'More', 'Open AI assistant']);
  await expect(page.getByRole('button', { name: 'Open main menu' })).toHaveCount(0);
  await page.locator('[data-tour="dagboard-toolbar-more"]').click();
  const more = page.locator('[data-tour="dagboard-toolbar-more-menu"]');
  // A sample's dagboard, which can start over as it ships
  await expect(more.getByRole('menuitem')).toHaveText([/^Explain this dagboard/, 'Dagboard settings…', 'Duplicate dagboard', /^Start over/, 'Reset dagboard', 'Delete dagboard']);
  await expect(more).toHaveCSS('opacity', '1');
  await attach(page, testInfo, 'dagboard-1440-more');
  await page.keyboard.press('Escape');
  await page.getByTestId('sidebar-rail').getByRole('button', { name: 'Make', exact: true }).click();
  await makeShown(page);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await attach(page, testInfo, 'dagboard-1440');

  // A brick: its top bar ends with the assistant
  await page.goto('/microquant/brickutils/bricks/txt.uppercase');
  await expect(page.getByTestId('brick-bar')).toContainText('Your bricks/txt.uppercase');
  // Save goes once the workspace's sources are read, where the brick is a read-only source's
  await expect.poll(() => buttonLabels(page, '[data-testid="brick-bar"]')).toEqual(['Your bricks', 'Add to favorites', 'Run', ...libraryBrickSave(), 'Share', 'More', 'Open AI assistant']);
  await expect(page.getByRole('button', { name: 'Open main menu' })).toHaveCount(0);
  await attach(page, testInfo, 'brick-1440');
});

test("on a 390 px phone, the sidebar's sheet is the only menu, from the header's start: on the home, a dagboard and a brick", async ({ page }, testInfo) => {
  await page.setViewportSize(PHONE);
  await page.goto('/');
  const header = page.locator('header');
  await expect(header.getByRole('button', { name: 'Open the menu' })).toBeVisible();
  // Once the sidebar is the left drawer's: before, the shell has its own menu and Search
  await expect(page.getByTestId('sidebar')).toBeAttached();
  // Go Home is a link
  expect(await buttonLabels(page, 'header')).toEqual(['Open the menu', 'Open AI assistant']);
  await expect(page.getByRole('button', { name: 'Open main menu' })).toHaveCount(0);
  await attach(page, testInfo, 'home-390');

  // The sheet has Make, Samples, Learn more and Settings
  await header.getByRole('button', { name: 'Open the menu' }).click();
  const sidebar = page.getByTestId('sidebar');
  await expect(sidebar).toBeInViewport();
  await expect(sidebar.getByRole('link', { name: 'Samples' })).toBeVisible();
  await expect(sidebar.getByRole('button', { name: 'Learn more' })).toBeVisible();
  await expect(sidebar.getByRole('button', { name: 'Settings', exact: true })).toBeVisible();
  await attach(page, testInfo, 'home-390-drawer');
  await sidebar.getByRole('button', { name: 'Make', exact: true }).click();
  await makeShown(page);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // A dagboard: the header ends with the assistant, and the toolbar's ⋯ is its own menu, with no
  // main menu, and Full screen too below 600 px
  await openSample(page, PRICES);
  await expect(header.getByRole('button', { name: 'Open AI assistant' })).toBeVisible();
  expect((await buttonLabels(page, 'header')).at(-1)).toBe('Open AI assistant');
  expect((await buttonLabels(page, '[data-tour="dagboard-toolbar"]')).slice(-2)).toEqual(['Share', 'More']);
  await expect(page.getByRole('button', { name: 'Open main menu' })).toHaveCount(0);
  await attach(page, testInfo, 'dagboard-390');

  // A brick: its top bar has its own buttons, and not the assistant, which is the header's
  await page.goto('/microquant/brickutils/bricks/txt.uppercase');
  await expect(page.getByTestId('brick-bar')).toContainText('Your bricks/txt.uppercase');
  // As at 1440 px, Save goes once the sources are read
  await expect.poll(() => buttonLabels(page, '[data-testid="brick-bar"]')).toEqual(['Your bricks', 'Add to favorites', 'Run', ...libraryBrickSave(), 'Share', 'More']);
  await expect(page.getByRole('button', { name: 'Open main menu' })).toHaveCount(0);
  await attach(page, testInfo, 'brick-390');
});
