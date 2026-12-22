// Sources side by side in Chromium, whose windows can pick a folder: a folder that keeps a
// workspace with the Prices sample, in the origin's own files as the picker gives it here, is added
// from Settings' Sources beside the browser workspace. Its dagboard is listed with the
// workspace's and opens from the list, in the source's bucket, and computes. Its brick is the
// source's: the dagboard's picker lists it with the source's name, its page opens under the
// source's, and the sidebar names the source under it. It's read-write, as the backend found from
// the folder: a read-only source's dagboards and bricks are drive-sources.e2e.ts' and
// repos.e2e.ts'. Removing it, once its dialog names its dagboards as leaving with it, takes them
// from the list and leaves its files. A folder that isn't a dagboard workspace is refused, and one
// whose lock says it was made with other packages shows how before it's added.
import { readFileSync } from 'node:fs';
import type { Locator, Page, TestInfo } from '@playwright/test';
import { pyprojectText } from '@microquant/contracts/repo-layout';
import { unzipSync } from 'fflate';
import { computed, defaultSourceCount, expect, openSample, test } from './fixtures.ts';
import { chooseSourcePlace, downloadWorkspace, openSourceRow } from './helpers.ts';

const FOLDER = 'Rates';
// A brick of the folder's library, `workspace`, as the export names it, beside the sample's dagboard
const BRICK = 'fx.double';
const BRICK_FILE: [string, number[]] = [
  'workspace/fx/double.py',
  Array.from(new TextEncoder().encode('def handle(x: float) -> float:\n    """Doubles x."""\n    return x * 2\n')),
];
const TITLE = 'Prices and indicators';
const DGB = `dagboards/${TITLE}.dgb`;
// Another dagboard of the folder's, whose prices come from its brick, which keeps it there
const DOUBLED = 'Doubled prices';
const HLOC = '"examples/feeds.mock.pseudorandom_hloc"';
// The lock of a repo of dagboards, which says whether it's a backup
const REPO_LOCK = '.dagboard/lock.json';

/** Shows the Settings dialog's section labelled `label`, from the sidebar's gear. */
async function showSection(page: Page, label: string): Promise<Locator> {
  await page.getByTestId('sidebar').getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: new RegExp(`^${label}`) }).click();
  const section = page.getByTestId('settings-section');
  await expect(section.getByRole('heading', { name: label, exact: true })).toBeVisible();
  return section;
}

/**
 * The files of a workspace with the Prices sample, by path, as a folder that keeps it holds them:
 * its export's, in the same layout, with a lock that doesn't say it's a backup.
 */
async function pricesFolder(page: Page, testInfo: TestInfo): Promise<[string, number[]][]> {
  await openSample(page, 'prices-and-indicators');
  await page.goto('/dagboards');
  const download = await downloadWorkspace(page);
  const zipped = testInfo.outputPath(download.suggestedFilename());
  await download.saveAs(zipped);
  const files = unzipSync(readFileSync(zipped));
  const { backup, ...lock } = JSON.parse(new TextDecoder().decode(files[REPO_LOCK]));
  expect(backup).toBe(true);
  files[REPO_LOCK] = new TextEncoder().encode(`${JSON.stringify(lock, null, 2)}\n`);
  expect(Object.keys(files)).toContain(DGB);
  return Object.entries(files).map(([path, bytes]) => [path, Array.from(bytes)]);
}

/** Writes the files, by path, into the picker's folder, making the folders on the way. */
function writeToFolder(page: Page, files: [string, number[]][]): Promise<void> {
  return page.evaluate(
    async ([name, files]) => {
      const top = await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
      for (const [path, bytes] of files) {
        const parts = path.split('/');
        let folder = top;
        for (const part of parts.slice(0, -1)) folder = await folder.getDirectoryHandle(part, { create: true });
        const writable = await (await folder.getFileHandle(parts.at(-1)!, { create: true })).createWritable();
        await writable.write(new Uint8Array(bytes));
        await writable.close();
      }
    },
    [FOLDER, files] as const,
  );
}

