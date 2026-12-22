// The workspace's folder on the release, each in its own browser and a new, empty
// context: the workspace kept in a folder too in Chromium and in the browser alone in the others,
// and the folder's git history, off as the folder is chosen and on later. A
// brick's file changed in the folder shows in its open page once the tab is shown again, and at
// once on a reload.
// The fixtures check that no request leaves the origin.
import type { Page } from '@playwright/test';
import { expect, openSample, test } from './fixtures.ts';
import { chooseStorage, continueFirstSync, openSettings, PANEL, PRICES } from './helpers.ts';

// The folder the tests' picker gives, in the origin's private file system, which Chromium lets the
// app write without asking: showDirectoryPicker can't be driven, and opens no folder in headless mode
const FOLDER = 'workspace';

/** A FileSystemDirectoryHandle with its entries, which TypeScript's DOM types lack. */
type Folder = FileSystemDirectoryHandle & { entries(): AsyncIterable<[string, FileSystemDirectoryHandle | FileSystemFileHandle]> };

/** The paths of the files in the picker's folder. */
function folderFiles(page: Page): Promise<string[]> {
  return page.evaluate(async (name) => {
    const paths: string[] = [];
    const list = async (folder: Folder, prefix: string) => {
      for await (const [entry, handle] of folder.entries()) {
        if (handle.kind === 'directory') await list(handle as Folder, `${prefix}${entry}/`);
        else paths.push(`${prefix}${entry}`);
      }
    };
    await list((await (await navigator.storage.getDirectory()).getDirectoryHandle(name)) as Folder, '');
    return paths.sort();
  }, FOLDER);
}

/** Replaces `from` with `to` in a file of the picker's folder, as another app on the device would. */
function editInFolder(page: Page, path: string, from: string, to: string): Promise<void> {
  return page.evaluate(
    async ([name, path, from, to]) => {
      let folder = await (await navigator.storage.getDirectory()).getDirectoryHandle(name);
      const parts = path.split('/');
      for (const part of parts.slice(0, -1)) folder = await folder.getDirectoryHandle(part);
      const file = await folder.getFileHandle(parts.at(-1)!);
      const text = await (await file.getFile()).text();
      if (!text.includes(from)) throw new Error(`${path} has no ${from}`);
      const writable = await file.createWritable();
      await writable.write(text.replaceAll(from, to));
      await writable.close();
    },
    [FOLDER, path, from, to],
  );
}

/** Hides the page and shows it again, as switching to another app and back does: a tab shown again syncs its folder. */
async function switchBack(page: Page): Promise<void> {
  for (const state of ['hidden', 'visible']) {
    await page.evaluate((state) => {
      Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    }, state);
  }
}

const EDITED = 'Prices edited in the folder';

