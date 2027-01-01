// A new visitor's flows on the release, each in its own browser and a new, empty context:
// the path from the welcome, a new brick's inputs as its code is typed, a library brick's
// link on a first visit, and a dagboard's first-use tips on its first open only. The
// fixtures check that no request leaves the origin.
import { SAMPLES } from '@microquant/samples';
import { expect, failsOverBudget, openSample, test } from './fixtures.ts';
import { PRICES } from './helpers.ts';

/** The budget for a new visitor's path, from the welcome to a brick's answer. */
const NEW_VISITOR_MS = 60_000;

test('a new visitor opens a sample, changes an input that Python recomputes, and edits, saves and runs a brick', async ({ page, browserName }, testInfo) => {
  const start = Date.now();
  await page.goto('/~');
  // Prices and indicators, from the gallery that the welcome's See all opens, the site's page
  await page.getByRole('link', { name: `See all ${SAMPLES.length} samples` }).click();
  const card = page.locator('li.card').filter({ hasText: 'Prices and indicators' });
  await card.getByRole('link').click();
  await page.locator('#snapshot-shown').waitFor({ state: 'attached' });
  await expect(page).toHaveURL(/\/dagboards\/Prices%20and%20indicators/);
  await expect(page.getByRole('button', { name: 'Show SIM' })).toHaveCount(3);

  // Each chart's series is named after the symbol, so they all change once the bricks have rerun
  const symbol = page.getByRole('textbox', { name: 'Symbol' });
  await symbol.fill('ABC');
  await symbol.press('Enter');
  await expect(page.getByRole('button', { name: 'Show ABC' })).toHaveCount(3);
  await expect(page.getByRole('button', { name: 'Show SIM' })).toHaveCount(0);

  await page.goto('/bricks/_new');
  const editor = page.getByRole('textbox', { name: 'Code editor' });
  // Attached rather than visible, since Monaco's text area has no size in Firefox
  await editor.waitFor({ state: 'attached' });
  await editor.focus();
  // Monaco takes the platform from the user agent, which is a Mac's in Playwright's WebKit on any system
  const mac = await page.evaluate(() => navigator.userAgent.includes('Macintosh'));
  await page.keyboard.press(mac ? 'Meta+A' : 'Control+A');
  // One line, since Monaco indents what follows a typed line break
  await page.keyboard.insertText('def handle(x: float = 2) -> float: return x * 21');
  await page.getByRole('button', { name: 'Save' }).click();
  const dialog = page.getByRole('dialog', { name: 'Save Logic Brick' });
  await dialog.getByRole('textbox', { name: 'Name' }).fill('times21');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/\/bricks\/times21/);
  await page.getByRole('textbox', { name: 'x: float (scalar)' }).fill('2');
  await page.getByRole('button', { name: 'Run' }).click();
  await expect(page.getByRole('main').getByText('42', { exact: true })).toBeVisible();

  // A timing, so reported, as the timings test's are, and a failure over budget only with --budgets
  const path = { browser: browserName, ms: Date.now() - start, budgetMs: NEW_VISITOR_MS };
  console.log(`A new visitor's path in ${browserName}: ${JSON.stringify(path)}`);
  await testInfo.attach('new visitor', { body: JSON.stringify(path, null, 1), contentType: 'application/json' });
  if (failsOverBudget(browserName)) {
    expect(path.ms, "a new visitor's path").toBeLessThanOrEqual(NEW_VISITOR_MS);
  }
});

test("a new brick's inputs show as its code is typed, and it runs before it's saved, as a preview, then saved", async ({ page }) => {
  await page.goto('/bricks/_new');
  const editor = page.getByRole('textbox', { name: 'Code editor' });
  await editor.waitFor({ state: 'attached' });
  await editor.focus();
  const mac = await page.evaluate(() => navigator.userAgent.includes('Macintosh'));
  await page.keyboard.press(mac ? 'Meta+A' : 'Control+A');
  await page.keyboard.insertText('def handle(x: float = 2) -> float: return x * 21');

  // Its input, read from the code once it passes its check, with nothing saved
  const x = page.getByRole('textbox', { name: 'x: float (scalar)' });
  await x.fill('3');
  const run = page.getByRole('button', { name: 'Run' });
  await run.click();
  const main = page.getByRole('main');
  await expect(main.getByText('63', { exact: true })).toBeVisible();
  await expect(main.getByText('Preview — not saved')).toBeVisible();
  await expect(page).toHaveURL(/\/bricks\/_new/);

  await page.getByRole('button', { name: 'Save' }).click();
  const dialog = page.getByRole('dialog', { name: 'Save Logic Brick' });
  await dialog.getByRole('textbox', { name: 'Name' }).fill('times21');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/\/bricks\/times21/);
  await x.fill('2');
  await run.click();
  await expect(main.getByText('42', { exact: true })).toBeVisible();
  await expect(main.getByText('Preview — not saved')).toHaveCount(0);
});

test("a library brick's link, with a dot in its last part, opens the brick on a first visit", async ({ page }) => {
  // From the server, since no Service Worker answers a first visit
  const response = await page.goto('/microquant/brickutils/bricks/txt.uppercase');
  expect(response?.status()).toBe(200);
  await expect(page.getByText('txt.uppercase', { exact: true }).first()).toBeVisible();
  await page.getByRole('textbox', { name: 'Code editor' }).waitFor({ state: 'attached' });
});

test("a dagboard's first open shows its first-use tips, and a reload doesn't", async ({ page }) => {
  await openSample(page, PRICES);
  const tips = page.locator('[data-tip-set="dagboard-view"]');
  await expect(tips).toBeVisible();
  await expect(tips.getByRole('button', { name: 'Got it' })).toBeVisible();

  await page.reload();
  await page.locator('#snapshot-shown').waitFor({ state: 'attached' });
  // The tips look for their anchors four times a second, so a set that would show has by then
  await page.waitForTimeout(2_000);
  await expect(page.locator('[data-tip-set]')).toHaveCount(0);
});
