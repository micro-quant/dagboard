// The pool on fake runtime workers, each a worker thread that blocks while its brick runs, as
// Pyodide does (fake-worker.ts): one brick per worker, growth to the limit, the order with one
// worker, affinity, cancels, the next brick waiting for a cancelled one's worker, timeouts and
// crashes, runtimes that fail, interrupts by call through a relay, Start failures, the data files
// a brick reads and those it doesn't, the packages and R libraries each worker gets with Start,
// reading code to import, what describe() says of the workers, moving to other assets, the seats pools share
// across tabs, and the window's spawner port.

import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { MessageChannel as NodeChannel, Worker, type MessagePort as NodePort, type TransferListItem } from 'node:worker_threads';
import { create, fromBinary } from '@bufbuild/protobuf';
import { Client, Code, CONNECT, RpcError, serve } from '@microquant/contracts/rpc';
import {
  ANALYZE_CODE, ANALYZE_PROJECT, ANALYZE_SHEET, INTERRUPT_RUNTIME_WORKER, READ_CODE, READ_SHEET, RuntimeSpawner, SCAN_CODE, SHEET_TABLES,
  SIGINT, START_RUNTIME_WORKER, startRuntimeWorkers, WORKER_COMPUTE, type RLibrary, type RuntimeWorker, type StartRuntimeWorker, type WindowWorker,
} from '@microquant/contracts/runtime-worker';
import {
  ComputeTmpFnRequestSchema, ComputeWorkerRequestSchema, ExtractTmpFnMetadataRequestSchema, FunctionMetadataSchema, type FunctionResponse,
} from '@microquant/contracts/shared/faasd';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GRACE_MILLISECONDS, defaultWorkerLimit, RESEND_MILLISECONDS, WorkerPool, type WorkerPoolOptions } from '../../src/hosts/pool.ts';
import type { BrickFile } from '../../src/hosts/host.ts';
import { createRouter } from '../../src/router.ts';
import { ObjectStore } from '../../src/store/index.ts';
import { lockSeats } from '../../src/hosts/seats.ts';
import { brickMeta } from '../engine/builders.ts';
import { libraryBrick } from './fake-host.ts';
import { FakeLocks } from './fake-locks.ts';

const FAKE_WORKER = new URL('./fake-worker.ts', import.meta.url);
const ASSETS = 'https://app.test/pyodide/';
// Long enough for a test, short enough not to slow the suite
const GRACE = 200;

const thread = (name: string, failStart: boolean | 'trap' = false): Worker =>
  new Worker(FAKE_WORKER, { workerData: { name, failStart }, execArgv: ['--disable-warning=ExperimentalWarning'] });

// The worker threads the pool starts, as a spawner gives them, named w1, w2... in order
class FakeWorkers {
  readonly spawned: string[] = [];
  readonly terminated: string[] = [];
  readonly threads: Worker[] = [];
  // `<worker> <brick>` for each brick that started
  readonly running: string[] = [];
  private readonly failStart: boolean | 'trap';
  private wake = (): void => {};

  constructor(failStart: boolean | 'trap' = false) {
    this.failStart = failStart;
  }

  readonly spawn = (): RuntimeWorker => {
    const name = `w${this.spawned.length + 1}`;
    this.spawned.push(name);
    const worker = thread(name, this.failStart);
    this.threads.push(worker);
    worker.on('message', (message: string) => {
      this.running.push(`${name} ${message.replace('running ', '')}`);
      this.wake();
    });
    const { port1, port2 } = new NodeChannel();
    worker.postMessage(CONNECT, [port2]);
    let terminating = false;
    return {
      port: port1,
      terminate: () => {
        terminating = true;
        this.terminated.push(name);
        void worker.terminate();
        port1.close();
      },
      // A terminate doesn't count
      exited: new Promise((resolve) => {
        worker.on('error', (err) => resolve(err.message));
        worker.on('exit', (code) => {
          if (!terminating) {
            resolve(`exited with ${code}`);
          }
        });
      }),
    };
  };

  /** Resolves once `brick` starts in a worker, with the worker's name. */
  async started(brick: string): Promise<string> {
    for (;;) {
      const run = this.running.find((r) => r.endsWith(` ${brick}`));
      if (run !== undefined) {
        return run.split(' ')[0]!;
      }
      await new Promise<void>((resolve) => {
        this.wake = resolve;
      });
    }
  }

  close(): Promise<unknown> {
    return Promise.all(this.threads.map((t) => t.terminate()));
  }
}

let pools: WorkerPool[] = [];
let workers: FakeWorkers[] = [];
let cleanups: (() => void)[] = [];

afterEach(async () => {
  pools.forEach((pool) => pool.close());
  cleanups.forEach((cleanup) => cleanup());
  await Promise.all(workers.map((w) => w.close()));
  pools = [];
  workers = [];
  cleanups = [];
});

function poolOf(options: Partial<WorkerPoolOptions> & { failStart?: boolean | 'trap' } = {}): { pool: WorkerPool; workers: FakeWorkers } {
  const fakes = new FakeWorkers(options.failStart);
  const pool = new WorkerPool({ spawn: fakes.spawn, assets: ASSETS, graceMilliseconds: GRACE, interrupts: true, ...options });
  pools.push(pool);
  workers.push(fakes);
  return { pool, workers: fakes };
}

// An RPC message, as a relay sees it
interface RpcMessage {
  kind: string;
  id: number;
  method?: string;
  body?: unknown;
}

// Relays a worker's port as the app's Pyodide hosts' frame does: Start gets the relay's
// own interrupt buffer, with `buffers`, and Interrupt writes SIGINT to it while a call runs, or
// fails as unimplemented without one. `interrupts` has `sigint`, `idle` or `unimplemented` for
// each Interrupt call.
function relayed(spawn: () => RuntimeWorker, buffers: boolean, interrupts: string[]): () => RuntimeWorker {
  return () => {
    const worker = spawn();
    const inner = worker.port as unknown as NodePort;
    const { port1, port2 } = new NodeChannel();
    const buffer = buffers ? new Uint8Array(new SharedArrayBuffer(1)) : undefined;
    const running = new Set<number>();
    port2.on('message', (message: RpcMessage) => {
      if (message.kind === 'call' && message.method === INTERRUPT_RUNTIME_WORKER) {
        if (buffer === undefined) {
          interrupts.push('unimplemented');
          port2.postMessage({ kind: 'error', id: message.id, status: { code: Code.UNIMPLEMENTED, message: 'no buffer', details: [] } });
          return;
        }
        interrupts.push(running.size > 0 ? 'sigint' : 'idle');
        if (running.size > 0) {
          Atomics.store(buffer, 0, SIGINT);
        }
        port2.postMessage({ kind: 'result', id: message.id, value: {} });
        return;
      }
      if (message.kind === 'call') {
        running.add(message.id);
        if (message.method === START_RUNTIME_WORKER && buffer !== undefined) {
          message = { ...message, body: { ...(message.body as object), interrupt: buffer } };
        }
      }
      inner.postMessage(message);
    });
    inner.on('message', (message: RpcMessage) => {
      if (message.kind === 'result' || message.kind === 'error' || message.kind === 'end') {
        running.delete(message.id);
        if (buffer !== undefined && running.size === 0) {
          Atomics.store(buffer, 0, 0);
        }
      }
      port2.postMessage(message);
    });
    return {
      port: port1 as unknown as RuntimeWorker['port'],
      terminate: () => {
        worker.terminate();
        port1.close();
        port2.close();
      },
      exited: worker.exited,
    };
  };
}

