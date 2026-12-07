// The executor over the runtime hosts, and the router's Compute, DescribeCode, ComputeCode and
// ValidateSyntax on it, called over a MessageChannel as backend-worker calls them, with a fake
// host: what each host gets, the id the answer carries, errors as faasd-central answers them,
// cancellation, env vars, the data files a brick names and the hosts' worker limit.

import 'fake-indexeddb/auto';
import { createHash } from 'node:crypto';
import { IDBFactory } from 'fake-indexeddb';
import { create, fromJson, toJson } from '@bufbuild/protobuf';
import { Client, Code, RpcError, serve } from '@microquant/contracts/rpc';
import type { DagResultsJson } from '@microquant/contracts/shared/dag';
import {
  ComputeCodeRequestSchema, ComputeRequestSchema, ComputeTmpFnRequestSchema, ComputeWorkerRequestSchema, ExtractTmpFnMetadataRequestSchema, FunctionMetadataSchema, LogEntry_LogType,
  type ExtractTmpFnMetadataRequest,
} from '@microquant/contracts/shared/faasd';
import { EnvironmentVariableSchema, RuntimeEnvironmentIdSchema } from '@microquant/contracts/shared/runtime';
import { ValueMapSchema } from '@microquant/contracts/shared/wire_types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BrickExecutor, type BrickFile, type RuntimeHost } from '../../src/hosts/index.ts';
import { FunctionRegistry } from '../../src/registry/index.ts';
import { createRouter, type RouterOptions } from '../../src/router.ts';
import { ObjectStore } from '../../src/store/index.ts';
import { arc, brickMeta, fn, t, v, vmJson } from '../engine/builders.ts';
import { FakeHost, hang, libraryBrick, PYODIDE, type FakeHostOptions } from './fake-host.ts';

const COMPUTE = 'mq.faasd.FunctionService/Compute';
const VALIDATE = 'mq.faasd.FunctionService/ValidateSyntax';
const DESCRIBE_CODE = 'mq.faasd.FunctionService/DescribeCode';
const COMPUTE_CODE = 'mq.faasd.FunctionService/ComputeCode';
const DOUBLE = 'def handle(x: float) -> float:\n    return 2 * x\n';
// An edit of DOUBLE, which isn't saved
const TRIPLE = 'def handle(x: float) -> float:\n    return 3 * x\n';

const floats = (x: number) => fromJson(ValueMapSchema, vmJson({ '': v.float(x) }));
const floatOf = (inputs: { items: { value?: { union: { case?: string; value?: unknown } } }[] } | undefined): number => {
  const scalar = inputs?.items[0]?.value?.union;
  return scalar?.case === 'scalar' ? Number((scalar.value as { union: { value: unknown } }).union.value) : NaN;
};

// basics.one gives 1, and DOUBLE doubles x
const bricks = (options: FakeHostOptions = {}): FakeHostOptions => ({
  library: { 'basics.one': () => ({ union: { case: 'outputs', value: floats(1) } }) },
  code: { [DOUBLE]: (inputs) => ({ union: { case: 'outputs', value: floats(2 * floatOf(inputs)) }, logs: [{ message: 'doubled\n' }] }) },
  metadata: () => brickMeta({ x: t.float }, { '': t.float }),
  ...options,
});

let store: ObjectStore;
let ports: MessagePort[] = [];

beforeEach(() => {
  store = new ObjectStore({ indexedDB: new IDBFactory(), persist: async () => true });
});

afterEach(() => {
  ports.forEach((p) => p.close());
  ports = [];
  store.close();
});

// A client of a router over `host` for Pyodide's Python, with the basics library and _private/double saved
async function connect(host: RuntimeHost, options: RouterOptions = {}): Promise<Client> {
  const router = createRouter({
    store, hosts: new Map([['_root.lib/pyodide', host]]), library: [libraryBrick('basics', 'one', brickMeta({}, { '': t.float }))], ...options,
  });
  const { port1, port2 } = new MessageChannel();
  ports.push(port1, port2);
  serve(port2, router);
  const client = new Client(port1);
  await client.unary('mq.faasd.FunctionService/SaveTmpFunction', { functionCode: { functionId: '_private/double', code: DOUBLE, runtimeEnvId: PYODIDE } });
  return client;
}

