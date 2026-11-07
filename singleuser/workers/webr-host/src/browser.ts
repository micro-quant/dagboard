// Starts webR in a browser's worker from the app's assets, as the host's load (host.ts).
// webR's module runs in the host's worker and starts webR's own worker, which runs R, from the
// script webR ships with the shim before it (shim.ts), from a blob: URL, or a data: URL where the
// relay says so, as in WebKit's frame. The host's worker gives webR's the files it asks for
// synchronously, which it reads with its own fetch: in the frame, that asks the window, as
// the Pyodide hosts' does (relay.ts), and elsewhere the network.
//
// webR starts its worker from the script's URL where that's on the page's host, and otherwise from
// a blob: URL of the script, which it reads with an XMLHttpRequest first, as in the frame, whose
// workers are at blob: or data: URLs. Either way the worker it starts is the one the host made: the
// host's Worker starts only webR's, and its XMLHttpRequest answers for the assets with the host's
// fetch.
//
// R needs a SharedArrayBuffer, for the files webR's worker reads synchronously and for interrupts,
// so a page that isn't cross-origin isolated, such as an AI client's, runs no R brick.

import { R_FILES } from '@microquant/r-bridge';
import type { RLibrary } from '@microquant/r-bridge/library';
import { importScript, type Relayed, type ScriptURLs } from '@microquant/pyodide-host/relay';
import type { LoadedWebR, WebRSession } from './host.ts';
import { SHIM_RELAY, WORKER_SHIM, type FromShim, type PassedFile, type ShimRelay } from './shim.ts';

/** What webR's worker reads while R starts, which the host passes it up front. */
export const STARTUP = ['R.js', 'R.wasm', 'libRblas.so', 'libRlapack.so', 'vfs/usr/lib/R/library/translations/DESCRIPTION'];

/** The R bridge's files, under the assets, in R_FILES's order. */
const BRIDGE_FILES = R_FILES.map((file) => `bridge/${file}`);

/**
 * R's brick libraries, which the host attaches at Start: build/plan.ts's LIBRARIES. The host
 * fetches it at Start, and not where Start's own R libraries replace every one it holds.
 */
export const LIBRARIES_FILE = 'libraries.json';

/** What the host fetches itself at every Start, and the frame's worker asks for as soon as RELAY comes: webR's module and worker script, and the bridge's files. */
export const HOST_FILES = ['webr.mjs', 'webr-worker.js', ...BRIDGE_FILES];

type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/** The worker's global scope, as the host changes it. */
export interface HostScope {
  fetch: Fetch;
  Worker: typeof Worker;
  XMLHttpRequest: unknown;
  /** Undefined in the frame's workers, which hide it from Pyodide (@microquant/pyodide-host's frame.ts). */
  importScripts?: unknown;
  URL: typeof URL;
  crossOriginIsolated: boolean;
}

// webR's module, as the host uses it
interface WebRModule {
  WebR: new (options: { baseUrl: string; interactive: boolean; channelType: number }) => WebRSession & { init(): Promise<void> };
  ChannelType: { SharedArrayBuffer: number };
}

async function fileOf(fetch: Fetch, url: string): Promise<PassedFile> {
  const response = await fetch(url);
  return { status: response.status, bytes: new Uint8Array(await response.arrayBuffer()) };
}

async function textOf(fetch: Fetch, url: string): Promise<string> {
  const { status, bytes } = await fileOf(fetch, url);
  if (status !== 200) {
    throw new Error(`could not fetch ${url}: ${status}`);
  }
  return new TextDecoder().decode(bytes);
}

const scriptURL = (text: string, urls: ScriptURLs): string => {
  if (urls === 'blob') {
    return URL.createObjectURL(new Blob([text], { type: 'text/javascript' }));
  }
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return `data:text/javascript;base64,${btoa(binary)}`;
};

/** Answers the synchronous reads of webR's worker on `port`, with `fetch`, through `control`. */
function serveShim(port: MessagePort, control: Int32Array, fetch: Fetch): void {
  let held: Uint8Array | undefined;
  port.onmessage = async ({ data }: MessageEvent<FromShim>) => {
    if (data.type === 'get') {
      let file: PassedFile;
      try {
        file = await fileOf(fetch, data.url);
      } catch {
        file = { status: 0, bytes: new Uint8Array(0) };
      }
      held = file.bytes;
      Atomics.store(control, 1, file.status);
      Atomics.store(control, 2, held.length);
      Atomics.store(control, 0, 1);
      Atomics.notify(control, 0);
    } else if (data.type === 'take') {
      new Uint8Array(data.buffer).set(held ?? new Uint8Array(0));
      held = undefined;
      Atomics.store(control, 0, 2);
      Atomics.notify(control, 0);
    }
  };
}

