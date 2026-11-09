// Where a dagboard lives, for the link that opens it there: in this browser alone, a folder on the
// device, a git repo's working tree, a cloud drive's folder or a repo the workspace is kept in.

import type { StorageDrive } from './drives.ts';
import type { FolderAccess } from './folder.ts';
import type { StorageRepo } from './repos.ts';

export interface ShareRequest {
  /** The dagboard's id, its title. */
  dagboard: string;
  /**
   * The bucket it's kept in: a source the user added, by its namespace, whose place the answer is,
   * or the workspace's, `_private`, as without one.
   */
  bucket?: string;
}

/** The dagboard in this browser alone, where no one else can open it. */
export interface BrowserShare {
  where: 'browser';
}

/** The dagboard in a folder that isn't a git repo, or that the app may not read until the user allows it again. */
export interface FolderShare {
  where: 'folder';
  /** The folder's name. The API gives no path. */
  folder: string;
  access: FolderAccess;
  /** Whether the folder has the dagboard's `.dgb`, which its link needs: none while the app may not read the folder. */
  saved?: boolean;
}

/** The dagboard in a folder that's a git repo's working tree, as git last left it. */
export interface GitShare {
  where: 'git';
  folder: string;
  /** Whether the folder has the dagboard's `.dgb`. */
  saved: boolean;
  /** The branch HEAD names, or none when it's detached. */
  branch?: string;
  /** The commit HEAD is at, or none before the first commit. */
  head?: string;
  /** The URL of the remote the branch pushes to, as the repo's config gives it without the token or password it may carry, or none without one. */
  remote?: string;
  /** The commit of the branch that the remote had when git last pushed or fetched, if any. */
  pushed?: string;
  /**
   * Whether the config names the branch's upstream, its remote and its branch there, as `git push -u`
   * sets them, so that a bare `git push` pushes it. A push without `-u` leaves the remote's
   * copy, `pushed`, but no upstream.
   */
  upstream: boolean;
  /** Whether the remote had HEAD's commit then: the pushed commit is HEAD's, or comes after it. */
  headPushed: boolean;
  /** Whether the pushed commit holds the dagboard. */
  inPushed: boolean;
  /**
   * The dagboard's files whose folder copy isn't the one HEAD's commit holds, changed, new or
   * removed, by their paths in the repo: its `.dgb` and its results, and its library's files.
   */
  uncommitted: string[];
}

/**
 * The dagboard in a folder in a cloud drive, by the drive's id for it, whose link opens it
 * there for whoever the user shares the folder with, through the drive's own sharing.
 */
export interface DriveShare {
  where: 'drive';
  /** The drive, or the subscriber's account, whose folders only they open. */
  drive: StorageDrive;
  /** The drive's id for the folder. */
  id: string;
  /** The folder's name. */
  folder: string;
  /** `prompt` until the window gives a token for the drive. */
  access: FolderAccess;
  /** Whether the folder has the dagboard's `.dgb`, which its link needs: none while the app may not read the folder. */
  saved?: boolean;
}

/**
 * The dagboard in a branch of a repo on a git host that the workspace is kept in, whose link
 * opens it from the repo for whoever the repo lets read it.
 */
export interface RepoShare {
  where: 'repo';
  repo: StorageRepo;
  /** `prompt` until the window gives a token for the host. */
  access: FolderAccess;
  /** Whether the branch has the dagboard's `.dgb`, which its link needs: none while the app may not read the repo. */
  saved?: boolean;
  /** The branch's commit as the app last synced it, which a link can pin. */
  commit?: string;
}

/** Where a dagboard lives, for its link. */
export type ShareCheck = BrowserShare | FolderShare | GitShare | DriveShare | RepoShare;
