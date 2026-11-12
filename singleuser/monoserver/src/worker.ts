// The monoserver's Web Worker entry: the app starts a module worker that calls
// startMonoserver, and connects to the router with backend-worker's connectWorker. Bricks run in
// a pool of Pyodide hosts, which the window starts on the spawner port, from the Pyodide host's
// assets, and the pool reads the code a conversion imports and scans code from
// outside the workspace. The assets also
// hold the libraries' files, so the router has their bricks. The store is on a folder's driver,
// which keeps the workspace in the browser alone until the user chooses where else to keep it: a
// folder on the device, where the browser lets a page keep one, a folder in a cloud
// drive, where the app offers them, or a repo on a git host, in any browser.
// Each sandbox, which a bundle from outside
// opens in, runs its bricks in a pool of its own, of one host, which closes with it, and so
// does each git source the user adds beside the workspace, since its code came from outside too.
// R bricks run in a pool of webR hosts of their own, from the webR host's assets, where
// the app gives them: the pool starts a worker only when the first R brick runs, so a page
// with no R brick loads no webR file. Sandboxes and git sources run Python only. The
// scope's mqState() describes the pools, for a test to say where a brick stalled, and
// whether the window has connected yet. The Python pools run the release of the managed
// Python environment the workspace's lock pins, from the assets of that release the app keeps, and
// a check of a newer one runs in a pool of its own. The release is R's too: the R pool runs
// the webR assets of the release the workspace runs, where the app keeps them, and a check runs R
// bricks in an R pool of its own on the newer release's. The pools of every tab share seats,
// Web Locks, as many as one pool's limit, so tabs opened together don't start more workers than the
// device runs, and fetch ahead their libraries' packages one tab at a time. Where the app has
// default sources, a new workspace starts with them, as git sources at the release tags the app
// names, which the git sources' driver reads from their hosts, and the router lists the bricks of
// the libraries they hold at the commits the workspace reads them at, instead of the assets'
// (sources/default.ts), described from the assets' files of those libraries where the repos keep
// none. Their Python libraries run from those commits too: every Python pool, the workspace's, its
// sandboxes', its git sources' and pinned commits', and a release check's, gives each worker their
// packages with Start, which a worker's first Start waits for, and which it imports in place of its
// assets' wheels of them, whatever release of the environment the pool runs. Their R libraries do
// too: every R pool, the workspace's and a release check's, gives each worker those libraries with
// Start, which it attaches in place of its assets' copies of them. When the workspace removes one,
// adds it back or moves it, each pool's new workers take the code it has then.

import type { TrustedRoot } from '@microquant/contracts/provenance';
import type { DefaultSourcePin } from '@microquant/contracts/sources';
import { RuntimeSpawner, type PackageFile } from '@microquant/contracts/runtime-worker';
import { environmentAssets, type EnvironmentAssets } from '@microquant/pyodide-host/environment';
import { browserSeats, defaultWorkerLimit, runtimeName, WorkerPool, type Locks, type WorkerPoolOptions } from './hosts/index.ts';
import { listen, type Scope } from './listen.ts';
import { Drives, type DrivesOptions } from './store/drive/index.ts';
import { Repos } from './store/repo/index.ts';
import { fetchLibraries, retryingFetch, type Fetch, type LibraryBrick } from './registry/index.ts';
import { createRouter } from './router.ts';
import type { GitHostsOptions } from './bundles/git-hosts.ts';
import type { EnvironmentReleases } from './environments/workspace.ts';
import { sourcesEnvironment } from './environment.ts';
import { PYODIDE_PYTHON, WEBR_R } from './runtimes.ts';
import { GitSources, LibraryCode } from './sources/index.ts';

/** The Web Lock a tab holds while it fetches ahead its libraries' packages, so tabs take turns. */
export const PREFETCH_LOCK = 'mq-runtime-prefetch';

/** How long a runtime worker asked for before the window connects waits for it, in milliseconds. */
const WINDOW_WAIT_MS = 30_000;

