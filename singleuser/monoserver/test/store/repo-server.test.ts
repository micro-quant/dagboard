// The workspace kept in a repo on a git server by its URL, over git's own upload-pack and
// receive-pack (git-server-fake.ts) and workspaces in fake-indexeddb: an empty repo gets the
// workspace in one commit that git checks whole, and one that keeps a workspace opens as it is in
// another browser; each sync is one commit, and one that finds nothing new reads the refs alone;
// another device's push comes in; a branch that moves while the sync pushes; a token the server
// refuses, or a server that asks for none; a repo that isn't there or can't be pushed to. Also
// Storage's UseRepo for a server, the servers the client calls, only those the user named, and the
// packs a server sends, deltas and all.

import { Code, RpcError } from '@microquant/contracts/rpc';
import { STORAGE_REPO_TOKEN, STORAGE_USE_REPO, type StorageRepo } from '@microquant/contracts/storage';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StorageService } from '../../src/store/index.ts';
import { GitServerRepos } from '../../src/store/repo/server.ts';
import { readPackObjects } from '../../src/store/repo/wire.ts';
import type { Repos } from '../../src/store/repo/index.ts';
import { DAGBOARD, dagboardUsing, searchMetadata, type Workspace } from '../bundles/fixtures.ts';
import { Clock } from './folder-fakes.ts';
import { device, tab, type Tab } from './folder-fixtures.ts';
import { FakeGitServer, git } from './git-server-fake.ts';

let clock: Clock;
let server: FakeGitServer;
beforeEach(() => {
  clock = new Clock();
  server = new FakeGitServer({ clock: clock.ms });
});
afterEach(() => server.close());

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
  (JSON.parse(server.text(repo, `dagboards/${id}.dgb`) ?? '{}') as { dagboard?: { tabs?: { name: string }[] } }).dagboard?.tabs?.map(({ name }) => name);

// A dagboard's .dgb, edited on another device and pushed to the branch
function editInRepo(repo: StorageRepo, id: string, tabName: string): void {
  const dgb = JSON.parse(server.text(repo, `dagboards/${id}.dgb`)!) as { dagboard: { tabs: { name: string }[] } };
  dgb.dagboard.tabs = [{ name: tabName }];
  server.commit(repo, `Edit ${id} elsewhere`, { [`dagboards/${id}.dgb`]: `${JSON.stringify(dgb, null, 2)}\n` });
}

const stamp = () => clock.now().toISOString().replace(/:/g, '-');

const tabOver = (repos: Repos = server.repos()): Tab => tab(device(), clock, { repos });

// A tab whose workspace is kept in a new, empty repo, with two dagboards and a data file
async function synced(): Promise<{ a: Tab; repo: StorageRepo }> {
  const a = tabOver();
  await save(a, 'D1', 'one');
  await save(a, 'D2', 'two');
  await a.store.write({ data: [{ path: 'prices.csv', bytes: bytes('close\n1\n') }] });
  const repo = server.repo('ada/dagboards.git');
  await a.useRepo(repo);
  clock.tick();
  return { a, repo };
}

