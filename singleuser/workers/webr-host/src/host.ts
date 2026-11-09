// The webR host: a runtime worker that runs R bricks on the R bridge (common/workers/r) in
// webR, one at a time, and serves the methods the monoserver's pool calls
// (@microquant/contracts/runtime-worker), as the Pyodide host does for Python. Start starts webR
// from the assets it names, loads the bridge into it, sets R's zone to UTC, as bricks run on the
// servers, and puts the shims that mount R's recommended packages on a brick's first library() on
// R's search path (packages.ts). The bridge answers the three methods of a temporary brick in
// faasd.proto's messages, and PutDataFiles writes the workspace's data files that a brick reads
// where R's working directory has them, at data/<path>. Start also attaches the package code of
// R's brick libraries, once per worker: those that load gives, from the assets, with Start's own
// R libraries, such as the app's default libraries from their archives, in place of the assets'
// of the same names. Compute runs a library brick, `<library>.<module.path>`, as the bridge runs a
// temporary one, on its code from the library. The analyser's methods, which only Python has,
// aren't served.
//
// A brick's quit() or q() is the brick's error, and R lives on (quit.ts).
//
// The managed R environment: while a library's code runs, its package code at Start and its
// bricks at Compute, the shims load only the packages its DESCRIPTION declares, with the base's, and
// refuse any other by name. A temporary brick, the workspace's own code, loads any.
//
// Interrupts: the pool, or the frame that relays the worker's port, writes SIGINT to the buffer
// that Start gave, and the host, which waits on webR's worker while R runs, reads it every
// POLL_MILLISECONDS and interrupts R, once a call, however often the pool writes SIGINT again. The
// bridge catches the interrupt, so webR runs the next call, and the call fails INTERNAL, as a Python
// brick's KeyboardInterrupt does.
//
// A webR that fails, as when its worker stops, fails the call it failed in and every later one
// UNAVAILABLE, for the pool to run them in another worker, and so does Start where it failed while
// starting. Its state says what it's doing, for a test to say where a worker stalled.

import { create, fromBinary, toBinary } from '@bufbuild/protobuf';
import { Code, CONNECT, RpcError, serve, type Endpoint, type Handler } from '@microquant/contracts/rpc';
import {
  PUT_DATA_FILES, SIGINT, START_RUNTIME_WORKER, WORKER_COMPUTE, WORKER_COMPUTE_TMP_FN, WORKER_EXTRACT_TMP_FN_METADATA, WORKER_METHODS,
  WORKER_VALIDATE_SYNTAX, type DataFiles, type StartRuntimeWorker,
} from '@microquant/contracts/runtime-worker';
import {
  ComputeTmpFnRequestSchema, ComputeWorkerRequestSchema, ExtractTmpFnMetadataRequestSchema, FunctionMetadataSchema, FunctionResponseSchema,
} from '@microquant/contracts/shared/faasd';
import { BrickImportError, BridgeError, Interrupted, InvalidSyntax, RBridge, type RData, type RSession } from '@microquant/r-bridge';
import type { RLibrary } from '@microquant/r-bridge/library';
import { loadablePackages } from './environment.ts';
import { packagesShim, USE_PACKAGES } from './packages.ts';
import { QUIT_SHIM } from './quit.ts';
import { R_LIBRARIES } from './runtime.ts';

/** How often the host reads the interrupt buffer while R runs a brick. */
export const POLL_MILLISECONDS = 50;

/** What the host needs of a webR session, which webR's `WebR` gives. */
export interface WebRSession extends RSession {
  /** Interrupts the R code that runs. */
  interrupt(): void;
  /** Stops webR's worker. */
  close(): void;
  FS: {
    writeFile(path: string, data: Uint8Array): Promise<unknown>;
  };
}

/**
 * webR, started from the assets that Start names, the R bridge's code, R/'s files joined in
 * R_FILES's order, and R's brick libraries, whose bricks Compute runs.
 */
export interface LoadedWebR {
  webR: WebRSession;
  bridge: string;
  /** Default: none, so Compute finds no brick. */
  libraries?: RLibrary[];
  /**
   * Where R's recommended packages are, as the assets hold them, in packages/: Start's assets by
   * default. webR in Node mounts them from a folder (`@microquant/webr-host/packages`).
   */
  packages?: string;
}

