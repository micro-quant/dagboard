// What a folder's sync is given, and what it reports back: its options, what it asks of the workspace's bundles, and what it did.

import type { Registry } from '@bufbuild/protobuf';
import type { PackedCommit, PinnedCommit } from '@microquant/contracts/repo-layout';
import type { Dagboard } from '@microquant/contracts/shared/dagboard';
import type { FunctionMetadata } from '@microquant/contracts/shared/faasd';
import type { PackObject } from '../../../../sources/git-pack.ts';
import type { DriveFolderRef, StorageDrive, SyncReview } from '@microquant/contracts/storage';
import type { BundleFunction } from '../../../../bundles/format.ts';
import type { RepoLock } from '../../../../bundles/repo.ts';
import type { LockOptions } from '../../../../bundles/workspace.ts';
import type { Batch, CommitResult, ObjectChange, StorageDriver } from '../../../driver.ts';
import type { DeviceStore } from '../../device.ts';
import type { FolderHandle } from '../../handles.ts';

/** What a sync did, by path in the folder. */
export interface SyncReport {
  /** Files written to the folder, and removed from it. */
  written: string[];
  removed: string[];
  /** Files brought into the working copy, and deleted from it. */
  imported: string[];
  deleted: string[];
  /** The conflict copies it wrote, and the copies of format 1's files when it upgraded the folder. */
  conflicts: string[];
  /** Files it left alone, since it couldn't read or write them. */
  skipped: string[];
  /** Whether another tab changed what it was bringing in, which the next sync brings instead. */
  deferred: boolean;
  /** Whether the folder keeps the workspace in format 1's layout, and waits for the user's word to upgrade it: then the sync did nothing else. */
  upgrade?: true;
  /** What the sync would delete or replace in the working copy, or a first sync add to each side, where it stopped to wait for the user's word: then it did nothing else. */
  review?: SyncReview;
  /** The files an undo brought back into the working copy, from the copies a confirmed sync kept, before it synced. */
  restored?: string[];
}

/** What the sync asks of the workspace's bundles: WorkspaceBundles gives each. */
export interface RepoServices {
  /** The names of the app's libraries, which the dagboards' files name their bricks by. */
  appLibraries(): string[];
  /** The lock of a repo with these dagboards and temporary bricks, its libraries following `options`. */
  lock(dagboards: Dagboard[], functions: BundleFunction[], options?: LockOptions): Promise<RepoLock>;
  /**
   * The git libraries' commits these dagboards pin, each library's one commit with its name, as
   * lock() gives them. Default: none, so the dagboards' files name each git library's brick by its commit.
   */
  pinnedCommits?(dagboards: Dagboard[], options?: LockOptions): Promise<PinnedCommit[]>;
  /** A `.py` brick's metadata, as its runtime reads it from its code. */
  readMetadata(code: string): Promise<FunctionMetadata>;
  /** The workspace's git objects of the git libraries' commits the dagboards pin. Default: none, so the folder carries none. */
  pinned?: PinnedObjects;
  /**
   * Takes the release of the managed Python environment the folder's lock pins, where it's newer
   * than the workspace's, as an update another device took. Default: none, as for a source's folder.
   */
  keepEnvironment?(release: string): void;
}

/**
 * The git objects of the commits the dagboards pin. The forks' refs of the git that keeps the
 * folder carry those of the user's own commits, or FORKS_PACK where no ref can, and the repos'
 * commits are fetched from their repos.
 */
interface PinnedObjects {
  /**
   * Keeps the commits of `pins` that the workspace doesn't keep yet, with a pin of each, which the
   * user trusts, as the import of their own backup has: one with its tree from the pack `pack`
   * reads, each object checked against its SHA-1, and a repo's commit without one by its pin alone,
   * fetched from its repo when it's opened. Answers why each commit it can't keep is refused, by commit.
   */
  keep(pins: readonly PinnedCommit[], pack: () => Promise<{ pack: Uint8Array; path: string } | undefined>): Promise<Map<string, string>>;
  /**
   * A pack of the git objects the workspace keeps of these commits, and what it carries of each, its
   * tree and a local one's branch and base, by commit: none for a commit it doesn't keep.
   */
  pack(commits: readonly string[]): Promise<{ pack: Uint8Array; packed: Map<string, PackedCommit> }>;
}

/** A ref's move, from where the sync read it to where it goes: undefined where it isn't there, or goes. */
export interface ForkRefUpdate {
  /** The fork's local branch, which names its ref. */
  name: string;
  from?: string;
  to?: string;
}

