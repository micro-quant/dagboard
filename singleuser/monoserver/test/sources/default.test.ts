// The app's default sources, through the port router as backend-worker calls it: each read from
// the archive of the release the app pins, checked against its SHA-256, listed after the sources the
// user added, read-only, trusted and never removed, with the samples its index lists, which open
// in it and copy into the workspace; the built-in sources without the libraries they hold; and an
// app that pins none, whose sources are as they were. Then the default sources' libraries' bricks,
// which the app names `<library>/<module.path>` while every store and file keeps their stored ids:
// the catalogue, every source's dagboards, saves, the .dgb files, an older app's dagboard, a format
// 1 bundle, the AI's refs and ValidateSyntax, and an app that pins none, which names them as before.
// Then the libraries' files each archive holds, which the registry lists the libraries' bricks from
// instead of the runtime's assets', the Python libraries' packages the archives hold, which every
// Python worker imports, the R libraries they hold, which every R worker attaches, and the archives
// the app can't read them from.

import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { fromJson, toJson, type JsonObject } from '@bufbuild/protobuf';
import { EXPORT_BUNDLE, IMPORT_BUNDLE } from '@microquant/contracts/bundles';
import { defaultLibraryBrickIds, writeDgb } from '@microquant/contracts/dgb';
import { RUN_OPERATION } from '@microquant/contracts/mcp-app';
import { Client, Code, serve, type RpcError } from '@microquant/contracts/rpc';
import {
  BUILT_IN_SOURCE, READ_ONLY_SOURCE, SOURCES_ADD, SOURCES_COPY_DAGBOARD, SOURCES_ERROR_DOMAIN, SOURCES_LIST, SOURCES_REMOVE, SOURCES_UPDATE, SOURCES_USAGE,
  CROSS_SOURCE, type DefaultSourcePin, type ListSourcesResponse,
} from '@microquant/contracts/sources';
import { DagboardSchema } from '@microquant/contracts/shared/dagboard';
import { FunctionInfoSchema } from '@microquant/contracts/shared/faasd';
import { afterEach, describe, expect, it } from 'vitest';
import { unzip, zip } from '../../src/bundles/files.ts';
import { writeBundle } from '../../src/bundles/format.ts';
import { createRouter, type RouterOptions } from '../../src/router.ts';
import type { LibraryBrick, LibraryFile } from '../../src/registry/index.ts';
import { PYODIDE_PYTHON, WEBR_R } from '../../src/runtimes.ts';
import { defaultSourcesCode, defaultSourcesLibrary, readArchive } from '../../src/sources/index.ts';
import { ObjectStore } from '../../src/store/index.ts';
import { brickMeta, fn, t, v, vm } from '../engine/builders.ts';
import { FakeHost, libraryBrick, PYODIDE } from '../hosts/fake-host.ts';
import { FakeFolders, handle } from './fake-drivers.ts';

const DAGBOARD = 'mq.dagboard.Dagboard';
const BRICK = brickMeta({ x: t.float }, { '': t.float });
const encode = (text: string) => new TextEncoder().encode(text);

// A sample of the examples library's math.sqrt, as the samples' folder keeps it: `examples.math.sqrt`
const ROOTS = writeDgb({
  title: 'Roots',
  dagboard: { dag: { nodes: { 1: fn('_root.lib/examples/math.sqrt', { x: t.float }, { '': t.float }) } }, tabs: [{ name: 'Main' }] },
} as Parameters<typeof writeDgb>[0], defaultLibraryBrickIds(['examples', 'brickutils']));

// The libraries' folders as an archive holds them: brickutils', and the samples' with the examples
// library and the R library rexamples
const BRICKUTILS = zip(new Map([
  ['py/brickutils/pyproject.toml', encode('[project]\nname = "microquant-brickutils"\n\n[tool.bricks]\nname = "brickutils"\n')],
  ['py/brickutils/brickutils/txt/upper.py', encode('def handle(x):\n    return x\n')],
]));
const SAMPLES_FILES: [string, Uint8Array][] = [
  ['examples/py/pyproject.toml', encode('[project]\nname = "microquant-examples"\n\n[tool.bricks]\nname = "examples"\n')],
  ['examples/py/examples/math/sqrt.py', encode('def handle(x):\n    return x ** 0.5\n')],
  ['examples/r/DESCRIPTION', encode('Package: rexamples\nVersion: 1.4.3\nImports: stats\n')],
  ['examples/r/R/stats.R', encode('middle <- function(x) stats::median(x)\n')],
  ['examples/r/inst/bricks/stats/median.R', encode('handle <- function(x) middle(x)\n')],
  ['dagboards/index.json', encode(JSON.stringify({ samples: [{ id: 'Roots', line: 'Square roots.', tags: ['sample'] }, { id: 'Gone' }] }))],
  ['dagboards/Roots.dgb', encode(ROOTS)],
  ['answers/roots.json', encode('{}')],
];
const SAMPLES = zip(new Map(SAMPLES_FILES));

const hex = async (bytes: Uint8Array) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>))].map((b) => b.toString(16).padStart(2, '0')).join('');

const pin = async (name: string, title: string, archive: Uint8Array, libraries: string[]): Promise<DefaultSourcePin> => ({
  name, title, repo: `github.com/example/${name}`, ref: 'library/v1.4.3', sha256: await hex(archive), url: `https://app.example/default-sources/${name}.zip`, libraries,
});

let ports: MessagePort[] = [];
const closing: (() => void)[] = [];

afterEach(() => {
  ports.forEach((p) => p.close());
  ports = [];
  closing.splice(0).forEach((close) => close());
});

interface World {
  client: Client;
  /** The browser workspace's store. */
  store: ObjectStore;
  folders: FakeFolders;
  /** The archives' URLs the app asked for, in order. */
  fetched: string[];
  /** The archives the fake hosting serves, by URL, or the status it answers with. */
  served: Map<string, Uint8Array | number>;
}

