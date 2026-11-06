// A runtime worker's methods: the monoserver runs each brick in a worker
// that hosts one runtime, such as the Pyodide host (singleuser/workers/pyodide-host). The worker
// serves faasd-worker's four WorkerService methods for bricks over the postMessage RPC (rpc.ts),
// with the shared messages of faasd.proto in binary protobuf: each body and answer is a
// Uint8Array, which postMessage copies as it is. A failed call rejects with faasd-worker's code.
// Before them, the monoserver calls Start, the single-user edition's own method, with no proto,
// in the `singleuser.` package as the Bundles methods are. A Python worker also serves the
// analyser's methods, with no proto either: AnalyzeCode and ReadCode for code, which
// read a file of a project's zip too, AnalyzeProject, the zip's overview, AnalyzeSheet,
// ReadSheet and SheetTables for an Excel workbook, and ScanCode, the static checks of code
// from outside the workspace. Every worker also serves PutDataFiles, which gives it the
// workspace's data files that a brick reads.
//
// Both ends are here because the monoserver and the workers may share only the contracts.

import { CONNECT, type Endpoint } from './rpc.ts';

const WORKER_SERVICE = 'mq.faasd.WorkerService';

/** ComputeWorkerRequest → FunctionResponse: a library brick, `<package>.<module.path>`. */
export const WORKER_COMPUTE = `${WORKER_SERVICE}/Compute`;
/** ComputeTmpFnRequest → FunctionResponse: a temporary brick, with its code. */
export const WORKER_COMPUTE_TMP_FN = `${WORKER_SERVICE}/ComputeTmpFn`;
/** ExtractTmpFnMetadataRequest → FunctionMetadata. */
export const WORKER_EXTRACT_TMP_FN_METADATA = `${WORKER_SERVICE}/ExtractTmpFnMetadata`;
/** ExtractTmpFnMetadataRequest → google.protobuf.Empty, which is no bytes. */
export const WORKER_VALIDATE_SYNTAX = `${WORKER_SERVICE}/ValidateSyntax`;

/** The four methods, which a worker serves once it has started. */
export const WORKER_METHODS = [WORKER_COMPUTE, WORKER_COMPUTE_TMP_FN, WORKER_EXTRACT_TMP_FN_METADATA, WORKER_VALIDATE_SYNTAX] as const;

/** StartRuntimeWorker → `{}`, once the runtime is ready to run bricks. Called once, first. */
export const START_RUNTIME_WORKER = 'singleuser.RuntimeWorker/Start';

/**
 * CodeFile → its analysis, as compact JSON text valid against contracts/ai/code-analysis.json
 * (bridge-core's `bridge_core.analysis.analyze`). Like ReadCode, it loads no package and
 * neither imports nor runs any of the file, and fails a file the analyser refuses with
 * INVALID_ARGUMENT, whose message says why for the user.
 */
export const ANALYZE_CODE = 'singleuser.RuntimeWorker/AnalyzeCode';
/** CodeFile → the source of its steps, as JSON text: CodeSteps (bridge-core's `bridge_core.analysis.read_code`). */
export const READ_CODE = 'singleuser.RuntimeWorker/ReadCode';
/**
 * CodeFile, a project's zip → its overview, as compact JSON text valid against
 * contracts/ai/project-analysis.json (bridge-core's `bridge_core.analysis.analyze_project`): its
 * files, the project's modules each imports, the packages, and what it leaves out. Like the two
 * above, it loads no package and neither imports nor runs any of the files, and fails a zip it
 * can't read, or one over its caps, with INVALID_ARGUMENT, whose message says why for the user.
 */
