// The toolbar's Share, in Chromium, whose windows can keep the workspace in a folder (here
// in the origin's private file system, through the folder picker's stand-in): a sample only in the
// browser gets "Make it shareable", which keeps the workspace in a folder, whose link names the
// folder once the sharer says it's shared. Once the user's own git commits the folder and pushes
// it to a remote on GitHub, its link pins the commit; and a change the commit doesn't hold is
// named, with the commands that commit and push it, and the last pushed version's link.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { openLink } from '@microquant/contracts/bundles';
import type { Page } from '@playwright/test';
import { expect, openSample, test } from './fixtures.ts';

const PRICES = 'prices-and-indicators';
const TITLE = 'Prices and indicators';
const FOLDER = 'shared';
const REPO = { host: 'github.com' as const, path: 'ada/dagboards' };
// The file in a folder's .git that says the app keeps the repo's history
const HISTORY_MARKER = 'dagboard';

// git as a user runs it, with none of the machine's own config
const ENV = {
  ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0',
  GIT_AUTHOR_NAME: 'Ada', GIT_AUTHOR_EMAIL: 'ada@example.com', GIT_COMMITTER_NAME: 'Ada', GIT_COMMITTER_EMAIL: 'ada@example.com',
};
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'init.defaultBranch=main', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
    cwd, env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });

/** The files of the picker's folder, by path, with their bytes. */
function folderFiles(page: Page): Promise<[string, number[]][]> {
  return page.evaluate(async (name) => {
    type Folder = FileSystemDirectoryHandle & { entries(): AsyncIterable<[string, FileSystemDirectoryHandle | FileSystemFileHandle]> };
    const files: [string, number[]][] = [];
    const list = async (folder: Folder, prefix: string) => {
      for await (const [entry, handle] of folder.entries()) {
        if (handle.kind === 'directory') await list(handle as Folder, `${prefix}${entry}/`);
        else files.push([`${prefix}${entry}`, Array.from(new Uint8Array(await (await (handle as FileSystemFileHandle).getFile()).arrayBuffer()))]);
      }
    };
    await list((await (await navigator.storage.getDirectory()).getDirectoryHandle(name)) as Folder, '');
    return files;
  }, FOLDER);
}