// A router over a workspace in IndexedDB with three libraries, and the default sources `pins`,
// whose archives the fake hosting serves
function world(pins: DefaultSourcePin[], served: Map<string, Uint8Array | number>, options: RouterOptions = {}): World {
  const store = new ObjectStore({ indexedDB: new IDBFactory(), persist: async () => true });
  closing.push(() => store.close());
  const folders = new FakeFolders();
  const fetched: string[] = [];
  const router = createRouter({
    store, hosts: new Map([['_root.lib/pyodide', new FakeHost({ metadata: () => BRICK })]]),
    library: [libraryBrick('examples', 'math.sqrt', BRICK), libraryBrick('brickutils', 'txt.upper', BRICK), libraryBrick('rexamples', 'stats.mean', BRICK)],
    sourceDrivers: [folders], defaultSources: pins,
    defaultSourcesFetch: async (url) => {
      fetched.push(url);
      const answer = served.get(url) ?? 404;
      return typeof answer === 'number' ? new Response(null, { status: answer }) : new Response(answer as Uint8Array<ArrayBuffer>);
    },
    ...options,
  });
  const { port1, port2 } = new MessageChannel();
  ports.push(port1, port2);
  serve(port2, router);
  return { client: new Client(port1), store, folders, fetched, served };
}

async function bothSources(): Promise<World> {
  const pins = [await pin('brickutils', 'brickutils', BRICKUTILS, ['brickutils']), await pin('starter', 'Samples', SAMPLES, ['examples'])];
  return world(pins, new Map([[pins[0]!.url, BRICKUTILS], [pins[1]!.url, SAMPLES]]));
}

const errorOf = (call: Promise<unknown>): Promise<RpcError> =>
  call.then(() => expect.unreachable('the call should have failed'), (e: unknown) => e as RpcError);
const infoOf = (err: RpcError) => (err.details as { reason: string; domain: string; metadata: Record<string, string> }[])[0];
const listed = async (client: Client) => (await client.unary(SOURCES_LIST, {})) as ListSourcesResponse;
const bucket = (name: string) => ({ org: '_root', name, objectType: DAGBOARD });
const get = (client: Client, name: string, objectId: string) =>
  client.unary('mq.object_store.SimpleObjectStore/GetObject', { objectRef: { bucket: bucket(name), ref: { objectId } } }) as Promise<{ object: JsonObject }>;
const functionIds = (object: unknown): string[] =>
  Object.values((object as { dag: { nodes: Record<string, { function: { functionId: string } }> } }).dag.nodes).map((node) => node.function.functionId);