const errorOf = (call: Promise<unknown>): Promise<RpcError> =>
  call.then(() => expect.unreachable('the call should have failed'), (e: unknown) => e as RpcError);

describe('FunctionService/Compute', () => {
  it("sends a library brick to its runtime's host as <package>.<module.path>, and a temporary one with its code, answering with the id asked", async () => {
    const host = new FakeHost(bricks());
    const client = await connect(host);

    await expect(client.unary(COMPUTE, { functionId: '_root.lib/basics/one', withStdouterr: true })).resolves.toEqual({
      functionId: '_root.lib/basics/one', logs: [], outputs: { items: [{ name: '', value: { scalar: { float: 1 } } }] },
    });
    const inputs = { items: [{ name: 'x', value: { scalar: { float: 21 } } }] };
    await expect(client.unary(COMPUTE, { functionId: '_private/double', inputs })).resolves.toEqual({
      functionId: '_private/double', logs: [{ message: 'doubled\n', timestamp: null, type: 'STDOUT' }], outputs: { items: [{ name: '', value: { scalar: { float: 42 } } }] },
    });

    const [, worker, tmp] = host.requests;
    if (worker.method !== 'compute' || tmp.method !== 'computeTmpFn') {
      expect.unreachable(`the host got ${worker.method} and ${tmp.method}`);
    }
    expect(toJson(ComputeWorkerRequestSchema, worker.request)).toEqual({ request: { functionId: 'basics.one', withStdouterr: true }, withStdouterr: true });
    expect(toJson(ComputeTmpFnRequestSchema, tmp.request)).toEqual({ code: DOUBLE, functionName: 'double', inputs });
  });

  it("runs a library brick named by its short id, `<library>/<module.path>`, as by its stored id, answering with the id asked", async () => {
    const host = new FakeHost(bricks());
    const client = await connect(host);

    await expect(client.unary(COMPUTE, { functionId: 'basics/one' })).resolves.toEqual({
      functionId: 'basics/one', logs: [], outputs: { items: [{ name: '', value: { scalar: { float: 1 } } }] },
    });
    const worker = host.requests.at(-1)!;
    if (worker.method !== 'compute') {
      expect.unreachable(`the host got ${worker.method}`);
    }
    expect(toJson(ComputeWorkerRequestSchema, worker.request)).toMatchObject({ request: { functionId: 'basics.one' } });
  });

  it("answers a brick's own error as OK, with its error and logs", async () => {
    const failing = { [DOUBLE]: () => ({ union: { case: 'error' as const, value: { code: 'ValueError', message: 'x is NaN' } }, logs: [{ message: 'oops\n' }] }) };
    const client = await connect(new FakeHost(bricks({ code: failing })));
    await expect(client.unary(COMPUTE, { functionId: '_private/double' })).resolves.toMatchObject({
      functionId: '_private/double', error: { code: 'ValueError', message: 'x is NaN' }, logs: [{ message: 'oops\n' }],
    });
  });

  it("answers NOT_FOUND for a brick that isn't there, INVALID_ARGUMENT for an id it can't read and a runtime with no host, naming it", async () => {
    const client = await connect(new FakeHost(bricks()), {
      library: [libraryBrick('basics', 'one', brickMeta({}, {})), libraryBrick('other', 'f', brickMeta({}, {}), { org: '_root', bucket: 'lib', name: 'r' })],
    });
    await expect(errorOf(client.unary(COMPUTE, { functionId: '_root.lib/basics/none' }))).resolves.toMatchObject({
      code: Code.NOT_FOUND, message: "`microquant/basics/none` isn't in this app's `microquant/basics` library, which is older than this dagboard.",
    });
    await expect(errorOf(client.unary(COMPUTE, { functionId: '_root.lib/gone/f' }))).resolves.toMatchObject({
      code: Code.NOT_FOUND, message: "`microquant/gone/f` is from the `microquant/gone` library, which this app doesn't have.",
    });
    await expect(errorOf(client.unary(COMPUTE, { functionId: '_private/none' }))).resolves.toMatchObject({
      code: Code.NOT_FOUND, message: 'could not retrieve FunctionInfo from store: No id `none`',
    });
    await expect(errorOf(client.unary(COMPUTE, { functionId: 'none' }))).resolves.toMatchObject({
      code: Code.INVALID_ARGUMENT, message: "field 'FunctionId' is not in the correct format",
    });
    await expect(errorOf(client.unary(COMPUTE, { functionId: '_root.lib/other/f' }))).resolves.toMatchObject({
      code: Code.INVALID_ARGUMENT, message: 'no runtime host runs _root.lib/r, the runtime of _root.lib/other/f',
    });
  });

  it("ends a missing library brick's message with how to get a newer library, when the router has a hint", async () => {
    const client = await connect(new FakeHost(bricks()), { missingBrickHint: 'Reload when the app offers a newer release.' });
    await expect(errorOf(client.unary(COMPUTE, { functionId: '_root.lib/basics/none' }))).resolves.toMatchObject({
      code: Code.NOT_FOUND, message: "`microquant/basics/none` isn't in this app's `microquant/basics` library, which is older than this dagboard. "
        + 'Reload when the app offers a newer release.',
    });
  });

  it("answers a library brick's failure in its host as INTERNAL, and keeps a temporary brick's code", async () => {
    const crashed: FakeHostOptions['code'] = {
      [DOUBLE]: () => {
        throw new RpcError(Code.UNAVAILABLE, 'the worker stopped');
      },
    };
    const client = await connect(new FakeHost(bricks({ library: {}, code: crashed })));
    await expect(errorOf(client.unary(COMPUTE, { functionId: '_root.lib/basics/one' }))).resolves.toMatchObject({
      code: Code.INTERNAL, message: 'could not compute function: Function basics.one not found',
    });
    await expect(errorOf(client.unary(COMPUTE, { functionId: '_private/double' }))).resolves.toMatchObject({
      code: Code.UNAVAILABLE, message: 'the worker stopped',
    });
  });

  it("aborts the brick's signal when the call is cancelled", async () => {
    const host = new FakeHost(bricks({ code: { [DOUBLE]: hang } }));
    const client = await connect(host);
    const controller = new AbortController();
    const call = client.unary(COMPUTE, { functionId: '_private/double' }, { signal: controller.signal });
    await expect.poll(() => host.signals.length).toBe(1);
    controller.abort(new Error('the user left'));
    await expect(call).rejects.toThrow('the user left');
    await expect.poll(() => host.signals[0].aborted).toBe(true);
    expect(host.signals[0].reason).toMatchObject({ code: Code.CANCELLED });
  });
});

