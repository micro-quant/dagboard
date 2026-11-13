// The workspace kept in a repo on GitHub, on the release, in each browser and a new, empty
// context: Storage's Workspace storage keeps it in an empty repo of a fake GitHub (@microquant/monoserver/repo-fakes)
// with the user's own token, a save is a commit at the sync that follows it, and another context,
// with the same token, opens the repo and has the edit. The first sync with a repo just chosen
// stops to show what it adds to the repo and to the browser, and Continue applies it, for the
// first repo and for another one chosen after it. A commit from elsewhere that removes the
// dagboards, keeping the repo's pyproject.toml, stops Sync now before it deletes anything in the
// browser: Storage shows what it would delete, and Cancel keeps the dagboard, while Continue
// deletes it and Undo last sync brings it back, in the browser and in the repo, and Keep them
// writes it back to the repo, so the next sync has nothing to review. The monoserver's
// worker reaches GitHub, so the fake is a fake host, which the worker's requests reach in WebKit
// too. The fixtures check that no request leaves the origin.
import { FakeGitHub } from '@microquant/monoserver/repo-fakes';
import { expect, GIT_HOSTS, openSample, test, type FakeHosts } from './fixtures.ts';
import { chooseRepo, chooseStorage, keepInRepo, openSettings, PRICES, repoAnswer } from './helpers.ts';

const TOKEN = 'e2e-token-of-ada-for-the-workspace-repo';

// The fake GitHub as the fake host api.github.com
const fakeGitHub = (fakeHosts: FakeHosts, github: FakeGitHub) => fakeHosts(GIT_HOSTS, (url, request, sent) => repoAnswer(github, url, request, sent));

test('the workspace is kept in a GitHub repo with the user\'s token, a save is a commit, and another browser with the token has it', async ({ newContext, fakeHosts }) => {
  const github = new FakeGitHub();
  github.token = TOKEN;
  const repo = github.repo('ada/dagboards');
  const options = await fakeGitHub(fakeHosts, github);

  const page = await (await newContext(options)).newPage();
  await openSample(page, PRICES);
  await openSettings(page);
  // Kept in this browser alone, Storage warns that the browser can delete it, until the repo keeps it
  await expect(page.getByTestId('storage-browser-warning')).toContainText('To keep the workspace safe, choose a folder or a repo above.');
  await keepInRepo(page, 'ada/dagboards', TOKEN);
  await expect(page.getByTestId('storage-browser-warning')).toHaveCount(0);
  expect(github.paths(repo)).toEqual(expect.arrayContaining(['dagboards/Prices and indicators.dgb', 'pyproject.toml']));

  // A save is a commit at the sync that follows it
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
  // A new workspace's library is named from the repo, which the brick's file goes under
  await expect.poll(() => github.text(repo, 'ada_dagboards/times21.py'), { timeout: 30_000 }).toContain('return x * 21');
  expect(github.log(repo)[0]).toContain('brick "times21"');

  // Another browser, with the same token, opens the repo and has the edit
  const other = await (await newContext(options)).newPage();
  await other.goto('/dagboards');
  await openSettings(other, 'sidebar');
  await keepInRepo(other, 'ada/dagboards', TOKEN);
  await other.goto('/bricks/times21');
  await expect(other.getByText('return x * 21').first()).toBeVisible({ timeout: 30_000 });
  await other.goto('/dagboards');
  await expect(other.getByText('Prices and indicators').first()).toBeVisible();
});

test('the first sync with a repo just chosen shows what it adds to the repo and to the browser, and Continue applies it', async ({ newContext, fakeHosts }) => {
  const github = new FakeGitHub();
  github.token = TOKEN;
  const repo = github.repo('ada/dagboards');
  const options = await fakeGitHub(fakeHosts, github);
  const page = await (await newContext(options)).newPage();
  await openSample(page, PRICES);
  await openSettings(page);

  await chooseRepo(page, 'ada/dagboards', TOKEN);
  const review = page.getByTestId('storage-sync-review');
  await expect(review).toContainText('The first sync with github.com/ada/dagboards adds these to it from this browser:');
  await expect(review).toContainText('1 dagboard: Prices and indicators');
  await expect(review).toContainText('It deletes nothing.');
  await expect(review.getByRole('button', { name: 'Keep them' })).toHaveCount(0);
  await expect(page.getByTestId('storage-folder')).toContainText('Sync paused: review the first sync with github.com/ada/dagboards.');
  expect(github.paths(repo)).toEqual([]);
  await review.getByRole('button', { name: 'Continue' }).click();
  await expect(review).toHaveCount(0);
  await expect(page.getByTestId('storage-folder')).toContainText('Last synced');
  expect(github.paths(repo)).toEqual(expect.arrayContaining(['dagboards/Prices and indicators.dgb', 'pyproject.toml']));

  // Another repo, which has a data file this browser doesn't, stops its first sync the same way
  github.repo('ada/other', { ...Object.fromEntries(github.files(repo)), 'data/rates.csv': 'date,rate\n2026-11-02,1.08\n' });
  await chooseStorage(page, 'This browser');
  await page.getByRole('button', { name: 'Keep in this browser only' }).click();
  await chooseRepo(page, 'ada/other', TOKEN);
  await expect(review).toContainText('The first sync with github.com/ada/other adds these to this browser from it:');
  await expect(review).toContainText('1 data file: rates.csv');
  await review.getByRole('button', { name: 'Continue' }).click();
  await expect(review).toHaveCount(0);
  await expect(page.getByTestId('storage-folder')).toContainText('Last synced');
  // The later syncs ask nothing
  await page.getByTestId('storage-sync').click();
  await expect(page.getByTestId('storage-folder')).toContainText('Last synced');
  await expect(page.getByTestId('storage-folder')).not.toContainText("couldn't read or write");
  await expect(review).toHaveCount(0);
});

