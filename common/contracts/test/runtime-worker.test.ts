// Both ends of the spawner port, over a MessageChannel, with fake workers in the window: the
// monoserver's RuntimeSpawner asks, and startRuntimeWorkers starts each worker and passes it its
// port with CONNECT, terminates it, and reports one that stops by itself. A worker may start from
// assets the monoserver names, an earlier release's.

import type { MessagePort } from 'node:worker_threads';
import { afterEach, describe, expect, it } from 'vitest';
import { Client, CONNECT, serve } from '../src/rpc.ts';
import { RuntimeSpawner, startRuntimeWorkers, type SpawnOptions, type WindowWorker } from '../src/runtime-worker.ts';

const PYODIDE = '_root.lib/pyodide';

// A worker in the window, which serves an echo on the port CONNECT brings
class FakeWorker implements WindowWorker {
  terminated = false;
  private readonly errors: ((event: Event) => void)[] = [];
  private stop = (): void => {};

  postMessage(message: unknown, transfer: unknown[]): void {
    const [port] = transfer as MessagePort[];
    if (message === CONNECT && port !== undefined) {
      this.stop = serve(port, { unary: async (method, body) => ({ method, body }), stream: async function* () {} });
      cleanups.push(() => port.close());
    }
  }

  terminate(): void {
    this.terminated = true;
    this.stop();
  }

  addEventListener(_type: 'error', listener: (event: Event) => void): void {
    this.errors.push(listener);
  }

  fail(message: string): void {
    this.errors.forEach((listener) => listener(Object.assign(new Event('error'), { message })));
  }
}

let cleanups: (() => void)[] = [];

afterEach(() => {
  cleanups.forEach((cleanup) => cleanup());
  cleanups = [];
});

// A spawner connected to a new window that starts FakeWorkers for Pyodide, and fails to start R's
function connected(spawner = new RuntimeSpawner()): { spawner: RuntimeSpawner; workers: FakeWorker[]; options: SpawnOptions[]; stop: () => void } {
  const workers: FakeWorker[] = [];
  const options: SpawnOptions[] = [];
  const { port1, port2 } = new MessageChannel();
  const stop = startRuntimeWorkers(port1, {
    [PYODIDE]: (given) => {
      const worker = new FakeWorker();
      workers.push(worker);
      options.push(given);
      return worker;
    },
    '_root.lib/r': () => {
      throw new Error('blocked by the CSP');
    },
  });
  spawner.connect(port2);
  cleanups.push(() => {
    stop();
    port1.close();
    port2.close();
  });
  return { spawner, workers, options, stop };
}

const pending = Symbol('pending');
const settled = (promise: Promise<unknown>): Promise<unknown> =>
  Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(pending), 20))]);

describe('the spawner port', () => {
  it('starts a worker in the window, which serves its methods on the port the monoserver keeps', async () => {
    const { spawner, workers } = connected();

    const worker = spawner.spawn(PYODIDE);
    const client = new Client(worker.port);
    cleanups.push(() => client.close());
    await expect(client.unary('mq.faasd.WorkerService/Compute', new Uint8Array([1, 2]))).resolves.toEqual({
      method: 'mq.faasd.WorkerService/Compute', body: new Uint8Array([1, 2]),
    });
    expect(workers).toHaveLength(1);
    await expect(settled(worker.exited)).resolves.toBe(pending);
  });

  it('starts a worker from the assets the monoserver names, or its own', async () => {
    const { spawner, workers, options } = connected();
    spawner.spawn(PYODIDE, { assets: 'https://app.test/pyodide/aaaa/' });
    spawner.spawn(PYODIDE);
    await expect.poll(() => workers).toHaveLength(2);
    expect(options).toEqual([{ assets: 'https://app.test/pyodide/aaaa/' }, {}]);
  });

  it("says which workers run the user's own bricks, whose requests may carry the secrets' placeholders", async () => {
    const { spawner, workers, options } = connected();
    spawner.spawn(PYODIDE, { egress: true });
    spawner.spawn(PYODIDE, { egress: false });
    await expect.poll(() => workers).toHaveLength(2);
    expect(options).toEqual([{ egress: true }, {}]);
  });

  it('terminates a worker the monoserver terminates, which is no exit', async () => {
    const { spawner, workers } = connected();

    const worker = spawner.spawn(PYODIDE);
    const client = new Client(worker.port);
    cleanups.push(() => client.close());
    await client.unary('Ping', {});
    worker.terminate();
    await expect.poll(() => workers[0]?.terminated).toBe(true);
    await expect(settled(worker.exited)).resolves.toBe(pending);
  });

  it('reports a worker that fails, and terminates it', async () => {
    const { spawner, workers } = connected();

    const worker = spawner.spawn(PYODIDE);
    await expect.poll(() => workers).toHaveLength(1);
    workers[0]!.fail('out of memory');
    await expect(worker.exited).resolves.toBe('out of memory');
    expect(workers[0]!.terminated).toBe(true);
  });

  it('reports a runtime the window has no worker for, or whose worker fails to start, and spawns with no window connected', async () => {
    const { spawner } = connected();

    await expect(spawner.spawn('_root.lib/julia').exited).resolves.toBe('the app has no worker for the runtime _root.lib/julia');
    await expect(spawner.spawn('_root.lib/r').exited).resolves.toBe('blocked by the CSP');
    await expect(spawner.spawn('toString').exited).resolves.toBe('the app has no worker for the runtime toString');
    expect(spawner.connected).toBe(true);
    const alone = new RuntimeSpawner();
    expect(alone.connected).toBe(false);
    await expect(alone.spawn(PYODIDE).exited).resolves.toBe('no window is connected to start runtime workers in');
  });

  it('starts a worker asked for before the first window connects once it does, where the spawner waits for one', async () => {
    const spawner = new RuntimeSpawner({ waitForWindowMs: 60_000 });
    const worker = spawner.spawn(PYODIDE, { assets: 'https://app.test/pyodide/aaaa/' });
    const dropped = spawner.spawn(PYODIDE);
    dropped.terminate();
    await expect(settled(worker.exited)).resolves.toBe(pending);

    const { workers, options } = connected(spawner);
    const client = new Client(worker.port);
    cleanups.push(() => client.close());
    await expect(client.unary('Ping', new Uint8Array([3]))).resolves.toEqual({ method: 'Ping', body: new Uint8Array([3]) });
    expect(workers).toHaveLength(1);
    expect(options).toEqual([{ assets: 'https://app.test/pyodide/aaaa/' }]);
    await expect(settled(dropped.exited)).resolves.toBe(pending);
  });

  it('exits a worker asked for before any window connects once the wait for one is over', async () => {
    const spawner = new RuntimeSpawner({ waitForWindowMs: 10 });
    const worker = spawner.spawn(PYODIDE);
    await expect(worker.exited).resolves.toBe('no window is connected to start runtime workers in');

    const { workers } = connected(spawner);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(workers).toHaveLength(0);
  });

  it("terminates the window's workers when it stops, and starts new ones in the window connected last", async () => {
    const first = connected();
    first.spawner.spawn(PYODIDE);
    await expect.poll(() => first.workers).toHaveLength(1);
    first.stop();
    expect(first.workers[0]!.terminated).toBe(true);

    const second = connected(first.spawner);
    first.spawner.spawn(PYODIDE);
    await expect.poll(() => second.workers).toHaveLength(1);
    expect(first.workers).toHaveLength(1);
  });
});