describe('the default sources', () => {
  it('list after the workspace, read-only and trusted, at their pin, with the libraries and the samples their index lists, and the libraries they hold leave the built-in ones', async () => {
    const { client } = await bothSources();
    const { sources, kinds, builtIn } = await listed(client);
    expect(sources.map(({ namespace, kind }) => [namespace, kind])).toEqual([['workspace', 'browser'], ['brickutils', 'default'], ['starter', 'default']]);
    expect(sources[2]).toEqual({
      namespace: 'starter', kind: 'default', title: 'Samples', access: 'read-only', library: 'examples', libraries: ['examples'], published: false,
      location: 'https://github.com/example/starter at library/v1.4.3',
      status: { writable: false, version: 'library/v1.4.3', lastRead: expect.any(String) as string },
      // Only the samples whose dagboard it has
      samples: [{ id: 'Roots', line: 'Square roots.', tags: ['sample'] }],
    });
    expect(sources[1]).toMatchObject({ library: 'brickutils', libraries: ['brickutils'] });
    expect(sources[1]).not.toHaveProperty('samples');
    expect(sources[1]).not.toHaveProperty('untrusted');
    expect(kinds).toEqual(['folder']);
    expect(builtIn).toEqual([{ library: 'rexamples' }]);
  });

  it("can't be removed, changed or taken as a name, and refuse writes", async () => {
    const w = await bothSources();
    for (const [method, body] of [[SOURCES_REMOVE, { namespace: 'starter' }], [SOURCES_UPDATE, { namespace: 'starter', title: 'Mine' }], [SOURCES_USAGE, { namespace: 'brickutils' }]] as const) {
      const refused = await errorOf(w.client.unary(method, body));
      const title = body.namespace === 'starter' ? 'Samples' : 'brickutils';
      expect(refused, method).toMatchObject({
        code: Code.FAILED_PRECONDITION, message: `${title} is one of the app's default sources, which the app's releases update: it can't be removed or changed`,
      });
      expect(infoOf(refused)).toMatchObject({ reason: BUILT_IN_SOURCE, domain: SOURCES_ERROR_DOMAIN, metadata: { source: body.namespace } });
    }
    w.folders.place('Starter', { library: 'starter' });
    expect(await errorOf(w.client.unary(SOURCES_ADD, { kind: 'folder', folder: handle('Starter'), name: 'starter' })))
      .toMatchObject({ code: Code.INVALID_ARGUMENT, message: "starter is one of the app's libraries" });
    // Its library's name is taken, so the folder gets the next
    expect(await w.client.unary(SOURCES_ADD, { kind: 'folder', folder: handle('Starter') })).toMatchObject({ namespace: 'starter-2' });
    expect(await errorOf(w.client.unary(SOURCES_ADD, { kind: 'default', repo: 'https://github.com/example/starter' }))).toMatchObject({ code: Code.INVALID_ARGUMENT });

    const refused = await errorOf(w.client.unary('mq.object_store.SimpleObjectStore/PutObject', {
      bucket: bucket('starter'), objectId: 'Roots', object: { '@type': DAGBOARD, tabs: [{ name: 'Main' }] },
    }));
    expect(refused).toMatchObject({ code: Code.FAILED_PRECONDITION });
    expect(infoOf(refused)).toMatchObject({ reason: READ_ONLY_SOURCE, metadata: { source: 'starter' } });
  });

  it("open their dagboards, which use the app's libraries' bricks, and copy one into the workspace without asking to trust it", async () => {
    const w = await bothSources();
    await listed(w.client);
    expect(functionIds((await get(w.client, 'starter', 'Roots')).object)).toEqual(['examples/math.sqrt']);
    // The samples aren't the workspace's dagboards, so they list in their source alone
    const all = await w.client.unary('mq.object_store.SimpleObjectStore/ListObjects', { bucket: bucket('*') }) as { items: unknown[] };
    expect(all.items).toEqual([]);

    expect(await w.client.unary(SOURCES_COPY_DAGBOARD, { from: 'starter', id: 'Roots', to: 'workspace' })).toMatchObject({ id: 'Roots' });
    expect(functionIds((await get(w.client, '_private', 'Roots')).object)).toEqual(['examples/math.sqrt']);
    expect(functionIds((await w.store.get(DAGBOARD, 'Roots')).object)).toEqual(['_root.lib/examples/math.sqrt']);
    // Each archive was read once, for the list and the open after it
    expect([...w.fetched].sort()).toEqual(['https://app.example/default-sources/brickutils.zip', 'https://app.example/default-sources/starter.zip']);
  });

  it("say why they can't be read, an archive that isn't the one pinned or isn't there, and read it again once it is", async () => {
    const good = await pin('starter', 'Samples', SAMPLES, ['examples']);
    const w = world([{ ...good, sha256: '0'.repeat(64) }, await pin('brickutils', 'brickutils', BRICKUTILS, ['brickutils'])], new Map([[good.url, SAMPLES]]));
    const [, starter, brickutils] = (await listed(w.client)).sources;
    expect(starter).toMatchObject({
      namespace: 'starter', status: { writable: false, version: 'library/v1.4.3', error: expect.stringContaining("isn't the archive of github.com/example/starter at library/v1.4.3 that the app pins") as string },
    });
    expect(starter).not.toHaveProperty('samples');
    expect(brickutils!.status.error).toBe('could not read https://app.example/default-sources/brickutils.zip: 404');
    expect(await errorOf(get(w.client, 'starter', 'Roots'))).toMatchObject({ code: Code.UNAVAILABLE, message: expect.stringContaining("The app can't read Samples now") as string });

    w.served.set('https://app.example/default-sources/brickutils.zip', BRICKUTILS);
    expect((await listed(w.client)).sources[2]!.status).toEqual({ writable: false, version: 'library/v1.4.3', lastRead: expect.any(String) as string });
  });

  it("are none in an app that pins none, whose libraries are all built in", async () => {
    const { client } = world([], new Map());
    expect(await listed(client)).toEqual({
      sources: [expect.objectContaining({ namespace: 'workspace' })], kinds: ['folder'],
      builtIn: [{ library: 'brickutils' }, { library: 'examples' }, { library: 'rexamples' }],
    });
    expect(await errorOf(get(client, 'starter', 'Roots'))).toMatchObject({ code: Code.NOT_FOUND });
  });
});

// A dagboard of one node per brick id, as the gateway's JSON holds it
const dagboardUsing = (...functionIds: string[]): JsonObject => ({
  '@type': DAGBOARD,
  dag: { nodes: Object.fromEntries(functionIds.map((id, i) => [i + 1, fn(id, { x: t.float }, { '': t.float })])) },
  tabs: [{ name: 'Main' }],
});
const put = (client: Client, name: string, objectId: string, object: JsonObject) =>
  client.unary('mq.object_store.SimpleObjectStore/PutObject', { bucket: bucket(name), objectId, object });
const listFunctions = async (client: Client) =>
  Object.keys(((await client.unary('mq.faasd.FunctionService/ListFunctions', { query: '.*', queryIsRegex: true })) as { items: object }).items).sort();
const run = (client: Client, name: string, args: Record<string, unknown>) =>
  client.unary(RUN_OPERATION, { name, arguments: args }) as Promise<{ output: string; isError: boolean }>;
const VALIDATE = 'mq.faasd.FunctionService/ValidateSyntax';

// The app's ids and their stored ids: the default sources' libraries' bricks, and one of rexamples,
// which no default source holds here, so its brick keeps its stored id
const APP_IDS = ['brickutils/txt.upper', 'examples/math.sqrt', '_root.lib/rexamples/stats.mean'];
const STORED_IDS = ['_root.lib/brickutils/txt.upper', '_root.lib/examples/math.sqrt', '_root.lib/rexamples/stats.mean'];

// An edit of examples' math.sqrt, not saved
const SQRT_EDIT = 'def handle(x: float) -> float:\n    return x ** 0.5\n';

// The default sources' world, with a host whose examples' math.sqrt, and its edit, give 4, the root of 16
async function computing(): Promise<World & { host: FakeHost }> {
  const four = () => ({ union: { case: 'outputs', value: vm({ '': v.float(4) }) } }) as const;
  const host = new FakeHost({ metadata: () => BRICK, library: { 'examples.math.sqrt': four }, code: { [SQRT_EDIT]: four } });
  const pins = [await pin('brickutils', 'brickutils', BRICKUTILS, ['brickutils']), await pin('starter', 'Samples', SAMPLES, ['examples'])];
  return { ...world(pins, new Map([[pins[0]!.url, BRICKUTILS], [pins[1]!.url, SAMPLES]]), { hosts: new Map([['_root.lib/pyodide', host]]) }), host };
}