export interface MonoserverOptions {
  /**
   * The URL of the Pyodide host's assets, ending in `/`: the workers start Pyodide
   * from it, and the libraries' files are in its `libraries/`.
   */
  assets: string;
  /**
   * The URL of the webR host's assets, ending in `/`, which the R pool's workers start
   * webR from. Default: none, so R bricks have no runtime to run in.
   */
  rAssets?: string;
  /** Reads the libraries' files. Default: the global fetch. */
  fetch?: Fetch;
  /**
   * How the pool interrupts a cancelled brick: `'call'` for workers that the window starts in
   * another agent cluster, such as the app's opaque-origin frame. Default: the pool's.
   */
  interrupts?: WorkerPoolOptions['interrupts'];
  /**
   * The trusted root widget packages' provenance is verified against: only the app's e2e
   * gives one, its fake Sigstore's. Default: Sigstore's public-good instance's.
   */
  trustedRoot?: TrustedRoot;
  /**
   * The cloud drives the workspace can be kept in, where each drive's API answers, and the
   * account service, where the build offers subscribers' accounts, on the global fetch.
   * Default: none, so the workspace can't be kept in one.
   */
  drives?: Omit<DrivesOptions, 'fetch'>;
  /** What the message of a library brick that isn't there ends with: how to get a newer library. Default: nothing. */
  missingBrickHint?: string;
  /**
   * The URLs of the assets of each release of the managed Python environment the app keeps, by
   * name, such as `py-2026.10`, ending in `/`: a workspace whose lock pins one runs it.
   * `assets` is the app's own release's, whatever this says. Default: none, so every workspace
   * runs the app's own.
   */
  releases?: Record<string, string>;
  /**
   * The URLs of the webR host's assets of each environment release the app keeps, by name, ending
   * in `/`: the R pool runs the one of the release the workspace runs. A release with none
   * runs on `rAssets`. Default: none, so every workspace's R bricks run on `rAssets`.
   */
  rReleases?: Record<string, string>;
  /**
   * The app's default sources, which a new workspace starts with, as git sources at the release
   * tags they name. Default: none, so the app's libraries are its built-in sources.
   */
  defaultSources?: readonly DefaultSourcePin[];
  /** The git hosts' fetch and API roots, which git sources and default sources are read with. Default: the global fetch, and the hosts' own APIs. */
  git?: GitHostsOptions;
}

/**
 * Serves the router on every port a CONNECT message brings to `scope`, with the libraries' bricks
 * and a pool of Pyodide hosts that the window starts. Calls wait until the libraries' files are
 * read, each tried again a few times after a failed request, and the workspace's default sources
 * were first read. If they can't be, the router has none of those library bricks, and the console says why.
 */
