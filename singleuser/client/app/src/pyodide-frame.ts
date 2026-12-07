// The Pyodide hosts' frame, from the window: bricks run in hosts that a hidden frame starts,
// in an opaque origin, so they can't reach the workspace, which is the app's origin's IndexedDB and
// private file system (@microquant/pyodide-host's frame-document.ts). The window adds the frame
// when the monoserver's pool asks for the first host, or at once, sends it the frame's program and
// the hosts' worker script, and then starts each host in it, with a port on which the window
// fetches its files, from its own caches (relay.ts), and connects it with the port the monoserver
// calls it on. A frame that fails to start fails the hosts waiting for it, and the next host
// opens another. A host that the window prestarts starts before the pool asks for it. Where
// Pyodide's own files come from jsDelivr, the window fetches those for the hosts too, and
// passes on only the ones that match the hashes the release pins. A host may start from another
// folder under the one the window serves, as a workspace pinned to an earlier release of the managed
// Python environment does. The webR hosts run in a frame of their own, the same document,
// which opens when the first R brick runs.
//
// The frame's header sandboxes it, not the sandbox attribute, so that the Service Worker serves it
// offline too: the window checks that it can't read the frame's document, and the frame says its
// origin is opaque, before any host starts. `allow` delegates cross-origin isolation to the frame,
// whatever its origin, so its hosts get interrupt buffers. In an AI client's frame, which has no
// Service Worker of the app's and takes no frame from another site, the frame is a blob: document
// and the attribute sandboxes it, with the same checks, and no `allow`, since the
// client's page isn't isolated and has no isolation to delegate.
//
// A host that runs the user's own bricks says so on CONNECT, and the frame then sends its requests
// that carry a secret's placeholder itself, after asking the window for the values (egress.ts in
// @microquant/pyodide-host): the window answers with `egress`, and only for such a host. Without
// `egress`, it refuses each one.
import { CONNECT } from '@microquant/contracts/rpc';
import type { WindowWorker } from '@microquant/contracts/runtime-worker';
import { isPrestart } from '@microquant/pyodide-host/assets';
import type { EgressRequest, EgressResolution } from '@microquant/pyodide-host/egress';
import { FRAME_PROGRAM, type FromFrame, type ToFrame } from '@microquant/pyodide-host/frame';
import { FRAME_LOAD } from '@microquant/pyodide-host/frame-document';
import { serveFiles, type PinnedFiles } from '@microquant/pyodide-host/relay';
import { messageOf } from './errors.ts';

/** How long the frame has to answer once the window has sent it the program, by default. */
const FRAME_READY_MILLISECONDS = 30_000;

export interface FramedHostsOptions {
  /** The frame's URL, `<base>pyodide-frame.html`, or its document's blob: URL with `sandboxed`. */
  frame: string;
  /** Whether the `sandbox` attribute sandboxes the frame, rather than its header. Default: false. */
  sandboxed?: boolean;
  /** The URL of the hosts' worker script, a module with no imports, which the frame runs from its text. */
  script: string;
  /** The URL of the Pyodide host's assets, ending in `/`: the files the window fetches for the hosts. */
  assets: string;
  /**
   * The URL of the folder whose subfolders a host may start from instead, ending in `/`, such as the
   * app's `pyodide/`, which holds each release's. Default: none, so only `assets`.
   */
  folders?: string;
  /** Pyodide's own files outside the app, such as jsDelivr's, which the window fetches for the hosts too, checked. Default: none. */
  pinned?: PinnedFiles;
  /** Called each time a host has loaded Pyodide. */
  onLoaded?(): void;
  /**
   * Called once the window finds it can read the frame, which its header doesn't sandbox, so its
   * server doesn't send the app's headers, before every host fails.
   */
  onHeadersMissing?(): void;
  /**
   * Called each time the app's server gives no response for one of the hosts' files under
   * `assets`, which the Service Worker hasn't kept: the browser is offline, or the address no longer
   * serves the app.
   */
  onUnreachable?(): void;
  /** The frame's title, which says whose hosts it runs. Default: Pyodide hosts. */
  title?: string;
  /** Where the frame goes. Default: the window's document. */
  document?: Document;
  /** Fetches the worker script and the hosts' files. Default: the window's fetch. */
  fetch?: typeof globalThis.fetch;
  /** Default: FRAME_READY_MILLISECONDS. */
  readyMilliseconds?: number;
  /**
   * Whether the frame opens at once, rather than when the first host starts, so that the first
   * brick doesn't wait for it while the page is busy. Default: false.
   */
  eager?: boolean;
  /**
   * Puts the values of the user's secrets in a request of a host that runs the user's own bricks,
   * or says why it may not go. Default: none, so every such request is refused.
   */
  egress?(request: EgressRequest): Promise<EgressResolution>;
}

