// The default library a dagboard was built with, through the port router as backend-worker
// calls it: the version the runtime lock of the bundle it came from names, which an import keeps
// with each dagboard it writes and a delete deletes, and the note for a dagboard built with an
// older library than the catalogue's, with the library bricks it uses that the releases since
// changed or removed. Also the version a lock names, and the note from the releases alone, in both
// of the library's schemes, calendar and then semver.

import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { create, fromJson } from '@bufbuild/protobuf';
import { IMPORT_BUNDLE } from '@microquant/contracts/bundles';
import { Client, Code, serve, type RpcError } from '@microquant/contracts/rpc';
import { DagboardSchema } from '@microquant/contracts/shared/dagboard';
import { RuntimeDescriptorSchema, type RuntimeDescriptor } from '@microquant/contracts/shared/runtime';
import { SOURCES_LIBRARY_NOTE } from '@microquant/contracts/sources';
import { afterEach, describe, expect, it } from 'vitest';
import { LIBRARY_RELEASES, libraryNote, libraryVersion, pinnedLibraryVersion, writeBundle, type LibraryReleases } from '../../src/bundles/index.ts';
import { createRouter } from '../../src/router.ts';
import { PYODIDE_PYTHON, RuntimeCatalogue } from '../../src/runtimes.ts';
import { ObjectStore } from '../../src/store/index.ts';
import { fn, t } from '../engine/builders.ts';

// Three releases: stats.fit changes in 2026.5.1, which removes old.thing, and txt.upper in 2026.10.1
const RELEASES: LibraryReleases = {
  libraries: ['microquant-brickutils', 'microquant-examples'],
  notes: 'https://example.test/releases/{version}',
  releases: [
    {
      version: '2026.3.1', previous: null,
      bricks: { added: ['brickutils/txt.upper', 'examples/math.sqrt', 'examples/old.thing', 'examples/stats.fit'], changed: [], removed: [] },
    },
    { version: '2026.5.1', previous: '2026.3.1', bricks: { added: [], changed: ['examples/old.thing', 'examples/stats.fit'], removed: ['examples/old.thing'] } },
    { version: '2026.10.1', previous: '2026.5.1', bricks: { added: ['examples/new.thing'], changed: ['brickutils/txt.upper', 'examples/unused'], removed: [] } },
  ],
};

// Pyodide's Python with the library's packages at these versions, and pandas
const python = (brickutils: string, examples = brickutils): RuntimeDescriptor => create(RuntimeDescriptorSchema, {
  id: PYODIDE_PYTHON.id, language: 'python', languageVersion: PYODIDE_PYTHON.languageVersion,
  dependencies: [{ name: 'microquant-brickutils', version: brickutils }, { name: 'microquant-examples', version: examples }, { name: 'pandas', version: '2.2.3' }],
});

// FX uses four library bricks and one of the workspace's
const FX = fromJson(DagboardSchema, {
  dag: {
    nodes: Object.fromEntries(['_root.lib/examples/stats.fit', '_root.lib/examples/old.thing', '_root.lib/brickutils/txt.upper', '_root.lib/examples/math.sqrt', '_private/mine']
      .map((functionId, i) => [String(i + 1), fn(functionId, { x: t.float }, { '': t.float })])),
  },
});

// A bundle of FX whose runtime lock is `runtimes`
const bundle = (...runtimes: RuntimeDescriptor[]): Uint8Array =>
  writeBundle({ build: 'test', runtimes, dagboards: [{ id: 'FX', dagboard: FX, searchMetadata: null }], functions: [], data: [] });

let ports: MessagePort[] = [];
const closing: (() => void)[] = [];

afterEach(() => {
  ports.forEach((p) => p.close());
  ports = [];
  closing.splice(0).forEach((close) => close());
});

// A router over a workspace in IndexedDB, whose catalogue's Python has the library of 2026.10.1, and the releases above
function world(): { client: Client; store: ObjectStore } {
  const store = new ObjectStore({ indexedDB: new IDBFactory(), persist: async () => true });
  closing.push(() => store.close());
  const router = createRouter({ store, runtimes: new RuntimeCatalogue([python('2026.10.1')]), libraryReleases: RELEASES });
  const { port1, port2 } = new MessageChannel();
  ports.push(port1, port2);
  serve(port2, router);
  return { client: new Client(port1), store };
}

