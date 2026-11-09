// The sources of bricks and dagboards side by side, through the port router as
// backend-worker calls it: the Sources methods over fake folders and public repos, the registry's
// bricks and the object store's dagboards in each source, the refusal of a dagboard that uses
// another source's bricks, the copies of dagboards between sources, which never copy a brick,
// read-only sources, an existing workspace, which is the browser source, and the app's
// libraries, which are built-in sources.

import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { toJson, type JsonObject } from '@bufbuild/protobuf';
import { readDgb, singleUserBrickIds } from '@microquant/contracts/dgb';
import { RUN_OPERATION } from '@microquant/contracts/mcp-app';
import { Client, Code, serve, type RpcError } from '@microquant/contracts/rpc';
import { FunctionMetadataSchema } from '@microquant/contracts/shared/faasd';
import { STORAGE_CHANGES, type StorageChanges } from '@microquant/contracts/storage';
import {
  BUILT_IN_SOURCE, CROSS_SOURCE, READ_ONLY_SOURCE, SOURCES_ADD, SOURCES_COPY_DAGBOARD, SOURCES_ENVIRONMENT, SOURCES_ERROR_DOMAIN, SOURCES_LIST, SOURCES_PREVIEW, SOURCES_REMOVE, SOURCES_UPDATE,
  SOURCES_USAGE, UNKNOWN_SOURCE, type CopyDagboardResponse, type ListSourcesResponse, type Source, type SourcePreview,
} from '@microquant/contracts/sources';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ENVIRONMENT, type EnvironmentReleases } from '../../src/environments/workspace.ts';
import { createRouter, type RouterOptions } from '../../src/router.ts';
import { PYODIDE_PYTHON } from '../../src/runtimes.ts';
import { Sources } from '../../src/sources/index.ts';
import { TokenNeeded } from '../../src/sources/git-tokens.ts';
import { ScriptedEngine } from '../../src/assistant/index.ts';
import { ObjectStore, type DriverStatus } from '../../src/store/index.ts';
import { brickMeta, fn, t, v, vmJson } from '../engine/builders.ts';
import { FakeHost, libraryBrick, PYODIDE, type FakeHostRequest } from '../hosts/fake-host.ts';
import { MemoryDriver, MemoryStorage } from '../store/memory-driver.ts';
import { FakeFolders, FakeRepos, handle } from './fake-drivers.ts';

const FUNCTION_INFO = 'mq.faasd.FunctionInfo';
const DAGBOARD = 'mq.dagboard.Dagboard';
const SNAPSHOT = 'mq.dag.DagResults';
const BRICK = brickMeta({ x: t.float }, { '': t.float });

// Three bricks called fx.convert, each reading data/fx.csv, and one called double
const RATES_FX = 'def handle(x):\n    return x * rate("data/fx.csv")  # rates\n';
const MODELS_FX = 'def handle(x):\n    return x * rate("data/fx.csv")  # models\n';
const OWN_FX = 'def handle(x):\n    return x * rate("data/fx.csv")  # workspace\n';
const DOUBLE = 'def handle(x):\n    return 2 * x\n';

const encode = (text: string) => new TextEncoder().encode(text);
const decode = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes);

let ports: MessagePort[] = [];
const closing: (() => void)[] = [];

afterEach(() => {
  ports.forEach((p) => p.close());
  ports = [];
  closing.splice(0).forEach((close) => close());
});

interface World {
  client: Client;
  store: ObjectStore;
  folders: FakeFolders;
  repos: FakeRepos;
  host: FakeHost;
  /** Another router over the same workspace, as the app's next start or another tab has. */
  again(): Client;
}

// A router over a workspace in IndexedDB, with the examples library, a host that runs the bricks
// above, each answering its own number, and the fake drivers
function world(options: RouterOptions = {}): World {
  const indexedDB = new IDBFactory();
  const open = () => {
    const store = new ObjectStore({ indexedDB, persist: async () => true });
    closing.push(() => store.close());
    return store;
  };
  const store = open();
  const folders = new FakeFolders();
  const repos = new FakeRepos();
  const answer = (n: number) => () => ({ union: { case: 'outputs' as const, value: { items: [{ name: '', value: { union: { case: 'scalar' as const, value: { union: { case: 'float' as const, value: n } } } } }] } } });
  const host = new FakeHost({
    code: { [RATES_FX]: answer(1), [MODELS_FX]: answer(2), [OWN_FX]: answer(3), [DOUBLE]: answer(4) },
    metadata: () => BRICK,
  });
  const routerOver = (s: ObjectStore) => createRouter({
    store: s, hosts: new Map([['_root.lib/pyodide', host]]), library: [libraryBrick('examples', 'math.sqrt', BRICK)],
    sourceDrivers: [folders, repos], ...options,
  });
  return { client: connect(routerOver(store)), store, folders, repos, host, again: () => connect(routerOver(open())) };
}

function connect(router: ReturnType<typeof createRouter>): Client {
  const { port1, port2 } = new MessageChannel();
  ports.push(port1, port2);
  serve(port2, router);
  return new Client(port1);
}

const errorOf = (call: Promise<unknown>): Promise<RpcError> =>
  call.then(() => expect.unreachable('the call should have failed'), (e: unknown) => e as RpcError);

// The ErrorInfo of a refusal
const infoOf = (err: RpcError) => (err.details as { reason: string; domain: string; metadata: Record<string, string> }[])[0];

// A brick as a store keeps it, by name
const saveBrick = (store: ObjectStore, name: string, code: string) => store.save({
  type: FUNCTION_INFO, id: name,
  object: { '@type': FUNCTION_INFO, code, metadata: { ...(toJson(FunctionMetadataSchema, BRICK) as JsonObject), runtimeEnvId: PYODIDE } },
});

// A dagboard whose nodes use these bricks, in the gateway's JSON
const dagboardUsing = (...ids: string[]): JsonObject => ({
  '@type': DAGBOARD,
  dag: { nodes: Object.fromEntries(ids.map((id, i) => [i + 1, fn(id, { x: t.float }, { '': t.float })])) },
  tabs: [{ name: 'Main' }],
}) as JsonObject;

// A dagboard of one node of the library's math.sqrt, whose input's fixture names a data file
const sqrtOf = (path: string): JsonObject => {
  const dagboard = dagboardUsing('_root.lib/examples/math.sqrt') as { dag: { nodes: Record<string, { function: { inputs: unknown[] } }> } };
  dagboard.dag.nodes['1']!.function.inputs = [{ name: 'x', spec: { fixture: { scalar: { string: path } } } }];
  return dagboard as unknown as JsonObject;
};

const functionIds = (object: unknown): string[] =>
  Object.values((object as { dag: { nodes: Record<string, { function: { functionId: string } }> } }).dag.nodes).map((node) => node.function.functionId);

const bucket = (name: string, objectType = DAGBOARD) => ({ org: '_root', name, objectType });

const put = (client: Client, name: string, objectId: string, object: JsonObject, objectType = DAGBOARD) =>
  client.unary('mq.object_store.SimpleObjectStore/PutObject', { bucket: bucket(name, objectType), objectId, object });

const get = (client: Client, name: string, objectId: string, objectType = DAGBOARD) =>
  client.unary('mq.object_store.SimpleObjectStore/GetObject', { objectRef: { bucket: bucket(name, objectType), ref: { objectId } } }) as
    Promise<{ bucket: string; object: JsonObject }>;

