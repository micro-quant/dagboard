// The workspace's release of the managed Python environment, over the router: a new
// workspace pins the app's release with its first save, and its lock carries it; a pinned workspace
// runs its release; a check recomputes the dagboards on a newer release, apart from the workspace,
// and compares them with their saved results, and the lock moves only once the update is applied;
// a library or a dagboard brought in that needs a newer release says so.

import { EXPORT_BUNDLE, IMPORT_BUNDLE } from '@microquant/contracts/bundles';
import { Client, Code, RpcError, serve } from '@microquant/contracts/rpc';
import type { DagResultsJson } from '@microquant/contracts/shared/dag';
import {
  SOURCES_APPLY_ENVIRONMENT, SOURCES_CHECK_ENVIRONMENT, SOURCES_ENVIRONMENT, type EnvironmentCheck, type EnvironmentStatus,
} from '@microquant/contracts/sources';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { unzip } from '../../src/bundles/files.ts';
import { readRepo } from '../../src/bundles/repo.ts';
import { ENVIRONMENT, WorkspaceEnvironment, type EnvironmentReleases } from '../../src/environments/workspace.ts';
import { createRouter, type Router, type RouterOptions } from '../../src/router.ts';
import { ObjectStore } from '../../src/store/index.ts';
import { brickMeta, fn, t, v, vm } from '../engine/builders.ts';
import { FakeHost, hang, libraryBrick } from '../hosts/fake-host.ts';
import { MemoryDriver, MemoryStorage } from '../store/memory-driver.ts';

const DAGBOARDS = { org: '_root', name: '_private', objectType: 'mq.dagboard.Dagboard' };
const SNAPSHOTS = { ...DAGBOARDS, objectType: 'mq.dag.DagResults' };
const PYTHON = '_root.lib/pyodide';
const LIBRARY = ['one', 'two'].map((path) => libraryBrick('basics', path, brickMeta({ x: t.float }, { '': t.float })));
// A node of a library brick, with a fixture, so that it computes
const node = (path: string) => fn(`_root.lib/basics/${path}`, { x: { type: t.float, fixture: v.float(1) } }, { '': t.float });
// Each release's assets, where the app keeps them
const ASSETS: Record<string, string> = { 'py-2026.10': 'https://app.test/pyodide/aaaa/', 'py-2026.11': 'https://app.test/pyodide/bbbb/' };

let ports: MessagePort[] = [];
let closing: { close(): void }[] = [];

afterEach(() => {
  ports.forEach((p) => p.close());
  ports = [];
  closing.forEach((c) => c.close());
  closing = [];
});

function connect(router: Router): Client {
  const { port1, port2 } = new MessageChannel();
  ports.push(port1, port2);
  serve(port2, router);
  return new Client(port1);
}

const errorOf = (call: Promise<unknown>): Promise<RpcError> =>
  call.then(() => expect.unreachable('the call should have failed'), (e: unknown) => e as RpcError);

// A release's host: `one` answers what the release makes of it, and `two` 2 on every release
const hostOf = (one: number) => new FakeHost({
  library: {
    'basics.one': () => ({ union: { case: 'outputs', value: vm({ '': v.float(one) }) } }),
    'basics.two': () => ({ union: { case: 'outputs', value: vm({ '': v.float(2) }) } }),
  },
});

/** The app's releases, the app's own being `current`, with a host for each, which `one` answers 10 or 11 on. */
function releasesOf(current: string, known: Record<string, string> = ASSETS) {
  const hosts = new Map(Object.entries(known).map(([release, at]) => [at, hostOf(Number(release.slice(-2)))]));
  const closed: string[] = [];
  const releases = {
    current: vi.fn(async () => current),
    assets: vi.fn(async (release: string) => known[release]),
    use: vi.fn<(assets: string) => void>(),
    hosts: vi.fn((at: string) => ({
      hosts: new Map([[PYTHON, hosts.get(at)!]]), sandboxHosts: () => ({ hosts: new Map([[PYTHON, hosts.get(at)!]]), close: () => {} }), close: () => closed.push(at),
    })),
  } satisfies EnvironmentReleases;
  return { releases, hosts, closed };
}