describe('a workspace kept in a repo on a git server by its URL', () => {
  it('fills an empty repo with the workspace in one commit that git checks whole, and says where it is kept', async () => {
    const { a, repo } = await synced();

    expect(server.paths(repo)).toEqual(expect.arrayContaining([
      '.dagboard/lock.json', '.gitignore', 'README.md', 'dagboards/D1.dgb', 'dagboards/D2.dgb', 'data/prices.csv', 'pyproject.toml',
    ]));
    expect(tabsIn(repo, 'D1')).toEqual(['one']);
    expect(server.text(repo, 'data/prices.csv')).toBe('close\n1\n');
    expect(server.log(repo)).toEqual([`Save dagboards "D1" and "D2" and data file "prices.csv"`]);
    expect(server.fsck(repo)).toBe('');
    expect(server.rev(repo, 'log', '-1', '--format=%an <%ae>')).toBe('dagboard.ai <noreply@dagboard.ai>');
    expect(await a.driver.status()).toMatchObject({
      location: 'folder', folder: 'http://localhost:3000/ada/dagboards.git', repo: { host: server.host, path: 'ada/dagboards.git', branch: 'main' }, access: 'granted',
      conflicts: 0, skipped: 0,
    });
  });

  it('opens a repo that keeps a workspace as it is, in another browser', async () => {
    const { repo } = await synced();
    const b = tabOver();

    await b.useRepo(repo);

    expect(await tabsOf(b, 'D1')).toEqual(['one']);
    expect(await tabsOf(b, 'D2')).toEqual(['two']);
    expect(await b.store.dataPaths()).toEqual(['prices.csv']);
    expect(server.log(repo)).toHaveLength(1);
  });

  it('commits each save as one commit on the last, keeping the folders it leaves alone, and reads the refs alone when nothing changed', async () => {
    const { a, repo } = await synced();
    const before = server.rev(repo, 'rev-parse', 'main:data');

    await save(a, 'D1', 'uno');
    expect(await a.driver.sync()).toMatchObject({ written: ['dagboards/D1.dgb'] });
    await a.store.delete(DAGBOARD, 'D2');
    clock.tick();
    await a.driver.sync();

    expect(server.log(repo)).toEqual(['Remove dagboard "D2"', 'Save dagboard "D1"', expect.any(String)]);
    expect(tabsIn(repo, 'D1')).toEqual(['uno']);
    expect(server.paths(repo)).not.toContain('dagboards/D2.dgb');
    expect(server.rev(repo, 'rev-parse', 'main:data')).toBe(before);
    expect(server.fsck(repo)).toBe('');

    server.requests.length = 0;
    clock.tick();
    expect(await a.driver.sync()).toMatchObject({ written: [], removed: [], imported: [], deleted: [] });
    expect(server.requests).toEqual(['GET /ada/dagboards.git/info/refs?service=git-upload-pack']);
  });

  it("brings another device's push in, and keeps both sides of a file changed on both, the older as a conflict copy", async () => {
    const { a, repo } = await synced();
    editInRepo(repo, 'D2', 'Elsewhere');
    clock.tick();
    editInRepo(repo, 'D1', 'Elsewhere');
    const elsewhere = server.text(repo, 'dagboards/D1.dgb');
    clock.tick();
    await save(a, 'D1', 'Here');
    clock.tick();

    const report = await a.driver.sync();

    expect(report).toMatchObject({ imported: ['dagboards/D2.dgb'], conflicts: [`conflicts/${stamp()}/dagboards/D1.dgb`] });
    expect(await tabsOf(a, 'D2')).toEqual(['Elsewhere']);
    expect(await tabsOf(a, 'D1')).toEqual(['Here']);
    expect(tabsIn(repo, 'D1')).toEqual(['Here']);
    expect(server.text(repo, `conflicts/${stamp()}/dagboards/D1.dgb`)).toBe(elsewhere);
    expect(server.fsck(repo)).toBe('');
  });

  it("writes its change of a file that's a symbolic link in the repo as a regular file, not a link to its content", async () => {
    const { a, repo } = await synced();
    server.commit(repo, 'Link rates elsewhere', {}, { 'data/rates.csv': '../../shared/rates.csv' });
    clock.tick();
    expect(await a.driver.sync()).toMatchObject({ imported: ['data/rates.csv'] });
    expect(server.rev(repo, 'ls-tree', 'main', 'data/rates.csv')).toMatch(/^120000 blob /);

    await a.store.write({ data: [{ path: 'rates.csv', bytes: bytes('rate\n1.1\n') }] });
    clock.tick();
    expect(await a.driver.sync()).toMatchObject({ written: ['data/rates.csv'] });

    expect(server.rev(repo, 'ls-tree', 'main', 'data/rates.csv')).toMatch(/^100644 blob /);
    expect(server.text(repo, 'data/rates.csv')).toBe('rate\n1.1\n');
    expect(server.fsck(repo)).toBe('');
  });

  it('records nothing when the branch moves while it pushes, and the next sync merges the move', async () => {
    const { a, repo } = await synced();
    await save(a, 'D1', 'Here');
    // Another device pushes between the sync's read and its push
    server.before = (method, path) => {
      if (method === 'POST' && path.endsWith('/git-receive-pack')) {
        server.before = undefined;
        server.commit(repo, 'Add notes elsewhere', { 'data/notes.csv': 'a\n' });
      }
      return undefined;
    };
    clock.tick();

    expect((await rejection(a.driver.sync())).code).toBe(Code.ABORTED);
    expect(tabsIn(repo, 'D1')).toEqual(['one']);

    clock.tick();
    expect(await a.driver.sync()).toMatchObject({ written: ['dagboards/D1.dgb'], imported: ['data/notes.csv'] });
    expect(tabsIn(repo, 'D1')).toEqual(['Here']);
    expect(await a.store.dataPaths()).toEqual(['notes.csv', 'prices.csv']);
    expect(server.log(repo).slice(0, 2)).toEqual(['Save dagboard "D1"', 'Add notes elsewhere']);
  });

  it('stops a sync once the server refuses the token, drops it, and catches up once the window gives another', async () => {
    const repos = server.repos();
    const a = tabOver(repos);
    await save(a, 'D1', 'one');
    const repo = server.repo('ada/dagboards.git');
    await a.useRepo(repo);
    await save(a, 'D1', 'two');
    server.token = 'server-token-2';
    clock.tick();

    expect((await rejection(a.driver.sync())).code).toBe(Code.UNAUTHENTICATED);
    expect(repos.signedIn(server.host)).toBe(false);
    repos.setToken(server.host, 'server-token-2');
    expect(await a.driver.sync()).toMatchObject({ written: ['dagboards/D1.dgb'], skipped: [] });
    expect(tabsIn(repo, 'D1')).toEqual(['two']);
  });

  it('keeps the workspace on a server on the device that asks for no token', async () => {
    server.token = undefined;
    const a = tabOver(server.repos());
    await save(a, 'D1', 'one');
    const repo = server.repo('dagboards');

    await a.useRepo(repo);

    expect(tabsIn(repo, 'D1')).toEqual(['one']);
  });
});

