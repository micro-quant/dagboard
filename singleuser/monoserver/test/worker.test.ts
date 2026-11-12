// The worker entry, startMonoserver, with the window's end in the test: with no default sources,
// no library brick, and nothing read of the assets but their environment; its bundles, in the repo
// layout, and what it says of its pool. With default sources, on a fake GitHub, the bricks of the
// libraries they hold are those at the commit the workspace reads, described by the repo's file of
// them, every Python worker the window starts gets their packages with Start, on whatever release
// the workspace runs, and R's workers none, and every R worker gets their R libraries with Start,
// on the webR assets of whatever release the workspace runs, and Python's workers none; and none of
// their bricks where a repo can't be read.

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
  startMonoserver(scope as Scope, { assets: ASSETS, fetch, defaultSources: [], ...options });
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
  it('lists no library brick without default sources, and reads nothing of the assets but their environment, whose release a new workspace pins', async () => {
    const asked: string[] = [];
    const client = connect(fakeFetch({}, asked));
    await expect(client.unary(LIST, { query: '', queryIsRegex: false })).resolves.toEqual({ items: {} });
    await expect(client.unary('mq.dag.DagService/Validate', { nodes: {}, arcs: [] })).resolves.toEqual({ items: {} });
    expect(asked).toContain(`${ASSETS}environment.json`);
    expect(asked.filter((url) => url.includes('/libraries/'))).toEqual([]);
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
    const fetch = fakeFetch({ [`${ASSETS}environment.json`]: environment('py-2026.11'), [`${OLD}environment.json`]: environment('py-2026.10') }, asked);
    const ran: unknown[] = [];
    const rStarts: unknown[] = [];
    const client = connect(fetch, { '_root.lib/pyodide': () => fakeRuntime(ran), '_root.lib/r': () => fakeRuntime(rStarts) }, {
      defaultSources: [pin], releases: { 'py-2026.10': OLD, 'py-2026.11': ASSETS }, rAssets: 'https://app.test/webr/', git: github.git,
    });
    const listed = await client.unary(LIST, { query: '^shapes\\.', queryIsRegex: true }) as { items: Record<string, unknown> };
    expect(Object.keys(listed.items)).toEqual(['shapes/volume']);
    // The repo's file of it: the assets hold none
    expect(github.asked.map(({ url }) => url)).toContain(`https://raw.github.test/example/shapes/${SHAPES}/.dagboard/libraries/shapes.json`);
    expect(asked.filter((url) => url.includes('/libraries/'))).toEqual([]);
    const compute = () => client.unary('mq.faasd.FunctionService/Compute', {
      functionId: 'shapes/volume', inputs: vmJson({ w: v.float(1), h: v.float(2), d: v.float(3) }),
    });
    await expect(client.unary(SOURCES_APPLY_ENVIRONMENT, { release: 'py-2026.11' })).resolves.toMatchObject({ running: 'py-2026.11' });
    await expect(compute()).resolves.toMatchObject({ outputs: vmJson({ '': v.float(6) }) });
    // Its package, without its tests, which the worker imports
    const PACKAGE = ['shapes/__init__.py', 'shapes/volume.py'];
    expect(ran).toEqual([[START_RUNTIME_WORKER, ASSETS, PACKAGE], [WORKER_COMPUTE, 'shapes.volume']]);

    // The workspace pins an earlier release: its workers run the commit's package still
    await expect(client.unary(SOURCES_APPLY_ENVIRONMENT, { release: 'py-2026.10' })).resolves.toMatchObject({ running: 'py-2026.10' });
    ran.length = 0;
    await expect(compute()).resolves.toMatchObject({ outputs: vmJson({ '': v.float(6) }) });
    expect(ran).toEqual([[START_RUNTIME_WORKER, OLD, PACKAGE], [WORKER_COMPUTE, 'shapes.volume']]);
    expect(rStarts).toEqual([]);
  });

  it("gives every R worker the R libraries the default sources hold with Start, read at their commit, on the webR assets of the release the workspace runs", async () => {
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
    const fetch = fakeFetch({ [`${ASSETS}environment.json`]: environment('py-2026.11'), [`${OLD}environment.json`]: environment('py-2026.10') });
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
    // No Python worker started for an R brick
    expect(ran).toEqual([]);

    // The workspace pins an earlier release: its R workers attach the commit's library still
    await expect(client.unary(SOURCES_APPLY_ENVIRONMENT, { release: 'py-2026.10' })).resolves.toMatchObject({ running: 'py-2026.10' });
    rRan.length = 0;
    await expect(compute('rshapes/volume')).resolves.toMatchObject({ outputs: vmJson({ '': v.float(6) }) });
    expect(rRan).toEqual([[START_RUNTIME_WORKER, R_OLD, ['rshapes 9.9.9']], [WORKER_COMPUTE, 'rshapes.volume']]);
  });

  it("lists no brick of the libraries a default source holds when its repo can't be read, and says why in the console", async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const pin: DefaultSourcePin = { name: 'shapes', title: 'Shapes', repo: 'github.com/example/shapes', ref: 'v9.9.9', libraries: ['shapes'] };
    const client = connect(fakeFetch({}), {}, { defaultSources: [pin], git: fakeGitHub({}).git });
    await expect(client.unary(LIST, { query: '^shapes\\.', queryIsRegex: true })).resolves.toEqual({ items: {} });
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/^The app has no Logic Bricks of shapes: github\.com\/example\/shapes isn't public, or isn't there/));
  });

  it("writes its bundles in the single-user edition's repo layout, which names no build, so a folder's files don't change with each release", async () => {
    const exported = await connect(fakeFetch({})).unary(EXPORT_BUNDLE, {}) as Uint8Array;
    expect(peekRepo(unzip(exported))).toEqual({ formatVersion: 3, edition: 'single-user', build: '', backup: true });
  });

  it("describes its pool with the scope's mqState(), for a test to say where a brick stalled, and whether the window has connected", () => {
    const scope = new EventTarget() as unknown as Scope & { mqState?: () => string };
    startMonoserver(scope, { assets: ASSETS, fetch: fakeFetch({}), defaultSources: [] });
    expect(scope.mqState?.()).toMatch(/^no window is connected; the pool: 0 of \d+ workers; no call waiting$/);
    const { port1, port2 } = new MessageChannel();
    const spawner = new MessageChannel();
    (scope as unknown as EventTarget).dispatchEvent(new MessageEvent('message', { data: CONNECT, ports: [port2, spawner.port2] }));
    expect(scope.mqState?.()).toMatch(/^the pool: 0 of \d+ workers; no call waiting$/);
    [port1, port2, spawner.port1, spawner.port2].forEach((port) => port.close());
  });
});
