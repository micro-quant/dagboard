// The top bars' icons, in a browser, where jsdom has no layout: at 1440 px the dagboard's
// toolbar has Edit and Graph with their labels, then Share, Full screen, ⋯ and the
// assistant, and a brick's bar Run, Save, unless the brick is a read-only source's, Share, ⋯ and
// the assistant, each an icon only, each named
// for a screen reader, that the keyboard reaches in that order and whose tooltip shows on hover; while
// editing, the dagboard's name is a field; at 390 px both bars are icons only and keep Share, the
// toolbar has no Edit, since a phone only views a dagboard, and its ⋯ has Full screen. Each bar's look is attached.
import type { Locator, Page, TestInfo } from '@playwright/test';
import { expect, libraryBrickSave, openSample, test } from './fixtures.ts';

const PRICES = 'prices-and-indicators';
const PRICES_NAME = 'Prices and indicators';
const BRICK = '/microquant/brickutils/bricks/txt.uppercase';
const WIDE = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

/** Attaches the page as it looks, by `name`, which the test's output keeps as `<name>.png`. */
async function attach(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  const path = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ path });
  await testInfo.attach(name, { path, contentType: 'image/png' });
}

/**
 * Checks that `bar` has each of `names` as an icon, with its name as its text if it's one of
 * `labelled` and no text otherwise, which Tab reaches in that order.
 */
async function iconsInOrder(page: Page, bar: Locator, names: string[], labelled: string[] = []): Promise<void> {
  for (const name of names) {
    const icon = bar.getByRole('button', { name, exact: true });
    await expect(icon).toBeVisible();
    await expect(icon).toHaveText(labelled.includes(name) ? name : '');
  }
  await bar.getByRole('button', { name: names[0], exact: true }).focus();
  for (const name of names.slice(1)) {
    await page.keyboard.press('Tab');
    await expect(bar.getByRole('button', { name, exact: true })).toBeFocused();
  }
}

test("the dagboard's toolbar and a brick's bar at 1440 px: Edit and Graph with their labels, the rest icons, with their names, tooltips and the keyboard's order", async ({ page }, testInfo) => {
  await page.setViewportSize(WIDE);
  await openSample(page, PRICES);
  const toolbar = page.locator('[data-tour="dagboard-toolbar"]');
  await iconsInOrder(page, toolbar, ['Edit', 'Graph', 'Share', 'Full screen', 'More', 'Open AI assistant'], ['Edit', 'Graph']);
  await toolbar.getByRole('button', { name: 'Share', exact: true }).hover();
  await expect(page.getByRole('tooltip', { name: 'Share' })).toBeVisible();
  await attach(page, testInfo, 'dagboard-1440');

  // Edit is pressed while on, and the name is a field, which Escape puts back
  const edit = toolbar.getByRole('button', { name: 'Edit', exact: true });
  await edit.click();
  await expect(edit).toHaveAttribute('aria-pressed', 'true');
  const name = toolbar.getByRole('textbox', { name: 'Dagboard name' });
  await expect(name).toHaveValue(PRICES_NAME);
  await name.fill('prices 2025');
  await name.press('Escape');
  await expect(name).toHaveValue(PRICES_NAME);
  await attach(page, testInfo, 'dagboard-1440-editing');
  await edit.click();
  await expect(edit).toHaveAttribute('aria-pressed', 'false');

  // A brick's bar, whose Run's tooltip is just its name, since only Learn more's Keyboard shortcuts shows the keys
  await page.goto(BRICK);
  const bar = page.getByTestId('brick-bar');
  await expect(bar).toContainText('Your bricks/txt.uppercase');
  await iconsInOrder(page, bar, ['Run', ...libraryBrickSave(), 'Share', 'More', 'Open AI assistant']);
  await bar.getByRole('button', { name: 'Run', exact: true }).hover();
  await expect(page.getByRole('tooltip', { name: 'Run', exact: true })).toBeVisible();
  await attach(page, testInfo, 'brick-1440');
});

test("on a 390 px phone, both bars are icons only and keep Share, inside the screen, and the toolbar's ⋯ has Full screen", async ({ page }, testInfo) => {
  await page.setViewportSize(PHONE);
  await openSample(page, PRICES);
  const toolbar = page.locator('[data-tour="dagboard-toolbar"]');
  await iconsInOrder(page, toolbar, ['Graph', 'Share', 'More']);
  await expect(toolbar.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
  await expect(toolbar.getByRole('button', { name: 'Full screen' })).toHaveCount(0);
  const bounds = (await toolbar.boundingBox())!;
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(PHONE.width);
  await toolbar.getByRole('button', { name: 'More', exact: true }).click();
  const more = page.locator('[data-tour="dagboard-toolbar-more-menu"]');
  await expect(more.getByRole('menuitem').first()).toHaveText('Full screen');
  await expect(more).toHaveCSS('opacity', '1');
  await attach(page, testInfo, 'dagboard-390-more');
  await page.keyboard.press('Escape');

  await page.goto(BRICK);
  const bar = page.getByTestId('brick-bar');
  await expect(bar).toContainText('Your bricks/txt.uppercase');
  await iconsInOrder(page, bar, ['Run', ...libraryBrickSave(), 'Share', 'More']);
  const more2 = (await bar.getByRole('button', { name: 'More', exact: true }).boundingBox())!;
  expect(more2.x + more2.width).toBeLessThanOrEqual(PHONE.width);
  await attach(page, testInfo, 'brick-390');
});