interface WorkspaceOptions {
  /** The app's own release. Default: py-2026.11. */
  current?: string;
  /** The release the workspace's store pins as it opens. Default: none. */
  pin?: string;
  /** The releases the app has. Default: ASSETS. */
  known?: Record<string, string>;
  /** The workspace's runtime hosts. Default: a host whose `one` answers 0. */
  hosts?: RouterOptions['hosts'];
}

const pinObject = (release: string) => ({ ...ENVIRONMENT, object: { '@type': ENVIRONMENT.type, release } });

async function workspace({ current = 'py-2026.11', pin, known, hosts: running = new Map([[PYTHON, hostOf(0)]]) }: WorkspaceOptions = {}) {
  const storage = new MemoryStorage();
  if (pin !== undefined) {
    const seed = new ObjectStore({ driver: new MemoryDriver(storage), persist: async () => true });
    await seed.save(pinObject(pin));
    seed.close();
  }
  const store = new ObjectStore({ driver: new MemoryDriver(storage), persist: async () => true });
  closing.push(store);
  const { releases, hosts, closed } = releasesOf(current, known);
  const client = connect(createRouter({ store, library: LIBRARY, hosts: running, environments: releases }));
  return { store, client, releases, hosts, closed };
}

const DAGBOARD = {
  '@type': 'mq.dagboard.Dagboard',
  dag: { nodes: { 1: node('one'), 2: node('two') }, arcs: [] },
};

const put = (client: Client, objectId: string, object: object = DAGBOARD, bucket = DAGBOARDS) =>
  client.unary('mq.object_store.SimpleObjectStore/PutObject', { bucket, objectId, object });

// The saved results of a dagboard whose `one` gave `one`
const snapshot = (one: number) => ({
  '@type': 'mq.dag.DagResults',
  results: [{ id: 1, results: { items: [{ name: '', value: v.float(one) }] } }, { id: 2, results: { items: [{ name: '', value: v.float(2) }] } }],
});

const status = (client: Client) => client.unary(SOURCES_ENVIRONMENT, {}) as Promise<EnvironmentStatus>;

const pinned = async (store: ObjectStore) => (await store.get(ENVIRONMENT.type, ENVIRONMENT.id).catch(() => ({ object: null }))).object;

const lockOf = async (client: Client, request: object = {}) =>
  (await readRepo(unzip(await client.unary(EXPORT_BUNDLE, request) as Uint8Array), [])).lock;

describe("a workspace's environment release", () => {
  it("is the app's for a new workspace, pinned with its first save, which its lock carries", async () => {
    const { store, client, releases } = await workspace();
    expect(await pinned(store)).toBeNull();
    expect(await status(client)).toEqual({ running: 'py-2026.11', current: 'py-2026.11', needs: [] });

    await put(client, 'FX');
    await vi.waitFor(async () => expect(await pinned(store)).toMatchObject({ release: 'py-2026.11' }));
    expect(await status(client)).toEqual({ pinned: 'py-2026.11', running: 'py-2026.11', current: 'py-2026.11', needs: [] });
    expect((await lockOf(client)).environment).toBe('py-2026.11');
    // The hosts run the app's own
    expect(releases.use).toHaveBeenLastCalledWith(ASSETS['py-2026.11']);
  });

  it('runs a pinned release, before any brick runs, and offers the update to the newer one', async () => {
    // The host answers 10 once it runs py-2026.10's assets, as the pool's workers do once use() moves them
    let assets = '';
    const running = new FakeHost({
      library: { 'basics.one': () => ({ union: { case: 'outputs', value: vm({ '': v.float(assets === ASSETS['py-2026.10'] ? 10 : 0) }) } }) },
    });
    const { client, releases } = await workspace({ pin: 'py-2026.10', hosts: new Map([[PYTHON, running]]) });
    releases.use.mockImplementation((at) => {
      assets = at;
    });

    const { results } = await client.unary('mq.dag.DagService/Compute', { dag: { nodes: { 1: node('one') }, arcs: [] } }) as DagResultsJson;
    expect(results?.[0]?.results).toEqual({ items: [{ name: '', value: v.float(10) }] });
    expect(await status(client)).toEqual({ pinned: 'py-2026.10', running: 'py-2026.10', current: 'py-2026.11', update: 'py-2026.11', needs: [] });
    expect((await lockOf(client)).environment).toBe('py-2026.10');
  });

  it("runs the app's own where it no longer has the pinned release, and says so", async () => {
    const { client, releases } = await workspace({ pin: 'py-2026.10', known: { 'py-2026.11': ASSETS['py-2026.11']! } });
    expect(await status(client)).toEqual({ pinned: 'py-2026.10', running: 'py-2026.11', current: 'py-2026.11', update: 'py-2026.11', needs: [] });
    expect(releases.use).toHaveBeenLastCalledWith(ASSETS['py-2026.11']);
    await expect(errorOf(client.unary(SOURCES_CHECK_ENVIRONMENT, { release: 'py-2026.10' }))).resolves.toMatchObject({
      code: Code.FAILED_PRECONDITION, message: expect.stringContaining("doesn't have Python environment py-2026.10"),
    });
  });
});

