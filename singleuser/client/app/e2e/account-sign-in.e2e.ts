// Google's sign-in page for subscribers, account-sign-in.html, on the release, which offers
// no sign-in: it loads outside the cross-origin isolation that the app's pages keep, from the host
// and from the Service Worker alike, says the build offers no sign-in, and links back to the app's
// path it was given. The fixtures check that no request leaves the app's origin, so it loads
// nothing from Google or Firebase.
import { expect, test } from './fixtures.ts';

test("loads outside the app's isolation, and says this build offers no sign-in", async ({ page }) => {
  await page.goto('/~');
  await expect.poll(() => page.evaluate(() => crossOriginIsolated)).toBe(true);
  // Twice: from the host, then once the Service Worker may serve it
  for (let visit = 0; visit < 2; visit += 1) {
    await page.goto('/account-sign-in.html?provider=google&return=%2Fabout');
    await expect(page.getByText('This build of dagboard.ai offers no sign-in.')).toBeVisible();
    expect(await page.evaluate(() => crossOriginIsolated)).toBe(false);
    await expect(page.getByRole('link', { name: 'Back to dagboard.ai' })).toHaveAttribute('href', '/about');
  }
  await page.getByRole('link', { name: 'Back to dagboard.ai' }).click();
  await expect.poll(() => page.evaluate(() => crossOriginIsolated)).toBe(true);
});
