// The Pyodide hosts' frame in the app. The plugin: `vite dev` serves
// @microquant/pyodide-host's frame document at <base>pyodide-frame.html, with the frame's headers,
// and the build writes it there. The window: framedHosts adds the frame when the first host starts,
// or at once, sends it the frame's program, which runs from FRAME_PROGRAM's text in a frame of stubs here, and
// the hosts' script, starts each host in it with the port its files come on, which the window
// fetches, at once for a host it prestarts, and connects it with its port, and refuses a frame it can read, one that isn't in an opaque origin, and one that
// doesn't answer. A frame it can read, which its server sent without its headers, is reported once.
// A host that starts after a frame failed to start opens another. A prestarted host that failed
// before the monoserver connected it says why once it does.
// Where Pyodide's own files come from jsDelivr, the window fetches those for the hosts too, checked.
// A host may start from another folder under the app's pyodide/, an earlier environment release's.
// A host that runs the user's own bricks sends its requests that carry a secret's placeholder
// through the frame, which asks the window for the values: the window answers only for such a host,
// and only with `egress`.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, CONNECT, serve } from '@microquant/contracts/rpc';
import { START_RUNTIME_WORKER, type WindowWorker } from '@microquant/contracts/runtime-worker';
import { PRESTART, type Prestart, PYODIDE_LOADED } from '@microquant/pyodide-host/assets';
import { FRAME_DOCUMENT, FRAME_LOAD, FRAME_POLICY, PORT_GLOBAL } from '@microquant/pyodide-host/frame-document';
import { decodeAnswer, EGRESS, type EgressRequest } from '@microquant/pyodide-host/egress';
import { RELAY, relayFetch } from '@microquant/pyodide-host/relay';
import { build, createServer, type InlineConfig } from 'vite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { framedHosts, isFolderUnder, NO_EGRESS, type FramedHostsOptions } from '../src/pyodide-frame.ts';
import { headers, ISOLATION } from '../vite/headers.ts';
import { PYODIDE_FRAME_FILE, pyodideFrame } from '../vite/pyodide-frame.ts';

describe('the Pyodide frame plugin', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'pyodide-frame-'));
    mkdirSync(join(root, 'app'), { recursive: true });
    writeFileSync(join(root, 'app', 'index.html'), '<!doctype html><script type="module" src="./main.js"></script>');
    writeFileSync(join(root, 'app', 'main.js'), 'console.log("app");');
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const config = (): InlineConfig => ({
    root: join(root, 'app'),
    base: '/app/',
    configFile: false,
    logLevel: 'silent',
    plugins: [headers(), pyodideFrame()],
    build: { outDir: join(root, 'dist') },
    server: { port: 0, host: '127.0.0.1' },
  });

  it('serves the frame document at <base>pyodide-frame.html in vite dev, with its own headers', async () => {
    expect(PYODIDE_FRAME_FILE).toBe('pyodide-frame.html');
    const server = await createServer(config());
    await server.listen();
    try {
      const url = new URL('/app/pyodide-frame.html', server.resolvedUrls!.local[0]!);
      const response = await fetch(url);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
      expect(response.headers.get('content-security-policy')).toBe(FRAME_POLICY);
      expect(response.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
      expect(response.headers.get('cross-origin-embedder-policy')).toBe(ISOLATION['Cross-Origin-Embedder-Policy']);
      await expect(response.text()).resolves.toBe(FRAME_DOCUMENT);
      // Only at the base
      const outside = await fetch(new URL('/pyodide-frame.html', url));
      expect(outside.headers.get('content-security-policy')).not.toBe(FRAME_POLICY);
      await expect(outside.text()).resolves.not.toBe(FRAME_DOCUMENT);
    } finally {
      await server.close();
    }
  });

  it('writes the frame document into the build', async () => {
    await build(config());
    expect(readFileSync(join(root, 'dist', 'pyodide-frame.html'), 'utf8')).toBe(FRAME_DOCUMENT);
  });
});

const FRAME = 'https://app.test/app/pyodide-frame.html';
const SCRIPT = 'https://app.test/app/assets/pyodide.worker-0123.js';
const ASSETS = 'https://app.test/app/pyodide/0123/';
// The folder each environment release's assets are in
const FOLDERS = 'https://app.test/app/pyodide/';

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