/** The paths of the files in the picker's folder. */
function folderPaths(page: Page): Promise<string[]> {
  return page.evaluate(async (name) => {
    type Folder = FileSystemDirectoryHandle & { entries(): AsyncIterable<[string, FileSystemDirectoryHandle | FileSystemFileHandle]> };
    const paths: string[] = [];
    const list = async (folder: Folder, prefix: string) => {
      for await (const [entry, handle] of folder.entries()) {
        if (handle.kind === 'directory') await list(handle as Folder, `${prefix}${entry}/`);
        else paths.push(`${prefix}${entry}`);
      }
    };
    await list((await (await navigator.storage.getDirectory()).getDirectoryHandle(name)) as Folder, '');
    return paths;
  }, FOLDER);
}

test("a folder of dagboards is added from Settings' Sources, and its dagboard is listed with the workspace's and opens from the list", async ({ page, newContext, browserName }, testInfo) => {
  test.skip(browserName !== 'chromium', "Only Chromium's windows can pick a folder");
  const files = await pricesFolder(page, testInfo);

  const context = await newContext();
  await context.addInitScript((name) => {
    Object.assign(window, {
      showDirectoryPicker: async () => (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true }),
    });
  }, FOLDER);
  const other = await context.newPage();
  await other.goto('/dagboards');
  const dgb = files.find(([path]) => path === DGB)![1];
  const doubled = new TextDecoder().decode(new Uint8Array(dgb)).replace(HLOC, `"workspace/${BRICK}"`).replaceAll(TITLE, DOUBLED);
  expect(doubled).toContain(`workspace/${BRICK}`);
  await writeToFolder(other, [...files, BRICK_FILE, [`dagboards/${DOUBLED}.dgb`, Array.from(new TextEncoder().encode(doubled))]]);

  // The workspace's own source, and the default sources where the release has them
  let sources = await showSection(other, 'Sources');
  await expect(sources.getByTestId('workspace-source')).toHaveCount(1 + defaultSourceCount());
  await sources.getByTestId('add-workspace-source').click();
  const dialog = other.getByRole('dialog', { name: 'Add a source' });
  await chooseSourcePlace(other, 'Folder on this device');
  await dialog.getByTestId('source-choose-folder').click();
  await expect(dialog.getByTestId('source-folder')).toHaveText(FOLDER);
  await expect(dialog.getByTestId('source-title')).toHaveAttribute('placeholder', FOLDER);
  // The workspace's library is `workspace`, which the browser workspace's name is
  await dialog.getByTestId('source-name').fill('rates');
  await dialog.getByTestId('source-add').click();

  // Back at Settings' Sources, with the folder beside the workspace
  sources = other.getByTestId('settings-section');
  const row = sources.locator('[data-testid="workspace-source"][data-source="rates"]');
  await expect(row.getByTestId('source-line')).toHaveText(`${FOLDER} · Folder`);
  await openSourceRow(row);
  await expect(row.getByTestId('source-where')).toHaveText('Folder · read-write');
  await expect(row.getByTestId('source-access')).toHaveAttribute('aria-label', 'Read-write');
  // The status counts every source but the workspace's own
  const listed = 1 + defaultSourceCount();
  await expect(other.getByRole('navigation', { name: 'Settings sections' })).toContainText(listed === 1 ? '1 source' : `${listed} sources`);
  await other.keyboard.press('Escape');

  // Its dagboard is listed, and opens in its source's bucket, from its title, as its tags' chips filter the list
  await other.goto('/dagboards');
  await other.getByRole('link', { name: TITLE }).first().getByText(TITLE, { exact: true }).click();
  await expect(other).toHaveURL(new RegExp(`/rates/dagboards/${encodeURIComponent(TITLE)}(\\?|$)`));
  await computed(other);

  // Its brick is the source's: the dagboard's picker lists it, with the source's name
  const edit = other.locator('[data-tour="dagboard-toolbar-edit"]');
  await edit.click();
  await expect(edit).toHaveAttribute('aria-pressed', 'true');
  // Edit mode's first tip, and no more tips from here on
  const tips = other.locator('[data-tip-set="dagboard-edit"]');
  await tips.getByRole('button', { name: "Don't show tips" }).click();
  await expect(tips).toHaveCount(0);
  await other.locator('[data-tour="dagboard-add-floating"]').click();
  await other.locator('[data-tour="dagboard-add-menu"]').getByRole('menuitem').filter({ hasText: 'Logic Brick' }).click();
  await other.getByRole('dialog', { name: 'Select Logic Brick' }).getByPlaceholder('Logic Brick ID').fill(BRICK);
  await expect(other.getByRole('option', { name: /fx\.double/ })).toContainText('rates');
  await other.keyboard.press('Escape');
  await expect(other.getByRole('dialog')).toHaveCount(0);
  // Its page is under the source's name, and the sidebar names the source under it
  await other.goto(`/rates/bricks/${BRICK}`);
  await expect(other.getByTestId('brick-bar')).toContainText(BRICK);
  await other.goto('/~');
  const bricks = other.getByTestId('sidebar').getByRole('region', { name: 'Bricks', exact: true });
  await expect(bricks.getByRole('link', { name: /fx\.double/ })).toContainText(FOLDER);

  // Removing it names its dagboards, which go with it, takes them from the list, and leaves its files
  sources = await showSection(other, 'Sources');
  const added = sources.locator('[data-source="rates"]');
  await openSourceRow(added);
  await added.getByTestId('source-remove').click();
  const removing = other.getByRole('dialog', { name: `Remove ${FOLDER}?` });
  await expect(removing.getByTestId('remove-source-own').getByRole('listitem')).toHaveText([DOUBLED, TITLE]);
  await expect(removing.getByTestId('remove-source-using')).toHaveCount(0);
  await removing.getByTestId('remove-source-confirm').click();
  await expect(removing).toHaveCount(0);
  sources = other.getByTestId('settings-section');
  await expect(sources.getByTestId('workspace-source')).toHaveCount(1 + defaultSourceCount());
  await other.keyboard.press('Escape');
  await other.goto('/dagboards');
  await expect(other.locator('.dashboard-card', { hasText: TITLE })).toHaveCount(0);
  await expect(other.locator('.dashboard-card', { hasText: DOUBLED })).toHaveCount(0);
  expect(await folderPaths(other)).toEqual(expect.arrayContaining([DGB, 'pyproject.toml']));
});

