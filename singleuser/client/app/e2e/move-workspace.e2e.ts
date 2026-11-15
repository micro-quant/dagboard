// The same workspace, moved from this browser to a folder on the device and then to a repo on a
// fake GitHub, in Chromium, whose windows can pick a folder. The workspace has a brick of its own
// and a dagboard on it, another dagboard on a git library's brick, whose commit its lock pins, a
// data file and a favourite, and its library has a name of its own, as one kept where others reach
// it must, so no place names it from the place's name. Each place holds the same files and the same lock as the browser's
// download, and the dagboards compute the same in each, and in another context that opens the
// repo, which has the same workspace.
// What's a place's own is left out of the comparison: the git history the app keeps in a folder on
// the device, in its `.git`, and what the download adds so that it stands alone: the lock's
// `backup`, and the libraries' code, the pack of the commits the lock pins with each commit's tree.
// The fixtures check that no request leaves the origin.
import { readFileSync } from 'node:fs';
import type { Page, TestInfo } from '@playwright/test';
import { unzipSync } from 'fflate';
import { FakeGitHub } from '@microquant/monoserver/repo-fakes';
import { expect, test } from './fixtures.ts';
import { chooseStorage, continueFirstSync, downloadWorkspace, keepInRepo, openSettings, restoreFromRepo, WORKSPACE_REPO } from './helpers.ts';
import { COMMIT, folderFiles, LOCK, offline, pinnedBackup, REPO, shoutingDagboard, TOKEN } from './pinned-library.ts';

// The name the app suggests for a new folder or repo
const NAME = 'dagboard.workspace';
const MOVED = `ada/${NAME}`;
// The workspace's own library, named before it's kept where others reach it, so that no place
// names it from its own name
const LIBRARY = 'words';
// The dagboard on the library's brick, beside Shouting, on the workspace's own
const PINNED = 'Shouting from rates';
const DATA = 'data/words.csv';
// What a download adds so that it stands alone: the libraries' code
const PINNED_PACK = '.dagboard/git/pinned.pack';

/** The files, by path in order, as text, with the lock as its JSON, so a difference names its file. */
type Held = Record<string, unknown>;

function held(files: Iterable<[string, Uint8Array]>): Held {
  const sorted = [...files].sort(([a], [b]) => (a < b ? -1 : 1));
  return Object.fromEntries(sorted.map(([path, bytes]) => {
    const text = new TextDecoder().decode(bytes);
    return [path, path === LOCK ? JSON.parse(text) : text];
  }));
}

/** The workspace the page's download holds, without what the download adds to stand alone. */
async function downloaded(page: Page, testInfo: TestInfo, name: string): Promise<Held> {
  await page.goto('/dagboards');
  const zip = testInfo.outputPath(`${name}.zip`);
  await (await downloadWorkspace(page)).saveAs(zip);
  const files = unzipSync(readFileSync(zip));
  expect(Object.keys(files)).toContain(PINNED_PACK);
  delete files[PINNED_PACK];
  const { backup, commits, ...lock } = JSON.parse(new TextDecoder().decode(files[LOCK]));
  expect(backup).toBe(true);
  const pins = (commits as { tree?: string }[]).map(({ tree, ...pin }) => {
    expect(tree).toMatch(/^[0-9a-f]{40}$/);
    return pin;
  });
  return { ...held(Object.entries(files)), [LOCK]: { ...lock, commits: pins } };
}

/** Opens the dagboard, gives Words a text, and waits for Shout to shout it. */
async function shouts(page: Page, dagboard: string): Promise<void> {
  await page.goto(`/dagboards/${encodeURIComponent(dagboard)}`);
  const words = page.getByRole('textbox', { name: 'Words' });
  await words.fill('again');
  await words.press('Enter');
  await expect(page.locator('[data-tour^="viz-widget-"]').filter({ hasText: 'Shout' })).toContainText('AGAIN!');
}

