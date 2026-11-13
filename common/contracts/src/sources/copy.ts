// Copying or moving a dagboard into another source, with what the copy pins and carries.

import type { LibraryVersionChoice } from './library-updates.ts';

/**
 * A brick of a git source that a dagboard's copy out of it pins rather than copies: its id
 * in the app, `<namespace>/<module.path>`, and the reference the copy names it by, pinned to the
 * commit the source is at, `<repo>@<commit>/<module.path>`.
 */
export interface PinnedBrick {
  from: string;
  to: string;
}

/** A data file a dagboard's copy carries, since the dagboard or a brick it uses names it: by its path, and what the copy does with it. */
export interface CopiedFile {
  path: string;
  /**
   * `copy`, when the source has no file at its path; `same`, when it has one with the same bytes,
   * which the copy uses; `conflict`, when it has one with other bytes, so the copy is refused.
   */
  state: 'copy' | 'same' | 'conflict';
}

/**
 * A dagboard to copy or move into another source. The copy carries the data files it and its bricks
 * name, and no brick's code: a git source's bricks it uses are pinned, and a plain-file source's
 * dagboard that uses its own bricks is refused. The app's libraries' bricks, and those it pins
 * already, stay as they are.
 */
export interface CopyDagboardRequest {
  /** The namespace of its source. */
  from: string;
  /** Its id there, its title. */
  id: string;
  /** The namespace of the source it goes to. */
  to: string;
  /** Delete it from its source once it's copied. */
  move?: boolean;
  /** Answer what the copy would carry, and write nothing, so the app can show it first. */
  dryRun?: boolean;
  /**
   * The user trusts the dagboard and the bricks it pins out of an untrusted source, as a dry run
   * showed them: without it, such a copy is refused, with UNTRUSTED_SOURCE. The copy then records
   * where it came from, as an import from that source does.
   */
  trust?: boolean;
  /**
   * Into the browser workspace: the dagboard runs the version of each git library that the
   * workspace runs, where it passes the check a library's update runs there (its bricks' API, then
   * its results beside the ones it carries, or, with none, beside what it computes as built). Where
   * one library's check fails, nothing is copied, and the response names the libraries for the
   * user's choice. A dry run, and a copy into another source, ignore it. Default: false, so the copy
   * pins the versions the dagboard was built with.
   */
  align?: boolean;
}

export interface CopyDagboardResponse {
  /** Its id in the source it went to. */
  id: string;
  /** The git source's bricks it pins. */
  pinned: PinnedBrick[];
  data: CopiedFile[];
  /**
   * With `align`, the git libraries whose check failed at the workspace's version, so nothing was
   * copied. Default: none, and the copy was made.
   */
  choices?: LibraryVersionChoice[];
}
