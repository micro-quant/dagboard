// The port router, called over a MessageChannel as backend-worker calls it: requests and answers
// in the gateway's JSON, streaming order, cancellation part way through a stream, the object store
// and the function registry, the Bundles methods with bytes both ways, the Storage methods, over a
// folder's driver too, the methods of the subsets that both editions serve, and errors as gRPC
// codes. Also the worker's CONNECT handshake.

import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { fromJson } from '@bufbuild/protobuf';
import { DAGBOARD_SOURCE, EXPORT_BUNDLE, IMPORT_BUNDLE, LIST_SOURCES, PREVIEW_BUNDLE, READ_SOURCE, TRUST_DAGBOARD, UPDATE_SOURCE } from '@microquant/contracts/bundles';
import { Client, Code, CONNECT, RpcError, serve } from '@microquant/contracts/rpc';
import { RuntimeSpawner } from '@microquant/contracts/runtime-worker';
import {
  DRIVE_PROVIDERS, STORAGE_CHANGES, STORAGE_DRIVE_FOLDERS, STORAGE_DRIVE_TOKEN, STORAGE_SHARE, STORAGE_STATUS, STORAGE_SYNC, STORAGE_USE_BROWSER,
  STORAGE_USE_DRIVE, STORAGE_USE_FOLDER, STORAGE_VISIBLE,
} from '@microquant/contracts/storage';
import { AiChatService } from '@microquant/contracts/shared/ai_chat_subset';
import { ClusterInterfaceService } from '@microquant/contracts/shared/cluster_interface_subset';
import type { DagResultsJson, StreamedNodeResultsJson } from '@microquant/contracts/shared/dag';
import { SimpleObjectStore } from '@microquant/contracts/shared/object_store_subset';
import { ValueMapSchema } from '@microquant/contracts/shared/wire_types';
import packages from '@microquant/pyodide-host/packages.json' with { type: 'json' };
import { R_DEPENDENCIES, R_VERSION } from '@microquant/webr-host/runtime';
import lock from 'pyodide/pyodide-lock.json' with { type: 'json' };
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { unzip } from '../src/bundles/files.ts';
import type { FunctionExecutor } from '../src/engine/index.ts';
import { listen, type Scope } from '../src/listen.ts';
import { createRouter, type Router } from '../src/router.ts';
import { Drives } from '../src/store/drive/index.ts';
import { FolderDriver, ObjectStore, type FolderDriverOptions } from '../src/store/index.ts';
import { arc, brickMeta, fn, t, v, vmJson } from './engine/builders.ts';
import { FakeExecutor } from './engine/fake-executor.ts';
import { libraryBrick } from './hosts/fake-host.ts';
import { FakeAccountFolder, FakeAccountStorage } from './store/account-fakes.ts';
import { FakeDrive, FakeDriveFolder } from './store/drive-fakes.ts';
import { Lock, ManualTimers, MemoryDeviceStore } from './store/folder-fakes.ts';
import { MemoryDriver, MemoryStorage } from './store/memory-driver.ts';
import { MemoryFolder } from './store/memory-folder.ts';

let ports: MessagePort[] = [];

function connect(router: Router): Client {
  const { port1, port2 } = new MessageChannel();
  ports.push(port1, port2);
  serve(port2, router);
  return new Client(port1);
}

afterEach(() => {
  ports.forEach((p) => p.close());
  ports = [];
});

const errorOf = (call: Promise<unknown>): Promise<RpcError> =>
  call.then(() => expect.unreachable('the call should have failed'), (e: unknown) => e as RpcError);

// The status once the first sync that choosing a place stopped for its review is continued, as the user does in Storage
const continued = async (call: (method: string, body?: unknown) => Promise<unknown>, chosen: Promise<unknown>): Promise<unknown> => {
  const status = await chosen as { review?: { first?: unknown } };
  return status.review?.first === undefined ? status : call(STORAGE_SYNC, { confirm: true });
};

// _private/double doubles x, and _private/one gives 1
const doubling = (): FakeExecutor => new FakeExecutor({
  '_private/one': { metadata: brickMeta({}, { '': t.float }), run: () => ({ union: { case: 'outputs', value: fromFloat(1) } }) },
  '_private/double': {
    metadata: brickMeta({ x: t.float }, { '': t.float }),
    run: (inputs) => {
      const x = inputs?.items[0].value?.union;
      const value = x?.case === 'scalar' && x.value.union.case === 'float' ? x.value.union.value : NaN;
      return { union: { case: 'outputs', value: fromFloat(2 * value) } };
    },
  },
});

const fromFloat = (x: number) => fromJson(ValueMapSchema, vmJson({ '': v.float(x) }));

// One, then double it three times
const CHAIN = {
  dag: {
    nodes: {
      1: fn('_private/one', {}, { '': t.float }),
      2: fn('_private/double', { x: t.float }, { '': t.float }),
      3: fn('_private/double', { x: t.float }, { '': t.float }),
      4: fn('_private/double', { x: t.float }, { '': t.float }),
    },
    arcs: [arc(1, '', 2, 'x'), arc(2, '', 3, 'x'), arc(3, '', 4, 'x')],
  },
};

const floatOf = (results: unknown): number => (results as { items: { value: { scalar: { float: number } } }[] }).items[0].value.scalar.float;