// What a tab's storage port tells its window of the changes under it, from its first answer on
function hearChanges(client: Client): StorageChanges[] {
  const heard: StorageChanges[] = [];
  const listening = new AbortController();
  closing.push(() => listening.abort());
  void (async () => {
    for await (const changes of client.stream(STORAGE_CHANGES, {}, { signal: listening.signal })) {
      heard.push(changes as StorageChanges);
    }
  })().catch(() => {});
  return heard;
}

const list = async (client: Client) => ((await client.unary(SOURCES_LIST, {})) as ListSourcesResponse).sources;
const add = (client: Client, request: object) => client.unary(SOURCES_ADD, request) as Promise<Source>;

// The Rates folder and the Models folder, both of library rates, each with its fx.convert, and
// its data/fx.csv; and the workspace with its own fx.convert and fx.csv, and double
async function twoFolders(w: World): Promise<{ rates: ObjectStore; models: ObjectStore }> {
  const rates = w.folders.place('Rates', { library: 'rates' });
  await saveBrick(rates, 'fx.convert', RATES_FX);
  await rates.write({ data: [{ path: 'fx.csv', bytes: encode('rate\n1.1\n') }] });
  const models = w.folders.place('Models', { library: 'rates' });
  await saveBrick(models, 'fx.convert', MODELS_FX);
  await models.write({ data: [{ path: 'fx.csv', bytes: encode('rate\n2.2\n') }] });
  await saveBrick(w.store, 'fx.convert', OWN_FX);
  await saveBrick(w.store, 'double', DOUBLE);
  await w.store.write({ data: [{ path: 'fx.csv', bytes: encode('rate\n3.3\n') }] });
  await add(w.client, { kind: 'folder', folder: handle('Rates') });
  await add(w.client, { kind: 'folder', folder: handle('Models') });
  return { rates, models };
}

