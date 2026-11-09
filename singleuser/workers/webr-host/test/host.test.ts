// The host's handler on a fake webR, which answers the bridge's calls as the R bridge would: Start
// first and once, the methods it serves and those it doesn't, a library brick's Compute, from the
// assets' libraries or from Start's in their place, the data files' paths, interrupts while a brick
// runs, and a webR that fails, which fails that call and the later ones UNAVAILABLE.
// test/webr.slow.test.ts runs the host on webR itself.

import { create, fromBinary, toBinary } from '@bufbuild/protobuf';
import { Code, RpcError } from '@microquant/contracts/rpc';
import {
  ANALYZE_CODE, PUT_DATA_FILES, SIGINT, START_RUNTIME_WORKER, WORKER_COMPUTE, WORKER_COMPUTE_TMP_FN, WORKER_VALIDATE_SYNTAX,
} from '@microquant/contracts/runtime-worker';
import {
  ComputeTmpFnRequestSchema, ComputeWorkerRequestSchema, ExtractTmpFnMetadataRequestSchema, FunctionResponseSchema,
} from '@microquant/contracts/shared/faasd';
import type { RData } from '@microquant/r-bridge';
import type { RLibrary } from '@microquant/r-bridge/library';
import { describe, expect, it, vi } from 'vitest';
import { needsAssetsLibraries, webrHost, type WebRSession } from '../src/host.ts';
import { R_LIBRARIES } from '../src/runtime.ts';
import { SHIM_NAME, USE_PACKAGES } from '../src/packages.ts';
import { QUIT_SHIM, QUIT_SHIM_NAME } from '../src/quit.ts';

const context = { metadata: {}, signal: new AbortController().signal };

/** A webR whose bridge answers each call with `answer`'s JSON, by the call's R code. */
function fakeWebR(answer: (code: string) => Promise<unknown> | unknown = () => ({ ok: {} })) {
  const evaluated: string[] = [];
  const envs: (Record<string, unknown> | undefined)[] = [];
  const written: string[] = [];
  const webR: WebRSession & { interrupted: number; closed: boolean } = {
    interrupted: 0,
    closed: false,
    interrupt() {
      this.interrupted++;
    },
    close() {
      this.closed = true;
    },
    FS: {
      writeFile: async (path: string) => {
        written.push(path);
      },
    },
    evalRString: async (code: string, options?: { env?: Record<string, RData | string | boolean> }) => {
      evaluated.push(code);
      envs.push(options?.env);
      if (!code.includes('.mq_bridge$interruptible')) {
        return code.includes('normalizePath(getwd())') ? '/home/web_user' : '';
      }
      return JSON.stringify(await answer(code));
    },
  };
  return { webR, evaluated, envs, written };
}

const tmpFn = (code = 'handle <- function() 1') =>
  toBinary(ComputeTmpFnRequestSchema, create(ComputeTmpFnRequestSchema, { code, functionName: 'brick' }));

const failure = (promise: Promise<unknown>) => promise.then(() => undefined, (err: unknown) => err as RpcError);

async function started(answer?: Parameters<typeof fakeWebR>[0], interrupt?: Uint8Array, libraries?: RLibrary[]) {
  const fake = fakeWebR(answer);
  const load = vi.fn(async () => ({ webR: fake.webR, bridge: '# the bridge', ...(libraries && { libraries }) }));
  const host = webrHost({ load, pollMilliseconds: 5 });
  await host.unary(START_RUNTIME_WORKER, { assets: 'https://app/webr/', ...(interrupt && { interrupt }) }, context);
  return { ...fake, host, load, call: (method: string, body: unknown) => host.unary(method, body, context) };
}

