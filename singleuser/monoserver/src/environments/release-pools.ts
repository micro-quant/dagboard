// The worker's Python pools that run the workspace's release of the managed Python environment,
// and the pools a check of a newer release runs in (worker.ts).
//
// The workspace's pool and its sandboxes' follow the release the workspace runs: when the workspace
// moves to another, each restarts its workers on that release's assets, and the R pool on the
// release's webR assets. A check's pools run the release it checks, and follow nothing.

import type { PackageFile } from '@microquant/contracts/runtime-worker';
import type { EnvironmentAssets } from '@microquant/pyodide-host/environment';
import { runtimeName, type RuntimeHosts, type WorkerPool, type WorkerPoolOptions } from '../hosts/index.ts';
import { PYODIDE_PYTHON, WEBR_R } from '../runtimes.ts';
import type { EnvironmentReleases } from './workspace.ts';

export interface ReleasePoolsOptions {
  /** The URL of the app's own release's Pyodide host assets, ending in `/`, which the workspace runs until it moves. */
  assets: string;
  /** The URL of the app's own webR host assets, ending in `/`, where the app gives them. */
  rAssets?: string;
  /** The URLs of the Pyodide host assets of each release the app keeps, by name, ending in `/`. */
  releases: Record<string, string>;
  /** The URLs of the webR host assets of each release the app keeps, by name, ending in `/`. */
  rReleases: Record<string, string>;
  /** The app's own release's environment, which names the release. */
  environment: EnvironmentAssets;
  /** A pool of Pyodide hosts, with `options` over the worker's own. */
  pool(options: Partial<WorkerPoolOptions> & { egress?: boolean }): WorkerPool;
  /** A pool of webR hosts on the webR assets at `assets`, with `options` over the worker's own. */
  rPool(assets: string, options?: Partial<WorkerPoolOptions>): WorkerPool;
  /** Fetches ahead, from the release whose assets are at `assets`, the packages a computation's bricks' libraries declare. */
  prefetch(assets: string, declared: Parameters<EnvironmentAssets['prefetch']>[0]): void;
  /** The library code's packages, which every Python pool's workers get. */
  libraries: NonNullable<WorkerPoolOptions['libraries']>;
}

/** The Python pools that follow the release the workspace runs, and the hosts of a check of another. */
export class ReleasePools {
  /** The pools that follow the release the workspace runs: the workspace's and its sandboxes'. */
  readonly following = new Set<WorkerPool>();
  private readonly options: ReleasePoolsOptions;
  private readonly python = runtimeName(PYODIDE_PYTHON.id!);
  private readonly r = runtimeName(WEBR_R.id!);
  // The assets of the release the workspace runs
  private running: string;

  constructor(options: ReleasePoolsOptions) {
    this.options = options;
    this.running = options.assets;
  }

  /**
   * A Python pool, on the release the workspace runs, with `options` over that. It follows the
   * release where `follow` says so, and fetches ahead from the release it runs.
   */
  pythonPool(options: Partial<WorkerPoolOptions> & { egress?: boolean } = {}, follow = true): WorkerPool {
    const own: WorkerPool = this.options.pool({
      assets: this.running, prefetch: (declared) => this.options.prefetch(own.runningAssets, declared), libraries: this.options.libraries, ...options,
    });
    if (follow) {
      this.following.add(own);
    }
    return own;
  }

  /** The hosts of a sandbox, or of a git source beside the workspace: a Python pool of one host, which follows the release until it closes. */
  sandboxHosts(packages?: readonly PackageFile[]): { hosts: RuntimeHosts; close(): void } {
    const own = this.pythonPool({ workerLimit: 1, egress: false, ...(packages !== undefined && { packages }) });
    return {
      hosts: new Map([[this.python, own]]),
      close: () => {
        this.following.delete(own);
        own.close();
      },
    };
  }

  /** The workspace's environment releases, as the app keeps them, run on these pools and on `rPool`, the R pool, where there's one. */
  environmentReleases(rPool: WorkerPool | undefined): EnvironmentReleases {
    const { assets, releases, environment } = this.options;
    const current = () => environment.environment().then(({ release }) => release, () => undefined);
    return {
      current,
      assets: async (release) => (release === (await current()) ? assets : releases[release]),
      use: (at) => {
        this.running = at;
        this.following.forEach((own) => own.setAssets(at));
        const rAt = this.rAssetsOf(at);
        if (rPool !== undefined && rAt !== undefined) {
          rPool.setAssets(rAt);
        }
      },
      // A check's pools run the release: R bricks in the R pool where it runs the same webR assets, and
      // in one of their own otherwise, and each git source and pinned commit its draft opens in a
      // Python pool of its own on the release too, which doesn't follow use()
      hosts: (at) => {
        // The check runs the user's own bricks, which may send their secrets, as the workspace's pool does
        const own = this.pythonPool({ assets: at, workerLimit: 2, egress: true }, false);
        const rAt = this.rAssetsOf(at);
        const ownR = rPool === undefined || rAt === undefined || rAt === rPool.runningAssets ? undefined : this.options.rPool(rAt, { workerLimit: 1 });
        const checkR = ownR ?? rPool;
        const sources = new Set<WorkerPool>();
        return {
          hosts: new Map([[this.python, own], ...(checkR === undefined ? [] : [[this.r, checkR] as const])]),
          sandboxHosts: (packages?: readonly PackageFile[]) => {
            const source = this.pythonPool({ assets: at, workerLimit: 1, ...(packages !== undefined && { packages }) }, false);
            sources.add(source);
            return {
              hosts: new Map([[this.python, source]]),
              close: () => {
                sources.delete(source);
                source.close();
              },
            };
          },
          close: () => {
            own.close();
            ownR?.close();
            sources.forEach((source) => source.close());
            sources.clear();
          },
        };
      },
    };
  }

  // The webR assets of the release whose Pyodide assets are at `at`, or the app's own
  private rAssetsOf(at: string): string | undefined {
    const release = Object.entries(this.options.releases).find(([, url]) => url === at)?.[0];
    return (release === undefined ? undefined : this.options.rReleases[release]) ?? this.options.rAssets;
  }
}