describe('FunctionService/ValidateSyntax', () => {
  it('checks code in the runtime its id names, or in the runtime of the library it names, and answers the host\'s error as it is', async () => {
    const syntax = (code: string): void => {
      if (code.includes('"')) {
        throw new RpcError(Code.INTERNAL, 'SyntaxError at line 2, column 12: unterminated string literal (detected at line 2)');
      }
    };
    const host = new FakeHost(bricks({ syntax }));
    const client = await connect(host);
    await expect(client.unary(VALIDATE, { functionId: '_root.lib/pyodide/double', code: DOUBLE })).resolves.toEqual({});
    await expect(client.unary(VALIDATE, { functionId: '_root.lib/basics/double', code: DOUBLE })).resolves.toEqual({});
    await expect(errorOf(client.unary(VALIDATE, { functionId: '_root.lib/basics/f', code: 'def handle():\n    return "x\n' }))).resolves.toMatchObject({
      code: Code.INTERNAL, message: 'SyntaxError at line 2, column 12: unterminated string literal (detected at line 2)',
    });
    expect(host.requests.flatMap((r) => (r.method === 'validateSyntax' ? [r.request.functionId] : []))).toEqual([
      '_root.lib/pyodide/double', '_root.lib/basics/double', '_root.lib/basics/f',
    ]);
  });

  it("answers INVALID_ARGUMENT for a temporary brick's id or one it can't read, and NOT_FOUND for one that names neither a runtime nor a library", async () => {
    const host = new FakeHost(bricks());
    const client = await connect(host);
    for (const functionId of ['_private/f', 'test.shared/f']) {
      await expect(errorOf(client.unary(VALIDATE, { functionId, code: DOUBLE }))).resolves.toMatchObject({
        code: Code.INVALID_ARGUMENT, message: 'validation requires a pseudo-name that references a specific repository',
      });
    }
    for (const functionId of ['', 'test/examples/f', 'a.b/c/d/e']) {
      await expect(errorOf(client.unary(VALIDATE, { functionId, code: DOUBLE }))).resolves.toMatchObject({
        code: Code.INVALID_ARGUMENT, message: "field 'FunctionId' is not in the correct format",
      });
    }
    for (const functionId of ['test.shared/examples/f', '_root.lib/none/f']) {
      await expect(errorOf(client.unary(VALIDATE, { functionId, code: DOUBLE }))).resolves.toMatchObject({
        code: Code.NOT_FOUND, message: `${functionId.slice(0, functionId.lastIndexOf('/'))} is neither a runtime with a host nor a library`,
      });
    }
    expect(host.requests.filter(({ method }) => method === 'validateSyntax')).toEqual([]);
  });
});

