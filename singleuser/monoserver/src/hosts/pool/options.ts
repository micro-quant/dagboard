// The pool's options: how it starts a worker and from which assets, its limits, how a cancelled
// brick is interrupted, the libraries each worker gets with Start, what it fetches ahead, and the
// seats its workers share with other pools.

import type { PackageFile, RLibrary, RuntimeWorker } from '@microquant/contracts/runtime-worker';
import type { WorkerSeats } from '../seats.ts';

export interface WorkerPoolOptions {
  /** Starts a worker of the runtime, such as RuntimeSpawner's spawn, for the runtime's assets at the URL it gets. */
  spawn: (assets: string) => RuntimeWorker;
  /** The URL of the runtime's assets, ending in `/`, which each worker gets with Start, until setAssets(). */
  assets: string;
  /** Default: defaultWorkerLimit(). */
  workerLimit?: number;
  /** Default: DEFAULT_GRACE_MILLISECONDS. */
  graceMilliseconds?: number;
  /**
   * How a cancelled brick is interrupted: `true` with a buffer each worker gets with Start, `'call'`
   * with the Interrupt call, for workers that can't share a buffer with the pool, and `false` not
   * at all, by terminating its worker. Default: a buffer where SharedArrayBuffer exists, as on a
   * cross-origin isolated page.
   */
  interrupts?: boolean | 'call';
  /**
   * The files of a brick library that each worker puts on its import path with Start, such as a
   * git library's at a commit, with its pyproject.toml, whose [tool.bricks] packages are
   * the optional packages its bricks may import. Default: none.
   */
  packages?: readonly PackageFile[];
  /**
   * The packages of the brick libraries that each worker gets with Start before `packages`, such as
   * the default sources' libraries' at the commits the workspace reads them at, which the runtime
   * imports in place of its own packages of them. Each worker's Start waits for them, and a function
   * gives the ones a new worker gets then, which may change (WorkerPool.restart). Where they reject,
   * the workers get `packages` alone. Default: none.
   */
  libraries?: Promise<readonly PackageFile[]> | (() => Promise<readonly PackageFile[]>);
  /**
   * The R brick libraries that each worker attaches with Start, such as the default sources' R
   * libraries, in place of the runtime's own of the same names. Each worker's Start waits for them,
   * and a function gives the ones a new worker gets then. Where they reject, the workers get none.
   * Default: none.
   */
  rLibraries?: Promise<readonly RLibrary[]> | (() => Promise<readonly RLibrary[]>);
  /**
   * Fetches ahead the packages a library declares, the runtime's library by its name or those
   * given (@microquant/pyodide-host/environment). Default: none, so nothing is fetched ahead.
   */
  prefetch?: (declared: { library: string } | { packages: readonly string[] }) => void;
  /** The seats its workers share with other pools, in this tab and others. Default: none, so it runs up to its limit. */
  seats?: WorkerSeats;
  /** How long a worker is idle before it gives up its seat to a pool that waits for one. Default: DEFAULT_YIELD_MILLISECONDS. */
  yieldMilliseconds?: number;
}
