// A workspace shared as a repo on the release, each in its own browser and a new, empty
// context: the workspace shared as a repo on a fake GitHub, which a link opens in another context,
// where it runs in its sandbox, and keeps with the commit trusted, and which updates to the
// repo's next commit once its diff is reviewed and trusted, the repo added as a source,
// whose dagboard's copy in the workspace pins the repo's brick to its commit and, restored
// from the workspace's backup, computes in another context with GitHub out of reach, and
// whose brick opens read-only there, and, edited there, is a commit of the user's own that
// the copy pins and a backup carries, as does a GitHub repo the workspace is kept in, that
// the user publishes to a branch of a repo of theirs, and that moves to the repo's next tag,
// unmerged, whose pinned bricks move to the repo's next tag and update to one version from
// edit mode's banner, across the workspace's dagboards that use the repo, a repo's widget as its readable files, drawn in its sandbox and installed once trusted,
// the samples its index lists, in a row with its name on the home, which open read-only,
// one of its dagboards listed in Settings' Sources and used, a copy in the workspace, whose
// second library the user vets before it computes, the repo removed once Settings named
// the copy that pins it, which keeps its version and computes, and the workspace pushed to the fake
// GitHub from Share via git, with a token kept as the AI key is, which opens from its link too.
// The fixtures check that no request leaves the origin.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openLink } from '@microquant/contracts/bundles';
import { singleUserBrickIds, writeDgb } from '@microquant/contracts/dgb';
import { pyprojectText } from '@microquant/contracts/repo-layout';
import type { IncomingMessage } from 'node:http';
import type { BrowserContext, BrowserContextOptions, Page, TestInfo } from '@playwright/test';
import { FakeGitHub } from '@microquant/monoserver/repo-fakes';
import { unzipSync } from 'fflate';
import { computed, expect, GIT_HOSTS, openSample, test, widgets, type FakeAnswer, type FakeHosts } from './fixtures.ts';
import { WIDGETS_SETTINGS_KEY } from '../src/flags.ts';
import { chooseSourcePlace, device, downloadWorkspace, encoded, goToOpenLink, inIndexedDb, keepInRepo, opened, openSettings, openShareViaGit, openSourceRow, PANEL, PRICES, REPO_LOCK, repoAnswer, restoreFromRepo, sharedRepo, showView } from './helpers.ts';

// GitHub, for ada/dagboards, whose main branch is at its last commit, and holds that commit's
// files, by path, as its REST API and raw files answer any origin's requests, with `tags`, newest
// first. A test pushes a commit by adding it to `commits`, and tags one by adding it to `tags`, and
// the app's push adds its own through git's blobs, trees, commits and refs, which take only
// TOKEN, and refuse a ref that isn't a fast-forward. Its trees are named as git names them, and its
// other branches are those the app's pushes make. A second repo, `library`, read-only, is
// another library that ada/dagboards' dagboards may pin a commit of.
interface FakeCommit {
  sha: string;
  message: string;
  files: Map<string, Uint8Array>;
}
const COMMIT = 'e2e0'.repeat(10);
const NEXT = 'e2e1'.repeat(10);
const LATER = 'e2e3'.repeat(10);
/** The commit of ada/prices, a second library, which a dagboard of ada/dagboards pins. */
const LIBRARY = 'e2e4'.repeat(10);
/** The token the fake GitHub takes for a push. */
const TOKEN = 'e2e-token-of-ada-0123456789';
/** The API of the repo the workspace is kept in, on a fake GitHub of the monoserver's. */
const KEPT_API = `${GIT_HOSTS[0]}/repos/ada/workspace`;
/** The folder of the git objects that an earlier release kept of the user's own commits in the repo the workspace is kept in, which refs keep now. */
const GIT_FOLDER = '.dagboard/git/';
/** The refs of the user's own commits that the workspace's dagboards pin, in the repo it's kept in, beside its branch main. */
const FORK_REFS = 'refs/dagboard/forks/main/';
/** The branch the user's commits on the Prices dagboard's brick are published to. */
const BRANCH = 'workspace-prices-and-indicators';
// The SHA-1 git names a blob by
const blobSha = (bytes: Uint8Array) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
// The SHA-1 git names the tree of these files by, with a tree for each folder
function treeSha(files: ReadonlyMap<string, Uint8Array>): string {
  const entries = new Map<string, { mode: string; sha: string }>();
  const folders = new Map<string, Map<string, Uint8Array>>();
  for (const [path, bytes] of files) {
    const [name, ...rest] = path.split('/') as [string, ...string[]];
    if (rest.length === 0) entries.set(name, { mode: '100644', sha: blobSha(bytes) });
    else folders.set(name, (folders.get(name) ?? new Map()).set(rest.join('/'), bytes));
  }
  folders.forEach((inner, name) => entries.set(name, { mode: '40000', sha: treeSha(inner) }));
  const key = (name: string, mode: string) => Buffer.from(mode === '40000' ? `${name}/` : name);
  const sorted = [...entries].sort(([a, x], [b, y]) => Buffer.compare(key(a, x.mode), key(b, y.mode)));
  const bytes = Buffer.concat(sorted.flatMap(([name, { mode, sha }]) => [Buffer.from(`${mode} ${name}\0`), Buffer.from(sha, 'hex')]));
  return createHash('sha1').update(`tree ${bytes.length}\0`).update(bytes).digest('hex');
}
/**
 * Fakes GitHub for the context, and resolves with the requests that wrote to it, as `<method> <path>`,
 * the branches the app's pushes made, by name, and its commits and tags, which a test adds to. With
 * `kept`, ada/workspace is that fake's repo, which the workspace can be kept in, and with
 * `library`, a second repo, by its path, at its commits.
 */
