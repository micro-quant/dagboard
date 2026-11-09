// A sync never loses the user's work in the browser by surprise, over each place the workspace can
// be kept: a repo on GitHub, on GitLab and on a git server (their fakes), and a folder in memory.
// An empty target, a new one or the same one emptied, gets the workspace; one whose files were all
// deleted gets it back; one that keeps a workspace with work in common is merged with it. A target
// that kept its pyproject.toml and lost the dagboards and bricks stops the sync before it writes
// anything, with what it would delete as the status's review, and the scheduled syncs stop the
// same way, until a sync the user confirms, which copies what it deletes to conflicts/ first. A
// confirmed sync that would now delete more stops again. Replacing many of the browser's files
// with the folder's asks too, and a few doesn't. The window hears that the status changed, and
// Storage's Sync confirms.

import { SYNC_REPLACE_LIMIT, STORAGE_SYNC, type StorageRepo, type StorageStatus } from '@microquant/contracts/storage';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StorageService, type SyncReport } from '../../src/store/index.ts';
import type { Repos } from '../../src/store/repo/index.ts';
import { DAGBOARD, dagboardUsing, FUNCTION_INFO, saveBrick, searchMetadata, type Workspace } from '../bundles/fixtures.ts';
import { Clock } from './folder-fakes.ts';
import { device, tab, type Tab } from './folder-fixtures.ts';
import { FakeGitServer } from './git-server-fake.ts';
import { MemoryFolder } from './memory-folder.ts';
import { FakeGitHub, FakeGitLab } from './repo-fakes.ts';

let clock: Clock;
beforeEach(() => {
  clock = new Clock();
});

const save = (ws: Workspace, id: string, tabName: string) =>
  ws.store.save({ type: DAGBOARD, id, object: { ...dagboardUsing(), tabs: [{ name: tabName }] }, searchMetadata: searchMetadata(id) });

const tabsOf = async (ws: Workspace, id: string) =>
  ((await ws.store.get(DAGBOARD, id).catch(() => undefined))?.object as { tabs?: { name: string }[] } | undefined)?.tabs?.map(({ name }) => name);

const dagboards = async (ws: Workspace) => (await ws.store.list(DAGBOARD)).map(({ id }) => id);

// What the browser keeps: its dagboards, D1's tab, its bricks and its data files
const kept = async (ws: Workspace) => ({
  dagboards: await dagboards(ws), D1: await tabsOf(ws, 'D1'), bricks: (await ws.store.list(FUNCTION_INFO)).map(({ id }) => id),
  data: await ws.store.dataPaths(),
});

const SAMPLE = { dagboards: ['D1', 'D2'], D1: ['one'], bricks: ['double'], data: ['prices.csv'] };

// Two dagboards, a brick and a data file
async function sample(t: Tab): Promise<void> {
  await save(t, 'D1', 'one');
  await save(t, 'D2', 'two');
  await saveBrick(t, '_private/double', 'def handle(x):\n    return 2 * x\n');
  await t.store.write({ data: [{ path: 'prices.csv', bytes: new TextEncoder().encode('close\n1\n') }] });
}

// The paths that hold the dagboards and the bricks, which a commit from elsewhere removes
const CONTENT = /^(dagboards|workspace|\.dagboard\/(bricks|snapshots))\//;

// What the review asks of each, by kind and name
const DELETED = [
  { kind: 'dagboard', name: 'D1', path: 'dagboards/D1.dgb' },
  { kind: 'dagboard', name: 'D2', path: 'dagboards/D2.dgb' },
  { kind: 'brick', name: 'double', path: 'workspace/double.py' },
];

// A place the workspace can be kept, as the tests use it
interface Target {
  // A tab on a device of its own that can keep the workspace there
  tab(): Tab;
  // A new, empty target, with a name of its own
  empty(name: string): StorageRepo | MemoryFolder;
  // Keeps the tab's workspace in the target
  use(t: Tab, target: StorageRepo | MemoryFolder): Promise<SyncReport>;
  paths(target: StorageRepo | MemoryFolder): string[];
  // Removes these paths, as a commit from elsewhere does
  remove(target: StorageRepo | MemoryFolder, paths: string[]): Promise<void>;
  // The same target made again, empty, as a repo deleted and made again; undefined where there's none
  recreate?(target: StorageRepo | MemoryFolder): void;
  close?(): void;
}

