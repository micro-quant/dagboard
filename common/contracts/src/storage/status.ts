// Where the workspace is kept, as the monoserver's storage driver says: in this browser alone,
// or there and in a folder it syncs with, on the device, in a cloud drive, in the subscriber's
// account or in a branch of a repo on a git host.

import type { StorageDrive } from './drives.ts';
import type { FolderAccess, StorageFolderHandle } from './folder.ts';
import type { StorageRepo } from './repos.ts';
import type { SyncReview, SyncUndo } from './sync.ts';

/** No fields yet. */
export type StorageStatusRequest = Record<string, never>;

/**
 * Where a driver keeps the workspace: in this browser, the origin's IndexedDB, or there and in a
 * folder on the device that it syncs with.
 */
export type StorageLocation = 'browser' | 'folder';

/** What the status says of the workspace's library, where it is kept. */
export interface LibraryNameStatus {
  /**
   * Whether the workspace's library still has the name nobody chose, `workspace`, and the workspace
   * has bricks of its own: UseRepo and UseDrive, but for the subscriber's account, which no one
   * else opens, take a `library` for it first, since others reach the repo or the drive's folder.
   */
  unnamedLibrary?: true;
}

/** The workspace in this browser alone. */
export interface BrowserStorageStatus extends LibraryNameStatus {
  location: 'browser';
}

/** The workspace in this browser, and in a folder on the device that it syncs with. */
export interface FolderStorageStatus extends LibraryNameStatus {
  location: 'folder';
  /** The folder's name. The API gives no path. */
  folder: string;
  /** The cloud drive the folder is in, for one that isn't on the device, or the subscriber's account. */
  drive?: StorageDrive;
  /** The repo and branch the workspace is kept in, for one on a git host: then `folder` is the repo's `<host>/<path>`. */
  repo?: StorageRepo;
  /** Whether the app may read and write it: for a drive's folder, or a repo, `prompt` until the window gives a token for the drive, or once the drive refused the last. */
  access: FolderAccess;
  /** When it last synced, in RFC 3339. */
  lastSync?: string;
  /** The conflict copies in the folder's `conflicts/`. */
  conflicts: number;
  /** The files the last sync left alone, since it couldn't read or write them. */
  skipped: number;
  /** Whether the last sync found the folder gone, moved or deleted, until a sync finds it again. */
  missing?: true;
  /**
   * Whether the folder keeps the workspace in the earlier releases' layout, bundle format 1, so it
   * doesn't sync until the user agrees to upgrade it to the workspace's repo layout, format 3:
   * a Sync with `upgrade` does, after copying the old files to its `conflicts/`.
   */
  upgrade?: true;
  /**
   * What the last sync would have deleted or replaced in this browser, where it stopped before
   * doing any of it to wait for the user's word: a Sync with `confirm` does it, after copying what
   * it deletes or replaces to the folder's `conflicts/`, and a Sync with `keep` keeps this browser's
   * versions instead, which it writes back to the folder. Until then, the folder doesn't sync.
   */
  review?: SyncReview;
  /**
   * What the last sync the user confirmed deleted or replaced in this browser, which a Sync with
   * `undo` brings back from the copies it kept in the folder's `conflicts/`: until the next sync the
   * user confirms, which keeps its own, or the undo.
   */
  undo?: SyncUndo;
  /** Whether the folder on the device is a git repo too, whose history the app keeps, with a commit per sync that changes it. */
  history?: true;
  /** Whether the folder on the device has a `.git` of the user's own, which the app leaves alone, so it keeps no history there. */
  ownGit?: true;
  /** The folder's handle, which the window asks for access again with. A draft's status has none. */
  handle?: StorageFolderHandle;
}

/** Where the workspace is kept, as the object store's driver says. */
export type StorageStatus = BrowserStorageStatus | FolderStorageStatus;
