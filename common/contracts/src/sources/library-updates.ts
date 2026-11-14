// A git library's update across the workspace: every dagboard of the browser's workspace that
// uses the library at another of its commits is checked at the commit the user reviewed and
// trusted, and only those that pass move to it, so the workspace keeps one version of each
// library. The others stay as they are, for the user to choose what to do with each. A dagboard
// brought into the workspace at another version of a library is checked the same way, at the
// workspace's version (CopyDagboardRequest's `align`).
//
// The commit may be one of the user's own, a fork made by editing one of the library's bricks,
// which then replaces the library across the workspace, as npm's `overrides` replaces a package:
// the dagboards at any of the library's commits from its repo, and at the fork's own earlier
// commits, are checked at the fork, and those that pass move to it. Dagboards at another fork of the
// library stay as they are.

/** A git library, by its repo, `<host>/<owner>/<repo>`, and the commit of its to check every dagboard at. */
export interface CheckLibraryUpdateRequest {
  repo: string;
  /** The commit's full sha, which the user reviewed and trusted, or one of their own, a fork. */
  to: string;
  /**
   * The dagboards, by id, to leave out of the check, such as one open in edit mode, whose bricks
   * move in its unsaved changes instead. Default: none.
   */
  except?: string[];
  /**
   * The user's own commits on the library whose dagboards are checked too, which an update
   * otherwise leaves as they are, such as the forks a rollback moves the workspace back from
   * (LibraryRollback's `forks`). Default: none.
   */
  forks?: string[];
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
  /**
   * The library's commits it uses now that the update moves from, each once, in the order its
   * nodes name them: all but the user's own, which only a fork's own earlier commits and the
   * request's `forks` are.
   */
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
  /** As CheckLibraryUpdateRequest's: the user's own commits the dagboards move from too. Default: none. */
  forks?: string[];
}

/** The dagboards that moved to the library's new commit, by id, in the request's order. */
export interface LibraryUpdateResult {
  repo: string;
  to: string;
  updated: string[];
}

/**
 * A git library that a dagboard brought into the workspace uses at another version than the
 * workspace runs, whose check at the workspace's version failed, as a library's update checks a
 * dagboard. The user then chooses: update the workspace's library to the dagboard's version, after
 * the same check of the workspace's other dagboards, or leave the dagboard in its source, where it
 * runs as built.
 */
export interface LibraryVersionChoice {
  /** The repo, in lower case. */
  repo: string;
  /** The commit the workspace runs, which the dagboard was checked at. */
  workspace: string;
  /** The version tag the workspace's commit was kept with, if any. */
  workspaceTag?: string;
  /** The commit the dagboard was built with, which an update of the workspace's library goes to: the one kept last, where it uses several. */
  dagboard: string;
  /** The version tag the dagboard's commit was kept with, if any. */
  dagboardTag?: string;
  /** Why the check failed, as LibraryDagboardCheck says it. */
  outcome: Exclude<LibraryDagboardCheck['outcome'], 'passes'>;
  /** As LibraryDagboardCheck's. */
  bricks?: string[];
  /** As LibraryDagboardCheck's. */
  message?: string;
}
