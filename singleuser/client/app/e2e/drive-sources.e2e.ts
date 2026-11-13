// Sources in a cloud drive, on the release built with the fake drives (drives.ts), each in a
// context of FAKE_DRIVES_CONTEXT: a folder shared with the user in Google Drive, which a drive: link
// opens once they sign in and choose it in Google Drive's Picker, faked
// here, and whose update shows what changed in the folder since they trusted it. And such a
// folder added from Settings' Sources: read-only, since it's someone else's, saying why,
// and read as the user reviewed it until they review and take what changed there.
import { readFileSync } from 'node:fs';
import { openLink } from '@microquant/contracts/bundles';
import type { Page, TestInfo } from '@playwright/test';
import { unzipSync } from 'fflate';
import { FAKE_DRIVES_CONTEXT } from './drives.ts';
import { computed, expect, openSample, test } from './fixtures.ts';
import { chooseSourcePlace, downloadWorkspace, encoded, goToOpenLink, openSourceRow, REPO_LOCK } from './helpers.ts';

const DGB = 'dagboards/Prices and indicators.dgb';
const PANEL = 'Made-up daily prices';
const RENAMED = 'Prices from the drive';

/** Opens the Settings dialog at Storage, from the sidebar's gear, or the rail's, as a dagboard's page shows the sidebar. */
async function openSettings(page: Page, from: 'rail' | 'sidebar' = 'sidebar'): Promise<void> {
  await page.getByTestId(from === 'rail' ? 'sidebar-rail' : 'sidebar').getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: /^Storage/ }).click();
  await expect(page.getByText('Workspace storage', { exact: true })).toBeVisible();
}

/**
 * The files of the workspace with the Prices sample, by path, as a folder that shares it holds
 * them: its backup's, in the same layout, with a lock that doesn't say it's a backup.
 */
async function sharedFolder(page: Page, testInfo: TestInfo): Promise<Map<string, Uint8Array>> {
  await openSample(page, 'prices-and-indicators');
  await page.goto('/dagboards');
  const download = await downloadWorkspace(page);
  const zipped = testInfo.outputPath(download.suggestedFilename());
  await download.saveAs(zipped);
  const files = new Map(Object.entries(unzipSync(readFileSync(zipped))));
  const { backup, ...lock } = JSON.parse(new TextDecoder().decode(files.get(REPO_LOCK)));
  expect(backup).toBe(true);
  files.set(REPO_LOCK, encoded(`${JSON.stringify(lock, null, 2)}\n`));
  expect(new TextDecoder().decode(files.get(DGB))).toContain(PANEL);
  return files;
}

test("a folder shared with the user in Google Drive opens from its drive: link once they sign in and choose it in Google Drive's Picker, and its update shows what changed there", async ({ page, newContext, fakeDrives }, testInfo) => {
  const files = await sharedFolder(page, testInfo);
  const folder = fakeDrives.drives['google-drive'].shared('ada-dagboards');
  files.forEach((bytes, path) => folder.put(path, bytes));

  const other = await (await newContext(FAKE_DRIVES_CONTEXT)).newPage();
  const link = openLink({ source: { kind: 'drive', provider: 'gdrive', item: folder.id }, dagboard: 'Prices and indicators' });
  await goToOpenLink(other, link);
  const opening = other.getByTestId('open-link');
  await expect(opening).toContainText('This link opens Prices and indicators from a folder in Google Drive, shared with you there.');
  await opening.getByRole('button', { name: 'Sign in to Google Drive' }).click();
  // drive.file doesn't let the app see a folder shared with the user until they choose it
  await opening.getByRole('button', { name: 'Choose it in Google Drive…' }).click();

  await expect(other).toHaveURL(/\/preview\/Prices%20and%20indicators/);
  expect(fakeDrives.signIns).toEqual(['google-drive authorize', 'google-drive picker']);
  const banner = other.getByTestId('sandbox-banner');
  await expect(banner).toContainText('from the folder ada-dagboards in Google Drive');
  await banner.getByRole('button', { name: 'Save a copy…' }).click();
  await other.getByRole('dialog', { name: 'Review and trust ada-dagboards' }).getByRole('button', { name: 'Trust and keep' }).click();
  await expect(other).toHaveURL(/\/dagboards\/Prices%20and%20indicators/);
  await computed(other);

  // Its author renames the panel in the drive
  folder.put(DGB, encoded(new TextDecoder().decode(files.get(DGB)).replaceAll(PANEL, RENAMED)));
  await openSettings(other, 'rail');
  const source = other.getByTestId('source');
  await expect(source).toContainText('The folder ada-dagboards in Google Drive');
  await source.getByRole('button', { name: 'Update…' }).click();
  const dialog = other.getByRole('dialog', { name: 'Review and trust ada-dagboards' });
  await expect(dialog).toContainText('What changed in the folder ada-dagboards in Google Drive since you trusted it.');
  await expect(dialog.getByTestId('trust-file')).toHaveText([`${DGB}changed`]);
  await expect(dialog.getByTestId('trust-code')).toContainText(RENAMED);
  await dialog.getByRole('button', { name: 'Trust and update' }).click();
  await expect(dialog).toHaveCount(0);

  await other.goto('/dagboards/Prices%20and%20indicators');
  await expect(other.getByText(RENAMED).first()).toBeVisible();
  await expect(other.getByText(PANEL)).toHaveCount(0);
});