describe("the default sources' libraries' bricks", () => {
  it('list as `<library>/<module.path>`, and read in either form, while a library no default source holds keeps its stored ids', async () => {
    const { client } = await bothSources();
    expect(await listFunctions(client)).toEqual(['_root.lib/rexamples/stats.mean', 'brickutils/txt.upper', 'examples/math.sqrt']);
    const get = (functionId: string) => client.unary('mq.faasd.FunctionService/GetFunction', { functionId });
    expect(await get('examples/math.sqrt')).toEqual(await get('_root.lib/examples/math.sqrt'));
    // The query still matches a brick's name, `<library>.<module.path>`
    expect(Object.keys(((await client.unary('mq.faasd.FunctionService/ListFunctions', { query: 'brickutils.txt.upper' })) as { items: object }).items))
      .toEqual(['brickutils/txt.upper']);
  });

  it("read so in every source's dagboards, and save as their stored ids, the store and the .dgb file the same as without default sources", async () => {
    const on = await bothSources();
    await put(on.client, '_private', 'Mixed', dagboardUsing(...APP_IDS));
    const stored = (await on.store.get(DAGBOARD, 'Mixed')).object;
    expect(functionIds(stored)).toEqual(STORED_IDS);
    const read = (await get(on.client, '_private', 'Mixed')).object;
    expect(functionIds(read)).toEqual(APP_IDS);
    // What the app reads saves back as it was
    await put(on.client, '_private', 'Mixed', read);
    expect((await on.store.get(DAGBOARD, 'Mixed')).object).toEqual(stored);

    // Without default sources, the same dagboard with its stored ids is stored the same, and reads as it's stored
    const off = world([], new Map());
    await put(off.client, '_private', 'Mixed', dagboardUsing(...STORED_IDS));
    expect((await off.store.get(DAGBOARD, 'Mixed')).object).toEqual(stored);
    expect(functionIds((await get(off.client, '_private', 'Mixed')).object)).toEqual(STORED_IDS);
    expect(await listFunctions(off.client)).toEqual(['_root.lib/brickutils/txt.upper', '_root.lib/examples/math.sqrt', '_root.lib/rexamples/stats.mean']);

    // And the files the workspace is kept in and exported as have the same bytes
    const dgb = async (client: Client) => unzip(await client.unary(EXPORT_BUNDLE, {}) as Uint8Array).get('dagboards/Mixed.dgb');
    const file = await dgb(on.client);
    expect(new TextDecoder().decode(file)).toContain('brickutils/txt.upper');
    expect(Buffer.compare(file!, (await dgb(off.client))!)).toBe(0);
  });

  it("read so in the default sources' own dagboards, and in a source the user added, where saving one is no use of another source", async () => {
    const w = await bothSources();
    const folder = w.folders.place('Rates', { library: 'rates' });
    w.folders.place('Other', { library: 'other' });
    await w.client.unary(SOURCES_ADD, { kind: 'folder', folder: handle('Rates') });
    await w.client.unary(SOURCES_ADD, { kind: 'folder', folder: handle('Other') });
    expect(functionIds((await get(w.client, 'starter', 'Roots')).object)).toEqual(['examples/math.sqrt']);

    await put(w.client, 'rates', 'Pricing', dagboardUsing('brickutils/txt.upper', 'rates/fx.convert', '_root.lib/examples/math.sqrt'));
    expect(functionIds((await folder.get(DAGBOARD, 'Pricing')).object)).toEqual(['_root.lib/brickutils/txt.upper', '_private/fx.convert', '_root.lib/examples/math.sqrt']);
    expect(functionIds((await get(w.client, 'rates', 'Pricing')).object)).toEqual(['brickutils/txt.upper', 'rates/fx.convert', 'examples/math.sqrt']);
    // Another source's brick is still refused, naming it alone
    const refused = await errorOf(put(w.client, '_private', 'Pricing', dagboardUsing('brickutils/txt.upper', 'other/f', 'examples/math.sqrt')));
    expect(infoOf(refused)).toMatchObject({ reason: CROSS_SOURCE, metadata: { source: 'workspace', bricks: 'other/f' } });
  });

  it('compute in a dagboard an older app saved with their stored ids, read in either form', async () => {
    const w = await computing();
    const older = fn('_root.lib/examples/math.sqrt', { x: { type: t.float, fixture: v.float(16) } }, { '': t.float });
    await w.store.save({ type: DAGBOARD, id: 'Older', object: { '@type': DAGBOARD, dag: { nodes: { 1: older } }, tabs: [{ name: 'Main' }] } });
    const { object } = await get(w.client, '_private', 'Older');
    expect(functionIds(object)).toEqual(['examples/math.sqrt']);
    for (const dag of [(object as { dag: JsonObject }).dag, { nodes: { 1: older } }]) {
      const { results } = (await w.client.unary('mq.dag.DagService/Compute', { dag })) as { results: { id: number; results?: unknown; error?: unknown }[] };
      expect(results).toMatchObject([{ id: 1, results: { items: [{ name: '', value: { scalar: { float: 4 } } }] } }]);
      expect(results[0]).not.toHaveProperty('error');
    }
    // The host runs the brick from its package either way
    expect(w.host.requests.map((r) => (r.method === 'compute' ? r.request.request?.functionId : r.method))).toEqual(['examples.math.sqrt', 'examples.math.sqrt']);
  });

  it('import from a format 1 bundle with their stored ids, which read as the short ones', async () => {
    const w = await bothSources();
    const dagboard = fromJson(DagboardSchema, { dag: dagboardUsing(...STORED_IDS).dag, tabs: [{ name: 'Main' }] } as never);
    await w.client.unary(IMPORT_BUNDLE, { bundle: writeBundle({ build: 'test', runtimes: [], dagboards: [{ id: 'Backup', dagboard, searchMetadata: null }], functions: [], data: [] }), conflicts: 'skip' });
    expect(functionIds((await w.store.get(DAGBOARD, 'Backup')).object)).toEqual(STORED_IDS);
    expect(functionIds((await get(w.client, '_private', 'Backup')).object)).toEqual(APP_IDS);
  });

  it("are the AI's refs as the app names them, and it still writes their stored ids and `microquant/<library>/…`", async () => {
    const w = await bothSources();
    const listed = await run(w.client, 'list_functions', {});
    expect(Object.keys((JSON.parse(listed.output) as { items: object }).items).sort())
      .toEqual(['brickutils/txt.upper', 'examples/math.sqrt', 'microquant/rexamples/stats.mean']);
    const shown = await run(w.client, 'get_function', { function_id: 'brickutils/txt.upper' });
    expect(shown.isError).toBe(false);
    await expect(run(w.client, 'get_function', { function_id: 'microquant/brickutils/txt.upper' })).resolves.toEqual(shown);

    const saved = await run(w.client, 'save_dagboard', {
      resource_id: 'Written', dagboard_json: JSON.stringify(dagboardUsing('brickutils/txt.upper', 'microquant/examples/math.sqrt', '_root.lib/rexamples/stats.mean')),
    });
    expect(saved.isError).toBe(false);
    expect(functionIds((await w.store.get(DAGBOARD, 'Written')).object)).toEqual(STORED_IDS);
    const read = JSON.parse((await run(w.client, 'get_dagboard', { resource_id: 'Written' })).output) as JsonObject;
    expect(functionIds(read)).toEqual(['brickutils/txt.upper', 'examples/math.sqrt', 'microquant/rexamples/stats.mean']);
  });

  it("run an edit of one, not saved, by its short id, as the brick it edits", async () => {
    const w = await computing();
    const answer = await w.client.unary('mq.faasd.FunctionService/ComputeCode', { runtimeEnvId: PYODIDE, functionId: 'examples/math.sqrt', code: SQRT_EDIT });
    expect(answer).toMatchObject({ functionId: 'examples/math.sqrt', outputs: { items: [{ value: { scalar: { float: 4 } } }] } });
    expect(w.host.requests).toMatchObject([{ method: 'computeTmpFn', request: { functionName: 'math.sqrt', code: SQRT_EDIT } }]);
  });

  it("are checked by ValidateSyntax in their library's runtime as `<library>/<path>`, which names nothing without default sources", async () => {
    const w = await computing();
    const code = 'def handle(x: float) -> float:\n    return x\n';
    for (const functionId of ['examples/', 'brickutils/upper', '_root.lib/examples/']) {
      await expect(w.client.unary(VALIDATE, { functionId, code }), functionId).resolves.toEqual({});
    }
    expect(w.host.requests.map(({ method }) => method)).toEqual(['validateSyntax', 'validateSyntax', 'validateSyntax']);
    // rexamples is no default source's library here
    expect(await errorOf(w.client.unary(VALIDATE, { functionId: 'rexamples/', code }))).toMatchObject({ code: Code.INVALID_ARGUMENT });
    const off = world([], new Map());
    expect(await errorOf(off.client.unary(VALIDATE, { functionId: 'examples/', code }))).toMatchObject({ code: Code.INVALID_ARGUMENT });
  });
});