const errorOf = (call: Promise<unknown>): Promise<RpcError> =>
  call.then(() => expect.unreachable('the call should have failed'), (e: unknown) => e as RpcError);

const imported = (client: Client, bytes: Uint8Array) => client.unary(IMPORT_BUNDLE, { bundle: bytes, conflicts: 'replace' });
const noteOf = (client: Client, id = 'FX', bucket = '_private') => client.unary(SOURCES_LIBRARY_NOTE, { bucket, id });
const builtWith = async (store: ObjectStore) => (await store.list('google.protobuf.Struct', '^built-with/')).map(({ id, object }) => [id, object?.library]);

describe("a dagboard's library note", () => {
  it('names the library bricks it uses that changed or went away since the older library its bundle was built with', async () => {
    const { client, store } = world();
    await imported(client, bundle(python('2026.3.1')));
    expect(await builtWith(store)).toEqual([['built-with/FX', '2026.3.1']]);
    expect(await noteOf(client)).toEqual({
      built: '2026.3.1', app: '2026.10.1', complete: true, notes: 'https://example.test/releases/2026.10.1',
      changed: ['_root.lib/brickutils/txt.upper', '_root.lib/examples/stats.fit'], removed: ['_root.lib/examples/old.thing'],
    });
  });

  it('is none for a bundle built with the current library, or whose lock names no release of it, as older exports have', async () => {
    const { client, store } = world();
    await imported(client, bundle(python('2026.10.1')));
    expect(await noteOf(client)).toBeNull();
    // The packages before the library's releases, and none at all: the import forgets the version FX had
    for (const runtime of [python('0.1.0'), create(RuntimeDescriptorSchema, { id: PYODIDE_PYTHON.id })]) {
      await imported(client, bundle(python('2026.3.1')));
      expect(await noteOf(client)).not.toBeNull();
      await imported(client, bundle(runtime));
      expect(await noteOf(client)).toBeNull();
      expect(await builtWith(store)).toEqual([]);
    }
  });

  it("goes with its dagboard: a delete deletes the version, and a dagboard that isn't there is NOT_FOUND", async () => {
    const { client, store } = world();
    await imported(client, bundle(python('2026.3.1')));
    await client.unary('mq.object_store.SimpleObjectStore/DeleteObject', { bucket: { org: '_root', name: '_private', objectType: 'mq.dagboard.Dagboard' }, ref: { objectId: 'FX' } });
    expect(await builtWith(store)).toEqual([]);
    expect(await errorOf(noteOf(client))).toMatchObject({ code: Code.NOT_FOUND });
    expect(await errorOf(client.unary(SOURCES_LIBRARY_NOTE, { bucket: '_private' }))).toMatchObject({ code: Code.INVALID_ARGUMENT });
  });
});

describe('the library version a runtime lock names', () => {
  it("is the oldest release among the library's packages, and none without one", () => {
    expect(libraryVersion([python('2026.5.1', '2026.3.1')], RELEASES)).toBe('2026.3.1');
    expect(libraryVersion([python('2026.10.1', '2026.10.2')], RELEASES)).toBe('2026.10.1');
    expect(libraryVersion([python('0.1.0', '2026.3.1')], RELEASES)).toBe('2026.3.1');
    expect(libraryVersion([python('1.0.0', '2026.10.1')], RELEASES)).toBe('2026.10.1');
    expect(libraryVersion([python('1.10.0', '1.9.2')], RELEASES)).toBe('1.9.2');
    expect(libraryVersion([python('0.1.0')], RELEASES)).toBeUndefined();
    expect(libraryVersion([], RELEASES)).toBeUndefined();
  });

  it("names none of the app's own runtime, which holds no library: the app's is its default sources' release tag", () => {
    expect(libraryVersion([PYODIDE_PYTHON])).toBeUndefined();
    expect(pinnedLibraryVersion([{ ref: 'v1.4.12' }, { ref: 'v1.4.11' }])).toBe('1.4.11');
    expect(pinnedLibraryVersion([{ ref: 'main' }])).toBeUndefined();
    expect(pinnedLibraryVersion([])).toBeUndefined();
  });

  it("ships the releases' record up to 1.4.11, the last release the app's runtime held", () => {
    expect(LIBRARY_RELEASES.releases.at(-1)!.version).toBe('1.4.11');
  });
});