// A pool with one worker, which it interrupts with the Interrupt call, through a relay
function relayedPoolOf({ buffers }: { buffers: boolean }): { pool: WorkerPool; workers: FakeWorkers; interrupts: string[] } {
  const fakes = new FakeWorkers();
  const interrupts: string[] = [];
  const pool = new WorkerPool({
    spawn: relayed(fakes.spawn, buffers, interrupts), assets: ASSETS, workerLimit: 1, graceMilliseconds: DEFAULT_GRACE_MILLISECONDS, interrupts: 'call',
  });
  pools.push(pool);
  workers.push(fakes);
  return { pool, workers: fakes, interrupts };
}

const NEVER = new AbortController().signal;
const brick = (functionId: string) => create(ComputeWorkerRequestSchema, { request: { functionId }, withStdouterr: true });
// The worker, its call count and the brick, as the fake logs them
const logOf = (response: FunctionResponse): string => response.logs[0]?.message ?? '';
const run = (pool: WorkerPool, functionId: string, signal = NEVER): Promise<string> => pool.compute(brick(functionId), signal).then(logOf);

const errorOf = (call: Promise<unknown>): Promise<unknown> =>
  call.then(() => expect.unreachable('the call should have failed'), (e: unknown) => e);

describe('WorkerPool', () => {
  it('runs bricks after Start in binary protobuf, and keeps the worker when a brick fails or is missing', async () => {
    const { pool, workers } = poolOf();

    await expect(run(pool, 'fake.ok')).resolves.toBe('w1 call 1 fake.ok');
    const failed = await pool.compute(brick('fake.fail'), NEVER);
    expect(logOf(failed)).toBe('w1 call 2 fake.fail');
    expect(failed.union).toMatchObject({ case: 'error', value: { code: 'ValueError', message: 'bad input' } });
    await expect(errorOf(run(pool, 'fake.missing'))).resolves.toMatchObject({ code: Code.NOT_FOUND, message: "Missing function 'fake.missing'" });
    const tmp = await pool.computeTmpFn(create(ComputeTmpFnRequestSchema, { code: 'def handle(): ...', functionName: 'fake.ok' }), NEVER);
    expect(logOf(tmp)).toBe('w1 call 3 fake.ok');
    const request = create(ExtractTmpFnMetadataRequestSchema, { code: 'def handle(): ...' });
    await expect(pool.extractTmpFnMetadata(request, NEVER)).resolves.toEqual(create(FunctionMetadataSchema));
    await expect(pool.validateSyntax(request, NEVER)).resolves.toBeUndefined();

    expect(workers.spawned).toEqual(['w1']);
    expect(workers.terminated).toEqual([]);
  });

  it("gives each worker its packages with Start, and none when it has none", async () => {
    const starts: StartRuntimeWorker[] = [];
    // A worker on this thread that records Start and answers a brick with an empty FunctionResponse
    const spawn = (): RuntimeWorker => {
      const { port1, port2 } = new MessageChannel();
      const stop = serve(port2, {
        unary: async (method, body) => (method === START_RUNTIME_WORKER ? (starts.push(body as StartRuntimeWorker), {}) : new Uint8Array()),
        stream: () => expect.unreachable(),
      });
      cleanups.push(() => (stop(), port1.close(), port2.close()));
      return { port: port1, terminate: () => port1.close(), exited: new Promise(() => {}) };
    };
    const data = new Uint8Array([1, 2]);
    for (const packages of [[{ path: 'rates/fx/helpers.py', data }], [], undefined]) {
      const pool = new WorkerPool({ spawn, assets: ASSETS, workerLimit: 1, interrupts: false, ...(packages !== undefined && { packages }) });
      pools.push(pool);
      await pool.compute(brick('fake.ok'), NEVER);
    }
    expect(starts).toEqual([{ assets: ASSETS, packages: [{ path: 'rates/fx/helpers.py', data }] }, { assets: ASSETS }, { assets: ASSETS }]);
  });

  it("gives each worker the libraries' packages with Start before its own, once they're read, and its own alone where they can't be", async () => {
    const starts: StartRuntimeWorker[] = [];
    const spawn = (): RuntimeWorker => {
      const { port1, port2 } = new MessageChannel();
      const stop = serve(port2, {
        unary: async (method, body) => (method === START_RUNTIME_WORKER ? (starts.push(body as StartRuntimeWorker), {}) : new Uint8Array()),
        stream: () => expect.unreachable(),
      });
      cleanups.push(() => (stop(), port1.close(), port2.close()));
      return { port: port1, terminate: () => port1.close(), exited: new Promise(() => {}) };
    };
    const data = new Uint8Array([1, 2]);
    const own = [{ path: 'rates/fx/helpers.py', data }];
    let read!: (files: { path: string; data: Uint8Array }[]) => void;
    const libraries = new Promise<{ path: string; data: Uint8Array }[]>((resolve) => (read = resolve));
    const pool = new WorkerPool({ spawn, assets: ASSETS, workerLimit: 1, interrupts: false, libraries, packages: own });
    pools.push(pool);
    const computed = pool.compute(brick('fake.ok'), NEVER);
    // Start waits for them
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(starts).toEqual([]);
    read([{ path: 'brickutils/txt/upper.py', data }]);
    await computed;
    expect(starts).toEqual([{ assets: ASSETS, packages: [{ path: 'brickutils/txt/upper.py', data }, ...own] }]);

    starts.length = 0;
    for (const packages of [own, undefined]) {
      const failed = new WorkerPool({ spawn, assets: ASSETS, workerLimit: 1, interrupts: false, libraries: Promise.reject(new Error('no archive')), ...(packages !== undefined && { packages }) });
      pools.push(failed);
      await failed.compute(brick('fake.ok'), NEVER);
    }
    expect(starts).toEqual([{ assets: ASSETS, packages: own }, { assets: ASSETS }]);
  });

  it("gives each new worker the libraries a function gives then, and after restart() ends the workers that started with others", async () => {
    const starts: string[][] = [];
    let ended = 0;
    const spawn = (): RuntimeWorker => {
      const { port1, port2 } = new MessageChannel();
      const stop = serve(port2, {
        unary: async (method, body) => (method === START_RUNTIME_WORKER ? (starts.push(((body as StartRuntimeWorker).packages ?? []).map(({ path }) => path)), {}) : new Uint8Array()),
        stream: () => expect.unreachable(),
      });
      cleanups.push(() => (stop(), port1.close(), port2.close()));
      return { port: port1, terminate: () => (ended++, port1.close()), exited: new Promise(() => {}) };
    };
    const data = new Uint8Array([1]);
    let now = [{ path: 'brickutils/txt/upper.py', data }];
    const pool = new WorkerPool({ spawn, assets: ASSETS, workerLimit: 1, interrupts: false, libraries: async () => now });
    pools.push(pool);
    await pool.compute(brick('fake.ok'), NEVER);
    // The idle worker keeps what it has until the libraries change
    now = [{ path: 'brickutils/txt/lower.py', data }];
    await pool.compute(brick('fake.ok'), NEVER);
    expect(starts).toEqual([['brickutils/txt/upper.py']]);
    pool.restart();
    expect(ended).toBe(1);
    await pool.compute(brick('fake.ok'), NEVER);
    expect(starts).toEqual([['brickutils/txt/upper.py'], ['brickutils/txt/lower.py']]);
  });

  it("gives each worker the R libraries with Start, once they're read, and none where they can't be", async () => {
    const starts: StartRuntimeWorker[] = [];
    const spawn = (): RuntimeWorker => {
      const { port1, port2 } = new MessageChannel();
      const stop = serve(port2, {
        unary: async (method, body) => (method === START_RUNTIME_WORKER ? (starts.push(body as StartRuntimeWorker), {}) : new Uint8Array()),
        stream: () => expect.unreachable(),
      });
      cleanups.push(() => (stop(), port1.close(), port2.close()));
      return { port: port1, terminate: () => port1.close(), exited: new Promise(() => {}) };
    };
    const library: RLibrary = { name: 'rexamples', version: '1.0.0', packages: ['stats'], sources: [{ path: 'R/a.R', text: 'A <- 1' }], bricks: [{ path: 'ts.stl', code: 'handle <- function() A' }] };
    let read!: (libraries: RLibrary[]) => void;
    const rLibraries = new Promise<RLibrary[]>((resolve) => (read = resolve));
    const pool = new WorkerPool({ spawn, assets: ASSETS, workerLimit: 1, interrupts: false, rLibraries });
    pools.push(pool);
    const computed = pool.compute(brick('fake.ok'), NEVER);
    // Start waits for them
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(starts).toEqual([]);
    read([library]);
    await computed;
    expect(starts).toEqual([{ assets: ASSETS, rLibraries: [library] }]);

    starts.length = 0;
    const failed = new WorkerPool({ spawn, assets: ASSETS, workerLimit: 1, interrupts: false, rLibraries: Promise.reject(new Error('no archive')) });
    pools.push(failed);
    await failed.compute(brick('fake.ok'), NEVER);
    const none = new WorkerPool({ spawn, assets: ASSETS, workerLimit: 1, interrupts: false, rLibraries: Promise.resolve([]) });
    pools.push(none);
    await none.compute(brick('fake.ok'), NEVER);
    expect(starts).toEqual([{ assets: ASSETS }, { assets: ASSETS }]);
  });

  it('starts new workers from the assets setAssets names, and ends the old ones: the idle now, the busy once their call ends', async () => {
    const OTHER = 'https://app.test/pyodide/0123456789abcdef/';
    const spawned: string[] = [];
    const starts: string[] = [];
    const ended: string[] = [];
    const held: (() => void)[] = [];
    // Workers on this thread that record Start, and hold a fake.sleep brick until released
    const spawn = (assets: string): RuntimeWorker => {
      const name = `w${spawned.push(assets)}`;
      const { port1, port2 } = new MessageChannel();
      const stop = serve(port2, {
        unary: async (method, body) => {
          if (method === START_RUNTIME_WORKER) {
            starts.push(`${name} ${(body as StartRuntimeWorker).assets}`);
            return {};
          }
          if (fromBinary(ComputeWorkerRequestSchema, body as Uint8Array).request?.functionId === 'fake.sleep') {
            await new Promise<void>((resolve) => held.push(resolve));
          }
          return new Uint8Array();
        },
        stream: () => expect.unreachable(),
      });
      cleanups.push(() => (stop(), port1.close(), port2.close()));
      return { port: port1, terminate: () => (ended.push(name), port1.close()), exited: new Promise(() => {}) };
    };
    const pool = new WorkerPool({ spawn, assets: ASSETS, workerLimit: 2, interrupts: false });
    pools.push(pool);
    const sleeping = pool.compute(brick('fake.sleep'), NEVER);
    await vi.waitFor(() => expect(held).toHaveLength(1));
    await pool.compute(brick('fake.ok'), NEVER);
    expect(starts).toEqual([`w1 ${ASSETS}`, `w2 ${ASSETS}`]);

    pool.setAssets(OTHER);
    expect(pool.runningAssets).toBe(OTHER);
    // w2 was idle; w1 runs its brick to the end
    expect(ended).toEqual(['w2']);
    await pool.compute(brick('fake.ok'), NEVER);
    expect(spawned).toEqual([ASSETS, ASSETS, OTHER]);
    expect(starts.at(-1)).toBe(`w3 ${OTHER}`);
    held[0]!();
    await sleeping;
    await vi.waitFor(() => expect(ended).toEqual(['w2', 'w1']));
    // The same assets again change nothing
    pool.setAssets(OTHER);
    expect(ended).toEqual(['w2', 'w1']);
  });

  it("fetches ahead what a library declares: the runtime's library by its name, or the one Start's packages bring", () => {
    const declared: unknown[] = [];
    const spawn = (): RuntimeWorker => expect.unreachable();
    const pyproject = (text: string) => [{ path: 'pyproject.toml', data: new TextEncoder().encode(text) }, { path: 'rates/fx.py', data: new Uint8Array() }];
    const prefetch = (what: unknown) => void declared.push(what);
    new WorkerPool({ spawn, assets: ASSETS, prefetch }).prefetch('examples');
    new WorkerPool({ spawn, assets: ASSETS, prefetch, packages: pyproject('[tool.bricks]\nname = "rates"\npackages = ["scipy"]\n') }).prefetch();
    // Nothing for a pool with no library of its own, or one whose pyproject.toml Start refuses
    new WorkerPool({ spawn, assets: ASSETS, prefetch }).prefetch();
    new WorkerPool({ spawn, assets: ASSETS, prefetch, packages: pyproject('[project]\nname = "x"\n') }).prefetch();
    expect(declared).toEqual([{ library: 'examples' }, { packages: ['scipy'] }]);
    // And nothing at all without a prefetch
    new WorkerPool({ spawn, assets: ASSETS }).prefetch('examples');
  });

  it('starts another worker only when a brick waits and all are busy, up to the limit', async () => {
    const { pool, workers } = poolOf({ workerLimit: 3 });

    await run(pool, 'fake.ok');
    await run(pool, 'fake.ok');
    expect(workers.spawned).toEqual(['w1']);

    const logs = await Promise.all(Array.from({ length: 5 }, () => run(pool, 'fake.sleep')));
    expect(workers.spawned).toEqual(['w1', 'w2', 'w3']);
    // A worker each for the first three, and the first to be free for each of the others
    expect(logs.slice(0, 3)).toEqual(['w1 call 3 fake.sleep', 'w2 call 1 fake.sleep', 'w3 call 1 fake.sleep']);
    expect(logs.slice(3)).toEqual([expect.stringMatching(/^w[123] call \d fake.sleep$/), expect.stringMatching(/^w[123] call \d fake.sleep$/)]);
    expect(pool.workerLimit).toBe(3);
  });

  it('defaults its limit to one less than the cores, at most 3 and at least 1', () => {
    expect([1, 2, 3, 4, 8, 64].map((cores) => defaultWorkerLimit(cores))).toEqual([1, 1, 2, 3, 3, 3]);
    expect(new WorkerPool({ spawn: () => expect.unreachable(), assets: ASSETS }).workerLimit).toBe(defaultWorkerLimit());
  });

  it('runs bricks in the order they came, the same every run, with one worker', async () => {
    const order = ['fake.sleep', 'fake.ok', 'fake.fail', 'fake.sleep', 'fake.ok', 'fake.ok'];
    for (let i = 0; i < 3; i++) {
      const { pool } = poolOf({ workerLimit: 1 });
      const logs = await Promise.all(order.map((id) => run(pool, id)));
      expect(logs).toEqual(order.map((id, n) => `w1 call ${n + 1} ${id}`));
    }
  });

  it('gives a brick an idle worker that already imported its module first', async () => {
    const { pool } = poolOf({ workerLimit: 2 });

    await expect(Promise.all([run(pool, 'fake.sleep'), run(pool, 'fake.ok')])).resolves.toEqual(['w1 call 1 fake.sleep', 'w2 call 1 fake.ok']);
    // Both idle: w1 would go first, but w2 imported fake.ok
    await expect(run(pool, 'fake.ok')).resolves.toBe('w2 call 2 fake.ok');
    await expect(run(pool, 'fake.sleep')).resolves.toBe('w1 call 2 fake.sleep');
    // Code the same way: w2 is the only idle worker for the code, and then the one that imported it
    const tmp = create(ComputeTmpFnRequestSchema, { code: '# fake.ok', functionName: 'fake.ok' });
    await expect(Promise.all([run(pool, 'fake.sleep'), pool.computeTmpFn(tmp, NEVER).then(logOf)])).resolves.toEqual(['w1 call 3 fake.sleep', 'w2 call 3 fake.ok']);
    await expect(pool.computeTmpFn(tmp, NEVER).then(logOf)).resolves.toBe('w2 call 4 fake.ok');
  });

  it('interrupts a cancelled brick with SIGINT, and keeps its worker when the brick ends within the grace', async () => {
    const { pool, workers } = poolOf({ workerLimit: 1, graceMilliseconds: DEFAULT_GRACE_MILLISECONDS });
    const controller = new AbortController();

    const call = run(pool, 'fake.wait', controller.signal);
    await workers.started('fake.wait');
    const reason = new RpcError(Code.CANCELLED, 'cancelled by the test');
    controller.abort(reason);
    await expect(errorOf(call)).resolves.toBe(reason);

    // The interrupted brick answered KeyboardInterrupt, which the call no longer waits for
    await expect(run(pool, 'fake.ok')).resolves.toBe('w1 call 1 fake.ok');
    expect(workers.terminated).toEqual([]);
    // The interrupt buffer is clear, or this brick would stop
    await expect(run(pool, 'fake.sleep')).resolves.toBe('w1 call 2 fake.sleep');
  });

  it("waits for a cancelled brick's worker rather than start another where the limit has room", async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    cleanups.push(() => warn.mockRestore());
    const { pool, workers } = poolOf({ workerLimit: 3 });
    const controller = new AbortController();

    const call = run(pool, 'fake.wait', controller.signal);
    await workers.started('fake.wait');
    controller.abort();
    await expect(errorOf(call)).resolves.toMatchObject({ name: 'AbortError' });
    // It comes before SIGINT has stopped the cancelled brick
    await expect(run(pool, 'fake.ok')).resolves.toBe('w1 call 1 fake.ok');
    expect(workers.spawned).toEqual(['w1']);

    // A brick that ignores SIGINT keeps it waiting until its worker is terminated, after the grace
    const started = performance.now();
    await expect(errorOf(run(pool, 'fake.hang', AbortSignal.timeout(100)))).resolves.toMatchObject({ name: 'TimeoutError' });
    await expect(run(pool, 'fake.ok')).resolves.toBe('w2 call 1 fake.ok');
    expect(performance.now() - started).toBeGreaterThan(100 + GRACE / 2);
    expect(workers.spawned).toEqual(['w1', 'w2']);
    expect(workers.terminated).toEqual(['w1']);
  });

  it('writes SIGINT again while a cancelled brick runs on, since Pyodide can lose one', async () => {
    const { pool, workers } = poolOf({ workerLimit: 1, graceMilliseconds: DEFAULT_GRACE_MILLISECONDS });
    const controller = new AbortController();

    const call = run(pool, 'fake.lossy', controller.signal);
    await workers.started('fake.lossy');
    controller.abort();
    await expect(errorOf(call)).resolves.toMatchObject({ name: 'AbortError' });

    // The second SIGINT stops it within the grace, so its worker runs the next brick
    await expect(run(pool, 'fake.ok')).resolves.toBe('w1 call 1 fake.ok');
    expect(workers.terminated).toEqual([]);
    // And no SIGINT is written once it has stopped, or this brick would stop
    await new Promise((resolve) => setTimeout(resolve, 3 * RESEND_MILLISECONDS));
    await expect(run(pool, 'fake.sleep')).resolves.toBe('w1 call 2 fake.sleep');
  });

  it('times out a hung brick, which ignores SIGINT, and terminates its worker after the grace, saying Python never read it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    cleanups.push(() => warn.mockRestore());
    const { pool, workers } = poolOf({ workerLimit: 1 });
    await expect(run(pool, 'fake.ok')).resolves.toBe('w1 call 1 fake.ok');

    const reason = await errorOf(run(pool, 'fake.hang', AbortSignal.timeout(100)));
    expect(reason).toMatchObject({ name: 'TimeoutError' });
    expect(workers.terminated).toEqual([]);

    // The next brick waits for the worker the hung one had, which is replaced after the grace
    const started = performance.now();
    await expect(run(pool, 'fake.ok')).resolves.toBe('w2 call 1 fake.ok');
    expect(performance.now() - started).toBeGreaterThan(GRACE / 2);
    expect(workers.terminated).toEqual(['w1']);
    // fake.hang never reads the buffer
    expect(warn.mock.calls).toEqual([[expect.stringMatching(new RegExp(`^A cancelled brick didn't stop within ${GRACE} ms of SIGINT, which Python read 0 times of \\d+, so its worker is terminated$`))]]);
  });

  it('says how often Python read SIGINT when a cancelled brick that reads it runs on past the grace', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    cleanups.push(() => warn.mockRestore());
    const { pool, workers } = poolOf({ workerLimit: 1 });
    const controller = new AbortController();

    const call = run(pool, 'fake.deaf', controller.signal);
    await workers.started('fake.deaf');
    controller.abort();
    await expect(errorOf(call)).resolves.toMatchObject({ name: 'AbortError' });
    await expect(run(pool, 'fake.ok')).resolves.toBe('w2 call 1 fake.ok');
    expect(workers.terminated).toEqual(['w1']);
    expect(warn.mock.calls).toEqual([[expect.stringMatching(/which Python read [1-9]\d* times of \d+,/)]]);
  });

  it("terminates a cancelled brick's worker at once without an interrupt buffer", async () => {
    const { pool, workers } = poolOf({ workerLimit: 1, interrupts: false });
    const controller = new AbortController();

    const call = run(pool, 'fake.wait', controller.signal);
    await workers.started('fake.wait');
    controller.abort();
    expect(workers.terminated).toEqual(['w1']);
    await expect(errorOf(call)).resolves.toMatchObject({ name: 'AbortError' });
    await expect(run(pool, 'fake.ok')).resolves.toBe('w2 call 1 fake.ok');
  });

  it('interrupts with the Interrupt call, as often, a cancelled brick in a worker it shares no buffer with', async () => {
    const { pool, workers, interrupts } = relayedPoolOf({ buffers: true });
    const controller = new AbortController();

    const call = run(pool, 'fake.lossy', controller.signal);
    await workers.started('fake.lossy');
    controller.abort();
    await expect(errorOf(call)).resolves.toMatchObject({ name: 'AbortError' });

    // The second SIGINT that the relay wrote stops it within the grace
    await expect(run(pool, 'fake.ok')).resolves.toBe('w1 call 1 fake.ok');
    expect(workers.terminated).toEqual([]);
    expect(interrupts.length).toBeGreaterThanOrEqual(2);
    // And no Interrupt is called once it has stopped, or this brick would stop
    const called = interrupts.length;
    await new Promise((resolve) => setTimeout(resolve, 3 * RESEND_MILLISECONDS));
    await expect(run(pool, 'fake.sleep')).resolves.toBe('w1 call 2 fake.sleep');
    expect(interrupts).toHaveLength(called);
  });

  it("terminates a cancelled brick's worker at once when Interrupt is unimplemented", async () => {
    const { pool, workers, interrupts } = relayedPoolOf({ buffers: false });
    const controller = new AbortController();

    const call = run(pool, 'fake.wait', controller.signal);
    await workers.started('fake.wait');
    controller.abort();
    await expect(errorOf(call)).resolves.toMatchObject({ name: 'AbortError' });
    // Well within the grace
    await expect.poll(() => workers.terminated, { timeout: DEFAULT_GRACE_MILLISECONDS / 2 }).toEqual(['w1']);
    expect(interrupts).toEqual(['unimplemented']);
    await expect(run(pool, 'fake.ok')).resolves.toBe('w2 call 1 fake.ok');
  });

  it('cancels a waiting brick without running it', async () => {
    const { pool, workers } = poolOf({ workerLimit: 1 });
    const controller = new AbortController();

    const first = run(pool, 'fake.sleep');
    const waiting = run(pool, 'fake.ok', controller.signal);
    controller.abort();
    await expect(errorOf(waiting)).resolves.toMatchObject({ name: 'AbortError' });
    await expect(first).resolves.toBe('w1 call 1 fake.sleep');
    await expect(run(pool, 'fake.missing').catch(() => run(pool, 'fake.ok'))).resolves.toBe('w1 call 2 fake.ok');
    await expect.poll(() => workers.running).toEqual(['w1 fake.sleep', 'w1 fake.missing', 'w1 fake.ok']);
  });

  it('fails only the call of a worker that crashes, and replaces the worker', async () => {
    const { pool, workers } = poolOf({ workerLimit: 2 });

    const [crashed, slept] = await Promise.allSettled([run(pool, 'fake.crash'), run(pool, 'fake.sleep')]);
    expect(crashed).toMatchObject({ status: 'rejected', reason: { code: Code.INTERNAL, message: 'the runtime worker stopped: w1 crashed' } });
    expect(slept).toEqual({ status: 'fulfilled', value: 'w2 call 1 fake.sleep' });

    await expect(Promise.all([run(pool, 'fake.sleep'), run(pool, 'fake.sleep')])).resolves.toEqual(['w2 call 2 fake.sleep', 'w3 call 1 fake.sleep']);
    expect(workers.spawned).toEqual(['w1', 'w2', 'w3']);
  });

  it("runs a call once more, first, in another worker when its worker's runtime fails", async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    cleanups.push(() => warn.mockRestore());
    const { pool, workers } = poolOf({ workerLimit: 1 });

    await expect(Promise.all([run(pool, 'fake.trap'), run(pool, 'fake.ok')])).resolves.toEqual(['w2 call 1 fake.trap', 'w2 call 2 fake.ok']);
    expect(workers.terminated).toEqual(['w1']);
    expect(warn.mock.calls).toEqual([['Pyodide failed: w1 trapped, so the brick runs again in another worker']]);

    // Only once: a second failure fails the call
    await expect(errorOf(run(pool, 'fake.traps'))).resolves.toMatchObject({ code: Code.UNAVAILABLE, message: 'Pyodide failed: w3 trapped' });
    expect(workers.terminated).toEqual(['w1', 'w2', 'w3']);
    await expect(run(pool, 'fake.ok')).resolves.toBe('w4 call 1 fake.ok');
  });

  it("runs a call once more, first, in another worker when its worker's Start fails, as Pyodide's can in WebKit", async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    cleanups.push(() => warn.mockRestore());
    const { pool, workers } = poolOf({ workerLimit: 1, failStart: 'trap' });

    await expect(Promise.all([run(pool, 'fake.ok'), run(pool, 'fake.sleep')])).resolves.toEqual(['w2 call 1 fake.ok', 'w2 call 2 fake.sleep']);
    expect(workers.spawned).toEqual(['w1', 'w2']);
    expect(workers.terminated).toEqual(['w1']);
    expect(warn.mock.calls).toEqual([['Pyodide failed while starting: w1 trapped, so the brick runs again in another worker']]);
  });

  it("fails a call whose worker fails to start again, and starts another for the next", async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    cleanups.push(() => warn.mockRestore());
    const { pool, workers } = poolOf({ failStart: true });

    await expect(errorOf(run(pool, 'fake.ok'))).resolves.toMatchObject({ code: Code.INTERNAL, message: 'could not load the runtime' });
    await expect(errorOf(run(pool, 'fake.ok'))).resolves.toMatchObject({ code: Code.INTERNAL, message: 'could not load the runtime' });
    expect(workers.spawned).toEqual(['w1', 'w2', 'w3', 'w4']);
    expect(workers.terminated).toEqual(['w1', 'w2', 'w3', 'w4']);
    expect(workers.running).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('says what each worker is doing, and how long the calls have waited, for a test to say where a brick stalled', async () => {
    const { pool, workers } = poolOf({ workerLimit: 1 });
    const controller = new AbortController();
    expect(pool.describe()).toBe('0 of 1 workers; no call waiting');

    const calls = [run(pool, 'fake.wait', controller.signal), run(pool, 'fake.ok')];
    expect(pool.describe()).toMatch(/^1 of 1 workers: starting for \d+ s; 1 waiting, the first for \d+ s$/);
    await workers.started('fake.wait');
    expect(pool.describe()).toMatch(new RegExp(`^1 of 1 workers: running ${WORKER_COMPUTE} for \\d+ s; 1 waiting, the first for \\d+ s$`));
    controller.abort();
    expect(pool.describe()).toMatch(new RegExp(`^1 of 1 workers: running ${WORKER_COMPUTE}, cancelled, for \\d+ s; 1 waiting, the first for \\d+ s$`));
    await Promise.allSettled(calls);
    expect(pool.describe()).toMatch(new RegExp(`^1 of 1 workers: idle after ${WORKER_COMPUTE} for \\d+ s; no call waiting$`));
  });

  it('closes, failing waiting and running calls and terminating its workers', async () => {
    const { pool, workers } = poolOf({ workerLimit: 1 });

    const calls = [run(pool, 'fake.wait'), run(pool, 'fake.ok')];
    await workers.started('fake.wait');
    pool.close();
    for (const call of calls) {
      await expect(errorOf(call)).resolves.toMatchObject({ code: Code.CANCELLED, message: 'the pool closed' });
    }
    expect(workers.terminated).toEqual(['w1']);
  });

  it("gives a brick's worker the data files it lacks, by their digest, and removes the others, before the brick runs", async () => {
    const { pool, workers } = poolOf({ workerLimit: 2 });
    const file = (path: string, ...bytes: number[]): BrickFile => ({ path, bytes: new Uint8Array(bytes), digest: `sha-${bytes.join('')}` });
    const withFiles = (files: BrickFile[], functionId = 'fake.files'): Promise<string> => pool.compute(brick(functionId), NEVER, files).then(logOf);
    const puts = (worker: string): string[] => workers.running.filter((r) => r.startsWith(`${worker} put `)).map((r) => r.slice(worker.length + 1));

    await expect(withFiles([file('a.csv', 1), file('b/c.csv', 2, 3)])).resolves.toBe('w1 call 1 fake.files a.csv=1 b/c.csv=23');
    // It has a.csv, which isn't sent again, and b/c.csv, which this brick doesn't name, goes
    await expect(withFiles([file('a.csv', 1)])).resolves.toBe('w1 call 2 fake.files a.csv=1');
    // Other bytes of a.csv
    await expect(withFiles([file('a.csv', 4), file('b/c.csv', 2, 3)])).resolves.toBe('w1 call 3 fake.files a.csv=4 b/c.csv=23');
    const tmp = create(ComputeTmpFnRequestSchema, { code: 'x', functionName: 'fake.files' });
    await expect(pool.computeTmpFn(tmp, NEVER, [file('d.csv', 5)]).then(logOf)).resolves.toBe('w1 call 4 fake.files d.csv=5');
    // A call that isn't a brick's leaves them
    await pool.extractTmpFnMetadata(create(ExtractTmpFnMetadataRequestSchema, { code: 'x' }), NEVER);
    // A put that fails part-way fails the brick, which doesn't run, and what it may have changed is sent or removed again
    await expect(errorOf(withFiles([file('e.csv', 6), file('fail.csv')]))).resolves.toMatchObject({
      code: Code.INTERNAL, message: 'could not write a data file: fail.csv',
    });
    await expect(withFiles([file('e.csv', 6)])).resolves.toBe('w1 call 5 fake.files e.csv=6');
    // Another worker gets its own, and a brick that names none gets none
    const [slept, other] = await Promise.all([run(pool, 'fake.sleep'), withFiles([file('a.csv', 4)])]);
    expect(slept).toBe('w1 call 6 fake.sleep');
    expect(other).toBe('w2 call 1 fake.files a.csv=4');
    await expect(withFiles([], 'fake.files')).resolves.toMatch(/^w[12] call [27] fake.files$/);
    // A worker reports its puts on its parent's port and answers on its own, which Node doesn't
    // order, so the last reports can come after the answers
    await expect.poll(() => puts('w1').slice(0, 7)).toEqual([
      'put a.csv b/c.csv remove -', 'put - remove b/c.csv', 'put a.csv b/c.csv remove -', 'put d.csv remove a.csv b/c.csv',
      'put e.csv fail.csv remove d.csv', 'put e.csv remove d.csv fail.csv', 'put - remove e.csv',
    ]);
    await expect.poll(() => puts('w2').slice(0, 1)).toEqual(['put a.csv remove -']);
  });

  it('reads code in a worker as it runs a brick, preferring one that read code before, and interrupts a cancelled read', async () => {
    const { pool, workers } = poolOf({ workerLimit: 2 });
    const data = new Uint8Array([1, 2, 3]);
    const parse = (text: string): unknown => JSON.parse(text);

    // w1 runs a brick, so the analysis starts w2
    const [slept, analysis] = await Promise.all([run(pool, 'fake.sleep'), pool.analyzeCode({ name: 'a.ipynb', data }, NEVER).then(parse)]);
    expect(slept).toBe('w1 call 1 fake.sleep');
    expect(analysis).toEqual({ method: ANALYZE_CODE, worker: 'w2', file: 'a.ipynb', size: 3 });
    // Both idle: w1 would go first, but w2 read code
    await expect(pool.readCode({ name: 'a.ipynb', data, steps: ['c2'] }, NEVER).then(parse)).resolves.toEqual({
      method: READ_CODE, worker: 'w2', file: 'a.ipynb', size: 3, steps: ['c2'],
    });
    // A project's zip, and a file in it
    await expect(pool.analyzeProject({ name: 'p.zip', data }, NEVER).then(parse)).resolves.toEqual({
      method: ANALYZE_PROJECT, worker: 'w2', file: 'p.zip', size: 3,
    });
    await expect(pool.readCode({ name: 'p.zip', data, member: 'p/a.py' }, NEVER).then(parse)).resolves.toEqual({
      method: READ_CODE, worker: 'w2', file: 'p.zip', size: 3, steps: null, member: 'p/a.py',
    });
    await expect(errorOf(pool.analyzeCode({ name: 'refused.txt', data }, NEVER))).resolves.toMatchObject({
      code: Code.INVALID_ARGUMENT, message: "refused.txt isn't a Jupyter notebook (.ipynb) or a Python module (.py)",
    });

    const controller = new AbortController();
    const call = pool.readCode({ name: 'wait.py', data }, controller.signal);
    await workers.started('code wait.py');
    controller.abort();
    await expect(errorOf(call)).resolves.toMatchObject({ name: 'AbortError' });
    // w2 is still stopping the cancelled read, and is kept
    await expect(pool.readCode({ name: 'b.py', data }, NEVER).then(parse)).resolves.toMatchObject({ worker: 'w1', steps: null });
    expect(workers.spawned).toEqual(['w1', 'w2']);
    expect(workers.terminated).toEqual([]);
  });

  it("reads a workbook in a worker with the sheet methods, preferring one that read a file before", async () => {
    const { pool, workers } = poolOf({ workerLimit: 2 });
    const data = new Uint8Array([1, 2]);
    const parse = (text: string): unknown => JSON.parse(text);

    const [slept, analysis] = await Promise.all([run(pool, 'fake.sleep'), pool.analyzeSheet({ name: 'a.xlsx', data }, NEVER).then(parse)]);
    expect(slept).toBe('w1 call 1 fake.sleep');
    expect(analysis).toEqual({ method: ANALYZE_SHEET, worker: 'w2', file: 'a.xlsx', size: 2 });
    await expect(pool.readSheet({ name: 'a.xlsx', data, ranges: ['Orders!A1:D20'] }, NEVER).then(parse)).resolves.toEqual({
      method: READ_SHEET, worker: 'w2', file: 'a.xlsx', size: 2, ranges: ['Orders!A1:D20'],
    });
    await expect(pool.sheetTables({ name: 'a.xlsx', data }, NEVER).then(parse)).resolves.toEqual({
      method: SHEET_TABLES, worker: 'w2', file: 'a.xlsx', size: 2,
    });
    expect(workers.spawned).toEqual(['w1', 'w2']);
  });

  it('scans code in a worker as it runs a brick, preferring one that scanned code before', async () => {
    const { pool } = poolOf({ workerLimit: 2 });
    const files = [{ path: 'prices/load.py', text: 'import requests\n' }];
    const parse = (text: string): unknown => JSON.parse(text);

    // w1 runs a brick, so the scan starts w2
    const [slept, scanned] = await Promise.all([run(pool, 'fake.sleep'), pool.scanCode({ files }, NEVER).then(parse)]);
    expect(slept).toBe('w1 call 1 fake.sleep');
    expect(scanned).toEqual({ method: SCAN_CODE, worker: 'w2', files: ['prices/load.py'], modules: null });
    // Both idle: w1 would go first, but w2 scanned code
    await expect(pool.scanCode({ files, modules: ['helpers'] }, NEVER).then(parse)).resolves.toEqual({
      method: SCAN_CODE, worker: 'w2', files: ['prices/load.py'], modules: ['helpers'],
    });
  });

  it('runs Compute through the router on the pool', async () => {
    const { pool } = poolOf();
    const store = new ObjectStore({ indexedDB: new IDBFactory(), persist: async () => true });
    const router = createRouter({ store, hosts: new Map([['_root.lib/pyodide', pool]]), library: [libraryBrick('fake', 'ok', brickMeta({}, {}))] });
    const { port1, port2 } = new MessageChannel();
    const stop = serve(port2, router);
    const client = new Client(port1);
    cleanups.push(() => {
      client.close();
      stop();
      port1.close();
      port2.close();
      store.close();
    });

    await expect(client.unary('mq.faasd.FunctionService/Compute', { functionId: '_root.lib/fake/ok' })).resolves.toMatchObject({
      functionId: '_root.lib/fake/ok', logs: [{ message: 'w1 call 1 fake.ok' }],
    });
  });
});