describe("a default source's archive", () => {
  it("has its samples' dagboards and index, and the folder of each library it holds, by the pyproject.toml that names it, with that folder's files", async () => {
    const read = await readArchive(await pin('starter', 'Samples', SAMPLES, ['examples']), async () => new Response(SAMPLES as Uint8Array<ArrayBuffer>));
    expect([...read.dagboards.keys()].sort()).toEqual(['dagboards/Roots.dgb', 'dagboards/index.json']);
    expect(read.samples).toEqual([{ id: 'Roots', line: 'Square roots.', tags: ['sample'] }]);
    expect(read.libraries).toEqual(new Map());
    expect(read.folders).toEqual(new Map([['examples', { folder: 'examples/py', browserExclude: [] }]]));
    expect(read.rFolders).toEqual(new Map());
    expect([...read.files.keys()].sort()).toEqual(['examples/py/examples/math/sqrt.py', 'examples/py/pyproject.toml']);
    const none = await readArchive(await pin('brickutils', 'brickutils', BRICKUTILS, ['brickutils']), async () => new Response(BRICKUTILS as Uint8Array<ArrayBuffer>));
    expect(none).toMatchObject({ dagboards: new Map(), samples: [], libraries: new Map(), folders: new Map([['brickutils', { folder: 'py/brickutils', browserExclude: [] }]]) });
    // A library the pin doesn't hold has no folder
    const other = await readArchive(await pin('brickutils', 'brickutils', BRICKUTILS, ['examples']), async () => new Response(BRICKUTILS as Uint8Array<ArrayBuffer>));
    expect(other).toMatchObject({ folders: new Map(), files: new Map() });
  });

  it("has the folder of each R library it holds, by the DESCRIPTION whose Package is it, with that folder's files", async () => {
    // A DESCRIPTION of another package, as a library's tests may hold, is no library's folder
    const archive = zip(new Map([...SAMPLES_FILES, ['examples/r/tests/fixtures/DESCRIPTION', encode('Package: fixture\nVersion: 1.0\n')]]));
    const read = await readArchive(await pin('starter', 'Samples', archive, ['examples', 'rexamples']), async () => new Response(archive as Uint8Array<ArrayBuffer>));
    expect(read.rFolders).toEqual(new Map([['rexamples', 'examples/r']]));
    expect([...read.files.keys()].filter((path) => path.startsWith('examples/r/')).sort()).toEqual([
      'examples/r/DESCRIPTION', 'examples/r/R/stats.R', 'examples/r/inst/bricks/stats/median.R', 'examples/r/tests/fixtures/DESCRIPTION',
    ]);
  });

  it("has its libraries' files, `.dagboard/libraries/<name>.json`, by name, and no other file there", async () => {
    const archive = zip(new Map([
      ...SAMPLES_FILES, ['.dagboard/libraries/examples.json', encode('{}')], ['.dagboard/libraries/old/examples.json', encode('{}')],
      ['.dagboard/libraries/notes.txt', encode('')], ['.dagboard/lock.json', encode('{}')],
    ]));
    const read = await readArchive(await pin('starter', 'Samples', archive, ['examples']), async () => new Response(archive as Uint8Array<ArrayBuffer>));
    expect([...read.libraries.keys()]).toEqual(['examples']);
    expect([...read.dagboards.keys()].sort()).toEqual(['dagboards/Roots.dgb', 'dagboards/index.json']);
  });
});

