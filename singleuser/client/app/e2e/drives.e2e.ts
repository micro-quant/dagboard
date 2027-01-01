// The cloud drives' sign-in, on the release built with the fake drives (fakeDrives,
// drives.ts): the drive sends the sign-in's window back to the app's sign-in page, which answers the
// app's page on its channel, though the app's pages are cross-origin isolated and lose the window
// as its opener, takes the answer out of its address bar and closes. The first tests do what the
// window's sign-in does (backend-worker's drive-sign-in.ts) from the page, and the last two sign
// in from Storage's Workspace storage and Share via git's cloud option, and keep the workspace in a
// new folder in a drive, in every browser, and a signed-in subscriber's sign-in preselects their account. The tests that sign in to a fake drive do so in a context of FAKE_DRIVES_CONTEXT, whose
// navigations to the fake sign-in the release's Service Worker doesn't answer with the app's page;
// the sign-in page itself, which the release lists, the Service Worker opens as itself.
import { openLink } from '@microquant/contracts/bundles';
import { DRIVE_SIGN_IN_CHANNEL, DRIVE_SIGN_IN_PAGE } from '@microquant/contracts/storage';
import { FakeDriveFolder } from '@microquant/monoserver/drive-fakes';
import { FAKE_DRIVES_CONTEXT } from './drives.ts';
import { expect, openSample, test } from './fixtures.ts';
import { chooseStorage, continueFirstSync, openSettings, openShareViaGit } from './helpers.ts';

const EMAIL = 'ada@example.com';
const PASSWORD = 'a password of ada';

// In the page: opens the drive's sign-in at `url` as the window does, and resolves with the sign-in page's answer on `channel`
const signIn = ({ url, channel }: { url: string; channel: string }) => {
  const listening = new BroadcastChannel(channel);
  const answered = new Promise<Record<string, string>>((resolve) => {
    listening.onmessage = ({ data }) => {
      listening.close();
      resolve(data as Record<string, string>);
    };
  });
  window.open(url, 'microquant-drive-sign-in', 'popup,width=520,height=680');
  return answered;
};

test("a drive's sign-in answers the app's page from the sign-in page, whose code takes PKCE, though the page is cross-origin isolated", async ({ newContext, fakeDrives, baseURL }) => {
  const page = await (await newContext(FAKE_DRIVES_CONTEXT)).newPage();
  await page.goto('/~');
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
  const verifier = 'v'.repeat(64);
  const challenge = await page.evaluate(async (verifier) => {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    return btoa(String.fromCharCode(...digest)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  }, verifier);
  const redirect = new URL(DRIVE_SIGN_IN_PAGE, baseURL).href;
  const authorize = new URL('fake-drives/onedrive/authorize', baseURL);
  authorize.search = new URLSearchParams({
    client_id: 'fake-onedrive', redirect_uri: redirect, response_type: 'code', scope: 'Files.ReadWrite.AppFolder offline_access', state: 's1',
    code_challenge: challenge, code_challenge_method: 'S256',
  }).toString();

  const popup = page.waitForEvent('popup');
  const answer = await page.evaluate(signIn, { url: authorize.href, channel: DRIVE_SIGN_IN_CHANNEL });
  expect(answer).toEqual({ code: expect.any(String), state: 's1' });
  // It closed itself
  await expect.poll(async () => (await popup).isClosed()).toBe(true);

  const tokens = await page.evaluate(
    async ({ url, fields }) => (await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields) })).json(),
    { url: new URL('fake-drives/onedrive/token', baseURL).href, fields: { client_id: 'fake-onedrive', grant_type: 'authorization_code', code: answer.code, redirect_uri: redirect, code_verifier: verifier } },
  );
  expect(tokens).toMatchObject({ access_token: fakeDrives.drives.onedrive.token, refresh_token: expect.any(String), expires_in: 3600 });
  expect(fakeDrives.signIns).toEqual(['onedrive authorize', 'onedrive code']);
});

test("Google Drive's sign-in gives the token in the fragment, and a refusal answers its error", async ({ newContext, fakeDrives, baseURL }) => {
  const page = await (await newContext(FAKE_DRIVES_CONTEXT)).newPage();
  await page.goto('/~');
  const authorize = (state: string) => {
    const url = new URL('fake-drives/google-drive/authorize', baseURL);
    url.search = new URLSearchParams({
      client_id: 'fake-google-drive', redirect_uri: new URL(DRIVE_SIGN_IN_PAGE, baseURL).href, response_type: 'token', scope: 'https://www.googleapis.com/auth/drive.file', state,
    }).toString();
    return url.href;
  };

  await expect(page.evaluate(signIn, { url: authorize('g1'), channel: DRIVE_SIGN_IN_CHANNEL })).resolves.toEqual({ access_token: fakeDrives.drives['google-drive'].token, token_type: 'Bearer', expires_in: '3600', state: 'g1' });
  fakeDrives.refuse = 'access_denied';
  await expect(page.evaluate(signIn, { url: authorize('g2'), channel: DRIVE_SIGN_IN_CHANNEL })).resolves.toEqual({ error: 'access_denied', state: 'g2' });
});

test("the release's Service Worker opens the sign-in page as itself, whose own policy runs its script", async ({ page, baseURL }) => {
  await page.goto('/~');
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 120_000 });
  // As a drive sends the window back, with the answer in the query
  const back = new URL(DRIVE_SIGN_IN_PAGE, baseURL);
  back.search = new URLSearchParams({ code: 'c1', state: 's1' }).toString();

  await expect(page.evaluate(signIn, { url: back.href, channel: DRIVE_SIGN_IN_CHANNEL })).resolves.toEqual({ code: 'c1', state: 's1' });
});

