// The first sync with a target the user just chose, over each place the workspace can be kept: a
// repo on GitHub, on GitLab and on a git server (their fakes), and a folder in memory. Choosing
// another target stops its first sync before it writes anything, with what it would add to the
// target and to the browser as the status's review, even though it deletes nothing, and the
// scheduled syncs stop the same way. Continue applies it, and the later syncs ask nothing, as
// before. One that would now add more stops again, Keep them doesn't apply, and a target that has
// what the browser has already asks nothing. Storage's methods give the review and continue it.
// A target that keeps another workspace, with nothing in common with the browser's, isn't merged:
// its review names both workspaces, and the user keeps the browser's, which replaces the target's,
// or the target's, which replaces the browser's and can be undone, or neither, as the scheduled
// syncs leave both.

import { Code } from '@microquant/contracts/rpc';
import { STORAGE_SYNC, STORAGE_USE_FOLDER, type StorageRepo, type StorageStatus } from '@microquant/contracts/storage';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StorageService, type SyncReport } from '../../src/store/index.ts';
import type { Repos } from '../../src/store/repo/index.ts';
import { DAGBOARD, dagboardUsing, FUNCTION_INFO, saveBrick, saveSettings, searchMetadata, type Workspace } from '../bundles/fixtures.ts';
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

const dagboards = async (ws: Workspace) => (await ws.store.list(DAGBOARD)).map(({ id }) => id).sort();
const bricks = async (ws: Workspace) => (await ws.store.list(FUNCTION_INFO)).map(({ id }) => id).sort();

const DOUBLE = 'def handle(x):\n    return 2 * x\n';

// Two dagboards, a brick and a data file
async function sample(t: Tab): Promise<void> {
  await save(t, 'D1', 'one');
  await save(t, 'D2', 'two');
  await saveBrick(t, '_private/double', DOUBLE);
  await t.store.write({ data: [{ path: 'prices.csv', bytes: new TextEncoder().encode('close\n1\n') }] });
}

// The sample, as a review names it
const SAMPLE = [
  { kind: 'dagboard', name: 'D1', path: 'dagboards/D1.dgb' },
  { kind: 'dagboard', name: 'D2', path: 'dagboards/D2.dgb' },
  { kind: 'data', name: 'prices.csv', path: 'data/prices.csv' },
  { kind: 'brick', name: 'double', path: 'workspace/double.py' },
];
// What the first sync with a target that keeps a workspace with Rates and the sample's brick adds to each side
const TO_TARGET = SAMPLE.filter(({ kind }) => kind !== 'brick');
const TO_BROWSER = [{ kind: 'dagboard', name: 'Rates', path: 'dagboards/Rates.dgb' }];
// What a target that keeps another workspace, with Rates and a brick of its own, has
const THERE = [
  { kind: 'dagboard', name: 'Rates', path: 'dagboards/Rates.dgb' },
  { kind: 'brick', name: 'triple', path: 'workspace/triple.py' },
];

// A place the workspace can be kept, as the tests use it
interface Target {
  // A tab on a device of its own that can keep the workspace there
  tab(): Tab;
  // A new, empty target, with a name of its own
  empty(name: string): StorageRepo | MemoryFolder;
  // Keeps the tab's workspace in the target, as the driver does, which stops for the first sync's review
  choose(t: Tab, target: StorageRepo | MemoryFolder): Promise<SyncReport>;
  // The same, with the first sync continued, as the user does
  use(t: Tab, target: StorageRepo | MemoryFolder): Promise<SyncReport>;
  paths(target: StorageRepo | MemoryFolder): string[];
  close?(): void;
}

type Host = FakeGitHub | FakeGitServer;

function repoTarget(host: Host, path: (name: string) => string): Target {
  return {
    tab: () => tab(device(), clock, { repos: host.repos() as Repos }),
    empty: (name) => host.repo(path(name)),
    choose: (t, repo) => t.driver.useRepo(repo as StorageRepo),
    use: (t, repo) => t.useRepo(repo as StorageRepo),
    paths: (repo) => host.paths(repo as StorageRepo),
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
    choose: (t, folder) => t.driver.use(folder as MemoryFolder),
    use: (t, folder) => t.use(folder as MemoryFolder),
    paths: (folder) => (folder as MemoryFolder).paths(),
  })],
];

