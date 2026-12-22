// Make's dialog in a browser, where jsdom has no layout: at 1440 px, its five choices in a
// row inside the dialog, the prompt disabled with Set up AI beside it and Start blank while no AI is
// linked, ←/→ between the choices and Enter going, a Link Brick opening the editor with its template,
// the template and the choice made last kept through a reload, and an Input Brick opening the docs on widget packages
// in a tab of their own; at 390 px, the dialog fills the screen, over the sidebar's sheet
// that opened it, its choices one under another. Each look, light and dark, is attached to the test. Its bricks are in their kinds'
// colours, except the chosen one, whose card is filled. A new brick's template runs as it
// opens, unchanged, and shows its output: a Logic Brick's and a Link Brick's.
import type { Page, TestInfo } from '@playwright/test';
import { expect, test, type FakeHostAnswer } from './fixtures.ts';

const WIDE = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const MAKE = ['Dagboard', 'Logic Brick', 'Link Brick', 'Input Brick', 'Viz Brick'];

/** Attaches the page as it looks, by `name`, which the test's output keeps as `<name>.png`. */
async function attach(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  const path = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ path });
  await testInfo.attach(name, { path, contentType: 'image/png' });
}

/** The dialog, once it shows its choices, faded in. */
async function makeDialog(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'Make a…' });
  await expect(dialog.getByRole('radio')).toHaveText(MAKE.map((title) => new RegExp(`^${title}`)));
  await expect(dialog).toHaveCSS('opacity', '1');
  return dialog;
}

/** The choices' boxes, in their order. */
async function boxes(page: Page) {
  const choices = page.getByRole('dialog', { name: 'Make a…' }).getByRole('radio');
  return Promise.all((await choices.all()).map(async (choice) => (await choice.boundingBox())!));
}

test("Make's dialog at 1440 px: five choices in a row, the keys, a Link Brick's template, and an Input Brick's docs", async ({ page }, testInfo) => {
  await page.setViewportSize(WIDE);
  await page.goto('/~');
  await page.getByTestId('sidebar').getByRole('button', { name: 'Make', exact: true }).click();
  const dialog = await makeDialog(page);

  // In a row, each clear of the next, inside the dialog
  const content = (await dialog.boundingBox())!;
  const row = await boxes(page);
  for (const [i, box] of row.entries()) {
    expect(Math.abs(box.y - row[0]!.y), MAKE[i]).toBeLessThan(1);
    expect(box.x).toBeGreaterThanOrEqual(content.x);
    expect(box.x + box.width).toBeLessThanOrEqual(content.x + content.width);
    if (i > 0) expect(row[i - 1]!.x + row[i - 1]!.width).toBeLessThanOrEqual(box.x);
  }
  // With no AI linked
  await expect(dialog.getByRole('textbox')).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Set up AI' })).toBeVisible();
  await expect(dialog.getByTestId('make-go')).toHaveText('Start blank');
  await attach(page, testInfo, 'make-1440');
  await page.emulateMedia({ colorScheme: 'dark' });
  await attach(page, testInfo, 'make-1440-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // ←/→ move between the choices, and Enter goes: a Link Brick's editor, with its template
  await expect(dialog.getByRole('radio', { name: /^Dagboard/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(dialog.getByRole('radio', { name: /^Link Brick/ })).toBeFocused();
  await expect(dialog.getByRole('radio', { name: /^Link Brick/ })).toHaveAttribute('aria-checked', 'true');
  await expect(dialog.getByRole('textbox')).toHaveAttribute('placeholder', 'Connect to…');
  await attach(page, testInfo, 'make-1440-link');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/bricks\/_new\?kind=link$/);
  await expect(page.locator('[data-tour="monaco-editor"] .view-lines').first()).toContainText("BASE_URL = 'https://api.frankfurter.dev/v1'");
  await attach(page, testInfo, 'make-1440-link-editor');

  // The template is kept through a reload, which its URL names, and so is the choice; an
  // Input Brick opens the site's docs on widget packages in a tab of their own
  await page.reload();
  await expect(page.locator('[data-tour="monaco-editor"] .view-lines').first()).toContainText("BASE_URL = 'https://api.frankfurter.dev/v1'");
  await page.getByTestId('sidebar-rail').getByRole('button', { name: 'Make', exact: true }).click();
  await makeDialog(page);
  await expect(dialog.getByRole('radio', { name: /^Link Brick/ })).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(dialog.getByTestId('make-go')).toHaveText('Widget docs');
  const docs = page.context().waitForEvent('page');
  await page.keyboard.press('Enter');
  const tab = await docs;
  await expect(page.getByTestId('settings-section')).toHaveCount(0);
  await expect(tab).toHaveURL(/\/docs\/widgets\/$/);
  await expect(tab.getByRole('heading', { level: 1, name: 'Widget packages' })).toBeVisible();
  await tab.close();
});

// Each brick in its kind's colour, the compact graph's: Mantine's orange 7, green 8, violet 7
// and blue 7 in light, and orange 4, green 4, violet 3 and blue 3 in dark, a Link Brick violet
const KIND_COLORS = {
  light: { logic: 'rgb(47, 158, 68)', link: 'rgb(112, 72, 232)', input: 'rgb(247, 103, 7)', viz: 'rgb(28, 126, 214)' },
  dark: { logic: 'rgb(105, 219, 124)', link: 'rgb(177, 151, 252)', input: 'rgb(255, 169, 77)', viz: 'rgb(116, 192, 252)' },
};

test("Make's bricks each in its kind's colour, light and dark, and the chosen one in its filled card's", async ({ page }) => {
  await page.setViewportSize(WIDE);
  await page.goto('/~');
  await page.getByTestId('sidebar').getByRole('button', { name: 'Make', exact: true }).click();
  const dialog = await makeDialog(page);
  const brick = (kind: string) => dialog.locator(`[data-make="${kind}"] svg path`);
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const [kind, color] of Object.entries(KIND_COLORS[scheme])) await expect(brick(kind), `${kind}, ${scheme}`).toHaveCSS('stroke', color);
  }

  // Chosen, a Logic Brick's card fills, and its brick takes the card's text colour
  await page.keyboard.press('ArrowRight');
  const logic = dialog.locator('[data-make="logic"]');
  await expect(logic).toHaveAttribute('aria-checked', 'true');
  const ink = await logic.locator('.mantine-ThemeIcon-root').evaluate((icon) => getComputedStyle(icon).color);
  await expect(brick('logic')).toHaveCSS('stroke', ink);
  await expect(brick('link')).toHaveCSS('stroke', KIND_COLORS.dark.link);
});

test("Make's dialog at 390 px fills the screen, over the sidebar, with its choices one under another", async ({ page }, testInfo) => {
  await page.setViewportSize(PHONE);
  await page.goto('/~');
  await page.locator('header').getByRole('button', { name: 'Open the menu' }).click();
  await page.getByTestId('sidebar').getByRole('button', { name: 'Make', exact: true }).click();
  const dialog = await makeDialog(page);

  // Over the sidebar's sheet, which opened it: what shows at the dialog's middle is the dialog's
  const content = (await dialog.boundingBox())!;
  const middle = { x: content.x + content.width / 2, y: content.y + content.height / 2 };
  expect(await dialog.evaluate((shown, { x, y }) => shown.contains(document.elementFromPoint(x, y)), middle)).toBe(true);
  expect(content.x).toBe(0);
  expect(content.width).toBe(PHONE.width);
  const column = await boxes(page);
  for (const [i, box] of column.entries()) {
    expect(box.x, MAKE[i]).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(PHONE.width);
    if (i > 0) expect(column[i - 1]!.y + column[i - 1]!.height).toBeLessThanOrEqual(box.y);
  }
  // The prompt and Go, below the choices, on the screen
  const go = (await dialog.getByTestId('make-go').boundingBox())!;
  expect(go.y + go.height).toBeLessThanOrEqual(PHONE.height);
  expect(go.x + go.width).toBeLessThanOrEqual(PHONE.width);
  await attach(page, testInfo, 'make-390');
  await page.emulateMedia({ colorScheme: 'dark' });
  await attach(page, testInfo, 'make-390-dark');
});

// The Link Brick template's API, which the test fakes with its own rates
const FRANKFURTER = 'https://api.frankfurter.dev';
const frankfurter: FakeHostAnswer = (url, request) => {
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
  if (request.method === 'OPTIONS') {
    return { status: 204, headers: cors, body: '' };
  }
  return url.pathname === '/v1/latest'
    ? { headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ amount: 1, base: 'EUR', date: '2026-10-29', rates: { GBP: 0.8642, JPY: 162.51 } }) }
    : { status: 404, headers: cors, body: '{}' };
};