test("a folder shared with the user in Google Drive is added from Settings' Sources, read-only and untrusted, and reads what changed there once they review it", async ({ page, newContext, fakeDrives }, testInfo) => {
  const files = await sharedFolder(page, testInfo);
  const folder = fakeDrives.drives['google-drive'].shared('ada-dagboards');
  files.forEach((bytes, path) => folder.put(path, bytes));
  folder.take();
  fakeDrives.picks = folder.id;

  const other = await (await newContext(FAKE_DRIVES_CONTEXT)).newPage();
  await other.goto('/dagboards');
  await other.getByTestId('sidebar').getByRole('button', { name: 'Settings', exact: true }).click();
  await other.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: /^Sources/ }).click();
  await other.getByTestId('add-workspace-source').click();
  const dialog = other.getByRole('dialog', { name: 'Add a source' });
  await chooseSourcePlace(other, 'Google Drive');
  await expect(dialog).toContainText('Sign in to Google Drive to add a folder from it.');
  await dialog.getByRole('button', { name: 'Sign in to Google Drive' }).click();
  // drive.file doesn't let the app see a folder shared with the user until they choose it
  await dialog.getByRole('button', { name: 'Choose it in Google Drive…' }).click();
  await expect(dialog.getByTestId('source-drive-folder')).toHaveText('ada-dagboards in Google Drive');
  // The sample's library is `workspace`, which the browser workspace's name is
  await dialog.getByTestId('source-name').fill('ada');
  // The backend finds it read-only, since it may be someone else's
  await dialog.getByTestId('source-add').click();

  const sources = other.getByTestId('settings-section');
  const row = sources.locator('[data-testid="workspace-source"][data-source="ada"]');
  await openSourceRow(row);
  await expect(row).toContainText('Cloud folder · ada-dagboards in Google Drive · read-only');
  await expect(row.getByTestId('source-untrusted')).toBeVisible();
  await expect(row.getByTestId('source-access')).toHaveAttribute('aria-label', 'Read-only');
  await other.keyboard.press('Escape');

  const dagboard = `/ada/dagboards/${encodeURIComponent('Prices and indicators')}`;
  await other.goto(dagboard);
  await expect(other.getByTestId('read-only-source-banner')).toContainText("someone else's folder");
  await expect(other.getByText(PANEL).first()).toBeVisible();

  // Its author renames the panel in the drive: the app reads it as the user reviewed it
  folder.put(DGB, encoded(new TextDecoder().decode(files.get(DGB)).replaceAll(PANEL, RENAMED)));
  folder.take();
  await other.reload();
  await expect(other.getByText(PANEL).first()).toBeVisible();

  await other.getByTestId('sidebar-rail').getByRole('button', { name: 'Settings', exact: true }).click();
  await other.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: /^Sources/ }).click();
  const reopened = other.locator('[data-testid="workspace-source"][data-source="ada"]');
  await openSourceRow(reopened);
  await reopened.getByTestId('source-check-updates').click();
  const review = other.getByRole('dialog', { name: 'Review and trust ada-dagboards' });
  await expect(review.getByTestId('trust-file')).toHaveText([`${DGB}changed`]);
  await expect(review.getByTestId('trust-code')).toContainText(RENAMED);
  await review.getByRole('button', { name: 'Trust and update' }).click();
  await expect(review).toHaveCount(0);

  await other.goto(dagboard);
  await expect(other.getByText(RENAMED).first()).toBeVisible();
  await expect(other.getByText(PANEL)).toHaveCount(0);
  // The app wrote nothing to the folder
  expect(folder.take()).toEqual([]);
});
