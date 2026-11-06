// Sandboxes, called over a MessageChannel as the app's backend-worker calls the router: a
// bundle from outside opens in a workspace of its own, that holds the bundle alone, whose
// dagboards compute on the sandbox's own hosts, and nothing of it reaches the user's workspace, nor
// anything of the user's workspace it, the outside widget packages it carries included.
// A call names its sandbox in its metadata, and a closed one is NOT_FOUND. A sandbox names the
// default sources' libraries' bricks as the workspace does.

import { fromJson, type JsonObject } from '@bufbuild/protobuf';
import { CLOSE_SANDBOX, EXPORT_BUNDLE, OPEN_SANDBOX, SANDBOX_METADATA, type OpenedSandbox } from '@microquant/contracts/bundles';
import { Client, Code, RpcError, serve } from '@microquant/contracts/rpc';
import type { DagResultsJson } from '@microquant/contracts/shared/dag';
import { DagboardSchema } from '@microquant/contracts/shared/dagboard';
import { ValueMapSchema } from '@microquant/contracts/shared/wire_types';
import { LIST_WIDGETS, writePackageFile, type ListWidgetsResponse } from '@microquant/contracts/widget-packages';
import type { WidgetPackage } from '@microquant/contracts/widgets';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { writeBundle } from '../src/bundles/format.ts';
import { createRouter, type Router, type RouterOptions } from '../src/router.ts';
import { ObjectStore } from '../src/store/index.ts';
import { InstalledWidgets } from '../src/widgets/index.ts';
import { brickMeta, fn, t, v, vmJson } from './engine/builders.ts';
import { FakeHost, libraryBrick, PYODIDE, type FakeRun } from './hosts/fake-host.ts';
import { MemoryDriver, MemoryStorage } from './store/memory-driver.ts';

const DAGBOARDS = { org: '_root', name: '_private', objectType: 'mq.dagboard.Dagboard' };
const FUNCTIONS = 'mq.faasd.FunctionService';
const DOUBLE = 'def handle(x: float) -> float:\n    return 2 * x\n';
const TRIPLE = 'def handle(x: float) -> float:\n    return 3 * x\n';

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

// Multiplies x, as its code says
const times = (factor: number): FakeRun => (inputs) => {
  const x = inputs?.items[0]?.value?.union;
  const value = x?.case === 'scalar' && x.value.union.case === 'float' ? x.value.union.value : NaN;
  return { union: { case: 'outputs', value: fromJson(ValueMapSchema, vmJson({ '': v.float(factor * value) })) } };
};

const host = () => new FakeHost({ code: { [DOUBLE]: times(2), [TRIPLE]: times(3) }, metadata: () => brickMeta({ x: t.float }, { '': t.float }) });

function storeOf(): ObjectStore {
  const store = new ObjectStore({ driver: new MemoryDriver(new MemoryStorage()), persist: async () => true });
  closing.push(store);
  return store;
}

// A dagboard that runs `_private/double` on 21
const DOUBLING = {
  '@type': 'mq.dagboard.Dagboard',
  dag: { nodes: { 1: fn('_private/double', { x: { type: t.float, fixture: v.float(21) } }, { '': t.float }) } },
  tabs: [{ name: 'Main' }],
};

const saveBrick = (client: Client, functionId: string, code: string) =>
  client.unary(`${FUNCTIONS}/SaveTmpFunction`, { functionCode: { functionId, code, runtimeEnvId: PYODIDE } });

const put = (client: Client, objectId: string, object: object, metadata: Record<string, string> = {}) =>
  client.unary('mq.object_store.SimpleObjectStore/PutObject', { bucket: DAGBOARDS, objectId, object }, { metadata });

const dagboardIds = async (client: Client, metadata: Record<string, string> = {}): Promise<string[]> => {
  const { items } = await client.unary('mq.object_store.SimpleObjectStore/ListObjects', { bucket: DAGBOARDS }, { metadata }) as { items: { name: string }[] };
  return items.map(({ name }) => name);
};

const codeOf = async (client: Client, functionId: string, metadata: Record<string, string> = {}) =>
  ((await client.unary(`${FUNCTIONS}/GetFunction`, { functionId }, { metadata })) as { code?: string } | null)?.code;

const computeDoubling = async (client: Client, metadata: Record<string, string>) => {
  const { results } = (await client.unary('mq.dag.DagService/Compute', { dag: DOUBLING.dag }, { metadata })) as DagResultsJson;
  return results?.map(({ id, results: values, error }) => [id, values?.items?.[0]?.value?.scalar?.float, error?.message]);
};