describe("an environment update's check", () => {
  // A workspace pinned to py-2026.10, with FX saved as that release computed it and Plain with no saved results
  async function older() {
    const pinnedWorkspace = await workspace({ pin: 'py-2026.10' });
    const { client } = pinnedWorkspace;
    await put(client, 'FX');
    await put(client, 'FX', snapshot(10), SNAPSHOTS);
    await put(client, 'Plain');
    expect(await status(client)).toMatchObject({ pinned: 'py-2026.10', update: 'py-2026.11' });
    return pinnedWorkspace;
  }

  it("recomputes every dagboard on the newer release, on hosts of its own, and compares each with its saved results, and the lock stays", async () => {
    const { store, client, releases, hosts, closed } = await older();
    await put(client, 'Same');
    await put(client, 'Same', snapshot(11), SNAPSHOTS);
    releases.use.mockClear();

    const check = await client.unary(SOURCES_CHECK_ENVIRONMENT, { release: 'py-2026.11' }) as EnvironmentCheck;
    expect(check).toEqual({
      release: 'py-2026.11',
      from: 'py-2026.10',
      dagboards: [
        { id: 'FX', outcome: 'differs', bricks: ['_root.lib/basics/one'] },
        { id: 'Plain', outcome: 'unsaved' },
        { id: 'Same', outcome: 'same' },
      ],
    });
    // On the newer release's hosts, which close once it's done
    expect(releases.hosts).toHaveBeenCalledWith(ASSETS['py-2026.11']);
    expect(hosts.get(ASSETS['py-2026.11']!)!.requests.length).toBeGreaterThan(0);
    expect(closed).toEqual([ASSETS['py-2026.11']]);
    // Nothing moved: the pin, what runs, or the saved results
    expect(releases.use).not.toHaveBeenCalled();
    expect(await pinned(store)).toMatchObject({ release: 'py-2026.10' });
    expect((await lockOf(client)).environment).toBe('py-2026.10');
    expect((await store.get('mq.dag.DagResults', 'FX')).object).toMatchObject(snapshot(10));
  });

  it('moves the lock once the update is applied, and the hosts run the newer release', async () => {
    const { store, client, releases } = await older();
    await client.unary(SOURCES_CHECK_ENVIRONMENT, { release: 'py-2026.11' });

    expect(await client.unary(SOURCES_APPLY_ENVIRONMENT, { release: 'py-2026.11' })).toEqual({
      pinned: 'py-2026.11', running: 'py-2026.11', current: 'py-2026.11', needs: [],
    });
    expect(releases.use).toHaveBeenLastCalledWith(ASSETS['py-2026.11']);
    expect(await pinned(store)).toMatchObject({ release: 'py-2026.11' });
    expect((await lockOf(client)).environment).toBe('py-2026.11');
  });

  it("refuses a name that isn't a release's, and a release the app doesn't have", async () => {
    const { client } = await older();
    await expect(errorOf(client.unary(SOURCES_CHECK_ENVIRONMENT, { release: 'latest' }))).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
    await expect(errorOf(client.unary(SOURCES_APPLY_ENVIRONMENT, { release: 'py-2027.01' }))).resolves.toMatchObject({ code: Code.FAILED_PRECONDITION });
  });

  it("stops with the call's signal", async () => {
    const { client, hosts, closed } = await older();
    const stuck = new FakeHost({ library: { 'basics.one': hang, 'basics.two': hang } });
    hosts.set(ASSETS['py-2026.11']!, stuck);
    const controller = new AbortController();
    const call = client.unary(SOURCES_CHECK_ENVIRONMENT, { release: 'py-2026.11' }, { signal: controller.signal });
    await vi.waitFor(() => expect(stuck.signals.length).toBeGreaterThan(0));
    controller.abort();
    await expect(call).rejects.toThrow();
    await vi.waitFor(() => expect(stuck.signals.every(({ aborted }) => aborted)).toBe(true));
    await vi.waitFor(() => expect(closed).toEqual([ASSETS['py-2026.11']]));
  });
});