// A host's worker in the frame: it gets RELAY and CONNECT, as the Pyodide host does, and the test
// serves its port and fetches its files
class FakeWorker extends EventTarget {
  readonly sent: { data: unknown; ports: MessagePort[] }[] = [];
  terminated = false;

  postMessage(data: unknown, transfer: MessagePort[] = []): void {
    ports.push(...transfer);
    this.sent.push({ data, ports: transfer });
  }

  terminate(): void {
    this.terminated = true;
  }

  get connected(): MessagePort | undefined {
    return this.sent.find(({ data }) => data === CONNECT)?.ports[0];
  }

  /** The worker's fetch, once RELAY has brought its files' port. */
  get fetch(): typeof globalThis.fetch | undefined {
    const relay = this.sent.find(({ data }) => (data as { type?: string }).type === RELAY);
    const { assets, core } = (relay?.data ?? {}) as { assets: string; core?: string };
    return relay && relayFetch(relay.ports[0]!, core === undefined ? assets : [assets, core], () => Promise.reject(new Error('no network here')));
  }
}

interface FrameStubs {
  /** The frame's origin, as its header makes it. Default: opaque. */
  origin?: string;
  /** Whether the window can read the frame's document, as when its server sent no sandbox. */
  readable?: boolean;
  /** Whether the frame runs the program the window sends. */
  runs?: boolean;
  /** The frame's own fetch, which sends the requests that carry a secret's value. */
  fetch?: typeof globalThis.fetch;
}

// A document whose frames run the program that LOAD brings, as the frame's bootstrap does
function documentOf({ origin = 'null', readable = false, runs = true, fetch = () => Promise.reject(new Error('no network here')) }: FrameStubs = {}) {
  const frames: { src: string; allow: string; title: string; hidden: boolean; removed: boolean; attributes: Record<string, string> }[] = [];
  const workers: FakeWorker[] = [];
  const document = {
    createElement: () => {
      const target = new EventTarget();
      const iframe = Object.assign(target, {
        src: '', allow: '', title: '', hidden: false, removed: false, attributes: {} as Record<string, string>,
        setAttribute(name: string, value: string) {
          iframe.attributes[name] = value;
        },
        contentDocument: readable ? {} : null,
        contentWindow: {
          postMessage(data: { type: string; program: string }, _origin: string, [port]: MessagePort[]) {
            ports.push(port!);
            if (runs && data.type === FRAME_LOAD) {
              const scope = { origin, crossOriginIsolated: true, fetch, [PORT_GLOBAL]: port };
              const Worker = class extends FakeWorker {
                constructor(_url: string, options?: WorkerOptions) {
                  super();
                  if (options?.name === 'probe') {
                    // The frame's check that a worker starts from a blob: URL, as one does here
                    setTimeout(() => this.dispatchEvent(new MessageEvent('message', { data: 0 })));
                  } else {
                    workers.push(this);
                  }
                }
              };
              new Function('self', 'Worker', data.program)(scope, Worker);
            }
          },
        },
        remove() {
          iframe.removed = true;
        },
      });
      frames.push(iframe);
      return iframe;
    },
    body: {
      append(iframe: EventTarget) {
        setTimeout(() => iframe.dispatchEvent(new Event('load')));
      },
    },
  };
  return { document: document as unknown as Document, frames, workers };
}

// The window's fetch: the hosts' script, and their files, which it records
function windowFetch(scriptStatus = 200) {
  const fetched: string[] = [];
  const fetch = async (input: RequestInfo | URL): Promise<Response> => {
    const url = String(input);
    fetched.push(url);
    if (url === SCRIPT) {
      return new Response('export {};', { status: scriptStatus, statusText: scriptStatus === 200 ? 'OK' : 'Not Found' });
    }
    return new Response(`bytes of ${url}`);
  };
  return { fetch: fetch as typeof globalThis.fetch, fetched };
}

function hostsOf(stubs: FrameStubs = {}, options: Partial<FramedHostsOptions> = {}) {
  const { document, frames, workers } = documentOf(stubs);
  const { fetch, fetched } = windowFetch();
  let loaded = 0;
  const start = framedHosts({ frame: FRAME, script: SCRIPT, assets: ASSETS, document, fetch, onLoaded: () => loaded++, ...options });
  return { start, frames, workers, fetched, loaded: () => loaded };
}