export interface WebRHostOptions {
  /** Starts webR from the assets that Start names. Called once. */
  load(start: StartRuntimeWorker): Promise<LoadedWebR>;
  /** Default: POLL_MILLISECONDS. */
  pollMilliseconds?: number;
}

/** The runtime worker's methods. */
export interface WebRHost extends Handler {
  /** What the host is doing, and for how long, such as `answering mq.faasd.WorkerService/ComputeTmpFn for 3 s`. */
  state(): string;
}

// A started host
interface Started {
  brick(method: string, body: Uint8Array): Promise<Uint8Array>;
  put(files: DataFiles): Promise<void>;
}

const isStrings = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string');

const isSourceFiles = (value: unknown, text: 'text' | 'code'): boolean => Array.isArray(value) && value.every((file: Record<string, unknown> | null) =>
  typeof file?.path === 'string' && typeof file[text] === 'string');

const isRLibraries = (value: unknown): value is RLibrary[] => Array.isArray(value) && value.every((library: Partial<RLibrary> | null) =>
  typeof library?.name === 'string' && typeof library.version === 'string' && isStrings(library.packages) &&
  isSourceFiles(library.sources, 'text') && isSourceFiles(library.bricks, 'code'));

/**
 * Whether Start needs the assets' own R libraries, for a load to fetch: unless Start's `own`
 * replace every library of `held`, those the assets hold, R_LIBRARIES by default, the assets' of
 * the app's own release. The monoserver lists library bricks from those assets alone, so a library
 * that only an older release's assets held has no brick listed to run.
 */
export const needsAssetsLibraries = (own: readonly RLibrary[] = [], held: readonly { name: string }[] = R_LIBRARIES): boolean =>
  held.some(({ name }) => !own.some((library) => library.name === name));

