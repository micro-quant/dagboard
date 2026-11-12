// The monoserver on Pyodide under Node (@microquant/monoserver/node), for the tests in
// test/pyodide/ and the samples' recording: the router with the libraries' bricks from
// the Pyodide host's assets, which build/assets.ts writes and the root's npm run test:pyodide
// builds first, and a pool of Pyodide hosts in worker threads (pyodide-worker.ts). The pool asks
// for them on the spawner port, and the caller's window starts them, as the app's window starts
// Web Workers. R bricks run in a pool of one webR host (webr-runtime.ts), which starts webR
// only when the first R brick runs, from what @microquant/r-bridge's npm run fetch puts in its
// .webr/. Called over a MessageChannel, as backend-worker calls it. The bricks' HTTP requests
// get recorded answers, when the caller gives them (recorded-http.ts), or fail. With the git
// hosts' roots, the user adds git sources, each of which, and each commit a dagboard pins, runs in
// a pool of one Pyodide host of its own, as the worker entry gives them. With default sources, which
// it reads from those roots too, a new workspace starts with them, the bricks of the libraries
// they hold are listed at the commits it reads them at, their Python libraries' packages go to
// every Pyodide host with Start, and their R libraries to every webR host, as the worker entry
// gives them.

import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { Worker, type Transferable as NodeTransferable } from 'node:worker_threads';
import { Client, serve } from '@microquant/contracts/rpc';
import { RuntimeSpawner, startRuntimeWorkers, type PackageFile, type WindowWorker } from '@microquant/contracts/runtime-worker';
import { runtimeName, WorkerPool } from '../hosts/index.ts';
import { fetchLibraries } from '../registry/index.ts';
import { createRouter, type Router, type RouterOptions } from '../router.ts';
import { PYODIDE_PYTHON, WEBR_R } from '../runtimes.ts';
import type { RecordedHttp } from './recorded-http.ts';
import { GitSources, LibraryCode } from '../sources/index.ts';
import { R_ASSETS, webrWorker } from './webr-runtime.ts';

export { answerKey, readAnswers, RECORDING_ORIGIN, type RecordedAnswer, type RecordedHttp } from './recorded-http.ts';

/** The Pyodide host's assets, as build/assets.ts writes them: a folder, which the host's Node loader reads as one. */
export const ASSETS = `${dirname(dirname(createRequire(import.meta.url).resolve('@microquant/pyodide-host/packages.json')))}/dist/`;

export const PYODIDE = runtimeName(PYODIDE_PYTHON.id!);

export const R = runtimeName(WEBR_R.id!);

// A Pyodide host in a worker thread, as the window's end sees a Web Worker, with the recorded answers `http` names
function pyodideWorker(http?: RecordedHttp): WindowWorker {
  const worker = new Worker(new URL('./pyodide-worker.ts', import.meta.url), {
    execArgv: ['--experimental-strip-types', '--disable-warning=ExperimentalWarning'],
    workerData: { http },
  });
  return {
    postMessage: (message, transfer) => worker.postMessage(message, transfer as NodeTransferable[]),
    terminate: () => void worker.terminate(),
    addEventListener: (_, listener) => worker.on('error', (err) => listener(Object.assign(new Event('error'), { message: err.message }))),
  };
}

// The libraries' files from the assets folder
const readFiles = async (url: string): Promise<Response> => new Response(await readFile(url));

export interface PyodideMonoserver {
  router: Router;
  client: Client;
  pool: WorkerPool;
  /** The R pool, of one webR host. */
  rPool: WorkerPool;
  close(): void;
}

/**
 * A router over `options`, with the libraries' bricks and one Pyodide host, under Pyodide's runtime
 * and the other runtime names in `alias`, which also reads the code a conversion imports and scans
 * code from outside the workspace, and one webR host for R's runtime. With `options.git`, the git
 * sources the user adds read the repos there, and run in Pyodide hosts of their own. Its bricks' HTTP requests
 * get the answers `http` records.
 * Throws when the assets haven't been built.
 */
export async function pyodideMonoserver(options: RouterOptions = {}, alias: string[] = [], http?: RecordedHttp): Promise<PyodideMonoserver> {
  if (!existsSync(`${ASSETS}pyodide-lock.json`)) {
    throw new Error(`${ASSETS} holds no assets: run npm run test:pyodide from the repo root, which builds them first`);
  }
  const window = new MessageChannel();
  const spawner = new RuntimeSpawner();
  spawner.connect(window.port1);
  const stopWorkers = startRuntimeWorkers(window.port2, { [PYODIDE]: () => pyodideWorker(http), [R]: webrWorker });
  const languages = { r: WEBR_R.id! };
  const held = new Set((options.defaultSources ?? []).flatMap(({ libraries: own }) => own));
  const assets = await fetchLibraries(`${ASSETS}libraries/`, PYODIDE_PYTHON.id!, readFiles, languages, undefined, held);
  // With default sources, the library code that follows the workspace's, whose packages and R
  // libraries every host gets with Start
  const code = options.defaultSources === undefined ? undefined : new LibraryCode(assets);
  const library = code ?? assets;
  const libraries = code === undefined ? {} : { libraries: () => code.packages() };
  const rLibraries = code === undefined ? {} : { rLibraries: () => code.rLibraries() };
  const appLibrary = async (name: string): Promise<unknown> => {
    const path = `${ASSETS}libraries/${name}.json`;
    return existsSync(path) ? JSON.parse(await readFile(path, 'utf8')) as unknown : undefined;
  };
  // One worker, so every brick runs in it, in order
  const pool = new WorkerPool({ spawn: () => spawner.spawn(PYODIDE), assets: ASSETS, workerLimit: 1, ...libraries });
  const rPool = new WorkerPool({ spawn: () => spawner.spawn(R), assets: R_ASSETS, workerLimit: 1, ...rLibraries });
  const hosts = new Map([...[PYODIDE, ...alias].map((name) => [name, pool] as const), [R, rPool] as const]);
  const own = new Set<WorkerPool>();
  const sandboxHosts = (packages?: readonly PackageFile[]) => {
    const sandbox = new WorkerPool({ spawn: () => spawner.spawn(PYODIDE), assets: ASSETS, workerLimit: 1, ...libraries, ...(packages !== undefined && { packages }) });
    own.add(sandbox);
    return {
      hosts: new Map([[PYODIDE, sandbox]]),
      close: () => {
        own.delete(sandbox);
        sandbox.close();
      },
    };
  };
  const git = options.git === undefined ? [] : [new GitSources({ hosts: sandboxHosts, library, git: options.git })];
  const router = createRouter({
    ...options, hosts, library, analyser: pool, scanner: pool, sandboxHosts, sourceDrivers: [...(options.sourceDrivers ?? []), ...git],
    ...(code !== undefined && { defaultLibraries: { code, describe: { appLibrary, runtime: PYODIDE_PYTHON.id!, languages } } }),
  });
  if (code !== undefined) {
    code.onChange(() => [pool, rPool, ...own].forEach((each) => each.restart()));
    await code.ready;
  }
  const rpc = new MessageChannel();
  const stop = serve(rpc.port2, router);
  const client = new Client(rpc.port1);
  return {
    router,
    client,
    pool,
    rPool,
    close: () => {
      client.close();
      stop();
      pool.close();
      rPool.close();
      own.forEach((sandbox) => sandbox.close());
      stopWorkers();
      [rpc.port1, rpc.port2, window.port1, window.port2].forEach((port) => port.close());
    },
  };
}