async function fakeGithub(
  fakeHosts: FakeHosts, commits: FakeCommit[], tags: { name: string; commit: string }[] = [], kept?: FakeGitHub,
  library?: { path: string; commits: FakeCommit[] },
): Promise<{
  options: BrowserContextOptions; writes: string[]; branches: Record<string, string>; commits: FakeCommit[]; tags: { name: string; commit: string }[];
}> {
  const api = `${GIT_HOSTS[0]}/repos/ada/dagboards`;
  // `*` lets no request send its Authorization header
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, PATCH, PUT' };
  const json = (value: unknown, status = 200): FakeAnswer => ({ status, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(value) });
  const at = (sha: string) => commits.findIndex((commit) => commit.sha === sha);
  // What a push writes before its ref names its commit
  const trees = new Map<string, Map<string, Uint8Array>>();
  const blobs = new Map<string, Uint8Array>();
  const made = new Map<string, { tree: string; message: string; parent: string }>();
  const newSha = () => `e2e2${String(trees.size + made.size + commits.length).padStart(36, '0')}`;
  const branches: Record<string, string> = {};
  const follows = (sha: string, from: string) => {
    for (let at: string | undefined = sha; at; at = made.get(at)?.parent) if (at === from) return true;
    return false;
  };
  const writes: string[] = [];
  const write = (url: string, request: IncomingMessage, sent: Buffer): FakeAnswer => {
    const call = `${request.method} ${url.slice(api.length)}`;
    const body = sent.length > 0 ? JSON.parse(sent.toString()) : undefined;
    writes.push(call);
    if (request.headers.authorization !== `Bearer ${TOKEN}`) {
      return json({ message: 'Bad credentials' }, 401);
    }
    if (call === 'PUT /contents/README.md' && commits.length === 0) {
      const sha = newSha();
      commits.push({ sha, message: body.message, files: new Map([['README.md', Buffer.from(body.content, 'base64')]]) });
      return json({ commit: { sha } }, 201);
    }
    if (call === 'POST /git/blobs') {
      const bytes = Buffer.from(body.content, 'base64');
      blobs.set(blobSha(bytes), bytes);
      return json({ sha: blobSha(bytes) }, 201);
    }
    if (call === 'POST /git/trees') {
      const files = new Map(trees.get(body.base_tree) ?? commits[at(body.base_tree)]!.files);
      for (const { path, sha, content } of body.tree as { path: string; sha?: string | null; content?: string }[]) {
        if (sha === null) files.delete(path);
        else files.set(path, content === undefined ? blobs.get(sha!)! : encoded(content));
      }
      const sha = treeSha(files);
      trees.set(sha, files);
      return json({ sha }, 201);
    }
    if (call === 'POST /git/commits') {
      const sha = newSha();
      made.set(sha, { tree: body.tree, message: body.message, parent: body.parents[0] });
      return json({ sha }, 201);
    }
    const commit = made.get(body?.sha);
    if (call === 'PATCH /git/refs/heads/main' && commit && commit.parent === commits.at(-1)?.sha) {
      commits.push({ sha: body.sha, message: commit.message, files: trees.get(commit.tree)! });
      return json({ object: { sha: body.sha } });
    }
    const branch = /^(?:POST \/git\/refs|PATCH \/git\/refs\/heads\/(.+))$/.exec(call);
    const named = branch?.[1] ?? body?.ref?.slice('refs/heads/'.length);
    if (branch && commit && named !== 'main' && (branch[1] === undefined ? branches[named] === undefined : follows(body.sha, branches[named]!))) {
      branches[named] = body.sha;
      return json({ object: { sha: body.sha } }, 201);
    }
    return json({ message: 'Update is not a fast forward' }, 422);
  };
  // A fake host, since the monoserver's worker reads and writes the repo, which context.route can't fake in WebKit
  const options = await fakeHosts(GIT_HOSTS, (asked, request, sent) => {
    const { href: url, origin, pathname } = asked;
    if (kept !== undefined && url.startsWith(KEPT_API)) {
      return repoAnswer(kept, asked, request, sent);
    }
    if (library !== undefined) {
      const answer = libraryAnswer(library, asked);
      if (answer !== undefined) return answer;
    }
    if (origin === GIT_HOSTS[1]) {
      const [sha, ...path] = pathname.slice('/ada/dagboards/'.length).split('/');
      const bytes = commits[at(sha!)]?.files.get(decodeURIComponent(path.join('/')));
      return bytes ? { headers: cors, body: Buffer.from(bytes) } : { status: 404, headers: cors, body: '404: Not Found' };
    }
    const tree = new RegExp(`^${api}/git/trees/([0-9a-f]{40})\\?recursive=1$`).exec(url);
    const commit = new RegExp(`^${api}/git/commits/([0-9a-f]{40})$`).exec(url);
    const compare = new RegExp(`^${api}/compare/([0-9a-f]{40})\\.\\.\\.([0-9a-f]{40})$`).exec(url);
    const atSha = new RegExp(`^${api}/commits/([0-9a-f]{40})$`).exec(url);
    const files = tree && (trees.get(tree[1]!) ?? commits[at(tree[1]!)]?.files);
    if (request.method === 'OPTIONS') {
      return { status: 204, headers: cors, body: '' };
    } else if (request.method !== 'GET') {
      return write(url, request, sent);
    } else if (url === api) {
      return json({ default_branch: 'main' });
    } else if (url === `${api}/commits/main`) {
      return { headers: cors, body: commits.at(-1)!.sha };
    } else if (atSha && at(atSha[1]!) >= 0) {
      return { headers: cors, body: atSha[1]! };
    } else if (url === `${api}/tags?per_page=100`) {
      return json(tags.map(({ name, commit }) => ({ name, commit: { sha: commit } })));
    } else if (url === `${api}/git/ref/heads/main`) {
      return commits.length === 0 ? json({ message: 'Git Repository is empty.' }, 409) : json({ object: { sha: commits.at(-1)!.sha } });
    } else if (url.startsWith(`${api}/git/ref/heads/`)) {
      const sha = branches[decodeURIComponent(url.slice(`${api}/git/ref/heads/`.length))];
      return sha === undefined ? json({ message: 'Not Found' }, 404) : json({ object: { sha } });
    } else if (commit && at(commit[1]!) >= 0) {
      const files = commits[at(commit[1]!)]!.files;
      trees.set(treeSha(files), files);
      return json({ sha: commit[1], tree: { sha: treeSha(files) } });
    } else if (files) {
      return json({ truncated: false, tree: [...files].map(([path, bytes]) => ({ path, type: 'blob', sha: blobSha(bytes), size: bytes.length })) });
    } else if (compare && at(compare[1]!) >= 0 && at(compare[2]!) >= 0) {
      const since = commits.slice(at(compare[1]!) + 1, at(compare[2]!) + 1);
      return json({ commits: since.map(({ message }) => ({ commit: { message } })) });
    }
    return json({ message: 'Not Found' }, 404);
  });
  // The second repo's answer, as GitHub reads a repo at a commit, or undefined for another repo's request
  function libraryAnswer({ path, commits: made }: { path: string; commits: FakeCommit[] }, { href: url, origin, pathname }: URL): FakeAnswer | undefined {
    const files = (sha: string) => made.find((commit) => commit.sha === sha)?.files;
    if (origin === GIT_HOSTS[1] && pathname.startsWith(`/${path}/`)) {
      const [sha, ...file] = pathname.slice(path.length + 2).split('/');
      const bytes = files(sha!)?.get(decodeURIComponent(file.join('/')));
      return bytes ? { headers: cors, body: Buffer.from(bytes) } : { status: 404, headers: cors, body: '404: Not Found' };
    }
    const libraryApi = `${GIT_HOSTS[0]}/repos/${path}`;
    if (url !== libraryApi && !url.startsWith(`${libraryApi}/`)) return undefined;
    const atSha = new RegExp(`^${libraryApi}/commits/([0-9a-f]{40})$`).exec(url);
    const tree = new RegExp(`^${libraryApi}/git/trees/([0-9a-f]{40})\\?recursive=1$`).exec(url);
    if (url === libraryApi) return json({ default_branch: 'main' });
    if (atSha && files(atSha[1]!)) return { headers: cors, body: atSha[1]! };
    const listed = tree && files(tree[1]!);
    if (listed) return json({ truncated: false, tree: [...listed].map(([file, bytes]) => ({ path: file, type: 'blob', sha: blobSha(bytes), size: bytes.length })) });
    return json({ message: 'Not Found' }, 404);
  }
  return { options, writes, branches, commits, tags };
}

/** Downloads the workspace with Download workspace, in Settings' Storage: its download's path, and its files. */
async function exportWorkspace(page: Page, testInfo: TestInfo): Promise<{ backup: string; exported: Record<string, Uint8Array> }> {
  await page.goto('/dagboards');
  const download = await downloadWorkspace(page);
  const backup = testInfo.outputPath('workspace.zip');
  await download.saveAs(backup);
  return { backup, exported: unzipSync(readFileSync(backup)) };
}

/**
 * Restores the backup in a new context whose GitHub answers nothing but the repo the workspace is
 * kept in, ada/workspace on a fake GitHub of its own, and opens its Prices dagboard once its run
 * ends: the page, and the requests the rest of GitHub was sent.
 */
async function restoreOffline(newContext: (options?: BrowserContextOptions) => Promise<BrowserContext>, fakeHosts: FakeHosts, backup: string): Promise<{ page: Page; asked: string[] }> {
  const kept = new FakeGitHub();
  kept.token = TOKEN;
  const asked: string[] = [];
  const page = await (await newContext(await fakeHosts(GIT_HOSTS, (url, request, sent) => {
    if (url.href.startsWith(KEPT_API)) return repoAnswer(kept, url, request, sent);
    asked.push(url.href);
    return { status: 503, headers: { 'access-control-allow-origin': '*' }, body: 'GitHub is out of reach' };
  }))).newPage();
  await restore(page, kept, backup);
  return { page, asked };
}

/**
 * Restores the backup in the page's context, from ada/workspace on `kept`, which the context reaches
 * as GitHub, and opens its Prices dagboard once its run ends.
 */
async function restore(page: Page, kept: FakeGitHub, backup: string): Promise<void> {
  await restoreFromRepo(page, kept, unzipSync(readFileSync(backup)), TOKEN);
  await page.goto('/dagboards/Prices%20and%20indicators');
  await expect(page).toHaveURL(/\/dagboards\/Prices%20and%20indicators/);
  await computed(page);
}

/** The first close the Prices dagboard's summary shows, for the whole period. */
async function firstClose(page: Page): Promise<number> {
  return Number(await widgets(page).first().getByRole('row', { name: /^First close / }).getByRole('gridcell').nth(1).innerText());
}

/** Adds ada/dagboards from Settings' Sources, as a git repo the app reads. */
async function addRepo(page: Page): Promise<void> {
  await page.goto('/dagboards');
  await page.getByTestId('sidebar').getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: /^Sources/ }).click();
  await page.getByTestId('add-workspace-source').click();
  const adding = await opened(page.getByRole('dialog', { name: 'Add a source' }));
  await chooseSourcePlace(page, 'GitHub');
  await adding.getByTestId('source-repo').fill('https://github.com/ada/dagboards');
  await adding.getByTestId('source-add').click();
  await expect(adding).toHaveCount(0);
  const added = page.locator('[data-testid="workspace-source"][data-source="github.com/ada/dagboards"]');
  await expect(added).toContainText('read-only');
  await expect(added.getByTestId('source-access')).toHaveAttribute('aria-label', 'Read-only');
  await page.keyboard.press('Escape');
}

/** Opens the Prices sample's dagboard from its link to ada/dagboards, in its preview. */
async function openFromLink(page: Page): Promise<void> {
  const link = openLink({ source: { kind: 'git', repo: { host: 'github.com', path: 'ada/dagboards' } }, dagboard: 'Prices and indicators' });
  await goToOpenLink(page, link);
  await expect(page).toHaveURL(/\/preview\/Prices%20and%20indicators/);
}

// Each test starts Python in two or three new contexts, which takes WebKit about a minute each on
// CI's machines, past the three minutes a test has, so WebKit's get three times that. Set
// here, since a file's test.slow() with a condition left the timeout as it was
test.beforeEach(({ browserName }, testInfo) => {
  if (browserName === 'webkit') {
    testInfo.setTimeout(testInfo.timeout * 3);
  }
});

test('the workspace shared as a repo opens from its link in another context and computes in its sandbox, and keeps its commit once trusted', async ({ page, newContext, fakeHosts }, testInfo) => {
  const files = await sharedRepo(page, testInfo);
  const context = await newContext((await fakeGithub(fakeHosts, [{ sha: COMMIT, message: 'Share the workspace', files }])).options);
  const other = await context.newPage();
  await openFromLink(other);

  // Its bricks run on open, in its sandbox, apart from the workspace
  const banner = other.getByTestId('sandbox-banner');
  await expect(banner).toContainText(`from the repo github.com/ada/dagboards at main, commit ${COMMIT.slice(0, 7)}`);
  await computed(other);
  await expect(other.locator('[data-tour="dagboard-toolbar"]')).toHaveCount(0);
  await expect(other.locator('[data-tour="dagboard-refresh"]')).toBeEnabled();

  await banner.getByRole('button', { name: 'Save a copy…' }).click();
  const dialog = other.getByRole('dialog', { name: 'Review and trust github.com/ada/dagboards' });
  await expect(dialog.getByTestId('trust-code')).toContainText('feeds.mock.pseudorandom_hloc');
  await dialog.getByRole('button', { name: 'Trust and keep' }).click();

  await expect(other).toHaveURL(/\/dagboards\/Prices%20and%20indicators/);
  await expect(other.locator('[data-tour="dagboard-refresh"]')).toBeEnabled();
  await computed(other);
});

