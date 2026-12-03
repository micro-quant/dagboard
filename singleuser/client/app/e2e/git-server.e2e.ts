// The workspace kept in a repo on a git server on the device, on the release, in each
// browser and a new, empty context: git's own http-backend on 127.0.0.1 (git-server.ts), which
// allows the app's origin. Storage's Workspace storage keeps the workspace in an empty repo there,
// with the server's token, and another context, with the same token, opens the repo and has it.
// Only the monoserver's worker reaches the server, under its own policy: the page's names no such
// server, so the page's own call to it is refused before it's sent (pageReaches).
// A repo there is added as a source too, from Add a source, and opens again from the workspace's
// git objects after a reload.
import { DEFAULT_RELAY_PORT } from '@microquant/contracts/mcp-relay';
import { pyprojectText } from '@microquant/contracts/repo-layout';
import type { Page } from '@playwright/test';
import { expect, openSample, test } from './fixtures.ts';
import { chooseSourcePlace, chooseStorage, continueFirstSync, opened, openSettings, openSourceRow, PRICES } from './helpers.ts';

const REPO = 'ada/dagboards.git';

/**
 * Whether the page's own call reaches the server at `origin` on 127.0.0.1 in `browserName`. The
 * page's policy names the local AI relay as ws://127.0.0.1:8787, and CSP Level 3 lets a ws: source
 * match http: and https: URLs of its host and port too. WebKit applies that rule, so its page
 * reaches a server on the relay's port, 8787, and no other; Chromium and Firefox refuse the call.
 * The test's server is on a free port, so every browser refuses it, unless that port is 8787.
 */
const pageReaches = (browserName: string, origin: string) => browserName === 'webkit' && Number(new URL(origin).port) === DEFAULT_RELAY_PORT;

// Keeps the workspace in the repo at `url` from Storage's Workspace storage, with the server's token, and continues its first sync
async function keepOnServer(page: Page, url: string, token: string): Promise<void> {
  await chooseStorage(page, 'Git server on this device');
  const chooser = page.getByTestId('repo-chooser');
  await chooser.getByTestId('repo-url').fill(url);
  await chooser.getByTestId('host-token').fill(token);
  await chooser.getByRole('button', { name: 'Use this repo' }).click();
  await expect(page.getByTestId('storage-choice')).toHaveValue('Git server on this device');
  await expect(page.getByTestId('storage-location')).toHaveText(`${url}, branch main`);
  await continueFirstSync(page);
  await expect(page.getByTestId('storage-folder')).toContainText('Last synced');
}

test("the workspace is kept in a repo on a git server on the device, which only the monoserver's worker reaches, and another browser opens it", async ({ newContext, localGitServer: git, browserName }) => {
  const url = git.repo(REPO);
  const page = await (await newContext()).newPage();
  await openSample(page, PRICES);

  // The page's own policy doesn't name the server
  const called = await page.evaluate((origin) => fetch(`${origin}/probe`).then(() => 'reached', () => 'refused'), git.origin);
  expect(called).toBe(pageReaches(browserName, git.origin) ? 'reached' : 'refused');

  await openSettings(page);
  await keepOnServer(page, url, git.token!);
  expect(git.paths(REPO)).toEqual(expect.arrayContaining(['dagboards/Prices and indicators.dgb', 'pyproject.toml']));
  expect(git.log(REPO)).toHaveLength(1);
  if (!pageReaches(browserName, git.origin)) {
    expect(git.requests.filter((request) => request.includes('/probe'))).toEqual([]);
  }

  // Another browser, with the same token, opens the repo and has the dagboard
  const other = await (await newContext()).newPage();
  await other.goto('/dagboards');
  await openSettings(other, 'sidebar');
  await keepOnServer(other, url, git.token!);
  await other.goto('/dagboards');
  await expect(other.getByText('Prices and indicators').first()).toBeVisible();
});

// Opens Settings' Sources from the sidebar
async function openSources(page: Page): Promise<void> {
  await page.getByTestId('sidebar').getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: /^Sources/ }).click();
}

test('a repo on a git server on the device is added as a source, read-only and untrusted, and opens again with no request after a reload', async ({ page, localGitServer: git }) => {
  const url = git.repo('ada/rates.git');
  git.commit('ada/rates.git', { 'pyproject.toml': pyprojectText('rates'), 'rates/fx.py': 'def handle(x: float) -> float:\n    return x * 2\n' }, 'Add fx');
  await page.goto('/dagboards');
  await openSources(page);

  await page.getByTestId('add-workspace-source').click();
  const adding = await opened(page.getByRole('dialog', { name: 'Add a source' }));
  await chooseSourcePlace(page, 'Git server on this device');
  await adding.getByTestId('source-repo').fill(url);
  await adding.getByTestId('host-token').fill(git.token!);
  await adding.getByTestId('source-add').click();
  await expect(adding).toHaveCount(0);
  const added = page.locator('[data-testid="workspace-source"][data-source="rates"]');
  await expect(added).toContainText(`${url} at main`);
  await expect(added.getByTestId('source-access')).toHaveAttribute('aria-label', 'Read-only');
  await openSourceRow(added);
  await expect(added.getByTestId('source-untrusted')).toBeVisible();
  expect(git.requests.filter((request) => request.startsWith('POST /ada/rates.git/git-upload-pack'))).toHaveLength(1);

  // The workspace's git objects keep its commit, so it opens with no request
  git.requests.length = 0;
  await page.reload();
  await openSources(page);
  await expect(added).toContainText(`${url} at main`);
  await expect(added.getByTestId('source-error')).toHaveCount(0);
  expect(git.requests).toEqual([]);
});