/** Writes the files, by path, into the picker's folder, making the folders on the way. */
function writeToFolder(page: Page, files: [string, number[]][]): Promise<void> {
  return page.evaluate(
    async ([name, files]) => {
      const top = await (await navigator.storage.getDirectory()).getDirectoryHandle(name);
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

// The files under `dir`, by their paths from it
function filesUnder(dir: string, prefix = ''): [string, number[]][] {
  return readdirSync(join(dir, prefix), { withFileTypes: true }).flatMap((entry) => {
    const path = `${prefix}${entry.name}`;
    return entry.isDirectory() ? filesUnder(dir, `${path}/`) : [[path, Array.from(readFileSync(join(dir, path)))] as [string, number[]]];
  });
}

test('in Chromium, Share makes a dagboard shareable in a folder, and pins its link to the commit the folder pushed', async ({ context, page, browserName }) => {
  test.skip(browserName !== 'chromium', "Only Chromium's windows can pick a folder");
  await context.addInitScript((name) => {
    Object.assign(window, {
      showDirectoryPicker: async () => (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true }),
    });
  }, FOLDER);
  await openSample(page, PRICES);
  const openShare = async () => {
    await page.locator('[data-tour="dagboard-toolbar-share"]').click();
    const dialog = page.getByRole('dialog', { name: `Share ${TITLE}` });
    await expect(dialog.getByTestId('share-checking')).toHaveCount(0);
    return dialog;
  };

  // Only in the browser, until it's kept in a folder
  let dialog = await openShare();
  await expect(dialog).toContainText(`${TITLE} is only in this browser.`);
  await dialog.getByRole('button', { name: 'Keep in a folder' }).click();
  // Its first sync shows what it adds to the folder, and goes on once the user continues
  const review = dialog.getByTestId('storage-sync-review');
  await expect(review).toContainText(`The first sync with ${FOLDER} adds these to it from this browser:`);
  await review.getByRole('button', { name: 'Continue' }).click();
  await expect(dialog).toContainText(`${FOLDER}Its link opens it for people who have this folder too`);
  const link = dialog.getByTestId('share-link');
  await expect(link).toHaveCount(0);
  await dialog.getByLabel('They have this folder, shared or synced').check();
  await expect(link).toHaveValue(openLink({ source: { kind: 'folder', folder: FOLDER }, dagboard: TITLE }));
  await page.keyboard.press('Escape');

  // The user's git commits the folder, and pushes it to a bare repo standing in for GitHub's
  const root = mkdtempSync(join(tmpdir(), 'app-share-'));
  try {
    const tree = join(root, 'tree');
    const origin = join(root, 'origin.git');
    git(root, 'init', '--quiet', '--bare', origin);
    // The user's own repo, without the history the app keeps in the folder's .git
    for (const [path, bytes] of (await folderFiles(page)).filter(([path]) => !path.startsWith('.git/'))) {
      mkdirSync(dirname(join(tree, path)), { recursive: true });
      writeFileSync(join(tree, path), new Uint8Array(bytes));
    }
    git(tree, 'init', '--quiet', '--template=');
    git(tree, 'remote', 'add', 'origin', `https://${REPO.host}/${REPO.path}.git`);
    git(tree, 'config', 'remote.origin.pushurl', origin);
    git(tree, 'add', '--all');
    git(tree, 'commit', '--quiet', '-m', 'Share my dagboards');
    git(tree, 'push', '--quiet', '-u', 'origin', 'main');
    const commit = git(tree, 'rev-parse', 'HEAD').trim();
    // The user's .git takes the place of the app's: its files go over the app's, and the app's
    // marker, which would keep the repo the app's, goes last. The folder's changes schedule the
    // app's syncs meanwhile, and none may commit into the user's repo. A sync makes the app's repo
    // again in a folder with no .git, and takes a .git with no config yet for its own, so the folder
    // never has either. Until the marker goes, a sync finds the app's repo at a commit of the
    // folder's files as they are, as the user's commit is, and commits nothing.
    await writeToFolder(page, filesUnder(join(tree, '.git')).map(([path, bytes]) => [`.git/${path}`, bytes]));
    await page.evaluate(async ([name, marker]) => {
      await (await (await (await navigator.storage.getDirectory()).getDirectoryHandle(name)).getDirectoryHandle('.git')).removeEntry(marker);
    }, [FOLDER, HISTORY_MARKER] as const);

    dialog = await openShare();
    await expect(dialog).toContainText(`Pinned to commit ${commit.slice(0, 7)}, so everyone sees the same version.`);
    await expect(link).toHaveValue(openLink({ source: { kind: 'git', repo: REPO, ref: commit }, dagboard: TITLE }));
    await dialog.getByRole('switch', { name: 'Always the latest on main' }).click();
    await expect(link).toHaveValue(openLink({ source: { kind: 'git', repo: REPO, ref: 'main' }, dagboard: TITLE }));
    await page.keyboard.press('Escape');

    // A change made in the folder, which the check's sync brings in, and HEAD's commit doesn't hold
    await page.evaluate(async ([name, path]) => {
      let folder = await (await navigator.storage.getDirectory()).getDirectoryHandle(name);
      const parts = path.split('/');
      for (const part of parts.slice(0, -1)) folder = await folder.getDirectoryHandle(part);
      const file = await folder.getFileHandle(parts.at(-1)!);
      const text = await (await file.getFile()).text();
      const writable = await file.createWritable();
      await writable.write(text.replace('Made-up daily prices', 'Prices edited in the folder'));
      await writable.close();
    }, [FOLDER, `dagboards/${TITLE}.dgb`] as const);

    dialog = await openShare();
    await expect(dialog.getByTestId('share-uncommitted')).toHaveText(`dagboards/${TITLE}.dgb`);
    await expect(dialog.getByTestId('share-commands')).toHaveText(`git add .\ngit commit -m "Update ${TITLE}"\ngit push`);
    await expect(link).toHaveCount(0);
    await dialog.getByLabel('Share the last pushed version').check();
    await expect(link).toHaveValue(openLink({ source: { kind: 'git', repo: REPO, ref: commit }, dagboard: TITLE }));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
