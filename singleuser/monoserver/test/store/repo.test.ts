// The workspace kept in a branch of a repo on GitHub, over its fake (repo-fakes.ts) and
// workspaces in fake-indexeddb: an empty repo gets the workspace, and one that keeps a workspace
// opens as it is in another browser; a repo with other files is refused; each sync is one commit,
// whose message names what was saved, and a sync that finds nothing new reads the ref alone and
// writes nothing; another device's commit comes in, and one change on both sides keeps both; two
// devices keep their own theme and tips, and share the favourites; a
// branch that moves while the sync commits, one GitHub's rules protect, a token GitHub refuses, a
// repo or branch that isn't there, a token that can't write, and a file over the limit, which
// stays in the browser. Also
// Storage's RepoToken, UseRepo and Share for a repo, the first sync that names a new workspace's
// library, and each commit's message. GitLab's are in
// repo-gitlab.test.ts.

import { Code, RpcError } from '@microquant/contracts/rpc';
import { STORAGE_REPO_TOKEN, STORAGE_SHARE, STORAGE_SYNC, STORAGE_USE_BROWSER, STORAGE_USE_REPO, type StorageRepo } from '@microquant/contracts/storage';
import { beforeEach, describe, expect, it } from 'vitest';
import { commitMessage, Repos } from '../../src/store/repo/index.ts';
import { StorageService } from '../../src/store/index.ts';
import { DAGBOARD, dagboardUsing, saveSettings, searchMetadata, SETTINGS_ID, USER_SETTINGS, type Workspace } from '../bundles/fixtures.ts';
import { Clock } from './folder-fakes.ts';
import { device, tab, type Tab } from './folder-fixtures.ts';
import { FakeGitHub } from './repo-fakes.ts';

let clock: Clock;
let github: FakeGitHub;
beforeEach(() => {
  clock = new Clock();
  github = new FakeGitHub({ clock: clock.ms });
});

const bytes = (text: string) => new TextEncoder().encode(text);

async function rejection(promise: Promise<unknown>): Promise<RpcError> {
  const err = await promise.then(() => undefined, (e: unknown) => e);
  expect(err).toBeInstanceOf(RpcError);
  return err as RpcError;
}

const save = (ws: Workspace, id: string, tabName: string) =>
  ws.store.save({ type: DAGBOARD, id, object: { ...dagboardUsing(), tabs: [{ name: tabName }] }, searchMetadata: searchMetadata(id) });

const tabsOf = async (ws: Workspace, id: string) =>
  ((await ws.store.get(DAGBOARD, id))?.object as { tabs?: { name: string }[] } | undefined)?.tabs?.map(({ name }) => name);

const tabsIn = (repo: StorageRepo, id: string) =>
  (JSON.parse(github.text(repo, `dagboards/${id}.dgb`) ?? '{}') as { dagboard?: { tabs?: { name: string }[] } }).dagboard?.tabs?.map(({ name }) => name);

// A dagboard's .dgb, edited on another device and committed to the branch
async function editInRepo(repo: StorageRepo, id: string, tabName: string): Promise<void> {
  const dgb = JSON.parse(github.text(repo, `dagboards/${id}.dgb`)!) as { dagboard: { tabs: { name: string }[] } };
  dgb.dagboard.tabs = [{ name: tabName }];
  await github.commit(repo, `Edit ${id} elsewhere`, { [`dagboards/${id}.dgb`]: `${JSON.stringify(dgb, null, 2)}\n` });
}

const stamp = () => clock.now().toISOString().replace(/:/g, '-');

// A tab on a device of its own, over the fake's repos
const tabOver = (repos = github.repos()): Tab => tab(device(), clock, { repos });

// A tab whose workspace is kept in a new, empty repo, with two dagboards and a data file
async function synced(): Promise<{ a: Tab; repo: StorageRepo }> {
  const a = tabOver();
  await save(a, 'D1', 'one');
  await save(a, 'D2', 'two');
  await a.store.write({ data: [{ path: 'prices.csv', bytes: bytes('close\n1\n') }] });
  const repo = github.repo('ada/dagboards');
  await a.useRepo(repo);
  clock.tick();
  return { a, repo };
}