// More than 2 minutes in Chromium, so the daily run alone has it
test('in Chromium, the same workspace moves from this browser to a folder and then to a GitHub repo unchanged, and computes the same in each', { tag: '@daily' }, async ({ newContext, fakeHosts, browserName }, testInfo) => {
  test.skip(browserName !== 'chromium', "Only Chromium's windows can pick a folder");
  // Python starts in three contexts
  test.slow();

  // The workspace: its brick and Shouting, built in the app, and a copy of Shouting on the
  // library's brick, which pins its commit
  const first = await offline(newContext, fakeHosts);
  await shoutingDagboard(first.page);
  await first.page.goto('/dagboards');
  const exported = testInfo.outputPath('built.zip');
  await (await downloadWorkspace(first.page)).saveAs(exported);
  const { backup, library } = await pinnedBackup(new Uint8Array(readFileSync(exported)), { copy: PINNED });

  // comes into another context's browser with a data file, from a repo, and is kept in this
  // browser alone, where its library gets a name of its own and a dagboard becomes a favourite
  const kept = new FakeGitHub();
  kept.token = TOKEN;
  const moved = kept.repo(MOVED);
  const second = await offline(newContext, fakeHosts, kept, library, { folder: NAME, repos: [WORKSPACE_REPO, MOVED] });
  const page = second.page;
  await restoreFromRepo(page, kept, { ...unzipSync(backup), [DATA]: new TextEncoder().encode('words\nagain\n') }, TOKEN);
  await openSettings(page, 'sidebar');
  await chooseStorage(page, 'This browser');
  await page.getByRole('button', { name: 'Keep in this browser only' }).click();
  await expect(page.getByTestId('storage-choice')).toHaveValue('This browser');
  await page.getByTestId('storage-advanced').click();
  const named = page.getByTestId('workspace-library');
  await named.fill(LIBRARY);
  await named.press('Enter');
  await expect(named).toHaveValue(LIBRARY);
  await page.keyboard.press('Escape');
  await page.goto(`/dagboards/${encodeURIComponent(PINNED)}`);
  const toolbar = page.locator('[data-tour="dagboard-toolbar"]');
  await toolbar.getByRole('button', { name: 'Add to favorites', exact: true }).click();
  await expect(toolbar.getByRole('button', { name: 'Remove from favorites', exact: true })).toHaveAttribute('data-favorite');
  await shouts(page, 'Shouting');
  await shouts(page, PINNED);

  // What the browser holds: each kind of thing, with the lock's pin of the library's commit
  const browser = await downloaded(page, testInfo, 'browser');
  expect(Object.keys(browser)).toEqual(expect.arrayContaining([
    LOCK, 'README.md', 'pyproject.toml', 'dagboards/Shouting.dgb', `dagboards/${PINNED}.dgb`, `${LIBRARY}/shout.py`, DATA,
  ]));
  expect((browser[LOCK] as { commits: unknown[] }).commits).toEqual([{ repo: REPO, commit: COMMIT, library: 'rates' }]);
  expect(browser[`dagboards/${PINNED}.dgb`]).toContain('"rates/fx.shout"');
  // Nothing in it names a place it's kept in
  expect(JSON.stringify(browser)).not.toContain(NAME);

  // Kept in a folder on the device, which holds the same, but for its git history
  await openSettings(page, 'sidebar');
  await chooseStorage(page, 'Folder on this device');
  await page.getByRole('button', { name: 'Choose folder' }).click();
  await expect(page.getByTestId('storage-location')).toHaveText(NAME);
  await continueFirstSync(page);
  await expect(page.getByTestId('storage-folder')).toContainText('Last synced');
  await page.keyboard.press('Escape');
  const inFolder = (await folderFiles(page, NAME)).filter(([path]) => !path.startsWith('.git/'));
  expect(held(inFolder.map(([path, bytes]) => [path, new Uint8Array(bytes)]))).toEqual(browser);
  await shouts(page, 'Shouting');
  await shouts(page, PINNED);

  // Then in a repo on GitHub, which holds the same. Settings is in the sidebar of the dagboards'
  // list, as a dagboard's page has the rail in its place
  await page.goto('/dagboards');
  await openSettings(page, 'sidebar');
  await keepInRepo(page, MOVED, TOKEN);
  await page.keyboard.press('Escape');
  expect(held(kept.files(moved))).toEqual(browser);
  expect(await downloaded(page, testInfo, 'kept')).toEqual(browser);

  // Another context opens the repo, and has the same workspace, whose dagboards compute the same
  // with the library's code fetched from its repo
  const third = await offline(newContext, fakeHosts, kept, library, { repos: [MOVED] });
  const other = third.page;
  await other.goto('/dagboards');
  await openSettings(other, 'sidebar');
  await keepInRepo(other, MOVED, TOKEN);
  await other.keyboard.press('Escape');
  await shouts(other, 'Shouting');
  await shouts(other, PINNED);
  await expect(other.locator('[data-tour="dagboard-toolbar"]').getByRole('button', { name: 'Remove from favorites', exact: true })).toBeVisible();
  expect(await downloaded(other, testInfo, 'other')).toEqual(browser);
  expect(held(kept.files(moved))).toEqual(browser);
  expect(third.fetched.length).toBeGreaterThan(0);
  expect([...first.asked, ...second.asked, ...third.asked]).toEqual([]);
});