/** Why a request with a secret's placeholder fails where the window puts no values in. */
export const NO_EGRESS = "the secrets' values can't be added to requests here";

/** A host in the frame, whose `egress` says whether it runs the user's own bricks, which CONNECT tells the frame. */
export interface FramedWorker extends WindowWorker {
  egress: boolean;
}

// The frame, once its program is ready and has the worker script
interface Frame {
  port: MessagePort;
  hosts: Map<number, FramedHost>;
}

/**
 * Starts Pyodide hosts in the frame, which it adds to the document when the first one starts: each
 * from `options.assets`, or from the assets it's given, a folder under `options.folders`. Throws
 * for any other.
 */
export function framedHosts(options: FramedHostsOptions): (assets?: string) => FramedWorker {
  let frame: Promise<Frame> | undefined;
  let next = 1;
  // The hosts waiting for a frame that fails to start fail with why, and the next host opens
  // another, so a script that couldn't be fetched, as on a dropped connection, is fetched again
  const open = (): Promise<Frame> => {
    const opening = openFrame(options);
    opening.catch(() => {
      if (frame === opening) {
        frame = undefined;
      }
    });
    return opening;
  };
  if (options.eager) {
    frame = open();
  }
  return (assets = options.assets) => {
    if (assets !== options.assets && !isFolderUnder(assets, options.folders)) {
      throw new Error(`${assets} isn't a folder of the Pyodide host's assets`);
    }
    frame ??= open();
    return new FramedHost(next++, frame, { ...options, assets });
  };
}

/** Whether `url` is a folder's URL, ending in `/`, strictly under `folders`, with nothing but its path. */
export function isFolderUnder(url: string, folders: string | undefined): boolean {
  if (folders === undefined || !URL.canParse(url)) {
    return false;
  }
  const { href, search, hash } = new URL(url);
  return href === url && search === '' && hash === '' && url.endsWith('/') && url.startsWith(folders) && url.length > folders.length && !url.slice(folders.length).includes('//');
}

async function openFrame({
  frame: src, sandboxed = false, script, title = 'Pyodide hosts', document = globalThis.document, fetch = globalThis.fetch.bind(globalThis),
  readyMilliseconds = FRAME_READY_MILLISECONDS, onHeadersMissing, egress,
}: FramedHostsOptions): Promise<Frame> {
  const text = fetch(script).then(async (response) => {
    if (!response.ok) {
      throw new Error(`could not fetch the Pyodide host's script: ${response.status} ${response.statusText}`);
    }
    return response.text();
  });
  // Until the frame has loaded, below
  text.catch(() => {});
  const iframe = document.createElement('iframe');
  if (sandboxed) {
    iframe.setAttribute('sandbox', 'allow-scripts');
  }
  iframe.src = src;
  if (!sandboxed) {
    iframe.allow = 'cross-origin-isolated *';
  }
  iframe.title = title;
  iframe.hidden = true;
  const loaded = new Promise((resolve) => iframe.addEventListener('load', resolve, { once: true }));
  document.body.append(iframe);
  await loaded;

  const fail = (message: string): never => {
    iframe.remove();
    throw new Error(message);
  };
  // A frame the window can read is in the app's origin: its server sent no sandbox
  if (iframe.contentDocument !== null || iframe.contentWindow === null) {
    if (!sandboxed) {
      onHeadersMissing?.();
    }
    fail(sandboxed ? "the Pyodide hosts' frame isn't sandboxed" : "the Pyodide hosts' frame isn't sandboxed: it must be served with its own headers");
  }
  // The script goes with the program, which hears it once it runs, as each answer the frame waits
  // for is a task on the busy page
  const source = await text.catch((err: unknown) => fail((err as Error).message));
  const channel = new MessageChannel();
  const port = channel.port1;
  const ready = new Promise<FromFrame & { type: 'ready' }>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("the Pyodide hosts' frame didn't start")), readyMilliseconds);
    port.onmessage = ({ data }: MessageEvent<FromFrame>) => {
      if (data.type === 'ready') {
        clearTimeout(timer);
        resolve(data);
      }
    };
  });
  iframe.contentWindow!.postMessage({ type: FRAME_LOAD, program: FRAME_PROGRAM }, '*', [channel.port2]);
  port.postMessage({ type: 'script', text: source } satisfies ToFrame);
  const { opaque } = await ready.catch((err: unknown) => fail((err as Error).message));
  if (!opaque) {
    fail("the Pyodide hosts' frame isn't in an opaque origin");
  }

  const hosts = new Map<number, FramedHost>();
  port.onmessage = ({ data }: MessageEvent<FromFrame>) => {
    if (data.type === 'loaded') {
      hosts.get(data.id)?.loaded();
    } else if (data.type === 'exit') {
      hosts.get(data.id)?.fail(data.message);
    } else if (data.type === 'egress') {
      const answer = (resolution: EgressResolution) => port.postMessage({ type: 'egress', ask: data.ask, resolution } satisfies ToFrame);
      // Only a host the window connected as one that runs the user's own bricks may send one
      if (egress === undefined || hosts.get(data.id)?.egress !== true) {
        answer({ error: NO_EGRESS });
      } else {
        egress(data.request).then(answer, (err: unknown) => answer({ error: messageOf(err) }));
      }
    }
  };
  return { port, hosts };
}