test("a phone opens a repo's dagboard in its preview with the header's button to the inputs", async ({ page, newContext, fakeHosts, browserName }, testInfo) => {
  const files = await sharedRepo(page, testInfo);
  const { options } = await fakeGithub(fakeHosts, [{ sha: COMMIT, message: 'Share the workspace', files }]);
  const other = await (await newContext({ ...options, ...device('iPhone 15 Pro Max', browserName) })).newPage();
  await openFromLink(other);
  await expect(other.getByTestId('sandbox-banner')).toBeVisible();
  await other.getByRole('button', { name: 'Open the inputs' }).click();
  await expect(other.getByRole('dialog').getByRole('textbox', { name: 'Symbol' })).toHaveValue('SIM');
});

test("a dagboard from a repo updates to the repo's next commit, with a changed brick, once the user reviews its diff and trusts it", async ({ page, newContext, fakeHosts }, testInfo) => {
  // The repo's dagboard gets its prices from a brick of the repo's own
  const shared = await sharedRepo(page, testInfo);
  const dgb = 'dagboards/Prices and indicators.dgb';
  const text = new TextDecoder().decode(shared.get(dgb));
  expect(text).toContain(HLOC);
  expect(text).toContain(PANEL);
  const files = new Map([...shared, [dgb, encoded(text.replace(HLOC, '"workspace/prices"'))], ['workspace/prices.py', encoded(PRICES_BRICK)]]);
  const commits: FakeCommit[] = [{ sha: COMMIT, message: 'Share the workspace', files }];
  const context = await newContext((await fakeGithub(fakeHosts, commits)).options);
  const other = await context.newPage();
  await openFromLink(other);
  await other.getByTestId('sandbox-banner').getByRole('button', { name: 'Save a copy…' }).click();
  const trusting = other.getByRole('dialog', { name: 'Review and trust github.com/ada/dagboards' });
  await expect(trusting.getByTestId('trust-code')).toContainText(ROUNDED[0].trim());
  await trusting.getByRole('button', { name: 'Trust and keep' }).click();
  await expect(other).toHaveURL(/\/dagboards\/Prices%20and%20indicators/);
  await computed(other);

  // The repo's next commit rounds the prices, and renames their panel
  commits.push({
    sha: NEXT,
    message: 'Round the prices',
    files: new Map([...files, [dgb, encoded(text.replace(HLOC, '"workspace/prices"').replaceAll(PANEL, RENAMED))], ['workspace/prices.py', encoded(PRICES_BRICK.replace(ROUNDED[0], ROUNDED[1]))]]),
  });

  await openSettings(other);
  const source = other.getByTestId('source');
  await expect(source).toContainText(`The repo github.com/ada/dagboards at main, commit ${COMMIT.slice(0, 7)}`);
  await source.getByRole('button', { name: 'Update…' }).click();
  const dialog = other.getByRole('dialog', { name: 'Review and trust github.com/ada/dagboards' });
  await expect(dialog).toContainText(`since commit ${COMMIT.slice(0, 7)}, which you trusted`);
  // The brick first, as its diff, then the dagboard
  await expect(dialog.getByTestId('trust-file')).toHaveText(['workspace/prices.pychanged', `${dgb}changed`]);
  const diff = dialog.getByTestId('trust-code');
  await expect(diff).toContainText('--- a/workspace/prices.py');
  await expect(diff).toContainText(`-${ROUNDED[0]}`);
  await expect(diff).toContainText(`+${ROUNDED[1]}`);
  await dialog.getByTestId('trust-file').nth(1).click();
  await expect(diff).toContainText(`--- a/${dgb}`);
  await expect(diff).toContainText(RENAMED);
  await dialog.getByRole('button', { name: 'Trust and update' }).click();
  await expect(dialog).toHaveCount(0);

  // The workspace has the repo's next commit, which runs, and has nothing more to update
  await other.goto('/dagboards/Prices%20and%20indicators');
  await expect(other.getByText(RENAMED).first()).toBeVisible();
  await expect(other.getByText(PANEL)).toHaveCount(0);
  await computed(other);
  await openSettings(other);
  await expect(other.getByTestId('source')).toContainText(`commit ${NEXT.slice(0, 7)}`);
  await other.getByTestId('source').getByRole('button', { name: 'Update…' }).click();
  await expect(other.getByTestId('source-current')).toContainText(`commit ${NEXT.slice(0, 7)} has what your workspace has of its dagboards`);
});

test("a repo added from Settings' Sources saves a copy of its dagboard to the workspace, with the repo's own brick pinned to the repo's commit rather than copied, and the copy computes, and computes again in another context restored from the workspace's backup, with GitHub out of reach", async ({ page, newContext, fakeHosts }, testInfo) => {
  // The repo's dagboard gets its prices from a brick of the repo's own
  const shared = await sharedRepo(page, testInfo);
  const dgb = 'dagboards/Prices and indicators.dgb';
  const text = new TextDecoder().decode(shared.get(dgb));
  expect(text).toContain(HLOC);
  const files = new Map([...shared, [dgb, encoded(text.replace(HLOC, '"workspace/prices"'))], ['workspace/prices.py', encoded(PRICES_BRICK)]]);
  const context = await newContext((await fakeGithub(fakeHosts, [{ sha: COMMIT, message: 'Share the workspace', files }])).options);
  const other = await context.newPage();
  await addRepo(other);

  // Its dagboard opens read-only, and its copy pins the repo's brick to the repo's commit
  await other.goto('/dagboards');
  await other.getByRole('link', { name: 'Prices and indicators' }).first().getByText('Prices and indicators', { exact: true }).click();
  await other.getByTestId('read-only-source-banner').getByTestId('save-copy-to').click();
  const copying = await opened(other.getByTestId('save-copy-dialog'));
  const pinned = `github.com/ada/dagboards@${COMMIT}/prices`;
  const plan = copying.getByTestId('save-copy-plan');
  await expect(plan).toContainText('It uses these Logic Bricks of ada/dagboards, pinned to its current commit, without copying them');
  await expect(plan.getByRole('listitem')).toHaveText([pinned]);
  await expect(copying.getByTestId('save-copy-trust')).toContainText('Its code is from outside the app');
  await copying.getByRole('button', { name: 'Trust and save a copy' }).click();

  // The workspace's copy computes, with the pinned brick
  await expect(other).toHaveURL(/^[^?]*\/dagboards\/Prices%20and%20indicators(\?|$)/);
  await expect(other).not.toHaveURL(/github\.com/);
  await computed(other);
  await expect(other.getByTestId('read-only-source-banner')).toHaveCount(0);
  await expect(other.getByText(PANEL).first()).toBeVisible();

  // The workspace's backup pins the repo's commit, and carries its git objects
  const { backup, exported } = await exportWorkspace(other, testInfo);
  expect(JSON.parse(new TextDecoder().decode(exported[REPO_LOCK])).commits).toEqual([
    { repo: 'github.com/ada/dagboards', commit: COMMIT, tree: expect.stringMatching(/^[0-9a-f]{40}$/) },
  ]);
  expect(Object.keys(exported)).toContain('.dagboard/git/pinned.pack');

  // Another context, whose GitHub answers nothing, restores it, and its dagboard computes with the commit's code
  const { page: third, asked } = await restoreOffline(newContext, fakeHosts, backup);
  await expect(third.getByText(PANEL).first()).toBeVisible();
  expect(asked).toEqual([]);
});

