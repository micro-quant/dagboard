// PutDataFiles, which gives a runtime worker the workspace's data files that a brick reads.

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