/** The libraries `loaded` gives, from the assets, with each of Start's `own` in place of the one of its name, in name order. */
function startLibraries(loaded: readonly RLibrary[], own: readonly RLibrary[] = []): RLibrary[] {
  const byName = new Map(loaded.map((library) => [library.name, library]));
  own.forEach((library) => byName.set(library.name, library));
  return [...byName.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

const isDataFiles = (body: unknown): body is DataFiles => {
  const { files, remove } = (body ?? {}) as Partial<DataFiles>;
  return Array.isArray(files) && files.every((file: Partial<DataFiles['files'][number]> | null) =>
    typeof file?.path === 'string' && file.data instanceof Uint8Array) &&
    (remove === undefined || isStrings(remove));
};

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** Answers the runtime worker's methods: Start once, then a library brick's Compute, a temporary brick's three and PutDataFiles. */
export function webrHost({ load, pollMilliseconds = POLL_MILLISECONDS }: WebRHostOptions): WebRHost {
  let started: Promise<Started> | undefined;
  let doing = 'waiting for Start';
  let since = Date.now();
  let calls = 0;
  const step = (what: string): void => {
    doing = what;
    since = Date.now();
  };
  const answer = async (method: string, body: unknown): Promise<unknown> => {
    if (method === START_RUNTIME_WORKER) {
      if (started !== undefined) {
        throw new RpcError(Code.FAILED_PRECONDITION, 'the runtime worker has started');
      }
      const request = body as StartRuntimeWorker;
      if (request.rLibraries !== undefined && !isRLibraries(request.rLibraries)) {
        throw new RpcError(Code.INVALID_ARGUMENT, `${method}'s rLibraries are R libraries, each {name, version, packages, sources: [{path, text}], bricks: [{path, code}]}`);
      }
      started = start(load, request, pollMilliseconds);
      await started;
      return {};
    }
    if (method !== PUT_DATA_FILES && !(WORKER_METHODS as readonly string[]).includes(method)) {
      throw new RpcError(Code.UNIMPLEMENTED, `${method} is not served`);
    }
    if (started === undefined) {
      throw new RpcError(Code.FAILED_PRECONDITION, `${START_RUNTIME_WORKER} comes first`);
    }
    if (method === PUT_DATA_FILES) {
      if (!isDataFiles(body)) {
        throw new RpcError(Code.INVALID_ARGUMENT, `${method} takes {files: [{path, data}], remove?: [path]}, with each file's bytes as a Uint8Array`);
      }
      await (await started).put(body);
      return {};
    }
    if (!(body instanceof Uint8Array)) {
      throw new RpcError(Code.INVALID_ARGUMENT, `${method} takes its request in binary protobuf, as a Uint8Array`);
    }
    return (await started).brick(method, body);
  };
  return {
    unary: async (method, body) => {
      calls++;
      step(method === START_RUNTIME_WORKER ? 'starting webR' : `answering ${method}`);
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
    stream: (method) => {
      throw new RpcError(Code.UNIMPLEMENTED, `${method} is not served`);
    },
    state: () => `${doing} for ${Math.round((Date.now() - since) / 1000)} s`,
  };
}

// The R that writes and removes the data files: it makes each file's folder, and removes each
// file to remove, with the folders under data/ that it leaves empty. A path with "..", "." or an
// empty part was refused before.
const PREPARE_DATA = `{
  for (path in remove) {
    file <- file.path("data", path)
    if (file.exists(file) && !dir.exists(file)) file.remove(file)
    folder <- dirname(file)
    while (folder != "data" && dir.exists(folder) && length(list.files(folder, all.files = TRUE, no.. = TRUE)) == 0) {
      unlink(folder, recursive = TRUE)
      folder <- dirname(folder)
    }
  }
  for (path in write) {
    folder <- dirname(file.path("data", path))
    if (!dir.exists(folder) && !dir.create(folder, recursive = TRUE, showWarnings = FALSE)) stop("can't make the folder ", folder)
  }
  normalizePath(getwd())
}`;

const strings = (values: readonly string[]): RData => ({ type: 'character', names: null, values: [...values] });

async function start(load: WebRHostOptions['load'], request: StartRuntimeWorker, poll: number): Promise<Started> {
  let webR: WebRSession;
  let bridge: RBridge;
  let libraries: RLibrary[];
  // Whose code the shims load packages for: a library's, by its name, or the workspace's own, ""
  let scope = '';
  let loadable = new Map<string, string[]>();
  const use = async (library: string): Promise<void> => {
    if (library !== scope) {
      await webR.evalRString(USE_PACKAGES, { env: { library, allowed: strings(loadable.get(library) ?? []) } });
      scope = library;
    }
  };
  try {
    const loaded = await load(request);
    webR = loaded.webR;
    libraries = startLibraries(loaded.libraries ?? [], request.rLibraries);
    loadable = new Map(libraries.map(({ name, packages }) => [name, loadablePackages(packages)]));
    try {
      // Bricks see UTC, as on the servers, whatever the device's zone
      await webR.evalRString('{ Sys.setenv(TZ = "UTC"); "" }');
      bridge = await RBridge.start(webR, loaded.bridge);
      // R's recommended packages, which a brick's first library() mounts from the assets
      await webR.evalRString(packagesShim(loaded.packages ?? request.assets));
      // quit() and q() fail the brick instead of ending R, before the libraries' code runs
      await webR.evalRString(QUIT_SHIM);
      for (const library of libraries) {
        await use(library.name);
        await bridge.attachLibrary(library);
      }
      await use('');
    } catch (err) {
      webR.close();
      throw err;
    }
  } catch (err) {
    throw new RpcError(Code.UNAVAILABLE, `webR failed while starting: ${messageOf(err)}`);
  }
  // Each library brick's library and code, by its id in Compute, <library>.<module.path>
  const bricks = new Map<string, { library: string; code: string }>(libraries.flatMap(({ name, bricks }) => bricks.map(({ path, code }) => [`${name}.${path}`, { library: name, code }] as const)));
  const buffer = request.interrupt;
  let failed: string | undefined;
  // Runs a call on webR: a failure of webR itself, as when its worker stopped, fails the runtime
  const onWebR = async <T>(call: () => Promise<T>): Promise<T> => {
    if (failed !== undefined) {
      throw new RpcError(Code.UNAVAILABLE, `webR failed in this worker before: ${failed}`);
    }
    try {
      return await call();
    } catch (err) {
      if (err instanceof RpcError) {
        throw err;
      }
      if (err instanceof BrickImportError || err instanceof BridgeError || err instanceof InvalidSyntax || err instanceof Interrupted) {
        throw new RpcError(Code.INTERNAL, err.message);
      }
      failed = messageOf(err);
      throw new RpcError(Code.UNAVAILABLE, `webR failed: ${failed}`);
    }
  };
  // Interrupts R when the buffer says so, while `call` runs, once: webR keeps each interrupt until
  // R takes it, and the pool writes SIGINT again until the brick ends, as Pyodide can lose one. A
  // second interrupt would reach R while the bridge answers the first, or in the next call, where
  // nothing catches it and webR's session fails.
  const interruptible = async <T>(call: () => Promise<T>): Promise<T> => {
    if (buffer === undefined) {
      return call();
    }
    Atomics.store(buffer, 0, 0);
    let interrupted = false;
    const timer = setInterval(() => {
      if (Atomics.exchange(buffer, 0, 0) === SIGINT && !interrupted) {
        interrupted = true;
        webR.interrupt();
      }
    }, poll);
    try {
      return await call();
    } finally {
      clearInterval(timer);
      Atomics.store(buffer, 0, 0);
    }
  };
  const brick = async (method: string, body: Uint8Array): Promise<Uint8Array> => {
    if (method === WORKER_COMPUTE) {
      const { request: call, envVars, withStdouterr } = fromBinary(ComputeWorkerRequestSchema, body);
      const functionId = call?.functionId ?? '';
      const found = bricks.get(functionId);
      if (found === undefined) {
        throw new RpcError(Code.NOT_FOUND, `R's libraries have no brick ${functionId}`);
      }
      const { library, code } = found;
      await use(library);
      const tmp = create(ComputeTmpFnRequestSchema, { code, functionName: functionId, inputs: call?.inputs, envVars, withStdouterr });
      return toBinary(FunctionResponseSchema, await interruptible(() => bridge.computeTmpFn(tmp)));
    }
    // A temporary brick's code, its top level as its metadata is read too, is the workspace's own
    await use('');
    if (method === WORKER_COMPUTE_TMP_FN) {
      const response = await interruptible(() => bridge.computeTmpFn(fromBinary(ComputeTmpFnRequestSchema, body)));
      return toBinary(FunctionResponseSchema, response);
    }
    const request = fromBinary(ExtractTmpFnMetadataRequestSchema, body);
    if (method === WORKER_EXTRACT_TMP_FN_METADATA) {
      return toBinary(FunctionMetadataSchema, await bridge.extractTmpFnMetadata(request));
    }
    if (method === WORKER_VALIDATE_SYNTAX) {
      await bridge.validateSyntax(request);
      return new Uint8Array(0);
    }
    throw new RpcError(Code.UNIMPLEMENTED, `${method} is not served`);
  };
  const put = async ({ files, remove = [] }: DataFiles): Promise<void> => {
    const bad = [...files.map(({ path }) => path), ...remove].find((path) => path.split('/').some((part) => part === '' || part === '.' || part === '..'));
    if (bad !== undefined) {
      throw new RpcError(Code.INVALID_ARGUMENT, `${bad} isn't a data file's path: it has an empty part, "." or ".."`);
    }
    let cwd: string;
    try {
      cwd = await webR.evalRString(PREPARE_DATA, { env: { remove: strings(remove), write: strings(files.map(({ path }) => path)) } });
    } catch (err) {
      throw new RpcError(Code.INTERNAL, `could not write the data files: ${messageOf(err)}`);
    }
    for (const { path, data } of files) {
      try {
        await webR.FS.writeFile(`${cwd}/data/${path}`, data);
      } catch (err) {
        throw new RpcError(Code.INTERNAL, `could not write data/${path}: ${messageOf(err)}`);
      }
    }
  };
  return {
    brick: (method, body) => onWebR(() => brick(method, body)),
    put: (files) => onWebR(() => put(files)),
  };
}

/** A worker's global scope, or anything that receives messages with ports like it. */
export interface Scope {
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
}

/** Serves `handler` on the port of each CONNECT message, as the window sends it with the worker's port. */
export function serveConnections(scope: Scope, handler: Handler): void {
  scope.addEventListener('message', (event) => {
    if (event.data === CONNECT && event.ports.length === 1) {
      serve(event.ports[0] as Endpoint, handler);
    }
  });
}
