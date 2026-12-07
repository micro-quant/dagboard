// The frame's program, run from FRAME_PROGRAM's text, as the frame runs it, against a
// frame of stubs: it answers ready, runs each host from the worker script in a classic worker that
// imports it, or in a module worker from a data: URL where no worker starts from a blob: URL,
// prestarts one before its port comes, relays the host's RPC, gives Start its own interrupt buffer
// where it's isolated, and answers Interrupt.
import { afterEach, describe, expect, it } from 'vitest';
import { Client, Code, CONNECT, RpcError } from '@microquant/contracts/rpc';
import { INTERRUPT_RUNTIME_WORKER, SIGINT, START_RUNTIME_WORKER } from '@microquant/contracts/runtime-worker';
import { PRESTART, PYODIDE_LOADED } from '../src/assets.ts';
import { decodeAnswer, EGRESS } from '../src/egress.ts';
import { FRAME_PROGRAM, type FromFrame, type ToFrame } from '../src/frame.ts';
import { PORT_GLOBAL } from '../src/frame-document.ts';
import { RELAY } from '../src/relay.ts';

let ports: MessagePort[] = [];

afterEach(() => {
  ports.forEach((port) => port.close());
  ports = [];
});

function channel(): MessageChannel {
  const created = new MessageChannel();
  ports.push(created.port1, created.port2);
  return created;
}

// A worker the frame starts, which records what it's sent
class FakeWorker extends EventTarget {
  readonly sent: { data: unknown; transfer: Transferable[] }[] = [];
  readonly url: string;
  readonly options: WorkerOptions;
  terminated = false;

  constructor(url: string, options: WorkerOptions) {
    super();
    this.url = url;
    this.options = options;
  }

  postMessage(data: unknown, transfer: Transferable[] = []): void {
    this.sent.push({ data, transfer });
  }

  terminate(): void {
    this.terminated = true;
  }
}

interface FrameOptions {
  origin?: string;
  isolated?: boolean;
  failWorker?: boolean;
  /** Whether a worker starts from a blob: URL, which WebKit's don't in the frame. Default: true. */
  blobWorkers?: boolean;
  /** The frame's fetch, which sends the requests that carry a secret's placeholder. */
  fetch?: typeof globalThis.fetch;
}

// Runs the program in a frame of stubs: the window's end of its port, its workers and its blobs
function frame({ origin = 'null', isolated = true, failWorker = false, blobWorkers = true, fetch }: FrameOptions = {}) {
  const { port1: window, port2 } = channel();
  const workers: FakeWorker[] = [];
  const probes: FakeWorker[] = [];
  const blobs = new Map<string, Blob>();
  const Worker = class extends FakeWorker {
    constructor(url: string, options: WorkerOptions) {
      if (failWorker) {
        throw new Error('workers are not allowed here');
      }
      super(url, options);
      if (options.name === 'probe') {
        // The worker that tells whether one starts from a blob: URL: it posts, or fails to load
        probes.push(this);
        setTimeout(() => this.dispatchEvent(blobWorkers ? new MessageEvent('message', { data: 0 }) : new Event('error', { cancelable: true })));
      } else {
        workers.push(this);
      }
    }
  };
  const URL = {
    createObjectURL(blob: Blob) {
      const url = `blob:null/${blobs.size + 1}`;
      blobs.set(url, blob);
      return url;
    },
  };
  const scope = { origin, crossOriginIsolated: isolated, [PORT_GLOBAL]: port2, fetch };
  const received: FromFrame[] = [];
  window.onmessage = ({ data }: MessageEvent<FromFrame>) => received.push(data);
  new Function('self', 'Worker', 'URL', FRAME_PROGRAM)(scope, Worker, URL);
  const post = (message: ToFrame, transfer: Transferable[] = []) => window.postMessage(message, transfer);
  return { post, received, workers, probes, blobs };
}

