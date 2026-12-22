// The home and the welcome on the release, each in its own browser and a new, empty
// context: the home on a first visit and after the first dagboard, the welcome's Open a sample and its one row of
// samples, and the welcome as the start page. The fixtures check that no request
// leaves the origin.
import { HOME_CHIPS, mixedSamples, SAMPLES } from '@microquant/samples';
import { expect, test } from './fixtures.ts';

/** The welcome's row of samples: the featured, by their places, then the others in the gallery's order, four at most. */
const WELCOME_ROW = [...SAMPLES].sort((a, b) => (a.featured ?? Number.MAX_SAFE_INTEGER) - (b.featured ?? Number.MAX_SAFE_INTEGER)).slice(0, 4).map(({ id }) => id);

test("the home leads with the prompt on a first visit, and shows the dagboards once a sample is opened", async ({ page }) => {
  await page.goto('/~');
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1 })).toHaveText('Build intelligible apps by assembling code bricks.');
  await expect(page).toHaveTitle('dagboard.ai');
  await expect(main.getByRole('textbox', { name: 'What do you want to dagboard?' })).toBeVisible();
  for (const chip of ['Upgrade a notebook', 'Port a Python app', 'DIY from scratch']) {
    await expect(main.getByText(chip, { exact: true })).toBeVisible();
  }
  await expect(main.getByRole('heading', { name: 'New here?' })).toBeVisible();
  const tiles = page.getByTestId('sample-tile');
  await expect(tiles).toHaveText(WELCOME_ROW);

  // A sample opens, and its dagboard is the workspace's first
  await tiles.first().click();
  await page.locator('#snapshot-shown').waitFor({ state: 'attached' });
  await expect(page).toHaveURL(/\/dagboards\/Portfolio%20and%20PnL/);

  // The home after the first dagboard: titled Home, as its tab is, the prompt on one line,
  // the samples' row and All dagboards
  await page.goto('/~');
  await expect(main.getByRole('heading', { level: 1 })).toHaveText('Home');
  await expect(page).toHaveTitle('Home · dagboard.ai');
  await expect(page.getByTestId('sidebar').getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
  await expect(main.locator('[data-prompt="line"]')).toBeVisible();
  await expect(main.getByRole('region', { name: 'Samples' }).getByRole('link')).toHaveText([...mixedSamples(SAMPLES).slice(0, HOME_CHIPS).map(({ id }) => id), 'All samples']);
  await expect(main.getByRole('heading', { name: 'All dagboards' })).toBeVisible();
  await expect(main.getByTestId('dagboards-count')).toHaveText('1');
  await expect(main.locator('.dashboard-card')).toHaveText([/^Portfolio and PnL/]);
  await expect(main.getByRole('heading', { name: 'New here?' })).toHaveCount(0);
});

test("the welcome shows one row of samples, the featured first: four at 1440 px and two at 390 px, and See all loads the site's gallery of every sample", async ({ page }) => {
  const tiles = page.getByTestId('sample-tile').filter({ visible: true });
  // Read at once, since the prompt above grows as it types its suggestions on a narrow page
  const rows = () => tiles.evaluateAll((shown) => new Set(shown.map((tile) => tile.getBoundingClientRect().top)).size);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/~');
  await expect(tiles).toHaveText(WELCOME_ROW);
  expect(await rows()).toBe(1);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(tiles).toHaveText(WELCOME_ROW.slice(0, 2));
  expect(await rows()).toBe(1);

  await page.getByRole('link', { name: `See all ${SAMPLES.length} samples` }).click();
  await expect(page).toHaveURL(/\/samples\/$/);
  await expect(page.locator('li.card')).toHaveCount(SAMPLES.length);
  await expect(page.locator('#root')).toHaveCount(0);
});

test("the welcome's Open a sample opens the featured sample in one click, which computes", async ({ page }) => {
  await page.goto('/~');
  await page.getByRole('link', { name: 'Open a sample' }).click();
  await page.locator('#snapshot-shown').waitFor({ state: 'attached' });
  await expect(page).toHaveURL(new RegExp(`/dagboards/${encodeURIComponent(WELCOME_ROW[0]!)}`));
  await page.locator('#finished-computing').waitFor({ state: 'attached' });
});

test('with Welcome as the start page, the app opens at the welcome, and Your dagboards and Back show the home with the dagboards', async ({ page }) => {
  await page.goto('/~');
  const main = page.getByRole('main');
  const question = main.getByRole('heading', { level: 1, name: 'Build intelligible apps by assembling code bricks.' });
  const dagboards = main.getByRole('heading', { name: 'All dagboards' });
  await page.getByTestId('sample-tile').first().click();
  await page.locator('#snapshot-shown').waitFor({ state: 'attached' });
  await page.evaluate(() => localStorage.setItem('microquant.home', JSON.stringify({ startPage: 'welcome' })));

  // The app opened at the home shows the welcome, though the workspace has a dagboard
  await page.goto('/~');
  await expect(question).toBeVisible();
  await expect(dagboards).toHaveCount(0);

  // A dagboard's Your dagboards shows the home
  await page.getByTestId('sample-tile').first().click();
  await expect(page).toHaveURL(/\/dagboards\/Portfolio%20and%20PnL/);
  await page.locator('[data-tour="dagboard-toolbar-home"]').click();
  await expect(dagboards).toBeVisible();
  await expect(main.locator('.dashboard-card')).toHaveText([/^Portfolio and PnL/]);
  await expect(question).toHaveCount(0);

  // Back to the dagboard, then to the page the app opened at, which shows the home now
  await page.goBack();
  await expect(page).toHaveURL(/\/dagboards\/Portfolio%20and%20PnL/);
  await page.goBack();
  await expect(dagboards).toBeVisible();
  await expect(question).toHaveCount(0);
});
