// Starting a runtime worker and interrupting the brick it runs: Start, with the runtime's assets,
// the interrupt buffer and the brick libraries it imports or attaches, and Interrupt, for a worker
// that can't share that buffer with the monoserver.

/** StartRuntimeWorker → `{}`, once the runtime is ready to run bricks. Called once, first. */
export const START_RUNTIME_WORKER = 'singleuser.RuntimeWorker/Start';

/**
 * `{}` → `{}`: interrupts the brick the worker runs, for a worker that the monoserver can't share
 * an interrupt buffer with, such as a Pyodide host in another origin's agent cluster. Start
 * then brings no buffer, and what relays the worker's port answers this call itself, at once, since
 * the worker is busy: it writes SIGINT to a buffer it gave the worker, and does nothing when no call
 * runs. It fails with UNIMPLEMENTED where it has no buffer, as on a page that isn't cross-origin
 * isolated. It never interrupts a call that comes after it on the port.
 */
export const INTERRUPT_RUNTIME_WORKER = 'singleuser.RuntimeWorker/Interrupt';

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