describe('the sources', () => {
  it('are the browser workspace alone at first, read-write, with its library', async () => {
    const { client } = world();
    expect(await list(client)).toEqual([{
      namespace: 'workspace', kind: 'browser', title: 'Workspace', access: 'read-write', library: 'workspace', published: false, status: { writable: true },
    }]);
  });

  it("add a folder by its library's name, and another of the same library by a local name of its own", async () => {
    const w = world();
    w.folders.place('Rates', { library: 'rates' });
    w.folders.place('Rates copy', { library: 'rates' });
    w.folders.place('Mine', { library: 'Examples' });
    expect(await add(w.client, { kind: 'folder', folder: handle('Rates') })).toEqual({
      namespace: 'rates', kind: 'folder', title: 'Rates', access: 'read-write', library: 'rates', published: false, location: 'Rates',
      added: expect.any(String), status: { writable: true, lastRead: '2026-10-21T12:00:00.000Z' },
    });
    expect(await add(w.client, { kind: 'folder', folder: handle('Rates copy'), title: 'Old rates' })).toMatchObject({ namespace: 'rates-2', title: 'Old rates' });
    // One of the app's libraries' names isn't a source's
    expect(await add(w.client, { kind: 'folder', folder: handle('Mine') })).toMatchObject({ namespace: 'examples-2' });
    expect((await list(w.client)).map(({ namespace }) => namespace)).toEqual(['workspace', 'rates', 'rates-2', 'examples-2']);

    for (const name of ['rates', 'workspace', 'examples', 'My Rates', '-fx']) {
      expect(await errorOf(add(w.client, { kind: 'folder', folder: handle('Rates'), name })), name).toMatchObject({ code: Code.INVALID_ARGUMENT });
    }
    expect(await errorOf(add(w.client, { kind: 'folder', folder: handle('Gone') }))).toMatchObject({ code: Code.NOT_FOUND });
    expect(await errorOf(add(w.client, { kind: 'cloud' }))).toMatchObject({ code: Code.UNIMPLEMENTED, message: "The app can't add cloud sources yet" });
    expect(await errorOf(add(w.client, { kind: 'browser' }))).toMatchObject({ code: Code.INVALID_ARGUMENT });
  });

  it('list the kinds the app can add, those its drivers are of', async () => {
    const kinds = async (client: Client) => ((await client.unary(SOURCES_LIST, {})) as ListSourcesResponse).kinds;
    expect(await kinds(world().client)).toEqual(['folder', 'git']);
    expect(await kinds(world({ sourceDrivers: [] }).client)).toEqual([]);
  });

  it('add a public repo by its canonical URI, read-only, once', async () => {
    const w = world();
    w.repos.place('https://github.com/Acme/Rates', { library: 'rates', commit: 'a'.repeat(40) });
    w.folders.place('Locked', { library: 'locked', writable: false });
    const repo = { kind: 'git', repo: 'https://github.com/Acme/Rates' };
    expect(await add(w.client, repo)).toEqual({
      namespace: 'github.com/acme/rates', kind: 'git', title: 'Acme/Rates', access: 'read-only', library: 'rates', published: true,
      location: 'https://github.com/Acme/Rates@main', added: expect.any(String),
      status: { writable: false, lastRead: '2026-10-21T12:00:00.000Z', version: 'a'.repeat(40) },
    });
    expect(await errorOf(add(w.client, repo))).toMatchObject({ code: Code.ALREADY_EXISTS });
    expect(await errorOf(add(w.client, { ...repo, name: 'rates' }))).toMatchObject({ code: Code.INVALID_ARGUMENT });

    // Read-write only where the app may write
    const refused = await errorOf(add(w.client, { kind: 'folder', folder: handle('Locked'), access: 'read-write' }));
    expect(refused).toMatchObject({ code: Code.FAILED_PRECONDITION });
    expect(infoOf(refused)).toEqual({ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: READ_ONLY_SOURCE, domain: SOURCES_ERROR_DOMAIN, metadata: { source: 'locked' } });
    expect(await add(w.client, { kind: 'folder', folder: handle('Locked') })).toMatchObject({ access: 'read-only', status: { writable: false } });
  });

  it("refuse a library that declares a package off the managed Python environment's allow-list, naming it", async () => {
    const environment = async () => ({ base: ['numpy', 'pandas', 'protobuf'], packages: ['scipy', 'statsmodels'], libraries: {}, never: ['matplotlib'] });
    const w = world({ environment });
    w.folders.place('Fits', { library: 'fits', packages: ['scipy', 'statsmodels'] });
    w.folders.place('Plots', { library: 'plots', packages: ['scipy', 'matplotlib', 'seaborn'] });
    w.repos.place('https://github.com/Acme/Charts', { library: 'charts', packages: ['plotly'], commit: 'a'.repeat(40) });
    expect(await add(w.client, { kind: 'folder', folder: handle('Fits') })).toMatchObject({ namespace: 'fits' });
    expect(await errorOf(add(w.client, { kind: 'folder', folder: handle('Plots') }))).toMatchObject({
      code: Code.INVALID_ARGUMENT,
      message: "Plots's pyproject.toml declares matplotlib, seaborn in [tool.bricks] packages, which aren't in dagboard.ai's Python environment",
    });
    expect(await errorOf(add(w.client, { kind: 'git', repo: 'https://github.com/Acme/Charts' }))).toMatchObject({
      code: Code.INVALID_ARGUMENT, message: "Acme/Charts's pyproject.toml declares plotly in [tool.bricks] packages, which isn't in dagboard.ai's Python environment",
    });
    expect((await list(w.client)).map(({ namespace }) => namespace)).toEqual(['workspace', 'fits']);

    // Where the runtime's assets have no environment, as before it, none is
    const before = world({ environment: async () => undefined });
    before.folders.place('Plots', { library: 'plots', packages: ['matplotlib'] });
    expect(await add(before.client, { kind: 'folder', folder: handle('Plots') })).toMatchObject({ namespace: 'plots' });
  });

  it("refuse a library that requires a newer environment release than the app's, and name one that doesn't", async () => {
    const environment = async () => ({ release: 'py-2026.11', base: ['numpy'], packages: [], libraries: {}, never: [] });
    const environments: EnvironmentReleases = {
      current: async () => 'py-2026.11', assets: async (release) => `https://app.test/${release}/`, use: () => {}, hosts: () => ({ hosts: new Map(), sandboxHosts: () => ({ hosts: new Map(), close: () => {} }), close: () => {} }),
    };
    const w = world({ environment, environments });
    w.folders.place('Rates', { library: 'rates', requiresEnvironment: 'py-2026.11' });
    w.repos.place('https://github.com/Acme/Moon', { library: 'moon', requiresEnvironment: 'py-2026.12', commit: 'a'.repeat(40) });
    expect(await add(w.client, { kind: 'folder', folder: handle('Rates') })).toMatchObject({ namespace: 'rates' });
    expect(await errorOf(add(w.client, { kind: 'git', repo: 'https://github.com/Acme/Moon' }))).toMatchObject({
      code: Code.FAILED_PRECONDITION, message: expect.stringContaining('requires Python environment py-2026.12, and this app has py-2026.11'),
    });
    // A workspace pinned to an earlier release names it as what needs the update
    await w.store.save({ ...ENVIRONMENT, object: { '@type': ENVIRONMENT.type, release: 'py-2026.10' } });
    expect(await w.again().unary(SOURCES_ENVIRONMENT, {})).toMatchObject({
      pinned: 'py-2026.10', update: 'py-2026.11', needs: [{ kind: 'library', name: 'rates', source: 'rates', release: 'py-2026.11' }],
    });
  });

  it("are previewed with where their environment differs from the workspace's, and the update the app proposes", async () => {
    const environment = async () => ({ release: 'py-2026.11', base: ['numpy', 'pandas'], packages: ['scipy'], libraries: {}, never: [] });
    const environments: EnvironmentReleases = {
      current: async () => 'py-2026.11', assets: async (release) => `https://app.test/${release}/`, use: () => {}, hosts: () => ({ hosts: new Map(), sandboxHosts: () => ({ hosts: new Map(), close: () => {} }), close: () => {} }),
    };
    const w = world({ environment, environments });
    // A workspace pinned to an earlier release than the app's, as the next start reads it
    await w.store.save({ ...ENVIRONMENT, object: { '@type': ENVIRONMENT.type, release: 'py-2026.10' } });
    const client = w.again();
    const app = (name: string) => PYODIDE_PYTHON.dependencies.find((dependency) => dependency.name === name)!.version;
    const python = (packages: { name: string; version: string }[]) => [{ language: 'python', packages }];
    // The workspace's own packages, as the app's runtime has them
    const same = PYODIDE_PYTHON.dependencies.map(({ name, version }) => ({ name, version }));
    w.folders.place('Same', { library: 'same', locked: { release: 'py-2026.10', runtimes: python(same) } });
    // Made on the app's newer release, with a newer pandas and a package the app lacks
    w.folders.place('Newer', {
      library: 'newer', locked: { release: 'py-2026.11', runtimes: python([{ name: 'pandas', version: '9.0.0' }, { name: 'polars', version: '1.0.0' }]) },
    });
    // Made on an older release, which the workspace's bricks run on as it is
    w.folders.place('Older', { library: 'older', locked: { release: 'py-2026.09', runtimes: [...python([]), { language: 'r', packages: [{ name: 'Matrix', version: '0.0.1' }, { name: 'dplyr', version: '1.1.4' }] }] } });
    // Requiring a release the app doesn't have yet, with a package off the allow-list
    w.folders.place('Ahead', { library: 'ahead', requiresEnvironment: 'py-2026.12', packages: ['scipy', 'seaborn'] });
    const preview = (name: string) => client.unary(SOURCES_PREVIEW, { kind: 'folder', folder: handle(name) }) as Promise<SourcePreview>;

    expect(await preview('Same')).toEqual({ title: 'Same', library: 'same', location: 'Same', access: 'read-write', workspace: 'py-2026.10', differences: [], blocked: false });
    expect(await preview('Newer')).toEqual({
      title: 'Newer', library: 'newer', location: 'Newer', access: 'read-write', workspace: 'py-2026.10', update: 'py-2026.11', blocked: false,
      differences: [
        { kind: 'newer-release', release: 'py-2026.11', workspace: 'py-2026.10' },
        { kind: 'version', runtime: 'python', package: 'pandas', version: '9.0.0', workspace: app('pandas') },
        { kind: 'missing', runtime: 'python', package: 'polars', version: '1.0.0' },
      ],
    });
    expect(await preview('Older')).toMatchObject({
      differences: [
        { kind: 'older-release', release: 'py-2026.09', workspace: 'py-2026.10' },
        { kind: 'version', runtime: 'r', package: 'Matrix', version: '0.0.1', workspace: expect.any(String) },
        { kind: 'missing', runtime: 'r', package: 'dplyr', version: '1.1.4' },
      ],
      blocked: false,
    });
    expect((await preview('Older')).update).toBeUndefined();
    expect(await preview('Ahead')).toMatchObject({
      differences: [{ kind: 'newer-release', release: 'py-2026.12', workspace: 'py-2026.10', required: true }, { kind: 'not-allowed', package: 'seaborn' }],
      blocked: true,
    });
    expect((await preview('Ahead')).update).toBeUndefined();
    // A preview adds nothing
    expect((await list(client)).map(({ namespace }) => namespace)).toEqual(['workspace']);

    // Differences that leave its bricks running are added as they are; the others once the user accepts them
    expect(await add(client, { kind: 'folder', folder: handle('Newer') })).toMatchObject({ namespace: 'newer' });
    expect(await errorOf(add(client, { kind: 'folder', folder: handle('Ahead') }))).toMatchObject({ code: Code.INVALID_ARGUMENT, message: expect.stringContaining('seaborn') });
    expect(await add(client, { kind: 'folder', folder: handle('Ahead'), acceptDifferences: true })).toMatchObject({ namespace: 'ahead' });
    expect(await client.unary(SOURCES_ENVIRONMENT, {})).toMatchObject({
      pinned: 'py-2026.10', update: 'py-2026.11', needs: [{ kind: 'library', name: 'ahead', source: 'ahead', release: 'py-2026.12' }],
    });
    // And a preview refuses what an add would, but for the environment
    expect(await errorOf(client.unary(SOURCES_PREVIEW, { kind: 'folder', folder: handle('Newer'), name: 'newer' }))).toMatchObject({ code: Code.INVALID_ARGUMENT });
    expect(await errorOf(client.unary(SOURCES_PREVIEW, { kind: 'folder', folder: handle('Gone') }))).toMatchObject({ code: Code.NOT_FOUND });
  });

  it("are previewed with what their R libraries require beside the app's R, and added with a package off its R environment once the user accepts it", async () => {
    const w = world();
    const at = (operator: '>=' | '<', version: string) => ({ operator, version });
    w.folders.place('Survival', {
      library: 'survival_fx',
      rLibraries: [{ path: 'r/DESCRIPTION', name: 'rsurv', requires: [{ name: 'R', version: at('>=', '4.4') }, { name: 'stats' }, { name: 'survival', version: at('>=', '3.0') }, { name: 'MASS' }] }],
    });
    w.folders.place('Plots', {
      library: 'plots',
      rLibraries: [
        { path: 'r/rfits/DESCRIPTION', name: 'rfits', requires: [{ name: 'lattice', version: at('<', '0.20') }] },
        { path: 'r/rplots/DESCRIPTION', name: 'rplots', requires: [{ name: 'R', version: at('>=', '4.7') }, { name: 'ggplot2' }, { name: 'dplyr', version: at('>=', '1.1') }, { name: 'nlme', version: at('>=', '9.0') }] },
      ],
    });
    const preview = (name: string) => w.client.unary(SOURCES_PREVIEW, { kind: 'folder', folder: handle(name) }) as Promise<SourcePreview>;

    // What webR's R has
    expect(await preview('Survival')).toMatchObject({ differences: [], blocked: false });
    expect(await preview('Plots')).toMatchObject({
      differences: [
        { kind: 'version', runtime: 'r', package: 'lattice', version: '< 0.20', workspace: '0.23-1' },
        { kind: 'not-allowed', runtime: 'r', library: 'rplots', package: 'dplyr' },
        { kind: 'not-allowed', runtime: 'r', library: 'rplots', package: 'ggplot2' },
        { kind: 'version', runtime: 'r', package: 'R', version: '>= 4.7', workspace: '4.6.0' },
        { kind: 'version', runtime: 'r', package: 'nlme', version: '>= 9.0', workspace: '3.1-171' },
      ],
      blocked: true,
    });
    expect(await add(w.client, { kind: 'folder', folder: handle('Survival') })).toMatchObject({ namespace: 'survival-fx' });
    expect(await errorOf(add(w.client, { kind: 'folder', folder: handle('Plots') }))).toMatchObject({
      code: Code.INVALID_ARGUMENT, message: "Plots's R library rplots's DESCRIPTION declares ggplot2, dplyr in Depends or Imports, which aren't in dagboard.ai's R environment",
    });
    expect(await add(w.client, { kind: 'folder', folder: handle('Plots'), acceptDifferences: true })).toMatchObject({ namespace: 'plots' });
  });

  it('change a local name, title and access, and are removed, leaving their files', async () => {
    const w = world();
    const rates = w.folders.place('Rates', { library: 'rates' });
    await saveBrick(rates, 'fx.convert', RATES_FX);
    w.repos.place('https://gitlab.com/acme/team/rates', { library: 'rates' });
    await add(w.client, { kind: 'folder', folder: handle('Rates'), access: 'read-only' });
    await add(w.client, { kind: 'git', repo: 'https://gitlab.com/acme/team/rates' });

    expect(await w.client.unary(SOURCES_UPDATE, { namespace: 'rates', name: 'fx', title: 'FX rates', access: 'read-write' }))
      .toMatchObject({ namespace: 'fx', title: 'FX rates', access: 'read-write', status: { writable: true } });
    expect(await w.client.unary('mq.faasd.FunctionService/GetFunction', { functionId: 'fx/fx.convert' })).toMatchObject({ code: RATES_FX });
    expect(await errorOf(w.client.unary(SOURCES_UPDATE, { namespace: 'gitlab.com/acme/team/rates', access: 'read-write' })))
      .toMatchObject({ code: Code.FAILED_PRECONDITION });
    expect(await errorOf(w.client.unary(SOURCES_UPDATE, { namespace: 'gitlab.com/acme/team/rates', name: 'rates' }))).toMatchObject({ code: Code.INVALID_ARGUMENT });
    expect(await errorOf(w.client.unary(SOURCES_UPDATE, { namespace: 'workspace', title: 'Mine' }))).toMatchObject({ code: Code.FAILED_PRECONDITION });
    expect(await errorOf(w.client.unary(SOURCES_UPDATE, { namespace: 'nowhere', title: 'Mine' }))).toMatchObject({ code: Code.NOT_FOUND });

    expect(await w.client.unary(SOURCES_REMOVE, { namespace: 'fx' })).toEqual({});
    expect((await list(w.client)).map(({ namespace }) => namespace)).toEqual(['workspace', 'gitlab.com/acme/team/rates']);
    expect(await rates.list(FUNCTION_INFO)).toHaveLength(1);
    expect(await errorOf(w.client.unary(SOURCES_REMOVE, { namespace: 'workspace' }))).toMatchObject({ code: Code.FAILED_PRECONDITION });
  });

  it("list the app's own libraries as built-in sources, at their release's tag, which can't be removed or changed", async () => {
    const versioned = (library: string, path: string, version: string) => ({ ...libraryBrick(library, path, BRICK), version });
    const { client } = world({ library: [versioned('examples', 'math.sqrt', '1.0.0'), versioned('brickutils', 'txt.upper', '1.0.0')] });
    expect(await client.unary(SOURCES_LIST, {})).toEqual({
      sources: [expect.objectContaining({ namespace: 'workspace' })], kinds: ['folder', 'git'],
      builtIn: [{ library: 'brickutils', version: '1.0.0', tag: 'library/v1.0.0' }, { library: 'examples', version: '1.0.0', tag: 'library/v1.0.0' }],
    });
    for (const [method, body] of [[SOURCES_REMOVE, { namespace: 'brickutils' }], [SOURCES_UPDATE, { namespace: 'examples', title: 'Mine' }], [SOURCES_USAGE, { namespace: 'examples' }]] as const) {
      const refused = await errorOf(client.unary(method, body));
      expect(refused, method).toMatchObject({
        code: Code.FAILED_PRECONDITION, message: `${body.namespace} is built into the app, which updates it with its releases: it can't be removed or changed`,
      });
      expect(infoOf(refused)).toMatchObject({ reason: BUILT_IN_SOURCE, domain: SOURCES_ERROR_DOMAIN, metadata: { source: body.namespace } });
    }

    // A calendar version's tag has no v, and a version that isn't the library's has no tag
    const older = world({ library: [versioned('examples', 'math.sqrt', '2026.10.1'), versioned('brickutils', 'txt.upper', '0.1.0')] });
    expect(((await older.client.unary(SOURCES_LIST, {})) as ListSourcesResponse).builtIn).toEqual([
      { library: 'brickutils', version: '0.1.0' }, { library: 'examples', version: '2026.10.1', tag: 'library/2026.10.1' },
    ]);
  });

  it("name a source's own dagboards, which leave with it, before it's removed, and none elsewhere uses a plain-file source's bricks", async () => {
    const w = world();
    await twoFolders(w);
    await put(w.client, 'rates', 'FX', dagboardUsing('rates/fx.convert'));
    await put(w.client, 'rates', 'Roots', dagboardUsing('_root.lib/examples/math.sqrt'));
    await put(w.client, '_private', 'Mine', dagboardUsing('_private/fx.convert'));
    expect(await w.client.unary(SOURCES_USAGE, { namespace: 'rates' })).toEqual({ namespace: 'rates', using: [], own: ['FX', 'Roots'] });
    expect(await w.client.unary(SOURCES_USAGE, { namespace: 'rates-2' })).toEqual({ namespace: 'rates-2', using: [], own: [] });
    expect(await errorOf(w.client.unary(SOURCES_USAGE, { namespace: 'workspace' }))).toMatchObject({ code: Code.FAILED_PRECONDITION });
    expect(await errorOf(w.client.unary(SOURCES_USAGE, { namespace: 'nowhere' }))).toMatchObject({ code: Code.NOT_FOUND });
    expect(await errorOf(w.client.unary(SOURCES_REMOVE, { namespace: 'rates', removePinned: 'yes' }))).toMatchObject({ code: Code.INVALID_ARGUMENT });

    // One the app can't read now has none it can name
    w.folders.places.get('Rates')!.gone = true;
    expect(await w.again().unary(SOURCES_USAGE, { namespace: 'rates' })).toEqual({ namespace: 'rates', using: [], own: [] });
  });

  it("are kept with the workspace, for the app's next start and its other tabs, and left out of its export", async () => {
    const w = world();
    w.folders.place('Rates', { library: 'rates' });
    const other = w.again();
    expect(await list(other)).toHaveLength(1);
    await add(w.client, { kind: 'folder', folder: handle('Rates') });
    await vi.waitFor(async () => expect((await list(other)).map(({ namespace }) => namespace)).toEqual(['workspace', 'rates']));
    expect((await list(w.again())).map(({ namespace }) => namespace)).toEqual(['workspace', 'rates']);
    const bundle = await w.client.unary('singleuser.Bundles/Export', {}) as Uint8Array;
    expect(decode(bundle)).not.toContain('workspace.sources');
  });

  it("reach the other tabs' windows as they change: the sources, and what's saved in them, or what their folders bring in", async () => {
    const w = world();
    const rates = w.folders.place('Rates', { library: 'rates' });
    const other = w.again();
    const here = hearChanges(w.client);
    const there = hearChanges(other);
    await vi.waitFor(() => expect([here, there]).toEqual([[{ bricks: [], dagboards: [], listening: true }], [{ bricks: [], dagboards: [], listening: true }]]));

    // Another tab adds a source
    await add(w.client, { kind: 'folder', folder: handle('Rates') });
    await vi.waitFor(() => expect(there.slice(1)).toEqual([{ bricks: [], dagboards: [], sources: true }]));
    expect(await list(other)).toHaveLength(2);

    // It saves a dagboard there, and the folder brings in a brick, which both tabs read
    await put(w.client, 'rates', 'FX', dagboardUsing('rates/fx.convert'));
    await saveBrick(rates, 'fx.convert', RATES_FX);
    await vi.waitFor(() => expect(there.slice(2).flatMap(({ dagboards = [] }) => dagboards)).toEqual(['rates/FX']));
    await vi.waitFor(() => expect(there.slice(2).flatMap(({ bricks }) => bricks)).toEqual(['rates/fx.convert']));
    await vi.waitFor(() => expect(here.slice(1).flatMap(({ bricks }) => bricks)).toEqual(['rates/fx.convert']));
    // The tab's own save isn't told to its window, which made it
    expect(here.slice(1).flatMap(({ dagboards = [] }) => dagboards)).toEqual([]);

    // And removes it
    await w.client.unary(SOURCES_REMOVE, { namespace: 'rates' });
    await vi.waitFor(() => expect(there.filter(({ sources }) => sources)).toHaveLength(2));
    expect(here.filter(({ sources }) => sources)).toHaveLength(0);
  });

  it("list one the app can't open now with why, and answer UNAVAILABLE for what's in it", async () => {
    const w = world();
    w.folders.place('Rates', { library: 'rates' });
    await add(w.client, { kind: 'folder', folder: handle('Rates') });
    w.folders.places.get('Rates')!.gone = true;
    const later = w.again();
    expect((await list(later))[1]).toMatchObject({ namespace: 'rates', access: 'read-write', status: { writable: false, error: 'Rates is gone' } });
    expect(await errorOf(get(later, 'rates', 'FX'))).toMatchObject({ code: Code.UNAVAILABLE, message: "The app can't read Rates now: Rates is gone" });
    expect(await errorOf(later.unary('mq.faasd.FunctionService/GetFunction', { functionId: 'rates/fx.convert' }))).toMatchObject({ code: Code.UNAVAILABLE });
    // The workspace's own still list
    expect(await later.unary('mq.faasd.FunctionService/ListFunctions', { query: '.*', queryIsRegex: true })).toEqual({ items: expect.any(Object) });
    // Once it's back, it opens again
    w.folders.places.get('Rates')!.gone = false;
    expect((await list(later))[1]).toMatchObject({ status: { writable: true } });
  });

  it("list a private repo the app reads only once the window gives the host's token with the token it asks for", async () => {
    const w = world();
    w.repos.place('https://github.com/Acme/Rates', { library: 'rates', commit: 'a'.repeat(40) });
    await add(w.client, { kind: 'git', repo: 'https://github.com/Acme/Rates' });
    const place = w.repos.places.get('https://github.com/Acme/Rates')!;
    place.refusal = new TokenNeeded({ host: 'github.com', path: 'Acme/Rates' }, 'github.com/Acme/Rates is a private repo: give your github.com token to read it');
    expect((await list(w.again()))[1]).toMatchObject({
      namespace: 'github.com/acme/rates',
      status: {
        writable: false, error: 'github.com/Acme/Rates is a private repo: give your github.com token to read it', askToken: { host: 'github.com', to: 'read' },
      },
    });
    delete place.refusal;
    expect((await list(w.again()))[1]?.status).not.toHaveProperty('askToken');
  });
});

