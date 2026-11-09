// ScanCode, the static checks of code from outside the workspace, and the files it takes.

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
