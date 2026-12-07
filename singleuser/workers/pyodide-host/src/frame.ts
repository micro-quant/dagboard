// The program that the Pyodide hosts' frame runs, which the window sends with LOAD
// (frame-document.ts), and the messages between the window and the frame, on the port LOAD brings.
//
// - **Ready.** The program answers `ready`, with whether the frame's origin is opaque, which the
//   window requires, and whether it's cross-origin isolated, so its workers can be interrupted.
// - **Workers.** The window sends the hosts' worker script once, as text, and the frame runs each
//   host from it: in a classic worker from a blob: URL, which imports the script, as a module, from
//   another, since an opaque origin can start no module worker from one in Chromium. Messages that
//   come before the module has loaded wait for it. WebKit starts no worker from a blob: URL here,
//   under the page's COEP, and its workers can't import one, so where a first worker from one
//   fails, the frame starts each host as a module worker from a data: URL instead, and RELAY tells
//   the worker to import its scripts from data: URLs too. A start transfers the port the worker's
//   files come on, which the worker gets with RELAY (relay.ts), with the folder of Pyodide's own
//   files where the start names one outside the assets, and a connect the port the
//   monoserver calls it on, which may come later: a host that the window prestarts gets its
//   Prestart after RELAY, before the pool asks for it. A worker that fails, or whose script does,
//   exits, saying why.
// - **Interrupts.** The monoserver's interrupt buffer can't reach the frame, which is another
//   agent cluster, so the frame relays each worker's port: it gives Start a buffer of its own
//   where it's isolated, writes SIGINT to it on the Interrupt call while a call runs, and clears it
//   before a call's answer goes back, so a late Interrupt never reaches the next brick.
// - **Secrets.** A connect that says the host runs the user's own bricks gives its worker EGRESS,
//   where the frame is isolated, with a port its requests that carry a secret's placeholder come
//   on (egress.ts). The frame asks the window for the values with `egress`, and sends each such
//   request itself.
//
// hostWorkers is the program: FRAME_PROGRAM is its source, so it must use only its arguments and
// the frame's globals.

import { Code, CONNECT } from '@microquant/contracts/rpc';
import { INTERRUPT_RUNTIME_WORKER, SIGINT, START_RUNTIME_WORKER } from '@microquant/contracts/runtime-worker';
import { PRESTART, PYODIDE_LOADED } from './assets.ts';
import { EGRESS, egressFrame, type EgressRequest, type EgressResolution } from './egress.ts';
import { PORT_GLOBAL } from './frame-document.ts';
import { RELAY } from './relay.ts';

/**
 * What the window posts on the frame's port. A start transfers the port the worker's files come on,
 * and a connect, after it, the worker's port. A start with `prestart` prestarts the host from those assets,
 * and one with `core` names the folder of Pyodide's own files where it isn't the assets'.
 */
export type ToFrame =
  | { type: 'script'; text: string }
  | { type: 'start'; id: number; assets: string; prestart?: string; core?: string }
  | { type: 'connect'; id: number; egress?: boolean }
  | { type: 'terminate'; id: number }
  | { type: 'egress'; ask: number; resolution: EgressResolution };

/** What the frame posts on its port. */
export type FromFrame =
  | { type: 'ready'; opaque: boolean; isolated: boolean }
  | { type: 'loaded'; id: number }
  | { type: 'exit'; id: number; message: string }
  | { type: 'egress'; id: number; ask: number; request: EgressRequest };

/** The names the program needs, which it can't import. */
export interface FrameNames {
  connect: string;
  relay: string;
  prestart: string;
  loaded: string;
  start: string;
  interrupt: string;
  sigint: number;
  unimplemented: number;
  egress: string;
}

const NAMES: FrameNames = {
  connect: CONNECT,
  relay: RELAY,
  prestart: PRESTART,
  loaded: PYODIDE_LOADED,
  start: START_RUNTIME_WORKER,
  interrupt: INTERRUPT_RUNTIME_WORKER,
  sigint: SIGINT,
  unimplemented: Code.UNIMPLEMENTED,
  egress: EGRESS,
};

// A message of the monoserver's RPC (@microquant/contracts/rpc), as the frame relays it
interface RpcMessage {
  kind?: string;
  id?: number;
  method?: string;
  body?: unknown;
  value?: unknown;
}

/**
 * Starts and relays the hosts' workers as the window asks on `port`, and sends the requests that
 * carry a secret's placeholder with `egress`, egressFrame. The frame's program.
 */
