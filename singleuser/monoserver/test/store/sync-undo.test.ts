// Undo last sync, over each place the workspace can be kept: a repo on GitHub, on GitLab and on a
// git server (their fakes), and a folder in memory. A sync the user confirmed, which deleted the
// dagboards, their snapshots and the bricks a target lost, can be undone until the next sync they
// confirm: the undo brings each back in the browser from the copy in conflicts/, and the sync that
// follows writes it back to the target. Syncs in between keep the undo, the next confirmed sync
// replaces it, so one is kept, and what changed in the browser since stays as it is. An undo of a
// sync that replaced the browser's files brings their versions back, after copying the folder's
// to conflicts/. A widget and a data file come back too. Storage's Sync with undo does it, and the
// window hears that the status changed.

import { Code, RpcError } from '@microquant/contracts/rpc';
import { packageFileName, writePackageFile } from '@microquant/contracts/widget-packages';
import type { WidgetPackage } from '@microquant/contracts/widgets';
import { STORAGE_SYNC, SYNC_REPLACE_LIMIT, type StorageChanges, type StorageRepo, type StorageStatus } from '@microquant/contracts/storage';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StorageService, type SyncReport } from '../../src/store/index.ts';
import type { Repos } from '../../src/store/repo/index.ts';
import { InstalledWidgets } from '../../src/widgets/index.ts';
import { DAGBOARD, dagboardUsing, FUNCTION_INFO, saveBrick, searchMetadata, SNAPSHOT, snapshot, type Workspace } from '../bundles/fixtures.ts';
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

// What the browser keeps: its dagboards, D1's tab, its snapshots, its bricks and its data files
const kept = async (ws: Workspace) => ({
  dagboards: await dagboards(ws), D1: await tabsOf(ws, 'D1'), snapshots: (await ws.store.list(SNAPSHOT)).map(({ id }) => id),
  bricks: (await ws.store.list(FUNCTION_INFO)).map(({ id }) => id), data: await ws.store.dataPaths(),
});

const SAMPLE = { dagboards: ['D1', 'D2'], D1: ['one'], snapshots: ['D1'], bricks: ['double'], data: ['prices.csv'] };

// Two dagboards, D1's snapshot, a brick and a data file
async function sample(t: Tab): Promise<void> {
  await save(t, 'D1', 'one');
  await save(t, 'D2', 'two');
  await t.store.save({ type: SNAPSHOT, id: 'D1', object: snapshot(1) });
  await saveBrick(t, '_private/double', 'def handle(x):\n    return 2 * x\n');
  await t.store.write({ data: [{ path: 'prices.csv', bytes: new TextEncoder().encode('close\n1\n') }] });
}

// The paths that hold the dagboards and the bricks, which a commit from elsewhere removes
const CONTENT = /^(dagboards|workspace|\.dagboard\/(bricks|snapshots))\//;

// What the undo brings back, as the status names it
const DELETED = [
  { kind: 'dagboard', name: 'D1', path: 'dagboards/D1.dgb' },
  { kind: 'dagboard', name: 'D2', path: 'dagboards/D2.dgb' },
  { kind: 'brick', name: 'double', path: 'workspace/double.py' },
];

// A place the workspace can be kept, as the tests use it
interface Target {
  tab(): Tab;
  empty(name: string): StorageRepo | MemoryFolder;
  use(t: Tab, target: StorageRepo | MemoryFolder): Promise<SyncReport>;
  paths(target: StorageRepo | MemoryFolder): string[];
  text(target: StorageRepo | MemoryFolder, path: string): string | undefined;
  // Removes these paths, as a commit from elsewhere does
  remove(target: StorageRepo | MemoryFolder, paths: string[]): Promise<void>;
  close?(): void;
}

type Host = FakeGitHub | FakeGitServer;

function repoTarget(host: Host, path: (name: string) => string): Target {
  return {
    tab: () => tab(device(), clock, { repos: host.repos() as Repos }),
    empty: (name) => host.repo(path(name)),
    use: (t, repo) => t.useRepo(repo as StorageRepo),
    paths: (repo) => host.paths(repo as StorageRepo),
    text: (repo, p) => host.text(repo as StorageRepo, p),
    remove: async (repo, paths) => {
      await host.commit(repo as StorageRepo, 'Remove files elsewhere', Object.fromEntries(paths.map((p) => [p, null])));
    },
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
    text: (folder, p) => (folder as MemoryFolder).text(p),
    remove: async (folder, paths) => paths.forEach((p) => (folder as MemoryFolder).remove(p)),
  })],
];

