// Starting runtime workers: the window starts them, not the monoserver's worker, and
// hands each one a port the monoserver calls it on. connectWorker sends the monoserver a second
// port with CONNECT, the spawner port. On it, the monoserver posts a spawn, which transfers the new
// worker's port and may name the runtime's assets it starts from, such as a pinned release of the
// managed Python environment's, and whether the worker runs the user's own bricks, which may send
// the user's secrets through the window, and a terminate, and the window answers an exit for a
// worker that stopped by itself. The window passes each worker its port with CONNECT (rpc.ts), as connectWorker does the
// monoserver's. A spawn with no window connected exits at once, unless the spawner waits for the
// first window, as the monoserver's worker does: the window that starts it sends its CONNECT at
// once, but the worker can take that message after its own first calls have started, and one of
// them, such as a folder's sync as it opens, may already need a worker.

import { CONNECT, type Endpoint } from '../rpc.ts';

/** What the monoserver posts on the spawner port. A spawn transfers the port the worker serves its methods on. */
export type SpawnerMessage = { kind: 'spawn'; id: number; runtime: string; assets?: string; egress?: boolean } | { kind: 'terminate'; id: number };

/** What a spawn tells the window of the worker to start. */
export interface SpawnOptions {
  /** The URL of the runtime's assets it starts from, ending in `/`, where the spawn names them. */
  assets?: string;
  /**
   * Whether the worker runs the user's own bricks, whose requests may carry the placeholders of the
   * user's secrets, which the window puts the values in place of. A worker that runs bricks from
   * outside, such as a sandbox's, never gets that. Default: false.
   */
  egress?: boolean;
}

/** What the window posts back when a worker stopped by itself, such as one whose script failed or that crashed. */
export interface SpawnerExit {
  kind: 'exit';
  id: number;
  message: string;
}

/** A runtime worker, as the pool runs bricks in it. */
export interface RuntimeWorker {
  /** The port it serves its methods on. */
  readonly port: Endpoint;
  /** Stops it at once, with the brick it runs. */
  terminate(): void;
  /** Resolves with why when it stops by itself, which a terminate doesn't count as. */
  readonly exited: Promise<string>;
}

/** A worker the window starts, such as a Web Worker. */
export interface WindowWorker {
  postMessage(message: unknown, transfer: unknown[]): void;
  terminate(): void;
  addEventListener(type: 'error', listener: (event: Event) => void): void;
}

/** A port that transfers objects with a message, as a MessagePort does. */
export interface TransferEndpoint extends Endpoint {
  postMessage(message: unknown, transfer?: readonly unknown[]): void;
}

/**
 * The window's end: starts the workers the monoserver asks for on `port`, each with the function
 * `runtimes` has for its runtime, such as `_root.lib/pyodide`, which gets the assets the spawn
 * names, until the returned function is called, which terminates them. A worker that fails, or a
 * runtime with no function, is an exit.
 */
export function startRuntimeWorkers(port: Endpoint, runtimes: Readonly<Record<string, (options: SpawnOptions) => WindowWorker>>): () => void {
  const workers = new Map<number, WindowWorker>();
  const exit = (id: number, message: string): void => {
    workers.get(id)?.terminate();
    workers.delete(id);
    port.postMessage({ kind: 'exit', id, message } satisfies SpawnerExit);
  };

  const listener = (event: Event): void => {
    const { data, ports } = event as Event & { data: SpawnerMessage | undefined; ports: readonly unknown[] };
    if (data?.kind === 'terminate') {
      workers.get(data.id)?.terminate();
      workers.delete(data.id);
    } else if (data?.kind === 'spawn' && ports.length === 1) {
      const start = Object.hasOwn(runtimes, data.runtime) ? runtimes[data.runtime] : undefined;
      if (start === undefined) {
        exit(data.id, `the app has no worker for the runtime ${data.runtime}`);
        return;
      }
      try {
        const worker = start({ ...(typeof data.assets === 'string' && { assets: data.assets }), ...(data.egress === true && { egress: true }) });
        workers.set(data.id, worker);
        worker.addEventListener('error', (error) => exit(data.id, (error as Event & { message?: string }).message || 'the worker failed'));
        worker.postMessage(CONNECT, [ports[0]]);
      } catch (err) {
        exit(data.id, err instanceof Error ? err.message : String(err));
      }
    }
  };

  port.addEventListener('message', listener);
  port.start?.();
  return () => {
    port.removeEventListener('message', listener);
    workers.forEach((worker) => worker.terminate());
    workers.clear();
  };
}