describe('the webR host', () => {
  it("answers nothing before Start, and Start once, which loads the bridge, sets R to UTC and shims library() for the assets' packages", async () => {
    const host = webrHost({ load: async () => ({ webR: fakeWebR().webR, bridge: '' }) });
    expect(await failure(host.unary(WORKER_COMPUTE_TMP_FN, tmpFn(), context))).toMatchObject({ code: Code.FAILED_PRECONDITION });

    const { evaluated, call, load } = await started();
    expect(load).toHaveBeenCalledWith({ assets: 'https://app/webr/' });
    expect(evaluated[0]).toContain('Sys.setenv(TZ = "UTC")');
    expect(evaluated[1]).toContain('.mq_bridge');
    expect(evaluated[2]).toContain(`attach(shims, name = "${SHIM_NAME}"`);
    expect(evaluated[2]).toContain('"survival" = "https://app/webr/packages/survival_3.8-12.tgz"');
    // quit() and q() fail the brick instead of ending R
    expect(evaluated[3]).toBe(QUIT_SHIM);
    expect(QUIT_SHIM).toContain(`attach(shims, name = "${QUIT_SHIM_NAME}"`);
    expect(await failure(call(START_RUNTIME_WORKER, { assets: 'https://app/webr/' }))).toMatchObject({ code: Code.FAILED_PRECONDITION });
  });

  it("serves a temporary brick's methods, and not the analyser's", async () => {
    const { call } = await started((code) => (code.includes('$compute(') ? { ok: { functionId: 'brick', outputs: { items: [] } } } : { ok: '' }));
    const response = fromBinary(FunctionResponseSchema, (await call(WORKER_COMPUTE_TMP_FN, tmpFn())) as Uint8Array);
    expect(response.union.case).toBe('outputs');
    const request = toBinary(ExtractTmpFnMetadataRequestSchema, create(ExtractTmpFnMetadataRequestSchema, { code: 'x' }));
    expect(await call(WORKER_VALIDATE_SYNTAX, request)).toEqual(new Uint8Array(0));
    expect(await failure(call(WORKER_COMPUTE, new Uint8Array(0)))).toMatchObject({ code: Code.NOT_FOUND });
    expect(await failure(call(ANALYZE_CODE, {}))).toMatchObject({ code: Code.UNIMPLEMENTED });
    expect(await failure(call(WORKER_COMPUTE_TMP_FN, {}))).toMatchObject({ code: Code.INVALID_ARGUMENT });
  });

  it("attaches R's libraries at Start, and computes a library brick on its code from them", async () => {
    const library: RLibrary = {
      name: 'rlib', version: '0.1.0', packages: ['stats', 'MASS'],
      sources: [{ path: 'R/helpers.R', text: 'twice <- function(x) 2 * x' }],
      bricks: [{ path: 'stats.double', code: '#\' @param x numeric\nhandle <- function(x = 1) twice(x)' }],
    };
    const { call, evaluated, envs } = await started((code) => (code.includes('$compute(') ? { ok: { outputs: { items: [] } } } : { ok: '' }), undefined, [library]);
    const attach = evaluated.findIndex((code) => code.includes('$attach_library('));
    expect(attach).toBeGreaterThan(evaluated.findIndex((code) => code.includes('assign(".mq_bridge"')));
    expect(envs[attach]).toMatchObject({ name: 'rlib', paths: { values: ['R/helpers.R'] }, sources: { values: ['twice <- function(x) 2 * x'] } });

    const compute = (functionId: string) => toBinary(ComputeWorkerRequestSchema, create(ComputeWorkerRequestSchema, {
      request: { functionId, inputs: { items: [{ name: 'x', value: { union: { case: 'scalar', value: { union: { case: 'float', value: 3 } } } } }] } },
      envVars: [{ name: 'A', value: 'b' }], withStdouterr: true,
    }));
    const response = fromBinary(FunctionResponseSchema, (await call(WORKER_COMPUTE, compute('rlib.stats.double'))) as Uint8Array);
    expect(response.union.case).toBe('outputs');
    expect(envs.at(-1)).toMatchObject({ code: library.bricks[0].code, name: 'rlib.stats.double', env_names: { values: ['A'] }, with_stdouterr: true });
    expect(await failure(call(WORKER_COMPUTE, compute('rlib.stats.half')))).toMatchObject({ code: Code.NOT_FOUND, message: "R's libraries have no brick rlib.stats.half" });
  });

  it("attaches Start's R libraries in place of the assets' of the same name, and keeps the assets' others", async () => {
    const lib = (name: string, version: string, brick: string): RLibrary => ({
      name, version, packages: [], sources: [{ path: 'R/a.R', text: `${name} <- "${version}"` }], bricks: [{ path: brick, code: `handle <- function() "${version}"` }],
    });
    const fake = fakeWebR((code) => (code.includes('$compute(') ? { ok: { outputs: { items: [] } } } : { ok: '' }));
    const load = vi.fn(async () => ({ webR: fake.webR, bridge: '# the bridge', libraries: [lib('rexamples', '1.0.0', 'old'), lib('rother', '1.0.0', 'kept')] }));
    const host = webrHost({ load, pollMilliseconds: 5 });
    const own = lib('rexamples', '2.0.0', 'new');
    await host.unary(START_RUNTIME_WORKER, { assets: 'https://app/webr/', rLibraries: [own] }, context);
    expect(load).toHaveBeenCalledWith({ assets: 'https://app/webr/', rLibraries: [own] });
    const attached = fake.evaluated.flatMap((code, i) => (code.includes('$attach_library(') ? [fake.envs[i]] : []));
    expect(attached).toMatchObject([{ name: 'rexamples', sources: { values: ['rexamples <- "2.0.0"'] } }, { name: 'rother' }]);
    const compute = (functionId: string) => toBinary(ComputeWorkerRequestSchema, create(ComputeWorkerRequestSchema, { request: { functionId } }));
    expect(fromBinary(FunctionResponseSchema, (await host.unary(WORKER_COMPUTE, compute('rexamples.new'), context)) as Uint8Array).union.case).toBe('outputs');
    expect(fake.envs.at(-1)).toMatchObject({ code: 'handle <- function() "2.0.0"' });
    expect(await failure(host.unary(WORKER_COMPUTE, compute('rexamples.old'), context))).toMatchObject({ code: Code.NOT_FOUND });
    await host.unary(WORKER_COMPUTE, compute('rother.kept'), context);
    expect(fake.envs.at(-1)).toMatchObject({ code: 'handle <- function() "1.0.0"' });
  });

  it("refuses Start's R libraries where they aren't R libraries, before webR loads", async () => {
    const load = vi.fn(async () => ({ webR: fakeWebR().webR, bridge: '' }));
    const host = webrHost({ load });
    for (const rLibraries of [{}, [{ name: 'rexamples' }], [{ name: 'r', version: '1', packages: [], sources: [{ path: 'R/a.R' }], bricks: [] }]]) {
      expect(await failure(host.unary(START_RUNTIME_WORKER, { assets: 'https://app/webr/', rLibraries }, context))).toMatchObject({ code: Code.INVALID_ARGUMENT });
    }
    expect(load).not.toHaveBeenCalled();
  });

  it("loads only the packages a library declares while its code runs, and any for a temporary brick", async () => {
    const library: RLibrary = {
      name: 'rlib', version: '0.1.0', packages: ['stats', 'MASS'], sources: [{ path: 'R/a.R', text: 'A <- 1' }], bricks: [{ path: 'fit', code: 'handle <- function() 1' }],
    };
    const { call, evaluated, envs } = await started((code) => (code.includes('$compute(') ? { ok: { outputs: { items: [] } } } : { ok: '' }), undefined, [library]);
    const uses = () => evaluated.flatMap((code, i) => (code === USE_PACKAGES ? [envs[i]] : []));
    const loadable = { type: 'character', names: null, values: ['MASS', 'Rcpp', 'RcppCCTZ', 'bit', 'bit64', 'lattice', 'nanotime', 'zoo'] };
    // The library's package code loads as the library's, and then the workspace's code runs
    expect(uses()).toEqual([{ library: 'rlib', allowed: loadable }, { library: '', allowed: { type: 'character', names: null, values: [] } }]);
    expect(evaluated.indexOf(USE_PACKAGES)).toBeLessThan(evaluated.findIndex((code) => code.includes('$attach_library(')));

    const compute = toBinary(ComputeWorkerRequestSchema, create(ComputeWorkerRequestSchema, { request: { functionId: 'rlib.fit' } }));
    await call(WORKER_COMPUTE, compute);
    expect(uses().at(-1)).toEqual({ library: 'rlib', allowed: loadable });
    expect(evaluated.at(-2)).toBe(USE_PACKAGES);
    // Once per change of whose code runs
    await call(WORKER_COMPUTE, compute);
    expect(uses()).toHaveLength(3);
    await call(WORKER_COMPUTE_TMP_FN, tmpFn());
    expect(uses()).toHaveLength(4);
    expect(uses().at(-1)).toMatchObject({ library: '' });
    await call(WORKER_COMPUTE_TMP_FN, tmpFn());
    expect(uses()).toHaveLength(4);
  });

  it("fails Start UNAVAILABLE where a library's code doesn't load", async () => {
    const fake = fakeWebR((code) => (code.includes('$attach_library(') ? { failure: { kind: 'import', message: "rlib's R/a.R failed to load: oops" } } : { ok: '' }));
    const library: RLibrary = { name: 'rlib', version: '1', packages: [], sources: [{ path: 'R/a.R', text: 'stop("oops")' }], bricks: [] };
    const host = webrHost({ load: async () => ({ webR: fake.webR, bridge: '', libraries: [library] }) });
    expect(await failure(host.unary(START_RUNTIME_WORKER, { assets: 'x/' }, context))).toMatchObject({
      code: Code.UNAVAILABLE, message: "webR failed while starting: rlib's R/a.R failed to load: oops",
    });
    expect(fake.webR.closed).toBe(true);
  });

  it("fails INTERNAL on the bridge's failures, a brick that doesn't load and code that doesn't parse", async () => {
    const { call } = await started((code) =>
      code.includes('$syntax(')
        ? { ok: 'SyntaxError at line 1, column 2: unexpected end of input' }
        : { failure: { kind: 'import', message: 'Error in handle: not a brick' } });
    expect(await failure(call(WORKER_COMPUTE_TMP_FN, tmpFn()))).toMatchObject({ code: Code.INTERNAL, message: 'Error in handle: not a brick' });
    const request = toBinary(ExtractTmpFnMetadataRequestSchema, create(ExtractTmpFnMetadataRequestSchema, { code: 'x' }));
    expect(await failure(call(WORKER_VALIDATE_SYNTAX, request))).toMatchObject({
      code: Code.INTERNAL, message: 'SyntaxError at line 1, column 2: unexpected end of input',
    });
  });

  it('writes data files under R\'s working directory, and refuses a path outside data/ before writing any', async () => {
    const { call, written, evaluated } = await started();
    await call(PUT_DATA_FILES, { files: [{ path: 'sales/orders.csv', data: new Uint8Array([1]) }], remove: ['old.csv'] });
    expect(written).toEqual(['/home/web_user/data/sales/orders.csv']);
    expect(evaluated.at(-1)).toContain('dir.create');
    for (const path of ['../x.csv', 'a//b.csv', './a.csv']) {
      expect(await failure(call(PUT_DATA_FILES, { files: [{ path, data: new Uint8Array([1]) }] }))).toMatchObject({ code: Code.INVALID_ARGUMENT });
    }
    expect(written).toHaveLength(1);
    expect(await failure(call(PUT_DATA_FILES, { files: [{ path: 'a.csv', data: 'text' }] }))).toMatchObject({ code: Code.INVALID_ARGUMENT });
  });

  it('interrupts R when the buffer says SIGINT while a brick runs, and clears the buffer after it', async () => {
    const interrupt = new Uint8Array(new SharedArrayBuffer(1));
    let stop: (() => void) | undefined;
    const { call, webR } = await started(
      (code) => (code.includes('$compute(') ? new Promise((resolve) => (stop = () => resolve({ failure: { kind: 'interrupted', message: 'interrupted' } }))) : { ok: '' }),
      interrupt,
    );
    const running = failure(call(WORKER_COMPUTE_TMP_FN, tmpFn()));
    await vi.waitFor(() => expect(stop).toBeDefined());
    Atomics.store(interrupt, 0, SIGINT);
    await vi.waitFor(() => expect(webR.interrupted).toBe(1));
    expect(Atomics.load(interrupt, 0)).toBe(0);
    stop!();
    expect(await running).toMatchObject({ code: Code.INTERNAL, message: 'interrupted' });
  });

  it('interrupts R once a call, however often the pool writes SIGINT again while it runs, and again in the next call', async () => {
    const interrupt = new Uint8Array(new SharedArrayBuffer(1));
    let stop: (() => void) | undefined;
    const { call, webR } = await started(
      (code) => (code.includes('$compute(') ? new Promise((resolve) => (stop = () => resolve({ failure: { kind: 'interrupted', message: 'interrupted' } }))) : { ok: '' }),
      interrupt,
    );
    for (const times of [1, 2]) {
      stop = undefined;
      const running = failure(call(WORKER_COMPUTE_TMP_FN, tmpFn()));
      await vi.waitFor(() => expect(stop).toBeDefined());
      // As the pool sends it, until the brick ends
      for (let i = 0; i < 3; i++) {
        Atomics.store(interrupt, 0, SIGINT);
        await vi.waitFor(() => expect(Atomics.load(interrupt, 0)).toBe(0));
      }
      expect(webR.interrupted).toBe(times);
      stop!();
      expect(await running).toMatchObject({ code: Code.INTERNAL, message: 'interrupted' });
    }
  });

  it('fails UNAVAILABLE once webR has failed, for that call and every later one, and where it fails to start', async () => {
    const { call } = await started(() => {
      throw new Error('the worker stopped');
    });
    expect(await failure(call(WORKER_COMPUTE_TMP_FN, tmpFn()))).toMatchObject({ code: Code.UNAVAILABLE, message: 'webR failed: the worker stopped' });
    expect(await failure(call(WORKER_COMPUTE_TMP_FN, tmpFn()))).toMatchObject({ code: Code.UNAVAILABLE, message: expect.stringContaining('before') });

    const host = webrHost({ load: () => Promise.reject(new Error('no R.wasm')) });
    expect(await failure(host.unary(START_RUNTIME_WORKER, { assets: 'x/' }, context))).toMatchObject({
      code: Code.UNAVAILABLE, message: 'webR failed while starting: no R.wasm',
    });
    expect(host.state()).toMatch(/^idle after singleuser.RuntimeWorker\/Start failed: webR failed while starting: no R.wasm for \d+ s$/);
  });
});

describe('needsAssetsLibraries', () => {
  const library = (name: string): RLibrary => ({ name, version: '1.0.0', packages: [], sources: [], bricks: [] });

  it("needs the assets' libraries unless Start's replace every one the assets hold", () => {
    const held = [{ name: 'rexamples' }, { name: 'rstats' }];
    expect(needsAssetsLibraries(undefined, held)).toBe(true);
    expect(needsAssetsLibraries([], held)).toBe(true);
    expect(needsAssetsLibraries([library('rexamples')], held)).toBe(true);
    expect(needsAssetsLibraries([library('rexamples'), library('other')], held)).toBe(true);
    expect(needsAssetsLibraries([library('rstats'), library('rexamples')], held)).toBe(false);
    expect(needsAssetsLibraries([], [])).toBe(false);
  });

  it("reads the assets' libraries as R_LIBRARIES names them", () => {
    expect(R_LIBRARIES.length).toBeGreaterThan(0);
    expect(needsAssetsLibraries()).toBe(true);
    expect(needsAssetsLibraries(R_LIBRARIES.map(({ name }) => library(name)))).toBe(false);
  });
});
