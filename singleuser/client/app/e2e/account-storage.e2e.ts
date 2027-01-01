// The subscriber's storage on our servers, on the release built with the fake account
// (fakeAccount, account.ts): signed in by email in Settings → Account, which shows the storage the
// plan allows and downloads the account's archive, the workspace is kept in a new folder in the
// account from Storage's Workspace storage, the window giving the monoserver the ID token; a second browser that
// signs in brings it in from the same folder; and signing out leaves the browser's copy, which
// syncs again once signed in again. On the Free plan, which keeps nothing there, the folder
// is made, the service refuses each file, and the sync leaves them in the browser.
import type { BrowserContext, Page } from '@playwright/test';
import { FakeAccountFolder } from '@microquant/monoserver/account-fakes';
import { STORAGE_ROOT } from '@microquant/contracts/account-storage';
import { expect, openSample, test } from './fixtures.ts';
import { continueFirstSync } from './helpers.ts';

const EMAIL = 'ada@example.com';
const PASSWORD = 'a password of ada';
const PRICES_NAME = 'Prices and indicators';

// Opens a section of Settings, from the page's sidebar, or its rail on a dagboard's page, unless Settings is open
async function openSettings(page: Page, section: RegExp): Promise<void> {
  const sections = page.getByRole('navigation', { name: 'Settings sections' });
  if (!(await sections.isVisible())) {
    const rail = page.getByTestId('sidebar-rail');
    await ((await rail.isVisible()) ? rail : page.getByTestId('sidebar')).getByRole('button', { name: 'Settings', exact: true }).click();
  }
  await sections.getByRole('button', { name: section }).click();
}

// The home's All dagboards, the workspace's
const allDagboards = (page: Page) =>
  page.getByRole('region').filter({ has: page.getByRole('heading', { name: 'All dagboards' }) }).getByRole('paragraph');

// Signs in by email in Settings → Account
async function signIn(page: Page): Promise<void> {
  await openSettings(page, /^Account/);
  const section = page.getByTestId('settings-section');
  await section.getByLabel('Email').fill(EMAIL);
  // Not the button that shows it, which Mantine 9 labels "Toggle password visibility"
  await section.getByRole('textbox', { name: 'Password', exact: true }).fill(PASSWORD);
  await section.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(section).toContainText(`Signed in as ${EMAIL}`);
}

