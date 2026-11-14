// The Pyodide host: a runtime worker that runs bricks on bridge-core in Pyodide, one at a time,
// and serves the methods the monoserver's pool calls (@microquant/contracts/runtime-worker).
//
// - **Start** replaces the worker's Date with a UTC one, starts Pyodide from the assets it names,
//   gives Python the interrupt buffer when there is one, checks that Python is in UTC and imports
//   the host's module (py/pyodide_host/). It gives the module the lock Pyodide started from, whose
//   packages' imports the managed Python environment's rules read.
// - **Prestart.** A window that starts the worker before the pool asks for one can prestart it from
//   the same assets, which does all of that but the interrupt buffer, and Start then finds it
//   started, or starting.
// - **Start's packages,** the default libraries' packages and a git library's files, go where
//   Python imports them from first, and no package of the lock loads for a module they hold.
// - **A brick's call** loads the Pyodide packages that its code imports, with the libraries'
//   modules it reaches, once the module has checked them against the managed Python environment,
//   which fails the call FAILED_PRECONDITION for an import it refuses, naming the module. The module
//   answers it in binary protobuf.
// - **The analyser's calls,** AnalyzeCode and ReadCode for code, which read a file of a project's
//   zip too, AnalyzeProject for a project's zip, and AnalyzeSheet, ReadSheet and SheetTables for an
//   Excel workbook, load no package, since they neither import nor run the files they read. The
//   module answers them in JSON text, as it answers ScanCode, the static checks of code from
//   outside the workspace, whose imports it checks against the lock Pyodide started from.
// - **PutDataFiles** writes the workspace's data files that a brick reads into Pyodide's file
//   system, and removes those it doesn't, through the module.
// - **A failed Pyodide.** Once Pyodide has failed, as on a WebAssembly trap in WebKit, the call it
//   failed in and every later one fail UNAVAILABLE, for the pool to run them in another worker, and
//   so does Start, where Pyodide failed while starting, as it did in WebKit while it imported the
//   host's module. So does a call, Start included, once the runtime has failed where Pyodide can't
//   tell, as when one of WebKit's WebAssembly calls stalled (wasm.ts).
// - **Its state** says what it's doing, for a test to say where a worker stalled.

import { Code, CONNECT, RpcError, serve, type Endpoint, type Handler } from '@microquant/contracts/rpc';
import {
  PUT_DATA_FILES, SCAN_CODE, START_RUNTIME_WORKER, type CodeFile, type DataFiles, type PackageFile, type ScanFiles, type StartRuntimeWorker,
} from '@microquant/contracts/runtime-worker';
import type { PyodideAPI } from 'pyodide';
import type { PyProxy } from 'pyodide/ffi';
import { isPrestart } from './assets.ts';
import { brickRequest, codeRequest, dataFilesRequest, isCodeMethod, isServed, scanRequest, startRequest } from './host/requests.ts';
import { useUtcDate, type DateScope } from './utc.ts';

/** The host's Python module, which the Pyodide that `load` starts must import. */
export const HOST_MODULE = 'pyodide_host';

// How many times a call loads packages at most: a library, then what its modules import
const MAX_ROUNDS = 5;

export interface PyodideHostOptions {
  /**
   * Starts Pyodide with bridge_core, the generated `*_pb2` modules and the host's module
   * importable, from the assets that Start names. Called once, after the worker's Date is UTC.
   */
  load(start: StartRuntimeWorker): Promise<PyodideAPI>;
  /** Where the Date that Python reads is. Default: the worker's global scope. */
  scope?: DateScope;
  /**
   * Whether the runtime has failed where Pyodide can't tell, as when one of WebKit's WebAssembly
   * calls stalled (wasm.ts). Default: never.
   */
  failed?(): boolean;
}

// A status and the answer's value, or the failure's message, as the host's module gives them
type Answer = PyProxy & { toJs(): [number, Uint8Array | string | undefined] };

// The host's module, as Pyodide proxies it
interface HostModule extends PyProxy {
  imports(method: string, body: Uint8Array): Answer;
  use_lock(lock: string): void;
  answer(method: string, body: Uint8Array): Answer;
  // Pyodide gives Python None for undefined, and a JsNull for null
  code(
    method: string, name: string, data: Uint8Array, steps: readonly string[] | undefined, member: string | undefined,
    ranges: readonly string[] | undefined,
  ): Answer;
  put_data(paths: string[], files: Uint8Array[], remove: string[]): Answer;
  put_packages(paths: string[], files: Uint8Array[]): Answer;
  scan(paths: readonly string[], texts: readonly string[], modules: readonly string[]): Answer;
}