// Starts a host as startRuntimeWorkers does, and gives the monoserver's end of its port and its errors
function connect(host: WindowWorker) {
  const { port1, port2 } = channel();
  const errors: string[] = [];
  host.addEventListener('error', (event) => errors.push((event as ErrorEvent).message));
  host.postMessage(CONNECT, [port2]);
  return { port: port1, errors };
}

describe('framedHosts', () => {
  it('adds the frame, hidden and isolated, when the first host starts, and only once', async () => {
    const { start, frames, workers } = hostsOf();
    expect(frames).toEqual([]);

    connect(start());
    connect(start());
    expect(frames).toHaveLength(1);
    expect(frames[0]).toMatchObject({ src: FRAME, allow: 'cross-origin-isolated *', title: 'Pyodide hosts', hidden: true, removed: false });
    await expect.poll(() => workers.length).toBe(2);
  });

  it('adds the frame at once when eager, and its hosts start in it, or fail with why it failed', async () => {
    const eager = hostsOf({}, { eager: true });
    expect(eager.frames).toHaveLength(1);
    await expect.poll(() => eager.fetched).toEqual([SCRIPT]);
    connect(eager.start());
    await expect.poll(() => eager.workers.length).toBe(1);
    expect(eager.frames).toHaveLength(1);

    const failed = hostsOf({ origin: 'https://app.test' }, { eager: true });
    await expect.poll(() => failed.frames[0]!.removed).toBe(true);
    const { errors } = connect(failed.start());
    await expect.poll(() => errors).toEqual(["the Pyodide hosts' frame isn't in an opaque origin"]);
  });

  it("starts each host in the frame, relays its RPC, and fetches its files, which are all the window's", async () => {
    const { start, workers, fetched } = hostsOf();
    const first = connect(start());
    const second = connect(start());
    await expect.poll(() => workers.map((worker) => worker.connected !== undefined)).toEqual([true, true]);

    // The host serves its port, and the monoserver calls it through the frame
    const [worker] = workers;
    serve(worker!.connected!, {
      unary: async (method, body) => ({ method, interrupt: (body as { interrupt?: unknown }).interrupt instanceof Uint8Array }),
      stream: async function* () {},
    });
    const client = new Client(first.port);
    await expect(client.unary(START_RUNTIME_WORKER, { assets: ASSETS })).resolves.toEqual({ method: START_RUNTIME_WORKER, interrupt: true });
    client.close();

    // Its files come from the window, and only those under the assets' folder
    const wasm = await worker!.fetch!(`${ASSETS}pyodide.asm.wasm`);
    await expect(wasm.text()).resolves.toBe(`bytes of ${ASSETS}pyodide.asm.wasm`);
    await expect(worker!.fetch!('https://data.example/prices.csv')).rejects.toThrow('no network here');
    expect(fetched).toEqual([SCRIPT, `${ASSETS}pyodide.asm.wasm`]);
    expect([first.errors, second.errors]).toEqual([[], []]);
  });

  it('starts a host it prestarts in the frame at once, and connects the monoserver to it later', async () => {
    const { start, workers, fetched } = hostsOf();
    const host = start();
    host.postMessage({ kind: PRESTART, assets: ASSETS } satisfies Prestart, []);
    await expect.poll(() => workers[0]?.sent.map(({ data }) => data)).toEqual([{ type: RELAY, assets: ASSETS }, { kind: PRESTART, assets: ASSETS }]);
    // Its files come at once, as Pyodide starts
    await expect((await workers[0]!.fetch!(`${ASSETS}pyodide.asm.wasm`)).text()).resolves.toBe(`bytes of ${ASSETS}pyodide.asm.wasm`);

    const { port, errors } = connect(host);
    await expect.poll(() => workers[0]!.connected).toBeDefined();
    serve(workers[0]!.connected!, { unary: async (method) => ({ method }), stream: async function* () {} });
    const client = new Client(port);
    await expect(client.unary(START_RUNTIME_WORKER, { assets: ASSETS })).resolves.toEqual({ method: START_RUNTIME_WORKER });
    client.close();
    expect(workers).toHaveLength(1);
    expect(fetched).toEqual([SCRIPT, `${ASSETS}pyodide.asm.wasm`]);
    expect(errors).toEqual([]);
  });

  it("asks the window for a secret's value for a host that runs the user's own bricks, and refuses every other", async () => {
    const sent: { url: string; headers: unknown }[] = [];
    const frameFetch = (async (url: string, init: RequestInit) => {
      sent.push({ url, headers: init.headers });
      return new Response('key s3cr3t ok');
    }) as typeof globalThis.fetch;
    const asked: EgressRequest[] = [];
    const egress = async (request: EgressRequest) => {
      asked.push(request);
      return { request: { ...request, url: request.url.replace('mqsec_x', 's3cr3t') }, redact: [['s3cr3t', 'mqsec_x']] as [string, string][] };
    };
    // The worker's end, as requestThroughFrame does it, but waiting without blocking
    const through = async (worker: FakeWorker, request: EgressRequest) => {
      const port = worker.sent.find(({ data }) => (data as { type?: string }).type === EGRESS)!.ports[0]!;
      const control = new SharedArrayBuffer(8);
      const state = new Int32Array(control);
      port.postMessage({ id: 1, request, control });
      await expect.poll(() => Atomics.load(state, 0)).toBe(1);
      const data = new SharedArrayBuffer(Atomics.load(state, 1));
      port.postMessage({ id: 1, data });
      await expect.poll(() => Atomics.load(state, 0)).toBe(2);
      return decodeAnswer(new Uint8Array(data).slice());
    };
    const request = { method: 'GET', url: 'https://api.example/q?key=mqsec_x', headers: [] };

    const { start, workers } = hostsOf({ fetch: frameFetch }, { egress });
    const own = start();
    own.egress = true;
    connect(own);
    connect(start());
    await expect.poll(() => workers.map((worker) => worker.connected !== undefined)).toEqual([true, true]);
    // Only the host that runs the user's own bricks gets the port its requests go on
    expect(workers.map((worker) => worker.sent.some(({ data }) => (data as { type?: string }).type === EGRESS))).toEqual([true, false]);
    const answer = await through(workers[0]!, request);
    expect(answer).toMatchObject({ status: 200, body: new TextEncoder().encode('key mqsec_x ok') });
    expect(asked).toEqual([request]);
    expect(sent.map(({ url }) => url)).toEqual(['https://api.example/q?key=s3cr3t']);

    // Without `egress`, the window puts no value in
    const none = hostsOf({ fetch: frameFetch });
    const host = none.start();
    host.egress = true;
    connect(host);
    await expect.poll(() => none.workers[0]?.connected).toBeDefined();
    await expect(through(none.workers[0]!, request)).resolves.toEqual({ error: NO_EGRESS });
    expect(sent).toHaveLength(1);
  });

  it('fails a host it prestarted once the monoserver connects it, where it failed before, so its Start never waits for good', async () => {
    // Its frame failed to open while it prestarted, as on a dropped connection
    const { document } = documentOf();
    const offline = (async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof globalThis.fetch;
    const start = framedHosts({ frame: FRAME, script: SCRIPT, assets: ASSETS, document, fetch: offline, eager: true });
    const unopened = start();
    unopened.postMessage({ kind: PRESTART, assets: ASSETS } satisfies Prestart, []);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const late = connect(unopened);
    await expect.poll(() => late.errors).toEqual(["The app couldn't reach the server, as when you're offline. Check your connection, then try again."]);

    // Its worker failed in the frame before the monoserver connected it
    const { start: startHost, workers } = hostsOf();
    const host = startHost();
    host.postMessage({ kind: PRESTART, assets: ASSETS } satisfies Prestart, []);
    await expect.poll(() => workers.length).toBe(1);
    workers[0]!.dispatchEvent(Object.assign(new Event('error', { cancelable: true }), { message: 'Uncaught SyntaxError' }));
    await expect.poll(() => workers[0]!.terminated).toBe(true);
    const { errors } = connect(host);
    await expect.poll(() => errors).toEqual(['Uncaught SyntaxError']);
    // Once
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(errors).toEqual(['Uncaught SyntaxError']);

    // Not one the pool terminated meanwhile
    const stopped = startHost();
    stopped.postMessage({ kind: PRESTART, assets: ASSETS } satisfies Prestart, []);
    await expect.poll(() => workers.length).toBe(2);
    workers[1]!.dispatchEvent(Object.assign(new Event('error', { cancelable: true }), { message: 'Uncaught SyntaxError' }));
    await expect.poll(() => workers[1]!.terminated).toBe(true);
    const quiet: string[] = [];
    stopped.addEventListener('error', (event) => quiet.push((event as ErrorEvent).message));
    stopped.terminate();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(quiet).toEqual([]);
  });

  it("starts a host from an earlier environment release's folder under the app's pyodide/, whose files it fetches, and no other folder", async () => {
    const earlier = `${FOLDERS}aaaa/`;
    const { start, workers, fetched } = hostsOf({}, { folders: FOLDERS });
    connect(start(earlier));
    await expect.poll(() => workers[0]?.sent.map(({ data }) => data)).toEqual([{ type: RELAY, assets: earlier }, CONNECT]);
    await expect((await workers[0]!.fetch!(`${earlier}pyodide.asm.wasm`)).text()).resolves.toBe(`bytes of ${earlier}pyodide.asm.wasm`);
    await expect(workers[0]!.fetch!(`${ASSETS}pyodide.asm.wasm`)).rejects.toThrow('no network here');
    expect(fetched).toEqual([SCRIPT, `${earlier}pyodide.asm.wasm`]);

    expect(() => start('https://elsewhere.test/pyodide/aaaa/')).toThrow("https://elsewhere.test/pyodide/aaaa/ isn't a folder of the Pyodide host's assets");
    expect(() => hostsOf().start(earlier)).toThrow("isn't a folder of the Pyodide host's assets");
  });

  it('takes a folder strictly under the folders, by its URL alone', () => {
    expect(isFolderUnder(`${FOLDERS}aaaa/`, FOLDERS)).toBe(true);
    expect(isFolderUnder(`${FOLDERS}aaaa/bbbb/`, FOLDERS)).toBe(true);
    for (const url of [FOLDERS, `${FOLDERS}aaaa`, `${FOLDERS}aaaa/?x=1`, `${FOLDERS}aaaa/#x`, `${FOLDERS}../aaaa/`, `${FOLDERS}aaaa//`, 'not a URL/']) {
      expect(isFolderUnder(url, FOLDERS)).toBe(false);
    }
    expect(isFolderUnder(`${FOLDERS}aaaa/`, undefined)).toBe(false);
  });

  it("fetches Pyodide's own files from outside the app for its hosts, once they match the release's pins", async () => {
    const cdn = 'https://cdn.jsdelivr.net/pyodide/v314.0.7/full/';
    const sha256 = async (text: string) => Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))).toString('hex');
    const pinned = { url: cdn, sha256: { 'pyodide.asm.wasm': await sha256(`bytes of ${cdn}pyodide.asm.wasm`), 'numpy.whl': await sha256('another numpy') } };
    const { start, workers, fetched } = hostsOf({}, { pinned });
    connect(start());
    await expect.poll(() => workers[0]?.sent[0]?.data).toEqual({ type: RELAY, assets: ASSETS, core: cdn });
    await expect((await workers[0]!.fetch!(`${cdn}pyodide.asm.wasm`)).text()).resolves.toBe(`bytes of ${cdn}pyodide.asm.wasm`);
    await expect(workers[0]!.fetch!(`${cdn}numpy.whl`)).rejects.toThrow(`${cdn}numpy.whl isn't the file this release pins, so it won't run`);
    expect(fetched).toEqual([SCRIPT, `${cdn}pyodide.asm.wasm`, `${cdn}numpy.whl`]);
  });

  it('says when a host has loaded Pyodide, fails a host whose worker fails, and stops one it terminates', async () => {
    const { start, workers, loaded } = hostsOf();
    const host = start();
    const { errors } = connect(host);
    const other = start();
    connect(other);
    await expect.poll(() => workers.length).toBe(2);

    workers[0]!.dispatchEvent(new MessageEvent('message', { data: PYODIDE_LOADED }));
    await expect.poll(loaded).toBe(1);
    workers[0]!.dispatchEvent(Object.assign(new Event('error', { cancelable: true }), { message: 'Uncaught SyntaxError' }));
    await expect.poll(() => errors).toEqual(['Uncaught SyntaxError']);
    expect(workers[0]!.terminated).toBe(true);

    other.terminate();
    await expect.poll(() => workers[1]!.terminated).toBe(true);
  });

  it("starts no host in a frame the window can read, that isn't in an opaque origin, or that doesn't answer, and removes it", async () => {
    const cases: [FrameStubs, string][] = [
      [{ readable: true }, "the Pyodide hosts' frame isn't sandboxed: it must be served with its own headers"],
      [{ origin: 'https://app.test' }, "the Pyodide hosts' frame isn't in an opaque origin"],
      [{ runs: false }, "the Pyodide hosts' frame didn't start"],
    ];
    for (const [stubs, message] of cases) {
      let missing = 0;
      const { start, frames, workers } = hostsOf(stubs, { readyMilliseconds: 50, onHeadersMissing: () => missing++ });
      const { errors } = connect(start());
      connect(start());
      await expect.poll(() => errors, { message: JSON.stringify(stubs) }).toEqual([message]);
      expect(frames[0]!.removed).toBe(true);
      expect(workers).toEqual([]);
      // Only a frame the window can read says its server sent none of its headers, once
      expect(missing, JSON.stringify(stubs)).toBe(stubs.readable ? 1 : 0);
    }
  });

  it('sandboxes a blob: document with the attribute, as in an AI client\'s frame, with the same checks', async () => {
    const { start, frames, workers } = hostsOf({}, { frame: 'blob:https://sandbox.test/frame', sandboxed: true });
    connect(start());
    await expect.poll(() => workers.length).toBe(1);
    expect(frames[0]).toMatchObject({ src: 'blob:https://sandbox.test/frame', allow: '', attributes: { sandbox: 'allow-scripts' }, hidden: true });

    let missing = 0;
    const readable = hostsOf({ readable: true }, {
      frame: 'blob:https://sandbox.test/frame', sandboxed: true, readyMilliseconds: 50, onHeadersMissing: () => missing++,
    });
    const { errors } = connect(readable.start());
    await expect.poll(() => errors).toEqual(["the Pyodide hosts' frame isn't sandboxed"]);
    expect(readable.workers).toEqual([]);
    // A blob: document has no server to blame
    expect(missing).toBe(0);
  });

  it("fails its hosts when the hosts' script can't be fetched", async () => {
    const { document, frames, workers } = documentOf();
    const { fetch } = windowFetch(404);
    const start = framedHosts({ frame: FRAME, script: SCRIPT, assets: ASSETS, document, fetch });
    const { errors } = connect(start());
    await expect.poll(() => errors).toEqual(["could not fetch the Pyodide host's script: 404 Not Found"]);
    expect(frames[0]!.removed).toBe(true);
    expect(workers).toEqual([]);
  });
  it('opens the frame again for a host that starts after it failed to start, as once the network is back', async () => {
    const { document, frames, workers } = documentOf();
    const { fetch: answer, fetched } = windowFetch();
    let offline = true;
    const fetch = (async (input: RequestInfo | URL) => {
      if (offline) {
        throw new TypeError('Failed to fetch');
      }
      return answer(input);
    }) as typeof globalThis.fetch;
    const start = framedHosts({ frame: FRAME, script: SCRIPT, assets: ASSETS, document, fetch, eager: true });
    const failed = connect(start());
    await expect.poll(() => failed.errors).toEqual(["The app couldn't reach the server, as when you're offline. Check your connection, then try again."]);
    expect(frames[0]!.removed).toBe(true);

    offline = false;
    const first = connect(start());
    const second = connect(start());
    await expect.poll(() => workers.length).toBe(2);
    expect(first.errors).toEqual([]);
    expect(second.errors).toEqual([]);
    // One new frame, which the hosts share, and the script fetched again for it
    expect(frames).toHaveLength(2);
    expect(fetched).toEqual([SCRIPT]);
    connect(start());
    await expect.poll(() => workers.length).toBe(3);
    expect(frames).toHaveLength(2);
  });
});
