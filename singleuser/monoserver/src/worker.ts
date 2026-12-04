// The monoserver's Web Worker entry: the app starts a module worker that calls startMonoserver,
// and connects to the router with backend-worker's connectWorker.
//
// The store is on a folder's driver, which keeps the workspace in the browser alone until the user
// chooses where else to keep it: a folder on the device, where the browser lets a page keep one, a
// folder in a cloud drive, where the app offers them, or a repo on a git host, in any browser.
//
// Bricks run in pools of runtime workers, which the window starts on the spawner port:
// - the workspace's bricks run in a pool of Pyodide hosts, from the Pyodide host's assets, and the
//   pool also reads the code a conversion imports and scans code from outside the workspace;
// - each sandbox, which a bundle from outside opens in, runs its bricks in a pool of its own, of one
//   host, which closes with it, and so does each git source the user adds beside the workspace,
//   since its code came from outside too. Sandboxes and git sources run Python only;
// - R bricks run in a pool of webR hosts of their own, from the webR host's assets, where the app
//   gives them. The pool starts a worker only when the first R brick runs, so a page with no R brick
//   loads no webR file.
// The pools of every tab share seats, Web Locks, as many as one pool's limit, so tabs opened
// together don't start more workers than the device runs, and fetch ahead their libraries' packages
// one tab at a time. The scope's mqState() describes the pools, for a test to say where a brick
// stalled, and whether the window has connected yet.
//
// The Python pools run the release of the managed Python environment the workspace's lock pins,
// from the assets of that release the app keeps, and a check of a newer one runs in a pool of its
// own. The release is R's too: the R pool runs the webR assets of the release the workspace runs,
// where the app keeps them, and a check runs R bricks in an R pool of its own on the newer release's.
//
// The app's libraries are its default sources: a new workspace starts with them, as git sources at
// the release tags the app names, which the git sources' driver reads from their hosts, and the
// router lists the bricks of the libraries they hold at the commits the workspace reads them at
// (sources/default.ts), described by the files of them the repos keep. Every pool gives each
// worker their code with Start:
// - every Python pool, the workspace's, its sandboxes', its git sources' and pinned commits', and a
//   release check's, gives their packages, which a worker's first Start waits for, whatever release
//   of the environment the pool runs, and which it imports in place of the wheels of them that the
//   assets of earlier releases hold;
// - every R pool, the workspace's and a release check's, gives their R libraries.
// When the workspace removes one, adds it back or moves it, each pool's new workers take the code
// it has then.

import type { TrustedRoot } from '@microquant/contracts/provenance';
import { RuntimeSpawner, type PackageFile } from '@microquant/contracts/runtime-worker';
import { create } from '@bufbuild/protobuf';
import { EnvironmentVariableSchema } from '@microquant/contracts/shared/runtime';
import { environmentAssets, type EnvironmentAssets } from '@microquant/pyodide-host/environment';
import { browserSeats, defaultWorkerLimit, runtimeName, WorkerPool, type Locks, type WorkerPoolOptions } from './hosts/index.ts';
import { listen, type Scope } from './listen.ts';
import { Drives, type DrivesOptions } from './store/drive/index.ts';
import { Repos } from './store/repo/index.ts';
import type { Fetch } from './registry/index.ts';
import { createRouter } from './router.ts';
import type { GitHostsOptions } from './bundles/git-hosts.ts';
import { ReleasePools } from './environments/release-pools.ts';
import { sourcesEnvironment } from './environment.ts';
import { PYODIDE_PYTHON, WEBR_R } from './runtimes.ts';
import { GitSources, LibraryCode, type ListedDefaultSource } from './sources/index.ts';

/** The Web Lock a tab holds while it fetches ahead its libraries' packages, so tabs take turns. */
export const PREFETCH_LOCK = 'mq-runtime-prefetch';

/** How long a runtime worker asked for before the window connects waits for it, in milliseconds. */
const WINDOW_WAIT_MS = 30_000;

export interface MonoserverOptions {
  /** The URL of the Pyodide host's assets, ending in `/`: the workers start Pyodide from it. */
  assets: string;
  /**
   * The URL of the webR host's assets, ending in `/`, which the R pool's workers start
   * webR from. Default: none, so R bricks have no runtime to run in.
   */
  rAssets?: string;
  /** Reads the assets' environment and fetches their packages ahead. Default: the global fetch. */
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
   * tags they name, and whose libraries are the app's, each with the listing of its repo's tree at
   * that tag where the build has one, so a new workspace asks the host's API for none of them.
   */
  defaultSources: readonly ListedDefaultSource[];
  /**
   * Reads the environment variables the workspace's own bricks get as each runs, such as those the
   * user keeps in this browser, by name and value. Default: none.
   */
  env?: () => Promise<readonly { name: string; value: string }[]>;
  /** The git hosts' fetch and API roots, which git sources and default sources are read with. Default: the global fetch, and the hosts' own APIs. */
  git?: GitHostsOptions;
}

