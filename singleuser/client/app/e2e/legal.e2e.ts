// microQuant's legal documents on the release, the dagboard.ai site's pages, which the
// release carries: Learn more's Terms of Service loads /legal/terms/ in the same tab, a page
// of its own with no app and no cross-origin isolation, which frames the document from Termly, which
// the test fakes, in every browser; the frame runs its own script, with none of the app's storage;
// and Settings → Privacy loads the privacy policy's page. The site's Your data page's button
// opens the app at Settings → Account, on a release that offers the fake account, and the address
// keeps no ?settings=. The fixtures check that no request leaves the origin but the fake
// Termly's.
import { LEGAL, TERMLY } from '../src/legal.ts';
import { expect, test } from './fixtures.ts';

// A Termly document, whose script says whether it sees any cookie or storage
const DOCUMENT = `<!doctype html><title>Terms</title><h1 id="doc">The fake Termly's document</h1>
<script>document.getElementById('doc').dataset.empty = String(document.cookie === '' && localStorage.length === 0)</script>`;

test("Learn more's Terms of Service and Settings → Privacy load the site's pages, which frame Termly's documents in every browser", async ({ newContext, fakeHosts }) => {
  const asked: string[] = [];
  const context = await newContext(
    await fakeHosts([TERMLY], (url) => {
      asked.push(url.pathname);
      return { headers: { 'Content-Type': 'text/html; charset=utf-8' }, body: DOCUMENT };
    }),
  );
  const page = await context.newPage();
  await page.goto('/~');
  // The app keeps something of its own in its storage, which the frame mustn't see
  await page.evaluate(() => localStorage.setItem('legal-e2e', 'the app'));
  await page.getByTestId('sidebar').getByRole('button', { name: 'Learn more' }).click();
  const item = page.getByRole('menuitem', { name: 'Terms of Service' });
  await expect(item).toHaveAttribute('href', '/legal/terms/');
  await expect(item).not.toHaveAttribute('target');
  await item.click();
  await expect(page).toHaveURL(/\/legal\/terms\/$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Terms of Service' })).toBeVisible();
  await expect(page.locator('#root')).toHaveCount(0);
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(false);
  expect(context.pages()).toHaveLength(1);

  const [terms, privacy] = LEGAL;
  const doc = page.frameLocator('iframe.legal-frame').locator('#doc');
  await expect(doc).toHaveText("The fake Termly's document");
  await expect(doc).toHaveAttribute('data-empty', 'true');
  expect(asked).toEqual([new URL(terms!.document).pathname]);

  // Settings → Privacy's link, from the app
  await page.goto('/~');
  await page.getByTestId('sidebar').getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: /^Privacy/ }).click();
  await page.getByTestId('settings-section').getByRole('link', { name: 'Privacy Policy' }).click();
  await expect(page).toHaveURL(/\/legal\/privacy\/$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Privacy Policy' })).toBeVisible();
  await expect(page.frameLocator('iframe.legal-frame').locator('#doc')).toBeVisible();
  expect(asked).toEqual([new URL(terms!.document).pathname, new URL(privacy!.document).pathname]);
});

test("Your data's button opens the app at Settings → Account", async ({ newContext, fakeAccount }) => {
  const context = await newContext();
  await fakeAccount.offer(context);
  const page = await context.newPage();
  await page.goto('/legal/your-data/');
  await expect(page.getByRole('heading', { level: 1, name: 'Your data' })).toBeVisible();
  await expect(page.locator('#root')).toHaveCount(0);
  await page.getByRole('link', { name: 'Open Settings → Account' }).click();
  await expect(page.getByTestId('settings-section').locator('h4').first()).toHaveText('Account');
  await expect(page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: /^Account/ })).toHaveAttribute('aria-current', 'true');
  expect(new URL(page.url()).search).toBe('');
});