test("a repo added from Settings' Sources, beside the app's own libraries, is removed once Settings names the workspace's copy of its dagboard that pins its brick, which keeps that version and still computes", async ({ page, newContext, fakeHosts }, testInfo) => {
  // The repo's dagboard gets its prices from a brick of the repo's own
  const shared = await sharedRepo(page, testInfo);
  const text = new TextDecoder().decode(shared.get(DGB));
  expect(text).toContain(HLOC);
  const files = new Map([...shared, [DGB, encoded(text.replace(HLOC, '"workspace/prices"'))], ['workspace/prices.py', encoded(PRICES_BRICK)]]);
  const context = await newContext((await fakeGithub(fakeHosts, [{ sha: COMMIT, message: 'Share the workspace', files }])).options);
  const other = await context.newPage();
  await addRepo(other);

  // The app's own libraries are listed beside it, as the app's git sources, from the fake GitHub,
  // with none built in
  await openSettings(other, 'sidebar');
  await other.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: /^Sources/ }).click();
  const brickutils = other.locator('[data-testid="workspace-source"][data-source="brickutils"]');
  await expect(brickutils.getByTestId('source-line')).toHaveText(/^brickutils · Git repo · commit [0-9a-f]{7}$/);
  await openSourceRow(brickutils);
  await expect(brickutils.getByTestId('source-default')).toBeVisible();
  await expect(other.getByTestId('built-in-source')).toHaveCount(0);

  // Use copies its dagboard into the workspace, pinning the repo's brick to its commit, and it computes
  const source = other.locator('[data-testid="workspace-source"][data-source="github.com/ada/dagboards"]');
  await openSourceRow(source);
  await source.getByTestId('source-dagboards-toggle').click();
  await source.getByTestId('source-dagboard-use').click();
  await (await opened(other.getByRole('dialog', { name: 'Use Prices and indicators' }))).getByRole('button', { name: 'Trust and use' }).click();
  await expect(other).toHaveURL(/^[^?]*\/dagboards\/Prices%20and%20indicators(\?|$)/);
  await computed(other);

  // Removing the repo names the copy, and keeps the version it pins by default
  await openSettings(other);
  await other.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: /^Sources/ }).click();
  await openSourceRow(source);
  await source.getByTestId('source-remove').click();
  const removing = await opened(other.getByRole('dialog', { name: 'Remove ada/dagboards?' }));
  await expect(removing.getByTestId('remove-source-using')).toContainText('1 dagboard of yours uses its Logic Bricks:');
  await expect(removing.getByTestId('remove-source-using').getByRole('listitem')).toHaveText(['Prices and indicators']);
  await expect(removing.getByTestId('remove-source-own').getByRole('listitem')).toHaveText(['Prices and indicators']);
  await expect(removing.getByRole('radio', { name: 'Keep the versions they use' })).toBeChecked();
  await removing.getByTestId('remove-source-confirm').click();
  await expect(removing).toHaveCount(0);
  await expect(source).toHaveCount(0);
  await other.keyboard.press('Escape');

  // The copy still computes, with the repo's brick at the commit it pins
  await other.goto('/dagboards/Prices%20and%20indicators');
  await computed(other);
  await expect(other.getByText(PANEL).first()).toBeVisible();
  await expect(other.getByTestId('needed-libraries')).toHaveCount(0);
});

/**
 * The repo's dagboard, which gets its prices and their RSI from two bricks of the repo's own,
 * tagged v1.0.0, copied to the workspace in a context of the fake GitHub; then, once the repo's
 * next commit, v1.1.0, rounds the prices, the prices' brick moved to v1.1.0 in edit mode, after
 * the user reviews its diff and trusts it: the page, in edit mode, and the fake GitHub's
 * commits and tags, to add to.
 */
async function pricesUpgraded(
  page: Page, newContext: (options?: BrowserContextOptions) => Promise<BrowserContext>, fakeHosts: FakeHosts, testInfo: TestInfo,
): Promise<{ other: Page; commits: FakeCommit[]; tags: { name: string; commit: string }[]; files: Map<string, Uint8Array> }> {
  // The repo's dagboard gets its prices and their RSI from two bricks of the repo's own, tagged v1.0.0
  const shared = await sharedRepo(page, testInfo);
  const dgb = 'dagboards/Prices and indicators.dgb';
  const text = new TextDecoder().decode(shared.get(dgb));
  expect(text).toContain(RSI);
  const files = new Map([
    ...shared,
    [dgb, encoded(text.replace(HLOC, '"workspace/prices"').replace(RSI, '"workspace/rsi"'))],
    ['workspace/prices.py', encoded(PRICES_BRICK)],
    ['workspace/rsi.py', encoded(RSI_BRICK)],
  ]);
  const commits: FakeCommit[] = [{ sha: COMMIT, message: 'Share the workspace', files }];
  const tags = [{ name: 'v1.0.0', commit: COMMIT }];
  const context = await newContext((await fakeGithub(fakeHosts, commits, tags)).options);
  const other = await context.newPage();
  await addRepo(other);
  await other.goto('/dagboards');
  await other.getByRole('link', { name: 'Prices and indicators' }).first().getByText('Prices and indicators', { exact: true }).click();
  await other.getByTestId('read-only-source-banner').getByTestId('save-copy-to').click();
  await (await opened(other.getByTestId('save-copy-dialog'))).getByRole('button', { name: 'Trust and save a copy' }).click();
  await expect(other).toHaveURL(/^[^?]*\/dagboards\/Prices%20and%20indicators(\?|$)/);
  await computed(other);

  // The repo's next commit, v1.1.0, rounds the prices
  commits.push({ sha: NEXT, message: 'Round the prices', files: new Map([...files, ['workspace/prices.py', encoded(PRICES_BRICK.replace(ROUNDED[0], ROUNDED[1]))]]) });
  tags.unshift({ name: 'v1.1.0', commit: NEXT });

  // In edit mode, Replace brick… offers the prices' brick v1.1.0, whose diff the user reviews and trusts
  await other.locator('[data-tip-set="dagboard-view"]').getByRole('button', { name: "Don't show tips" }).click();
  await other.locator('[data-tour="dagboard-toolbar-edit"]').click();
  const replacing = await replaceBrick(other, 'prices');
  await replacing.getByPlaceholder('Pick a brick').click();
  await other.getByRole('option', { name: 'v1.1.0, the newest v1' }).click();
  const review = other.getByRole('dialog', { name: 'Review and trust github.com/ada/dagboards at v1.1.0' });
  await expect(review.getByTestId('trust-file')).toHaveText(['workspace/prices.pychanged']);
  await expect(review.getByTestId('trust-code')).toContainText(`+${ROUNDED[1]}`);
  await expect(review).toContainText('Round the prices');
  await review.getByRole('button', { name: 'Trust and move to v1.1.0' }).click();
  await expect(review).toHaveCount(0);
  await expect(replacing).toHaveCount(0);
  return { other, commits, tags, files };

}

test("a repo added from Settings' Sources shows the samples its dagboards/index.json lists on the home, in a row with its name under the app's samples, whose chip opens its dagboard read-only", async ({ page, newContext, fakeHosts }, testInfo) => {
  const files = new Map([...(await sharedRepo(page, testInfo)), ['dagboards/index.json', encoded(JSON.stringify({
    samples: [{ id: 'Prices and indicators', line: 'Prices, from Ada.', tags: ['sample'] }],
  }))]]);
  const context = await newContext((await fakeGithub(fakeHosts, [{ sha: COMMIT, message: 'Share the workspace', files }])).options);
  const other = await context.newPage();
  await addRepo(other);

  await other.goto('/~');
  const row = other.getByRole('region', { name: 'ada/dagboards' });
  await expect(row.getByRole('heading', { name: 'ada/dagboards' })).toBeVisible();
  const chip = row.getByRole('link', { name: 'Prices and indicators' });
  await expect(chip).toHaveAttribute('title', 'Prices, from Ada.');
  await chip.click();
  await expect(other).toHaveURL(/github\.com.*Prices%20and%20indicators/);
  await expect(other.getByTestId('read-only-source-banner')).toBeVisible();
  await expect(other.getByText(PANEL).first()).toBeVisible();
});

test("a repo added from Settings' Sources lists its dagboards there, and Use copies one into the workspace, which opens read-only until the user vets the second library it pins, and then computes", async ({ page, newContext, fakeHosts }, testInfo) => {
  // The repo's dagboard gets its prices from a brick of ada/prices, another library, at its commit
  const shared = await sharedRepo(page, testInfo);
  const text = new TextDecoder().decode(shared.get(DGB));
  expect(text).toContain(HLOC);
  const pinned = `github.com/ada/prices@${LIBRARY}/prices`;
  const files = new Map([...shared, [DGB, encoded(text.replace(HLOC, JSON.stringify(pinned)))]]);
  const library = new Map([['pyproject.toml', encoded(pyprojectText('ada_prices'))], ['ada_prices/prices.py', encoded(PRICES_BRICK)]]);
  const context = await newContext((await fakeGithub(fakeHosts, [{ sha: COMMIT, message: 'Share the workspace', files }], [], undefined, {
    path: 'ada/prices', commits: [{ sha: LIBRARY, message: 'Prices', files: library }],
  })).options);
  const other = await context.newPage();
  await addRepo(other);

  // Settings' Sources lists the repo's dagboards, and Use copies one into the workspace, once the user trusts the repo
  await openSettings(other, 'sidebar');
  await other.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: /^Sources/ }).click();
  const source = other.locator('[data-testid="workspace-source"][data-source="github.com/ada/dagboards"]');
  await openSourceRow(source);
  await source.getByTestId('source-dagboards-toggle').click();
  await expect(source.getByTestId('source-dagboard')).toHaveText([/^Prices and indicators/]);
  await source.getByTestId('source-dagboard-use').click();
  const using = await opened(other.getByRole('dialog', { name: 'Use Prices and indicators' }));
  await expect(using).toContainText('A copy of it goes in Workspace, where you can change it.');
  await expect(using.getByTestId('save-copy-plan')).toContainText("It uses none of ada/dagboards's Logic Bricks.");
  await using.getByRole('button', { name: 'Trust and use' }).click();
  await expect(other).toHaveURL(/^[^?]*\/dagboards\/Prices%20and%20indicators(\?|$)/);
  await expect(other).not.toHaveURL(/github\.com/);

  // The copy names ada/prices, which nothing trusted, so it opens read-only until the user vets it
  const needed = other.getByTestId('needed-libraries');
  await expect(needed.getByTestId('needed-library')).toHaveText([new RegExp(`^github\\.com/ada/prices at ${LIBRARY.slice(0, 7)}, for prices`)]);
  await needed.getByTestId('trust-library').click();
  await other.getByTestId('trust-library-confirm').click();
  await expect(needed).toHaveCount(0);
  await computed(other);
  await expect(other.getByText(PANEL).first()).toBeVisible();
});