export const ANALYZE_PROJECT = 'singleuser.RuntimeWorker/AnalyzeProject';
/**
 * CodeFile, an Excel workbook (.xlsx or .xlsm) → its analysis, as compact JSON text valid against
 * contracts/ai/sheet-analysis.json (bridge-core's `bridge_core.analysis.analyze_sheet`): its data
 * tables, inputs, formula groups, charts and the values Excel saved, with a table's rows and a
 * group's values past the first ten left out. It evaluates nothing, and fails a file it can't read,
 * such as an .xls or a password-protected workbook, with INVALID_ARGUMENT, whose message says why
 * for the user, as ReadSheet and SheetTables do.
 */
export const ANALYZE_SHEET = 'singleuser.RuntimeWorker/AnalyzeSheet';
/** CodeFile, with the ranges to read → their cells, as JSON text: SheetCells (`bridge_core.analysis.read_sheet`). */
export const READ_SHEET = 'singleuser.RuntimeWorker/ReadSheet';
/** CodeFile → each table's data file, as JSON text: SheetTable[] (`bridge_core.analysis.sheet_tables`). */
export const SHEET_TABLES = 'singleuser.RuntimeWorker/SheetTables';

/** The analyser's methods, which a Python worker serves once it has started. */
export const CODE_METHODS = [ANALYZE_CODE, READ_CODE, ANALYZE_PROJECT, ANALYZE_SHEET, READ_SHEET, SHEET_TABLES] as const;

/**
 * ScanFiles → the static findings in the files, as compact JSON text valid against
 * contracts/ai/code-scan.json (bridge-core's `bridge_core.scan`), with their imports checked
 * against the runtime's lock. Like the analyser's methods, it loads no package and neither imports
 * nor runs any of the files. A Python worker serves it once it has started.
 */
export const SCAN_CODE = 'singleuser.RuntimeWorker/ScanCode';

/** Python files to scan, with no proto: a source's at a commit, or the ones an update changes. */
export interface ScanFiles {
  /** Each file's path, such as `prices/load.py`, and its text. */
  files: { path: string; text: string }[];
  /**
   * The top-level modules the files may import besides the standard library, the runtime's lock
   * and the files' own: the rest of a source's, when only an update's changed files are given.
   */
  modules?: readonly string[];
}

/**
 * `{}` → `{}`: interrupts the brick the worker runs, for a worker that the monoserver can't share
 * an interrupt buffer with, such as a Pyodide host in another origin's agent cluster. Start
 * then brings no buffer, and what relays the worker's port answers this call itself, at once, since
 * the worker is busy: it writes SIGINT to a buffer it gave the worker, and does nothing when no call
 * runs. It fails with UNIMPLEMENTED where it has no buffer, as on a page that isn't cross-origin
 * isolated. It never interrupts a call that comes after it on the port.
 */
export const INTERRUPT_RUNTIME_WORKER = 'singleuser.RuntimeWorker/Interrupt';

/**
 * DataFiles → `{}`: writes the workspace's data files where a brick reads them, at `data/<path>`
 * under the worker's working directory, each replacing any file there, and removes those it names
 * to remove. The pool calls it before a brick, so that the worker holds the data
 * files the brick names, in its code or its inputs, and no others. A path outside `data/` fails
 * with INVALID_ARGUMENT, before anything changes.
 */
export const PUT_DATA_FILES = 'singleuser.RuntimeWorker/PutDataFiles';

/** PutDataFiles's request, with no proto. */
export interface DataFiles {
  files: DataFileBytes[];
  /** The paths of files to remove, as `DataFileBytes.path` gives them: a file that isn't there is no failure. */
  remove?: string[];
}

/** A workspace data file, as a worker gets it. */
export interface DataFileBytes {
  /** Its path under `data/`, as the workspace keeps it, such as `sales/Orders.csv`: no `..`, `.` or empty parts. */
  path: string;
  data: Uint8Array;
}