test('in Chromium, the workspace is kept in a folder too, which takes its saves and brings in its changes', async ({ context, page, browserName }) => {
  test.skip(browserName !== 'chromium', "Only Chromium's windows can pick a folder");
  await context.addInitScript((name) => {
    Object.assign(window, {
      showDirectoryPicker: async () => (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true }),
    });
  }, FOLDER);
  await openSample(page, PRICES);

  await openSettings(page);
  await expect(page.getByTestId('storage-choice')).toHaveValue('This browser');
  await chooseStorage(page, 'Folder on this device');
  await page.getByRole('button', { name: 'Choose folder' }).click();
  await expect(page.getByTestId('storage-choice')).toHaveValue('Folder on this device');
  await expect(page.getByTestId('storage-location')).toHaveText(FOLDER);
  await continueFirstSync(page);
  await expect(page.getByTestId('storage-folder')).toContainText('Last synced');
  expect(await folderFiles(page)).toEqual(expect.arrayContaining(['dagboards/Prices and indicators.dgb', 'pyproject.toml']));
  // A new workspace's library is named from the folder's name, which the brick's file goes under

  // A save goes to the folder at the sync that follows it
  await page.goto('/bricks/_new');
  const editor = page.getByRole('textbox', { name: 'Code editor' });
  await editor.waitFor({ state: 'attached' });
  await editor.focus();
  const mac = await page.evaluate(() => navigator.userAgent.includes('Macintosh'));
  await page.keyboard.press(mac ? 'Meta+A' : 'Control+A');
  await page.keyboard.insertText('def handle(x: float = 2) -> float: return x * 21');
  await page.getByRole('button', { name: 'Save' }).click();
  const dialog = page.getByRole('dialog', { name: 'Save Logic Brick' });
  await dialog.getByRole('textbox', { name: 'Name' }).fill('times21');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/\/bricks\/times21/);
  await expect
    .poll(async () => (await folderFiles(page)).filter((path) => path === 'dagboard_workspace/times21.py'), { timeout: 30_000 })
    .toHaveLength(1);

  // A change made to the brick's file comes into its open page at the sync the tab runs when it's
  // shown again, and into the page a reload opens at the sync that starts
  const code = page.locator('[data-tour="monaco-editor"] .view-lines').first();
  await expect(code).toContainText('return x * 21');
  await editInFolder(page, 'dagboard_workspace/times21.py', 'x * 21', 'x * 42');
  await switchBack(page);
  await expect(code).toContainText('return x * 42', { timeout: 30_000 });
  await editInFolder(page, 'dagboard_workspace/times21.py', 'x * 42', 'x * 63');
  await page.reload();
  await expect(code).toContainText('return x * 63', { timeout: 30_000 });

  // A change made in the folder comes in at the sync a reload starts
  await editInFolder(page, 'dagboards/Prices and indicators.dgb', PANEL, EDITED);
  await expect(async () => {
    await page.goto('/dagboards/Prices%20and%20indicators');
    await expect(page.getByText(EDITED).first()).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 60_000 });
  await expect(page.getByText(PANEL)).toHaveCount(0);
});

test('in Chromium, a folder chosen with the git history off gets no .git, until the history is turned on', async ({ context, page, browserName }) => {
  test.skip(browserName !== 'chromium', "Only Chromium's windows can pick a folder");
  await context.addInitScript((name) => {
    Object.assign(window, {
      showDirectoryPicker: async () => (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true }),
    });
  }, FOLDER);
  await page.goto('/~');
  await openSettings(page, 'sidebar');
  await chooseStorage(page, 'Folder on this device');
  const history = page.getByRole('switch', { name: 'Keep a git history in the folder' });
  await expect(history).toBeChecked();
  await history.click();
  await expect(history).not.toBeChecked();
  await page.getByRole('button', { name: 'Choose folder' }).click();
  await expect(page.getByTestId('storage-location')).toHaveText(FOLDER);
  await continueFirstSync(page);
  await expect(page.getByTestId('storage-folder')).toContainText('Last synced');
  expect(await folderFiles(page)).toContain('pyproject.toml');
  expect((await folderFiles(page)).filter((path) => path.startsWith('.git/'))).toEqual([]);

  // On, the next sync makes the folder a git repo
  await expect(history).not.toBeChecked();
  await history.click();
  await expect(history).toBeChecked();
  await page.getByTestId('storage-sync').click();
  await expect.poll(async () => (await folderFiles(page)).includes('.git/HEAD'), { timeout: 30_000 }).toBe(true);
});

test('in Firefox and WebKit, the workspace is kept in this browser only, as before', async ({ page, browserName }) => {
  test.skip(browserName === 'chromium', 'Chromium can keep the workspace in a folder too');
  await page.goto('/~');
  await openSettings(page, 'sidebar');

  await expect(page.getByTestId('storage-choice')).toHaveValue('This browser');
  await page.getByTestId('storage-choice').click();
  await expect(page.getByRole('option', { name: 'This browser' })).toBeVisible();
  await expect(page.getByRole('option', { name: 'Folder on this device' })).toHaveCount(0);
  await expect(page.getByTestId('storage-folder')).toHaveCount(0);
});
