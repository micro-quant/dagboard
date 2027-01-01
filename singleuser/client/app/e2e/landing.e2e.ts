// The site's landing page at the root, on the release: a new visitor gets it, its hero fills the
// screen and says nothing of the app, what they type in it waits in the app's prompt, and from then
// on the root leads to the app, but from the app's own Visit website. Its sections go live once the
// visitor scrolls.
import { expect, test } from './fixtures.ts';

const APP_PROMPT = 'What do you want to dagboard?';

test("a new visitor's prompt waits in the app, which the root leads to from then on, until Visit website", async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/$/);
  const prompt = page.getByRole('textbox', { name: 'What do you want to build?' });
  await expect(prompt).toBeFocused();
  await expect(page.getByRole('heading', { name: /From a sentence to a live app/ })).not.toBeInViewport();
  await prompt.fill('Sales by region');
  await prompt.press('Enter');

  await expect(page).toHaveURL(/\/~$/);
  const field = page.getByRole('textbox', { name: APP_PROMPT });
  await expect(field).toHaveValue('Sales by region');
  await expect(field).toBeFocused();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // A new tab at the root
  const tab = await page.context().newPage();
  await tab.goto('/');
  await expect(tab).toHaveURL(/\/~$/);
  await tab.close();

  await page.getByRole('link', { name: 'Visit website' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'What do you want to build?' })).toBeVisible();
  await expect(page).toHaveURL(/\/#top$/);
  await expect(page.getByRole('textbox', { name: 'What do you want to build?' })).toBeFocused();
  // A reload stays
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'What do you want to build?' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to the app' }).click();
  await expect(page).toHaveURL(/\/~$/);
});

test("the hero's button waits for text, and its samples open in the app with no AI", async ({ page }) => {
  await page.goto('/');
  const start = page.getByRole('button', { name: 'Start' });
  await expect(start).toBeDisabled();
  await page.getByRole('textbox', { name: 'What do you want to build?' }).fill('Sales');
  await expect(start).toBeEnabled();

  const samples = page.getByRole('navigation', { name: 'Or play with a sample, no AI needed' });
  await expect(samples.getByRole('link', { name: 'All samples' })).toHaveAttribute('href', '/samples/');
  await samples.getByRole('link', { name: 'Home solar' }).click();
  await expect(page).toHaveURL(/\/dagboards\/Home%20solar/);
  await expect(page.locator('.grid-stack-item').first()).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Set up AI' })).toHaveCount(0);
});

test('the cue scrolls to what the app is, whose sections then work', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Scroll to find out more' }).click();
  await expect(page.getByRole('heading', { name: /From a sentence to a live app/ })).toBeInViewport();
  const file = page.getByRole('tab', { name: 'forecast.R' });
  await expect(async () => {
    await file.click();
    await expect(file).toHaveAttribute('aria-selected', 'true', { timeout: 500 });
  }).toPass();
});