describe('DagService', () => {
  it('Validate answers with the bad nodes in the gateway JSON', async () => {
    const client = connect(createRouter());
    const bad = await client.unary('mq.dag.DagService/Validate', { nodes: CHAIN.dag.nodes, arcs: [...CHAIN.dag.arcs, arc(1, '', 2, 'y')] });
    expect(bad).toEqual({
      items: { 2: { code: 'MISSING_INPUT', message: 'Arc with non-existing target slot', details: { slot: '"y"' } } },
    });
  });

  it('FindCycles finds a cycle', async () => {
    const client = connect(createRouter());
    const cycles = await client.unary('mq.dag.DagService/FindCycles', { nodes: CHAIN.dag.nodes, arcs: [...CHAIN.dag.arcs, arc(4, '', 2, 'x')] });
    expect(cycles).toEqual({ items: [{ items: expect.arrayContaining([2, 3, 4]) }] });
  });

  it('Compute computes on the executor it is given', async () => {
    const client = connect(createRouter({ executor: doubling() }));
    const { results } = (await client.unary('mq.dag.DagService/Compute', CHAIN)) as DagResultsJson;
    expect(results?.map((r) => [r.id, floatOf(r.results)])).toEqual([[1, 1], [2, 2], [3, 4], [4, 8]]);
  });

  it('Compute fails a brick whose runtime has no host, naming the runtime, and one that is not there', async () => {
    const client = connect(createRouter({ library: [libraryBrick('basics', 'one', brickMeta({}, { '': t.float }))] }));
    const dag = { ...CHAIN.dag, nodes: { ...CHAIN.dag.nodes, 1: fn('_root.lib/basics/one', {}, { '': t.float }) } };
    const { results } = (await client.unary('mq.dag.DagService/Compute', { dag })) as DagResultsJson;
    expect(results?.map((r) => [r.id, r.error?.code, r.error?.message])).toEqual([
      [1, 'COMPUTATION_ERROR', 'no runtime host runs _root.lib/pyodide, the runtime of _root.lib/basics/one'],
      [2, 'PARENT_ERROR', ''],
      [3, 'PARENT_ERROR', ''],
      [4, 'PARENT_ERROR', ''],
    ]);
    const missing = (await client.unary('mq.dag.DagService/Compute', CHAIN)) as DagResultsJson;
    expect(missing.results?.[0].error).toEqual({ code: 'COMPUTATION_ERROR', message: 'could not retrieve FunctionInfo from store: No id `one`', details: {} });
  });

  it('ComputeAsync streams the computation id first, then each result as its node finishes', async () => {
    const client = connect(createRouter({ executor: doubling() }));
    const items: StreamedNodeResultsJson[] = [];
    for await (const item of client.stream('mq.dag.DagService/ComputeAsync', CHAIN)) {
      items.push(item as StreamedNodeResultsJson);
    }
    expect(items[0]).toEqual({ computationUuid: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect(items.slice(1).map(({ results }) => [results?.id, floatOf(results?.results)])).toEqual([[1, 1], [2, 2], [3, 4], [4, 8]]);
  });

  it('ComputeAsync stops the computation when the call is cancelled part way through', async () => {
    const executor = doubling();
    const signals: AbortSignal[] = [];
    const blocking: FunctionExecutor = {
      metadata: (id) => executor.metadata(id),
      // Node 3 runs until it is aborted
      compute: (id, inputs, signal) => {
        signals.push(signal);
        return signals.length < 3 ? executor.compute(id, inputs) : new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
      },
    };
    const client = connect(createRouter({ executor: blocking }));
    const controller = new AbortController();
    const reason = new Error('the user left');
    const items: unknown[] = [];
    const err = await (async () => {
      for await (const item of client.stream('mq.dag.DagService/ComputeAsync', CHAIN, { signal: controller.signal })) {
        items.push(item);
        if (items.length === 3) {
          // the uuid and nodes 1 and 2: node 3 is running
          await expect.poll(() => signals.length).toBe(3);
          controller.abort(reason);
        }
      }
    })().catch((e: unknown) => e);
    expect(err).toBe(reason);
    expect(items).toHaveLength(3);
    await expect.poll(() => signals[2].aborted).toBe(true);
    expect(signals[2].reason).toMatchObject({ code: Code.CANCELLED });
    expect(executor.calls).toHaveLength(2);
  });

  it('Compute stops the computation when the call is cancelled', async () => {
    const signals: AbortSignal[] = [];
    const client = connect(createRouter({
      executor: {
        metadata: async () => undefined,
        compute: (_, __, signal) => {
          signals.push(signal);
          return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
        },
      },
    }));
    const controller = new AbortController();
    const call = client.unary('mq.dag.DagService/Compute', CHAIN, { signal: controller.signal });
    await expect.poll(() => signals.length).toBe(1);
    controller.abort(new Error('stop'));
    await expect(call).rejects.toThrow('stop');
    await expect.poll(() => signals[0].aborted).toBe(true);
  });
});

describe('the runtime catalogue', () => {
  const PYODIDE = { org: '_root', bucket: 'lib', name: 'pyodide' };
  const R = { org: '_root', bucket: 'lib', name: 'r' };

  it("ListRuntimeEnvironments lists Pyodide's Python, then webR's R, for any org, bucket and name", async () => {
    const client = connect(createRouter());
    await expect(client.unary('mq.cluster_interface.ClusterInterfaceService/ListRuntimeEnvironments', { org: '*', bucket: '*', name: '*' }))
      .resolves.toEqual({ ids: [PYODIDE, R] });
    await expect(client.unary('mq.cluster_interface.ClusterInterfaceService/ListRuntimeEnvironments', { ...PYODIDE }))
      .resolves.toEqual({ ids: [PYODIDE] });
  });

  it('lists nothing for a query that matches no runtime', async () => {
    const client = connect(createRouter());
    for (const query of [{ org: 'test', bucket: '*', name: '*' }, { org: '*', bucket: 'shared', name: '*' }, { org: '*', bucket: '*', name: 'mq' }, {}]) {
      await expect(client.unary('mq.cluster_interface.ClusterInterfaceService/ListRuntimeEnvironments', query)).resolves.toEqual({ ids: [] });
    }
  });

  it("ListRuntimeEnvironmentDetails gives each one's language, its version and the host's packages, and no enterprise field", async () => {
    const client = connect(createRouter());
    await expect(client.unary('mq.cluster_interface.ClusterInterfaceService/ListRuntimeEnvironmentDetails', { org: '*', bucket: '*', name: '*' }))
      .resolves.toEqual({
        items: [
          { id: PYODIDE, language: 'python', languageVersion: lock.info.python, dependencies: packages },
          { id: R, language: 'r', languageVersion: R_VERSION, dependencies: R_DEPENDENCIES },
        ],
      });
  });
});

describe('the subsets', () => {
  it('serve each method of the enterprise services in common/contracts/subsets, and no other', () => {
    const methods = createRouter().methods;
    for (const service of [SimpleObjectStore, AiChatService, ClusterInterfaceService]) {
      expect(methods.filter((m) => m.startsWith(`${service.typeName}/`))).toEqual(service.methods.map((m) => `${service.typeName}/${m.name}`).sort());
    }
  });
});

describe('the object store and the function registry', () => {
  const PYODIDE = { org: '_root', bucket: 'lib', name: 'pyodide' };
  const SETTINGS = { org: 'test', name: '_private', objectType: 'mq.settings.UserSettings' };
  let store: ObjectStore;

  beforeEach(() => {
    store = new ObjectStore({ indexedDB: new IDBFactory(), persist: async () => true });
  });

  afterEach(() => store.close());

  it('PutObject saves an object that GetObject answers with, in the gateway JSON', async () => {
    const client = connect(createRouter({ store }));
    const object = { '@type': 'mq.settings.UserSettings', siteAppearance: { styles: { dark: 1 } } };
    const metadata = await client.unary('mq.object_store.SimpleObjectStore/PutObject', { bucket: SETTINGS, objectId: 'studio.settings', object });
    expect(metadata).toMatchObject({ hash: expect.any(String), bytes: expect.any(String), searchMetadata: null });
    await expect(client.unary('mq.object_store.SimpleObjectStore/GetObject', { objectRef: { bucket: SETTINGS, ref: { objectId: 'studio.settings' } } }))
      .resolves.toMatchObject({ bucket: '_private', metadata, object: { '@type': 'mq.settings.UserSettings', siteAppearance: { styles: { dark: 1 } } }, tags: [] });
  });

  it('PutObject and DeleteObject of a dagboard delete its snapshot, and of another object keep it', async () => {
    const client = connect(createRouter({ store }));
    const DAGBOARDS = { org: '_root', name: '_private', objectType: 'mq.dagboard.Dagboard' };
    const SNAPSHOTS = { ...DAGBOARDS, objectType: 'mq.dag.DagResults' };
    const put = (bucket: object, objectId: string, object: object) =>
      client.unary('mq.object_store.SimpleObjectStore/PutObject', { bucket, objectId, object });
    const remove = (bucket: object, objectId: string) =>
      client.unary('mq.object_store.SimpleObjectStore/DeleteObject', { bucket, ref: { objectId } });
    const snapshotIds = async () => (await store.list('mq.dag.DagResults')).map(({ id }) => id);
    const snapshot = { '@type': 'mq.dag.DagResults', results: [{ id: 1, results: { items: [] } }] };

    await put(SNAPSHOTS, 'board', snapshot);
    await put(SETTINGS, 'board', { '@type': 'mq.settings.UserSettings' });
    expect(await snapshotIds()).toEqual(['board']);
    // sos trims the id's spaces, and so does the snapshot's delete
    await put(DAGBOARDS, ' board ', { '@type': 'mq.dagboard.Dagboard', tabs: [{ name: 'Main' }] });
    expect(await snapshotIds()).toEqual([]);

    await put(SNAPSHOTS, 'board', snapshot);
    await expect(errorOf(remove(DAGBOARDS, 'none'))).resolves.toMatchObject({ code: Code.NOT_FOUND });
    await remove(SETTINGS, 'board');
    expect(await snapshotIds()).toEqual(['board']);
    await remove(DAGBOARDS, 'board');
    expect(await snapshotIds()).toEqual([]);
  });

  it("keeps a dagboard's picture through its saves, and DeleteObject of the dagboard deletes it", async () => {
    const client = connect(createRouter({ store }));
    const DAGBOARDS = { org: '_root', name: '_private', objectType: 'mq.dagboard.Dagboard' };
    const PREVIEWS = { ...DAGBOARDS, objectType: 'google.protobuf.Struct' };
    const preview = { '@type': 'google.protobuf.Struct', svg: '<svg xmlns="http://www.w3.org/2000/svg"/>' };
    const previewIds = async () => (await store.list('google.protobuf.Struct', '^preview/')).map(({ id }) => id);

    await client.unary('mq.object_store.SimpleObjectStore/PutObject', { bucket: DAGBOARDS, objectId: 'board', object: { '@type': 'mq.dagboard.Dagboard' } });
    await client.unary('mq.object_store.SimpleObjectStore/PutObject', { bucket: PREVIEWS, objectId: 'preview/board', object: preview });
    await client.unary('mq.object_store.SimpleObjectStore/PutObject', { bucket: DAGBOARDS, objectId: 'board', object: { '@type': 'mq.dagboard.Dagboard', tabs: [{ name: 'Main' }] } });
    await expect(client.unary('mq.object_store.SimpleObjectStore/GetObject', { objectRef: { bucket: PREVIEWS, ref: { objectId: 'preview/board' } } }))
      .resolves.toMatchObject({ object: preview });
    await client.unary('mq.object_store.SimpleObjectStore/DeleteObject', { bucket: DAGBOARDS, ref: { objectId: 'board' } });
    expect(await previewIds()).toEqual([]);
  });

  it("answers with the store's errors, as gRPC codes", async () => {
    const client = connect(createRouter({ store }));
    const err = await errorOf(client.unary('mq.object_store.SimpleObjectStore/GetObject', { objectRef: { bucket: SETTINGS, ref: { objectId: 'none' } } }));
    expect(err.status).toEqual({ code: Code.NOT_FOUND, message: 'No id `none`', details: [] });
    await expect(errorOf(client.unary('mq.object_store.SimpleObjectStore/PutObject', { objectId: 'x' }))).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
  });

  it('lists no brick, and saves no temporary brick whose runtime has no host', async () => {
    const client = connect(createRouter({ store }));
    await expect(client.unary('mq.faasd.FunctionService/ListFunctions', { org: 'test', query: '.*', queryIsRegex: true })).resolves.toEqual({ items: {} });
    const err = await errorOf(client.unary('mq.faasd.FunctionService/SaveTmpFunction', {
      functionCode: { functionId: '_private/f', code: 'def f():\n    return 1\n', runtimeEnvId: PYODIDE },
    }));
    expect(err.status).toEqual({ code: Code.INVALID_ARGUMENT, message: 'no runtime host runs _root.lib/pyodide', details: [] });
  });
});

describe('Bundles', () => {
  const DAGBOARD = { name: '_private', objectType: 'mq.dagboard.Dagboard', org: '_root' };
  let stores: ObjectStore[] = [];

  afterEach(() => {
    stores.forEach((store) => store.close());
    stores = [];
  });

  const client = () => {
    const store = new ObjectStore({ indexedDB: new IDBFactory(), persist: async () => true });
    stores.push(store);
    return connect(createRouter({ store }));
  };

  it('are served, as the single-user methods', () => {
    expect(createRouter().methods).toEqual(expect.arrayContaining([EXPORT_BUNDLE, PREVIEW_BUNDLE, IMPORT_BUNDLE, DAGBOARD_SOURCE, TRUST_DAGBOARD, READ_SOURCE, LIST_SOURCES, UPDATE_SOURCE]));
    expect(EXPORT_BUNDLE).toBe('singleuser.Bundles/Export');
  });

  it('export a bundle as bytes, which preview reads and import writes', async () => {
    const source = client();
    await source.unary('mq.object_store.SimpleObjectStore/PutObject', {
      bucket: DAGBOARD, objectId: 'Doubling', object: { '@type': 'mq.dagboard.Dagboard', tabs: [{ name: 'Main' }] },
    });
    const bundle = await source.unary(EXPORT_BUNDLE, {});
    expect(bundle).toBeInstanceOf(Uint8Array);
    const chosen = await source.unary(EXPORT_BUNDLE, { dagboards: ['Doubling'] });

    const target = client();
    await expect(target.unary(PREVIEW_BUNDLE, { bundle })).resolves.toMatchObject({
      formatVersion: 3, readable: true, edition: 'single-user', build: '', backup: true, dagboards: [{ id: 'Doubling', exists: false }],
    });
    // Only the whole workspace's export is a backup
    await expect(target.unary(PREVIEW_BUNDLE, { bundle: chosen })).resolves.toMatchObject({ backup: false, dagboards: [{ id: 'Doubling', exists: false }] });
    await expect(target.unary(IMPORT_BUNDLE, { bundle, conflicts: 'skip' })).resolves.toMatchObject({ imported: { dagboards: ['Doubling'] } });
    await expect(target.unary('mq.object_store.SimpleObjectStore/GetObject', { objectRef: { bucket: DAGBOARD, ref: { objectId: 'Doubling' } } }))
      .resolves.toMatchObject({ object: { '@type': 'mq.dagboard.Dagboard', tabs: [{ name: 'Main' }] } });
  });

  it('export the workspace as a repo to share, under its library\'s folder, which preview reads too', async () => {
    const source = client();
    await source.unary('mq.object_store.SimpleObjectStore/PutObject', {
      bucket: DAGBOARD, objectId: 'Doubling', object: { '@type': 'mq.dagboard.Dagboard', tabs: [{ name: 'Main' }] },
    });
    const bundle = await source.unary(EXPORT_BUNDLE, { share: true }) as Uint8Array;
    expect([...unzip(bundle).keys()]).toEqual([
      'workspace/.dagboard/lock.json', 'workspace/.gitignore', 'workspace/README.md', 'workspace/dagboards/Doubling.dgb', 'workspace/pyproject.toml',
      'workspace/workspace/__init__.py',
    ]);
    await expect(source.unary(EXPORT_BUNDLE, { share: false })).resolves.toEqual(await source.unary(EXPORT_BUNDLE, {}));
    await expect(client().unary(PREVIEW_BUNDLE, { bundle })).resolves.toMatchObject({
      formatVersion: 3, readable: true, backup: false, dagboards: [{ id: 'Doubling', exists: false }],
    });
  });

  it('import a bundle from outside untrusted, writing nothing, or trusted, with where it came from, which Source answers and Trust renews', async () => {
    const source = client();
    await source.unary('mq.object_store.SimpleObjectStore/PutObject', {
      bucket: DAGBOARD, objectId: 'Doubling', object: { '@type': 'mq.dagboard.Dagboard', tabs: [{ name: 'Main' }] },
    });
    const bundle = await source.unary(EXPORT_BUNDLE, { dagboards: ['Doubling'] });
    const target = client();
    await expect(target.unary(IMPORT_BUNDLE, { bundle, conflicts: 'skip', untrusted: true })).resolves.toMatchObject({
      imported: { dagboards: ['Doubling'] }, untrusted: { dagboards: [{ id: 'Doubling', snapshot: null }], files: [{ path: 'dagboards/Doubling.dgb', kind: 'dagboard' }] },
    });
    await expect(target.unary(DAGBOARD_SOURCE, { dagboard: 'Doubling' })).resolves.toBeNull();
    await expect(errorOf(target.unary('mq.object_store.SimpleObjectStore/GetObject', { objectRef: { bucket: DAGBOARD, ref: { objectId: 'Doubling' } } })))
      .resolves.toMatchObject({ code: Code.NOT_FOUND });
    await target.unary(IMPORT_BUNDLE, { bundle, conflicts: 'skip', source: 'doubling.zip' });
    await expect(target.unary(DAGBOARD_SOURCE, { dagboard: 'Doubling' })).resolves.toMatchObject({ dagboard: 'Doubling', file: 'doubling.zip', bricks: {}, changed: [] });
    await expect(target.unary(TRUST_DAGBOARD, { dagboard: 'Doubling' })).resolves.toMatchObject({ file: 'doubling.zip', changed: [] });
    for (const body of [{ bundle, conflicts: 'skip', untrusted: 'yes' }, { bundle, conflicts: 'skip', source: 1 }]) {
      await expect(errorOf(target.unary(IMPORT_BUNDLE, body))).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
    }
    await expect(errorOf(target.unary(DAGBOARD_SOURCE, {}))).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
    await expect(errorOf(target.unary(TRUST_DAGBOARD, { dagboard: 'none' }))).resolves.toMatchObject({ code: Code.NOT_FOUND });
  });

  it('answer INVALID_ARGUMENT for a body without bytes, or with bytes that aren\'t a bundle', async () => {
    const c = client();
    await expect(errorOf(c.unary(PREVIEW_BUNDLE, { bundle: 'UEsFBg==' }))).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
    await expect(errorOf(c.unary(IMPORT_BUNDLE, { bundle: new Uint8Array([1, 2]), conflicts: 'skip' }))).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
    await expect(errorOf(c.unary(EXPORT_BUNDLE, { dagboards: 'Doubling' }))).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
    await expect(errorOf(c.unary(EXPORT_BUNDLE, { share: 'yes' }))).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
    await expect(errorOf(c.unary(EXPORT_BUNDLE, { share: true, dagboards: ['Doubling'] }))).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
    await expect(errorOf(c.stream(EXPORT_BUNDLE, {}).next())).resolves.toMatchObject({ code: Code.UNIMPLEMENTED });
  });
});

describe('Storage', () => {
  it('is served, as a single-user method', () => {
    expect(createRouter().methods).toContain(STORAGE_STATUS);
    expect(STORAGE_STATUS).toBe('singleuser.Storage/Status');
  });

  it("answers where IndexedDB's driver keeps the workspace", async () => {
    const store = new ObjectStore({ indexedDB: new IDBFactory(), persist: async () => true });
    try {
      await expect(connect(createRouter({ store })).unary(STORAGE_STATUS, {})).resolves.toEqual({ location: 'browser' });
    } finally {
      store.close();
    }
  });

  it("answers with the object store's driver's status, at each call", async () => {
    const driver = new MemoryDriver(new MemoryStorage());
    const status = vi.spyOn(driver, 'status');
    const client = connect(createRouter({ store: new ObjectStore({ driver, persist: async () => true }) }));
    await expect(client.unary(STORAGE_STATUS, {})).resolves.toEqual({ location: 'browser' });
    await expect(client.unary(STORAGE_STATUS, undefined)).resolves.toEqual({ location: 'browser' });
    expect(status).toHaveBeenCalledTimes(2);
    await expect(errorOf(client.stream(STORAGE_STATUS, {}).next())).resolves.toMatchObject({ code: Code.UNIMPLEMENTED });
  });
});

describe('Storage over a folder', () => {
  const CONTEXT = { metadata: {}, signal: new AbortController().signal };
  const DAGBOARDS = { org: 'test', name: '_private', objectType: 'mq.dagboard.Dagboard' };
  const DAGBOARD_OBJECT = { '@type': 'mq.dagboard.Dagboard', tabs: [{ name: 'Main' }] };

  // A router whose store is on a folder's driver, called directly: a test's folder isn't a handle that postMessage copies
  function folderRouter(options: Partial<FolderDriverOptions> = {}) {
    const device = new MemoryDeviceStore();
    const router = createRouter({
      executor: doubling(),
      folder: { indexedDB: new IDBFactory(), device, exclusive: new Lock().run, timers: new ManualTimers(), observe: null, onError: () => {}, ...options },
    });
    const call = (method: string, body: unknown = {}) => router.unary(method, body, CONTEXT);
    return { router, device, call };
  }

  // A folder's files in the repo layout, with these too. The new workspace's library is named from
  // the folder's name, `workspace`, which no library takes, as `dagboard_workspace`
  const repoWith = (...paths: string[]) => ['.dagboard/lock.json', '.gitignore', 'README.md', 'dagboard_workspace/__init__.py', ...paths, 'pyproject.toml'];

  it('serves UseFolder, UseBrowser, Sync and Visible beside Status', () => {
    expect(createRouter().methods).toEqual(expect.arrayContaining([STORAGE_STATUS, STORAGE_USE_FOLDER, STORAGE_USE_BROWSER, STORAGE_SYNC, STORAGE_VISIBLE]));
    expect([STORAGE_USE_FOLDER, STORAGE_USE_BROWSER, STORAGE_SYNC, STORAGE_VISIBLE]).toEqual([
      'singleuser.Storage/UseFolder', 'singleuser.Storage/UseBrowser', 'singleuser.Storage/Sync', 'singleuser.Storage/Visible',
    ]);
  });

  it('keeps the workspace in the browser until a folder is chosen, and then in the folder too, with its handle in the status', async () => {
    const { call } = folderRouter();
    await expect(call(STORAGE_STATUS)).resolves.toEqual({ location: 'browser' });
    await expect(call(STORAGE_SYNC)).resolves.toEqual({ location: 'browser' });
    await call('mq.object_store.SimpleObjectStore/PutObject', { bucket: DAGBOARDS, objectId: 'Prices', object: DAGBOARD_OBJECT });
    const folder = new MemoryFolder();

    // The first sync stops, with what it would add to the folder, until the user continues it
    await expect(call(STORAGE_USE_FOLDER, { folder })).resolves.toMatchObject({
      review: { deleted: [], replaced: [], first: { toFolder: expect.arrayContaining([{ kind: 'dagboard', name: 'Prices', path: 'dagboards/Prices.dgb' }]), toBrowser: [] } },
    });
    expect(folder.paths().filter((path) => !path.startsWith('.git/'))).toEqual([]);
    const status = await call(STORAGE_SYNC, { confirm: true });

    expect(status).toEqual({
      location: 'folder', folder: 'workspace', access: 'granted', lastSync: expect.any(String), conflicts: 0, skipped: 0, history: true, handle: folder,
    });
    // The folder's own git history, by default
    expect(folder.paths()).toContain('.git/HEAD');
    expect(folder.paths().filter((path) => !path.startsWith('.git/'))).toEqual(repoWith('dagboards/Prices.dgb'));
    await expect(call(STORAGE_STATUS)).resolves.toEqual(status);
  });

  it('syncs on Sync once access is back, and says when the folder is gone', async () => {
    const { call } = folderRouter();
    const folder = new MemoryFolder();
    await call(STORAGE_USE_FOLDER, { folder, history: false });
    folder.permission = 'prompt';
    await call('mq.object_store.SimpleObjectStore/PutObject', { bucket: DAGBOARDS, objectId: 'Prices', object: DAGBOARD_OBJECT });

    await expect(call(STORAGE_SYNC)).resolves.toMatchObject({ location: 'folder', access: 'prompt' });
    expect(folder.paths()).toEqual(repoWith());
    folder.permission = 'granted';
    await expect(call(STORAGE_SYNC)).resolves.toMatchObject({ location: 'folder', access: 'granted' });
    // With the user's settings, which the first sync made as it named the library
    expect(folder.paths()).toEqual(['.dagboard/lock.json', '.dagboard/settings/user.json', ...repoWith('dagboards/Prices.dgb').slice(1)]);

    folder.detach();
    await expect(errorOf(call(STORAGE_SYNC))).resolves.toMatchObject({ code: Code.NOT_FOUND });
    await expect(call(STORAGE_STATUS)).resolves.toMatchObject({ location: 'folder', missing: true });
    // Another folder, chosen in its place, is there
    const other = new MemoryFolder({ name: 'moved' });
    await expect(call(STORAGE_USE_FOLDER, { folder: other })).resolves.not.toHaveProperty('missing');
  });

  it("goes back to the browser alone on UseBrowser, which leaves the folder's files", async () => {
    const { call } = folderRouter();
    const folder = new MemoryFolder();
    await call(STORAGE_USE_FOLDER, { folder, history: false });

    await expect(call(STORAGE_USE_BROWSER)).resolves.toEqual({ location: 'browser' });
    expect(folder.paths()).toEqual(repoWith());
    await expect(call(STORAGE_STATUS)).resolves.toEqual({ location: 'browser' });
  });

  it("upgrades a folder in format 1's layout on Sync with upgrade, which its status asks for, and syncs nothing before", async () => {
    const { call } = folderRouter();
    const folder = new MemoryFolder();
    folder.put('manifest.json', JSON.stringify({ formatVersion: 1, edition: 'single-user', build: 'earlier', runtimes: [], dagboards: [], functions: [] }));

    await expect(call(STORAGE_USE_FOLDER, { folder, history: false })).resolves.toMatchObject({ location: 'folder', upgrade: true });
    await call('mq.object_store.SimpleObjectStore/PutObject', { bucket: DAGBOARDS, objectId: 'Prices', object: DAGBOARD_OBJECT });
    await expect(call(STORAGE_SYNC)).resolves.toMatchObject({ upgrade: true });
    expect(folder.paths()).toEqual(['manifest.json']);

    const status = await call(STORAGE_SYNC, { upgrade: true });

    expect(status).toMatchObject({ location: 'folder', conflicts: 1 });
    expect(status).not.toHaveProperty('upgrade');
    expect(folder.paths().filter((path) => !path.startsWith('conflicts/'))).toEqual(repoWith('dagboards/Prices.dgb'));
  });

  it("refuses a body without a folder's handle, and a folder that isn't empty or a workspace", async () => {
    const { call } = folderRouter();
    await expect(errorOf(call(STORAGE_USE_FOLDER, {}))).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
    await expect(errorOf(call(STORAGE_USE_FOLDER, { folder: { kind: 'directory', name: 'copied' } }))).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
    const folder = new MemoryFolder();
    folder.put('notes.txt', 'mine');
    await expect(errorOf(call(STORAGE_USE_FOLDER, { folder }))).resolves.toMatchObject({ code: Code.FAILED_PRECONDITION });
    await expect(call(STORAGE_STATUS)).resolves.toEqual({ location: 'browser' });
  });

  it('streams the changes the store hears, from the first answer, which says it listens, until the call stops', async () => {
    const { router } = folderRouter();
    expect(STORAGE_CHANGES).toBe('singleuser.Storage/Changes');
    expect(router.methods).toContain(STORAGE_CHANGES);
    const call = new AbortController();
    const changes = router.stream(STORAGE_CHANGES, {}, { metadata: {}, signal: call.signal })[Symbol.asyncIterator]();
    await expect(changes.next()).resolves.toEqual({ done: false, value: { bricks: [], dagboards: [], listening: true } });
    const last = changes.next();
    call.abort();
    await expect(last).resolves.toMatchObject({ done: true });
  });

  it('tells the driver whether the tab is shown', async () => {
    const visible = vi.spyOn(FolderDriver.prototype, 'visible');
    const { call } = folderRouter();
    await expect(call(STORAGE_VISIBLE, { shown: false })).resolves.toEqual({});
    await expect(call(STORAGE_VISIBLE, { shown: true })).resolves.toEqual({});
    expect(visible.mock.calls).toEqual([[false], [true]]);
    visible.mockRestore();
  });

  it("can't keep the workspace in a folder without a folder's driver, and its other methods do nothing", async () => {
    const store = new ObjectStore({ indexedDB: new IDBFactory(), persist: async () => true });
    try {
      const router = createRouter({ store, folder: {} });
      const call = (method: string, body: unknown = {}) => router.unary(method, body, CONTEXT);
      await expect(errorOf(call(STORAGE_USE_FOLDER, { folder: new MemoryFolder() }))).resolves.toMatchObject({
        code: Code.FAILED_PRECONDITION, message: "This browser keeps the workspace in the browser only, and can't keep it in a folder",
      });
      await expect(call(STORAGE_USE_BROWSER)).resolves.toEqual({ location: 'browser' });
      await expect(call(STORAGE_SYNC)).resolves.toEqual({ location: 'browser' });
      await expect(call(STORAGE_VISIBLE, { shown: false })).resolves.toEqual({});
    } finally {
      store.close();
    }
  });
});

describe('Storage over a cloud drive', () => {
  const CONTEXT = { metadata: {}, signal: new AbortController().signal };
  const DAGBOARDS = { org: 'test', name: '_private', objectType: 'mq.dagboard.Dagboard' };
  const DAGBOARD_OBJECT = { '@type': 'mq.dagboard.Dagboard', tabs: [{ name: 'Main' }] };

  // A router whose store is on a folder's driver, over the fake drive's API, with no token until the window gives one
  function driveRouter(drive: FakeDrive) {
    const router = createRouter({
      executor: doubling(),
      folder: {
        indexedDB: new IDBFactory(), device: new MemoryDeviceStore(), exclusive: new Lock().run, timers: new ManualTimers(), observe: null,
        onError: () => {}, drives: new Drives({ fetch: drive.fetch }),
      },
    });
    return (method: string, body: unknown = {}) => router.unary(method, body, CONTEXT);
  }

  // The folder of this name in the app's own folder
  const folderNamed = (drive: FakeDrive, name: string) => new FakeDriveFolder(drive, drive.child(drive.appFolder().id, name)!.id);

  it('serves DriveToken, DriveFolders and UseDrive beside the folder methods', () => {
    expect(createRouter().methods).toEqual(expect.arrayContaining([STORAGE_DRIVE_TOKEN, STORAGE_DRIVE_FOLDERS, STORAGE_USE_DRIVE]));
    expect([STORAGE_DRIVE_TOKEN, STORAGE_DRIVE_FOLDERS, STORAGE_USE_DRIVE]).toEqual([
      'singleuser.Storage/DriveToken', 'singleuser.Storage/DriveFolders', 'singleuser.Storage/UseDrive',
    ]);
  });

  it.each(DRIVE_PROVIDERS)("lists the folders in %s's app folder once the window gives a token, and keeps the workspace in a new one", async (provider) => {
    const drive = new FakeDrive(provider);
    const call = driveRouter(drive);
    await call('mq.object_store.SimpleObjectStore/PutObject', { bucket: DAGBOARDS, objectId: 'Prices', object: DAGBOARD_OBJECT });
    await expect(errorOf(call(STORAGE_DRIVE_FOLDERS, { drive: provider }))).resolves.toMatchObject({ code: Code.UNAUTHENTICATED });

    await expect(call(STORAGE_DRIVE_TOKEN, { drive: provider, token: drive.token })).resolves.toEqual({});
    await expect(call(STORAGE_DRIVE_FOLDERS, { drive: provider })).resolves.toEqual({ folders: [] });
    const status = await continued(call, call(STORAGE_USE_DRIVE, { drive: provider, name: ' workspace ' }));

    expect(status).toEqual({
      location: 'folder', folder: 'workspace', drive: provider, access: 'granted', lastSync: expect.any(String), conflicts: 0, skipped: 0,
    });
    expect(folderNamed(drive, 'workspace').paths()).toContain('dagboards/Prices.dgb');
    drive.folder('reports');
    await expect(call(STORAGE_DRIVE_FOLDERS, { drive: provider })).resolves.toEqual({
      folders: [{ drive: provider, id: expect.any(String), name: 'reports' }, { drive: provider, id: expect.any(String), name: 'workspace' }],
    });
    await expect(call(STORAGE_STATUS)).resolves.toEqual(status);

    // A new folder's name that's there already is that folder, in Google Drive too, which would make a second
    await expect(continued(call, call(STORAGE_USE_DRIVE, { drive: provider, name: 'reports' }))).resolves.toMatchObject({ folder: 'reports', drive: provider });
    expect(folderNamed(drive, 'reports').paths()).toContain('dagboards/Prices.dgb');
    await expect(call(STORAGE_DRIVE_FOLDERS, { drive: provider })).resolves.toMatchObject({ folders: [{ name: 'reports' }, { name: 'workspace' }] });
  });

  it('keeps the workspace in a folder there by its id, which syncs again once the window gives a token for the drive', async () => {
    const drive = new FakeDrive('dropbox');
    const call = driveRouter(drive);
    const folder = drive.folder('shared');
    await call(STORAGE_DRIVE_TOKEN, { drive: 'dropbox', token: drive.token });
    await expect(call(STORAGE_USE_DRIVE, { drive: 'dropbox', id: folder.id })).resolves.toMatchObject({ folder: 'shared', access: 'granted' });

    await expect(call(STORAGE_DRIVE_TOKEN, { drive: 'dropbox' })).resolves.toEqual({});
    await call('mq.object_store.SimpleObjectStore/PutObject', { bucket: DAGBOARDS, objectId: 'Prices', object: DAGBOARD_OBJECT });
    await expect(call(STORAGE_SYNC)).resolves.toMatchObject({ location: 'folder', drive: 'dropbox', access: 'prompt' });
    expect(folder.paths()).not.toContain('dagboards/Prices.dgb');

    await call(STORAGE_DRIVE_TOKEN, { drive: 'dropbox', token: drive.token });
    await expect(call(STORAGE_SYNC)).resolves.toMatchObject({ access: 'granted' });
    expect(folder.paths()).toContain('dagboards/Prices.dgb');
  });

  it("refuses a drive it doesn't know, a name with a slash, a file, and a token that isn't one", async () => {
    const drive = new FakeDrive('onedrive');
    const call = driveRouter(drive);
    await call(STORAGE_DRIVE_TOKEN, { drive: 'onedrive', token: drive.token });
    const file = drive.add({ name: 'notes.txt', kind: 'file', parent: drive.appFolder().id });

    await expect(errorOf(call(STORAGE_DRIVE_TOKEN, { drive: 'box', token: 't' }))).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
    await expect(errorOf(call(STORAGE_DRIVE_TOKEN, { drive: 'onedrive', token: '' }))).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
    await expect(errorOf(call(STORAGE_DRIVE_FOLDERS, {}))).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
    await expect(errorOf(call(STORAGE_USE_DRIVE, { drive: 'onedrive', name: 'a/b' }))).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
    await expect(errorOf(call(STORAGE_USE_DRIVE, { drive: 'onedrive' }))).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
    await expect(errorOf(call(STORAGE_USE_DRIVE, { drive: 'onedrive', id: file.id }))).resolves.toMatchObject({
      code: Code.FAILED_PRECONDITION, message: '"notes.txt" isn\'t a folder',
    });
    await expect(call(STORAGE_STATUS)).resolves.toEqual({ location: 'browser' });
  });

  it("answers Share with the drive's id for the folder, and the router reads that folder as a source with the drive's token", async () => {
    const drive = new FakeDrive('onedrive');
    const ana = driveRouter(drive);
    await ana('mq.object_store.SimpleObjectStore/PutObject', { bucket: DAGBOARDS, objectId: 'Prices', object: DAGBOARD_OBJECT });
    await ana(STORAGE_DRIVE_TOKEN, { drive: 'onedrive', token: drive.token });
    await continued(ana, ana(STORAGE_USE_DRIVE, { drive: 'onedrive', name: 'workspace' }));
    const id = folderNamed(drive, 'workspace').id;

    await expect(ana(STORAGE_SHARE, { dagboard: 'Prices' })).resolves.toEqual({
      where: 'drive', drive: 'onedrive', id, folder: 'workspace', access: 'granted', saved: true,
    });
    await expect(ana(STORAGE_SHARE, { dagboard: 'Nowhere' })).resolves.toMatchObject({ where: 'drive', saved: false });

    const bea = driveRouter(drive);
    await expect(errorOf(bea(READ_SOURCE, { kind: 'drive', drive: 'onedrive', id }))).resolves.toMatchObject({ code: Code.UNAUTHENTICATED });
    await bea(STORAGE_DRIVE_TOKEN, { drive: 'onedrive', token: drive.token });
    const read = await bea(READ_SOURCE, { kind: 'drive', drive: 'onedrive', id }) as { origin: unknown; bundle: Uint8Array };
    expect(read.origin).toEqual({ kind: 'drive', drive: 'onedrive', id, name: 'workspace' });
    expect([...unzip(read.bundle).keys()]).toContain('dagboards/Prices.dgb');

    // Once the drive's token is gone, Share asks for the sign-in again, and says nothing of the folder
    await ana(STORAGE_DRIVE_TOKEN, { drive: 'onedrive' });
    await expect(ana(STORAGE_SHARE, { dagboard: 'Prices' })).resolves.toEqual({
      where: 'drive', drive: 'onedrive', id, folder: 'workspace', access: 'prompt',
    });
  });

  it("can't keep the workspace in a drive without the app's drives", async () => {
    const call = (method: string, body: unknown = {}) => createRouter({ executor: doubling() }).unary(method, body, CONTEXT);
    for (const method of [STORAGE_DRIVE_TOKEN, STORAGE_DRIVE_FOLDERS, STORAGE_USE_DRIVE]) {
      await expect(errorOf(call(method, { drive: 'onedrive', name: 'workspace', token: 't' }))).resolves.toMatchObject({ code: Code.FAILED_PRECONDITION });
    }
  });
});

describe("Storage over the subscriber's account", () => {
  const CONTEXT = { metadata: {}, signal: new AbortController().signal };
  const DAGBOARDS = { org: 'test', name: '_private', objectType: 'mq.dagboard.Dagboard' };
  const DAGBOARD_OBJECT = { '@type': 'mq.dagboard.Dagboard', tabs: [{ name: 'Main' }] };

  // A router whose store is on a folder's driver, with the drives over the fake account service, where `account` says the build offers accounts
  function accountRouter(storage: FakeAccountStorage, account = true) {
    const router = createRouter({
      executor: doubling(),
      folder: {
        indexedDB: new IDBFactory(), device: new MemoryDeviceStore(), exclusive: new Lock().run, timers: new ManualTimers(), observe: null,
        onError: () => {}, drives: new Drives({ fetch: storage.fetch, ...(account && { account: storage.service }) }),
      },
    });
    return (method: string, body: unknown = {}) => router.unary(method, body, CONTEXT);
  }

  it('lists the folders in the top folder once the window gives the ID token, keeps the workspace in a new one, and Share says only the subscriber opens it', async () => {
    const storage = new FakeAccountStorage();
    const call = accountRouter(storage);
    await call('mq.object_store.SimpleObjectStore/PutObject', { bucket: DAGBOARDS, objectId: 'Prices', object: DAGBOARD_OBJECT });
    await expect(errorOf(call(STORAGE_DRIVE_FOLDERS, { drive: 'dagboard' }))).resolves.toMatchObject({ code: Code.UNAUTHENTICATED });

    await call(STORAGE_DRIVE_TOKEN, { drive: 'dagboard', token: storage.token });
    await expect(call(STORAGE_DRIVE_FOLDERS, { drive: 'dagboard' })).resolves.toEqual({ folders: [] });
    const status = await continued(call, call(STORAGE_USE_DRIVE, { drive: 'dagboard', name: 'Dagboard workspace' }));

    expect(status).toEqual({
      location: 'folder', folder: 'Dagboard workspace', drive: 'dagboard', access: 'granted', lastSync: expect.any(String), conflicts: 0, skipped: 0,
    });
    const [made] = storage.children('root');
    const folder = new FakeAccountFolder(storage, made.id);
    expect(folder.paths()).toEqual(expect.arrayContaining(['dagboards/Prices.dgb', 'README.md']));
    // No drive's link: no one else opens the account's folders
    expect(new TextDecoder().decode(folder.files().get('README.md'))).not.toContain('shared with');
    await expect(call(STORAGE_SHARE, { dagboard: 'Prices' })).resolves.toEqual({
      where: 'drive', drive: 'dagboard', id: made.id, folder: 'Dagboard workspace', access: 'granted', saved: true,
    });

    // Signing out leaves the browser's copy, and the folder waits for the next sign-in
    await call(STORAGE_DRIVE_TOKEN, { drive: 'dagboard' });
    await expect(call(STORAGE_STATUS)).resolves.toMatchObject({ drive: 'dagboard', access: 'prompt' });
    await expect(call('mq.object_store.SimpleObjectStore/GetObject', { objectRef: { bucket: DAGBOARDS, ref: { objectId: 'Prices' } } })).resolves.toMatchObject({
      object: DAGBOARD_OBJECT,
    });
  });

  it("can't keep the workspace in the account where the build offers no accounts", async () => {
    const call = accountRouter(new FakeAccountStorage(), false);
    for (const method of [STORAGE_DRIVE_TOKEN, STORAGE_DRIVE_FOLDERS, STORAGE_USE_DRIVE]) {
      await expect(errorOf(call(method, { drive: 'dagboard', name: 'workspace', token: 't' }))).resolves.toMatchObject({
        code: Code.FAILED_PRECONDITION, message: "This app can't keep the workspace in your dagboard.ai account",
      });
    }
  });
});

describe('errors', () => {
  it('a method the router does not serve yet answers UNIMPLEMENTED', async () => {
    const client = connect(createRouter());
    for (const method of [
      'mq.object_store.SimpleObjectStore/ListBuckets', 'mq.faasd.FunctionService/GetEnvironmentDetails', 'mq.ai_chat.AiChatService/DeleteThread',
      'mq.dag.DagService/NodeArcs', 'constructor', '__proto__',
    ]) {
      const err = await errorOf(client.unary(method, {}));
      expect(err).toBeInstanceOf(RpcError);
      expect(err.status).toEqual({ code: Code.UNIMPLEMENTED, message: `The single-user monoserver doesn't serve ${method} yet`, details: [] });
    }
    await expect(errorOf(client.stream('mq.object_store.SimpleObjectStore/GetObjects', {}).next())).resolves.toMatchObject({ code: Code.UNIMPLEMENTED });
  });

  it('a stream called as a unary call, or a unary method as a stream, answers UNIMPLEMENTED', async () => {
    const client = connect(createRouter());
    await expect(errorOf(client.unary('mq.dag.DagService/ComputeAsync', CHAIN))).resolves.toMatchObject({ code: Code.UNIMPLEMENTED });
    await expect(errorOf(client.stream('mq.dag.DagService/Compute', CHAIN).next())).resolves.toMatchObject({ code: Code.UNIMPLEMENTED });
  });

  it("a body the gateway couldn't read answers INVALID_ARGUMENT", async () => {
    const client = connect(createRouter());
    await expect(errorOf(client.unary('mq.dag.DagService/Validate', { nodes: 'none' }))).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
    await expect(errorOf(client.stream('mq.dag.DagService/ComputeAsync', { dag: 3 }).next())).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
    await expect(errorOf(client.unary('mq.cluster_interface.ClusterInterfaceService/ListRuntimeEnvironments', { org: 1 })))
      .resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
  });

  it('ignores fields it does not know, as the gateway does', async () => {
    const client = connect(createRouter());
    await expect(client.unary('mq.dag.DagService/Validate', { nodes: {}, arcs: [], unknownField: true })).resolves.toEqual({ items: {} });
  });
});

describe('listen', () => {
  it('serves the router on the port a CONNECT message brings, and ignores other messages', async () => {
    const scope = new EventTarget();
    listen(scope as Scope, createRouter());
    const { port1, port2 } = new MessageChannel();
    ports.push(port1, port2);
    scope.dispatchEvent(new MessageEvent('message', { data: 'hello' }));
    scope.dispatchEvent(new MessageEvent('message', { data: CONNECT, ports: [port2] }));
    const client = new Client(port1);
    await expect(client.unary('mq.dag.DagService/Validate', { nodes: {}, arcs: [] })).resolves.toEqual({ items: {} });
  });

  it('connects the spawner to the second port a CONNECT message brings, on which the window starts runtime workers', async () => {
    const scope = new EventTarget();
    const spawner = new RuntimeSpawner();
    listen(scope as Scope, createRouter(), spawner);
    const rpc = new MessageChannel();
    const window = new MessageChannel();
    ports.push(rpc.port1, rpc.port2, window.port1, window.port2);
    scope.dispatchEvent(new MessageEvent('message', { data: CONNECT, ports: [rpc.port2, window.port2] }));

    const spawned = new Promise<MessageEvent>((resolve) => window.port1.addEventListener('message', resolve, { once: true }));
    window.port1.start();
    spawner.spawn('_root.lib/pyodide');
    const { data, ports: transferred } = await spawned;
    expect(data).toEqual({ kind: 'spawn', id: 1, runtime: '_root.lib/pyodide' });
    expect(transferred).toHaveLength(1);
    await expect(new Client(rpc.port1).unary('mq.dag.DagService/Validate', { nodes: {}, arcs: [] })).resolves.toEqual({ items: {} });
  });
});
