// The free build has no paid screens: the paid build adds them through the app's slots (`#paid`).
// On the free build's release, Learn more lists no page of the paid side's, a paid
// page's address is the page the app doesn't have, and Settings has no Account section, since
// the release offers no sign-in. The fixtures check that no request leaves the app's origin, so
// nothing calls an account service, Firebase or a payment provider.
import { paidModule } from '../vite/paid.ts';
import { expect, test } from './fixtures.ts';

// A release built from a tree with the paid side has its screens
test.skip(paidModule() !== null, 'the release under test is the paid build');

test('has no paid page, no Pro & Enterprise in Learn more, and no Account in Settings', async ({ page }) => {
  await page.goto('/pro');
  await expect(page.locator('main h1')).toHaveText('Page not found');

  await page.getByTestId('sidebar').getByRole('button', { name: /^Learn more/ }).click();
  await expect(page.getByRole('menuitem').first()).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /Pro & Enterprise/ })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await page.getByTestId('sidebar').getByRole('button', { name: 'Settings', exact: true }).click();
  const sections = page.getByRole('navigation', { name: 'Settings sections' }).locator('[data-section]');
  await expect(sections.first()).toBeVisible();
  expect(await sections.locator('.mantine-NavLink-label').allTextContents()).not.toContain('Account');
  await expect(page.locator('[data-section="account"]')).toHaveCount(0);
});