describe("Storage's UseRepo for a git server", () => {
  const serviceOf = (t: Tab, repos: Repos) => new StorageService(t.store, t.driver, undefined, repos).methods();

  it("takes the server's origin and the repo's URL path, `.git` and all, in its default branch, with or without a token", async () => {
    const repos = server.repos({ token: false });
    const a = tabOver(repos);
    await save(a, 'Prices', 'one');
    server.repo('ada/dagboards.git', { 'README.md': '# Dagboards\n' }, { branch: 'trunk' });
    const storage = serviceOf(a, repos);

    // The server asks for its token, which the window hasn't given
    expect((await rejection(storage[STORAGE_USE_REPO]({ host: server.host, path: 'ada/dagboards.git' }))).code).toBe(Code.UNAUTHENTICATED);
    await storage[STORAGE_REPO_TOKEN]({ host: server.host, token: server.token });
    expect(await storage[STORAGE_USE_REPO]({ host: server.host, path: ' /ada/dagboards.git/ ' })).toMatchObject({
      location: 'folder', repo: { host: server.host, path: 'ada/dagboards.git', branch: 'trunk' },
    });
  });

  it("refuses a repo that isn't there or can't be pushed to, a branch that isn't there, a server it can't reach and a path that isn't a repo's", async () => {
    const repos = server.repos();
    const a = tabOver(repos);
    server.repo('ada/dagboards.git', { 'README.md': '# Dagboards\n' });
    server.repo('team/locked.git', undefined, { readOnly: true });
    const storage = serviceOf(a, repos);
    const code = async (request: unknown) => (await rejection(storage[STORAGE_USE_REPO](request))).code;

    expect(await code({ host: server.host, path: 'ada/missing.git' })).toBe(Code.NOT_FOUND);
    expect(await code({ host: server.host, path: 'team/locked.git' })).toBe(Code.PERMISSION_DENIED);
    expect(await code({ host: server.host, path: 'ada/dagboards.git', branch: 'nope' })).toBe(Code.NOT_FOUND);
    expect(await code({ host: 'http://192.168.1.20:3000', path: 'ada/dagboards.git' })).toBe(Code.INVALID_ARGUMENT);
    expect(await code({ host: `${server.host}/ada`, path: 'dagboards.git' })).toBe(Code.INVALID_ARGUMENT);
    expect(await code({ host: server.host, path: 'ada/../etc' })).toBe(Code.INVALID_ARGUMENT);
    expect(await code({ host: server.host, path: '' })).toBe(Code.INVALID_ARGUMENT);
    // The browser can't reach the server: it isn't running, or doesn't allow the app's origin
    expect(await code({ host: 'https://git.example.com', path: 'ada/dagboards.git' })).toBe(Code.UNAVAILABLE);
    expect(await a.driver.status()).toEqual({ location: 'browser' });
  });

  it("refuses a server that doesn't speak git's smart HTTP protocol", async () => {
    server.repo('ada/dagboards.git', { 'README.md': '# Dagboards\n' });
    server.before = () => new Response('<html>Sign in</html>', { headers: { 'Content-Type': 'text/html' } });
    const api = new GitServerRepos(server.host, { token: () => server.token, refused: () => {} }, { named: () => true, fetch: server.fetch });

    expect((await rejection(api.defaultBranch({ path: 'ada/dagboards.git' }))).code).toBe(Code.FAILED_PRECONDITION);
  });
});