describe("the sources' bricks", () => {
  it('are told apart by their namespaces, with the same module path, beside the workspace\'s and the libraries\'', async () => {
    const w = world();
    await twoFolders(w);
    const { items } = await w.client.unary('mq.faasd.FunctionService/ListFunctions', { query: '.*', queryIsRegex: true }) as { items: Record<string, unknown> };
    expect(Object.keys(items).sort()).toEqual(['_private/double', '_private/fx.convert', '_root.lib/examples/math.sqrt', 'rates-2/fx.convert', 'rates/fx.convert']);
    for (const [functionId, code] of [['rates/fx.convert', RATES_FX], ['rates-2/fx.convert', MODELS_FX], ['_private/fx.convert', OWN_FX], ['workspace/fx.convert', OWN_FX]]) {
      expect(await w.client.unary('mq.faasd.FunctionService/GetFunction', { functionId }), functionId).toMatchObject({ code });
    }
    // A namespace that's no source's is faasd-central's grammar, as before
    expect(await errorOf(w.client.unary('mq.faasd.FunctionService/GetFunction', { functionId: 'nowhere/fx.convert' }))).toMatchObject({ code: Code.INVALID_ARGUMENT });
  });

  it("run with their own source's data files", async () => {
    const w = world();
    await twoFolders(w);
    const ran = async (functionId: string) => {
      const response = await w.client.unary('mq.faasd.FunctionService/Compute', { functionId, inputs: vmJson({ x: v.float(1) }) });
      const request = w.host.requests.at(-1) as Extract<FakeHostRequest, { method: 'computeTmpFn' }>;
      return { response, files: request.files.map(({ path, bytes }) => [path, decode(bytes)]) };
    };
    expect(await ran('rates/fx.convert')).toMatchObject({ response: { functionId: 'rates/fx.convert', outputs: { items: [{ value: { scalar: { float: 1 } } }] } }, files: [['fx.csv', 'rate\n1.1\n']] });
    expect(await ran('rates-2/fx.convert')).toMatchObject({ files: [['fx.csv', 'rate\n2.2\n']] });
    expect(await ran('_private/fx.convert')).toMatchObject({ files: [['fx.csv', 'rate\n3.3\n']] });
    // So does an edit of one's code, unsaved
    await w.client.unary('mq.faasd.FunctionService/ComputeCode', { runtimeEnvId: PYODIDE, functionId: 'rates/fx.convert', code: RATES_FX, inputs: vmJson({ x: v.float(1) }) });
    const edit = w.host.requests.at(-1) as Extract<FakeHostRequest, { method: 'computeTmpFn' }>;
    expect([edit.request.functionName, edit.files.map(({ bytes }) => decode(bytes))]).toEqual(['fx.convert', ['rate\n1.1\n']]);
  });

  it('are saved and deleted in a read-write source, and refused in a read-only one', async () => {
    const w = world();
    const { rates } = await twoFolders(w);
    w.repos.place('https://github.com/acme/rates', { library: 'rates' });
    await add(w.client, { kind: 'git', repo: 'https://github.com/acme/rates' });

    await w.client.unary('mq.faasd.FunctionService/SaveTmpFunction', { functionCode: { functionId: 'rates/fx.double', code: DOUBLE, runtimeEnvId: PYODIDE } });
    expect((await rates.get(FUNCTION_INFO, 'fx.double')).object).toMatchObject({ code: DOUBLE });
    await w.client.unary('mq.faasd.FunctionService/DeleteTmpFunction', { functionId: 'rates/fx.double' });
    expect(await rates.list(FUNCTION_INFO)).toHaveLength(1);

    const refused = await errorOf(w.client.unary('mq.faasd.FunctionService/SaveTmpFunction', {
      functionCode: { functionId: 'github.com/acme/rates/fx.double', code: DOUBLE, runtimeEnvId: PYODIDE },
    }));
    expect(refused).toMatchObject({ code: Code.FAILED_PRECONDITION, message: 'acme/rates is read-only: save a copy to a source the app may write to' });
    expect(infoOf(refused)).toMatchObject({ reason: READ_ONLY_SOURCE, metadata: { source: 'github.com/acme/rates' } });
  });
});