export function hostWorkers(port: MessagePort, names: FrameNames, egress?: typeof egressFrame): void {
  const opaque = self.origin === 'null';
  const isolated = opaque && self.crossOriginIsolated && typeof SharedArrayBuffer === 'function';
  // Each host's worker once it has started, the ports to close with it, and the monoserver's port
  // until the worker can take it
  const workers = new Map<number, { worker?: Worker; ports: MessagePort[]; rpc?: MessagePort; egress?: boolean }>();
  // The window's answers to the requests that carry a placeholder, by the ask's number
  const asks = new Map<number, (resolution: EgressResolution) => void>();
  let nextAsk = 1;
  // The hosts' script, once the window has sent it, the classic worker that imports it, and the
  // script as a data: URL, where workers start from those
  let script: string | undefined;
  let bootstrap: string | undefined;
  let dataModule: string | undefined;

  // Whether a worker can start from a blob: URL here, which WebKit's can't under the page's COEP
  const blobWorkers = new Promise<boolean>((resolve) => {
    let probe: Worker;
    try {
      probe = new Worker(URL.createObjectURL(new Blob(['postMessage(0);'], { type: 'text/javascript' })), { name: 'probe' });
    } catch {
      resolve(false);
      return;
    }
    probe.addEventListener('message', () => {
      probe.terminate();
      resolve(true);
    });
    probe.addEventListener('error', (event) => {
      event.preventDefault();
      probe.terminate();
      resolve(false);
    });
  });

  // The hosts' script as a data: URL, which takes a while for a large one, and only where needed
  const dataURL = (text: string): string => {
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return `data:text/javascript;base64,${btoa(binary)}`;
  };

  // Stops a host's worker, closes its ports and forgets it
  const stop = (id: number): void => {
    const started = workers.get(id);
    started?.worker?.terminate();
    started?.ports.forEach((p) => p.close());
    workers.delete(id);
  };

  // Stops a host whose worker, or its start, failed, and tells the window why
  const exit = (id: number, message: string): void => {
    stop(id);
    port.postMessage({ type: 'exit', id, message } satisfies FromFrame);
  };

  // A Uint8Array that owns its buffer, which can move rather than be copied
  const moved = (value: unknown): Transferable[] =>
    value instanceof Uint8Array && value.buffer instanceof ArrayBuffer && value.byteOffset === 0 && value.byteLength === value.buffer.byteLength
      ? [value.buffer]
      : [];

  // Answers Interrupt on the monoserver's port: SIGINT written to the buffer while a call runs,
  // or UNIMPLEMENTED where the frame has no buffer
  const answerInterrupt = (outer: MessagePort, id: number | undefined, buffer: Uint8Array | undefined, running: boolean): void => {
    if (buffer === undefined) {
      const message = "this browser can't interrupt a brick in the Pyodide hosts' frame";
      outer.postMessage({ kind: 'error', id, status: { code: names.unimplemented, message, details: [] } });
      return;
    }
    if (running) {
      Atomics.store(buffer, 0, names.sigint);
    }
    outer.postMessage({ kind: 'result', id, value: {} });
  };

  // Relays the RPC between the monoserver's port and the worker's, and answers Interrupt
  const relay = (outer: MessagePort, inner: MessagePort, buffer: Uint8Array | undefined): void => {
    const running = new Set<number>();
    outer.onmessage = ({ data }: MessageEvent<RpcMessage | null>) => {
      if (data?.kind === 'call' && data.method === names.interrupt) {
        answerInterrupt(outer, data.id, buffer, running.size > 0);
        return;
      }
      if (data?.kind === 'call' && typeof data.id === 'number') {
        running.add(data.id);
        if (data.method === names.start && buffer !== undefined && typeof data.body === 'object' && data.body !== null) {
          data.body = { ...data.body, interrupt: buffer };
        }
      }
      inner.postMessage(data, moved(data?.body));
    };
    inner.onmessage = ({ data }: MessageEvent<RpcMessage | null>) => {
      if ((data?.kind === 'result' || data?.kind === 'error' || data?.kind === 'end') && typeof data.id === 'number') {
        running.delete(data.id);
        if (buffer !== undefined && running.size === 0) {
          Atomics.store(buffer, 0, 0);
        }
      }
      outer.postMessage(data, moved(data?.value));
    };
  };

  // Asks the window to put the secrets' values in a request of the host `id`'s
  const askWindow = (id: number, request: EgressRequest): Promise<EgressResolution> =>
    new Promise((resolve) => {
      const ask = nextAsk++;
      asks.set(ask, resolve);
      port.postMessage({ type: 'egress', id, ask, request } satisfies FromFrame);
    });

  // Gives the worker the monoserver's port, through the relay, and, for a host that runs the user's
  // own bricks, where the frame is isolated, the port its requests with a placeholder come on
  const connect = (id: number, started: { worker?: Worker; ports: MessagePort[]; egress?: boolean }, worker: Worker, rpc: MessagePort): void => {
    const inner = new MessageChannel();
    started.ports.push(inner.port1);
    relay(rpc, inner.port1, isolated ? new Uint8Array(new SharedArrayBuffer(1)) : undefined);
    if (started.egress === true && isolated && egress !== undefined) {
      const out = new MessageChannel();
      started.ports.push(out.port1);
      egress(out.port1, (request) => askWindow(id, request), self.fetch.bind(self));
      worker.postMessage({ type: names.egress }, [out.port2]);
    }
    worker.postMessage(names.connect, [inner.port2]);
  };

  // A host's worker: a classic one from the bootstrap, which imports the hosts' script, or, where no
  // worker starts from a blob: URL, a module worker from the script as a data: URL
  const newWorker = (blob: boolean, classic: string, text: string): Worker => {
    if (blob) {
      return new Worker(classic, { name: 'pyodide' });
    }
    dataModule ??= dataURL(text);
    return new Worker(dataModule, { type: 'module', name: 'pyodide' });
  };

  // Stops the host when its worker fails, and tells the window once Pyodide has loaded in it
  const listen = (id: number, worker: Worker): void => {
    worker.addEventListener('error', (event) => {
      event.preventDefault();
      exit(id, event.message || "the Pyodide host's worker failed");
    });
    worker.addEventListener('message', ({ data }) => {
      if (data === names.loaded) {
        port.postMessage({ type: 'loaded', id } satisfies FromFrame);
      }
    });
  };

  // Starts a host's worker, and gives it RELAY with the port its files come on, its Prestart where
  // the window prestarts it, and the monoserver's port where that came first
  const start = async (id: number, assets: string, files: MessagePort, prestart: string | undefined, core: string | undefined): Promise<void> => {
    workers.set(id, { ports: [files] });
    if (!opaque || script === undefined || bootstrap === undefined) {
      exit(id, opaque ? "the Pyodide hosts' frame has no worker script" : "the Pyodide hosts' frame isn't in an opaque origin");
      return;
    }
    const blob = await blobWorkers;
    const started = workers.get(id);
    if (started === undefined) {
      return;
    }
    let worker: Worker;
    try {
      worker = newWorker(blob, bootstrap, script);
    } catch (err) {
      exit(id, err instanceof Error ? err.message : String(err));
      return;
    }
    started.worker = worker;
    listen(id, worker);
    worker.postMessage({ type: names.relay, assets, ...(!blob && { scripts: 'data' }), ...(typeof core === 'string' && { core }) }, [files]);
    if (prestart !== undefined) {
      worker.postMessage({ kind: names.prestart, assets: prestart });
    }
    if (started.rpc !== undefined) {
      connect(id, started, worker, started.rpc);
      started.rpc = undefined;
    }
  };

  // The classic worker's source, which imports the hosts' script from `module`, a blob: URL. It
  // holds the messages that come before the module has loaded, and then gives them to it. It also
  // hides importScripts, which Chromium's workers inherit, since Pyodide 314 tells a classic worker
  // by it and refuses to start in one: the host imports only modules.
  const bootstrapSource = (module: string): string => `'use strict';
self.importScripts = undefined;
const held = [];
const hold = (event) => held.push(event);
self.addEventListener('message', hold);
import(${JSON.stringify(module)}).then(() => {
  self.removeEventListener('message', hold);
  for (const event of held) {
    self.dispatchEvent(new MessageEvent('message', { data: event.data, ports: [...event.ports] }));
  }
}, (error) => setTimeout(() => {
  throw error;
}));
`;

  // The hosts' script, which the window sends once, and the classic worker that imports it
  const takeScript = (text: string): void => {
    script = text;
    const module = URL.createObjectURL(new Blob([text], { type: 'text/javascript' }));
    bootstrap = URL.createObjectURL(new Blob([bootstrapSource(module)], { type: 'text/javascript' }));
  };

  // Gives a host the monoserver's port: now where its worker has started, once it starts where
  // it's starting, and never for a host the frame doesn't have, whose port it closes
  const connectHost = (id: number, rpc: MessagePort, sends: boolean): void => {
    const started = workers.get(id);
    if (started === undefined) {
      rpc.close();
      return;
    }
    started.egress = sends;
    if (started.worker === undefined) {
      started.ports.push(rpc);
      started.rpc = rpc;
    } else {
      started.ports.push(rpc);
      connect(id, started, started.worker, rpc);
    }
  };

  port.onmessage = (event: MessageEvent<ToFrame | null>) => {
    const data = event.data;
    if (data?.type === 'script' && bootstrap === undefined) {
      takeScript(data.text);
    } else if (data?.type === 'start' && event.ports.length === 1) {
      void start(data.id, data.assets, event.ports[0]!, data.prestart, data.core);
    } else if (data?.type === 'connect' && event.ports.length === 1) {
      connectHost(data.id, event.ports[0]!, data.egress === true);
    } else if (data?.type === 'egress') {
      asks.get(data.ask)?.(data.resolution);
      asks.delete(data.ask);
    } else if (data?.type === 'terminate') {
      stop(data.id);
    }
  };
  port.postMessage({ type: 'ready', opaque, isolated } satisfies FromFrame);
}

/** The frame's program, which the window sends with LOAD: hostWorkers on the port the bootstrap leaves, with egressFrame. */
export const FRAME_PROGRAM = `(${hostWorkers.toString()})(self[${JSON.stringify(PORT_GLOBAL)}], ${JSON.stringify(NAMES)}, ${egressFrame.toString()});\n`;
