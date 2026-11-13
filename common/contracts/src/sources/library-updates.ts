// A git library's update across the workspace: every dagboard of the browser's workspace that
// uses the library at another of its commits is checked at the commit the user reviewed and
// trusted, and only those that pass move to it, so the workspace keeps one version of each
// library. The others stay as they are, for the user to choose what to do with each.

/** A git library, by its repo, `<host>/<owner>/<repo>`, and the commit of its to check every dagboard at. */
export interface CheckLibraryUpdateRequest {
  repo: string;
  /** The commit's full sha, which the user reviewed and trusted. */
  to: string;
  /**
   * The dagboards, by id, to leave out of the check, such as one open in edit mode, whose bricks
   * move in its unsaved changes instead. Default: none.
   */
  except?: string[];
}

/** A library's update checked: each of the workspace's dagboards that uses it at another commit, by id. */
export interface LibraryUpdateCheck {
  /** The repo, in lower case. */
  repo: string;
  to: string;
  dagboards: LibraryDagboardCheck[];
}

/**
 * A dagboard checked at the library's new commit:
 * - `passes`: its bricks' API is the same, and it computes to its saved results, or, with none
 *   saved, to what it computes at the commits it uses now;
 * - `api`: the new commit removed a brick it uses, or changed one's inputs or outputs in a way
 *   that breaks it, so its nodes need mapping;
 * - `differs`: it computes, but its results differ;
 * - `failed`: it fails to compute.
 * Only one that passes moves with the update; the others need the user's choice.
 */
export interface LibraryDagboardCheck {
  id: string;
  /** The library's commits it uses now, but for the user's own, each once, in the order its nodes name them. */
  from: string[];
  outcome: 'passes' | 'api' | 'differs' | 'failed';
  /**
   * For `api`, the bricks the new commit removed or broke, by module path, each once; for
   * `differs`, the bricks whose results differ or fail, by id, each once.
   */
  bricks?: string[];
  /** For `failed`, why. */
  message?: string;
}

/** The dagboards, by id, to move to the library's new commit: those its check passed. */
export interface ApplyLibraryUpdateRequest {
  repo: string;
  to: string;
  dagboards: string[];
}

/** The dagboards that moved to the library's new commit, by id, in the request's order. */
export interface LibraryUpdateResult {
  repo: string;
  to: string;
  updated: string[];
}
