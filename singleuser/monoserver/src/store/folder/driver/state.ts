// What a folder's driver keeps, which the classes it's built from share: its options with their
// defaults, its listeners, the blobs its git history last committed, its queue of commits, its
// timers and watch, and whether it's closed. Every field is here, set up as the driver is made, and
// the classes above declare none, since a subclass's fields are set only after this constructor
// runs. It also opens the folder a choice names, afresh for each sync, as the sync reads it.
//
// The classes build on one another, each with its part of the driver: this state, when it syncs on
// its own (schedule.ts), the working copy it reads and commits to (copy.ts), one sync's run
// (syncs.ts), the choice of where the workspace is kept (choose.ts), and FolderDriver itself
// (../driver.ts).

import type { Registry } from '@bufbuild/protobuf';
import { Code, RpcError } from '@microquant/contracts/rpc';
import type { StorageRepo } from '@microquant/contracts/storage';
import { SHARED_TYPES } from '../../any.ts';
import type { ObjectChange, StorageDriver } from '../../driver.ts';
import type { Drives } from '../../drive/drives.ts';
import { IndexedDBDriver } from '../../indexeddb.ts';
import type { RepoFolder } from '../../repo/folder.ts';
import type { Repos } from '../../repo/repos.ts';
import { IndexedDBDeviceStore, type DeviceStore, type FolderChoice } from '../device.ts';
import { readOnlyFolder, type FolderHandle } from '../handles.ts';
import type { KnownBlob } from '../history.ts';
import type { RepoServices } from '../sync.ts';
import { webLock } from './lock.ts';
import { folderObserver, type ObserveFolder } from './observe.ts';
import type { FolderDriverOptions } from './options.ts';
import { TIMERS, type Timers } from './timers.ts';
import { messageOf } from '../../../errors.ts';

export abstract class FolderDriverState {
  protected readonly copy: StorageDriver;
  protected readonly device: DeviceStore;
  protected readonly registry: Registry;
  protected readonly author: string;
  protected readonly now: () => Date;
  protected readonly repo: RepoServices;
  protected readonly exclusive: <T>(task: () => Promise<T>) => Promise<T>;
  protected readonly timers: Timers;
  protected readonly observe: ObserveFolder | null;
  protected readonly onError: (err: unknown) => void;
  protected readonly drives?: Drives;
  protected readonly repos?: Repos;
  protected readonly readOnlyNow: () => boolean;
  protected readonly review: boolean;
  // Those that hear the status change under them, as when a sync stops for the user's word
  protected readonly statusListeners = new Set<() => void>();
  // The review this tab's last sync found, as JSON, `null` for none: undefined before its first sync
  protected lastReview?: string;
  // Whether this tab's last sync found the folder gone: undefined before its first sync
  protected lastMissing?: boolean;
  protected readonly unhear: () => void;
  protected readonly listeners = new Set<(change: ObjectChange) => void>();
  // The blobs of the folder's files that its history last committed, by path
  protected readonly blobs = new Map<string, KnownBlob>();
  // This tab's commits, and the sync's, one at a time
  protected tail: Promise<unknown> = Promise.resolve();
  protected shown = true;
  protected soon?: unknown;
  protected every?: unknown;
  // The folder the browser reports the changes of, by when it was chosen
  protected watching?: { chosen: string; stop: () => void };
  protected running?: Promise<void>;
  protected again = false;
  protected closed = false;

  constructor(options: FolderDriverOptions = {}) {
    this.copy = options.workingCopy ?? new IndexedDBDriver(options);
    this.device = options.device ?? new IndexedDBDeviceStore({ indexedDB: options.indexedDB });
    this.registry = options.registry ?? SHARED_TYPES;
    this.author = options.author ?? '';
    this.now = options.now ?? (() => new Date());
    this.repo = options.repo ?? NO_REPO;
    this.exclusive = options.exclusive ?? webLock();
    this.timers = options.timers ?? TIMERS;
    this.observe = options.observe === undefined ? folderObserver() : options.observe;
    this.onError = options.onError ?? ((err) => console.error(`The folder didn't sync: ${messageOf(err)}`));
    this.drives = options.drives;
    this.repos = options.repos;
    const { readOnly = false, review = true } = options;
    this.review = review;
    this.readOnlyNow = typeof readOnly === 'function' ? readOnly : () => readOnly;
    // A token for a drive, or a git host, lets a drive's folder, or a repo's branch, sync at once
    const unhearDrives = this.drives?.onChange(() => this.schedule(0));
    const unhearRepos = this.repos?.onChange(() => this.schedule(0));
    this.unhear = () => {
      unhearDrives?.();
      unhearRepos?.();
    };
  }

  // The next sync, `ms` from now, in place of the one scheduled (schedule.ts)
  protected abstract schedule(ms: number): void;

  // The chosen folder: the handle on the device, or the drive's folder or the repo's branch opened
  // afresh, or none where a drive's folder or a repo's branch can't be opened
  protected folderOf(choice: FolderChoice): FolderHandle | undefined {
    const folder = choice.repo !== undefined ? this.openRepo(choice.repo) : choice.drive === undefined ? choice.handle : this.drives?.open(choice.drive);
    return folder && this.reading(folder);
  }

  protected openRepo(repo: StorageRepo): RepoFolder | undefined {
    return this.repos?.open(repo, { known: () => this.device.files(), now: () => this.now().getTime() });
  }

  // Whether the sync writes nothing to the folder, now
  protected get readOnly(): boolean {
    return this.readOnlyNow();
  }

  // The folder as the sync reads it: one that refuses writes, for a read-only source
  protected reading(folder: FolderHandle): FolderHandle {
    return this.readOnly ? readOnlyFolder(folder) : folder;
  }

  protected serially<T>(task: () => Promise<T>): Promise<T> {
    const run = this.tail.then(task);
    this.tail = run.catch(() => {});
    return run;
  }
}

const NO_REPO: RepoServices = {
  appLibraries: () => [],
  lock: async () => ({ libraries: [], runtimes: [] }),
  readMetadata: async () => {
    throw new RpcError(Code.UNIMPLEMENTED, 'no runtime reads the folder\'s bricks');
  },
};