describe.each(TARGETS)('the first sync with %s', (_name, make) => {
  let target: Target;
  beforeEach(() => {
    target = make();
  });
  afterEach(() => target.close?.());

  // A tab with the sample, kept in a target, and another target that keeps a workspace with Rates
  // and the sample's brick, which the first sync merges
  async function changing(): Promise<{ a: Tab; other: StorageRepo | MemoryFolder }> {
    const a = target.tab();
    await sample(a);
    await target.use(a, target.empty('dagboards'));
    clock.tick();
    const b = target.tab();
    await save(b, 'Rates', 'nine');
    await saveBrick(b, '_private/double', DOUBLE);
    const other = target.empty('other');
    await target.use(b, other);
    clock.tick();
    return { a, other };
  }

  it('stops before it writes anything, with what it would add to the target and to the browser', async () => {
    const { a, other } = await changing();
    const before = target.paths(other);

    const report = await target.choose(a, other);

    expect(report).toMatchObject({ written: [], removed: [], imported: [], deleted: [], conflicts: [] });
    expect(report.review).toEqual({ deleted: [], replaced: [], first: { toFolder: TO_TARGET, toBrowser: TO_BROWSER } });
    expect(target.paths(other)).toEqual(before);
    expect(await dagboards(a)).toEqual(['D1', 'D2']);
    expect(await a.driver.status()).toMatchObject({ review: report.review });
    expect(await a.driver.status()).not.toHaveProperty('lastSync');
  });

  it('stops the scheduled syncs the same way, which never apply it', async () => {
    const { a, other } = await changing();
    const before = target.paths(other);
    await target.choose(a, other);
    a.timers.advance(30_000);
    await a.settled();
    a.timers.advance(30_000);
    await a.settled();

    expect(await dagboards(a)).toEqual(['D1', 'D2']);
    expect(target.paths(other)).toEqual(before);
    expect(await a.driver.status()).toMatchObject({ review: { first: { toBrowser: TO_BROWSER } } });
  });

  it('applies it once the user continues, and the later syncs ask nothing', async () => {
    const { a, other } = await changing();
    await target.choose(a, other);

    const report = await a.driver.sync({ confirm: true });

    expect(report?.review).toBeUndefined();
    expect(report).toMatchObject({ imported: ['dagboards/Rates.dgb'], deleted: [], removed: [] });
    expect(report?.written).toEqual(expect.arrayContaining(TO_TARGET.map(({ path }) => path)));
    expect(await dagboards(a)).toEqual(['D1', 'D2', 'Rates']);
    expect(target.paths(other)).toEqual(expect.arrayContaining(['dagboards/D1.dgb', 'dagboards/Rates.dgb', 'workspace/double.py', 'data/prices.csv']));
    const status = await a.driver.status();
    expect(status).not.toHaveProperty('review');
    expect(status).not.toHaveProperty('undo');
    expect(status).toMatchObject({ lastSync: expect.any(String) });
    clock.tick();
    await save(a, 'D3', 'three');
    const later = await a.driver.sync();
    expect(later?.review).toBeUndefined();
    expect(later?.written).toContain('dagboards/D3.dgb');
  });

  it('stops again when, since the user saw it, the browser has more to add', async () => {
    const { a, other } = await changing();
    await target.choose(a, other);
    clock.tick();
    await save(a, 'D3', 'three');

    const report = await a.driver.sync({ confirm: true });

    expect(report?.review?.first?.toFolder.map(({ name }) => name)).toContain('D3');
    expect(report?.written).toEqual([]);
    expect(await dagboards(a)).toEqual(['D1', 'D2', 'D3']);
    expect(await a.driver.sync({ confirm: true })).toMatchObject({ imported: ['dagboards/Rates.dgb'] });
  });

  it("refuses Keep them, which doesn't apply, and leaves the review as it is", async () => {
    const { a, other } = await changing();
    const { review } = await target.choose(a, other);

    await expect(a.driver.sync({ keep: true })).rejects.toMatchObject({ code: Code.FAILED_PRECONDITION });
    expect(await a.driver.status()).toMatchObject({ review });
  });

  it('asks nothing of a target that has what the browser has already, as the one it was kept in before', async () => {
    const a = target.tab();
    await sample(a);
    const there = target.empty('dagboards');
    await target.use(a, there);
    clock.tick();
    await a.driver.useBrowser();
    clock.tick();

    const report = await target.choose(a, there);

    expect(report.review).toBeUndefined();
    expect(report).toMatchObject({ imported: [], deleted: [], removed: [] });
    expect(await a.driver.status()).toMatchObject({ lastSync: expect.any(String) });
  });
});