// A started host: it answers a brick's methods in binary protobuf, and the analyser's and the scan's in JSON text
interface Started {
  interrupt(buffer: Uint8Array): void;
  brick(method: string, body: Uint8Array): Promise<Uint8Array>;
  code(method: string, file: CodeFile): Promise<string>;
  put(files: DataFiles): Promise<void>;
  packages(files: readonly PackageFile[]): Promise<void>;
  scan(files: ScanFiles): Promise<string>;
}

// A host that prestart started, until Start claims it
interface Prestarted {
  assets: string;
  started: Promise<Started>;
}

/** The runtime worker's methods, and its start before Start. */
export interface PyodideHost extends Handler {
  /**
   * Starts Pyodide from `assets`, ending in `/`, before Start, as Start does but for the interrupt
   * buffer, which Start then gives. Start must name the same assets. Does nothing once the
   * host has started, or prestarted.
   */
  prestart(assets: string): void;
  /**
   * What the host is doing, and for how long, such as `answering mq.faasd.RuntimeWorker/Compute for
   * 3 s` or `idle after ... for 40 s`, for a test to say where a worker stalled. A worker
   * that runs Python answers nothing, this included, until Python returns.
   */
  state(): string;
}

/** Answers the runtime worker's methods: Start once, then the four for bricks, the analyser's, ScanCode and PutDataFiles. */
export function pyodideHost({ load, scope, failed = () => false }: PyodideHostOptions): PyodideHost {
  let started: Promise<Started> | undefined;
  let prestarted: Prestarted | undefined;
  // What it's doing, since when, and how many calls it's answering
  let doing = 'waiting for Start';
  let since = Date.now();
  let calls = 0;
  const step = (what: string): void => {
    doing = what;
    since = Date.now();
  };
  // Start, once: Python started, or the prestarted one claimed, and then Start's packages written
  const startOnce = async (method: string, body: unknown): Promise<unknown> => {
    if (started !== undefined) {
      throw new RpcError(Code.FAILED_PRECONDITION, 'the runtime worker has started');
    }
    const request = startRequest(method, body);
    started = prestarted === undefined ? start(load, request, step, failed, scope) : claim(prestarted, request);
    const host = await started;
    if (request.packages !== undefined && request.packages.length > 0) {
      await host.packages(request.packages);
    }
    return {};
  };
  const answer = async (method: string, body: unknown): Promise<unknown> => {
    if (method === START_RUNTIME_WORKER) {
      return startOnce(method, body);
    }
    if (!isServed(method)) {
      throw new RpcError(Code.UNIMPLEMENTED, `${method} is not served`);
    }
    if (started === undefined) {
      throw new RpcError(Code.FAILED_PRECONDITION, `${START_RUNTIME_WORKER} comes first`);
    }
    return answerStarted(started, method, body);
  };
  return {
    prestart: (assets) => {
      if (started === undefined && prestarted === undefined) {
        step('prestarting Pyodide');
        prestarted = { assets, started: start(load, { assets }, step, failed, scope) };
        // Start reports how it failed
        prestarted.started.then(() => calls === 0 && step('prestarted'), (err: unknown) => calls === 0 && step(`prestarting failed: ${messageOf(err)}`));
      }
    },
    unary: async (method, body) => {
      calls++;
      step(method === START_RUNTIME_WORKER ? 'starting Pyodide' : `answering ${method}`);
      let ended = `idle after ${method}`;
      try {
        return await answer(method, body);
      } catch (err) {
        ended = `idle after ${method} failed: ${messageOf(err)}`;
        throw err;
      } finally {
        if (--calls === 0) {
          step(ended);
        }
      }
    },
    state: () => `${doing} for ${Math.round((Date.now() - since) / 1000)} s`,
    stream: (method) => {
      throw new RpcError(Code.UNIMPLEMENTED, `${method} is not served`);
    },
  };
}

// A served method's answer, after Start: its request checked, and then the started host's answer
async function answerStarted(started: Promise<Started>, method: string, body: unknown): Promise<unknown> {
  if (method === PUT_DATA_FILES) {
    const files = dataFilesRequest(method, body);
    await (await started).put(files);
    return {};
  }
  if (method === SCAN_CODE) {
    const files = scanRequest(method, body);
    return (await started).scan(files);
  }
  if (isCodeMethod(method)) {
    const file = codeRequest(method, body);
    return (await started).code(method, file);
  }
  const request = brickRequest(method, body);
  return (await started).brick(method, request);
}