describe("FunctionService/DescribeCode and ComputeCode, on code that isn't saved", () => {
  const triple = (options: FakeHostOptions = {}) => bricks({
    code: { [TRIPLE]: (inputs) => ({ union: { case: 'outputs', value: floats(3 * floatOf(inputs)) }, logs: [{ message: 'tripled\n' }] }) },
    ...options,
  });
  const inputs = { items: [{ name: 'x', value: { scalar: { float: 21 } } }] };

  it('read and run the code in the host of the runtime it names, answering with the id of the brick it edits, and store nothing', async () => {
    const host = new FakeHost(triple());
    const client = await connect(host);
    await expect(client.unary(DESCRIBE_CODE, { runtimeEnvId: PYODIDE, functionId: '_private/double', code: TRIPLE })).resolves.toMatchObject({
      inputs: [{ name: 'x', spec: { dataType: { scalar: 'FLOAT' } } }], outputs: [{ name: '', dataType: { scalar: 'FLOAT' } }], runtimeEnvId: PYODIDE,
    });
    await expect(client.unary(COMPUTE_CODE, { runtimeEnvId: PYODIDE, functionId: '_private/double', code: TRIPLE, inputs, withStdouterr: true })).resolves.toEqual({
      functionId: '_private/double', logs: [{ message: 'tripled\n', timestamp: null, type: 'STDOUT' }], outputs: { items: [{ name: '', value: { scalar: { float: 63 } } }] },
    });
    // A brick that was never saved has no id, and the host's logs call it untitled
    await expect(client.unary(COMPUTE_CODE, { runtimeEnvId: PYODIDE, code: TRIPLE, inputs })).resolves.toMatchObject({
      functionId: '', outputs: { items: [{ name: '', value: { scalar: { float: 63 } } }] },
    });

    // The connection's save read DOUBLE's metadata first
    const [, describe, run, untitled] = host.requests;
    expect(describe).toMatchObject({ method: 'extractTmpFnMetadata', request: { code: TRIPLE } });
    if (run.method !== 'computeTmpFn' || untitled.method !== 'computeTmpFn') {
      expect.unreachable(`the host got ${run.method} and ${untitled.method}`);
    }
    expect(toJson(ComputeTmpFnRequestSchema, run.request)).toEqual({ code: TRIPLE, functionName: 'double', inputs, withStdouterr: true });
    expect(toJson(ComputeTmpFnRequestSchema, untitled.request)).toEqual({ code: TRIPLE, functionName: 'untitled', inputs });
    // The saved brick keeps its code, and no other brick was saved
    await expect(client.unary('mq.faasd.FunctionService/GetFunction', { functionId: '_private/double' })).resolves.toMatchObject({ code: DOUBLE });
    const { items } = await client.unary('mq.faasd.FunctionService/ListFunctions', { org: '_root', query: '.*', queryIsRegex: true }) as { items: object };
    expect(Object.keys(items).sort()).toEqual(['_private/double', '_root.lib/basics/one']);
  });

  it("run an edit of a library brick in the runtime it names, its library's, under its module path", async () => {
    const host = new FakeHost(triple());
    const other = new FakeHost(triple());
    const R = { org: '_root', bucket: 'lib', name: 'r' };
    const client = await connect(host, { hosts: new Map([['_root.lib/pyodide', host], ['_root.lib/r', other]]) });
    await expect(client.unary(COMPUTE_CODE, { runtimeEnvId: PYODIDE, functionId: '_root.lib/basics/one', code: TRIPLE, inputs })).resolves.toMatchObject({
      functionId: '_root.lib/basics/one', outputs: { items: [{ name: '', value: { scalar: { float: 63 } } }] },
    });
    await expect(client.unary(DESCRIBE_CODE, { runtimeEnvId: R, functionId: '_root.lib/basics/one', code: TRIPLE })).resolves.toMatchObject({ runtimeEnvId: R });
    expect(host.requests.at(-1)).toMatchObject({ method: 'computeTmpFn', request: { code: TRIPLE, functionName: 'one' } });
    expect(other.requests).toMatchObject([{ method: 'extractTmpFnMetadata', request: { code: TRIPLE } }]);
  });

  it("answer a brick's own error as OK, the host's failure as it is, and INVALID_ARGUMENT for no runtime, one with no host or an id that isn't a brick's", async () => {
    const failing: FakeHostOptions['code'] = {
      [TRIPLE]: () => ({ union: { case: 'error', value: { code: 'ValueError', message: 'x is NaN' } }, logs: [{ message: 'oops\n' }] }),
      [DOUBLE]: () => {
        throw new RpcError(Code.UNAVAILABLE, 'the worker stopped');
      },
    };
    const client = await connect(new FakeHost(bricks({ code: failing })));
    await expect(client.unary(COMPUTE_CODE, { runtimeEnvId: PYODIDE, functionId: '_private/double', code: TRIPLE })).resolves.toMatchObject({
      functionId: '_private/double', error: { code: 'ValueError', message: 'x is NaN' }, logs: [{ message: 'oops\n' }],
    });
    await expect(errorOf(client.unary(COMPUTE_CODE, { runtimeEnvId: PYODIDE, code: DOUBLE }))).resolves.toMatchObject({
      code: Code.UNAVAILABLE, message: 'the worker stopped',
    });
    await expect(errorOf(client.unary(COMPUTE_CODE, { code: TRIPLE }))).resolves.toMatchObject({
      code: Code.INVALID_ARGUMENT, message: 'computing code needs its runtime_env_id',
    });
    for (const method of [COMPUTE_CODE, DESCRIBE_CODE]) {
      await expect(errorOf(client.unary(method, { runtimeEnvId: { org: '_root', bucket: 'lib', name: 'none' }, code: TRIPLE }))).resolves.toMatchObject({
        code: Code.INVALID_ARGUMENT, message: 'no runtime host runs _root.lib/none',
      });
    }
    await expect(errorOf(client.unary(COMPUTE_CODE, { runtimeEnvId: PYODIDE, functionId: 'none', code: TRIPLE }))).resolves.toMatchObject({
      code: Code.INVALID_ARGUMENT, message: "field 'FunctionId' is not in the correct format",
    });
  });

  it("abort the code's signal when the call is cancelled, and give it the data files it names", async () => {
    await store.write({ data: [{ path: 'prices.csv', bytes: new Uint8Array([7]) }, { path: 'other.csv', bytes: new Uint8Array([8]) }] });
    const reads = 'import pandas as pd\n\n\ndef handle() -> float:\n    return len(pd.read_csv("data/prices.csv"))\n';
    const host = new FakeHost(bricks({ code: { [reads]: hang } }));
    const client = await connect(host);
    const controller = new AbortController();
    const call = client.unary(COMPUTE_CODE, { runtimeEnvId: PYODIDE, code: reads }, { signal: controller.signal });
    await expect.poll(() => host.signals.length).toBe(1);
    expect(host.requests.at(-1)).toMatchObject({ method: 'computeTmpFn', files: [{ path: 'prices.csv', bytes: new Uint8Array([7]) }] });
    controller.abort(new Error('the user left'));
    await expect(call).rejects.toThrow('the user left');
    await expect.poll(() => host.signals[0].aborted).toBe(true);
    expect(host.signals[0].reason).toMatchObject({ code: Code.CANCELLED });
  });
});