test("keeps the workspace in a folder in the subscriber's account, which a second browser brings in, and sign-out leaves the browser's copy", async ({ newContext, fakeAccount }) => {
  fakeAccount.user(EMAIL, PASSWORD);
  fakeAccount.subscribe(EMAIL);
  const offered = async (): Promise<BrowserContext> => {
    const context = await newContext();
    await fakeAccount.offer(context);
    return context;
  };
  const page = await (await offered()).newPage();
  await openSample(page, 'prices-and-indicators');
  await signIn(page);
  await expect(page.getByTestId('account-storage-usage')).toContainText('0 bytes of 1.1 GB used, 0 dagboards.');
  // Download everything saves the archive, a zip
  const download = page.waitForEvent('download');
  await page.getByTestId('account-archive').click();
  expect((await download).suggestedFilename()).toMatch(/^dagboard-account-\d{4}-\d{2}-\d{2}\.zip$/);
  await expect(page.getByTestId('account-storage-error')).toHaveCount(0);

  await page.getByTestId('account-storage-usage').getByRole('button', { name: 'Storage' }).click();
  await page.getByTestId('storage-choice').click();
  // The account comes last, after the drives
  await expect(page.getByRole('option').last()).toHaveText('dagboard.ai account');
  await page.getByRole('option', { name: 'dagboard.ai account', exact: true }).click();
  const chooser = page.getByTestId('drive-folders');
  await expect(chooser).toContainText('Choose a folder in your dagboard.ai account');
  await expect(chooser.getByRole('radio', { name: 'New folder' })).toBeChecked();
  await chooser.getByRole('textbox', { name: 'New folder name' }).fill('Team');
  await chooser.getByRole('button', { name: 'Use this folder' }).click();

  await expect(page.getByTestId('storage-location')).toHaveText('Team, in your dagboard.ai account');
  await continueFirstSync(page);
  await expect(page.getByTestId('storage-folder')).toContainText('Last synced');
  const storage = fakeAccount.storageOf(EMAIL);
  const team = storage.children(STORAGE_ROOT).find(({ name }) => name === 'Team')!;
  const folder = new FakeAccountFolder(storage, team.id);
  expect(folder.paths()).toEqual(expect.arrayContaining([`dagboards/${PRICES_NAME}.dgb`, 'pyproject.toml']));

  // A second browser signs in, and brings it in from the same folder
  const other = await (await offered()).newPage();
  await other.goto('/~');
  await signIn(other);
  await openSettings(other, /^Storage/);
  await other.getByTestId('storage-choice').click();
  await other.getByRole('option', { name: 'dagboard.ai account', exact: true }).click();
  const otherChooser = other.getByTestId('drive-folders');
  await expect(otherChooser.getByRole('radio', { name: 'Team' })).toBeChecked();
  await otherChooser.getByRole('button', { name: 'Use this folder' }).click();
  await continueFirstSync(other);
  await expect(other.getByTestId('storage-folder')).toContainText('Last synced');
  // Once reloaded, the window gives the monoserver the token at start, so nothing asks to sign in
  await other.goto('/~');
  await expect(allDagboards(other)).toHaveText([PRICES_NAME]);
  await expect(other.getByRole('dialog', { name: 'Folder access' })).toHaveCount(0);

  // Signing out keeps the browser's copy, and forgets the token
  await page.getByRole('button', { name: 'Sign out of your dagboard.ai account' }).click();
  await expect(page.getByTestId('storage-folder')).toContainText("Not signed in to your dagboard.ai account in this browser, so the folder doesn't sync.");
  await expect(page.getByTestId('storage-location')).toHaveText('Team, in your dagboard.ai account');
  await page.goto('/~');
  await expect(allDagboards(page)).toHaveText([PRICES_NAME]);
  // The notice asks for the sign-in, which is the account's
  const notice = page.getByRole('dialog', { name: 'Folder access' });
  await expect(notice).toContainText('The workspace is kept in the folder Team in your dagboard.ai account too.');
  await notice.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByTestId('settings-section')).toContainText('Sign in with Google');
});

test("keeps none of the workspace in the account on the Free plan, whose storage the service refuses", async ({ newContext, fakeAccount }) => {
  fakeAccount.user(EMAIL, PASSWORD);
  const context = await newContext();
  await fakeAccount.offer(context);
  const page = await context.newPage();
  await openSample(page, 'prices-and-indicators');
  await signIn(page);
  await expect(page.getByTestId('account-storage-usage')).toHaveText('The plan doesn’t include storage. Keep your workspace in your own storage');

  // Its link opens Settings → Storage, where the user picks their own
  await page.getByTestId('account-storage-own').click();
  await page.getByTestId('storage-choice').click();
  await page.getByRole('option', { name: 'dagboard.ai account', exact: true }).click();
  const chooser = page.getByTestId('drive-folders');
  await chooser.getByRole('textbox', { name: 'New folder name' }).fill('Team');
  await chooser.getByRole('button', { name: 'Use this folder' }).click();
  await continueFirstSync(page);
  // The service refuses each file with STORAGE_NOT_INCLUDED, so the sync leaves them where they are
  await expect(page.getByTestId('storage-folder')).toContainText("the last sync couldn't read or write, left where they are.");
  const storage = fakeAccount.storageOf(EMAIL);
  const team = storage.children(STORAGE_ROOT).find(({ name }) => name === 'Team')!;
  expect(new FakeAccountFolder(storage, team.id).paths()).toEqual([]);
  expect(storage.usage()).toMatchObject({ plan: 'free', usedBytes: 0, allowedBytes: 0 });
});