/**
 * Serves the router on every port a CONNECT message brings to `scope`, with the default sources'
 * libraries' bricks and a pool of Pyodide hosts that the window starts. Calls wait until the
 * workspace's default sources were first read. If one can't be, the router has none of its
 * libraries' bricks, and the console says why.
 */
export function startMonoserver(
  scope: Scope,
  {
    assets, rAssets, fetch = globalThis.fetch, interrupts, trustedRoot, drives, missingBrickHint, releases = {}, rReleases = {}, defaultSources, git, env,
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
  // A pool whose workers run the user's own bricks, with `egress`, may send the user's secrets
  // through the window, as their placeholders ask; a sandbox's and a source's never do
  const poolOf = ({ egress = false, ...options }: Partial<WorkerPoolOptions> & { egress?: boolean } = {}) =>
    new WorkerPool({
      spawn: (at) => spawner.spawn(runtimeName(runtime), { assets: at, egress }), assets, ...(interrupts !== undefined && { interrupts }), ...options,
    });
  // R's libraries' bricks run in the R pool, and are listed whether or not it's there
  const languages = { r: WEBR_R.id! };
  // The library code, which follows the workspace's default sources: their bricks, the packages of
  // the Python ones, which every Python pool's workers get, and the R ones, which every R pool's get
  const code = new LibraryCode();
  const libraries = () => code.packages();
  const rLibraries = () => code.rLibraries();
  const r = runtimeName(WEBR_R.id!);
  const rPoolOf = (at: string, options: Partial<WorkerPoolOptions> = {}) => poolOf({
    spawn: (from) => spawner.spawn(r, { assets: from }), assets: at, rLibraries, ...options,
  });
  // The Python pools on the release the workspace runs, and those of a check of another
  const releasePools = new ReleasePools({ assets, rAssets, releases, rReleases, environment, pool: poolOf, rPool: rPoolOf, prefetch, libraries });
  // Only the workspace's pool takes the seats, which bound the workers of a browser's tabs: a tab's
  // other pools, its sandboxes', its git sources', R's and a release check's, run beside it as before,
  // since on one seat, as a 2-core device has, they would take it in turns, each new worker starting
  // again after a 5 s yield
  const pool = releasePools.pythonPool({ egress: true, ...(seats !== undefined && { seats }) });
  const rPool = rAssets === undefined ? undefined : rPoolOf(rAssets);
  // Each pool's new workers take the library code the workspace's default sources have now
  const pools = new Set<WorkerPool>([pool, ...(rPool === undefined ? [] : [rPool])]);
  code.onChange(() => [...pools, ...releasePools.following].forEach((each) => each.restart()));
  Object.assign(scope, {
    // Until the window's CONNECT comes, a pool's worker exits at once
    mqState: () => `${spawner.connected ? '' : 'no window is connected; '}the pool: ${pool.describe()}${rPool === undefined ? '' : `; the R pool: ${rPool.describe()}`}`,
  });
  const sandboxHosts = (packages?: readonly PackageFile[]) => releasePools.sandboxHosts(packages);
  const environmentReleases = releasePools.environmentReleases(rPool);
  const folder = { ...(drives !== undefined && { drives: new Drives(drives) }), repos: new Repos() };
  // The pool also reads code to import, for the conversion, and scans code from outside
  const made = createRouter({
    hosts: new Map([[runtimeName(runtime), pool], ...(rPool === undefined ? [] : [[r, rPool] as const])]), library: code, missingBrickHint, analyser: pool, scanner: pool, sandboxHosts,
    environment: sourcesEnvironment(environment), environments: environmentReleases,
    // A private repo's source reads it with the token the window gave for its host
    sourceDrivers: [new GitSources({
      hosts: sandboxHosts, library: code, tokens: (repo) => folder.repos.sourceToken(repo), servers: folder.repos, ...(git !== undefined && { git }),
    })],
    folder,
    ...(trustedRoot !== undefined && { packageTrustedRoot: trustedRoot }),
    defaultSources, defaultLibraries: { code, describe: { runtime, languages } },
    ...(env !== undefined && { env: async () => (await env()).map(({ name, value }) => create(EnvironmentVariableSchema, { name, value })) }),
  });
  const router = code.ready.then(() => made);
  listen(scope, {
    unary: async (method, body, context) => (await router).unary(method, body, context),
    stream: async function* (method, body, context) {
      yield* (await router).stream(method, body, context);
    },
  }, spawner);
}