describe.each(TARGETS)('Undo last sync with %s', (_name, make) => {
  let target: Target;
  beforeEach(() => {
    target = make();
  });
  afterEach(() => target.close?.());

  // A tab with the sample kept in a target that then lost its dagboards and bricks, and the sync
  // the user confirmed, which deleted them in the browser
  async function confirmed(): Promise<{ a: Tab; there: StorageRepo | MemoryFolder; at: string; stamp: string }> {
    const a = target.tab();
    await sample(a);
    const there = target.empty('dagboards');
    await target.use(a, there);
    clock.tick();
    await target.remove(there, target.paths(there).filter((path) => CONTENT.test(path)));
    clock.tick();
    await a.driver.sync();
    const at = clock.now().toISOString();
    await a.driver.sync({ confirm: true });
    expect(await kept(a)).toEqual({ dagboards: [], D1: undefined, snapshots: [], bricks: [], data: ['prices.csv'] });
    clock.tick();
    return { a, there, at, stamp: at.replace(/:/g, '-') };
  }

  it('is offered after a confirmed sync, with what it deleted', async () => {
    const { a, at } = await confirmed();

    const status = await a.driver.status();

    expect(status).toMatchObject({ undo: { at, deleted: DELETED, replaced: [] } });
    expect(status).not.toHaveProperty('review');
  });

  it('brings back what the sync deleted, in the browser and then in the target, and is done once', async () => {
    const { a, there, stamp } = await confirmed();

    const report = await a.driver.sync({ undo: true });

    expect(report?.restored).toEqual(['dagboards/D1.dgb', 'dagboards/D2.dgb', 'workspace/double.py', '.dagboard/snapshots/D1.json']);
    expect(report?.review).toBeUndefined();
    expect(await kept(a)).toEqual(SAMPLE);
    expect(target.paths(there)).toEqual(expect.arrayContaining(['dagboards/D1.dgb', 'dagboards/D2.dgb', 'workspace/double.py', '.dagboard/snapshots/D1.json']));
    expect(target.text(there, 'dagboards/D1.dgb')).toBe(target.text(there, `conflicts/${stamp}/dagboards/D1.dgb`));
    expect(await a.driver.status()).not.toHaveProperty('undo');
    await expect(a.driver.sync({ undo: true })).rejects.toMatchObject({ code: Code.FAILED_PRECONDITION });
    clock.tick();
    expect(await a.driver.sync()).toMatchObject({ written: [], removed: [], imported: [], deleted: [] });
  });

  it('stays offered through the syncs in between, which change nothing it brings back', async () => {
    const { a } = await confirmed();
    await save(a, 'D3', 'three');
    expect(await a.driver.sync()).toMatchObject({ written: expect.arrayContaining(['dagboards/D3.dgb']) });
    clock.tick();

    expect(await a.driver.status()).toMatchObject({ undo: { deleted: DELETED } });
    await a.driver.sync({ undo: true });

    expect(await dagboards(a)).toEqual(['D1', 'D2', 'D3']);
  });

  it('leaves alone what changed in the browser since, and brings back the rest', async () => {
    const { a } = await confirmed();
    await save(a, 'D1', 'made again');
    clock.tick();

    const report = await a.driver.sync({ undo: true });

    expect(report?.restored).toEqual(['dagboards/D2.dgb', 'workspace/double.py', '.dagboard/snapshots/D1.json']);
    expect(report?.skipped).toContain('dagboards/D1.dgb');
    expect(await tabsOf(a, 'D1')).toEqual(['made again']);
    expect(await dagboards(a)).toEqual(['D1', 'D2']);
  });

  it('keeps one: the next sync the user confirms replaces it', async () => {
    const { a, there } = await confirmed();
    await save(a, 'D3', 'three');
    await a.driver.sync();
    clock.tick();
    await target.remove(there, ['dagboards/D3.dgb']);
    clock.tick();
    expect((await a.driver.sync())?.review?.deleted.map(({ name }) => name)).toEqual(['D3']);
    await a.driver.sync({ confirm: true });
    clock.tick();

    expect(await a.driver.status()).toMatchObject({ undo: { deleted: [{ kind: 'dagboard', name: 'D3', path: 'dagboards/D3.dgb' }], replaced: [] } });
    expect((await a.driver.sync({ undo: true }))?.restored).toEqual(['dagboards/D3.dgb']);

    expect(await dagboards(a)).toEqual(['D3']);
  });
});