test("a repo's pinned brick moves to the newest tag of its major version once the user reviews its diff and trusts it, and the repo's other brick aligns on it with no review, and the dagboard computes", async ({ page, newContext, fakeHosts }, testInfo) => {
  const { other } = await pricesUpgraded(page, newContext, fakeHosts, testInfo);

  // The RSI's brick, still at v1.0.0, aligns on v1.1.0, which the user trusted, with no review
  const aligning = await replaceBrick(other, 'prices');
  const moves = aligning.getByTestId('library-moves');
  await expect(moves).toContainText('The dagboard has 2 Logic Bricks of github.com/ada/dagboards, at v1.1.0 and v1.0.0');
  await moves.getByRole('button', { name: 'Align them all on v1.1.0' }).click();
  await expect(other.getByRole('dialog', { name: /^Review and trust/ })).toHaveCount(0);
  await expect(aligning).toHaveCount(0);

  // Saved and reloaded, the dagboard computes, with both bricks at v1.1.0
  await save(other);
  await other.reload();
  await computed(other);
  await expect(other.locator('[data-tour="dagboard-error-details-button"]')).toHaveCount(0);
  await other.locator('[data-tour="dagboard-toolbar-edit"]').click();
  await expect((await replaceBrick(other, 'rsi')).getByTestId('library-moves')).toContainText('The dagboard has 2 Logic Bricks of github.com/ada/dagboards, at v1.1.0.');
});

test("a dagboard that uses a repo at two versions offers in edit mode to update its bricks to the newer, with no review, and once the repo tags another, to update them to it, after the review, and computes", async ({ page, newContext, fakeHosts }, testInfo) => {
  const { other, commits, tags, files } = await pricesUpgraded(page, newContext, fakeHosts, testInfo);
  const repo = 'github.com/ada/dagboards';

  // The libraries banner names the two versions, and updates the RSI's brick to v1.1.0 with no review
  const banner = other.getByTestId('libraries-banner');
  await expect(banner).toContainText(`Uses ${repo} at 2 versions: v1.1.0 for prices; v1.0.0 for rsi.`);
  await expect(banner.getByRole('button', { name: /^Align/ })).toHaveCount(0);
  await banner.getByRole('button', { name: 'Update to v1.1.0' }).click();
  await expect(other.getByRole('dialog', { name: /^Review and trust/ })).toHaveCount(0);
  await expect(banner).toHaveCount(0);
  // No other dagboard of the workspace uses the repo, so its update across them ends at once
  await expect(other.getByRole('dialog', { name: `Update ${repo} across your dagboards` })).toHaveCount(0);

  // Saved and reloaded, the dagboard computes
  await save(other);
  await other.reload();
  await computed(other);
  await expect(other.locator('[data-tour="dagboard-error-details-button"]')).toHaveCount(0);

  // The repo tags v1.2.0, which rounds the prices to one decimal, and the next editing session offers it
  commits.push({ sha: LATER, message: 'Round the prices to one decimal', files: new Map([...files, ['workspace/prices.py', encoded(PRICES_BRICK.replace(ROUNDED[0], ROUNDED[1].replace('round(2)', 'round(1)')))]]) });
  tags.unshift({ name: 'v1.2.0', commit: LATER });
  await other.locator('[data-tour="dagboard-toolbar-edit"]').click();
  await expect(banner).toContainText('Update available');
  await expect(banner).toContainText(`${repo} v1.2.0 is available (you use v1.1.0).`);
  await banner.getByRole('button', { name: 'Update to v1.2.0' }).click();
  const review = other.getByRole('dialog', { name: `Review and trust ${repo} at v1.2.0` });
  await expect(review.getByTestId('trust-file')).toHaveText(['workspace/prices.pychanged']);
  await expect(review).toContainText('Round the prices to one decimal');
  await review.getByRole('button', { name: 'Trust and move to v1.2.0' }).click();
  await expect(review).toHaveCount(0);
  await expect(other.getByRole('dialog', { name: `Update ${repo} to v1.2.0` })).toHaveCount(0);
  await expect(banner).toHaveCount(0);

  // Saved and reloaded, the dagboard computes, with both bricks at v1.2.0
  await save(other);
  await other.reload();
  await computed(other);
  await expect(other.locator('[data-tour="dagboard-error-details-button"]')).toHaveCount(0);
  await other.locator('[data-tour="dagboard-toolbar-edit"]').click();
  await expect((await replaceBrick(other, 'rsi')).getByTestId('library-moves')).toContainText(`The dagboard has 2 Logic Bricks of ${repo}, at v1.2.0.`);
});

test("edit mode's update of a repo used by two dagboards maps the open one's brick whose input the new tag renames, in its unsaved changes, and moves the other, whose check passes, and both compute", { tag: '@daily' }, async ({ page, newContext, fakeHosts }, testInfo) => {
  const repo = 'github.com/ada/dagboards';
  // Two dagboards of the repo's, tagged v1.0.0: Prices and indicators gets its prices and their RSI
  // from two bricks of the repo's own, and Prices only its prices
  const shared = await sharedRepo(page, testInfo);
  const text = new TextDecoder().decode(shared.get(DGB));
  expect(text).toContain(RSI);
  expect(text).toMatch(/"title":\s*"Prices and indicators"/);
  const files = new Map([
    ...shared,
    [DGB, encoded(text.replace(HLOC, '"workspace/prices"').replace(RSI, '"workspace/rsi"'))],
    ['dagboards/Prices only.dgb', encoded(text.replace(HLOC, '"workspace/prices"').replace(/("title":\s*)"Prices and indicators"/, '$1"Prices only"'))],
    ['workspace/prices.py', encoded(PRICES_BRICK)],
    ['workspace/rsi.py', encoded(RSI_BRICK)],
  ]);
  const commits: FakeCommit[] = [{ sha: COMMIT, message: 'Share the workspace', files }];
  const tags = [{ name: 'v1.0.0', commit: COMMIT }];
  const context = await newContext((await fakeGithub(fakeHosts, commits, tags)).options);
  const other = await context.newPage();
  await addRepo(other);
  for (const name of ['Prices only', 'Prices and indicators']) {
    await other.goto('/dagboards');
    await other.getByRole('link', { name }).first().getByText(name, { exact: true }).click();
    await other.getByTestId('read-only-source-banner').getByTestId('save-copy-to').click();
    await (await opened(other.getByTestId('save-copy-dialog'))).getByRole('button', { name: 'Trust and save a copy' }).click();
    await expect(other).toHaveURL(new RegExp(`^[^?]*/dagboards/${encodeURIComponent(name)}(\\?|$)`));
    await computed(other);
    // The view's tips show on the first dagboard the user opens
    if (name === 'Prices only') {
      await other.locator('[data-tip-set="dagboard-view"]').getByRole('button', { name: "Don't show tips" }).click();
    }
  }

  // The repo tags v1.1.0, whose RSI's brick calls its window periods
  commits.push({ sha: NEXT, message: 'Call the window periods', files: new Map([...files, ['workspace/rsi.py', encoded(RSI_BRICK.replace('window: int', 'periods: int').replace('rsi(ts, window)', 'rsi(ts, periods)'))]]) });
  tags.unshift({ name: 'v1.1.0', commit: NEXT });

  // Prices and indicators' banner offers the update, which moves its bricks once the user trusts
  // v1.1.0, and maps the RSI's renamed input, as the dagboard needs a choice
  await other.locator('[data-tour="dagboard-toolbar-edit"]').click();
  const banner = other.getByTestId('libraries-banner');
  await expect(banner).toContainText(`${repo} v1.1.0 is available (you use v1.0.0).`);
  await banner.getByRole('button', { name: 'Update to v1.1.0' }).click();
  const review = other.getByRole('dialog', { name: `Review and trust ${repo} at v1.1.0` });
  await expect(review.getByTestId('trust-file')).toHaveText(['workspace/rsi.pychanged']);
  await review.getByRole('button', { name: 'Trust and move to v1.1.0' }).click();
  const updating = await opened(other.getByRole('dialog', { name: `Update ${repo} to v1.1.0` }));
  await expect(updating.getByTestId('version-api')).toContainText('window');
  await updating.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(updating).toHaveCount(0);
  await expect(banner).toHaveCount(0);

  // Then the workspace's other dagboard is checked at v1.1.0, and moves, as its check passes
  const across = await opened(other.getByRole('dialog', { name: `Update ${repo} across your dagboards` }));
  await expect(across.getByTestId('library-update-summary')).toHaveText('1 dagboard updated.');
  await expect(across.getByTestId('library-update-editing')).toHaveText('This dagboard uses v1.1.0 now, in its unsaved changes: save it to keep them.');
  await across.getByTestId('library-update-close').click();
  await expect(across).toHaveCount(0);

  // Saved and reloaded, each dagboard computes, and the workspace runs the repo at v1.1.0 alone
  await save(other);
  await other.reload();
  await computed(other);
  await expect(other.locator('[data-tour="dagboard-error-details-button"]')).toHaveCount(0);
  await other.goto('/dagboards/Prices%20only');
  await computed(other);
  await expect(other.locator('[data-tour="dagboard-error-details-button"]')).toHaveCount(0);
  const { exported } = await exportWorkspace(other, testInfo);
  const lock = JSON.parse(new TextDecoder().decode(exported[REPO_LOCK])) as { commits: { repo: string; commit: string }[] };
  expect(lock.commits.filter((pin) => pin.repo === repo).map(({ commit }) => commit)).toEqual([NEXT]);
});