describe('the git servers the app calls', () => {
  it('are only those the user named, in UseRepo or as the repo the workspace is kept in, checked before each request', async () => {
    server.repo('ada/dagboards.git', { 'README.md': '# Dagboards\n' });
    const repos = server.repos();

    expect((await rejection(repos.api(server.host).defaultBranch({ path: 'ada/dagboards.git' }))).code).toBe(Code.PERMISSION_DENIED);
    expect(server.requests).toEqual([]);

    // UseRepo names the server
    const a = tabOver(repos);
    await new StorageService(a.store, a.driver, undefined, repos).methods()[STORAGE_USE_REPO]({ host: server.host, path: 'ada/dagboards.git' });
    expect(server.requests).toContain('GET /ada/dagboards.git/info/refs?service=git-receive-pack');

    // So does the repo the workspace is kept in, as a tab that starts with it opens it
    const other = server.repos();
    const b = tabOver(other);
    await b.useRepo({ host: server.host, path: 'ada/dagboards.git', branch: 'main' });
    expect(await other.api(server.host).defaultBranch({ path: 'ada/dagboards.git' })).toBe('main');
  });

  it('get each request with no redirect for the browser to follow, which could take it to another host', async () => {
    server.repo('ada/dagboards.git', { 'README.md': '# Dagboards\n' });
    const sent: (RequestInit | undefined)[] = [];
    const api = new GitServerRepos(server.host, { token: () => server.token, refused: () => {} }, {
      named: (host) => host === server.host, fetch: (url, init) => {
        sent.push(init);
        return server.fetch(url, init);
      },
    });

    await api.defaultBranch({ path: 'ada/dagboards.git' });

    expect(sent.map((init) => init?.redirect)).toEqual(['error', 'error']);
  });
});

describe('the packs a git server sends', () => {
  let work: string;
  beforeEach(() => {
    work = mkdtempSync(join(tmpdir(), 'git-pack-'));
  });
  afterEach(() => rmSync(work, { recursive: true, force: true }));

  // A repo whose files are alike, so git packs them as deltas of each other, by offset or by SHA-1
  function packed(byOffset: boolean): { pack: Uint8Array; objects: string[] } {
    git(['init', '--quiet', work]);
    const text = Array.from({ length: 400 }, (_, i) => `row ${i}, ${i * 7 % 13}\n`).join('');
    writeFileSync(join(work, 'a.csv'), text);
    writeFileSync(join(work, 'b.csv'), `${text}one more row\n`);
    writeFileSync(join(work, 'c.csv'), text.replace('row 200', 'row two hundred'));
    git(['-C', work, 'add', '--all']);
    git(['-C', work, 'commit', '--quiet', '--message', 'Alike']);
    const objects = git(['-C', work, 'rev-list', '--objects', '--all']).toString().split('\n').filter(Boolean).map((line) => line.slice(0, 40));
    const pack = git(['-C', work, 'pack-objects', '--stdout', '--window=10', '--depth=5', ...(byOffset ? ['--delta-base-offset'] : [])], new TextEncoder().encode(`${objects.join('\n')}\n`));
    return { pack: new Uint8Array(pack), objects };
  }

  for (const byOffset of [true, false]) {
    it(`reads each object whole, with its deltas by ${byOffset ? 'offset' : 'SHA-1'} applied`, async () => {
      const { pack, objects } = packed(byOffset);
      writeFileSync(join(work, 'test.pack'), pack);
      git(['-C', work, 'index-pack', 'test.pack']);
      expect(git(['-C', work, 'verify-pack', '-v', 'test.idx']).toString()).toMatch(/chain length = 1:/);

      const read = await readPackObjects(pack, 'the test');

      expect([...read.keys()].sort()).toEqual([...objects].sort());
      const blob = git(['-C', work, 'rev-parse', 'HEAD:b.csv']).toString().trim();
      expect(new TextDecoder().decode(read.get(blob)!.bytes)).toMatch(/one more row\n$/);
    });
  }

  it("refuses a pack whose checksum isn't its contents'", async () => {
    const { pack } = packed(true);
    pack[20] ^= 0xff;
    expect((await rejection(readPackObjects(pack, 'the test'))).code).toBe(Code.INVALID_ARGUMENT);
  });
});