describe('pools that share seats', () => {
  it('start another worker only on a free seat, and run the rest in the workers they have', async () => {
    const seats = lockSeats(new FakeLocks(), 1);
    const { pool, workers } = poolOf({ workerLimit: 3, seats });
    const logs = await Promise.all(Array.from({ length: 3 }, () => run(pool, 'fake.sleep')));
    expect(workers.spawned).toEqual(['w1']);
    expect(logs).toEqual(['w1 call 1 fake.sleep', 'w1 call 2 fake.sleep', 'w1 call 3 fake.sleep']);
  });

  it('run no more workers together than the seats, and an idle worker gives its seat to a pool with none', async () => {
    const locks = new FakeLocks();
    const seats = lockSeats(locks, 2);
    const a = poolOf({ workerLimit: 2, seats, yieldMilliseconds: 0 });
    const b = poolOf({ workerLimit: 2, seats, yieldMilliseconds: 0 });
    const ran = Promise.all(Array.from({ length: 4 }, () => run(a.pool, 'fake.sleep')));
    await a.workers.started('fake.sleep');
    await vi.waitFor(() => expect(a.workers.spawned).toEqual(['w1', 'w2']));
    // B has no worker and no seat is free: it waits, and starts none
    const waited = run(b.pool, 'fake.ok');
    await ran;
    expect(b.workers.spawned).toEqual([]);
    // Once A's are idle, one gives its seat to B
    expect(await waited).toBe('w1 call 1 fake.ok');
    expect(a.workers.terminated).toHaveLength(1);
    expect(a.pool.describe()).toMatch(/^1 of 2 workers/);
    expect(locks.holding()).toHaveLength(2);
  });

  it('keep their idle workers while no pool waits for a seat', async () => {
    const seats = lockSeats(new FakeLocks(), 2);
    const { pool, workers } = poolOf({ workerLimit: 2, seats, yieldMilliseconds: 0 });
    await Promise.all([run(pool, 'fake.sleep'), run(pool, 'fake.sleep')]);
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(workers.terminated).toEqual([]);
    expect(pool.describe()).toMatch(/^2 of 2 workers/);
  });

  it("say while a brick waits for another pool's seat, which the engine's timeout doesn't count, and not while a free worker takes it", async () => {
    const seats = lockSeats(new FakeLocks(), 1);
    const a = poolOf({ workerLimit: 1, seats, yieldMilliseconds: 0 });
    const b = poolOf({ workerLimit: 1, seats });
    const told: [string, boolean][] = [];
    const say = (who: string) => (waits: boolean) => void told.push([who, waits]);
    // A's first brick waits for its first worker's seat; its next one finds that worker idle
    await a.pool.compute(brick('fake.ok'), NEVER, [], say('a1'));
    await a.pool.compute(brick('fake.ok'), NEVER, [], say('a2'));
    expect(told).toEqual([['a1', true], ['a1', false]]);
    // B's waits until A's idle worker gives its seat up
    const waited = b.pool.compute(brick('fake.ok'), NEVER, [], say('b'));
    expect(told.at(-1)).toEqual(['b', true]);
    expect(logOf(await waited)).toBe('w1 call 1 fake.ok');
    expect(told.slice(2)).toEqual([['b', true], ['b', false]]);
  });

  it("say while a brick waits for a new worker's start, with no seats too, and not on a worker that has started", async () => {
    const { pool } = poolOf({ workerLimit: 1 });
    const told: [string, boolean][] = [];
    const say = (who: string) => (waits: boolean) => void told.push([who, waits]);
    await pool.compute(brick('fake.ok'), NEVER, [], say('first'));
    await pool.compute(brick('fake.ok'), NEVER, [], say('second'));
    expect(told).toEqual([['first', true], ['first', false]]);
  });

  it("say while a metadata read waits for a new worker's start, as a brick does", async () => {
    const { pool } = poolOf({ workerLimit: 1 });
    const told: boolean[] = [];
    await pool.extractTmpFnMetadata(create(ExtractTmpFnMetadataRequestSchema, { code: 'def handle(): ...' }), NEVER, (waits) => void told.push(waits));
    expect(told).toEqual([true, false]);
  });

  it('stop waiting for a seat when the pool closes, failing the call', async () => {
    const seats = lockSeats(new FakeLocks(), 1);
    const a = poolOf({ workerLimit: 1, seats, yieldMilliseconds: 60_000 });
    const b = poolOf({ workerLimit: 1, seats });
    await run(a.pool, 'fake.ok');
    const waited = run(b.pool, 'fake.ok');
    await vi.waitFor(async () => expect(await seats.wanted()).toBe(true));
    b.pool.close();
    await expect(waited).rejects.toMatchObject({ code: Code.CANCELLED });
    await vi.waitFor(async () => expect(await seats.wanted()).toBe(false));
    expect(b.workers.spawned).toEqual([]);
  });
});