// Start's answer for a prestarted host, which gets the interrupt buffer now
async function claim({ assets, started }: Prestarted, request: StartRuntimeWorker): Promise<Started> {
  if (request.assets !== assets) {
    throw new RpcError(Code.FAILED_PRECONDITION, `the runtime worker started Pyodide from ${assets}, not ${request.assets}`);
  }
  const host = await started;
  if (request.interrupt !== undefined) {
    host.interrupt(request.interrupt);
  }
  return host;
}

// Start's, or a prestart's, start: the worker's Date made UTC, then Python started
async function start(
  load: PyodideHostOptions['load'], request: StartRuntimeWorker, step: (what: string) => void, broken: () => boolean, scope?: DateScope,
): Promise<Started> {
  useUtcDate(scope);
  const { py, host } = await startPython(load, request, broken);
  return new StartedHost(py, host, request.interrupt, step, broken);
}

// What Python checks once it starts, as bricks run in UTC
const UTC_CHECK = `
import time
if time.timezone or time.altzone:
    raise RuntimeError("bricks run in UTC, as on the servers, and this Python is in %s" % (time.tzname,))
`;

// Starts Pyodide from Start's assets, gives it the interrupt buffer when there is one, checks that
// Python is in UTC, and imports the host's module with the lock. A failure is UNAVAILABLE where
// Pyodide itself failed, and INTERNAL otherwise.
async function startPython(
  load: PyodideHostOptions['load'], request: StartRuntimeWorker, broken: () => boolean,
): Promise<{ py: PyodideAPI; host: HostModule }> {
  let loaded: PyodideAPI | undefined;
  try {
    const py = await load(request);
    loaded = py;
    if (request.interrupt !== undefined) {
      py.setInterruptBuffer(request.interrupt);
    }
    py.runPython(UTC_CHECK);
    const host = py.pyimport(HOST_MODULE) as HostModule;
    // What the environment's rules read of the lock
    const lock = Object.fromEntries(Object.entries(py.lockfile.packages).map(([name, { imports, depends }]) => [name, { imports, depends }]));
    host.use_lock(JSON.stringify(lock));
    return { py, host };
  } catch (err) {
    if (isFatal(err) || broken() || (loaded !== undefined && hasFailed(loaded))) {
      throw new RpcError(Code.UNAVAILABLE, `Pyodide failed while starting: ${messageOf(err)}`);
    }
    throw new RpcError(Code.INTERNAL, `could not start Pyodide: ${messageOf(err)}`);
  }
}

// A started host: each call goes to the host's module, unless Pyodide has failed
class StartedHost implements Started {
  private readonly py: PyodideAPI;
  private readonly host: HostModule;
  // The interrupt buffer Python reads, once Start, or the Start that claims a prestart, gives it
  private interrupts: Uint8Array | undefined;
  private readonly step: (what: string) => void;
  private readonly broken: () => boolean;

  constructor(py: PyodideAPI, host: HostModule, interrupts: Uint8Array | undefined, step: (what: string) => void, broken: () => boolean) {
    this.py = py;
    this.host = host;
    this.interrupts = interrupts;
    this.step = step;
    this.broken = broken;
  }

  interrupt(buffer: Uint8Array): void {
    this.interrupts = buffer;
    this.py.setInterruptBuffer(buffer);
  }

  brick(method: string, body: Uint8Array): Promise<Uint8Array> {
    return this.unlessFailed(async () => {
      await this.loadImports(method, body);
      return settle(this.host.answer(method, body)) as Uint8Array;
    });
  }

  code(method: string, { name, data, steps, member, ranges }: CodeFile): Promise<string> {
    return this.unlessFailed(() => settle(this.host.code(method, name, data, steps, member, ranges)) as string);
  }

  put({ files, remove = [] }: DataFiles): Promise<void> {
    return this.unlessFailed(() => {
      settle(this.host.put_data(files.map(({ path }) => path), files.map(({ data }) => data), [...remove]));
    });
  }

  packages(files: readonly PackageFile[]): Promise<void> {
    return this.unlessFailed(() => {
      settle(this.host.put_packages(files.map(({ path }) => path), files.map(({ data }) => data)));
    });
  }