describe('the executor', () => {
  const registry = (): FunctionRegistry => new FunctionRegistry({
    store, extractor: { extractMetadata: async () => create(FunctionMetadataSchema) }, library: [libraryBrick('basics', 'one', brickMeta({}, {}))],
  });

  it('gives every brick the plain env vars it was given, and refuses a secure one', async () => {
    const host = new FakeHost(bricks());
    const env = [create(EnvironmentVariableSchema, { name: 'REGION', value: 'eu' })];
    const executor = new BrickExecutor({ hosts: new Map([['_root.lib/pyodide', host]]), registry: registry(), env });
    await executor.run(create(ComputeRequestSchema, { functionId: '_root.lib/basics/one' }), new AbortController().signal);
    expect(host.requests[0]).toMatchObject({ method: 'compute', request: { envVars: [{ name: 'REGION', value: 'eu', secure: false }] } });
    expect(() => new BrickExecutor({ hosts: new Map(), registry: registry(), env: [create(EnvironmentVariableSchema, { name: 'TOKEN', value: 's3cr3t', secure: true })] }))
      .toThrow('the environment variable TOKEN is secure, and bricks get plain values only');
  });

  it('reads the env vars as each brick runs, where it was given how, and fails a brick when one is secure', async () => {
    const host = new FakeHost(bricks());
    let env = [create(EnvironmentVariableSchema, { name: 'REGION', value: 'eu' })];
    const executor = new BrickExecutor({ hosts: new Map([['_root.lib/pyodide', host]]), registry: registry(), env: async () => env });
    const run = () => executor.run(create(ComputeRequestSchema, { functionId: '_root.lib/basics/one' }), new AbortController().signal);
    await run();
    env = [create(EnvironmentVariableSchema, { name: 'REGION', value: 'us' })];
    await run();
    expect(host.requests.map((r) => r.method === 'compute' && r.request.envVars.map((v) => v.value))).toEqual([['eu'], ['us']]);
    env = [create(EnvironmentVariableSchema, { name: 'TOKEN', value: 's3cr3t', secure: true })];
    await expect(run()).rejects.toThrow('the environment variable TOKEN is secure, and bricks get plain values only');
    expect(host.requests).toHaveLength(2);
  });

  it('says first in the logs which secrets a brick declares that the user has not added', async () => {
    const host = new FakeHost(bricks());
    const metadata = brickMeta({}, {});
    metadata.secrets = ['API_KEY', 'REGION', 'OTHER_KEY'];
    const executor = new BrickExecutor({
      hosts: new Map([['_root.lib/pyodide', host]]),
      registry: new FunctionRegistry({ store, extractor: { extractMetadata: async () => create(FunctionMetadataSchema) }, library: [libraryBrick('basics', 'one', metadata)] }),
      env: async () => [create(EnvironmentVariableSchema, { name: 'REGION', value: 'eu' })],
    });
    const response = await executor.run(create(ComputeRequestSchema, { functionId: '_root.lib/basics/one' }), new AbortController().signal);
    expect(response.logs[0]).toMatchObject({
      type: LogEntry_LogType.STDERR,
      message: "This brick reads the secrets API_KEY, OTHER_KEY, which this browser doesn't have: add them in Settings, Environments, Secrets.\n",
    });
    const all = new BrickExecutor({ hosts: new Map([['_root.lib/pyodide', host]]), registry: registry(), env: [] });
    expect((await all.run(create(ComputeRequestSchema, { functionId: '_root.lib/basics/one' }), new AbortController().signal)).logs).toEqual([]);
  });

  it("gives an untrusted source's brick, which runs in its own hosts, none of the env vars", async () => {
    const own = new FakeHost(bricks());
    const shared = new FakeHost(bricks());
    const metadata = brickMeta({ x: t.float }, { '': t.float });
    metadata.runtimeEnvId = create(RuntimeEnvironmentIdSchema, PYODIDE);
    const executor = new BrickExecutor({
      hosts: new Map([['_root.lib/pyodide', shared]]),
      registry: {
        brick: async () => ({ kind: 'temporary', info: { code: DOUBLE, metadata } as never, hosts: new Map([['_root.lib/pyodide', own]]) }),
        sourceBrick: async () => ({ name: 'double', hosts: new Map([['_root.lib/pyodide', own]]) }) as never,
        libraryRuntime: () => undefined,
      },
      env: async () => [create(EnvironmentVariableSchema, { name: 'REGION', value: 'eu' })],
    });
    await executor.run(create(ComputeRequestSchema, { functionId: 'src.repo/double', inputs: floats(2) }), new AbortController().signal);
    await executor.runCode(create(ComputeCodeRequestSchema, { runtimeEnvId: PYODIDE, functionId: 'src.repo/double', code: DOUBLE, inputs: floats(2) }), new AbortController().signal);
    expect(own.requests.map((r) => r.method === 'computeTmpFn' && r.request.envVars)).toEqual([[], []]);
    expect(shared.requests).toEqual([]);
  });

  it("gives a brick the data files its code or its string inputs name, and a named folder's files, with their digests", async () => {
    await store.write({
      data: ['sales/Orders.csv', 'sales/Returns.csv', 'salesman.csv', 'prices.csv', 'other/x.csv', 'other/y.csv', "John's sales.csv"].map((path, i) => ({ path, bytes: new Uint8Array([i]) })),
    });
    const reads = [
      'import os', 'import pandas as pd', '', '', 'def handle(x: float) -> float:',
      '    prices = pd.read_csv("data/prices.csv")',
      "    sales = [pd.read_csv(f\"data/sales/{name}\") for name in os.listdir('./data/sales/')]",
      '    johns = pd.read_csv("data/John\'s sales.csv")',
      '    return len(prices) + len(sales) + len(johns) + len(pd.read_csv(r"data/none.csv")) + len(open("data/../secret.csv").read())', '',
    ].join('\n');
    const host = new FakeHost(bricks({ code: { [reads]: () => ({}), [DOUBLE]: () => ({}) } }));
    const client = await connect(host, {
      library: [libraryBrick('basics', 'one', brickMeta({}, { '': t.float }), PYODIDE, "PRICES = 'data/prices.csv'\n")],
    });
    await client.unary('mq.faasd.FunctionService/SaveTmpFunction', { functionCode: { functionId: '_private/reads', code: reads, runtimeEnvId: PYODIDE } });
    const filesOf = async (functionId: string, inputs?: object): Promise<BrickFile[]> => {
      await client.unary(COMPUTE, { functionId, inputs });
      const request = host.requests.at(-1);
      return request?.method === 'compute' || request?.method === 'computeTmpFn' ? [...request.files] : expect.unreachable(`the host got ${request?.method}`);
    };
    const file = (path: string, byte: number) => ({ path, bytes: new Uint8Array([byte]), digest: createHash('sha256').update(new Uint8Array([byte])).digest('hex') });

    await expect(filesOf('_private/reads')).resolves.toEqual([
      file("John's sales.csv", 6), file('prices.csv', 3), file('sales/Orders.csv', 0), file('sales/Returns.csv', 1),
    ]);
    // A string input that is a path, whole: a file or a folder
    const inputs = (...values: object[]) => ({ items: values.map((value, i) => ({ name: `s${i}`, value })) });
    await expect(filesOf('_private/double', inputs({ scalar: { string: 'data/other/x.csv' } }, { scalar: { string: './data/other' } })))
      .resolves.toEqual([file('other/x.csv', 4), file('other/y.csv', 5)]);
    await expect(filesOf('_private/double', inputs({ scalar: { string: 'see data/prices.csv' } }, { scalar: { float: 1 } }, { series: { strings: { values: ['data/prices.csv'] } } })))
      .resolves.toEqual([]);
    await expect(filesOf('_root.lib/basics/one')).resolves.toEqual([file('prices.csv', 3)]);
    await expect(filesOf('_private/double')).resolves.toEqual([]);
  });

  it("runs the engine's bricks with their logs and their registry metadata, as many at once as the hosts run", async () => {
    let running = 0;
    let most = 0;
    const slow: FakeHostOptions['code'] = {
      [DOUBLE]: async (inputs) => {
        most = Math.max(most, ++running);
        await new Promise((resolve) => setTimeout(resolve, 5));
        running--;
        return { union: { case: 'outputs', value: floats(2 * floatOf(inputs)) } };
      },
    };
    const host = new FakeHost(bricks({ code: slow, workerLimit: 2 }));
    const client = await connect(host);
    const nodes = Object.fromEntries([1, 2, 3, 4].map((n) => [n + 1, fn('_private/double', { x: t.float }, { '': t.float })]));
    const dag = { nodes: { 1: fn('_root.lib/basics/one', {}, { '': t.float }), ...nodes }, arcs: [2, 3, 4, 5].map((n) => arc(1, '', n, 'x')) };
    const { results } = (await client.unary('mq.dag.DagService/Compute', { dag })) as DagResultsJson;
    expect(results?.map((r) => [r.id, r.results?.items?.[0]?.value?.scalar?.float]).sort()).toEqual([[1, 1], [2, 2], [3, 2], [4, 2], [5, 2]]);
    expect(most).toBe(2);
    // What the library's bricks import is fetched ahead, once, and the workspace's own bricks load theirs as they run
    expect(host.prefetched).toEqual(['basics']);
    expect(host.requests.filter(({ method }) => method.startsWith('compute')).map(({ request }) => (request as { withStdouterr: boolean }).withStdouterr))
      .toEqual([true, true, true, true, true]);
    expect(new BrickExecutor({ hosts: new Map(), registry: registry() }).workerLimit).toBe(1);
    expect(new BrickExecutor({ hosts: new Map([['a.b/c', host], ['a.b/d', new FakeHost({ workerLimit: 3 })]]), registry: registry() }).workerLimit).toBe(5);
  });

  it("stops reading a brick's metadata, whose code's top level runs, once it has taken longer than a brick may run", async () => {
    // A host whose read ends only when its signal aborts, as a top level that loops for good does once interrupted
    class LoopingHost extends FakeHost {
      readonly reads: AbortSignal[] = [];

      override extractTmpFnMetadata(_request: unknown, signal = new AbortController().signal): Promise<never> {
        this.reads.push(signal);
        return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason as Error), { once: true }));
      }
    }
    const host = new LoopingHost(bricks());
    const executor = new BrickExecutor({ hosts: new Map([['_root.lib/pyodide', host]]), registry: registry(), metadataMilliseconds: 30 });
    const read = executor.extractMetadata(create(RuntimeEnvironmentIdSchema, PYODIDE), create(ExtractTmpFnMetadataRequestSchema, { code: 'while True:\n    pass\n' }));
    await expect(errorOf(read)).resolves.toMatchObject({
      code: Code.DEADLINE_EXCEEDED, message: expect.stringContaining("the brick's code didn't finish loading within"),
    });
    expect(host.reads[0]!.aborted).toBe(true);

    // A read that ends in time keeps its answer
    const quick = new BrickExecutor({ hosts: new Map([['_root.lib/pyodide', new FakeHost(bricks())]]), registry: registry() });
    await expect(quick.extractMetadata(create(RuntimeEnvironmentIdSchema, PYODIDE), create(ExtractTmpFnMetadataRequestSchema, { code: DOUBLE })))
      .resolves.toMatchObject({ inputs: [{ name: 'x' }] });
  });

  it("doesn't count the wait for a worker in a metadata read's time, as a brick's timeout doesn't", async () => {
    // A host whose read waits for a worker for longer than the read may take, and then answers
    class BusyHost extends FakeHost {
      override async extractTmpFnMetadata(request: ExtractTmpFnMetadataRequest, signal?: AbortSignal, waiting?: (waits: boolean) => void) {
        waiting?.(true);
        await new Promise((resolve) => setTimeout(resolve, 60));
        signal?.throwIfAborted();
        waiting?.(false);
        return super.extractTmpFnMetadata(request);
      }
    }
    const executor = new BrickExecutor({ hosts: new Map([['_root.lib/pyodide', new BusyHost(bricks())]]), registry: registry(), metadataMilliseconds: 30 });
    await expect(executor.extractMetadata(create(RuntimeEnvironmentIdSchema, PYODIDE), create(ExtractTmpFnMetadataRequestSchema, { code: DOUBLE })))
      .resolves.toMatchObject({ inputs: [{ name: 'x' }] });
  });
});