/**
 * The refs of the git that keeps the folder, where the workspace's forks are kept as branches of it
 * (sources/git-fork-refs.ts), in place of FORKS_PACK.
 */
export interface ForkRefs {
  /** The forks' refs' prefix, which the sync names a ref by in what it says. */
  readonly prefix: string;
  /** The forks' refs, by their local branches' names, with their commits. */
  list(): Promise<Map<string, string>>;
  /**
   * The objects of the commits that `tips` reach, by SHA-1, as the reader reads them: a host whose
   * API can't give the copies' own objects gives each copy's commit with its tree and parent alone,
   * and the blobs its tree holds (store/repo/forks/copies.ts).
   */
  read(tips: readonly string[]): Promise<Map<string, PackObject>>;
  /**
   * Moves the refs as `updates` say, all of them while each is still where the sync read it, with
   * `objects`, which the refs moved to reach. ABORTED where one moved meanwhile.
   */
  write(updates: readonly ForkRefUpdate[], objects: readonly PackObject[]): Promise<void>;
  /**
   * Where the git takes no ref until the workspace's branch has a commit, as a host's API in an
   * empty repo: gives the branch its first commit, of `readme` alone, the README the sync writes,
   * so the refs can be written before the rest, which pins them. Nothing where the branch has a
   * commit. Default: none, as for a git that takes refs anyway.
   */
  startBranch?(readme: Uint8Array): Promise<void>;
}

export interface SyncOptions {
  folder: FolderHandle;
  /** The refs of the git the folder is in, where it keeps the workspace's forks as branches. Default: none, so the folder carries them in FORKS_PACK. */
  forks?: ForkRefs;
  /** The folder in a cloud drive that `folder` opens, if it's one, whose README an earlier release wrote with its link. */
  drive?: DriveFolderRef<StorageDrive>;
  workingCopy: StorageDriver;
  device: DeviceStore;
  /** What a save gives the records the sync brings in: the message types, the author and the clock. */
  registry: Registry;
  author: string;
  now: () => Date;
  repo: RepoServices;
  /** Whether the user agreed to upgrade a folder in format 1's layout. */
  upgrade: boolean;
  /**
   * Whether the folder is opened read-only, as a read-only source's is, so the sync only brings its
   * changes in: a folder in workspace format 4 is read then, and refused otherwise, since the sync
   * writes format 3. Default: false.
   */
  readOnly?: boolean;
  /**
   * Whether a sync that would delete the working copy's content, or replace more than
   * SYNC_REPLACE_LIMIT of its files, stops before it, with what it would do as the report's review,
   * unless `confirmed` covers it. Default: false, as for a source, whose folder is its own.
   */
  review?: boolean;
  /**
   * Whether this is the first sync with the folder since it was chosen: with `review`, it stops
   * before it writes anything, with what it would add to the folder and to the working copy as the
   * report's review, even when it would delete nothing, unless `confirmed` covers it.
   */
  first?: boolean;
  /**
   * The workspace's library's name where neither the user's settings nor the folder name one, as
   * for a new workspace kept in an empty folder: the sync names the library so in both. Default:
   * none, so the library keeps the default name, `workspace`.
   */
  library?: string;
  /**
   * What the user agreed the sync may delete and replace, which it copies to `conflicts/<time>/`
   * first, or a first sync add, or, for a folder that keeps another workspace, the folder's
   * workspace, which replaces the working copy's.
   */
  confirmed?: SyncReview;
  /**
   * What the user chose to keep of the working copy, of what the sync would delete or replace: it
   * writes those to the folder instead, after copying the folder's versions it replaces to
   * `conflicts/<time>/`, as a conflict's loser is. For a first sync with a folder that keeps
   * another workspace, the working copy's workspace, which replaces the folder's.
   */
  keep?: SyncReview;
  /**
   * Keeps the copies the sync wrote to `conflicts/<time>/` in the folder before it changes the
   * working copy, where the folder's writes wait for one commit at the end, as a repo's branch's do:
   * a commit that fails then stops the sync with the working copy as it was. Default: none, as the
   * copies are in the folder once written.
   */
  copied?: () => Promise<void>;
  /** Commits the batch `prepare` gives, if any, with no commit of this tab's in between. */
  commit: (prepare: () => Promise<Batch | undefined>) => Promise<CommitResult | undefined>;
  /** Hears each change the sync brings into the working copy, once it has committed. */
  heard: (change: ObjectChange) => void;
  /** Whether the driver has closed, which stops the sync. */
  closed: () => boolean;
}