// Someone's bundle: their dagboard Doubling, with their brick _private/double, exported from their own workspace
async function theirBundle(): Promise<Uint8Array> {
  const theirs = connect(createRouter({ store: storeOf(), hosts: new Map([['_root.lib/pyodide', host()]]) }));
  await saveBrick(theirs, '_private/double', DOUBLE);
  await put(theirs, 'Doubling', DOUBLING);
  return (await theirs.unary(EXPORT_BUNDLE, { dagboards: ['Doubling'] })) as Uint8Array;
}

// The user's workspace, with a brick of their own under the same id and a dagboard of their own, and its sandboxes' hosts
async function mine(options: Omit<RouterOptions, 'store'> = {}) {
  const store = storeOf();
  const workspaceHost = host();
  const sandboxHosts: FakeHost[] = [];
  const closed = vi.fn();
  const client = connect(createRouter({
    store,
    hosts: new Map([['_root.lib/pyodide', workspaceHost]]),
    sandboxHosts: () => {
      const own = host();
      sandboxHosts.push(own);
      return { hosts: new Map([['_root.lib/pyodide', own]]), close: () => closed(sandboxHosts.indexOf(own)) };
    },
    ...options,
  }));
  await saveBrick(client, '_private/double', TRIPLE);
  await put(client, 'Mine', { '@type': 'mq.dagboard.Dagboard', tabs: [{ name: 'Main' }] });
  workspaceHost.requests.length = 0;
  return { store, client, workspaceHost, sandboxHosts, closed };
}

const open = async (client: Client, bundle: Uint8Array): Promise<Record<string, string>> => {
  const { sandbox } = (await client.unary(OPEN_SANDBOX, { bundle })) as OpenedSandbox;
  return { [SANDBOX_METADATA]: sandbox };
};

// An outside widget package, as its author packed it
const CANDLESTICK: WidgetPackage = {
  manifest: {
    manifestVersion: 1,
    name: '@acme/candlestick',
    version: '1.2.0',
    license: 'MIT',
    repository: 'https://github.com/acme/candlestick',
    script: 'widget.js',
    widget: {
      kind: 'visualization',
      subType: 'Candlestick',
      icon: 'tabler:chart-candle',
      inputs: [{ name: '', type: 'float', container: 'series' }],
      outputs: [],
      settings: [],
      layout: { col: 0, row: 0, w: 6, h: 4 },
    },
  },
  script: 'draw()',
};

const widgetNames = async (client: Client, metadata: Record<string, string> = {}): Promise<string[]> =>
  ((await client.unary(LIST_WIDGETS, {}, { metadata })) as ListWidgetsResponse).widgets.map(({ record }) => record.name);