describe('the note from the releases', () => {
  const used = ['_root.lib/examples/stats.fit', '_root.lib/examples/old.thing', '_root.lib/brickutils/txt.upper', '_private/mine'];

  it('lists the bricks of the releases after the version built with, up to the app, and only those used', () => {
    expect(libraryNote('2026.5.1', used, '2026.10.1', RELEASES)).toEqual({
      built: '2026.5.1', app: '2026.10.1', changed: ['_root.lib/brickutils/txt.upper'], removed: [], complete: true, notes: 'https://example.test/releases/2026.10.1',
    });
    expect(libraryNote('2026.3.1', used, '2026.5.1', RELEASES)).toMatchObject({ changed: ['_root.lib/examples/stats.fit'], removed: ['_root.lib/examples/old.thing'] });
  });

  it('says whether the releases tell every change, which they can only from the first release on', () => {
    // One before the first release the app knows
    expect(libraryNote('2025.12.1', used, '2026.10.1', RELEASES)).toMatchObject({ complete: false, removed: ['_root.lib/examples/old.thing'] });
    expect(libraryNote('2026.3.1', used, '2026.10.1', LIBRARY_RELEASES)).toMatchObject({ complete: false, changed: [], removed: [] });
  });

  it("is none for a version as new as the app's, or that the releases don't hold, and has no link when the library names none", () => {
    expect(libraryNote('2026.10.1', used, '2026.10.1', RELEASES)).toBeNull();
    expect(libraryNote('2026.11.1', used, '2026.10.1', RELEASES)).toBeNull();
    // Between two releases, and an app the releases don't hold
    expect(libraryNote('2026.4.2', used, '2026.10.1', RELEASES)).toBeNull();
    expect(libraryNote('2026.3.1', used, '2026.6.1', RELEASES)).toBeNull();
    expect(libraryNote('0.1.0', used, '2026.10.1', RELEASES)).toBeNull();
    expect(libraryNote('2026.3.1', used, '2026.10.1', { ...RELEASES, notes: undefined })).not.toHaveProperty('notes');
  });

  it("reads the releases to their end for an app newer than all of them, and says it can't tell every change", () => {
    expect(libraryNote('2026.5.1', used, '2026.12.1', RELEASES)).toEqual({
      built: '2026.5.1', app: '2026.12.1', changed: ['_root.lib/brickutils/txt.upper'], removed: [], complete: false, notes: 'https://example.test/releases/2026.12.1',
    });
    expect(libraryNote('2026.10.1', used, '2026.12.1', RELEASES)).toBeNull();
  });

  describe('once the library is semver', () => {
    // After the calendar releases above: 1.0.0 changes math.sqrt, 1.1.0 adds a brick, 2.0.0 removes stats.fit
    const SEMVER: LibraryReleases = {
      ...RELEASES,
      releases: [
        ...RELEASES.releases,
        { version: '1.0.0', previous: '2026.10.1', bricks: { added: [], changed: ['examples/math.sqrt'], removed: [] } },
        { version: '1.1.0', previous: '1.0.0', bricks: { added: ['examples/new.other'], changed: [], removed: [] } },
        { version: '2.0.0', previous: '1.1.0', bricks: { added: [], changed: ['examples/stats.fit'], removed: ['examples/stats.fit'] } },
      ],
    };
    const all = [...used, '_root.lib/examples/math.sqrt'];

    it('orders the versions by the releases, from calendar to semver, and links to the tag of the semver release', () => {
      expect(libraryNote('2026.5.1', all, '1.1.0', SEMVER)).toEqual({
        built: '2026.5.1', app: '1.1.0', changed: ['_root.lib/brickutils/txt.upper', '_root.lib/examples/math.sqrt'], removed: [], complete: true,
        notes: 'https://example.test/releases/v1.1.0',
      });
    });

    it('goes from one semver release to another, within a major and across one', () => {
      expect(libraryNote('1.0.0', all, '1.1.0', SEMVER)).toMatchObject({ changed: [], removed: [], complete: true });
      expect(libraryNote('1.0.0', all, '2.0.0', SEMVER)).toMatchObject({ changed: [], removed: ['_root.lib/examples/stats.fit'], complete: true });
      expect(libraryNote('2.0.0', all, '1.1.0', SEMVER)).toBeNull();
      expect(libraryNote('1.0.1', all, '2.0.0', SEMVER)).toBeNull();
    });
  });
});