test("a repo's widget, as its readable files in widgets/<type>/, draws in its sandbox, is listed with them to review, and installs once trusted, where its dagboard draws it", async ({ page, newContext, fakeHosts }, testInfo) => {
  // The SDK's example widget, built into the repo as its readable folder, and a dagboard that uses it
  const repo = testInfo.outputPath('repo');
  const sdk = fileURLToPath(new URL('../../../../common/client/widget-sdk/', import.meta.url));
  const built = spawnSync(
    process.execPath,
    ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', 'build/package.ts', join(sdk, 'examples', 'text-input'), '--out', testInfo.outputPath('dist'), '--repo', repo],
    { cwd: sdk, stdio: 'inherit' },
  );
  expect(built.status, "the example widget's build").toBe(0);
  const folder = join(repo, 'widgets', 'Example Text Input');
  const widgetFiles = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
  const echo = writeDgb({
    title: 'Echo',
    dagboard: {
      dag: { nodes: { 1: { widget: { outputs: [{ name: '', spec: { dataType: { scalar: 'STRING' } } }] } } } },
      inputPanel: { inputWidgets: [{ widget: { id: 1, widgetSubtype: 'Example Text Input' } }] },
      tabs: [{ name: 'Main' }],
    },
  }, singleUserBrickIds([]));
  const files = new Map([
    ...(await sharedRepo(page, testInfo)),
    ...widgetFiles.map((path) => [relative(repo, path).split('\\').join('/'), new Uint8Array(readFileSync(path))] as const),
    ['dagboards/Echo.dgb', encoded(echo)],
  ]);
  expect([...files.keys()]).toEqual(expect.arrayContaining(['widgets/Example Text Input/widget.json', 'widgets/Example Text Input/widget.js']));
  const context = await newContext((await fakeGithub(fakeHosts, [{ sha: COMMIT, message: 'Share the workspace', files }])).options);
  const other = await context.newPage();
  const link = openLink({ source: { kind: 'git', repo: { host: 'github.com', path: 'ada/dagboards' } }, dagboard: 'Echo' });
  await goToOpenLink(other, link);
  await expect(other).toHaveURL(/\/preview\/Echo/);

  // Its sandbox draws the widget from the repo's files
  const input = other.frameLocator('iframe[title="Example Text Input"]').getByRole('textbox');
  await expect(input).toBeVisible();

  // The trust dialog lists the widget's files to read, with the bricks, and trusting installs it
  await other.getByTestId('sandbox-banner').getByRole('button', { name: 'Save a copy…' }).click();
  const dialog = other.getByRole('dialog', { name: 'Review and trust github.com/ada/dagboards' });
  const listed = dialog.getByTestId('trust-file').filter({ hasText: /Example Text Input\/widget\.js(?!on)/ });
  await listed.click();
  await expect(dialog.getByTestId('trust-code')).toContainText('connect');
  await dialog.getByRole('button', { name: 'Trust and keep' }).click();
  await expect(other).toHaveURL(/\/dagboards\/Echo/);
  await expect(input).toBeVisible();
  await expect(input).toBeEnabled();
  // Settings → Widgets lists it, once this browser's flag shows that section
  await other.evaluate((key) => localStorage.setItem(key, 'on'), WIDGETS_SETTINGS_KEY);
  await other.getByTestId('sidebar-rail').getByRole('button', { name: 'Settings', exact: true }).click();
  await other.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: /^Widgets/ }).click();
  await expect(other.getByTestId('installed-widget')).toContainText('@microquant/example-text-input 0.1.0');
});

test('the workspace commits and pushes to an empty repo from Share via git, with a token kept as the AI key is, and the repo opens from its link in another context', async ({ newContext, fakeHosts }) => {
  const commits: FakeCommit[] = [];
  const github = await fakeGithub(fakeHosts, commits);
  const { writes } = github;
  const page = await (await newContext(github.options)).newPage();
  await openSample(page, PRICES);
  const dialog = await openShareViaGit(page);
  await dialog.getByTestId('git-remote').fill('https://github.com/ada/dagboards');
  await dialog.getByTestId('git-remote').press('Enter');
  await dialog.getByTestId('host-token').fill(TOKEN);
  await dialog.getByRole('button', { name: 'Commit and push' }).click();

  // The README first, as an empty repo takes it, then the rest on top of it
  await expect(dialog.getByTestId('push-outcome')).toContainText(/^Pushed \d+ files to main\. See the commit$/);
  expect(writes).toEqual(['PUT /contents/README.md', 'POST /git/trees', 'POST /git/commits', 'PATCH /git/refs/heads/main']);
  expect(commits.map(({ message }) => message)).toEqual(['Share my dagboards', 'Share my dagboards']);
  const pushed = commits.at(-1)!.files;
  expect([...pushed.keys()]).toEqual(expect.arrayContaining(['README.md', 'pyproject.toml', REPO_LOCK, 'dagboards/Prices and indicators.dgb']));
  // A repo to share, whose lock doesn't say it's a backup
  expect(JSON.parse(new TextDecoder().decode(pushed.get(REPO_LOCK)))).not.toHaveProperty('backup');
  await expect(dialog.getByTestId('push-outcome').getByRole('link', { name: 'See the commit' })).toHaveAttribute(
    'href', `https://github.com/ada/dagboards/commit/${commits.at(-1)!.sha}`,
  );

  // Kept as the AI key is, and pushed again, with nothing to push
  const kept = (name: string) => page.evaluate((key) => [sessionStorage.getItem(key), localStorage.getItem(key)], name);
  expect(await kept('microquant.git.github.com.token')).toEqual([TOKEN, TOKEN]);
  expect(await inIndexedDb(page, TOKEN)).toEqual({ databases: expect.arrayContaining([expect.any(String)]), holding: [] });
  await dialog.getByRole('button', { name: 'Commit and push' }).click();
  await expect(dialog.getByTestId('push-outcome')).toContainText('Nothing to push: main already has the workspace as it is.');
  expect(commits).toHaveLength(2);

  // The repo pushed opens from its link, and computes in its sandbox
  const context = await newContext(github.options);
  const other = await context.newPage();
  await openFromLink(other);
  await expect(other.getByTestId('sandbox-banner')).toContainText(`from the repo github.com/ada/dagboards at main, commit ${commits.at(-1)!.sha.slice(0, 7)}`);
  await computed(other);
});

/**
 * The repo's dagboard, which gets its prices from a brick of the repo's own, copied to the
 * workspace in a context of the fake GitHub, where it pins that brick to the repo's commit and
 * computes: the page, the fake GitHub, and the first close.
 */
async function copiedRepo(
  page: Page, newContext: (options?: BrowserContextOptions) => Promise<BrowserContext>, fakeHosts: FakeHosts, testInfo: TestInfo, kept?: FakeGitHub,
): Promise<{ other: Page; github: Awaited<ReturnType<typeof fakeGithub>>; before: number }> {
  // The repo's dagboard gets its prices from a brick of the repo's own
  const shared = await sharedRepo(page, testInfo);
  const text = new TextDecoder().decode(shared.get(DGB));
  const files = new Map([
    ...shared,
    [DGB, encoded(text.replace(HLOC, '"workspace/prices"'))],
    ['workspace/prices.py', encoded(PRICES_BRICK)],
  ]);
  const github = await fakeGithub(fakeHosts, [{ sha: COMMIT, message: 'Share the workspace', files }], [], kept);
  const context = await newContext(github.options);
  const other = await context.newPage();
  await addRepo(other);
  await other.goto('/dagboards');
  await other.getByRole('link', { name: 'Prices and indicators' }).first().getByText('Prices and indicators', { exact: true }).click();
  await other.getByTestId('read-only-source-banner').getByTestId('save-copy-to').click();
  await (await opened(other.getByTestId('save-copy-dialog'))).getByRole('button', { name: 'Trust and save a copy' }).click();
  await expect(other).toHaveURL(/^[^?]*\/dagboards\/Prices%20and%20indicators(\?|$)/);
  await computed(other);
  // The view's tips show on the first dagboard the user opens. Turned off, no tip of edit mode or
  // the graph lies over a box that a test clicks there
  await other.locator('[data-tip-set="dagboard-view"]').getByRole('button', { name: "Don't show tips" }).click();
  return { other, github, before: await firstClose(other) };
}

/**
 * Publishes the user's commit on the Prices dagboard's brick, as editedCopy() makes it, to a branch
 * of a repo of ada's, here the repo itself, with the token Share via git keeps: the
 * user's commit is the repo's, which the saved dagboard moves to, and computes.
 */
async function published(page: Page, github: Awaited<ReturnType<typeof fakeGithub>>, before: number, testInfo: TestInfo): Promise<void> {
  await page.locator('[data-tour="dagboard-toolbar-edit"]').click();
  await showView(page, 'Graph');
  await page.getByRole('group', { name: '3 prices', exact: true }).click({ button: 'right' });
  await page.getByText('Publish my changes…').click();
  const publishing = page.getByTestId('publish-git-branch');
  await expect(publishing.getByTestId('publish-git-branch-commits')).toHaveText('Change prices');
  await publishing.getByTestId('publish-git-branch-repo').fill('https://github.com/ada/dagboards');
  await publishing.getByTestId('host-token').fill(TOKEN);
  await publishing.getByTestId('publish-git-branch-save').click();
  await expect(publishing.getByTestId('publish-git-branch-done')).toContainText(`Published to ${BRANCH} of ada/dagboards`);
  const pushed = github.branches[BRANCH]!;
  expect(github.writes).toEqual(['POST /git/blobs', 'POST /git/trees', 'POST /git/commits', 'POST /git/refs']);
  await expect(publishing.getByRole('link', { name: pushed.slice(0, 7) })).toHaveAttribute('href', `https://github.com/ada/dagboards/commit/${pushed}`);
  await publishing.getByRole('button', { name: 'Close' }).click();
  await save(page);
  await page.reload();
  await computed(page);
  await showView(page, 'Dagboard');
  await expect.poll(() => firstClose(page)).toBeCloseTo(before * 2, 1);
  const { exported } = await exportWorkspace(page, testInfo);
  expect(new TextDecoder().decode(exported[DGB])).toContain(`github.com/ada/dagboards@${pushed}/prices`);
}