describe('a sandbox', () => {
  it("holds the bundle alone, and computes its dagboard on hosts of its own, with the bundle's bricks", async () => {
    const { client, workspaceHost, sandboxHosts } = await mine();
    const inside = await open(client, await theirBundle());

    expect(inside[SANDBOX_METADATA]).toMatch(/^[0-9a-f-]{36}$/);
    expect(await dagboardIds(client, inside)).toEqual(['Doubling']);
    expect(await codeOf(client, '_private/double', inside)).toBe(DOUBLE);
    expect(await computeDoubling(client, inside)).toEqual([[1, 42, undefined]]);
    expect(sandboxHosts).toHaveLength(1);
    expect(sandboxHosts[0]!.requests.map(({ method }) => method)).toContain('computeTmpFn');
    expect(workspaceHost.requests).toEqual([]);
  });

  it("leaves the user's workspace as it was, and its own writes stay in it", async () => {
    const { store, client, workspaceHost } = await mine();
    const inside = await open(client, await theirBundle());
    await put(client, 'Scratch', { '@type': 'mq.dagboard.Dagboard', tabs: [{ name: 'Main' }] }, inside);
    await computeDoubling(client, inside);

    expect(await dagboardIds(client, inside)).toEqual(['Doubling', 'Scratch']);
    expect(await dagboardIds(client)).toEqual(['Mine']);
    expect(await codeOf(client, '_private/double')).toBe(TRIPLE);
    expect((await store.list('mq.dagboard.Dagboard')).map(({ id }) => id)).toEqual(['Mine']);
    // The user's own brick still runs as theirs, on the workspace's hosts
    expect(await computeDoubling(client, {})).toEqual([[1, 63, undefined]]);
    expect(workspaceHost.requests.map(({ method }) => method)).toEqual(['computeTmpFn']);
  });

  it('is NOT_FOUND once closed, and its hosts close with it', async () => {
    const { client, closed } = await mine();
    const inside = await open(client, await theirBundle());

    await expect(client.unary(CLOSE_SANDBOX, { sandbox: inside[SANDBOX_METADATA] })).resolves.toBeNull();

    expect(closed).toHaveBeenCalledWith(0);
    await expect(errorOf(dagboardIds(client, inside))).resolves.toMatchObject({ code: Code.NOT_FOUND });
    await expect(errorOf(client.stream('mq.dag.DagService/ComputeAsync', { dag: DOUBLING.dag }, { metadata: inside }).next()))
      .resolves.toMatchObject({ code: Code.NOT_FOUND });
    // Closing one that's closed is nothing
    await expect(client.unary(CLOSE_SANDBOX, { sandbox: inside[SANDBOX_METADATA] })).resolves.toBeNull();
    expect(await dagboardIds(client)).toEqual(['Mine']);
  });

  it('keeps two open at once, and closes the oldest as a third opens', async () => {
    const { client, closed } = await mine();
    const bundle = await theirBundle();
    const first = await open(client, bundle);
    const second = await open(client, bundle);
    expect(closed).not.toHaveBeenCalled();

    const third = await open(client, bundle);

    expect(closed).toHaveBeenCalledExactlyOnceWith(0);
    await expect(errorOf(dagboardIds(client, first))).resolves.toMatchObject({ code: Code.NOT_FOUND });
    expect(await dagboardIds(client, second)).toEqual(['Doubling']);
    expect(await dagboardIds(client, third)).toEqual(['Doubling']);
  });

  it("refuses a bundle the import refuses, and closes the hosts it opened for it", async () => {
    const { client, closed } = await mine();
    await expect(errorOf(client.unary(OPEN_SANDBOX, { bundle: new Uint8Array([1, 2, 3]) }))).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
    expect(closed).toHaveBeenCalledWith(0);
    await expect(errorOf(client.unary(OPEN_SANDBOX, {}))).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
    await expect(errorOf(client.unary(CLOSE_SANDBOX, {}))).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
  });

  it("installs the outside widget packages the bundle carries in its own workspace alone", async () => {
    const store = storeOf();
    const theirs = connect(createRouter({ store }));
    await new InstalledWidgets({ store }).install(await writePackageFile(CANDLESTICK), 'registry.npmjs.org/@acme/candlestick');
    await put(theirs, 'Prices', { '@type': 'mq.dagboard.Dagboard', tabs: [{ name: 'Main' }] });
    const bundle = (await theirs.unary(EXPORT_BUNDLE, {})) as Uint8Array;
    const { client } = await mine();

    const inside = await open(client, bundle);

    expect(await widgetNames(client, inside)).toEqual(['@acme/candlestick']);
    expect(await widgetNames(client)).toEqual([]);
  });

  it("opens no sandbox of its own", async () => {
    const { client } = await mine();
    const bundle = await theirBundle();
    const inside = await open(client, bundle);
    await expect(errorOf(client.unary(OPEN_SANDBOX, { bundle }, { metadata: inside }))).resolves.toMatchObject({ code: Code.UNIMPLEMENTED });
  });

  it("shares the workspace's hosts when the router has no sandbox hosts of its own", async () => {
    const workspaceHost = host();
    const client = connect(createRouter({ store: storeOf(), hosts: new Map([['_root.lib/pyodide', workspaceHost]]) }));
    const inside = await open(client, await theirBundle());
    expect(await computeDoubling(client, inside)).toEqual([[1, 42, undefined]]);
    expect(workspaceHost.requests.map(({ method }) => method)).toContain('computeTmpFn');
  });

  it("names the default sources' libraries' bricks as the workspace does, by their short ids", async () => {
    const sqrt = libraryBrick('examples', 'math.sqrt', brickMeta({ x: t.float }, { '': t.float }));
    const pin = { name: 'examples', title: 'Samples', repo: 'github.com/example/samples', ref: 'library/v1.0.0', sha256: '0'.repeat(64), url: 'https://app.example/samples.zip', libraries: ['examples'] };
    const { client } = await mine({ library: [sqrt], defaultSources: [pin], defaultSourcesFetch: async () => new Response(null, { status: 404 }) });
    const dagboard = fromJson(DagboardSchema, { dag: { nodes: { 1: fn('_root.lib/examples/math.sqrt', { x: t.float }, { '': t.float }) } }, tabs: [{ name: 'Main' }] } as never);
    const inside = await open(client, writeBundle({ build: 'test', runtimes: [], dagboards: [{ id: 'Roots', dagboard, searchMetadata: null }], functions: [], data: [] }));
    const { object } = (await client.unary('mq.object_store.SimpleObjectStore/GetObject', { objectRef: { bucket: DAGBOARDS, ref: { objectId: 'Roots' } } }, { metadata: inside })) as { object: JsonObject };
    expect((object as { dag: { nodes: Record<string, { function: { functionId: string } }> } }).dag.nodes[1]!.function.functionId).toBe('examples/math.sqrt');
    const { items } = (await client.unary(`${FUNCTIONS}/ListFunctions`, { query: '.*', queryIsRegex: true }, { metadata: inside })) as { items: object };
    expect(Object.keys(items)).toEqual(['examples/math.sqrt']);
  });
});