describe.each(TARGETS)('the first sync with %s that keeps another workspace', (_name, make) => {
  let target: Target;
  beforeEach(() => {
    target = make();
  });
  afterEach(() => target.close?.());

  // A tab with the sample, and a target that keeps another workspace, with Rates and a brick of its own
  async function unrelated(): Promise<{ a: Tab; other: StorageRepo | MemoryFolder }> {
    const a = target.tab();
    await sample(a);
    const b = target.tab();
    await save(b, 'Rates', 'nine');
    await saveBrick(b, '_private/triple', 'def handle(x):\n    return 3 * x\n');
    const other = target.empty('other');
    await target.use(b, other);
    clock.tick();
    return { a, other };
  }

  it("stops before it writes anything, and names the browser's workspace and the target's, merging nothing", async () => {
    const { a, other } = await unrelated();
    const before = target.paths(other);

    const report = await target.choose(a, other);

    expect(report).toMatchObject({ written: [], removed: [], imported: [], deleted: [], conflicts: [] });
    expect(report.review).toEqual({ deleted: [], replaced: [], first: { toFolder: SAMPLE, toBrowser: THERE, another: true } });
    expect(target.paths(other)).toEqual(before);
    expect(await dagboards(a)).toEqual(['D1', 'D2']);
    expect(await a.driver.status()).toMatchObject({ review: report.review });
    expect(await a.driver.status()).not.toHaveProperty('lastSync');
  });

  it("keeps the browser's workspace, which replaces the target's, whose files it copies to conflicts/ first", async () => {
    const { a, other } = await unrelated();
    await target.choose(a, other);

    const report = await a.driver.sync({ keep: true });

    expect(report?.review).toBeUndefined();
    expect(report).toMatchObject({ imported: [], deleted: [] });
    expect(report?.removed).toEqual(expect.arrayContaining(['dagboards/Rates.dgb', 'workspace/triple.py']));
    expect(report?.conflicts).toEqual(expect.arrayContaining([
      expect.stringMatching(/^conflicts\/[^/]+\/dagboards\/Rates\.dgb$/), expect.stringMatching(/^conflicts\/[^/]+\/workspace\/triple\.py$/),
    ]));
    expect(await dagboards(a)).toEqual(['D1', 'D2']);
    expect(await bricks(a)).toEqual(['double']);
    const paths = target.paths(other);
    expect(paths).toEqual(expect.arrayContaining(SAMPLE.map(({ path }) => path)));
    expect(paths).not.toContain('dagboards/Rates.dgb');
    expect(paths).not.toContain('workspace/triple.py');
    const status = await a.driver.status();
    expect(status).not.toHaveProperty('review');
    expect(status).not.toHaveProperty('undo');
    expect(status).toMatchObject({ lastSync: expect.any(String) });
    clock.tick();
    expect(await a.driver.sync()).toMatchObject({ imported: [], deleted: [], removed: [] });
    expect(await dagboards(a)).toEqual(['D1', 'D2']);
  });

  it("keeps the target's workspace, which replaces the browser's, and Undo last sync brings the browser's back", async () => {
    const { a, other } = await unrelated();
    await target.choose(a, other);

    const report = await a.driver.sync({ confirm: true });

    expect(report?.review).toBeUndefined();
    expect(report?.imported).toEqual(expect.arrayContaining(['dagboards/Rates.dgb', 'workspace/triple.py']));
    expect(report?.deleted).toEqual(expect.arrayContaining(['dagboards/D1.dgb', 'dagboards/D2.dgb', 'workspace/double.py']));
    expect(await dagboards(a)).toEqual(['Rates']);
    expect(await bricks(a)).toEqual(['triple']);
    const paths = target.paths(other);
    expect(paths).toEqual(expect.arrayContaining(THERE.map(({ path }) => path)));
    expect(paths).not.toContain('dagboards/D1.dgb');
    expect(paths).not.toContain('workspace/double.py');
    const status = await a.driver.status();
    expect(status).not.toHaveProperty('review');
    expect(status).toMatchObject({ lastSync: expect.any(String), undo: { deleted: SAMPLE.filter(({ kind }) => kind !== 'data') } });
    clock.tick();
    expect(await a.driver.sync()).toMatchObject({ imported: [], deleted: [] });

    clock.tick();
    await a.driver.sync({ undo: true });

    expect(await dagboards(a)).toEqual(['D1', 'D2', 'Rates']);
    expect(await bricks(a)).toEqual(['double', 'triple']);
    expect(target.paths(other)).toEqual(expect.arrayContaining(['dagboards/D1.dgb', 'dagboards/Rates.dgb', 'workspace/double.py']));
  });

  it('leaves both workspaces as they are until the user chooses, as Cancel does, through the scheduled syncs', async () => {
    const { a, other } = await unrelated();
    const before = target.paths(other);
    const { review } = await target.choose(a, other);
    a.timers.advance(30_000);
    await a.settled();
    a.timers.advance(30_000);
    await a.settled();

    expect(await dagboards(a)).toEqual(['D1', 'D2']);
    expect(target.paths(other)).toEqual(before);
    expect(await a.driver.status()).toMatchObject({ review });
  });

  it("leaves the target's package folder as it is while it waits, where the browser names the library otherwise, and moves it once the user chooses", async () => {
    const { a, other } = await unrelated();
    // The browser's own name for the library, newer than the target's pyproject.toml, wins
    await saveSettings(a, { userSettings: { siteAppearance: { styles: { workspaceLibrary: 'lab' } } } });
    clock.tick();
    const before = target.paths(other);

    const report = await target.choose(a, other);

    expect(report.review?.first).toMatchObject({ another: true, toBrowser: [THERE[0], { kind: 'brick', name: 'triple', path: 'lab/triple.py' }] });
    expect(report).toMatchObject({ written: [], removed: [] });
    expect(target.paths(other)).toEqual(before);
    a.timers.advance(30_000);
    await a.settled();
    expect(target.paths(other)).toEqual(before);

    const confirmed = await a.driver.sync({ confirm: true });

    expect(confirmed?.review).toBeUndefined();
    expect(await bricks(a)).toEqual(['triple']);
    const paths = target.paths(other);
    expect(paths).toEqual(expect.arrayContaining(['dagboards/Rates.dgb', 'lab/triple.py']));
    expect(paths.filter((path) => path.startsWith('workspace/'))).toEqual([]);
  });

  it('stops again when, since the user saw it, the browser has more', async () => {
    const { a, other } = await unrelated();
    const before = target.paths(other);
    await target.choose(a, other);
    clock.tick();
    await save(a, 'D3', 'three');

    const report = await a.driver.sync({ keep: true });

    expect(report?.review?.first).toMatchObject({ another: true, toBrowser: THERE });
    expect(report?.review?.first?.toFolder.map(({ name }) => name)).toContain('D3');
    expect(report?.written).toEqual([]);
    expect(target.paths(other)).toEqual(before);
  });

  it("merges the target's workspace into a browser that has none, as any first sync", async () => {
    const { other } = await unrelated();
    const a = target.tab();

    const report = await target.choose(a, other);

    expect(report.review?.first).toMatchObject({ toBrowser: THERE });
    expect(report.review?.first).not.toHaveProperty('another');
    expect(await a.driver.sync({ confirm: true })).toMatchObject({ deleted: [] });
    expect(await dagboards(a)).toEqual(['Rates']);
  });
});