// A library's file, as the app's build writes it, with `bricks`' metadata
const libraryFile = (name: string, version: string, bricks: string[], language?: string): LibraryFile => ({
  name, package: name, distribution: `microquant-${name}`, version,
  bricks: bricks.map((path) => ({ path, info: toJson(FunctionInfoSchema, libraryBrick(name, path, BRICK).info) })),
  ...(language !== undefined && { language }),
});
const asFile = (file: LibraryFile) => encode(JSON.stringify(file));
const RUNTIME = PYODIDE_PYTHON.id!;
const LANGUAGES = { r: WEBR_R.id! };

// The runtime's assets' libraries: the default sources' three, at an older version, and one no default source holds
const ASSETS: LibraryBrick[] = [
  { ...libraryBrick('examples', 'math.sqrt', BRICK), version: '1.0.0' }, { ...libraryBrick('brickutils', 'txt.upper', BRICK), version: '1.0.0' },
  { ...libraryBrick('rexamples', 'stats.mean', BRICK, { org: '_root', bucket: 'lib', name: 'r' }), version: '1.0.0' }, libraryBrick('mine', 'stats.mode', BRICK),
];
// The archives with their libraries' files, whose bricks the assets' don't have
const BRICKUTILS_LIBRARY = zip(new Map([...unzip(BRICKUTILS), ['.dagboard/libraries/brickutils.json', asFile(libraryFile('brickutils', '1.4.3', ['txt.upper', 'txt.lower']))]]));
const SAMPLES_LIBRARIES = zip(new Map([
  ...SAMPLES_FILES, ['.dagboard/libraries/examples.json', asFile(libraryFile('examples', '1.4.3', ['math.sqrt', 'math.cube']))],
  ['.dagboard/libraries/rexamples.json', asFile(libraryFile('rexamples', '1.4.3', ['stats.median'], 'r'))],
]));

const bricksOf = (library: readonly LibraryBrick[]) =>
  library.map(({ library: name, path, version, info }) => `${name}/${path} ${version ?? '-'} ${info.metadata!.runtimeEnvId!.name}`).sort();