describe('Undo last sync that replaced files in the browser', () => {
  // A tab whose dagboards are kept in a folder, which changed each one's tab, as a pull from
  // elsewhere leaves it, and the sync the user confirmed, which took the folder's versions
  async function replaced(): Promise<{ a: Tab; folder: MemoryFolder }> {
    const a = tab(device(), clock);
    for (let i = 0; i <= SYNC_REPLACE_LIMIT; i++) {
      await save(a, `D${i}`, 'here');
    }
    const folder = new MemoryFolder({ clock: clock.ms });
    await a.use(folder);
    clock.tick();
    for (let i = 0; i <= SYNC_REPLACE_LIMIT; i++) {
      folder.edit(`dagboards/D${i}.dgb`, (file) => {
        (file.dagboard as { tabs: { name: string }[] }).tabs = [{ name: 'elsewhere' }];
      });
    }
    clock.tick();
    await a.driver.sync();
    await a.driver.sync({ confirm: true });
    expect(await tabsOf(a, 'D0')).toEqual(['elsewhere']);
    clock.tick();
    return { a, folder };
  }

  it("brings the browser's versions back, in the browser and then in the folder, after copying the folder's to conflicts/", async () => {
    const { a, folder } = await replaced();
    const theirs = folder.text('dagboards/D0.dgb');
    const stamp = clock.now().toISOString().replace(/:/g, '-');

    const report = await a.driver.sync({ undo: true });

    expect(report?.restored).toHaveLength(SYNC_REPLACE_LIMIT + 1);
    expect(report?.review).toBeUndefined();
    expect(await tabsOf(a, 'D0')).toEqual(['here']);
    expect(folder.text('dagboards/D0.dgb')).toContain('here');
    expect(folder.text(`conflicts/${stamp}/dagboards/D0.dgb`)).toBe(theirs);
  });

  it("leaves a file the browser changed since, and doesn't overwrite it in the folder", async () => {
    const { a, folder } = await replaced();
    await save(a, 'D0', 'mine');
    await a.driver.sync();
    clock.tick();

    const report = await a.driver.sync({ undo: true });

    expect(report?.skipped).toContain('dagboards/D0.dgb');
    expect(await tabsOf(a, 'D0')).toEqual(['mine']);
    expect(await tabsOf(a, 'D1')).toEqual(['here']);
    expect(folder.text('dagboards/D0.dgb')).toContain('mine');
  });

  it("says there's nothing to undo where the copies are gone, and forgets the sync", async () => {
    const { a, folder } = await replaced();
    folder.paths().filter((path) => path.startsWith('conflicts/')).forEach((path) => folder.remove(path));

    const undoing = a.driver.sync({ undo: true });

    await expect(undoing).rejects.toBeInstanceOf(RpcError);
    await expect(undoing).rejects.toMatchObject({ code: Code.FAILED_PRECONDITION });
    expect(await tabsOf(a, 'D0')).toEqual(['elsewhere']);
    expect(await a.driver.status()).not.toHaveProperty('undo');
  });
});

describe('Undo last sync of a widget and a data file', () => {
  const CANDLESTICK: WidgetPackage = {
    manifest: {
      manifestVersion: 1, name: '@acme/candlestick', version: '1.2.0', license: 'MIT', repository: 'https://github.com/acme/candlestick', script: 'widget.js',
      widget: {
        kind: 'visualization', subType: 'Candlestick', icon: 'tabler:chart-candle', inputs: [{ name: '', type: 'float', container: 'series' }], outputs: [], settings: [],
        layout: { col: 0, row: 0, w: 6, h: 4 },
      },
    },
    script: "draw('1.2.0')",
  };

  it('installs the widget the sync removed again, and brings back the data file it replaced', async () => {
    const a = tab(device(), clock);
    await sample(a);
    const widgets = new InstalledWidgets({ store: a.store, now: clock.now });
    await widgets.install(await writePackageFile(CANDLESTICK), packageFileName(CANDLESTICK.manifest));
    const folder = new MemoryFolder({ clock: clock.ms });
    await a.use(folder);
    clock.tick();
    folder.paths().filter((path) => path.startsWith('widgets/')).forEach((path) => folder.remove(path));
    folder.put('data/prices.csv', 'close\n2\n');
    clock.tick();
    expect((await a.driver.sync())?.review).toEqual({
      deleted: [{ kind: 'widget', name: 'Candlestick', path: 'widgets/Candlestick/' }],
      replaced: [{ kind: 'data', name: 'prices.csv', path: 'data/prices.csv' }],
    });
    await a.driver.sync({ confirm: true });
    expect(await widgets.list()).toEqual([]);
    clock.tick();

    const report = await a.driver.sync({ undo: true });

    expect(report?.restored).toEqual(['widgets/Candlestick/', 'data/prices.csv']);
    expect((await widgets.list()).map(({ record }) => [record.name, record.version])).toEqual([['@acme/candlestick', '1.2.0']]);
    expect(new TextDecoder().decode(await a.store.dataFile('prices.csv'))).toBe('close\n1\n');
    expect(folder.text('widgets/Candlestick/widget.js')).toBe("draw('1.2.0')");
    expect(folder.text('data/prices.csv')).toBe('close\n1\n');
  });
});