/**
 * The repo's dagboard's copy, as copiedRepo() makes it, with the repo's brick changed to double
 * the prices as a commit of the user's own, which the copy, saved, pins and computes.
 */
async function editedCopy(
  page: Page, newContext: (options?: BrowserContextOptions) => Promise<BrowserContext>, fakeHosts: FakeHosts, testInfo: TestInfo, kept?: FakeGitHub,
): Promise<{ other: Page; github: Awaited<ReturnType<typeof fakeGithub>>; before: number }> {
  const { other, github, before } = await copiedRepo(page, newContext, fakeHosts, testInfo, kept);

  // In edit mode, the brick's change is a commit of the user's own, which the dagboard moves to
  await other.locator('[data-tour="dagboard-toolbar-edit"]').click();
  await showView(other, 'Graph');
  await other.getByRole('group', { name: '3 prices', exact: true }).click({ button: 'right' });
  await other.getByText('Edit this brick…').click();
  const editing = other.getByTestId('edit-git-brick');
  await expect(editing).toContainText(`prices is in github.com/ada/dagboards at commit ${COMMIT.slice(0, 7)}`);
  const code = editing.getByRole('textbox', { name: 'Code editor' });
  await expect(editing.locator('.view-lines')).toContainText('Made-up prices');
  await code.focus();
  await selectAll(other);
  await other.keyboard.insertText(FORKED_BRICK);
  await editing.getByTestId('edit-git-brick-save').click();
  await expect(editing).toHaveCount(0);
  await save(other);
  await other.reload();
  await computed(other);
  await expect(other.locator('[data-tour="dagboard-error-details-button"]')).toHaveCount(0);
  await showView(other, 'Dagboard');
  await expect.poll(() => firstClose(other)).toBeCloseTo(before * 2, 1);
  return { other, github, before };
}

test("a git library's brick, edited in the workspace's copy of its dagboard, is a commit of the user's own on the repo's, which the dagboard pins, and which computes, and computes again in another context restored from the backup, with GitHub out of reach", async ({ page, newContext, fakeHosts }, testInfo) => {
  const { other, before } = await editedCopy(page, newContext, fakeHosts, testInfo);

  // The backup pins the user's commit, marked local, and carries its git objects
  const { backup, exported } = await exportWorkspace(other, testInfo);
  const [pinned] = JSON.parse(new TextDecoder().decode(exported[REPO_LOCK])).commits;
  expect(pinned).toEqual({
    repo: 'github.com/ada/dagboards', commit: expect.stringMatching(/^[0-9a-f]{40}$/), tree: expect.stringMatching(/^[0-9a-f]{40}$/), local: true,
    branch: BRANCH, base: { commit: COMMIT, tree: expect.stringMatching(/^[0-9a-f]{40}$/) },
  });
  expect(pinned.commit).not.toBe(COMMIT);
  expect(new TextDecoder().decode(exported[DGB])).toContain(`github.com/ada/dagboards@${pinned.commit}/prices`);

  // Another context, whose GitHub answers nothing, restores it, and computes with the user's change
  const { page: third, asked } = await restoreOffline(newContext, fakeHosts, backup);
  await expect.poll(() => firstClose(third)).toBeCloseTo(before * 2, 1);
  expect(asked).toEqual([]);
});

// More than 2 minutes in Chromium, so the daily run alone has it
test("a git library's brick, edited in the workspace's copy of its dagboard, is published to a branch of a repo of the user's, with the token Share via git keeps, and the dagboard then pins the commit pushed", { tag: '@daily' }, async ({ page, newContext, fakeHosts }, testInfo) => {
  const { other, github, before } = await editedCopy(page, newContext, fakeHosts, testInfo);
  expect(github.writes).toEqual([]);

  await published(other, github, before, testInfo);
});

// More than 2 minutes in Chromium, so the daily run alone has it
test("a git library's brick, edited in the workspace's copy of its dagboard, is published from another context restored from the backup, which keeps the user's commits back to the repo's", { tag: '@daily' }, async ({ page, newContext, fakeHosts, browserName }, testInfo) => {
  // Python starts in three contexts, which takes Chromium close to the three minutes a test has,
  // and Firefox past them. WebKit's tests here have three times that already
  test.slow(browserName !== 'webkit', 'Python starts in three contexts');
  const kept = new FakeGitHub();
  kept.token = TOKEN;
  const { other, github, before } = await editedCopy(page, newContext, fakeHosts, testInfo, kept);

  // Another context of the same GitHub restores the backup, and computes with the user's change
  const { backup } = await exportWorkspace(other, testInfo);
  const third = await (await newContext(github.options)).newPage();
  await restore(third, kept, backup);
  await expect.poll(() => firstClose(third)).toBeCloseTo(before * 2, 1);
  expect(github.writes).toEqual([]);

  await published(third, github, before, testInfo);
});

// More than 2 minutes in Chromium, so the daily run alone has it
test("a git library's brick, edited in the workspace's copy of its dagboard, moves to the repo's next tag once the user reviews its diff from the commit the change starts on, which shows the change it leaves out, unmerged, and the dagboard computes", { tag: '@daily' }, async ({ page, newContext, fakeHosts }, testInfo) => {
  const { other, github } = await editedCopy(page, newContext, fakeHosts, testInfo);

  // The repo's commit the change starts on is v1.0.0, and its next, v1.1.0, rounds the prices
  const files = github.commits[0]!.files;
  github.commits.push({ sha: NEXT, message: 'Round the prices', files: new Map([...files, ['workspace/prices.py', encoded(PRICES_BRICK.replace(ROUNDED[0], ROUNDED[1]))]]) });
  github.tags.push({ name: 'v1.1.0', commit: NEXT }, { name: 'v1.0.0', commit: COMMIT });

  // In edit mode, Replace brick… offers the change's base and v1.1.0, each without the change
  await other.locator('[data-tour="dagboard-toolbar-edit"]').click();
  const replacing = await replaceBrick(other, 'prices');
  await replacing.getByPlaceholder('Pick a brick').click();
  await expect(other.getByRole('option', { name: 'v1.0.0, the version your change starts on, without it' })).toBeVisible();
  await other.getByRole('option', { name: 'v1.1.0, the newest v1' }).click();

  // The review is of what v1.1.0 changes from v1.0.0, and shows the change it leaves out
  const review = other.getByRole('dialog', { name: 'Review and trust github.com/ada/dagboards at v1.1.0' });
  await expect(review).toContainText('What changed in github.com/ada/dagboards from v1.0.0, which your change starts on, to v1.1.0.');
  await expect(review.getByTestId('trust-file')).toHaveText(['workspace/prices.pychanged']);
  await expect(review.getByTestId('trust-code')).toContainText(`+${ROUNDED[1]}`);
  await expect(review).toContainText('Round the prices');
  const mine = review.getByTestId('version-local-changes');
  await expect(mine).toContainText('Your change, which v1.1.0 leaves out');
  await expect(mine).toContainText('frequency) * 2');
  await review.getByRole('button', { name: 'Trust and move to v1.1.0' }).click();
  await expect(review).toHaveCount(0);
  await expect(replacing).toHaveCount(0);

  // Saved and reloaded, the dagboard pins v1.1.0, without the change, and computes
  await save(other);
  await other.reload();
  await computed(other);
  await expect(other.locator('[data-tour="dagboard-error-details-button"]')).toHaveCount(0);
  const { exported } = await exportWorkspace(other, testInfo);
  expect(new TextDecoder().decode(exported[DGB])).toContain(`github.com/ada/dagboards@${NEXT}/prices`);
});