describe("the sources' dagboards", () => {
  it("are read and saved in their source's bucket, naming its bricks <namespace>/<module.path>, as its files name them relatively", async () => {
    const w = world();
    const { rates } = await twoFolders(w);
    // As a folder's .dgb reads into its store: its relative reference is its own brick
    const file = '{"dagboard": {"dag": {"nodes": {"1": {"function": {"functionId": "fx.convert"}}, "2": {"function": {"functionId": "examples/math.sqrt"}}}}}, "format": "dgb/1", "title": "FX"}';
    const { dagboard } = readDgb(file, singleUserBrickIds(['examples'], 'rates'));
    await rates.save({ type: DAGBOARD, id: 'FX', object: { '@type': DAGBOARD, ...dagboard } as JsonObject });

    const listed = await w.client.unary('mq.object_store.SimpleObjectStore/ListObjects', { bucket: bucket('rates') }) as { items: { name: string; bucket: string }[] };
    expect(listed.items.map(({ name, bucket: b }) => [name, b])).toEqual([['FX', 'rates']]);
    expect(await w.client.unary('mq.object_store.SimpleObjectStore/ListObjects', { bucket: bucket('_private') })).toEqual({ items: [] });
    const read = await get(w.client, 'rates', 'FX');
    expect([read.bucket, functionIds(read.object)]).toEqual(['rates', ['rates/fx.convert', '_root.lib/examples/math.sqrt']]);

    await put(w.client, 'rates', 'FX', { ...read.object, tabs: [{ name: 'Rates' }] });
    expect(functionIds((await rates.get(DAGBOARD, 'FX')).object)).toEqual(['_private/fx.convert', '_root.lib/examples/math.sqrt']);
    // Its snapshot is the source's, as the dagboard is
    await put(w.client, 'rates', 'FX', { '@type': SNAPSHOT, results: [] }, SNAPSHOT);
    expect(await rates.list(SNAPSHOT)).toHaveLength(1);
    await w.client.unary('mq.object_store.SimpleObjectStore/DeleteObject', { bucket: bucket('rates'), ref: { objectId: 'FX' } });
    expect([await rates.list(DAGBOARD), await rates.list(SNAPSHOT)]).toEqual([[], []]);
  });

  it("refuse a dagboard that uses another source's bricks, naming them, and say to copy their code by hand", async () => {
    const w = world();
    await twoFolders(w);
    await w.store.delete(FUNCTION_INFO, 'fx.convert');
    const uses = dagboardUsing('rates/fx.convert', '_private/double', '_root.lib/examples/math.sqrt');
    const refused = await errorOf(put(w.client, '_private', 'Pricing', uses));
    expect(refused).toMatchObject({
      code: Code.FAILED_PRECONDITION,
      message: '"Pricing" uses a brick from another source: rates/fx.convert. A dagboard in Workspace uses its own bricks, the app\'s libraries\' and git '
        + "libraries', which it pins: open the brick's code to copy it by hand, or work in that source",
    });
    expect(infoOf(refused)).toMatchObject({ reason: CROSS_SOURCE, domain: SOURCES_ERROR_DOMAIN, metadata: { source: 'workspace', bricks: 'rates/fx.convert' } });
    expect(await errorOf(put(w.client, 'rates', 'Pricing', uses))).toMatchObject({ code: Code.FAILED_PRECONDITION, message: expect.stringContaining('_private/double') });
    expect(await w.store.list(DAGBOARD)).toEqual([]);
    // With its own bricks only
    await put(w.client, '_private', 'Pricing', dagboardUsing('workspace/double', '_root.lib/examples/math.sqrt'));
    expect(functionIds((await w.store.get(DAGBOARD, 'Pricing')).object)).toEqual(['_private/double', '_root.lib/examples/math.sqrt']);
  });

  it('copy no brick between sources: CopyBricks is gone', async () => {
    const w = world();
    await twoFolders(w);
    expect(await errorOf(w.client.unary('singleuser.Sources/CopyBricks', { to: 'workspace', bricks: ['rates/fx.convert'] }))).toMatchObject({ code: Code.UNIMPLEMENTED });
    expect((await w.store.get(FUNCTION_INFO, 'fx.convert')).object).toMatchObject({ code: OWN_FX });
  });

  it("are listed with every bucket's, each in its source's bucket, after the workspace's", async () => {
    const w = world();
    const { rates } = await twoFolders(w);
    await rates.save({ type: DAGBOARD, id: 'FX', object: dagboardUsing('_private/fx.convert') });
    await w.store.save({ type: DAGBOARD, id: 'Mine', object: dagboardUsing('_private/double') });
    const listed = async (name: string) => ((await w.client.unary('mq.object_store.SimpleObjectStore/ListObjects', { bucket: bucket(name) })) as {
      items: { name: string; bucket: string }[];
    }).items.map(({ name: id, bucket: named }) => `${named}/${id}`);

    expect(await listed('*')).toEqual(['_private/Mine', 'rates/FX']);
    expect(await listed('rates')).toEqual(['rates/FX']);
    expect(await listed('_private')).toEqual(['_private/Mine']);
  });

  it("of a bucket no source has, such as a removed source's or a mistyped one, are refused, and never reach the workspace's of that name", async () => {
    const w = world();
    const { rates } = await twoFolders(w);
    await rates.save({ type: DAGBOARD, id: 'FX', object: { ...dagboardUsing('_private/fx.convert'), tabs: [{ name: 'theirs' }] } as JsonObject });
    await w.store.save({ type: DAGBOARD, id: 'FX', object: { ...dagboardUsing('_private/double'), tabs: [{ name: 'mine' }] } as JsonObject });
    const tabsOfMine = async () => ((await w.store.get(DAGBOARD, 'FX')).object as { tabs: { name: string }[] }).tabs.map(({ name }) => name);
    const ref = (name: string) => ({ bucket: bucket(name), ref: { objectId: 'FX' } });
    const refusedAll = async (name: string) => {
      for (const call of [
        get(w.client, name, 'FX'),
        w.client.unary('mq.object_store.SimpleObjectStore/GetMetadata', ref(name)),
        put(w.client, name, 'FX', { ...dagboardUsing('_private/double'), tabs: [{ name: 'typo' }] } as JsonObject),
        w.client.unary('mq.object_store.SimpleObjectStore/DeleteObject', ref(name)),
        w.client.unary('mq.object_store.SimpleObjectStore/ListObjects', { bucket: bucket(name) }),
      ]) {
        const refused = await errorOf(call);
        expect(refused).toMatchObject({ code: Code.NOT_FOUND, message: `No source is called ${name}` });
        expect(infoOf(refused)).toEqual({ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: UNKNOWN_SOURCE, domain: SOURCES_ERROR_DOMAIN, metadata: { source: name } });
      }
    };

    await refusedAll('nowhere');
    expect(await tabsOfMine()).toEqual(['mine']);
    await w.client.unary(SOURCES_REMOVE, { namespace: 'rates' });
    await refusedAll('rates');
    expect(await tabsOfMine()).toEqual(['mine']);
    // The workspace's own buckets still reach it, and another org's, such as mq-init's fixtures name
    expect((await get(w.client, '_private', 'FX')).object).toMatchObject({ tabs: [{ name: 'mine' }] });
    expect((await get(w.client, 'workspace', 'FX')).object).toMatchObject({ tabs: [{ name: 'mine' }] });
    const other = await w.client.unary('mq.object_store.SimpleObjectStore/GetObject', { objectRef: { bucket: { ...bucket('mq'), org: 'test' }, ref: { objectId: 'FX' } } });
    expect(other).toMatchObject({ bucket: 'mq', object: { tabs: [{ name: 'mine' }] } });
  });

  it("stay in a plain-file source when they use its own bricks, naming them, since a copy can't carry what a brick imports", async () => {
    const w = world();
    const { rates } = await twoFolders(w);
    await saveBrick(rates, 'fx.inverse', DOUBLE);
    await rates.save({ type: DAGBOARD, id: 'FX', object: dagboardUsing('_private/fx.convert', '_private/fx.inverse', '_root.lib/examples/math.sqrt') });
    for (const move of [false, true]) {
      for (const dryRun of [true, false]) {
        expect(await errorOf(w.client.unary(SOURCES_COPY_DAGBOARD, { from: 'rates', id: 'FX', to: 'workspace', move, dryRun }))).toMatchObject({
          code: Code.FAILED_PRECONDITION,
          message: '"FX" uses Rates\'s own bricks, rates/fx.convert, rates/fx.inverse, so it stays there: a copy of a brick can\'t carry what its code imports. '
            + "Open a brick's code to copy it by hand",
        });
      }
    }
    expect([await w.store.list(DAGBOARD), (await rates.list(DAGBOARD)).map(({ id }) => id)]).toEqual([[], ['FX']]);
    expect((await w.store.get(FUNCTION_INFO, 'fx.convert')).object).toMatchObject({ code: OWN_FX });
    expect((await w.store.list(FUNCTION_INFO)).map(({ id }) => id)).toEqual(['double', 'fx.convert']);
  });

  it("move to another source with the data files they name and their snapshot when they use only the app's libraries' bricks", async () => {
    const w = world();
    const { rates } = await twoFolders(w);
    await rates.write({ data: [{ path: 'curve.csv', bytes: encode('t,r\n1,0.1\n') }] });
    await rates.save({ type: DAGBOARD, id: 'Curve', object: sqrtOf('data/curve.csv') });
    await rates.save({ type: SNAPSHOT, id: 'Curve', object: { '@type': SNAPSHOT, results: [] } });
    const move = { from: 'rates', id: 'Curve', to: 'workspace', move: true };

    const plan = await w.client.unary(SOURCES_COPY_DAGBOARD, { ...move, dryRun: true }) as CopyDagboardResponse;
    expect(plan).toEqual({ id: 'Curve', pinned: [], data: [{ path: 'curve.csv', state: 'copy' }] });
    expect(await w.store.list(DAGBOARD)).toEqual([]);
    expect(await w.client.unary(SOURCES_COPY_DAGBOARD, move)).toEqual(plan);
    expect(functionIds((await w.store.get(DAGBOARD, 'Curve')).object)).toEqual(['_root.lib/examples/math.sqrt']);
    expect(decode(await w.store.dataFile('curve.csv'))).toBe('t,r\n1,0.1\n');
    expect(await w.store.list(SNAPSHOT)).toHaveLength(1);
    // No brick went with it
    expect((await w.store.list(FUNCTION_INFO)).map(({ id }) => id)).toEqual(['double', 'fx.convert']);
    expect(await rates.list(DAGBOARD)).toEqual([]);

    // Back, as a copy, and not twice, nor where it is, nor one that isn't there
    await w.client.unary(SOURCES_COPY_DAGBOARD, { from: 'workspace', id: 'Curve', to: 'rates' });
    expect(functionIds((await get(w.client, 'rates', 'Curve')).object)).toEqual(['_root.lib/examples/math.sqrt']);
    expect(await errorOf(w.client.unary(SOURCES_COPY_DAGBOARD, { from: 'workspace', id: 'Curve', to: 'rates' }))).toMatchObject({ code: Code.ALREADY_EXISTS });
    expect(await errorOf(w.client.unary(SOURCES_COPY_DAGBOARD, { from: 'rates', id: 'Curve', to: 'rates' }))).toMatchObject({ code: Code.INVALID_ARGUMENT });
    expect(await errorOf(w.client.unary(SOURCES_COPY_DAGBOARD, { from: 'rates', id: 'None', to: 'workspace' }))).toMatchObject({ code: Code.NOT_FOUND });
    // A data file the other source has with other bytes waits for a rename
    await rates.save({ type: DAGBOARD, id: 'Rates', object: sqrtOf('data/fx.csv') });
    expect(await errorOf(w.client.unary(SOURCES_COPY_DAGBOARD, { from: 'rates', id: 'Rates', to: 'workspace' }))).toMatchObject({
      code: Code.ALREADY_EXISTS, message: 'Workspace has data/fx.csv already, with other contents: rename one of them first',
    });
  });

  it("move to another source with the data file a value names as a brick reads it, with spaces at its ends or Windows' separator", async () => {
    const w = world();
    const { rates } = await twoFolders(w);
    await rates.write({ data: [{ path: 'curve.csv', bytes: encode('t,r\n1,0.1\n') }] });
    await rates.save({ type: DAGBOARD, id: 'Curve', object: sqrtOf(' data\\curve.csv ') });

    const plan = await w.client.unary(SOURCES_COPY_DAGBOARD, { from: 'rates', id: 'Curve', to: 'workspace', move: true }) as CopyDagboardResponse;
    expect(plan.data).toEqual([{ path: 'curve.csv', state: 'copy' }]);
    expect(decode(await w.store.dataFile('curve.csv'))).toBe('t,r\n1,0.1\n');
  });

  it('are read-only in a read-only source, which still keeps their snapshots', async () => {
    const w = world();
    const repo = w.repos.place('https://github.com/acme/rates', { library: 'rates' });
    await saveBrick(repo, 'fx.convert', RATES_FX);
    await repo.save({ type: DAGBOARD, id: 'FX', object: dagboardUsing('_private/fx.convert') });
    await add(w.client, { kind: 'git', repo: 'https://github.com/acme/rates' });
    const ns = 'github.com/acme/rates';

    const { object } = await get(w.client, ns, 'FX');
    expect(functionIds(object)).toEqual(['github.com/acme/rates/fx.convert']);
    for (const call of [
      put(w.client, ns, 'FX', object),
      w.client.unary('mq.object_store.SimpleObjectStore/DeleteObject', { bucket: bucket(ns), ref: { objectId: 'FX' } }),
      w.client.unary(SOURCES_COPY_DAGBOARD, { from: 'workspace', id: 'FX', to: ns }),
    ]) {
      expect(infoOf(await errorOf(call))).toMatchObject({ reason: READ_ONLY_SOURCE, metadata: { source: ns } });
    }
    await put(w.client, ns, 'FX', { '@type': SNAPSHOT, results: [] }, SNAPSHOT);
    expect(await repo.list(SNAPSHOT)).toHaveLength(1);
  });
});