describe("the default sources' libraries' files", () => {
  it("give the bricks of the libraries they hold, instead of the assets', in their language's runtime, and the assets' other libraries stay", async () => {
    const pins = [await pin('brickutils', 'brickutils', BRICKUTILS_LIBRARY, ['brickutils']), await pin('starter', 'Samples', SAMPLES_LIBRARIES, ['examples', 'rexamples'])];
    const served = new Map([[pins[0]!.url, BRICKUTILS_LIBRARY], [pins[1]!.url, SAMPLES_LIBRARIES]]);
    const fetched: string[] = [];
    const fetch = async (url: string) => {
      fetched.push(url);
      return new Response(served.get(url) as Uint8Array<ArrayBuffer>);
    };
    const library = await defaultSourcesLibrary(ASSETS, pins, { fetch, runtime: RUNTIME, languages: LANGUAGES });
    expect(bricksOf(library)).toEqual([
      'brickutils/txt.lower 1.4.3 pyodide', 'brickutils/txt.upper 1.4.3 pyodide', 'examples/math.cube 1.4.3 pyodide', 'examples/math.sqrt 1.4.3 pyodide',
      'mine/stats.mode - pyodide', 'rexamples/stats.median 1.4.3 r',
    ]);
    expect(fetched).toEqual(pins.map(({ url }) => url));

    // The registry lists them, by their short ids, and the libraries' versions are the archives'
    const { client } = world(pins, served, { library });
    expect(await listFunctions(client)).toEqual([
      '_root.lib/mine/stats.mode', 'brickutils/txt.lower', 'brickutils/txt.upper', 'examples/math.cube', 'examples/math.sqrt', 'rexamples/stats.median',
    ]);
    await expect(client.unary('mq.faasd.FunctionService/GetFunction', { functionId: '_root.lib/examples/math.cube' })).resolves.toMatchObject({
      metadata: { runtimeEnvId: { org: '_root', bucket: 'lib', name: 'pyodide' } },
    });
    expect(await errorOf(client.unary('mq.faasd.FunctionService/GetFunction', { functionId: 'rexamples/stats.mean' }))).toMatchObject({ code: Code.NOT_FOUND });
  });

  it("leave a source's libraries with no bricks, and say why, when its archive can't be read, lacks one's file or holds another's, and the others' still read", async () => {
    const wrong = zip(new Map([...unzip(BRICKUTILS), ['.dagboard/libraries/brickutils.json', asFile(libraryFile('examples', '1.4.3', ['math.sqrt']))]]));
    const lacking = zip(new Map([...SAMPLES_FILES, ['.dagboard/libraries/examples.json', asFile(libraryFile('examples', '1.4.3', ['math.cube']))]]));
    const cases: { archive: Uint8Array | number; libraries: string[]; error: RegExp }[] = [
      { archive: 404, libraries: ['brickutils'], error: /could not read https:\/\/app\.example\/default-sources\/brickutils\.zip: 404/ },
      { archive: BRICKUTILS, libraries: ['brickutils'], error: /has no \.dagboard\/libraries\/brickutils\.json/ },
      { archive: wrong, libraries: ['brickutils'], error: /\.dagboard\/libraries\/brickutils\.json in .* is the file of "examples", not of brickutils/ },
      { archive: lacking, libraries: ['examples', 'rexamples'], error: /has no \.dagboard\/libraries\/rexamples\.json/ },
    ];
    for (const { archive, libraries, error } of cases) {
      const own = await pin(libraries[0] === 'brickutils' ? 'brickutils' : 'starter', 'Own', typeof archive === 'number' ? BRICKUTILS : archive, libraries);
      const other = await pin(own.name === 'brickutils' ? 'starter' : 'brickutils', 'Other', own.name === 'brickutils' ? SAMPLES_LIBRARIES : BRICKUTILS_LIBRARY,
        own.name === 'brickutils' ? ['examples', 'rexamples'] : ['brickutils']);
      const served = new Map<string, Uint8Array | number>([[own.url, archive], [other.url, own.name === 'brickutils' ? SAMPLES_LIBRARIES : BRICKUTILS_LIBRARY]]);
      const errors: [string, string][] = [];
      const library = await defaultSourcesLibrary(ASSETS, [own, other], {
        fetch: async (url) => {
          const answer = served.get(url) ?? 404;
          return typeof answer === 'number' ? new Response(null, { status: answer }) : new Response(answer as Uint8Array<ArrayBuffer>);
        },
        runtime: RUNTIME, languages: LANGUAGES, onError: (source, err) => errors.push([source.name, (err as Error).message]),
      });
      expect(errors.map(([name]) => name), String(error)).toEqual([own.name]);
      expect(errors[0]![1]).toMatch(error);
      const names = new Set(library.map(({ library: name }) => name));
      // Not the assets' either
      expect(libraries.filter((name) => names.has(name)), String(error)).toEqual([]);
      expect(names.has('mine')).toBe(true);
      expect(other.libraries.every((name) => names.has(name)), String(error)).toBe(true);
    }
  });

  it("give the packages of the Python libraries they hold, as their folders hold them, without their tests, bytecode or the modules a browser can't run", async () => {
    const brickutils = zip(new Map([
      ['py/brickutils/pyproject.toml', encode('[project]\nname = "microquant-brickutils"\n\n[tool.bricks]\nname = "brickutils"\nbrowser-exclude = ["txt.net"]\n')],
      ['py/brickutils/README.md', encode('# brickutils\n')],
      ['py/brickutils/brickutils/__init__.py', encode('')],
      ['py/brickutils/brickutils/txt/upper.py', encode('def handle(x):\n    return x\n')],
      ['py/brickutils/brickutils/txt/upper_test.py', encode('def test_upper():\n    pass\n')],
      ['py/brickutils/brickutils/txt/net.py', encode('import socket\n')],
      ['py/brickutils/brickutils/txt/__pycache__/upper.cpython-314.pyc', encode('')],
      ['.dagboard/libraries/brickutils.json', asFile(libraryFile('brickutils', '1.4.3', ['txt.upper']))],
    ]));
    const samples = zip(new Map([
      ...SAMPLES_FILES,
      ['examples/py/examples/data/prices.csv', encode('day,price\n1,2\n')],
      ['examples/py/examples/tests/test_math.py', encode('def test_sqrt():\n    pass\n')],
      ['.dagboard/libraries/examples.json', asFile(libraryFile('examples', '1.4.3', ['math.sqrt']))],
      ['.dagboard/libraries/rexamples.json', asFile(libraryFile('rexamples', '1.4.3', ['stats.median'], 'r'))],
    ]));
    const pins = [await pin('brickutils', 'brickutils', brickutils, ['brickutils']), await pin('starter', 'Samples', samples, ['examples', 'rexamples'])];
    const served = new Map([[pins[0]!.url, brickutils], [pins[1]!.url, samples]]);
    const { bricks, packages, rLibraries } = await defaultSourcesCode(ASSETS, pins, {
      fetch: async (url) => new Response(served.get(url) as Uint8Array<ArrayBuffer>), runtime: RUNTIME, languages: LANGUAGES,
      onError: (_, err) => expect.unreachable(String(err)),
    });
    expect(rLibraries.map(({ name }) => name)).toEqual(['rexamples']);
    expect(bricksOf(bricks)).toEqual([
      'brickutils/txt.upper 1.4.3 pyodide', 'examples/math.sqrt 1.4.3 pyodide', 'mine/stats.mode - pyodide', 'rexamples/stats.median 1.4.3 r',
    ]);
    // By their paths from the package's parent, as the worker's import path holds them; the R library has none
    expect(packages.map(({ path }) => path)).toEqual(['brickutils/__init__.py', 'brickutils/txt/upper.py', 'examples/data/prices.csv', 'examples/math/sqrt.py']);
    expect(new TextDecoder().decode(packages.find(({ path }) => path === 'examples/math/sqrt.py')!.data)).toBe('def handle(x):\n    return x ** 0.5\n');
    // And the bricks alone, as the registry lists them
    expect(await defaultSourcesLibrary(ASSETS, pins, { fetch: async (url) => new Response(served.get(url) as Uint8Array<ArrayBuffer>), runtime: RUNTIME, languages: LANGUAGES }))
      .toEqual(bricks);
  });

  it("leave a source's libraries with neither bricks nor packages, and say why, when its archive lacks a Python library's package, and the others' still read", async () => {
    const file = ['.dagboard/libraries/brickutils.json', asFile(libraryFile('brickutils', '1.4.3', ['txt.upper']))] as const;
    const cases: { archive: Uint8Array; error: RegExp }[] = [
      { archive: zip(new Map([file, ['py/brickutils/brickutils/txt/upper.py', encode('')]])), error: /has no folder whose pyproject\.toml names the library brickutils/ },
      { archive: zip(new Map([file, ['py/brickutils/pyproject.toml', unzip(BRICKUTILS).get('py/brickutils/pyproject.toml')!]])), error: /has no package brickutils of the library brickutils in py\/brickutils/ },
      { archive: zip(new Map([...unzip(BRICKUTILS), file].filter(([path]) => !path.endsWith('upper.py')).concat([['py/brickutils/brickutils/txt/upper_test.py', encode('')]]))), error: /has no package brickutils/ },
    ];
    for (const { archive, error } of cases) {
      const pins = [await pin('brickutils', 'brickutils', archive, ['brickutils']), await pin('starter', 'Samples', SAMPLES_LIBRARIES, ['examples', 'rexamples'])];
      const served = new Map([[pins[0]!.url, archive], [pins[1]!.url, SAMPLES_LIBRARIES]]);
      const errors: string[] = [];
      const { bricks, packages } = await defaultSourcesCode(ASSETS, pins, {
        fetch: async (url) => new Response(served.get(url) as Uint8Array<ArrayBuffer>), runtime: RUNTIME, languages: LANGUAGES,
        onError: (source, err) => errors.push(`${source.name}: ${(err as Error).message}`),
      });
      expect(errors, String(error)).toEqual([expect.stringMatching(error)]);
      expect(errors[0]).toMatch(/^brickutils: /);
      expect(bricks.filter(({ library }) => library === 'brickutils'), String(error)).toEqual([]);
      expect(packages.map(({ path }) => path), String(error)).toEqual(['examples/math/sqrt.py']);
    }
  });

  it("give the R libraries they hold, from the folders whose DESCRIPTION names them, as R installs them", async () => {
    const pins = [await pin('starter', 'Samples', SAMPLES_LIBRARIES, ['examples', 'rexamples'])];
    const { bricks, packages, rLibraries } = await defaultSourcesCode(ASSETS, pins, {
      fetch: async () => new Response(SAMPLES_LIBRARIES as Uint8Array<ArrayBuffer>), runtime: RUNTIME, languages: LANGUAGES,
      onError: (_, err) => expect.unreachable(String(err)),
    });
    expect(bricksOf(bricks)).toContain('rexamples/stats.median 1.4.3 r');
    expect(rLibraries).toEqual([{
      name: 'rexamples', version: '1.4.3', packages: ['stats'],
      sources: [{ path: 'R/stats.R', text: 'middle <- function(x) stats::median(x)\n' }],
      bricks: [{ path: 'stats.median', code: 'handle <- function(x) middle(x)\n' }],
    }]);
    // The Python library's package holds none of the R library's files
    expect(packages.map(({ path }) => path)).toEqual(['examples/math/sqrt.py']);
  });

  it("leave a source's libraries with neither bricks nor code, and say why, when its archive lacks an R library's folder or a brick its file lists, and the others' still read", async () => {
    const without = (prefix: string) => SAMPLES_FILES.filter(([path]) => !path.startsWith(prefix));
    const rFile = ['.dagboard/libraries/rexamples.json', asFile(libraryFile('rexamples', '1.4.3', ['stats.median', 'stats.mean'], 'r'))] as const;
    const pyFile = ['.dagboard/libraries/examples.json', asFile(libraryFile('examples', '1.4.3', ['math.sqrt']))] as const;
    const cases: { archive: Uint8Array; error: RegExp }[] = [
      { archive: zip(new Map([...without('examples/r/'), pyFile, rFile])), error: /has no folder whose DESCRIPTION names the R library rexamples/ },
      { archive: zip(new Map([...SAMPLES_FILES, pyFile, rFile])), error: /has no code of the R library rexamples's bricks stats\.mean in examples\/r, which its \.dagboard\/libraries\/rexamples\.json lists/ },
      {
        archive: zip(new Map([...SAMPLES_FILES, ['examples/r/DESCRIPTION', encode('Package: rexamples\nVersion: 1.4.3\nCollate: gone.R\n')], pyFile, rFile])),
        error: /examples\/r\/R\/gone\.R, which its DESCRIPTION's Collate names, isn't there/,
      },
    ];
    for (const { archive, error } of cases) {
      const pins = [await pin('brickutils', 'brickutils', BRICKUTILS_LIBRARY, ['brickutils']), await pin('starter', 'Samples', archive, ['examples', 'rexamples'])];
      const served = new Map([[pins[0]!.url, BRICKUTILS_LIBRARY], [pins[1]!.url, archive]]);
      const errors: string[] = [];
      const { bricks, packages, rLibraries } = await defaultSourcesCode(ASSETS, pins, {
        fetch: async (url) => new Response(served.get(url) as Uint8Array<ArrayBuffer>), runtime: RUNTIME, languages: LANGUAGES,
        onError: (source, err) => errors.push(`${source.name}: ${(err as Error).message}`),
      });
      expect(errors, String(error)).toEqual([expect.stringMatching(error)]);
      expect(errors[0]).toMatch(/^starter: /);
      expect([...new Set(bricks.map(({ library }) => library))].sort(), String(error)).toEqual(['brickutils', 'mine']);
      expect(packages.map(({ path }) => path), String(error)).toEqual(['brickutils/txt/upper.py']);
      expect(rLibraries, String(error)).toEqual([]);
    }
  });

  it("are no part of an app that pins none, whose libraries are the assets' as they are", async () => {
    expect(await defaultSourcesCode(ASSETS, [], { fetch: async () => expect.unreachable('no archive to read'), runtime: RUNTIME })).toEqual({ bricks: ASSETS, packages: [], rLibraries: [] });
  });
});
