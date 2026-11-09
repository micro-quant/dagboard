// Syncing the folder the workspace is kept in: what a sync that stops for the user's word would
// delete, replace or add, what the undo of one the user confirmed brings back, and the request that syncs.

/** What a sync would delete, replace or add: a dagboard, a brick, a widget, a data file or the settings. */
export interface SyncChange {
  kind: 'dagboard' | 'brick' | 'widget' | 'data' | 'settings';
  /** The dagboard's title, the brick's or the widget's name, the data file's path in `data/`, or the settings file's path. */
  name: string;
  /** Its path in the folder, such as `dagboards/Prices.dgb`. */
  path: string;
}

/**
 * A sync that stops for the user's word: one that would delete in this browser what the folder no
 * longer has, which the user didn't delete here, or replace more than SYNC_REPLACE_LIMIT of this
 * browser's files with the folder's, or the first sync with a folder just chosen.
 */
export interface SyncReview {
  deleted: SyncChange[];
  replaced: SyncChange[];
  /**
   * Set for the first sync with the folder the workspace is kept in, from when it was chosen, which
   * always stops to say what it adds to each side, even when it deletes nothing: then `deleted` and
   * `replaced` are empty, and a Sync with `keep` doesn't apply, but to a folder that keeps another
   * workspace.
   */
  first?: SyncFirst;
}

/** What a first sync adds to the folder, from this browser, and to this browser, from the folder. */
export interface SyncFirst {
  toFolder: SyncChange[];
  toBrowser: SyncChange[];
  /**
   * Set when the folder keeps another workspace: both it and this browser have dagboards, bricks,
   * widgets or data files, and none of them is the same on both sides, so the sync merges nothing
   * and the user keeps one of the two. `toFolder` is then this browser's workspace, which a Sync
   * with `keep` writes to the folder in place of the folder's, and `toBrowser` the folder's, which a
   * Sync with `confirm` brings into this browser in place of this browser's, after copying what
   * each replaces or removes to the folder's `conflicts/`. The settings files follow the side kept
   * where both have them, and data files stay in this browser, which never deletes them.
   */
  another?: true;
}

/** What a confirmed sync deleted and replaced in this browser, which its undo brings back, and when it did. */
export interface SyncUndo extends SyncReview {
  /** When the sync ran, in RFC 3339. */
  at: string;
}

/** The most files of this browser's that a sync replaces with the folder's before it asks. */
export const SYNC_REPLACE_LIMIT = 20;

export interface SyncFolderRequest {
  /** Upgrades a folder whose status says `upgrade` to the repo layout before syncing it. */
  upgrade?: boolean;
  /**
   * Does what the status's `review` says, once the user agreed: deletes and replaces those, after
   * copying them to the folder's `conflicts/`, or, for a first sync, adds those to each side, or
   * keeps the folder's workspace where it keeps another one. A sync that would delete, replace or
   * first add anything else stops again, with the new review.
   */
  confirm?: boolean;
  /**
   * Keeps this browser's versions of what the status's `review` names, once the user chose to: the
   * sync writes those it would delete back to the folder, as a first sync does, and those it would
   * replace over the folder's, after copying the folder's versions to its `conflicts/`, so the next
   * sync has nothing to ask, or keeps this browser's workspace where the first sync's folder keeps
   * another one. A sync that would delete or replace anything else stops again, with the new
   * review. Not with `confirm`.
   */
  keep?: boolean;
  /**
   * Undoes the last sync the user confirmed, as the status's `undo` says: brings back in this browser
   * what it deleted or replaced, from the copies in the folder's `conflicts/`, but what changed in
   * this browser since, and then syncs, which writes them back to the folder, after copying the
   * folder's versions it replaces to `conflicts/`.
   */
  undo?: boolean;
}
