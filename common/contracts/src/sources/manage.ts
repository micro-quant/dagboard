// Adding a source, after a preview of where its environment differs from the workspace's,
// changing it, and what removing it takes with it.

import type { DriveFolderRef, StorageFolderHandle } from '../storage.ts';
import type { EnvironmentDifference, PackageFix } from './environment.ts';
import type { AddableSourceKind, SourceAccess } from './source.ts';

/**
 * A source to add. A kind's own fields say where it is: a folder's handle, a drive's folder, or a
 * repo's URL and ref. Adding one that isn't valid is INVALID_ARGUMENT, a kind the app can't add
 * yet UNIMPLEMENTED, and read-write where the app may not write FAILED_PRECONDITION.
 */
export interface AddSourceRequest {
  kind: AddableSourceKind;
  /** A folder's: the folder the user chose. */
  folder?: StorageFolderHandle;
  /** A cloud source's: the folder in a drive the user signed in to, as the drive's folder list or picker gave it. */
  drive?: DriveFolderRef;
  /** A git source's: the repo's URL on GitHub or GitLab. */
  repo?: string;
  /** A git source's: a commit, branch or tag, or else the default branch. */
  ref?: string;
  /** A local source's name: by default, from its library's name (localNameFor). A published source's namespace is its URI, so it takes none. */
  name?: string;
  /** Default: the folder's or repo's name. */
  title?: string;
  /** Default: read-write where the app may write there, else read-only. */
  access?: SourceAccess;
  /**
   * Add it though its environment differs from the workspace's in a way its bricks can't run with, as
   * its preview showed: a package off the managed Python environment's allow-list, or off the R
   * environment's for an R library, a release newer than the app's, or a package floor newer than
   * its version. Default: such a source is refused.
   */
  acceptDifferences?: boolean;
  /**
   * The packages of its preview's `fixes`, by name, to add to the workspace's own pyenv.json with
   * the source, as the user confirmed them. A package that isn't one of its fixes is
   * INVALID_ARGUMENT. Default: none.
   */
  addPackages?: string[];
}

/**
 * A source as Add would add it, and where the environment it was made in differs from the
 * workspace's: the release its lock pins, or its library requires, and the packages, with their
 * versions, of each runtime its lock lists, beside the app's.
 */
export interface SourcePreview {
  title: string;
  library: string;
  location?: string;
  /** The access it would open with. */
  access: SourceAccess;
  /** The release the workspace runs on. Default: none, where the app's assets have no name. */
  workspace?: string;
  /**
   * What differs, the releases first, then the packages its library declares off the allow-list, and
   * those of its lock, by runtime and name, then what its R libraries require, library by library. None when nothing does.
   */
  differences: EnvironmentDifference[];
  /**
   * The fix the app proposes: the release to update the workspace to, the app's own, where the
   * source was made in or requires a newer one than the workspace's that the app has. The update
   * runs its check first, and the workspace moves only once the user confirms it. Default: none.
   */
  update?: string;
  /** Whether Add refuses it without acceptDifferences, since its bricks can't run here as they are. */
  blocked: boolean;
  /**
   * Where the workspace declares its own packages in a pyenv.json, the packages the source's
   * library declares that it doesn't list, which Add adds there as `addPackages` names them, in
   * name order. Default: none.
   */
  fixes?: PackageFix[];
}

/** A source's changes. A published source's namespace never changes, and the browser's is always `workspace`. */
export interface UpdateSourceRequest {
  namespace: string;
  /** A local source's new local name. */
  name?: string;
  title?: string;
  access?: SourceAccess;
}

export interface RemoveSourceRequest {
  namespace: string;
  /**
   * Remove the commits of it that the workspace's dagboards pin too, so their bricks are missing.
   * Default: the workspace keeps them, and those dagboards keep working, at those commits.
   */
  removePinned?: boolean;
}

export interface SourceUsageRequest {
  namespace: string;
}

/**
 * What removing a source takes with it: the dagboards of the workspace's other sources that use its
 * bricks, which keep working at the commits they pin unless those are removed too, and its own
 * dagboards, which leave with it. A plain-file source's bricks are used only by its own dagboards
 * (CROSS_SOURCE), so only a git source's are used elsewhere. A commit of the user's own on a git
 * library is the workspace's, which stays, so a dagboard that pins only such commits isn't
 * listed.
 */
export interface SourceUsage {
  namespace: string;
  /** In source, then id, order: the browser workspace's first. */
  using: SourceDagboard[];
  /** Its own dagboards' ids, in id order: none while the app can't read it. */
  own: string[];
}

/** A dagboard, by the namespace of the source it's in, and its id, its title. */
export interface SourceDagboard {
  source: string;
  id: string;
}