describe('a workspace kept in a GitHub repo', () => {
  it('fills an empty repo with the workspace, the README first, and says where it is kept', async () => {
    const { a, repo } = await synced();

    expect(github.paths(repo)).toEqual(expect.arrayContaining([
      '.dagboard/lock.json', '.gitignore', 'README.md', 'dagboards/D1.dgb', 'dagboards/D2.dgb', 'data/prices.csv', 'pyproject.toml',
    ]));
    expect(tabsIn(repo, 'D1')).toEqual(['one']);
    expect(github.text(repo, 'data/prices.csv')).toBe('close\n1\n');
    // The README's commit, and the rest's
    expect(github.log(repo)).toEqual([`Save dagboards "D1" and "D2" and data file "prices.csv"`, expect.any(String)]);
    expect(await a.driver.status()).toMatchObject({
      location: 'folder', folder: 'github.com/ada/dagboards', repo: { host: 'github.com', path: 'ada/dagboards', branch: 'main' }, access: 'granted',
      lastSync: expect.any(String), conflicts: 0, skipped: 0,
    });
  });

  it('opens a repo that keeps a workspace as it is, in another browser', async () => {
    const { repo } = await synced();
    const b = tabOver();

    await b.useRepo(repo);

    expect(await tabsOf(b, 'D1')).toEqual(['one']);
    expect(await tabsOf(b, 'D2')).toEqual(['two']);
    expect(await b.store.dataPaths()).toEqual(['prices.csv']);
    expect(github.log(repo)).toHaveLength(2);
  });

  it('refuses a repo that has other files and no workspace, choosing nothing', async () => {
    const a = tabOver();
    await save(a, 'D1', 'one');
    const repo = github.repo('ada/website', { 'index.html': '<p>Hi</p>', 'README.md': '# Site' });

    expect((await rejection(a.useRepo(repo))).code).toBe(Code.FAILED_PRECONDITION);
    expect(await a.driver.status()).toEqual({ location: 'browser' });
    expect(github.paths(repo)).toEqual(['README.md', 'index.html']);
  });

  it('commits each save as one commit, named by what was saved', async () => {
    const { a, repo } = await synced();

    await save(a, 'D1', 'uno');
    expect(await a.driver.sync()).toMatchObject({ written: ['dagboards/D1.dgb'] });
    await a.store.delete(DAGBOARD, 'D2');
    clock.tick();
    await a.driver.sync();

    expect(github.log(repo).slice(0, 2)).toEqual(['Remove dagboard "D2"', 'Save dagboard "D1"']);
    expect(tabsIn(repo, 'D1')).toEqual(['uno']);
    expect(github.paths(repo)).not.toContain('dagboards/D2.dgb');
  });

  it('reads the ref alone and writes nothing when nothing changed, in a later sync and in the next tab', async () => {
    const { a, repo } = await synced();
    github.requests.length = 0;

    expect(await a.driver.sync()).toMatchObject({ written: [], removed: [], imported: [], deleted: [] });
    expect(github.requests).toEqual(['GET /repos/ada/dagboards/git/ref/heads/main']);

    // Another browser reads the tree once, and the files it compares by content, and then the ref alone
    const b = tabOver();
    await b.useRepo(repo);
    github.requests.length = 0;
    clock.tick();
    expect(await b.driver.sync()).toMatchObject({ written: [], imported: [] });
    expect(github.requests).toEqual(['GET /repos/ada/dagboards/git/ref/heads/main']);
    expect(github.log(repo)).toHaveLength(2);
  });

  it("brings another device's commit in, and keeps both sides of a file changed on both, the older as a conflict copy", async () => {
    const { a, repo } = await synced();
    await editInRepo(repo, 'D2', 'Elsewhere');
    clock.tick();
    await editInRepo(repo, 'D1', 'Elsewhere');
    const elsewhere = github.text(repo, 'dagboards/D1.dgb');
    clock.tick();
    await save(a, 'D1', 'Here');
    clock.tick();

    const report = await a.driver.sync();

    expect(report).toMatchObject({ imported: ['dagboards/D2.dgb'], conflicts: [`conflicts/${stamp()}/dagboards/D1.dgb`] });
    expect(await tabsOf(a, 'D2')).toEqual(['Elsewhere']);
    expect(await tabsOf(a, 'D1')).toEqual(['Here']);
    expect(tabsIn(repo, 'D1')).toEqual(['Here']);
    expect(github.text(repo, `conflicts/${stamp()}/dagboards/D1.dgb`)).toBe(elsewhere);
    expect(github.log(repo)[0]).toBe('Save dagboard "D1"');
  });

  it("keeps each device's own settings, such as its theme and tips, out of the repo, and shares the workspace's favourites", async () => {
    const { a, repo } = await synced();
    const settingsOf = async (t: Tab) => (await t.store.get(USER_SETTINGS, SETTINGS_ID)).object;
    const favourites = (...ids: string[]) => ids.map((id) => `dashboard:_root._private.${id}`);
    await saveSettings(a, { userSettings: { favourites: favourites('D1'), siteAppearance: { colorScheme: 'dark', styles: { tipsOff: true } } } });
    clock.tick();
    expect(await a.driver.sync()).toMatchObject({ written: ['.dagboard/settings/user.json'] });
    expect(JSON.parse(github.text(repo, '.dagboard/settings/user.json')!)).toEqual({ id: SETTINGS_ID, userSettings: { favourites: ['dagboard:D1'] } });

    // B takes A's favourite, and none of A's theme or tips, and picks its own, which commits nothing
    const b = tabOver();
    await b.useRepo(repo);
    expect(await settingsOf(b)).toMatchObject({ favourites: favourites('D1'), siteAppearance: null });
    const commits = github.log(repo).length;
    await saveSettings(b, { userSettings: { favourites: favourites('D1'), siteAppearance: { colorScheme: 'light', styles: { seenTips: ['home'] } } } });
    clock.tick();
    expect(await b.driver.sync()).toMatchObject({ written: [] });
    expect(github.log(repo)).toHaveLength(commits);

    // A stars D2, which B takes, keeping its own theme and tips
    await saveSettings(a, { userSettings: { favourites: favourites('D1', 'D2'), siteAppearance: { colorScheme: 'dark', styles: { tipsOff: true } } } });
    clock.tick();
    expect(await a.driver.sync()).toMatchObject({ written: ['.dagboard/settings/user.json'] });
    clock.tick();
    expect(await b.driver.sync()).toMatchObject({ imported: ['.dagboard/settings/user.json'] });
    expect(await settingsOf(b)).toMatchObject({ favourites: favourites('D1', 'D2'), siteAppearance: { colorScheme: 'light', styles: { seenTips: ['home'] } } });

    // and B's next pick stays B's
    await saveSettings(b, { userSettings: { favourites: favourites('D1', 'D2'), siteAppearance: { colorScheme: 'dark', styles: { seenTips: ['home', 'edit'] } } } });
    clock.tick();
    expect(await b.driver.sync()).toMatchObject({ written: [] });
    clock.tick();
    expect(await a.driver.sync()).toMatchObject({ imported: [] });
    expect(await settingsOf(a)).toMatchObject({ favourites: favourites('D1', 'D2'), siteAppearance: { colorScheme: 'dark', styles: { tipsOff: true } } });
    expect(await settingsOf(a)).not.toHaveProperty('siteAppearance.styles.seenTips');
  });

  it('records nothing when the branch moves while it commits, and the next sync merges the move', async () => {
    const { a, repo } = await synced();
    await save(a, 'D1', 'Here');
    // Another device commits between the sync's read and its commit
    github.fail = (request) => {
      if (request.method === 'POST' && request.url.endsWith('/git/trees')) {
        github.fail = undefined;
        void github.commit(repo, 'Add notes elsewhere', { 'data/notes.csv': 'a\n' });
      }
      return undefined;
    };
    clock.tick();

    expect((await rejection(a.driver.sync())).code).toBe(Code.ABORTED);
    expect(tabsIn(repo, 'D1')).toEqual(['one']);
    expect(a.timers.pending).toBeGreaterThan(0);

    clock.tick();
    expect(await a.driver.sync()).toMatchObject({ written: ['dagboards/D1.dgb'], imported: ['data/notes.csv'] });
    expect(tabsIn(repo, 'D1')).toEqual(['Here']);
    expect(await a.store.dataPaths()).toEqual(['notes.csv', 'prices.csv']);
    expect(github.log(repo).slice(0, 2)).toEqual(['Save dagboard "D1"', 'Add notes elsewhere']);
  });

  it("says GitHub's rules refused the commit, and doesn't sync again for it, on a branch they protect, and commits once they allow it", async () => {
    const { a, repo } = await synced();
    await save(a, 'D1', 'Here');
    const refused = { message: 'Repository rule violations found\n\nChanges must be made through a pull request.\n\n' };
    github.fail = (request) => (request.method === 'PATCH' ? new Response(JSON.stringify(refused), { status: 422 }) : undefined);
    clock.tick();

    expect(await rejection(a.driver.sync())).toMatchObject({
      code: Code.PERMISSION_DENIED, message: expect.stringContaining('("Repository rule violations found Changes must be made through a pull request")'),
    });
    // The sync the save scheduled is refused too, and no other one follows
    const settle = async (ms: number) => {
      a.timers.advance(ms);
      await a.settled();
    };
    await settle(1_000);
    const sent = github.requests.length;
    await settle(10_000);
    expect(github.requests.length).toBe(sent);
    expect(tabsIn(repo, 'D1')).toEqual(['one']);

    github.fail = undefined;
    clock.tick();
    expect(await a.driver.sync()).toMatchObject({ written: ['dagboards/D1.dgb'] });
    expect(tabsIn(repo, 'D1')).toEqual(['Here']);
  });

  it("says to wait, keeping the token, when GitHub's secondary limit stops a sync's writes", async () => {
    const { a, repo } = await synced();
    await save(a, 'D1', 'Here');
    github.fail = (request) => request.method === 'POST' && request.url.endsWith('/git/trees')
      ? new Response(JSON.stringify({ message: 'You have exceeded a secondary rate limit.' }), { status: 403, headers: { 'X-RateLimit-Remaining': '4870', 'Retry-After': '60' } })
      : undefined;
    clock.tick();

    expect(await rejection(a.driver.sync())).toMatchObject({ code: Code.RESOURCE_EXHAUSTED, message: expect.stringContaining('Try again in a minute.') });
    expect(tabsIn(repo, 'D1')).toEqual(['one']);
    github.fail = undefined;
    clock.tick();
    expect(await a.driver.sync()).toMatchObject({ written: ['dagboards/D1.dgb'] });
    expect(tabsIn(repo, 'D1')).toEqual(['Here']);
  });

  it('stops a sync once GitHub refuses the token, drops it, and catches up once the window gives another', async () => {
    const repos = github.repos();
    const a = tabOver(repos);
    await save(a, 'D1', 'one');
    const repo = github.repo('ada/dagboards');
    await a.useRepo(repo);
    await save(a, 'D1', 'two');
    github.token = 'github-token-2';
    clock.tick();

    const err = await rejection(a.driver.sync());

    expect(err.code).toBe(Code.UNAUTHENTICATED);
    expect(repos.signedIn('github.com')).toBe(false);
    expect(await a.driver.status()).toMatchObject({ access: 'prompt', skipped: 0 });
    expect(await a.driver.sync()).toBeUndefined();
    repos.setToken('github.com', 'github-token-2');
    expect(await a.driver.sync()).toMatchObject({ written: ['dagboards/D1.dgb'], skipped: [] });
    expect(tabsIn(repo, 'D1')).toEqual(['two']);
  });

  it('keeps a file over the limit in the browser alone, and counts it as skipped', async () => {
    const a = tabOver(github.repos({ fileLimit: 4096 }));
    await save(a, 'D1', 'one');
    await a.store.write({ data: [{ path: 'small.csv', bytes: bytes('a\n') }, { path: 'large.csv', bytes: bytes('a,b,c\n'.repeat(1000)) }] });
    const repo = github.repo('ada/dagboards');

    expect(await a.useRepo(repo)).toMatchObject({ skipped: ['data/large.csv'] });

    expect(github.paths(repo)).toContain('data/small.csv');
    expect(github.paths(repo)).not.toContain('data/large.csv');
    expect(await a.driver.status()).toMatchObject({ skipped: 1 });
    expect(await a.store.dataPaths()).toEqual(['large.csv', 'small.csv']);
  });

  it("can't keep the workspace in a repo without a token, or without the repos", async () => {
    const repos = new Repos({ fetch: github.fetch });
    const a = tabOver(repos);
    const repo = github.repo('ada/dagboards');
    expect((await rejection(a.useRepo(repo))).code).toBe(Code.PERMISSION_DENIED);
    expect(await a.driver.status()).toEqual({ location: 'browser' });

    const b = tab(device(), clock, {});
    expect((await rejection(b.useRepo(repo))).code).toBe(Code.FAILED_PRECONDITION);
  });
});