test('a sync that would delete the dagboards a commit removed stops and shows them, and Cancel keeps them', async ({ newContext, fakeHosts }) => {
  const github = new FakeGitHub();
  github.token = TOKEN;
  const repo = github.repo('ada/dagboards');
  const options = await fakeGitHub(fakeHosts, github);
  const page = await (await newContext(options)).newPage();
  await openSample(page, PRICES);
  await openSettings(page);
  await keepInRepo(page, 'ada/dagboards', TOKEN);

  // Another device removes the dagboards and their results, and leaves the rest
  const removed = github.paths(repo).filter((path) => /^(dagboards|\.dagboard\/snapshots)\//.test(path));
  expect(removed).toContain('dagboards/Prices and indicators.dgb');
  await github.commit(repo, 'Remove the dagboards', Object.fromEntries(removed.map((path) => [path, null])));
  await page.getByTestId('storage-sync').click();

  const review = page.getByTestId('storage-sync-review');
  await expect(review).toContainText('1 dagboard: Prices and indicators');
  await expect(page.getByTestId('storage-folder')).toContainText('Sync paused');
  await review.getByRole('button', { name: 'Cancel' }).click();
  await expect(review).toHaveCount(0);
  // Storage offers the review again, and so does the folder's notice beside the page
  await expect(page.getByRole('dialog', { name: 'Sync review' })).toContainText('Sync paused');
  await expect(page.getByRole('button', { name: 'Review sync' })).toHaveCount(2);

  await page.goto('/dagboards');
  await expect(page.getByText('Prices and indicators').first()).toBeVisible();
  expect(github.paths(repo)).not.toContain('dagboards/Prices and indicators.dgb');
});

test('Undo last sync brings back the dagboards a confirmed sync deleted, in the browser and in the repo', async ({ newContext, fakeHosts }) => {
  const github = new FakeGitHub();
  github.token = TOKEN;
  const repo = github.repo('ada/dagboards');
  const options = await fakeGitHub(fakeHosts, github);
  const page = await (await newContext(options)).newPage();
  await openSample(page, PRICES);
  await openSettings(page);
  await keepInRepo(page, 'ada/dagboards', TOKEN);
  const removed = github.paths(repo).filter((path) => /^(dagboards|\.dagboard\/snapshots)\//.test(path));
  await github.commit(repo, 'Remove the dagboards', Object.fromEntries(removed.map((path) => [path, null])));
  await page.getByTestId('storage-sync').click();
  const review = page.getByTestId('storage-sync-review');
  await review.getByRole('button', { name: 'Continue' }).click();
  await expect(review).toHaveCount(0);

  const undo = page.getByTestId('storage-sync-undo');
  await expect(undo).toContainText('1 dagboard: Prices and indicators');
  await page.getByTestId('storage-undo-sync').click();
  await expect(undo).toHaveCount(0);
  await expect(page.getByTestId('storage-undo-sync')).toHaveCount(0);
  // The undo's note goes as the undo starts, before its sync commits to the repo
  await expect.poll(() => github.paths(repo)).toContain('dagboards/Prices and indicators.dgb');

  await page.goto('/dagboards');
  await expect(page.getByText('Prices and indicators').first()).toBeVisible();
});

test('Keep them writes the dagboards a commit removed back to the repo, and the next sync has nothing to review', async ({ newContext, fakeHosts }) => {
  const github = new FakeGitHub();
  github.token = TOKEN;
  const repo = github.repo('ada/dagboards');
  const options = await fakeGitHub(fakeHosts, github);
  const page = await (await newContext(options)).newPage();
  await openSample(page, PRICES);
  await openSettings(page);
  await keepInRepo(page, 'ada/dagboards', TOKEN);
  const removed = github.paths(repo).filter((path) => /^(dagboards|\.dagboard\/snapshots)\//.test(path));
  await github.commit(repo, 'Remove the dagboards', Object.fromEntries(removed.map((path) => [path, null])));
  await page.getByTestId('storage-sync').click();
  const review = page.getByTestId('storage-sync-review');
  await expect(review).toContainText('1 dagboard: Prices and indicators');

  await review.getByRole('button', { name: 'Keep them' }).click();
  await expect(review).toHaveCount(0);
  await expect(page.getByTestId('storage-folder')).not.toContainText('Sync paused');
  await expect(page.getByTestId('storage-undo-sync')).toHaveCount(0);
  expect(github.paths(repo)).toEqual(expect.arrayContaining(removed));

  await page.getByTestId('storage-sync').click();
  await expect(page.getByTestId('storage-folder')).toContainText('Last synced');
  await expect(review).toHaveCount(0);
  await page.goto('/dagboards');
  await expect(page.getByText('Prices and indicators').first()).toBeVisible();
});
