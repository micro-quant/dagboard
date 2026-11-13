// The workspace's release of the managed Python environment, on the release, which holds a
// fake earlier one beside its own (global-setup.ts): a new workspace kept in a repo whose lock pins
// the earlier one runs its Logic Bricks on it, Settings' Environments offers the update to the app's
// release, whose check recomputes the dagboards on it and compares them, and the lock moves only
// once the user updates, after which the bricks run on the app's release.
import { readFileSync } from 'node:fs';
import { FakeGitHub } from '@microquant/monoserver/repo-fakes';
import type { Page } from '@playwright/test';
import { strToU8, unzipSync } from 'fflate';
import { computed, EARLIER_FOLDER, EARLIER_RELEASE, expect, GIT_HOSTS, openSample, test } from './fixtures.ts';
import { downloadWorkspace, openSettings, PRICES, REPO_LOCK, repoAnswer, restoreFromRepo, WORKSPACE_REPO } from './helpers.ts';

/** The token of the fake GitHub that holds the repo the workspace is kept in. */
const TOKEN = 'e2e-token-of-ada-for-the-workspace-repo';

/** The storage quota the second context's origin gets in Chromium: room for both releases, and less than a profile on a disk has. */
const QUOTA = 2 ** 31;

/**
 * Gives the page's `origin` the storage quota of a browser profile kept on a disk, in Chromium. A
 * context of Playwright's keeps its storage in memory, where Chromium allows each origin a random
 * share of the machine's memory: as little as about 430 MB on a machine of 8 GB. The caches here
 * hold two releases of the Python environment, the earlier one and, once checked, the app's, which
 * can fill that share, and IndexedDB then refuses the update's write. The quota lasts as long as the
 * DevTools session that sets it, which is the page's.
 */
async function quotaOnDisk(page: Page, origin: string, browserName: string): Promise<void> {
  if (browserName === 'chromium') {
    await (await page.context().newCDPSession(page)).send('Storage.overrideQuotaForOrigin', { origin, quotaSize: QUOTA });
  }
}

test('a workspace pinned to an earlier release runs it, and takes the update once the user confirms', async ({ page, newContext, fakeHosts, baseURL, browserName }) => {
  test.slow();
  await openSample(page, PRICES);
  await page.goto('/dagboards');
  const files = unzipSync(readFileSync(await (await downloadWorkspace(page)).path()));
  // The workspace pinned the app's release once it had a dagboard
  const lock = JSON.parse(new TextDecoder().decode(files[REPO_LOCK])) as { environment?: string };
  expect(lock.environment).toMatch(/^py-\d{4}\.\d{2}/);
  const current = lock.environment!;
  files[REPO_LOCK] = strToU8(JSON.stringify({ ...lock, environment: EARLIER_RELEASE }));

  // Kept in a repo whose lock pins the earlier release, a new context's workspace runs it
  const kept = new FakeGitHub();
  kept.token = TOKEN;
  const other = await (await newContext(await fakeHosts(GIT_HOSTS, (url, request, sent) => {
    if (url.href.startsWith(`${GIT_HOSTS[0]}/repos/${WORKSPACE_REPO}`)) return repoAnswer(kept, url, request, sent);
    return { status: 503, headers: { 'access-control-allow-origin': '*' }, body: 'GitHub is out of reach' };
  }))).newPage();
  await quotaOnDisk(other, new URL(baseURL!).origin, browserName);
  const fetched: string[] = [];
  other.on('request', (request) => fetched.push(new URL(request.url()).pathname));
  await restoreFromRepo(other, kept, files, TOKEN);
  await other.goto('/dagboards/Prices%20and%20indicators');
  await computed(other);
  expect(fetched.filter((path) => path.includes(`/${EARLIER_FOLDER}`))).not.toEqual([]);

  const openEnvironment = async () => {
    await openSettings(other);
    await other.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: /^Environments/ }).click();
    return other.getByTestId('workspace-environment');
  };
  let card = await openEnvironment();
  await expect(card.getByTestId('environment-release')).toHaveText(EARLIER_RELEASE);
  await expect(card.getByTestId('environment-update')).toContainText(`Environment update available: ${current}.`);

  // The check recomputes the dagboard on the app's release, and Cancel leaves the lock
  const check = async () => {
    await card.getByTestId('environment-check').click();
    const dialog = other.getByRole('dialog', { name: `Update the Python environment to ${current}` });
    await expect(dialog.getByTestId('environment-checked')).toBeVisible({ timeout: 180_000 });
    return dialog;
  };
  let dialog = await check();
  const checked = dialog.getByTestId('environment-dagboard');
  await expect(checked).toHaveCount(1);
  await expect(checked).toContainText('Prices and indicators');
  await expect(checked).toHaveAttribute('data-outcome', /^(same|differs)$/);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(card.getByTestId('environment-release')).toHaveText(EARLIER_RELEASE);

  // Update moves the lock, and the bricks then run on the app's release
  dialog = await check();
  await dialog.getByRole('button', { name: `Update to ${current}` }).click();
  // The dialog closes once the update is saved, and shows why otherwise
  await expect(dialog).toHaveCount(0);
  await expect(card.getByTestId('environment-release')).toHaveText(current);
  await expect(card.getByTestId('environment-check')).toHaveCount(0);
  await other.keyboard.press('Escape');

  fetched.length = 0;
  await other.reload();
  await computed(other);
  const pyodide = fetched.filter((path) => /\/pyodide\/[0-9a-f]{16}\//.test(path));
  expect(pyodide).not.toEqual([]);
  expect(pyodide.filter((path) => path.includes(`/${EARLIER_FOLDER}`))).toEqual([]);
  card = await openEnvironment();
  await expect(card.getByTestId('environment-release')).toHaveText(current);
});