type Host = FakeGitHub | FakeGitServer;

function repoTarget(host: Host, path: (name: string) => string): Target {
  return {
    tab: () => tab(device(), clock, { repos: host.repos() as Repos }),
    empty: (name) => host.repo(path(name)),
    use: (t, repo) => t.useRepo(repo as StorageRepo),
    paths: (repo) => host.paths(repo as StorageRepo),
    remove: async (repo, paths) => {
      await host.commit(repo as StorageRepo, 'Remove files elsewhere', Object.fromEntries(paths.map((p) => [p, null])));
    },
    ...(!(host instanceof FakeGitServer) && { recreate: (repo: StorageRepo | MemoryFolder) => void host.repo((repo as StorageRepo).path) }),
    ...(host instanceof FakeGitServer && { close: () => host.close() }),
  };
}

const TARGETS: [string, () => Target][] = [
  ['a GitHub repo', () => repoTarget(new FakeGitHub({ clock: clock.ms }), (name) => `ada/${name}`)],
  ['a GitLab project', () => repoTarget(new FakeGitLab({ clock: clock.ms }), (name) => `team/research/${name}`)],
  ['a repo on a git server', () => repoTarget(new FakeGitServer({ clock: clock.ms }), (name) => `ada/${name}.git`)],
  ['a folder', () => ({
    tab: () => tab(device(), clock),
    empty: () => new MemoryFolder({ clock: clock.ms }),
    use: (t, folder) => t.use(folder as MemoryFolder),
    paths: (folder) => (folder as MemoryFolder).paths(),
    remove: async (folder, paths) => paths.forEach((p) => (folder as MemoryFolder).remove(p)),
  })],
];