export function startMonoserver(
  scope: Scope,
  {
    assets, rAssets, fetch = globalThis.fetch, interrupts, trustedRoot, drives, missingBrickHint, releases = {}, rReleases = {}, defaultSources, git,
  }: MonoserverOptions,
): void {
  // The window that started the worker connects it at once, but the worker can take its CONNECT
  // after the first calls have started: the sync of the workspace's folder as the worker opens may
  // already describe a brick that changed in the folder, which needs a Pyodide host. So a host
  // asked for before the window connects waits for it, rather than failing that call, which would
  // leave the brick out of the sync until the next one.
  const spawner = new RuntimeSpawner({ waitForWindowMs: WINDOW_WAIT_MS });
  const runtime = PYODIDE_PYTHON.id!;
  // Each release's managed Python environment, by its assets: a computation fetches ahead
  // the packages its bricks' libraries declare from the release its pool runs
  const environments = new Map<string, EnvironmentAssets>();
  const environmentOf = (at: string): EnvironmentAssets => {
    const known = environments.get(at) ?? environmentAssets(at, fetch);
    environments.set(at, known);
    return known;
  };
  // The app's own, which a source's library declares packages from
  const environment = environmentOf(assets);
  // The seats of the workers of every tab, and the prefetches one tab at a time, where the browser has Web Locks
  const seats = browserSeats(defaultWorkerLimit());
  const locks = (globalThis.navigator as { locks?: Locks } | undefined)?.locks;
  const prefetch = (at: string, declared: Parameters<EnvironmentAssets['prefetch']>[0]): void => {
    const fetching = () => environmentOf(at).prefetch(declared);
    void (locks === undefined ? fetching() : locks.request(PREFETCH_LOCK, {}, fetching).catch(() => {}));
  };
  const poolOf = (options: Partial<WorkerPoolOptions> = {}) =>
    new WorkerPool({
      spawn: (at) => spawner.spawn(runtimeName(runtime), { assets: at }), assets, ...(interrupts !== undefined && { interrupts }), ...options,
    });
  // R's libraries' bricks run in the R pool, and are listed whether or not it's there
  const languages = { r: WEBR_R.id! };
  // Not those of the libraries the default sources hold, which their commits give
  const held = new Set((defaultSources ?? []).flatMap(({ libraries }) => libraries));
  const fromAssets = fetchLibraries(`${assets}libraries/`, runtime, fetch, languages, undefined, held)
    .catch((err: unknown): LibraryBrick[] => {
      console.error(`The monoserver has no library bricks: ${err instanceof Error ? err.message : String(err)}`);
      return [];
    });
  // The library code, which follows the workspace's default sources: their bricks, the packages of
  // the Python ones, which every Python pool's workers get, and the R ones, which every R pool's get
  const code = defaultSources === undefined ? undefined : fromAssets.then((bricks) => new LibraryCode(bricks));
  const libraries = code === undefined ? undefined : () => code.then((own) => own.packages());
  const rLibraries = code === undefined ? undefined : () => code.then((own) => own.rLibraries());
  // The assets' files of the default sources' libraries, which describe them at the release the app names
  const reading = retryingFetch(fetch);
  const appLibrary = async (name: string): Promise<unknown> => {
    const response = await reading(`${assets}libraries/${name}.json`);
    return response.ok ? response.json() as Promise<unknown> : undefined;
  };
  // The release the workspace runs, and the Python pools that follow it: the workspace's and its sandboxes'
  let running = assets;
  const following = new Set<WorkerPool>();
  const pythonPool = (options: Partial<WorkerPoolOptions> = {}, follow = true): WorkerPool => {
    const own: WorkerPool = poolOf({
      assets: running, prefetch: (declared) => prefetch(own.runningAssets, declared), ...(libraries !== undefined && { libraries }), ...options,
    });
    if (follow) {
      following.add(own);
    }
    return own;
  };
  // Only the workspace's pool takes the seats, which bound the workers of a browser's tabs: a tab's
  // other pools, its sandboxes', its git sources', R's and a release check's, run beside it as before,
  // since on one seat, as a 2-core device has, they would take it in turns, each new worker starting
  // again after a 5 s yield
  const pool = pythonPool(seats === undefined ? {} : { seats });
  const r = runtimeName(WEBR_R.id!);
  const rPoolOf = (at: string, options: Partial<WorkerPoolOptions> = {}) => poolOf({
    spawn: (from) => spawner.spawn(r, { assets: from }), assets: at, ...(rLibraries !== undefined && { rLibraries }), ...options,
  });
  const rPool = rAssets === undefined ? undefined : rPoolOf(rAssets);
  // Each pool's new workers take the library code the workspace's default sources have now
  const pools = new Set<WorkerPool>([pool, ...(rPool === undefined ? [] : [rPool])]);
  void code?.then((own) => own.onChange(() => [...pools, ...following].forEach((each) => each.restart())));
  // The webR assets of the release whose Pyodide assets are at `at`, or the app's own
  const rAssetsOf = (at: string): string | undefined => {
    const release = Object.entries(releases).find(([, url]) => url === at)?.[0];
    return (release === undefined ? undefined : rReleases[release]) ?? rAssets;
  };
  Object.assign(scope, {
    // Until the window's CONNECT comes, a pool's worker exits at once
    mqState: () => `${spawner.connected ? '' : 'no window is connected; '}the pool: ${pool.describe()}${rPool === undefined ? '' : `; the R pool: ${rPool.describe()}`}`,
  });
  const sandboxHosts = (packages?: readonly PackageFile[]) => {
    const own = pythonPool({ workerLimit: 1, ...(packages !== undefined && { packages }) });
    return {
      hosts: new Map([[runtimeName(runtime), own]]),
      close: () => {
        following.delete(own);
        own.close();
      },
    };
  };
  const current = () => environment.environment().then(({ release }) => release, () => undefined);
  const environmentReleases: EnvironmentReleases = {
    current,
    assets: async (release) => (release === (await current()) ? assets : releases[release]),
    use: (at) => {
      running = at;
      following.forEach((own) => own.setAssets(at));
      const rAt = rAssetsOf(at);
      if (rPool !== undefined && rAt !== undefined) {
        rPool.setAssets(rAt);
      }
    },
    // A check's pools run the release: R bricks in the R pool where it runs the same webR assets, and
    // in one of their own otherwise, and each git source and pinned commit its draft opens in a
    // Python pool of its own on the release too, which doesn't follow use()
    hosts: (at) => {
      const own = pythonPool({ assets: at, workerLimit: 2 }, false);
      const rAt = rAssetsOf(at);
      const ownR = rPool === undefined || rAt === undefined || rAt === rPool.runningAssets ? undefined : rPoolOf(rAt, { workerLimit: 1 });
      const checkR = ownR ?? rPool;
      const sources = new Set<WorkerPool>();
      return {
        hosts: new Map([[runtimeName(runtime), own], ...(checkR === undefined ? [] : [[r, checkR] as const])]),
        sandboxHosts: (packages?: readonly PackageFile[]) => {
          const source = pythonPool({ assets: at, workerLimit: 1, ...(packages !== undefined && { packages }) }, false);
          sources.add(source);
          return {
            hosts: new Map([[runtimeName(runtime), source]]),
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
  const folder = { ...(drives !== undefined && { drives: new Drives(drives) }), repos: new Repos() };
  const router = (code === undefined ? fromAssets : code)
    // The pool also reads code to import, for the conversion, and scans code from outside
    .then(async (library) => {
      const made = createRouter({
        hosts: new Map([[runtimeName(runtime), pool], ...(rPool === undefined ? [] : [[r, rPool] as const])]), library, missingBrickHint, analyser: pool, scanner: pool, sandboxHosts,
        environment: sourcesEnvironment(environment), environments: environmentReleases,
        // A private repo's source reads it with the token the window gave for its host
        sourceDrivers: [new GitSources({
          hosts: sandboxHosts, library, tokens: (repo) => folder.repos.sourceToken(repo), servers: folder.repos, ...(git !== undefined && { git }),
        })],
        ...(folder !== undefined && { folder }),
        ...(trustedRoot !== undefined && { packageTrustedRoot: trustedRoot }),
        ...(defaultSources !== undefined && library instanceof LibraryCode && {
          defaultSources, defaultLibraries: { code: library, describe: { appLibrary, runtime, languages } },
        }),
      });
      if (library instanceof LibraryCode) {
        await library.ready;
      }
      return made;
    });
  listen(scope, {
    unary: async (method, body, context) => (await router).unary(method, body, context),
    stream: async function* (method, body, context) {
      yield* (await router).stream(method, body, context);
    },
  }, spawner);
}