/** Why a spawn exits when no window is connected. */
const NO_WINDOW = 'no window is connected to start runtime workers in';

/** How a RuntimeSpawner treats the spawns asked for before any window connected. */
export interface RuntimeSpawnerOptions {
  /**
   * How long such a spawn waits for the first window to connect, in milliseconds, before it exits
   * as one with no window does. Default: 0, so it exits at once.
   */
  waitForWindowMs?: number;
}

/** The monoserver's end: starts runtime workers in the window that connected last. */
export class RuntimeSpawner {
  private port?: TransferEndpoint;
  private readonly exits = new Map<number, (message: string) => void>();
  private nextId = 1;
  private readonly waitForWindowMs: number;
  // The spawns waiting for the first window, each sent to it once it connects
  private readonly waiting = new Set<(window: TransferEndpoint) => void>();

  constructor({ waitForWindowMs = 0 }: RuntimeSpawnerOptions = {}) {
    this.waitForWindowMs = waitForWindowMs;
  }

  private readonly listener = (event: Event): void => {
    const data = (event as Event & { data: SpawnerExit | undefined }).data;
    if (data?.kind === 'exit') {
      this.exits.get(data.id)?.(data.message);
      this.exits.delete(data.id);
    }
  };

  /** Whether a window has connected, which the workers start in. */
  get connected(): boolean {
    return this.port !== undefined;
  }

  /** Starts workers on the spawner port of a window that connected, from then on. */
  connect(port: TransferEndpoint): void {
    this.port?.removeEventListener('message', this.listener);
    this.port = port;
    port.addEventListener('message', this.listener);
    port.start?.();
    const waiting = [...this.waiting];
    this.waiting.clear();
    waiting.forEach((send) => send(port));
  }

  /**
   * A new worker for `runtime`, from the assets `options` names, if any, and that may send the
   * user's secrets through the window where it says so. With no window connected,
   * it exits at once, or, before the first window connects, once the spawner's wait for it is over.
   */
  spawn(runtime: string, { assets, egress }: SpawnOptions = {}): RuntimeWorker {
    const id = this.nextId++;
    const { port1, port2 } = new MessageChannel();
    let window: TransferEndpoint | undefined;
    let exit!: (message: string) => void;
    const exited = new Promise<string>((resolve) => {
      exit = resolve;
    });
    const send = (to: TransferEndpoint): void => {
      window = to;
      this.exits.set(id, exit);
      to.postMessage({ kind: 'spawn', id, runtime, ...(assets !== undefined && { assets }), ...(egress === true && { egress }) } satisfies SpawnerMessage, [port2]);
    };
    let stopWaiting = (): void => {};
    if (this.port !== undefined) {
      send(this.port);
    } else if (this.waitForWindowMs > 0) {
      const sendOnConnect = (to: TransferEndpoint): void => {
        clearTimeout(timer);
        send(to);
      };
      const timer = setTimeout(() => {
        this.waiting.delete(sendOnConnect);
        exit(NO_WINDOW);
      }, this.waitForWindowMs);
      this.waiting.add(sendOnConnect);
      stopWaiting = () => {
        clearTimeout(timer);
        this.waiting.delete(sendOnConnect);
      };
    } else {
      exit(NO_WINDOW);
    }
    return {
      port: port1,
      exited,
      terminate: () => {
        stopWaiting();
        this.exits.delete(id);
        window?.postMessage({ kind: 'terminate', id } satisfies SpawnerMessage);
        port1.close();
      },
    };
  }
}