describe("the AI's operations on the sources", () => {
  const operate = async (w: World, name: string, args: Record<string, unknown>) =>
    (await w.client.unary(RUN_OPERATION, { name, arguments: args })) as { output: string; isError: boolean };

  it("get, run and save a source's bricks and dagboards by the ids the app gives them", async () => {
    const w = world({ engines: new ScriptedEngine([]).factory() });
    const { rates } = await twoFolders(w);
    await rates.save({ type: DAGBOARD, id: 'FX', object: dagboardUsing('_private/fx.convert') });

    const got = await operate(w, 'get_dagboard', { resource_id: 'rates/FX' });
    expect(functionIds(JSON.parse(got.output))).toEqual(['rates/fx.convert']);
    expect(await operate(w, 'get_function', { function_id: 'rates/fx.convert' })).toMatchObject({ isError: false });
    const ran = await operate(w, 'call_function', { function_id: 'rates/fx.convert', inputs_json: JSON.stringify({ items: [{ name: 'x', value: { scalar: { float: 1 } } }] }) });
    expect(ran.isError).toBe(false);
    expect(JSON.parse(ran.output)).toMatchObject({ outputs: { items: [{ value: { scalar: { float: 1 } } }] } });

    expect(await operate(w, 'save_dagboard', { resource_id: 'rates/FX', dagboard_json: got.output })).toMatchObject({ isError: false });
    expect(functionIds((await get(w.client, 'rates', 'FX')).object)).toEqual(['rates/fx.convert']);
  });

  it("list and get a published source's dagboard, whose namespace has slashes", async () => {
    const w = world({ engines: new ScriptedEngine([]).factory() });
    const repo = w.repos.place('https://github.com/acme/rates', { library: 'rates' });
    await saveBrick(repo, 'fx.convert', RATES_FX);
    await repo.save({ type: DAGBOARD, id: 'FX', object: dagboardUsing('_private/fx.convert') });
    await add(w.client, { kind: 'git', repo: 'https://github.com/acme/rates' });

    expect(JSON.parse((await operate(w, 'list_dagboards', {})).output)).toEqual({ dagboards: ['github.com/acme/rates/FX'] });
    const got = await operate(w, 'get_dagboard', { resource_id: 'github.com/acme/rates/FX' });
    expect(got.isError).toBe(false);
    expect(functionIds(JSON.parse(got.output))).toEqual(['github.com/acme/rates/fx.convert']);
    expect(await operate(w, 'get_function', { function_id: 'github.com/acme/rates/fx.convert' })).toMatchObject({ isError: false });
  });
});

