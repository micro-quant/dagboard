// The managed Python environment's release the workspace runs on, a check of a newer one, and
// how a source's environment can differ from the workspace's.

/**
 * A difference between a source's environment and the workspace's:
 * - `newer-release`, `older-release`: the release it was made in, or `required`, the oldest its
 *   library runs on, is newer or older than the workspace's;
 * - `missing`: a package its lock lists that the app's runtime lacks;
 * - `version`: a package both have, at other versions, or, for an R library, a version of R or of
 *   a package that its DESCRIPTION requires other than a floor, such as `< 0.20`, and the app's doesn't meet;
 * - `not-allowed`: a package its library declares that the managed environment never holds: its
 *   Python library's, or, with `runtime` `r`, the R library `library`'s, from its DESCRIPTION's
 *   Depends or Imports, off the R environment's base and allow-list;
 * - `floor`: the oldest version of a package, or of the language itself, `python` or `R`, that its
 *   library runs on, `floor`, such as `>=3.1`, newer than the app's environment release's
 *   `version`: from its pyenv.json's `packages` and `python`, or a `pyproject.toml`'s
 *   `dependencies` and `requires-python`, or, with `library`, its R library's renv.json, or its
 *   DESCRIPTION's `>=` requirements. Its bricks may fail on the older version, so the source is
 *   added only once the user accepts it;
 * - `mismatch`: where its R library `library`'s DESCRIPTION doesn't agree with the file that
 *   declares the same in workspace format 4, `file`: renv.json's floor for R, or for `package`,
 *   or settings.json's `version` for the DESCRIPTION's Version. `declared` is the file's value and
 *   `described` the DESCRIPTION's, each absent where it has none. The app reads the format's
 *   file, so it's a warning only.
 */
export type EnvironmentDifference =
  | { kind: 'newer-release' | 'older-release'; release: string; workspace: string; required?: true }
  | { kind: 'missing'; runtime: string; package: string; version: string }
  | { kind: 'version'; runtime: string; package: string; version: string; workspace: string }
  | { kind: 'not-allowed'; package: string; runtime?: 'r'; library?: string }
  | { kind: 'floor'; runtime: 'python' | 'r'; package: string; floor: string; version: string; library?: string }
  | { kind: 'mismatch'; runtime: 'r'; library: string; file: 'renv.json' | 'settings.json'; package?: string; declared?: string; described?: string };

/**
 * A package a source's library declares in its pyenv.json, or its `pyproject.toml`, that the
 * workspace's own pyenv.json doesn't list, which the preview offers to add there, with the
 * source's floor, such as `>=1.14`, or `*` for any version.
 */
export interface PackageFix {
  package: string;
  version: string;
}

/**
 * The managed Python environment's release the workspace runs on, as Settings' Sources
 * shows it beside the libraries. A release is named `py-<year>.<month>`, such as `py-2026.10`.
 */
export interface EnvironmentStatus {
  /** The release the workspace's lock pins. Default: none, for a workspace not saved since releases had names, which runs `current`. */
  pinned?: string;
  /** The release its bricks run on: the pinned one, or the app's where the app doesn't have it. Default: none, where the app's assets have no name. */
  running?: string;
  /** The app's own release. Default: none, where its assets have no name. */
  current?: string;
  /** The app's release, when it's newer than the pinned one, which the user may take after a check. Default: none. */
  update?: string;
  /** What needs a newer release than the pinned one: the libraries the workspace uses, and the dagboards brought in. */
  needs: EnvironmentNeed[];
}

/** A library, or a dagboard brought in, that needs a newer release than the workspace's. */
export interface EnvironmentNeed {
  kind: 'library' | 'dagboard';
  /** The library's name, or the dagboard's title. */
  name: string;
  /** The source the library is, by its namespace, for a library. */
  source?: string;
  /** The oldest release it runs on, which may be newer than the app's own. */
  release: string;
}

export interface CheckEnvironmentRequest {
  release: string;
}

/** A check of a release: each of the workspace's dagboards recomputed on it, beside its saved results. */
export interface EnvironmentCheck {
  /** The release checked. */
  release: string;
  /** The release the workspace runs on now. */
  from?: string;
  /** By title. */
  dagboards: DagboardCheck[];
}

/**
 * A dagboard recomputed on a release: `same` as its saved results, `differs` from them, `failed` to
 * compute, or `unsaved`, with no saved results to compare with.
 */
export interface DagboardCheck {
  id: string;
  outcome: 'same' | 'differs' | 'failed' | 'unsaved';
  /** For `differs`, the bricks whose results differ or fail, by id, each once. */
  bricks?: string[];
  /** For `failed`, why. */
  message?: string;
}

export interface ApplyEnvironmentRequest {
  release: string;
}