test("a new brick's template runs unchanged and shows its output: a Logic Brick's, and a Link Brick's from Make", async ({ newContext, fakeHosts, reachable }) => {
  reachable.add(FRANKFURTER);
  const page = await (await newContext(await fakeHosts([FRANKFURTER], frankfurter))).newPage();
  const main = page.getByRole('main');
  const run = page.getByRole('button', { name: 'Run' });

  // A Logic Brick's template, as Start blank opens it
  await page.goto('/~');
  await page.getByTestId('sidebar').getByRole('button', { name: 'Make', exact: true }).click();
  let dialog = await makeDialog(page);
  await dialog.getByRole('radio', { name: /^Logic Brick/ }).click();
  await dialog.getByTestId('make-go').click();
  await expect(page).toHaveURL(/\/bricks\/_new(\?|$)/);
  await expect(page.locator('[data-tour="monaco-editor"] .view-lines').first()).toContainText('def handle(n: int = 5) -> pd.DataFrame:');
  await expect(page.getByRole('textbox', { name: 'n: int (scalar)' })).toBeVisible();
  await run.click();
  await expect(main.getByText('Preview — not saved')).toBeVisible();
  // The last of the first 5 squares
  await expect(main.getByText('25', { exact: true })).toBeVisible();

  // A Link Brick's template, its input read from the code and its rates shown, with no edit
  await page.goto('/~');
  await page.getByTestId('sidebar').getByRole('button', { name: 'Make', exact: true }).click();
  dialog = await makeDialog(page);
  await dialog.getByRole('radio', { name: /^Link Brick/ }).click();
  await dialog.getByTestId('make-go').click();
  await expect(page).toHaveURL(/\/bricks\/_new(\?|$)/);
  await expect(page.locator('[data-tour="monaco-editor"] .view-lines').first()).toContainText("BASE_URL = 'https://api.frankfurter.dev/v1'");
  // A str input with a default is a select that also takes a new value: a combobox, holding the default
  await expect(page.getByRole('combobox', { name: 'base: str (scalar)' })).toHaveValue('EUR');
  await run.click();
  await expect(main.getByText('Preview — not saved')).toBeVisible();
  await expect(main.getByText('0.8642', { exact: true })).toBeVisible();
});