describe('an existing workspace', () => {
  it('is the workspace source: its bricks keep _private/<name>, which workspace/<name> names too, and its older files still read', async () => {
    const w = world();
    await w.client.unary('mq.faasd.FunctionService/SaveTmpFunction', { functionCode: { functionId: '_private/double', code: DOUBLE, runtimeEnvId: PYODIDE } });
    await put(w.client, '_private', 'Doubling', dagboardUsing('_private/double'));
    await w.store.save({ type: 'mq.settings.UserSettings', id: 'studio.settings', object: { '@type': 'mq.settings.UserSettings', siteAppearance: { styles: { workspaceLibrary: 'mine' } } } });

    expect(await list(w.client)).toMatchObject([{ namespace: 'workspace', kind: 'browser', library: 'mine' }]);
    expect(functionIds((await get(w.client, '_private', 'Doubling')).object)).toEqual(['_private/double']);
    expect(await w.client.unary('mq.faasd.FunctionService/GetFunction', { functionId: 'workspace/double' })).toMatchObject({ code: DOUBLE });
    expect(await w.client.unary('mq.faasd.FunctionService/Compute', { functionId: 'workspace/double', inputs: vmJson({ x: v.float(1) }) }))
      .toMatchObject({ functionId: 'workspace/double', outputs: { items: [{ value: { scalar: { float: 4 } } }] } });
    // A dagboard's file written before relative references, naming its bricks by the library
    const older = '{"dagboard": {"dag": {"nodes": {"1": {"function": {"functionId": "mine/double"}}}}}, "format": "dgb/1", "title": "Doubling"}';
    expect(functionIds(readDgb(older, singleUserBrickIds(['examples'], 'mine')).dagboard)).toEqual(['_private/double']);
  });

  it('kept in a folder too, says so, and when it last synced', async () => {
    class Kept extends MemoryDriver {
      async status(): Promise<DriverStatus> {
        return { location: 'folder', folder: 'Dagboards', access: 'prompt', lastSync: '2026-10-21T11:00:00.000Z', conflicts: 0, skipped: 0 };
      }
    }
    const browser = new ObjectStore({ driver: new Kept(new MemoryStorage()), persist: async () => false });
    const sources = new Sources({ browser, libraries: () => ['examples'] });
    closing.push(() => sources.close());
    expect(await sources.list()).toEqual([{
      namespace: 'workspace', kind: 'browser', title: 'Workspace', access: 'read-write', library: 'workspace', published: false, location: 'Dagboards',
      status: { writable: true, lastRead: '2026-10-21T11:00:00.000Z' },
    }]);
  });
});