describe('the spawner port', () => {
  const PYODIDE = '_root.lib/pyodide';

  // A worker thread as the window starts a Web Worker
  const windowWorker = (worker: Worker): WindowWorker => ({
    postMessage: (message, transfer) => worker.postMessage(message, transfer as TransferListItem[]),
    terminate: () => void worker.terminate(),
    addEventListener: (_type, listener) => worker.on('error', (err) => listener(Object.assign(new Event('error'), { message: err.message }))),
  });

  // The workers the window started, and `<worker> <brick>` for each brick that started in them
  function connected(): { spawner: RuntimeSpawner; threads: Worker[]; running: string[] } {
    const threads: Worker[] = [];
    const running: string[] = [];
    const { port1, port2 } = new MessageChannel();
    const stop = startRuntimeWorkers(port1, {
      [PYODIDE]: () => {
        const name = `w${threads.length + 1}`;
        const worker = thread(name);
        threads.push(worker);
        worker.on('message', (message: string) => running.push(`${name} ${message.replace('running ', '')}`));
        return windowWorker(worker);
      },
    });
    const spawner = new RuntimeSpawner();
    spawner.connect(port2);
    cleanups.push(() => {
      stop();
      port1.close();
      port2.close();
    });
    return { spawner, threads, running };
  }

  const poolOn = (spawn: () => RuntimeWorker, options: Partial<WorkerPoolOptions> = {}): WorkerPool => {
    const pool = new WorkerPool({ spawn, assets: ASSETS, workerLimit: 1, graceMilliseconds: GRACE, ...options });
    pools.push(pool);
    return pool;
  };

  it('starts workers in the window, which tells the monoserver when one crashes', async () => {
    const { spawner, threads } = connected();
    const pool = poolOn(() => spawner.spawn(PYODIDE));

    await expect(run(pool, 'fake.ok')).resolves.toBe('w1 call 1 fake.ok');
    await expect(errorOf(run(pool, 'fake.crash'))).resolves.toMatchObject({ code: Code.INTERNAL, message: 'the runtime worker stopped: w1 crashed' });
    await expect(run(pool, 'fake.ok')).resolves.toBe('w2 call 1 fake.ok');
    expect(threads).toHaveLength(2);
  });

  it('terminates a worker in the window when the monoserver asks', async () => {
    const { spawner, threads, running } = connected();
    const pool = poolOn(() => spawner.spawn(PYODIDE), { interrupts: false });
    const controller = new AbortController();

    const call = run(pool, 'fake.wait', controller.signal);
    await expect.poll(() => running).toEqual(['w1 fake.wait']);
    const exited = new Promise((resolve) => threads[0]!.once('exit', resolve));
    controller.abort();
    await expect(errorOf(call)).resolves.toMatchObject({ name: 'AbortError' });
    await exited;
  });

  it('fails the call when the window has no worker for the runtime, or no window is connected', async () => {
    const { spawner } = connected();

    await expect(errorOf(run(poolOn(() => spawner.spawn('_root.lib/other')), 'fake.ok'))).resolves.toMatchObject({
      code: Code.INTERNAL, message: 'the runtime worker stopped: the app has no worker for the runtime _root.lib/other',
    });
    const alone = new RuntimeSpawner();
    await expect(errorOf(run(poolOn(() => alone.spawn(PYODIDE)), 'fake.ok'))).resolves.toMatchObject({
      code: Code.INTERNAL, message: 'the runtime worker stopped: no window is connected to start runtime workers in',
    });
  });
});