test("a folder that isn't a dagboard workspace is refused, and a workspace whose environment differs shows how before it's added", async ({ newContext, browserName }) => {
  test.skip(browserName !== 'chromium', "Only Chromium's windows can pick a folder");
  const context = await newContext();
  await context.addInitScript((name) => {
    Object.assign(window, {
      showDirectoryPicker: async () => (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true }),
    });
  }, FOLDER);
  const page = await context.newPage();
  await page.goto('/dagboards');
  const bytes = (text: string) => Array.from(new TextEncoder().encode(text));
  await writeToFolder(page, [['notes.txt', bytes('Buy milk\n')]]);

  const sources = await showSection(page, 'Sources');
  await sources.getByTestId('add-workspace-source').click();
  const dialog = page.getByRole('dialog', { name: 'Add a source' });
  await chooseSourcePlace(page, 'Folder on this device');
  await dialog.getByTestId('source-choose-folder').click();
  await expect(dialog.getByTestId('source-folder')).toHaveText(FOLDER);
  await dialog.getByTestId('source-add').click();
  await expect(dialog.getByTestId('source-failed')).toContainText("This folder isn't a dagboard workspace.");

  // A workspace's files, whose lock says it was made with a package the app's Python lacks
  const lock = {
    format: 3, edition: 'single-user', libraries: [],
    runtimes: [{ id: '_root.lib/pyodide', language: 'python', languageVersion: '3.14.2', dependencies: [{ name: 'not-a-package', version: '1.0.0' }] }],
  };
  await writeToFolder(page, [['pyproject.toml', bytes(pyprojectText('rates'))], [REPO_LOCK, bytes(`${JSON.stringify(lock, null, 2)}\n`)]]);
  await dialog.getByTestId('source-add').click();
  const preview = dialog.getByTestId('source-preview');
  await expect(preview.getByTestId('source-difference')).toHaveText(['Python packages the workspace lacks: not-a-package 1.0.0.']);
  await expect(dialog.getByTestId('source-failed')).toHaveCount(0);
  await preview.getByTestId('source-add-anyway').click();

  const row = page.getByTestId('settings-section').locator('[data-testid="workspace-source"][data-source="rates"]');
  await expect(row).toContainText(FOLDER);
});