/**
 * Starts webR from `assets`, ending in `/`, in `scope`, a worker's global scope, and reads the R
 * bridge's code from the assets, and R's libraries too where `libraries` says so, as it does by
 * default: none where Start's own replace every one the assets hold. `relayed` is what the frame's
 * RELAY said, or undefined outside the frame, where webR's worker loads its files itself.
 */
export async function loadInBrowser(scope: HostScope, assets: string, relayed: Relayed | undefined, libraries = true): Promise<LoadedWebR> {
  if (!scope.crossOriginIsolated || typeof SharedArrayBuffer !== 'function') {
    throw new Error("R needs a cross-origin isolated page, for webR's SharedArrayBuffer, and this one isn't");
  }
  const fetch = scope.fetch.bind(scope) as Fetch;
  const urls: ScriptURLs = relayed?.scripts ?? 'blob';
  const [worker, bridge, assetsLibraries, startup] = await Promise.all([
    textOf(fetch, `${assets}webr-worker.js`),
    Promise.all(BRIDGE_FILES.map((file) => textOf(fetch, `${assets}${file}`))),
    libraries ? textOf(fetch, `${assets}${LIBRARIES_FILE}`).then((text) => JSON.parse(text) as RLibrary[]) : [],
    relayed === undefined ? [] : Promise.all(STARTUP.map(async (file) => [`${assets}${file}`, await fileOf(fetch, `${assets}${file}`)] as const)),
  ]);
  const script = `${WORKER_SHIM}${worker}`;
  let files: Record<string, PassedFile> | undefined = Object.fromEntries(startup);

  const RealWorker = scope.Worker;
  scope.Worker = class extends RealWorker {
    constructor(_url: string | URL, options?: WorkerOptions) {
      if (files === undefined) {
        throw new Error("the webR host starts no worker but webR's, once");
      }
      super(scriptURL(script, urls), options);
      const passed = files;
      files = undefined;
      const control = new Int32Array(new SharedArrayBuffer(12));
      const channel = new MessageChannel();
      const message: ShimRelay = { type: SHIM_RELAY, ...(relayed !== undefined && { assets, control }), files: passed };
      this.postMessage(message, [channel.port2, ...Object.values(passed).map((file) => file.bytes.buffer as ArrayBuffer)]);
      serveShim(channel.port1, control, fetch);
    }
  };
  // Where webR reads its worker's script before it starts it from a blob: URL
  const RealXMLHttpRequest = scope.XMLHttpRequest as typeof XMLHttpRequest;
  scope.XMLHttpRequest = class {
    status = 0;
    responseText = '';
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    private url = '';

    open(_method: string, url: string | URL): void {
      this.url = String(url);
    }

    send(): void {
      if (this.url !== `${assets}webr-worker.js`) {
        throw new Error(`the webR host reads no ${this.url} with XMLHttpRequest`);
      }
      this.status = 200;
      this.responseText = script;
      setTimeout(() => this.onload?.());
    }
  };
  // webR tells a worker by importScripts as its module loads, and imports a script itself where it
  // throws a TypeError, as in a module worker
  const hidden = scope.importScripts === undefined;
  if (hidden) {
    scope.importScripts = () => {
      throw new TypeError('a module worker imports no classic script');
    };
  }
  // webR resolves its worker's URL against location.origin, which is "null" in the frame's opaque
  // origin, and no base: there, an absolute URL is taken as it is
  const RealURL = scope.URL;
  scope.URL = class extends RealURL {
    constructor(url: string | URL, base?: string | URL) {
      super(url, base === 'null' ? undefined : base);
    }
  };
  try {
    const { WebR, ChannelType } = (await importScript(`${assets}webr.mjs`, fetch, urls)) as unknown as WebRModule;
    const webR = new WebR({ baseUrl: assets, interactive: false, channelType: ChannelType.SharedArrayBuffer });
    await webR.init();
    return { webR, bridge: bridge.join('\n'), libraries: assetsLibraries };
  } finally {
    scope.XMLHttpRequest = RealXMLHttpRequest;
    scope.URL = RealURL;
    if (hidden) {
      scope.importScripts = undefined;
    }
  }
}