describe("Storage's methods for a repo", () => {
  const serviceOf = (t: Tab, repos: Repos) => new StorageService(t.store, t.driver, undefined, repos).methods();

  it("takes the window's token, keeps the workspace in the repo's default branch, and gives a dagboard's place in it", async () => {
    const repos = new Repos({ fetch: github.fetch });
    const a = tabOver(repos);
    await save(a, 'Prices', 'one');
    github.repo('ada/dagboards', undefined, { branch: 'trunk' });
    const storage = serviceOf(a, repos);

    expect((await rejection(storage[STORAGE_USE_REPO]({ host: 'github.com', path: 'ada/dagboards' }))).code).toBe(Code.PERMISSION_DENIED);
    await storage[STORAGE_REPO_TOKEN]({ host: 'github.com', token: github.token });
    expect(await storage[STORAGE_USE_REPO]({ host: 'github.com', path: ' ada/dagboards.git ' })).toMatchObject({
      location: 'folder', repo: { host: 'github.com', path: 'ada/dagboards', branch: 'trunk' },
      review: { first: { toFolder: expect.arrayContaining([{ kind: 'dagboard', name: 'Prices', path: 'dagboards/Prices.dgb' }]), toBrowser: [] } },
    });
    await storage[STORAGE_SYNC]({ confirm: true });

    expect(await storage[STORAGE_SHARE]({ dagboard: 'Prices' })).toEqual({
      where: 'repo', repo: { host: 'github.com', path: 'ada/dagboards', branch: 'trunk' }, access: 'granted', saved: true,
      commit: github.head({ host: 'github.com', path: 'ada/dagboards', branch: 'trunk' }),
    });
    await storage[STORAGE_REPO_TOKEN]({ host: 'github.com' });
    expect(await storage[STORAGE_SHARE]({ dagboard: 'Prices' })).toEqual({
      where: 'repo', repo: { host: 'github.com', path: 'ada/dagboards', branch: 'trunk' }, access: 'prompt',
    });
  });

  it("names a new workspace's library at its first sync, which leaves no settings file for the next sync to write, or for another repo's first sync to add", async () => {
    const repos = new Repos({ fetch: github.fetch });
    const a = tabOver(repos);
    await save(a, 'Prices', 'one');
    // This browser's own theme, which no file keeps
    await saveSettings(a, { userSettings: { siteAppearance: { colorScheme: 'dark' } } });
    const repo = github.repo('ada/dagboards');
    const storage = serviceOf(a, repos);
    await storage[STORAGE_REPO_TOKEN]({ host: 'github.com', token: github.token });

    expect(await storage[STORAGE_USE_REPO]({ host: 'github.com', path: 'ada/dagboards' })).toMatchObject({ review: {
      deleted: [], replaced: [], first: { toFolder: [{ kind: 'dagboard', name: 'Prices', path: 'dagboards/Prices.dgb' }], toBrowser: [] },
    } });
    await storage[STORAGE_SYNC]({ confirm: true });
    expect(github.paths(repo)).toContain('ada_dagboards/__init__.py');
    expect(github.paths(repo)).not.toContain('.dagboard/settings/user.json');
    const commits = github.log(repo).length;
    clock.tick();
    expect(await a.driver.sync()).toMatchObject({ written: [], imported: [] });
    expect(github.log(repo)).toHaveLength(commits);

    // Another repo, with the same files and a data file this browser doesn't have, has only that to add
    github.repo('ada/other', { ...Object.fromEntries(github.files(repo)), 'data/rates.csv': 'date,rate\n2026-11-02,1.08\n' });
    await storage[STORAGE_USE_BROWSER]({});
    expect(await storage[STORAGE_USE_REPO]({ host: 'github.com', path: 'ada/other' })).toMatchObject({ review: {
      deleted: [], replaced: [], first: { toFolder: [], toBrowser: [{ kind: 'data', name: 'rates.csv', path: 'data/rates.csv' }] },
    } });
  });

  it("refuses a repo the token can't see or write, a branch that isn't there, a host it doesn't know and a path that isn't a repo's", async () => {
    const repos = github.repos();
    const a = tabOver(repos);
    github.repo('ada/dagboards', { 'README.md': '# Dagboards\n' });
    github.repo('team/locked', undefined, { push: false });
    const storage = serviceOf(a, repos);
    const code = async (request: unknown) => (await rejection(storage[STORAGE_USE_REPO](request))).code;

    expect(await code({ host: 'github.com', path: 'ada/missing' })).toBe(Code.NOT_FOUND);
    const locked = await rejection(storage[STORAGE_USE_REPO]({ host: 'github.com', path: 'team/locked' }));
    expect([locked.code, locked.message]).toEqual([Code.PERMISSION_DENIED, expect.stringContaining('set Contents to Read and write')]);
    expect(await code({ host: 'github.com', path: 'ada/dagboards', branch: 'nope' })).toBe(Code.NOT_FOUND);
    // The tab holds no GitLab token
    expect(await code({ host: 'gitlab.com', path: 'ada/dagboards' })).toBe(Code.PERMISSION_DENIED);
    expect(await code({ host: 'example.com', path: 'ada/dagboards' })).toBe(Code.INVALID_ARGUMENT);
    expect(await code({ host: 'github.com', path: 'ada' })).toBe(Code.INVALID_ARGUMENT);
    expect(await a.driver.status()).toEqual({ location: 'browser' });
  });

  it("syncs a repo with its own token in place of the host's, sends none once GitHub refuses it, and the host's once it's forgotten", async () => {
    const repos = new Repos({ fetch: github.fetch });
    const a = tabOver(repos);
    await save(a, 'Prices', 'one');
    const repo = github.repo('ada/dagboards');
    const storage = serviceOf(a, repos);
    // The repo's own token alone, with none for the host
    await storage[STORAGE_REPO_TOKEN]({ host: 'github.com', path: 'Ada/Dagboards', token: github.token });
    expect(await storage[STORAGE_USE_REPO]({ host: 'github.com', path: 'ada/dagboards' })).toMatchObject({ location: 'folder' });
    await storage[STORAGE_SYNC]({ confirm: true });
    expect(await storage[STORAGE_SHARE]({ dagboard: 'Prices' })).toMatchObject({ where: 'repo', access: 'granted', saved: true });
    expect(repos.signedIn('github.com')).toBe(false);

    // GitHub now takes another token, which the host's is: the repo's own goes, and its syncs send no other
    github.token = 'github-token-2';
    await storage[STORAGE_REPO_TOKEN]({ host: 'github.com', token: 'github-token-2' });
    await save(a, 'Prices', 'two');
    clock.tick();
    expect((await rejection(a.driver.sync())).code).toBe(Code.UNAUTHENTICATED);
    expect(await a.driver.status()).toMatchObject({ access: 'prompt' });
    expect(repos.repoToken('github.com', 'ada/dagboards')).toBeUndefined();
    expect(repos.token('github.com')).toBe('github-token-2');
    expect(await a.driver.sync()).toBeUndefined();
    expect(tabsIn(repo, 'Prices')).toEqual(['one']);

    // Forgotten, the repo's calls send the host's
    await storage[STORAGE_REPO_TOKEN]({ host: 'github.com', path: 'ada/dagboards' });
    expect(repos.repoToken('github.com', 'ada/dagboards')).toBe('github-token-2');
    expect(await a.driver.sync()).toMatchObject({ written: ['dagboards/Prices.dgb'] });
    expect(tabsIn(repo, 'Prices')).toEqual(['two']);
  });

  it("takes a private source's own token by its repo's path, which leaves the host's and the syncs as they are", async () => {
    const repos = new Repos({ fetch: github.fetch });
    const a = tabOver(repos);
    await save(a, 'Prices', 'one');
    github.repo('ada/dagboards');
    const storage = serviceOf(a, repos);
    await storage[STORAGE_REPO_TOKEN]({ host: 'github.com', token: github.token });
    await storage[STORAGE_USE_REPO]({ host: 'github.com', path: 'ada/dagboards' });
    await storage[STORAGE_SYNC]({ confirm: true });
    const source = { host: 'github.com', path: 'acme/secret' } as const;

    await storage[STORAGE_REPO_TOKEN]({ host: 'github.com', path: 'Acme/Secret.git', token: 'read-only-token' });

    expect(repos.token('github.com')).toBe(github.token);
    expect(repos.sourceToken(source)).toBe('read-only-token');
    expect(repos.sourceToken({ host: 'github.com', path: 'ada/rates' })).toBe(github.token);
    expect(repos.sourceToken({ host: 'gitlab.com', path: 'acme/secret' })).toBeUndefined();
    expect(await storage[STORAGE_SHARE]({ dagboard: 'Prices' })).toMatchObject({ where: 'repo', access: 'granted', saved: true });

    // The host's token, removed, leaves the source's
    await storage[STORAGE_REPO_TOKEN]({ host: 'github.com' });
    expect(repos.sourceToken(source)).toBe('read-only-token');
    await storage[STORAGE_REPO_TOKEN]({ host: 'github.com', token: github.token });
    await storage[STORAGE_REPO_TOKEN]({ host: 'github.com', path: 'acme/secret' });
    expect(repos.sourceToken(source)).toBe(github.token);

    const code = async (request: unknown) => (await rejection(storage[STORAGE_REPO_TOKEN](request))).code;
    expect(await code({ host: 'github.com', path: 'acme', token: 'read-only-token' })).toBe(Code.INVALID_ARGUMENT);
    expect(await code({ host: 'github.com', path: 7, token: 'read-only-token' })).toBe(Code.INVALID_ARGUMENT);
  });
});

describe("a commit's message", () => {
  it('names the dagboards, bricks, widgets and data files saved and removed, and leaves the derived files unnamed', () => {
    expect(commitMessage(['dagboards/Prices.dgb', 'dagboards/Prices.results.json', '.dagboard/lock.json'], [])).toBe('Save dagboard "Prices"');
    expect(commitMessage(['mylib/rsi.py', 'mylib/__init__.py', 'data/a.csv'], ['dagboards/Old.dgb'])).toBe('Save brick "rsi" and data file "a.csv"; remove dagboard "Old"');
    expect(commitMessage(['widgets/gauge/widget.json', 'widgets/gauge/gauge.js'], [])).toBe('Save widget "gauge"');
    expect(commitMessage(['README.md', 'pyproject.toml'], ['conflicts/x/dagboards/A.dgb'])).toBe('Update the workspace');
  });
});