/** A file to read, such as a notebook, a Python module, a CSV or an Excel workbook, with no proto. */
export interface CodeFile {
  /**
   * The file's name, whose extension says how it's read: `.ipynb`, `.py`, or any other text,
   * `.zip` for AnalyzeProject, and `.xlsx` or `.xlsm` for the sheet methods; or a zip's, with
   * `member`, the file of it to read.
   */
  name: string;
  /** Its bytes, at most 20 MB. */
  data: Uint8Array;
  /** For ReadCode, the steps to read, by the ids its analysis gives them. Default: every step. */
  steps?: readonly string[];
  /**
   * For AnalyzeCode, ReadCode and the sheet methods on a project's zip, the path of the file in it
   * to read, such as `sales/report.ipynb` or `sales/model.xlsx`, which the answer names
   * `<zip>/<path>`. Default: the file itself.
   */
  member?: string;
  /**
   * For ReadSheet, the ranges to read: an area such as `Orders!A1:D20`, which names its sheet
   * when the workbook has several, a sheet's name, a table's or a defined name. Default: every sheet.
   */
  ranges?: readonly string[];
}

/**
 * ReadCode's answer. It reads what AnalyzeCode refuses too, apart from a file over 20 MB or that
 * isn't text: a notebook in another nbformat or for another kernel by its cells, and any other
 * text whole, as the step `file`.
 */
export interface CodeSteps {
  /** The file's name. */
  file: string;
  /** The steps asked for, in the file's order, until their source reaches 100 KiB. */
  steps: CodeStep[];
  /** The steps left out after those, by their ids, to ask for again. */
  omitted: string[];
}

/** A step's source, without its outputs. */
export interface CodeStep {
  id: string;
  kind: 'code' | 'markdown' | 'raw';
  /** Its first and last line, from 1: in the cell's source for a notebook, and in the file otherwise. */
  lines: { start: number; end: number };
  source: string;
  /** Whether it was cut at a line end, at 100 KiB: `lines` then says what `source` holds. */
  truncated: boolean;
}

/**
 * ReadSheet's answer: the cells of the ranges asked for, in their order and each range's by row,
 * until there are 2000. A table's rows past its first ten, and a formula group's cells past its
 * first ten, are left out, as the analysis leaves them out: the dagboard reads them from the
 * table's data file, and the check compares the rest.
 */
export interface SheetCells {
  /** The file's name. */
  file: string;
  cells: SheetCell[];
  /** How many cells were left out as a table's or a group's. */
  withheld: number;
  /** Whether the cells stop at 2000, before the ranges end. */
  truncated: boolean;
}

/** A cell, with the value Excel saved for it. */
export interface SheetCell {
  /** Its sheet and name, such as `Orders!B2` or `'My Sheet'!B2`. */
  cell: string;
  /** `text`, `number`, `boolean`, `date`, `datetime`, `time` or `error`, or null for a formula with no value saved. */
  type: string | null;
  /** Its value: a date or a time in ISO 8601, and an error as Excel writes it, such as `#N/A`. */
  value: string | number | boolean | null;
  /** Its formula, with its `=`, or null for a constant. */
  formula: string | null;
}

/** A table's data file, as the analysis names it: CSV with a header row, in UTF-8. */
export interface SheetTable {
  /** Its path in the workspace's data files, such as `sales/Orders.csv`. */
  path: string;
  text: string;
}

/** The value written to the interrupt buffer to interrupt the running brick: SIGINT. */
export const SIGINT = 2;