describe.each(TARGETS)('a sync with %s', (_name, make) => {
  let target: Target;
  beforeEach(() => {
    target = make();
  });
  afterEach(() => target.close?.());

  // A tab with the sample, kept in a new target
  async function synced(): Promise<{ a: Tab; kept: StorageRepo | MemoryFolder }> {
    const a = target.tab();
    await sample(a);
    const there = target.empty('dagboards');
    await target.use(a, there);
    clock.tick();
    return { a, kept: there };
  }

  describe('that loses nothing', () => {
    it('copies the workspace into another, empty target, and deletes nothing in the browser', async () => {
      const { a } = await synced();
      const other = target.empty('other');

      expect(await target.use(a, other)).toMatchObject({ deleted: [], imported: [], conflicts: [] });
      clock.tick();
      expect(await a.driver.sync()).toMatchObject({ written: [], deleted: [] });
      expect(await kept(a)).toEqual(SAMPLE);
      expect(target.paths(other)).toEqual(expect.arrayContaining(['dagboards/D1.dgb', 'dagboards/D2.dgb', 'workspace/double.py', 'data/prices.csv']));
    });

    it('fills the same target again once it is made again, empty', async () => {
      if (target.recreate === undefined) {
        return;
      }
      const { a, kept: there } = await synced();
      target.recreate(there);
      clock.tick();

      expect(await a.driver.sync()).toMatchObject({ deleted: [], imported: [] });
      expect(await kept(a)).toEqual(SAMPLE);
      expect(target.paths(there)).toEqual(expect.arrayContaining(['dagboards/D1.dgb', 'pyproject.toml']));
    });

    it('writes the workspace back once every file of the target is deleted', async () => {
      const { a, kept: there } = await synced();
      await target.remove(there, target.paths(there));
      clock.tick();

      const report = await a.driver.sync();
      expect(report).toMatchObject({ deleted: [], imported: [] });
      expect(report?.review).toBeUndefined();
      expect(await kept(a)).toEqual(SAMPLE);
      expect(target.paths(there)).toEqual(expect.arrayContaining(['dagboards/D1.dgb', 'pyproject.toml']));
    });

    it('merges a target that keeps a workspace with work in common, each side getting what the other has', async () => {
      const { a } = await synced();
      const b = target.tab();
      clock.tick();
      await save(b, 'X9', 'nine');
      await saveBrick(b, '_private/double', 'def handle(x):\n    return 2 * x\n');
      const other = target.empty('other');
      await target.use(b, other);
      clock.tick();

      expect(await target.use(a, other)).toMatchObject({ imported: ['dagboards/X9.dgb'], deleted: [] });
      expect(await dagboards(a)).toEqual(['D1', 'D2', 'X9']);
      expect(target.paths(other)).toEqual(expect.arrayContaining(['dagboards/D1.dgb', 'dagboards/X9.dgb']));
    });
  });

  describe('whose target kept its pyproject.toml and lost the dagboards and bricks', () => {
    async function emptied(): Promise<{ a: Tab; kept: StorageRepo | MemoryFolder }> {
      const s = await synced();
      await target.remove(s.kept, target.paths(s.kept).filter((path) => CONTENT.test(path)));
      clock.tick();
      return s;
    }

    it('stops before it writes anything, says what it would delete, and keeps the browser as it was', async () => {
      const { a, kept: there } = await emptied();
      const before = target.paths(there);

      const report = await a.driver.sync();

      expect(report).toMatchObject({ written: [], removed: [], imported: [], deleted: [], conflicts: [], review: { deleted: DELETED, replaced: [] } });
      expect(await kept(a)).toEqual(SAMPLE);
      expect(target.paths(there)).toEqual(before);
      expect(await a.driver.status()).toMatchObject({ review: { deleted: DELETED, replaced: [] } });
    });

    it('stops the scheduled syncs the same way, which never apply it', async () => {
      const { a } = await emptied();
      a.timers.advance(30_000);
      await a.settled();
      a.timers.advance(30_000);
      await a.settled();

      expect(await kept(a)).toEqual(SAMPLE);
      expect(await a.driver.status()).toMatchObject({ review: { deleted: DELETED } });
    });

    it('deletes them once the user confirms, after copying each to conflicts/, and syncs as before after', async () => {
      const { a, kept: there } = await emptied();
      await a.driver.sync();
      const stamp = clock.now().toISOString().replace(/:/g, '-');

      const report = await a.driver.sync({ confirm: true });

      expect(report).toMatchObject({ deleted: ['dagboards/D1.dgb', 'dagboards/D2.dgb', 'workspace/double.py'] });
      expect(report?.review).toBeUndefined();
      expect(report?.conflicts).toEqual(expect.arrayContaining(DELETED.map(({ path }) => `conflicts/${stamp}/${path}`)));
      expect(target.paths(there)).toEqual(expect.arrayContaining(DELETED.map(({ path }) => `conflicts/${stamp}/${path}`)));
      expect(await kept(a)).toEqual({ dagboards: [], D1: undefined, bricks: [], data: ['prices.csv'] });
      expect(await a.driver.status()).not.toHaveProperty('review');
      clock.tick();
      await save(a, 'D3', 'three');
      expect(await a.driver.sync()).toMatchObject({ written: expect.arrayContaining(['dagboards/D3.dgb']), deleted: [] });
    });

    it('stops again when, since the user saw it, the target lost more', async () => {
      const { a, kept: there } = await synced();
      await target.remove(there, ['dagboards/D1.dgb']);
      clock.tick();
      expect((await a.driver.sync())?.review?.deleted.map(({ name }) => name)).toEqual(['D1']);
      await target.remove(there, ['dagboards/D2.dgb']);
      clock.tick();

      const report = await a.driver.sync({ confirm: true });

      expect(report?.review?.deleted.map(({ name }) => name)).toEqual(['D1', 'D2']);
      expect(await dagboards(a)).toEqual(['D1', 'D2']);
    });

    it('syncs at once, asking nothing, the deletes the user made in the browser', async () => {
      const { a, kept: there } = await synced();
      await a.store.delete(DAGBOARD, 'D2');
      clock.tick();

      const report = await a.driver.sync();

      expect(report?.review).toBeUndefined();
      expect(report?.removed).toContain('dagboards/D2.dgb');
      expect(target.paths(there)).not.toContain('dagboards/D2.dgb');
    });
  });
});