/** A host in the frame, as startRuntimeWorkers runs it: CONNECT, or a Prestart before it, starts it there. */
class FramedHost implements FramedWorker {
  /** Whether the host runs the user's own bricks, which CONNECT tells the frame. */
  egress = false;
  private readonly errors = new Set<(event: Event) => void>();
  private readonly id: number;
  private readonly frame: Promise<Frame>;
  private readonly options: FramedHostsOptions;
  private files?: MessagePort;
  private stopped = false;
  // Why it failed, once it has
  private failed?: string;

  constructor(id: number, frame: Promise<Frame>, options: FramedHostsOptions) {
    this.id = id;
    this.frame = frame;
    this.options = options;
  }

  postMessage(message: unknown, transfer: unknown[] = []): void {
    const [port] = transfer as MessagePort[];
    if (isPrestart(message)) {
      this.start(message.assets);
    } else if (message === CONNECT && port !== undefined) {
      this.start();
      this.send({ type: 'connect', id: this.id, ...(this.egress && { egress: true }) }, port);
    }
  }

  // Starts the host's worker in the frame, once, with the port its files come on
  private start(prestart?: string): void {
    if (this.files !== undefined) {
      return;
    }
    const files = new MessageChannel();
    this.files = files.port1;
    const { assets, fetch, pinned, onUnreachable } = this.options;
    serveFiles(files.port1, assets, fetch, pinned, undefined, onUnreachable && (() => onUnreachable()));
    this.send({ type: 'start', id: this.id, assets, ...(prestart !== undefined && { prestart }), ...(pinned !== undefined && { core: pinned.url }) }, files.port2);
  }

  private send(message: ToFrame, port: MessagePort): void {
    this.frame.then(
      ({ port: frame, hosts }) => {
        if (this.stopped) {
          port.close();
          return;
        }
        hosts.set(this.id, this);
        frame.postMessage(message, [port]);
      },
      (err: unknown) => this.fail(messageOf(err)),
    );
  }

  terminate(): void {
    if (this.stopped) {
      return;
    }
    this.stopped = true;
    this.files?.close();
    void this.frame.then(({ port, hosts }) => {
      hosts.delete(this.id);
      port.postMessage({ type: 'terminate', id: this.id } satisfies ToFrame);
    }, () => {});
  }

  addEventListener(_type: 'error', listener: (event: Event) => void): void {
    this.errors.add(listener);
    // A host the window prestarted can fail before the pool takes it and listens: it's told then,
    // or the pool would wait for its Start for good
    const failed = this.failed;
    if (failed !== undefined) {
      queueMicrotask(() => {
        if (!this.stopped) {
          listener(errorEvent(failed));
        }
      });
    }
  }

  /** The frame says the host has loaded Pyodide. */
  loaded(): void {
    this.options.onLoaded?.();
  }

  /** The host stopped by itself, or never started. */
  fail(message: string): void {
    if (!this.stopped && this.failed === undefined) {
      this.failed = message;
      console.error(`A Pyodide host in the frame stopped: ${message}`);
      this.errors.forEach((listener) => listener(errorEvent(message)));
    }
  }
}

const errorEvent = (message: string): Event => Object.assign(new Event('error'), { message });