test("a pinned git brick's code opens read-only, with its commit and Copy the code, and its page too, and in edit mode Edit this brick, which commits and repins", async ({ page, newContext, fakeHosts, browserName }, testInfo) => {
  const { other } = await copiedRepo(page, newContext, fakeHosts, testInfo);
  // Only Chromium's tests may read the clipboard: Firefox and WebKit know no such permissions
  const readsClipboard = browserName === 'chromium';
  if (readsClipboard) {
    await other.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  }
  await other.locator('[data-tour="dagboard-toolbar-edit"]').click();
  await showView(other, 'Graph');
  const viewCode = async () => {
    await other.getByRole('group', { name: '3 prices', exact: true }).click({ button: 'right' });
    await other.getByText('View Code').click();
    return other.getByTestId('pinned-brick-code');
  };

  // Read-only over the dagboard, with the repo's commit, and its code to copy
  const pinned = await viewCode();
  const banner = pinned.getByTestId('pinned-brick-banner');
  await expect(banner).toContainText(`It's github.com/ada/dagboards's Logic Brick at commit ${COMMIT.slice(0, 7)}. Its code never changes`);
  await expect(pinned.locator('.view-lines')).toContainText('Made-up prices');
  await pinned.getByRole('textbox', { name: 'Code editor' }).focus();
  await other.keyboard.insertText('typed in');
  await expect(pinned.locator('.view-lines')).not.toContainText('typed in');
  await banner.getByTestId('copy-brick-code').click();
  await expect(banner.getByTestId('copy-brick-code')).toHaveText('Copied');
  if (readsClipboard) {
    expect(await other.evaluate(() => navigator.clipboard.readText())).toContain('Made-up prices');
  }

  // Its page, read-only too, offers no Edit this brick, which needs a dagboard, and no Save, but Run
  const [brickPage] = await Promise.all([other.waitForEvent('popup'), pinned.getByRole('button', { name: 'Open its page' }).click()]);
  await expect(brickPage.getByTestId('pinned-brick-banner')).toContainText("To change it, choose Edit this brick… on its node in a dagboard's edit mode");
  await expect(brickPage.getByTestId('pinned-brick-edit')).toHaveCount(0);
  await expect(brickPage.locator('[data-tour="function-run"]')).toBeVisible();
  await expect(brickPage.locator('[data-tour="function-save"]')).toHaveCount(0);
  await expect(brickPage.locator('.view-lines')).toContainText('Made-up prices');
  await brickPage.getByRole('textbox', { name: 'Code editor' }).focus();
  await brickPage.keyboard.insertText('typed in');
  await expect(brickPage.locator('.view-lines')).not.toContainText('typed in');
  await brickPage.close();

  // Edit this brick from it makes a commit of the user's own, which the dagboard moves to
  await banner.getByTestId('pinned-brick-edit').click();
  const editing = other.getByTestId('edit-git-brick');
  await expect(editing.locator('.view-lines')).toContainText('Made-up prices');
  await editing.getByRole('textbox', { name: 'Code editor' }).focus();
  await selectAll(other);
  await other.keyboard.insertText(FORKED_BRICK);
  await editing.getByTestId('edit-git-brick-save').click();
  await expect(editing).toHaveCount(0);
  await expect((await viewCode()).getByTestId('pinned-brick-banner')).toContainText(', a commit of your own. Its code never changes');
  await other.keyboard.press('Escape');

  // The node editor's Code opens at its top, though the modals share one whose scroll the node
  // editor leaves where it was scrolled to reach its Code, in a window too short for it
  await other.setViewportSize({ width: 1280, height: 600 });
  await other.getByRole('group', { name: '3 prices', exact: true }).click({ button: 'right' });
  await other.getByText('Edit Logic Brick').click();
  const nodeEditor = other.getByRole('dialog').filter({ has: other.locator('[data-tour="node-editor-save-button"]') });
  const scrolled = (element: Element) => {
    let top = 0;
    for (let at = element.parentElement; at; at = at.parentElement) top += at.scrollTop;
    return top;
  };
  await nodeEditor.locator('[data-tour="node-editor-save-button"]').scrollIntoViewIfNeeded();
  expect(await nodeEditor.locator('[data-tour="node-editor-save-button"]').evaluate(scrolled)).toBeGreaterThan(0);
  await nodeEditor.getByRole('button', { name: 'View Code', exact: true }).click();
  await expect(other.getByTestId('pinned-brick-banner')).toBeVisible();
  expect(await other.getByTestId('pinned-brick-code').evaluate(scrolled)).toBe(0);
});

// More than 2 minutes in Chromium, so the daily run alone has it
test("a git library's brick, edited in the workspace's copy of its dagboard, goes with the GitHub repo the workspace is kept in, and computes in another context that opens the repo with the library's repo out of reach", { tag: '@daily' }, async ({ page, newContext, fakeHosts }, testInfo) => {
  const kept = new FakeGitHub();
  kept.token = TOKEN;
  const repo = kept.repo('ada/workspace');
  const { other, before } = await editedCopy(page, newContext, fakeHosts, testInfo, kept);

  // Kept in the repo, empty until its first sync, which gives the branch its README first, so the
  // repo holds the user's commit as a ref beside the branch, and then the rest, with the commit's
  // tree in the lock, and no pack of its git objects
  await other.goto('/dagboards');
  await openSettings(other, 'sidebar');
  await keepInRepo(other, 'ada/workspace', TOKEN);
  expect(kept.paths(repo)).toContain(DGB);
  expect(kept.paths(repo).filter((path) => path.startsWith(GIT_FOLDER))).toEqual([]);
  const [pinned] = JSON.parse(kept.text(repo, REPO_LOCK)!).commits;
  expect(pinned).toEqual({
    repo: 'github.com/ada/dagboards', commit: expect.stringMatching(/^[0-9a-f]{40}$/), tree: expect.stringMatching(/^[0-9a-f]{40}$/), local: true,
    branch: BRANCH, base: { commit: COMMIT, tree: expect.stringMatching(/^[0-9a-f]{40}$/) }, library: 'workspace',
  });
  const refs = kept.refs(repo, FORK_REFS);
  expect(Object.keys(refs)).toEqual([`${FORK_REFS}${BRANCH}`]);
  // The ref's copy names the commit the lock pins
  expect(JSON.parse(kept.fileAt(repo, `${FORK_REFS}${BRANCH}`, '.dagboard-fork.json')!)).toMatchObject({ commit: pinned.commit });
  // The dagboard names the brick by the library the lock gives that commit
  expect(kept.text(repo, DGB)).toContain('"workspace/prices"');

  // Another context, with the token, opens the repo, and computes with the user's change, which
  // nothing read from the library's repo
  const asked: string[] = [];
  const third = await (await newContext(await fakeHosts(GIT_HOSTS, (url, request, sent) => {
    if (url.href.startsWith(KEPT_API)) return repoAnswer(kept, url, request, sent);
    asked.push(url.href);
    return { status: 503, headers: { 'access-control-allow-origin': '*' }, body: 'GitHub is out of reach' };
  }))).newPage();
  await third.goto('/dagboards');
  await openSettings(third, 'sidebar');
  await keepInRepo(third, 'ada/workspace', TOKEN);
  await third.keyboard.press('Escape');
  await third.goto('/dagboards/Prices%20and%20indicators');
  await computed(third);
  await expect.poll(() => firstClose(third)).toBeCloseTo(before * 2, 1);
  expect(asked).toEqual([]);
  // Whose sync, which read the user's commit from its ref, left the ref where it was, and wrote no pack
  expect(kept.refs(repo, FORK_REFS)).toEqual(refs);
  expect(kept.paths(repo).filter((path) => path.startsWith(GIT_FOLDER))).toEqual([]);
});

// The Prices sample's dagboard, in a repo shared from the workspace
const DGB = 'dagboards/Prices and indicators.dgb';
// The library's brick the Prices sample gets its prices from, as its dagboard names it, and a brick
// of the repo's own in its place, whose last line the next commit changes
const HLOC = '"examples/feeds.mock.pseudorandom_hloc"';
const ROUNDED = ['    return hloc(id, start_date, end_date, frequency)\n', '    return hloc(id, start_date, end_date, frequency).round(2)\n'] as const;
const PRICES_BRICK = `import datetime

import pandas
from examples.feeds.mock.pseudorandom_hloc import handle as hloc


def handle(id: str, start_date: datetime.date, end_date: datetime.date, frequency: str = 'D') -> pandas.Series:
    '''Made-up prices, from the examples' random walk.'''
${ROUNDED[0]}`;

const RENAMED = 'Prices from the next commit';

/** Selects all of the focused editor's code. */
async function selectAll(page: Page): Promise<void> {
  // Monaco takes the platform from the user agent, which is a Mac's in Playwright's WebKit on any system
  const mac = await page.evaluate(() => navigator.userAgent.includes('Macintosh'));
  await page.keyboard.press(mac ? 'Meta+A' : 'Control+A');
}

/** Opens Replace brick… on the graph's box of the brick `name`, in edit mode. */
async function replaceBrick(page: Page, name: string) {
  await showView(page, 'Graph');
  await page.locator('[data-tour="dagboard-graph-pane"] [data-box-place]').filter({ hasText: name }).first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Replace brick…' }).click();
  return opened(page.getByRole('dialog', { name: 'Replace brick' }));
}

/** Saves the dagboard from edit mode's Unsaved changes, once its form has opened. */
async function save(page: Page): Promise<void> {
  await page.getByRole('group', { name: 'Unsaved changes' }).getByRole('button', { name: 'Save' }).click();
  const button = page.locator('[data-tour="save-dashboard-form-save-button"]');
  await opened(page.getByRole('dialog').filter({ has: button }));
  await button.click();
  await expect(page.getByRole('group', { name: 'Unsaved changes' })).toHaveCount(0);
}

const RSI = '"examples/ta.relative_strength_index"';
const RSI_BRICK = `import pandas
from examples.ta.relative_strength_index import handle as rsi


def handle(ts: pandas.Series, window: int = 14) -> pandas.Series:
    '''The examples' RSI.'''
    return rsi(ts, window)
`;

// The brick as the user changes it, which doubles the prices: its function on one line, since
// Monaco indents what's typed after a colon. It doesn't import its library's other modules yet.
// Firefox gets it twice, as Playwright's insertText of several lines does there, where a person's
// typing or paste doesn't; both copies compute the same.
const FORKED_BRICK = `import datetime
import pandas
from examples.feeds.mock.pseudorandom_hloc import handle as hloc
def handle(id: str, start_date: datetime.date, end_date: datetime.date, frequency: str = 'D') -> pandas.Series: return hloc(id, start_date, end_date, frequency) * 2
`;