describe('a sync that replaces files in the browser', () => {
  // A tab whose `count` dagboards are kept in a folder, and the folder with each one's tab renamed
  // there, as a pull from elsewhere leaves it
  async function edited(count: number): Promise<{ a: Tab; folder: MemoryFolder }> {
    const a = tab(device(), clock);
    for (let i = 0; i < count; i++) {
      await save(a, `D${i}`, 'here');
    }
    const folder = new MemoryFolder({ clock: clock.ms });
    await a.use(folder);
    clock.tick();
    for (let i = 0; i < count; i++) {
      folder.edit(`dagboards/D${i}.dgb`, (file) => {
        (file.dagboard as { tabs: { name: string }[] }).tabs = [{ name: 'elsewhere' }];
      });
    }
    clock.tick();
    return { a, folder };
  }

  it(`takes up to ${SYNC_REPLACE_LIMIT} of the folder's versions, asking nothing`, async () => {
    const { a } = await edited(SYNC_REPLACE_LIMIT);

    const report = await a.driver.sync();

    expect(report?.review).toBeUndefined();
    expect(report?.imported).toHaveLength(SYNC_REPLACE_LIMIT);
    expect(await tabsOf(a, 'D0')).toEqual(['elsewhere']);
  });

  it(`asks first for more than ${SYNC_REPLACE_LIMIT}, and takes them once the user confirms, with a copy of each`, async () => {
    const { a } = await edited(SYNC_REPLACE_LIMIT + 1);

    const stopped = await a.driver.sync();
    expect(stopped?.review).toMatchObject({ deleted: [] });
    expect(stopped?.review?.replaced).toHaveLength(SYNC_REPLACE_LIMIT + 1);
    expect(stopped?.review?.replaced[0]).toEqual({ kind: 'dagboard', name: 'D0', path: 'dagboards/D0.dgb' });
    expect(await tabsOf(a, 'D0')).toEqual(['here']);

    const report = await a.driver.sync({ confirm: true });
    expect(report?.imported).toHaveLength(SYNC_REPLACE_LIMIT + 1);
    expect(report?.conflicts).toHaveLength(SYNC_REPLACE_LIMIT + 1);
    expect(await tabsOf(a, 'D0')).toEqual(['elsewhere']);
  });
});

describe("Storage's methods for a sync that stops for the user's word", () => {
  it('tell the window the status changed, and Sync with confirm does what the review says', async () => {
    const a = tab(device(), clock);
    await sample(a);
    const folder = new MemoryFolder({ clock: clock.ms });
    await a.use(folder);
    clock.tick();
    folder.paths().filter((path) => CONTENT.test(path)).forEach((path) => folder.remove(path));
    clock.tick();
    const service = new StorageService(a.store, a.driver);
    const listening = new AbortController();
    const changes = service.changes(listening.signal);
    expect((await changes.next()).value).toEqual({ bricks: [], dagboards: [], listening: true });
    const next = changes.next();

    const stopped = (await service.methods()[STORAGE_SYNC]({})) as StorageStatus;

    expect(stopped).toMatchObject({ location: 'folder', review: { deleted: DELETED, replaced: [] } });
    expect((await next).value).toEqual({ bricks: [], dagboards: [], status: true });
    const confirmed = (await service.methods()[STORAGE_SYNC]({ confirm: true })) as StorageStatus;
    expect(confirmed).not.toHaveProperty('review');
    expect(await dagboards(a)).toEqual([]);
    listening.abort();
  });

  it("tell another tab's window, at its next sync, that a tab's sync changed the review or did what it says", async () => {
    const on = device();
    const a = tab(on, clock);
    await sample(a);
    const folder = new MemoryFolder({ clock: clock.ms });
    await a.use(folder);
    clock.tick();
    const b = tab(on, clock);
    await b.settled();
    folder.remove('dagboards/D1.dgb');
    clock.tick();
    await a.driver.sync();
    const service = new StorageService(b.store, b.driver);
    const listening = new AbortController();
    const changes = service.changes(listening.signal);
    await changes.next();
    b.timers.advance(30_000);
    await b.settled();
    expect(await b.driver.status()).toMatchObject({ review: { deleted: [DELETED[0]] } });

    const grew = changes.next();
    folder.remove('dagboards/D2.dgb');
    clock.tick();
    await a.driver.sync();
    b.timers.advance(30_000);
    await b.settled();
    expect((await grew).value).toEqual({ bricks: [], dagboards: [], status: true });
    expect(await b.driver.status()).toMatchObject({ review: { deleted: DELETED.slice(0, 2) } });

    // The window hears the dagboards the confirmed sync deleted too, maybe first
    await a.driver.sync({ confirm: true });
    b.timers.advance(30_000);
    await b.settled();
    let heard = (await changes.next()).value;
    while (heard?.status !== true) {
      heard = (await changes.next()).value;
    }
    expect(await b.driver.status()).not.toHaveProperty('review');
    listening.abort();
  });
});