test("Storage's Workspace storage keeps the workspace in a new folder in a drive, once signed in from the click, and signs out and in again", async ({ newContext, fakeDrives }) => {
  const page = await (await newContext(FAKE_DRIVES_CONTEXT)).newPage();
  await openSample(page, 'prices-and-indicators');
  await openSettings(page);

  await chooseStorage(page, 'OneDrive');
  await page.getByRole('button', { name: 'Sign in to OneDrive' }).click();
  const chooser = page.getByTestId('drive-folders');
  await expect(chooser).toContainText('Choose a folder in OneDrive');
  // The app's folder has none yet, so a new one is chosen
  await expect(chooser.getByRole('radio', { name: 'New folder' })).toBeChecked();
  await chooser.getByRole('textbox', { name: 'New folder name' }).fill('Team dagboards');
  await chooser.getByRole('button', { name: 'Use this folder' }).click();

  await expect(page.getByTestId('storage-choice')).toHaveValue('OneDrive');
  await expect(page.getByTestId('storage-location')).toHaveText('Team dagboards, in OneDrive');
  await continueFirstSync(page);
  await expect(page.getByTestId('storage-folder')).toContainText('Last synced');
  expect(fakeDrives.signIns).toEqual(['onedrive authorize', 'onedrive code']);
  // With no dagboard.ai session, the sign-in preselects no account
  expect(fakeDrives.hints.get('onedrive')).toBeNull();
  const drive = fakeDrives.drives.onedrive;
  const made = drive.child(drive.appFolder().id, 'Team dagboards');
  expect(made?.kind).toBe('folder');
  expect(new FakeDriveFolder(drive, made!.id).paths()).toEqual(expect.arrayContaining(['dagboards/Prices and indicators.dgb', 'pyproject.toml']));

  await page.getByRole('button', { name: 'Sign out of OneDrive' }).click();
  await expect(page.getByTestId('storage-folder')).toContainText("Not signed in to OneDrive in this browser, so the folder doesn't sync.");

  await page.getByRole('button', { name: 'Sign in to OneDrive' }).click();
  await expect(page.getByTestId('storage-folder')).toContainText('Last synced');
  expect(fakeDrives.signIns).toEqual(['onedrive authorize', 'onedrive code', 'onedrive authorize', 'onedrive code']);
});

test("Share via git's cloud option keeps the workspace in a new folder there, dagboard.workspace, with the README every place has, and says how to share it there", async ({ newContext, fakeDrives }) => {
  const page = await (await newContext(FAKE_DRIVES_CONTEXT)).newPage();
  await openSample(page, 'prices-and-indicators');
  const dialog = await openShareViaGit(page);
  await dialog.locator('[data-way="drive"]').click();

  await dialog.getByRole('button', { name: 'Keep in Dropbox' }).click();
  await dialog.getByTestId('drive-folders').getByRole('button', { name: 'Use this folder' }).click();
  await continueFirstSync(page);

  await expect(dialog.getByTestId('share-drive-location')).toHaveText('The folder dagboard.workspace in Dropbox');
  await expect(dialog.getByTestId('share-drive-steps')).toHaveText(
    'In Dropbox, open Apps, then dagboard.ai, select dagboard.workspace and choose Share. Others find it in their own Dropbox.',
  );
  const drive = fakeDrives.drives.dropbox;
  const made = drive.child(drive.appFolder().id, 'dagboard.workspace');
  expect(made?.kind).toBe('folder');
  const folder = new FakeDriveFolder(drive, made!.id);
  await expect.poll(() => folder.paths()).toEqual(expect.arrayContaining(['README.md', 'dagboards/Prices and indicators.dgb', 'pyproject.toml']));
  expect(folder.text('README.md')).toContain('Dagboards, and the Logic Bricks they run');
  // The same README as in a folder or a repo: nothing in it names the drive's folder, so moving the workspace changes none of its files
  expect(folder.text('README.md')).not.toContain(openLink({ source: { kind: 'drive', provider: 'dropbox', item: made!.id } }));
});

test("a subscriber signed in to dagboard.ai gets their account preselected in Google Drive's sign-in", async ({ newContext, fakeDrives, fakeAccount }) => {
  fakeAccount.user(EMAIL, PASSWORD);
  const context = await newContext(FAKE_DRIVES_CONTEXT);
  await fakeAccount.offer(context);
  const page = await context.newPage();
  await openSample(page, 'prices-and-indicators');
  await page.getByTestId('sidebar-rail').getByRole('button', { name: 'Settings', exact: true }).click();
  const sections = page.getByRole('navigation', { name: 'Settings sections' });
  await sections.getByRole('button', { name: /^Account/ }).click();
  const section = page.getByTestId('settings-section');
  await section.getByLabel('Email').fill(EMAIL);
  // Not the button that shows it, which Mantine 9 labels "Toggle password visibility"
  await section.getByRole('textbox', { name: 'Password', exact: true }).fill(PASSWORD);
  await section.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(section).toContainText(`Signed in as ${EMAIL}`);

  await sections.getByRole('button', { name: /^Storage/ }).click();
  await chooseStorage(page, 'Google Drive');
  await page.getByRole('button', { name: 'Sign in to Google Drive' }).click();
  await expect(page.getByTestId('drive-folders')).toContainText('Choose a folder in Google Drive');
  expect(fakeDrives.signIns).toEqual(['google-drive authorize']);
  expect(fakeDrives.hints.get('google-drive')).toBe(EMAIL);
});