describe("Storage's methods for the first sync with a folder", () => {
  it('give the review as the folder is chosen, refuse Keep them, and Sync with confirm applies it', async () => {
    const a = tab(device(), clock);
    await sample(a);
    const folder = new MemoryFolder({ clock: clock.ms });
    const service = new StorageService(a.store, a.driver).methods();

    const chosen = (await service[STORAGE_USE_FOLDER]({ folder, history: false })) as StorageStatus;

    expect(chosen).toMatchObject({ location: 'folder', review: { deleted: [], replaced: [], first: { toFolder: SAMPLE, toBrowser: [] } } });
    expect(chosen).not.toHaveProperty('lastSync');
    expect(folder.paths()).toEqual([]);
    await expect(service[STORAGE_SYNC]({ keep: true })).rejects.toMatchObject({ code: Code.FAILED_PRECONDITION });
    const confirmed = (await service[STORAGE_SYNC]({ confirm: true })) as StorageStatus;
    expect(confirmed).not.toHaveProperty('review');
    expect(confirmed).toMatchObject({ lastSync: expect.any(String) });
    expect(folder.paths()).toEqual(expect.arrayContaining(['dagboards/D1.dgb', 'workspace/double.py', 'pyproject.toml']));
    expect(await dagboards(a)).toEqual(['D1', 'D2']);
  });
});
