// A git library's commit that a dagboard pins, in the workspace's folder, in Chromium, whose
// windows can pick a folder. Until the app's picker offers a git library's bricks in another
// source's dagboard, the pin is made as the monoserver makes it, in Node: a dagboard built
// in the app with a brick of the workspace, exported, moves onto the same brick in a repo on a fake
// GitHub, which pins its commit, and the workspace comes back with it in another context, from a
// repo of its own fake GitHub that holds that backup's files.
// Kept in a folder, the workspace carries only the commit's pin there, in its lock, and no library's
// code. Another context, whose GitHub answers only the library's repo, keeps its workspace in a
// copy of that folder, fetches the commit from that repo, and computes the dagboard with its code.
// The fixtures check that no request leaves the origin.
import { readFileSync } from 'node:fs';
import { unzipSync } from 'fflate';
import { FakeGitHub } from '@microquant/monoserver/repo-fakes';
import { expect, test } from './fixtures.ts';
import { chooseStorage, continueFirstSync, downloadWorkspace, openSettings, restoreFromRepo } from './helpers.ts';
import { COMMIT, FOLDER, folderFiles, LOCK, offline, pinnedBackup, REPO, shoutingDagboard, TOKEN, writeToFolder } from './pinned-library.ts';

const PINNED = `${REPO}@${COMMIT}/fx.shout`;

test("in Chromium, a dagboard's pinned commit goes with the workspace's folder as its lock's pin, and computes in another context that fetches it from its repo", async ({ newContext, fakeHosts, browserName }, testInfo) => {
  test.skip(browserName !== 'chromium', "Only Chromium's windows can pick a folder");
  const first = await offline(newContext, fakeHosts);
  let page = first.page;

  // The workspace's brick, and a new dagboard of an input, the brick, and a chart of its answer
  await shoutingDagboard(page);

  // Exported, moved onto the repo's brick, which pins its commit, and restored
  await page.goto('/dagboards');
  const download = testInfo.outputPath('workspace.zip');
  await (await downloadWorkspace(page)).saveAs(download);
  const { backup, library } = await pinnedBackup(new Uint8Array(readFileSync(download)));
  // in another context, whose GitHub answers nothing but the repo that holds the backup's files
  const kept = new FakeGitHub();
  kept.token = TOKEN;
  const restored = await offline(newContext, fakeHosts, kept);
  page = restored.page;
  await restoreFromRepo(page, kept, unzipSync(backup), TOKEN);

  // Kept in a folder, whose lock pins the commit, and which carries no library's code
  await openSettings(page, 'sidebar');
  await chooseStorage(page, 'Folder on this device');
  await page.getByRole('button', { name: 'Choose folder' }).click();
  await expect(page.getByTestId('storage-location')).toHaveText(FOLDER);
  await continueFirstSync(page);
  await expect(page.getByTestId('storage-folder')).toContainText('Last synced');
  const files = await folderFiles(page);
  const file = (path: string) => new TextDecoder().decode(new Uint8Array(files.find(([name]) => name === path)![1]));
  expect(files.map(([path]) => path)).toContain('dagboards/Shouting.dgb');
  expect(files.map(([path]) => path).filter((path) => path.startsWith('.dagboard/git/'))).toEqual([]);
  // Its dagboard names the brick by its library, which the lock gives the commit
  expect(file('dagboards/Shouting.dgb')).toContain('"rates/fx.shout"');
  expect(file('dagboards/Shouting.dgb')).not.toContain(PINNED);
  expect(JSON.parse(file(LOCK)).commits).toEqual([{ repo: REPO, commit: COMMIT, library: 'rates' }]);

  // Another context, whose GitHub answers only the library's repo, keeps its workspace in a copy of the folder
  const second = await offline(newContext, fakeHosts, undefined, library);
  const other = second.page;
  await other.goto('/dagboards');
  await writeToFolder(other, files);
  await openSettings(other, 'sidebar');
  await chooseStorage(other, 'Folder on this device');
  await other.getByRole('button', { name: 'Choose folder' }).click();
  await continueFirstSync(other);
  await expect(other.getByTestId('storage-folder')).toContainText('Last synced');
  await other.keyboard.press('Escape');

  // The dagboard computes there with the commit's code, fetched from the library's repo at that commit
  await other.goto('/dagboards/Shouting');
  const words = other.getByRole('textbox', { name: 'Words' });
  await words.fill('again');
  await words.press('Enter');
  await expect(other.locator('[data-tour^="viz-widget-"]').filter({ hasText: 'Shout' })).toContainText('AGAIN!');
  expect(first.asked).toEqual([]);
  expect(restored.asked).toEqual([]);
  expect(second.asked).toEqual([]);
  expect(second.fetched.length).toBeGreaterThan(0);
});