describe("Storage's Sync with undo", () => {
  it('undoes the last confirmed sync, and tells the window the status changed', async () => {
    const a = tab(device(), clock);
    await sample(a);
    const folder = new MemoryFolder({ clock: clock.ms });
    await a.use(folder);
    clock.tick();
    folder.paths().filter((path) => CONTENT.test(path)).forEach((path) => folder.remove(path));
    clock.tick();
    const service = new StorageService(a.store, a.driver);
    await service.methods()[STORAGE_SYNC]({});
    const done = (await service.methods()[STORAGE_SYNC]({ confirm: true })) as StorageStatus;
    expect(done).toMatchObject({ undo: { deleted: DELETED, replaced: [] } });
    clock.tick();
    const listening = new AbortController();
    const changes = service.changes(listening.signal);
    expect((await changes.next()).value).toEqual({ bricks: [], dagboards: [], listening: true });

    const undone = (await service.methods()[STORAGE_SYNC]({ undo: true })) as StorageStatus;

    expect(undone).not.toHaveProperty('undo');
    // What the window hears, until it hears that the status changed
    const heard = new Set<string>();
    for (let status = false; !status;) {
      const { bricks, dagboards: boards = [], status: moved } = (await changes.next()).value as StorageChanges;
      [...bricks, ...boards].forEach((id) => heard.add(id));
      status = moved === true;
    }
    expect([...heard].sort()).toEqual(['_private/D1', '_private/D2', '_private/double']);
    expect(await kept(a)).toEqual(SAMPLE);
    listening.abort();
  });
});

describe('Undo last sync with a repo whose last commit failed', () => {
  // A tab with the sample kept in a GitHub repo that then lost its dagboards and bricks, and the
  // review its next sync stopped at
  async function stopped(): Promise<{ a: Tab; host: FakeGitHub; repo: StorageRepo; review: unknown }> {
    const host = new FakeGitHub({ clock: clock.ms });
    const a = tab(device(), clock, { repos: host.repos() as Repos });
    await sample(a);
    const repo = host.repo('ada/dagboards');
    await a.useRepo(repo);
    clock.tick();
    await host.commit(repo, 'Remove files elsewhere', Object.fromEntries(host.paths(repo).filter((path) => CONTENT.test(path)).map((path) => [path, null])));
    clock.tick();
    const review = (await a.driver.sync())?.review;
    expect(review).toBeDefined();
    return { a, host, repo, review };
  }

  const refused = () => new Response(JSON.stringify({ message: 'Update is not a fast forward' }), { status: 422 });

  it("brings back what the confirmed sync deleted, from the copies committed before the browser's changed", async () => {
    const { a, host, repo } = await stopped();
    // The host takes the commit of the copies, and refuses to move the branch for the sync's last one
    let moves = 0;
    host.fail = (request) => (request.method === 'PATCH' && ++moves === 2 ? refused() : undefined);

    await expect(a.driver.sync({ confirm: true })).rejects.toBeInstanceOf(RpcError);

    host.fail = undefined;
    expect(await dagboards(a)).toEqual([]);
    expect(host.paths(repo)).toEqual(expect.arrayContaining([expect.stringMatching(/^conflicts\/[^/]+\/dagboards\/D1\.dgb$/)]));
    const status = await a.driver.status();
    expect(status).not.toHaveProperty('review');
    expect(status).toMatchObject({ undo: { deleted: DELETED, replaced: [] } });
    clock.tick();

    await a.driver.sync({ undo: true });

    expect(await kept(a)).toEqual(SAMPLE);
    expect(host.paths(repo)).toEqual(expect.arrayContaining(['dagboards/D1.dgb', 'dagboards/D2.dgb', 'workspace/double.py']));
  });

  it('leaves the browser as it was where the commit of the copies fails', async () => {
    const { a, host, review } = await stopped();
    host.fail = (request) => (request.method === 'PATCH' ? refused() : undefined);

    await expect(a.driver.sync({ confirm: true })).rejects.toBeInstanceOf(RpcError);

    expect(await kept(a)).toEqual(SAMPLE);
    expect(await a.driver.status()).toMatchObject({ review });
  });
});
