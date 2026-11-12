// The worker entry, startMonoserver, with the window's end in the test: the router
// with the libraries' bricks from the assets, a library brick run in a worker the window starts
// for Pyodide's runtime, which gets Start with the assets first, a router with no library bricks
// when their files can't be read, its bundles, in the repo layout, what it says of its
// pool, and R bricks on the webR assets of the environment release the workspace runs. With
// default sources, on a fake GitHub, the bricks of the libraries they hold are those at the commit
// the workspace reads, every Python worker gets their packages with Start, on whatever release the
// workspace runs, and R's workers none, and every R worker gets their R libraries with Start, on
// whatever release, and Python's workers none; and none of their bricks where a repo can't be read.

import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { IDBFactory } from 'fake-indexeddb';
import { create, fromBinary, fromJson, toBinary } from '@bufbuild/protobuf';
import { EXPORT_BUNDLE } from '@microquant/contracts/bundles';
import { SOURCES_APPLY_ENVIRONMENT, type DefaultSourcePin } from '@microquant/contracts/sources';
import { Client, CONNECT, serve, type Endpoint } from '@microquant/contracts/rpc';
import { START_RUNTIME_WORKER, startRuntimeWorkers, WORKER_COMPUTE, type StartRuntimeWorker, type WindowWorker } from '@microquant/contracts/runtime-worker';
import { ComputeWorkerRequestSchema, FunctionResponseSchema } from '@microquant/contracts/shared/faasd';
import { ValueMapSchema } from '@microquant/contracts/shared/wire_types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { unzip } from '../src/bundles/files.ts';
import { peekRepo } from '../src/bundles/repo.ts';
import type { Scope } from '../src/listen.ts';
import type { LibraryFile } from '../src/registry/index.ts';
import { startMonoserver } from '../src/worker.ts';
import { v, vmJson } from './engine/builders.ts';
import { fakeFetch } from './registry/fake-fetch.ts';
import { commitOf, fakeGitHub } from './sources/fake-github.ts';

const ASSETS = 'https://app.test/pyodide/';
const shapes = JSON.parse(readFileSync(new URL('./registry/shapes.json', import.meta.url), 'utf8')) as LibraryFile;
const LIBRARIES = { [`${ASSETS}libraries/index.json`]: ['shapes'], [`${ASSETS}libraries/shapes.json`]: shapes };
const SHAPES = commitOf('shapes v9.9.9');
const encode = (text: string) => new TextEncoder().encode(text);