export interface StartRuntimeWorker {
  /** The URL of the folder the runtime's assets are in, such as Pyodide and its packages, ending in `/`. */
  assets: string;
  /**
   * On a cross-origin isolated page, a Uint8Array of one byte over a SharedArrayBuffer, which the
   * monoserver sets to SIGINT to interrupt the running brick, and the runtime sets back to 0 when
   * it has. Absent elsewhere: a cancelled brick's worker is then terminated.
   */
  interrupt?: Uint8Array;
  /**
   * The Python files of the brick libraries that the runtime imports from them rather than from
   * its own packages, such as the app's default libraries' packages and a git library's files at
   * the commit the worker runs, which the runtime puts first on its import path before any
   * brick runs, so a brick imports its library's other modules. The runtime loads none of its
   * own packages for a top-level module these files hold, such as a library's wheel. A path
   * outside that folder fails Start with INVALID_ARGUMENT.
   */
  packages?: PackageFile[];
  /**
   * The R brick libraries that an R runtime attaches before any brick runs, in place of its own
   * libraries of the same names, such as the app's default R libraries from their archives. A
   * runtime that runs no R leaves them alone. A value that isn't a list of R libraries fails Start
   * with INVALID_ARGUMENT.
   */
  rLibraries?: RLibrary[];
}

/**
 * An R library of bricks, an R package, as a runtime attaches it: its package code, which its
 * bricks call, and its bricks' code.
 */
export interface RLibrary {
  /** Its package's name, which the app calls it too, such as rexamples. */
  name: string;
  /** Its package's version, from its DESCRIPTION. */
  version: string;
  /**
   * The packages its bricks may load, as its DESCRIPTION's Depends and Imports name them, without R
   * itself, such as stats and survival: the runtime refuses a brick's load of any other package of
   * the managed R environment.
   */
  packages: string[];
  /** R/'s files, such as R/series.R, in the order R collates them. */
  sources: { path: string; text: string }[];
  /** Each brick's module path, its file's path under inst/bricks/ with dots, such as ts.stl, and its code. */
  bricks: { path: string; code: string }[];
}

/** A package's file, as a worker gets it with Start. */
export interface PackageFile {
  /** Its path from the folder on the import path, such as `rates/fx/helpers.py`: no `..`, `.` or empty parts. */
  path: string;
  data: Uint8Array;
}

// Starting runtime workers: the window starts them, not the monoserver's worker, and
// hands each one a port the monoserver calls it on. connectWorker sends the monoserver a second
// port with CONNECT, the spawner port. On it, the monoserver posts a spawn, which transfers the new
// worker's port and may name the runtime's assets it starts from, such as a pinned release of the
// managed Python environment's, and a terminate, and the window answers an exit for a
// worker that stopped by itself. The window passes each worker its port with CONNECT (rpc.ts), as connectWorker does the
// monoserver's.

/** What the monoserver posts on the spawner port. A spawn transfers the port the worker serves its methods on. */
export type SpawnerMessage = { kind: 'spawn'; id: number; runtime: string; assets?: string } | { kind: 'terminate'; id: number };

/** What a spawn tells the window of the worker to start: the URL of the runtime's assets it starts from, ending in `/`, where the spawn names them. */
export interface SpawnOptions {
  assets?: string;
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
        const worker = start(typeof data.assets === 'string' ? { assets: data.assets } : {});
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

/** The monoserver's end: starts runtime workers in the window that connected last. */
export class RuntimeSpawner {
  private port?: TransferEndpoint;
  private readonly exits = new Map<number, (message: string) => void>();
  private nextId = 1;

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
  }

  /** A new worker for `runtime`, from the assets `options` names, if any. With no window connected, it exits at once. */
  spawn(runtime: string, { assets }: SpawnOptions = {}): RuntimeWorker {
    const id = this.nextId++;
    const { port1, port2 } = new MessageChannel();
    const window = this.port;
    let exit!: (message: string) => void;
    const exited = new Promise<string>((resolve) => {
      exit = resolve;
    });
    if (window === undefined) {
      exit('no window is connected to start runtime workers in');
    } else {
      this.exits.set(id, exit);
      window.postMessage({ kind: 'spawn', id, runtime, ...(assets !== undefined && { assets }) } satisfies SpawnerMessage, [port2]);
    }
    return {
      port: port1,
      exited,
      terminate: () => {
        this.exits.delete(id);
        window?.postMessage({ kind: 'terminate', id } satisfies SpawnerMessage);
        port1.close();
      },
    };
  }
}