// Starts a host in the frame, and connects it, as the window does: the monoserver's end of its port, and the worker
async function startHost(started: ReturnType<typeof frame>, id = 1, core?: string) {
  const rpc = channel();
  const files = channel();
  started.post({ type: 'start', id, assets: 'https://app.test/pyodide/0123/', ...(core !== undefined && { core }) }, [files.port2]);
  started.post({ type: 'connect', id }, [rpc.port2]);
  await expect.poll(() => started.workers.length).toBeGreaterThanOrEqual(id);
  const worker = started.workers[id - 1]!;
  await expect.poll(() => worker.sent.length).toBe(2);
  // The host's end of the relayed port: it answers what it's asked, when the test says
  const inner = worker.sent[1]!.transfer[0] as MessagePort;
  ports.push(inner);
  const calls: { id: number; method: string; body: unknown }[] = [];
  inner.onmessage = ({ data }) => calls.push(data);
  const answer = (id: number, value: unknown) => inner.postMessage({ kind: 'result', id, value });
  const client = new Client(rpc.port1);
  return { client, calls, answer, worker, files: files.port1 };
}

describe("the Pyodide hosts' frame's program", () => {
  it('says it is ready, with whether its origin is opaque and whether it is isolated', async () => {
    const opaque = frame();
    const notIsolated = frame({ isolated: false });
    const appOrigin = frame({ origin: 'https://app.test' });
    await expect.poll(() => [opaque.received, notIsolated.received, appOrigin.received]).toEqual([
      [{ type: 'ready', opaque: true, isolated: true }],
      [{ type: 'ready', opaque: true, isolated: false }],
      [{ type: 'ready', opaque: false, isolated: false }],
    ]);
  });

  it('runs a host in a classic worker that imports the worker script, and gives it its files, then its port', async () => {
    const started = frame();
    started.post({ type: 'script', text: 'export {};' });
    const { worker, files } = await startHost(started);

    expect(worker.options).toEqual({ name: 'pyodide' });
    expect(started.probes[0]!.terminated).toBe(true);
    const [, module, bootstrap] = [...started.blobs.values()];
    await expect(module!.text()).resolves.toBe('export {};');
    expect(started.blobs.get(worker.url)).toBe(bootstrap);
    await expect(bootstrap!.text()).resolves.toContain('import("blob:null/2")');
    expect(worker.sent[0]!.data).toEqual({ type: RELAY, assets: 'https://app.test/pyodide/0123/' });
    expect(worker.sent[0]!.transfer).toHaveLength(1);
    expect(worker.sent[0]!.transfer[0]).not.toBe(files);
    expect(worker.sent[1]!.data).toBe(CONNECT);
    expect(worker.sent[1]!.transfer).toHaveLength(1);
  });

  it('runs a host in a module worker from a data: URL where no worker starts from a blob: URL, and tells it to import from data: URLs', async () => {
    const started = frame({ blobWorkers: false });
    const text = "export const greeting = 'héllo';";
    started.post({ type: 'script', text });
    const { worker } = await startHost(started);
    const second = await startHost(started, 2);

    expect(started.probes).toHaveLength(1);
    expect(started.probes[0]!.terminated).toBe(true);
    expect(worker.options).toEqual({ type: 'module', name: 'pyodide' });
    expect(worker.url).toMatch(/^data:text\/javascript;base64,/);
    expect(Buffer.from(worker.url.split(',')[1]!, 'base64').toString('utf8')).toBe(text);
    expect(second.worker.url).toBe(worker.url);
    expect(worker.sent[0]!.data).toEqual({ type: RELAY, assets: 'https://app.test/pyodide/0123/', scripts: 'data' });
    expect(worker.sent[1]!.data).toBe(CONNECT);
  });

  it("names in RELAY the folder of Pyodide's own files that the start names, outside the assets", async () => {
    const started = frame();
    started.post({ type: 'script', text: 'export {};' });
    const cdn = 'https://cdn.jsdelivr.net/pyodide/v314.0.7/full/';
    const { worker } = await startHost(started, 1, cdn);
    expect(worker.sent[0]!.data).toEqual({ type: RELAY, assets: 'https://app.test/pyodide/0123/', core: cdn });
  });

  it("holds the messages that come before the script's module has loaded, and then gives them to it", async () => {
    const started = frame();
    started.post({ type: 'script', text: 'export {};' });
    const { worker } = await startHost(started);
    const source = await started.blobs.get(worker.url)!.text();

    // The bootstrap, with an import the test resolves
    const scope = new EventTarget();
    let load!: () => void;
    const loading = new Promise<void>((resolve) => (load = resolve));
    new Function('self', 'load', source.replace(/\bimport\(/, 'load('))(scope, () => loading);
    const { port1, port2 } = channel();
    scope.dispatchEvent(new MessageEvent('message', { data: 'first', ports: [port1] }));
    scope.dispatchEvent(new MessageEvent('message', { data: 'second' }));
    const delivered: { data: unknown; ports: readonly MessagePort[] }[] = [];
    // The module's listener, added as it loads
    scope.addEventListener('message', (event) => delivered.push({ data: (event as MessageEvent).data, ports: (event as MessageEvent).ports }));
    expect(delivered).toEqual([]);
    load();
    await expect.poll(() => delivered.length).toBe(2);
    expect(delivered).toEqual([{ data: 'first', ports: [port1] }, { data: 'second', ports: [] }]);
    scope.dispatchEvent(new MessageEvent('message', { data: 'third', ports: [port2] }));
    expect(delivered).toHaveLength(3);
  });

  it('hides importScripts from the classic worker, by which Pyodide 314 refuses one', async () => {
    const started = frame();
    started.post({ type: 'script', text: 'export {};' });
    const { worker } = await startHost(started);
    const source = await started.blobs.get(worker.url)!.text();

    // A worker's scope, which inherits importScripts as Chromium's does
    class Scope extends EventTarget {
      importScripts(): void {}
    }
    const scope = new Scope();
    new Function('self', 'load', source.replace(/\bimport\(/, 'load('))(scope, () => new Promise(() => {}));
    expect(typeof scope.importScripts).toBe('undefined');
  });

  it('relays the RPC, gives Start its interrupt buffer, and interrupts only a call that runs', async () => {
    const started = frame();
    started.post({ type: 'script', text: 'export {};' });
    const { client, calls, answer } = await startHost(started);

    const start = client.unary(START_RUNTIME_WORKER, { runtime: 'pyodide' });
    await expect.poll(() => calls.length).toBe(1);
    const { interrupt } = calls[0]!.body as { interrupt: Uint8Array };
    expect(calls[0]).toMatchObject({ method: START_RUNTIME_WORKER, body: { runtime: 'pyodide', interrupt: expect.any(Uint8Array) } });
    expect(interrupt.buffer).toBeInstanceOf(SharedArrayBuffer);
    answer(calls[0]!.id, {});
    await expect(start).resolves.toEqual({});

    // No call runs: Interrupt does nothing
    await expect(client.unary(INTERRUPT_RUNTIME_WORKER, {})).resolves.toEqual({});
    expect(interrupt[0]).toBe(0);

    const compute = client.unary('mq.Worker/Compute', { fn: 'probe' });
    await expect.poll(() => calls.length).toBe(2);
    expect(calls[1]).toMatchObject({ method: 'mq.Worker/Compute', body: { fn: 'probe' } });
    await expect(client.unary(INTERRUPT_RUNTIME_WORKER, {})).resolves.toEqual({});
    expect(interrupt[0]).toBe(SIGINT);
    // The host never sees Interrupt, and the buffer is clear before the call's answer comes back
    answer(calls[1]!.id, { error: 'KeyboardInterrupt' });
    await expect(compute).resolves.toEqual({ error: 'KeyboardInterrupt' });
    expect(interrupt[0]).toBe(0);
    expect(calls.map(({ method }) => method)).toEqual([START_RUNTIME_WORKER, 'mq.Worker/Compute']);
  });

  it("gives a host that runs the user's own bricks a port for its requests with a placeholder, which it sends as the window resolves them", async () => {
    const sent: string[] = [];
    const fetch = (async (url: string) => {
      sent.push(url);
      return new Response('key=s3cr3t', { status: 200 });
    }) as unknown as typeof globalThis.fetch;
    const started = frame({ fetch });
    started.post({ type: 'script', text: 'export {};' });
    const files = channel();
    started.post({ type: 'start', id: 1, assets: 'https://app.test/pyodide/0123/' }, [files.port2]);
    started.post({ type: 'connect', id: 1, egress: true }, [channel().port2]);
    await expect.poll(() => started.workers[0]?.sent.length).toBe(3);
    const worker = started.workers[0]!;
    expect(worker.sent.map(({ data }) => data)).toEqual([{ type: RELAY, assets: 'https://app.test/pyodide/0123/' }, { type: EGRESS }, CONNECT]);
    const egress = worker.sent[1]!.transfer[0] as MessagePort;
    ports.push(egress);

    // The worker asks, the frame asks the window, which puts the value in, and the frame sends it
    const control = new SharedArrayBuffer(8);
    const state = new Int32Array(control);
    egress.postMessage({ id: 1, request: { method: 'GET', url: 'https://api.example/q?key=mqsec_x', headers: [] }, control });
    await expect.poll(() => started.received.find((message) => message.type === 'egress')).toBeDefined();
    const ask = started.received.find((message) => message.type === 'egress')!;
    expect(ask).toMatchObject({ type: 'egress', id: 1, request: { url: 'https://api.example/q?key=mqsec_x' } });
    started.post({ type: 'egress', ask: (ask as { ask: number }).ask, resolution: { request: { method: 'GET', url: 'https://api.example/q?key=s3cr3t', headers: [] }, redact: [['s3cr3t', 'mqsec_x']] } });
    await expect.poll(() => Atomics.load(state, 0)).toBe(1);
    const data = new SharedArrayBuffer(Atomics.load(state, 1));
    egress.postMessage({ id: 1, data });
    await expect.poll(() => Atomics.load(state, 0)).toBe(2);
    expect(sent).toEqual(['https://api.example/q?key=s3cr3t']);
    const answer = decodeAnswer(new Uint8Array(data).slice());
    expect(answer).toMatchObject({ status: 200, url: 'https://api.example/q?key=mqsec_x' });
    expect(new TextDecoder().decode((answer as { body: Uint8Array }).body)).toBe('key=mqsec_x');
  });

  it("gives no such port to a host that runs bricks from outside, nor where the frame isn't isolated", async () => {
    for (const [options, egress] of [[{}, false], [{ isolated: false }, true]] as const) {
      const started = frame(options);
      started.post({ type: 'script', text: 'export {};' });
      started.post({ type: 'start', id: 1, assets: 'https://app.test/pyodide/0123/' }, [channel().port2]);
      started.post({ type: 'connect', id: 1, egress }, [channel().port2]);
      await expect.poll(() => started.workers[0]?.sent.length).toBe(2);
      expect(started.workers[0]!.sent.map(({ data }) => data)).toEqual([{ type: RELAY, assets: 'https://app.test/pyodide/0123/' }, CONNECT]);
    }
  });

  it("fails Interrupt as unimplemented, and leaves Start as it is, where it isn't isolated", async () => {
    const started = frame({ isolated: false });
    started.post({ type: 'script', text: 'export {};' });
    const { client, calls, answer } = await startHost(started);

    const start = client.unary(START_RUNTIME_WORKER, { runtime: 'pyodide' });
    await expect.poll(() => calls.length).toBe(1);
    expect(calls[0]!.body).toEqual({ runtime: 'pyodide' });
    const interrupt = client.unary(INTERRUPT_RUNTIME_WORKER, {});
    await expect(interrupt).rejects.toBeInstanceOf(RpcError);
    await expect(interrupt).rejects.toMatchObject({ code: Code.UNIMPLEMENTED });
    answer(calls[0]!.id, {});
    await expect(start).resolves.toEqual({});
  });

  it('says when a host has loaded Pyodide, and when its worker fails, and stops it', async () => {
    const started = frame();
    started.post({ type: 'script', text: 'export {};' });
    const { worker } = await startHost(started, 1);

    worker.dispatchEvent(new MessageEvent('message', { data: PYODIDE_LOADED }));
    worker.dispatchEvent(new MessageEvent('message', { data: 'something else' }));
    worker.dispatchEvent(Object.assign(new Event('error', { cancelable: true }), { message: 'Uncaught SyntaxError' }));
    await expect.poll(() => started.received.slice(1)).toEqual([
      { type: 'loaded', id: 1 },
      { type: 'exit', id: 1, message: 'Uncaught SyntaxError' },
    ]);
    expect(worker.terminated).toBe(true);
  });

  it('stops a host when the window terminates it', async () => {
    const started = frame();
    started.post({ type: 'script', text: 'export {};' });
    const { worker } = await startHost(started, 1);
    const second = await startHost(started, 2);

    started.post({ type: 'terminate', id: 1 });
    await expect.poll(() => worker.terminated).toBe(true);
    expect(second.worker.terminated).toBe(false);
  });

  it('prestarts a host before the monoserver connects to it, with its files, then the Prestart, then its port', async () => {
    const started = frame();
    started.post({ type: 'script', text: 'export {};' });
    const files = channel();
    started.post({ type: 'start', id: 1, assets: 'https://app.test/pyodide/0123/', prestart: 'https://app.test/pyodide/0123/' }, [files.port2]);
    await expect.poll(() => started.workers[0]?.sent.length).toBe(2);
    const worker = started.workers[0]!;
    expect(worker.sent.map(({ data }) => data)).toEqual([
      { type: RELAY, assets: 'https://app.test/pyodide/0123/' },
      { kind: PRESTART, assets: 'https://app.test/pyodide/0123/' },
    ]);

    const rpc = channel();
    started.post({ type: 'connect', id: 1 }, [rpc.port2]);
    await expect.poll(() => worker.sent.length).toBe(3);
    expect(worker.sent[2]!.data).toBe(CONNECT);
    const inner = worker.sent[2]!.transfer[0] as MessagePort;
    ports.push(inner);
    inner.onmessage = ({ data }) => inner.postMessage({ kind: 'result', id: data.id, value: { echoed: data.method } });
    await expect(new Client(rpc.port1).unary('a.Service/Method', {})).resolves.toEqual({ echoed: 'a.Service/Method' });
  });

  it('starts no host before the script, nor outside an opaque origin, nor where it may start no worker', async () => {
    const noScript = frame();
    const appOrigin = frame({ origin: 'https://app.test' });
    appOrigin.post({ type: 'script', text: 'export {};' });
    const noWorkers = frame({ failWorker: true });
    noWorkers.post({ type: 'script', text: 'export {};' });
    for (const started of [noScript, appOrigin, noWorkers]) {
      const rpc = channel();
      const files = channel();
      started.post({ type: 'start', id: 7, assets: 'https://app.test/pyodide/0123/' }, [files.port2]);
      started.post({ type: 'connect', id: 7 }, [rpc.port2]);
    }

    const exits = () => [noScript, appOrigin, noWorkers].map(({ received }) => received.find(({ type }) => type === 'exit'));
    await expect.poll(exits).toEqual([
      { type: 'exit', id: 7, message: "the Pyodide hosts' frame has no worker script" },
      { type: 'exit', id: 7, message: "the Pyodide hosts' frame isn't in an opaque origin" },
      { type: 'exit', id: 7, message: 'workers are not allowed here' },
    ]);
  });
});