const open: (() => void)[] = [];
// Each test's monoserver keeps its workspace, such as the release it pins, in a browser of its own
beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
});
afterEach(() => {
  open.splice(0).forEach((close) => close());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// A runtime worker in the window that answers Start and runs every library brick, giving 6,
// and records what it was asked: Start's assets, the paths of its packages where it has any, and
// the names and versions of its R libraries where it has any
function fakeRuntime(asked: unknown[]): WindowWorker {
  return {
    postMessage: (message, [port]) => {
      expect(message).toBe(CONNECT);
      open.push(serve(port as Endpoint, {
        unary: async (method, body) => {
          if (method === START_RUNTIME_WORKER) {
            const { assets, packages, rLibraries } = body as StartRuntimeWorker;
            asked.push([
              method, assets, ...(packages === undefined ? [] : [packages.map(({ path }) => path)]),
              ...(rLibraries === undefined ? [] : [rLibraries.map(({ name, version }) => `${name} ${version}`)]),
            ]);
            return {};
          }
          const request = fromBinary(ComputeWorkerRequestSchema, body as Uint8Array);
          asked.push([method, request.request?.functionId]);
          return toBinary(FunctionResponseSchema, create(FunctionResponseSchema, {
            functionId: request.request?.functionId, union: { case: 'outputs', value: fromJson(ValueMapSchema, vmJson({ '': v.float(6) })) },
          }));
        },
        stream: () => {
          throw new Error('no streams');
        },
      }));
    },
    terminate: () => {},
    addEventListener: () => {},
  };
}

// Starts the monoserver on a scope, connects to it as backend-worker's connectWorker does, and
// starts the runtime workers it asks for with `runtimes`
function connect(
  fetch: (url: string) => Promise<Response>, runtimes: Record<string, (options?: { assets?: string }) => WindowWorker> = {},
  options: Partial<Parameters<typeof startMonoserver>[1]> = {},
): Client {
  const scope = new EventTarget();
  startMonoserver(scope as Scope, { assets: ASSETS, fetch, ...options });
  const rpc = new MessageChannel();
  const spawner = new MessageChannel();
  scope.dispatchEvent(new MessageEvent('message', { data: CONNECT, ports: [rpc.port2, spawner.port2] }));
  const stop = startRuntimeWorkers(spawner.port1, runtimes);
  const client = new Client(rpc.port1);
  open.push(() => {
    client.close();
    stop();
    [rpc.port1, rpc.port2, spawner.port1, spawner.port2].forEach((port) => port.close());
  });
  return client;
}

const LIST = 'mq.faasd.FunctionService/ListFunctions';

describe('startMonoserver', () => {
  it("serves the libraries' bricks from the assets, which run in Pyodide's workers that the window starts", async () => {
    const asked: string[] = [];
    const ran: unknown[] = [];
    const client = connect(fakeFetch(LIBRARIES, asked), { '_root.lib/pyodide': () => fakeRuntime(ran) });
    const listed = await client.unary(LIST, { query: '^shapes\\.', queryIsRegex: true }) as { items: Record<string, { runtimeEnvId: unknown }> };
    // And the environment's, whose release a new workspace pins
    expect(asked.filter((url) => url.includes('/libraries/'))).toEqual([`${ASSETS}libraries/index.json`, `${ASSETS}libraries/shapes.json`]);
    expect(asked).toContain(`${ASSETS}environment.json`);
    expect(Object.keys(listed.items).sort()).toEqual(['_root.lib/shapes/flat.area', '_root.lib/shapes/volume']);
    expect(listed.items['_root.lib/shapes/volume'].runtimeEnvId).toEqual({ org: '_root', bucket: 'lib', name: 'pyodide' });

    const computed = await client.unary('mq.faasd.FunctionService/Compute', {
      functionId: '_root.lib/shapes/volume', inputs: vmJson({ w: v.float(1), h: v.float(2), d: v.float(3) }),
    });
    expect(computed).toMatchObject({ functionId: '_root.lib/shapes/volume', outputs: vmJson({ '': v.float(6) }) });
    expect(ran).toEqual([[START_RUNTIME_WORKER, ASSETS], [WORKER_COMPUTE, 'geo.volume']]);
  });

  it("runs R bricks on the webR assets of the environment release the workspace runs, and moves them with its pin", async () => {
    const [OLD, R_OLD, R_NOW] = ['https://app.test/pyodide/old/', 'https://app.test/webr/old/', 'https://app.test/webr/now/'];
    const environment = (release: string) => ({ release, base: [], packages: [], libraries: {}, never: [] });
    const files = {
      [`${ASSETS}libraries/index.json`]: ['rshapes'], [`${ASSETS}libraries/rshapes.json`]: { ...shapes, name: 'rshapes', language: 'r' },
      [`${ASSETS}environment.json`]: environment('py-2026.11'), [`${OLD}environment.json`]: environment('py-2026.10'),
    };
    const spawned: (string | undefined)[] = [];
    const ran: unknown[] = [];
    const client = connect(fakeFetch(files), {
      '_root.lib/r': (options) => {
        spawned.push(options?.assets);
        return fakeRuntime(ran);
      },
    }, {
      releases: { 'py-2026.10': OLD, 'py-2026.11': ASSETS }, rAssets: R_NOW, rReleases: { 'py-2026.10': R_OLD, 'py-2026.11': R_NOW },
    });
    const compute = () => client.unary('mq.faasd.FunctionService/Compute', {
      functionId: '_root.lib/rshapes/volume', inputs: vmJson({ w: v.float(1), h: v.float(2), d: v.float(3) }),
    });
    await expect(compute()).resolves.toMatchObject({ outputs: vmJson({ '': v.float(6) }) });
    expect(spawned).toEqual([R_NOW]);
    expect(ran[0]).toEqual([START_RUNTIME_WORKER, R_NOW]);

    // The workspace pins the earlier release: its R bricks run on that release's webR assets
    await expect(client.unary(SOURCES_APPLY_ENVIRONMENT, { release: 'py-2026.10' })).resolves.toMatchObject({ pinned: 'py-2026.10', running: 'py-2026.10' });
    ran.length = 0;
    await expect(compute()).resolves.toMatchObject({ outputs: vmJson({ '': v.float(6) }) });
    expect(spawned).toEqual([R_NOW, R_OLD]);
    expect(ran).toEqual([[START_RUNTIME_WORKER, R_OLD], [WORKER_COMPUTE, 'geo.volume']]);
  });

  it("serves no library bricks when their files can't be read, and says why in the console", async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const client = connect(fakeFetch({}));
    await expect(client.unary(LIST, { query: '', queryIsRegex: false })).resolves.toEqual({ items: {} });
    expect(error).toHaveBeenCalledWith(`The monoserver has no library bricks: could not read ${ASSETS}libraries/index.json: 404 Not Found`);
    await expect(client.unary('mq.dag.DagService/Validate', { nodes: {}, arcs: [] })).resolves.toEqual({ items: {} });
  });

  it("lists the bricks of the libraries the default sources hold at the commit the workspace reads, and gives every Python worker their packages with Start, on the release the workspace runs", async () => {
    // The repo's shapes has only volume, at another version, and its package, shapes
    const own = { ...shapes, package: 'shapes', version: '9.9.9', bricks: shapes.bricks.filter(({ path }) => path === 'volume') };
    const github = fakeGitHub({
      'example/shapes': {
        commits: {
          [SHAPES]: {
            files: new Map([
              ['.dagboard/libraries/shapes.json', encode(JSON.stringify(own))], ['pyproject.toml', encode('[tool.bricks]\nname = "shapes"\n')],
              ['shapes/__init__.py', encode('')], ['shapes/volume.py', encode('def handle(w, h, d):\n    return w * h * d\n')], ['shapes/volume_test.py', encode('')],
            ]),
          },
        },
        tags: { 'v9.9.9': SHAPES },
      },
    });
    const pin: DefaultSourcePin = { name: 'shapes', title: 'Shapes', repo: 'github.com/example/shapes', ref: 'v9.9.9', libraries: ['shapes'] };
    const OLD = 'https://app.test/pyodide/old/';
    const environment = (release: string) => ({ release, base: [], packages: [], libraries: {}, never: [] });
    const asked: string[] = [];
    const fetch = fakeFetch({ ...LIBRARIES, [`${ASSETS}environment.json`]: environment('py-2026.11'), [`${OLD}environment.json`]: environment('py-2026.10') }, asked);
    const ran: unknown[] = [];
    const rStarts: unknown[] = [];
    const client = connect(fetch, { '_root.lib/pyodide': () => fakeRuntime(ran), '_root.lib/r': () => fakeRuntime(rStarts) }, {
      defaultSources: [pin], releases: { 'py-2026.10': OLD, 'py-2026.11': ASSETS }, rAssets: 'https://app.test/webr/', git: github.git,
    });
    const listed = await client.unary(LIST, { query: '^shapes\\.', queryIsRegex: true }) as { items: Record<string, unknown> };
    expect(Object.keys(listed.items)).toEqual(['shapes/volume']);
    // The repo's file of it, and not the assets'
    expect(github.asked.map(({ url }) => url)).toContain(`https://raw.github.test/example/shapes/${SHAPES}/.dagboard/libraries/shapes.json`);
    expect(asked).not.toContain(`${ASSETS}libraries/shapes.json`);
    const compute = () => client.unary('mq.faasd.FunctionService/Compute', {
      functionId: 'shapes/volume', inputs: vmJson({ w: v.float(1), h: v.float(2), d: v.float(3) }),
    });
    await expect(client.unary(SOURCES_APPLY_ENVIRONMENT, { release: 'py-2026.11' })).resolves.toMatchObject({ running: 'py-2026.11' });
    await expect(compute()).resolves.toMatchObject({ outputs: vmJson({ '': v.float(6) }) });
    // Its package, without its tests, which the worker imports in place of the assets' wheel
    const PACKAGE = ['shapes/__init__.py', 'shapes/volume.py'];
    expect(ran).toEqual([[START_RUNTIME_WORKER, ASSETS, PACKAGE], [WORKER_COMPUTE, 'shapes.volume']]);

    // The workspace pins an earlier release: its workers run the commit's package still
    await expect(client.unary(SOURCES_APPLY_ENVIRONMENT, { release: 'py-2026.10' })).resolves.toMatchObject({ running: 'py-2026.10' });
    ran.length = 0;
    await expect(compute()).resolves.toMatchObject({ outputs: vmJson({ '': v.float(6) }) });
    expect(ran).toEqual([[START_RUNTIME_WORKER, OLD, PACKAGE], [WORKER_COMPUTE, 'shapes.volume']]);
    expect(rStarts).toEqual([]);
  });

  it("gives every R worker the R libraries the default sources hold with Start, read at their commit, on the release the workspace runs", async () => {
    const [OLD, R_OLD, R_NOW] = ['https://app.test/pyodide/old/', 'https://app.test/webr/old/', 'https://app.test/webr/now/'];
    const VOLUME = "#' A box's volume\n#'\n#' Its width times its height times its depth.\n#' @param w numeric The width\n#' @param h numeric The height\n#' @param d numeric The depth\n#' @return numeric\nhandle <- function(w, h, d) cube(w, h, d)\n";
    const github = fakeGitHub({
      'example/rshapes': {
        commits: {
          [SHAPES]: {
            files: new Map([
              ['r/DESCRIPTION', encode('Package: rshapes\nVersion: 9.9.9\nImports: stats\n')], ['r/R/geo.R', encode('cube <- function(w, h, d) w * h * d\n')],
              ['r/inst/bricks/volume.R', encode(VOLUME)], ['r/tests/testthat/test-volume.R', encode('')],
            ]),
          },
        },
        tags: { 'v9.9.9': SHAPES },
      },
    });
    const pin: DefaultSourcePin = { name: 'rshapes', title: 'R shapes', repo: 'github.com/example/rshapes', ref: 'v9.9.9', libraries: ['rshapes'] };
    const environment = (release: string) => ({ release, base: [], packages: [], libraries: {}, never: [] });
    const fetch = fakeFetch({ ...LIBRARIES, [`${ASSETS}environment.json`]: environment('py-2026.11'), [`${OLD}environment.json`]: environment('py-2026.10') });
    const ran: unknown[] = [];
    const rRan: unknown[] = [];
    const client = connect(fetch, { '_root.lib/pyodide': () => fakeRuntime(ran), '_root.lib/r': () => fakeRuntime(rRan) }, {
      defaultSources: [pin], releases: { 'py-2026.10': OLD, 'py-2026.11': ASSETS }, rAssets: R_NOW, rReleases: { 'py-2026.10': R_OLD, 'py-2026.11': R_NOW }, git: github.git,
    });
    const compute = (functionId: string) => client.unary('mq.faasd.FunctionService/Compute', {
      functionId, inputs: vmJson({ w: v.float(1), h: v.float(2), d: v.float(3) }),
    });
    await expect(client.unary(SOURCES_APPLY_ENVIRONMENT, { release: 'py-2026.11' })).resolves.toMatchObject({ running: 'py-2026.11' });
    await expect(compute('rshapes/volume')).resolves.toMatchObject({ outputs: vmJson({ '': v.float(6) }) });
    expect(rRan).toEqual([[START_RUNTIME_WORKER, R_NOW, ['rshapes 9.9.9']], [WORKER_COMPUTE, 'rshapes.volume']]);
    // A Python worker gets no R library
    await expect(compute('_root.lib/shapes/volume')).resolves.toMatchObject({ outputs: vmJson({ '': v.float(6) }) });
    expect(ran).toEqual([[START_RUNTIME_WORKER, ASSETS], [WORKER_COMPUTE, 'geo.volume']]);

    // The workspace pins an earlier release: its R workers attach the commit's library still
    await expect(client.unary(SOURCES_APPLY_ENVIRONMENT, { release: 'py-2026.10' })).resolves.toMatchObject({ running: 'py-2026.10' });
    rRan.length = 0;
    await expect(compute('rshapes/volume')).resolves.toMatchObject({ outputs: vmJson({ '': v.float(6) }) });
    expect(rRan).toEqual([[START_RUNTIME_WORKER, R_OLD, ['rshapes 9.9.9']], [WORKER_COMPUTE, 'rshapes.volume']]);
  });

  it("lists no brick of the libraries a default source holds when its repo can't be read, and says why in the console", async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const pin: DefaultSourcePin = { name: 'shapes', title: 'Shapes', repo: 'github.com/example/shapes', ref: 'v9.9.9', libraries: ['shapes'] };
    const client = connect(fakeFetch(LIBRARIES), {}, { defaultSources: [pin], git: fakeGitHub({}).git });
    await expect(client.unary(LIST, { query: '^shapes\\.', queryIsRegex: true })).resolves.toEqual({ items: {} });
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/^The app has no Logic Bricks of shapes: github\.com\/example\/shapes isn't public, or isn't there/));
  });

  it("writes its bundles in the single-user edition's repo layout, which names no build, so a folder's files don't change with each release", async () => {
    const exported = await connect(fakeFetch(LIBRARIES)).unary(EXPORT_BUNDLE, {}) as Uint8Array;
    expect(peekRepo(unzip(exported))).toEqual({ formatVersion: 3, edition: 'single-user', build: '', backup: true });
  });

  it("describes its pool with the scope's mqState(), for a test to say where a brick stalled, and whether the window has connected", () => {
    const scope = new EventTarget() as unknown as Scope & { mqState?: () => string };
    startMonoserver(scope, { assets: ASSETS, fetch: fakeFetch(LIBRARIES) });
    expect(scope.mqState?.()).toMatch(/^no window is connected; the pool: 0 of \d+ workers; no call waiting$/);
    const { port1, port2 } = new MessageChannel();
    const spawner = new MessageChannel();
    (scope as unknown as EventTarget).dispatchEvent(new MessageEvent('message', { data: CONNECT, ports: [port2, spawner.port2] }));
    expect(scope.mqState?.()).toMatch(/^the pool: 0 of \d+ workers; no call waiting$/);
    [port1, port2, spawner.port1, spawner.port2].forEach((port) => port.close());
  });
});