  scan({ files, modules = [] }: ScanFiles): Promise<string> {
    return this.unlessFailed(() => {
      // The files may import what the lock that Pyodide started from gives
      const locked = Object.values(this.py.lockfile.packages).flatMap(({ imports }) => imports);
      return settle(this.host.scan(files.map(({ path }) => path), files.map(({ text }) => text), [...locked, ...modules])) as string;
    });
  }

  private failed(): boolean {
    return hasFailed(this.py) || this.broken();
  }

  // Answers, unless Pyodide failed before; and where it fails now, the call fails UNAVAILABLE
  private async unlessFailed<T>(answer: () => Promise<T> | T): Promise<T> {
    if (this.failed()) {
      throw new RpcError(Code.UNAVAILABLE, 'Pyodide failed in this worker before');
    }
    try {
      return await answer();
    } catch (err) {
      // As where a package's library stalled, which fails the call as the package's error
      if (this.broken() || (!(err instanceof RpcError) && (isFatal(err) || this.failed()))) {
        throw new RpcError(Code.UNAVAILABLE, `Pyodide failed: ${messageOf(err)}`);
      }
      throw err;
    }
  }

  // Loads the Pyodide packages that a brick's call imports. A library's modules can be read only
  // once its package is loaded, and they may import more: it asks the module again while that
  // loads something, MAX_ROUNDS times at most. The module refuses an import outside the environment.
  private async loadImports(method: string, body: Uint8Array): Promise<void> {
    const { py, host } = this;
    let previous: string | undefined;
    // Python reads no interrupt while packages load: Pyodide unpacks each in Python, and a
    // KeyboardInterrupt there would leave it half written, such as a library of scipy's cut short,
    // which no later load of it in this worker mends. A SIGINT written meanwhile stays in the
    // buffer, and stops the brick once Python reads it again, when the call is answered.
    let held = false;
    try {
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const code = settle(host.imports(method, body)) as string | undefined;
        if (!code || code === previous) {
          break;
        }
        previous = code;
        if (!held && this.interrupts !== undefined) {
          // Pyodide stops reading the buffer given undefined, which its type leaves out
          py.setInterruptBuffer(undefined as never);
          held = true;
        }
        const loaded = Object.keys(py.loadedPackages).length;
        const errors: string[] = [];
        this.step(`loading the packages that ${method} imports`);
        await py.loadPackagesFromImports(code, { messageCallback: () => {}, errorCallback: (e) => errors.push(e) });
        this.step(`answering ${method}`);
        if (errors.length > 0) {
          throw new RpcError(Code.INTERNAL, `could not load the packages the brick imports: ${errors.join('; ')}`);
        }
        if (Object.keys(py.loadedPackages).length === loaded) {
          break;
        }
      }
    } finally {
      if (held && this.interrupts !== undefined) {
        py.setInterruptBuffer(this.interrupts);
      }
    }
  }
}

// The answer's value, or an RpcError with its status
function settle(answer: Answer): Uint8Array | string | undefined {
  try {
    const [status, value] = answer.toJs();
    if (status !== Code.OK) {
      throw new RpcError(status, value as string);
    }
    return value;
  } finally {
    answer.destroy();
  }
}

// Whether Pyodide has failed: its API throws for good once it has
function hasFailed(py: PyodideAPI): boolean {
  try {
    void py.globals;
    return false;
  } catch {
    return true;
  }
}

// Whether `err` is the error Pyodide failed with, which it marks so: its API throws once it has
// handled it, but not where handling it failed too
const isFatal = (err: unknown): boolean =>
  typeof err === 'object' && err !== null && (err as { pyodide_fatal_error?: unknown }).pyodide_fatal_error === true;

// The last line of a Python traceback is the exception
const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err)).trim().split('\n').at(-1) ?? '';

/** A worker's global scope, or anything that receives messages with ports like it. */
export interface Scope {
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
}

/**
 * Serves `handler` on the port of each CONNECT message, as the window sends it with the worker's
 * port, and prestarts it on a Prestart message (`@microquant/pyodide-host/assets`).
 */
export function serveConnections(scope: Scope, handler: Handler & Partial<Pick<PyodideHost, 'prestart'>>): void {
  scope.addEventListener('message', (event) => {
    if (event.data === CONNECT && event.ports.length === 1) {
      serve(event.ports[0] as Endpoint, handler);
    } else if (isPrestart(event.data)) {
      handler.prestart?.(event.data.assets);
    }
  });
}