describe('what needs a newer release', () => {
  it("names a source's library that requires one, until the workspace runs it", async () => {
    // The libraries come from the sources, whose refusal sources/sources.test.ts checks: here, from a stand-in
    const libraries = vi.fn(async () => [{ name: 'rates', source: 'acme', release: 'py-2026.11' }]);
    const store = new ObjectStore({ driver: new MemoryDriver(new MemoryStorage()), persist: async () => true });
    await store.save(pinObject('py-2026.10'));
    const { releases } = releasesOf('py-2026.11');
    const environment = new WorkspaceEnvironment({ store, releases, libraries, draft: () => expect.unreachable() });
    closing.push(store, environment);
    expect((await environment.status()).needs).toEqual([{ kind: 'library', name: 'rates', source: 'acme', release: 'py-2026.11' }]);
    // Once the workspace runs it, nothing needs another
    await environment.apply('py-2026.11');
    expect((await environment.status()).needs).toEqual([]);
  });

  it('names the dagboards brought in from a workspace on a newer release, and the pin stays', async () => {
    const { store, client } = await workspace({ pin: 'py-2026.10' });
    // Another device, whose app has py-2026.12
    const other = await workspace({ current: 'py-2026.12', known: { ...ASSETS, 'py-2026.12': 'https://app.test/pyodide/cccc/' } });
    await put(other.client, 'Moon');
    await vi.waitFor(async () => expect(await pinned(other.store)).toMatchObject({ release: 'py-2026.12' }));

    const bundle = await other.client.unary(EXPORT_BUNDLE, { dagboards: ['Moon'] }) as Uint8Array;
    await client.unary(IMPORT_BUNDLE, { bundle, conflicts: 'replace' });
    expect((await status(client)).needs).toEqual([{ kind: 'dagboard', name: 'Moon', release: 'py-2026.12' }]);
    // The pin stays
    expect(await pinned(store)).toMatchObject({ release: 'py-2026.10' });
  });

  it('forgets what a dagboard brought in needs once the dagboard is deleted', async () => {
    const { store, client } = await workspace({ pin: 'py-2026.10' });
    const other = await workspace({ current: 'py-2026.12', known: { ...ASSETS, 'py-2026.12': 'https://app.test/pyodide/cccc/' } });
    await put(other.client, 'Moon');
    await vi.waitFor(async () => expect(await pinned(other.store)).toMatchObject({ release: 'py-2026.12' }));
    const bundle = await other.client.unary(EXPORT_BUNDLE, { dagboards: ['Moon'] }) as Uint8Array;
    await client.unary(IMPORT_BUNDLE, { bundle, conflicts: 'replace' });
    expect((await status(client)).needs).toEqual([{ kind: 'dagboard', name: 'Moon', release: 'py-2026.12' }]);

    await client.unary('mq.object_store.SimpleObjectStore/DeleteObject', { bucket: DAGBOARDS, ref: { objectId: 'Moon' } });
    expect((await status(client)).needs).toEqual([]);
    // A new dagboard of its name needs nothing
    await put(client, 'Moon');
    expect((await status(client)).needs).toEqual([]);
    await vi.waitFor(async () => expect(await pinned(store)).not.toHaveProperty('dagboards'));
  });

  it('forgets what a dagboard brought in needs once one from a workspace on its release replaces it', async () => {
    const { client } = await workspace({ pin: 'py-2026.10' });
    const newer = await workspace({ current: 'py-2026.12', known: { ...ASSETS, 'py-2026.12': 'https://app.test/pyodide/cccc/' } });
    await put(newer.client, 'Moon');
    await vi.waitFor(async () => expect(await pinned(newer.store)).toMatchObject({ release: 'py-2026.12' }));
    await client.unary(IMPORT_BUNDLE, { bundle: await newer.client.unary(EXPORT_BUNDLE, { dagboards: ['Moon'] }), conflicts: 'replace' });
    expect((await status(client)).needs).toEqual([{ kind: 'dagboard', name: 'Moon', release: 'py-2026.12' }]);

    const same = await workspace({ pin: 'py-2026.10' });
    await put(same.client, 'Moon');
    await client.unary(IMPORT_BUNDLE, { bundle: await same.client.unary(EXPORT_BUNDLE, { dagboards: ['Moon'] }), conflicts: 'replace' });
    expect((await status(client)).needs).toEqual([]);
  });

  it("takes the release of a backup restored in a new workspace, an earlier one too", async () => {
    const older = await workspace({ pin: 'py-2026.10' });
    await put(older.client, 'FX');
    const backup = await older.client.unary(EXPORT_BUNDLE, {}) as Uint8Array;
    const { store, client, releases } = await workspace();

    await client.unary(IMPORT_BUNDLE, { bundle: backup, conflicts: 'replace' });
    expect(await pinned(store)).toMatchObject({ release: 'py-2026.10' });
    expect(await status(client)).toMatchObject({ pinned: 'py-2026.10', running: 'py-2026.10', update: 'py-2026.11' });
    expect(releases.use).toHaveBeenLastCalledWith(ASSETS['py-2026.10']);
  });

  it("takes the release a folder's lock pins, before it's saved, over the app's, which a save meanwhile leaves", async () => {
    const store = new ObjectStore({ driver: new MemoryDriver(new MemoryStorage()), persist: async () => true });
    const { releases } = releasesOf('py-2026.11');
    const environment = new WorkspaceEnvironment({ store, releases, draft: () => expect.unreachable() });
    closing.push(store, environment);
    // A dagboard saved as the folder's sync gives its release, which would pin the app's in a new workspace
    await store.save({ type: DAGBOARDS.objectType, id: 'FX', object: DAGBOARD });
    const kept = environment.keep('py-2026.10');
    // The lock the sync writes meanwhile pins it
    expect(await environment.locked()).toBe('py-2026.10');
    await kept;
    await vi.waitFor(async () => expect(await pinned(store)).toMatchObject({ release: 'py-2026.10' }));
    expect(await environment.locked()).toBe('py-2026.10');
  });

  it("takes a newer release from a backup of the workspace's own", async () => {
    const newer = await workspace({ pin: 'py-2026.11' });
    await put(newer.client, 'FX');
    const backup = await newer.client.unary(EXPORT_BUNDLE, {}) as Uint8Array;
    const { store, client } = await workspace({ pin: 'py-2026.10' });

    await client.unary(IMPORT_BUNDLE, { bundle: backup, conflicts: 'replace' });
    await vi.waitFor(async () => expect(await pinned(store)).toMatchObject({ release: 'py-2026.11' }));
    expect((await status(client)).needs).toEqual([]);
  });
});
