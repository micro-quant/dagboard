// The folder's driver: the workspace stays in the browser, in a working copy that every
// read and commit goes to, IndexedDB's driver by default, and a sync keeps a folder on the device
// in step with it (sync.ts). Reads and saves stay as fast and as offline as before, and the
// working copy's transactions stay the only ones.
//
// A tab syncs a second after its last commit, when it's shown again, and every 30 seconds while
// it's shown, or when the browser reports a change in the folder, where it can. One tab syncs at
// a time, under a Web Lock, and the other tabs hear what a sync brings in through the working
// copy, as they hear each other's commits. Until a folder is chosen, or once the user goes back to
// the browser, the driver is its working copy, and its status says `browser`.
//
// The folder can be in a cloud drive too: the device keeps its id, and each sync opens it
// afresh over the drive's API (drive/folder.ts), while the window has given a token for the drive.
// A tab syncs as soon as it's given one, and every 30 seconds, since drives report no changes here.
//
// The workspace can be kept in a branch of a repo on a git host too, opened for each sync
// over the host's API (repo/folder.ts) while the window has given the user's token for the host, as
// a drive's folder is. What the sync writes there is one commit once it's done, whose message names
// what was saved, and the device records the sync's states only once the commit is in: a sync
// stopped before, or whose commit the branch refused since it moved meanwhile, leaves the device as
// the last commit left it, and the next sync merges both sides from there, file by file.
//
// A folder on the device is a git repo too, where the user agreed when they chose it: after
// each sync that changes it, the app commits its files in its own `.git` (history.ts). The user can
// turn that on or off later, for the folder kept.
//
// A sync that would delete the user's work in the browser, or replace much of it, stops for the
// user's word (sync.ts): the status's review says what it would do, the window's listeners hear
// that it changed, and a sync with `confirm` does it, or one with `keep` writes the working copy's
// side of it to the folder instead. The scheduled syncs do neither. The first sync with a folder
// just chosen stops the same way, with what it would add to each side, until a sync with `confirm`,
// or, for a folder that keeps another workspace, with `keep`, which keeps the working copy's, or
// `confirm`, which keeps the folder's.
// Until the next sync the user confirms, the status's undo says what that one deleted and
// replaced, and a sync with `undo` brings them back in the working copy (sync/undo.ts), and then
// syncs as usual, which writes them to the folder.
//
// A source of bricks and dagboards that the user adds beside the workspace syncs with a driver of
// its own (sources/synced.ts): a read-only one's only brings the folder's changes in, and none
// stops for the user's word, since the source's folder is its own.
//
// The driver keeps its state, its syncs' order and every write here. Its parts are in driver/:
// when it syncs on its own (timers.ts), the lock the syncs run under (lock.ts), the browser's
// reports of the folder's changes (observe.ts), the folder's checks before it's kept (checks.ts),
// what the device records of it (choice.ts), the status (status.ts), and what a sync asked for by
// the window says of the review (request.ts).

import type { Registry } from '@bufbuild/protobuf';
import { Code, RpcError } from '@microquant/contracts/rpc';
import type { DriveFolderRef, StorageDrive, StorageRepo, SyncFolderRequest } from '@microquant/contracts/storage';
import { SHARED_TYPES } from '../any.ts';
import type { Batch, CommitResult, DataFile, DriverStatus, ObjectChange, ObjectRecord, StorageDriver } from '../driver.ts';
import type { Drives } from '../drive/drives.ts';
import { IndexedDBDriver, type IndexedDBDriverOptions } from '../indexeddb.ts';
import { commitMessage } from '../repo/message.ts';
import { RepoFolder } from '../repo/folder.ts';
import type { Repos } from '../repo/repos.ts';
import { DeferredDeviceStore, IndexedDBDeviceStore, type DeviceStore, type FolderChoice } from './device.ts';
import { checkChosen, checkHistory } from './driver/checks.ts';
import { chosenDrive, chosenRepo, newChoice, onDevice, type ChosenFolder } from './driver/choice.ts';
import { webLock } from './driver/lock.ts';
import { folderObserver, type ObserveFolder } from './driver/observe.ts';
import { agreedTo, bothRefused, keepRefused, type Agreed } from './driver/request.ts';
import { folderStatus } from './driver/status.ts';
import { SYNC_AFTER_COMMIT, SYNC_EVERY, TIMERS, type Timers } from './driver/timers.ts';
import { access, readOnlyFolder, type FolderHandle } from './handles.ts';
import { canKeepHistory, commitHistory, type KnownBlob } from './history.ts';
import { syncFolder, undoSync, type RepoServices, type SyncOptions, type SyncReport } from './sync.ts';

export { webLock } from './driver/lock.ts';
export type { ObserveFolder } from './driver/observe.ts';
export { SYNC_AFTER_COMMIT, SYNC_EVERY, type Timers } from './driver/timers.ts';

export interface FolderDriverOptions extends IndexedDBDriverOptions {
  /** The working copy, which every read and commit goes to. Default: IndexedDB's driver, on the three options above. */
  workingCopy?: StorageDriver;
  /** What the device keeps of the folder. Default: the `microquant-device` database, in `indexedDB`. */
  device?: DeviceStore;
  /** The message types that the records a sync brings in are read with, as the store's. Default: the shared protos'. */
  registry?: Registry;
  /** Who those records are by, as the store's author. Default: no one, "". */
  author?: string;
  /** The clock for their mtime, the conflict copies' folders and the last sync. */
  now?: () => Date;
  /** The app's libraries, the folder's lock and the `.py` bricks' metadata, as WorkspaceBundles gives them. Default: no libraries, an empty lock, and no runtime to read a brick. */
  repo?: RepoServices;
  /** Runs a sync, or a choice of folder, while no other tab runs one. Default: under a Web Lock, or in this tab alone without them. */
  exclusive?: <T>(task: () => Promise<T>) => Promise<T>;
  /** Default: the global timers. */
  timers?: Timers;
  /** Watches the folder for changes, or null for none. Default: FileSystemObserver, where the browser has it. */
  observe?: ObserveFolder | null;
  /** Hears a scheduled sync's failure. Default: console.error. */
  onError?: (err: unknown) => void;
  /** The cloud drives, with the tokens the window gave, which a folder in a drive is opened with. Default: none, so the workspace can't be kept in one. */
  drives?: Drives;
  /** The repos on git hosts, with the tokens the window gave, which a repo's branch is opened with. Default: none, so the workspace can't be kept in one. */
  repos?: Repos;
  /**
   * Brings the folder's changes in and writes nothing to it, as a read-only source's sync does:
   * the folder is opened through readOnlyFolder, which needs read access alone. A
   * function is asked at each sync and status, for a source whose access is found again as it's
   * read.
   */
  readOnly?: boolean | (() => boolean);
  /**
   * Whether a sync that would delete the working copy's content, or replace many of its files,
   * stops for the user's word, which the status's review asks for (sync.ts). Default: true. A
   * source's driver turns it off, since its folder is its own.
   */
  review?: boolean;
}

export class FolderDriver implements StorageDriver {
  private readonly copy: StorageDriver;
  private readonly device: DeviceStore;
  private readonly registry: Registry;
  private readonly author: string;
  private readonly now: () => Date;
  private readonly repo: RepoServices;
  private readonly exclusive: <T>(task: () => Promise<T>) => Promise<T>;
  private readonly timers: Timers;
  private readonly observe: ObserveFolder | null;
  private readonly onError: (err: unknown) => void;
  private readonly drives?: Drives;
  private readonly repos?: Repos;
  private readonly readOnlyNow: () => boolean;
  private readonly review: boolean;
  // Those that hear the status change under them, as when a sync stops for the user's word
  private readonly statusListeners = new Set<() => void>();
  private readonly unhear: () => void;
  private readonly listeners = new Set<(change: ObjectChange) => void>();
  // The blobs of the folder's files that its history last committed, by path
  private readonly blobs = new Map<string, KnownBlob>();
  // This tab's commits, and the sync's, one at a time
  private tail: Promise<unknown> = Promise.resolve();
  private shown = true;
  private soon?: unknown;
  private every?: unknown;
  // The folder the browser reports the changes of, by when it was chosen
  private watching?: { chosen: string; stop: () => void };
  private running?: Promise<void>;
  private again = false;
  private closed = false;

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
    this.onError = options.onError ?? ((err) => console.error(`The folder didn't sync: ${err instanceof Error ? err.message : String(err)}`));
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
    // A tab that opens is shown
    this.schedule(0);
    this.interval();
  }

  get(type: string, id: string): Promise<ObjectRecord | undefined> {
    return this.copy.get(type, id);
  }

  list(type: string): Promise<ObjectRecord[]> {
    return this.copy.list(type);
  }

  dataPaths(): Promise<string[]> {
    return this.copy.dataPaths();
  }

  dataFiles(): Promise<DataFile[]> {
    return this.copy.dataFiles();
  }

  dataFile(path: string): Promise<Uint8Array | undefined> {
    return this.copy.dataFile(path);
  }

  async commit(batch: Batch): Promise<CommitResult> {
    const result = await this.serially(() => this.copy.commit(batch));
    if (result.ok && result.saved.length + result.deleted.length + (batch.data?.length ?? 0) > 0) {
      this.schedule(SYNC_AFTER_COMMIT);
    }
    return result;
  }

  /** Hears the other tabs' commits, as the working copy does, and each change a sync of this tab's brings in from the folder. */
  watch(listener: (change: ObjectChange) => void): () => void {
    const unwatch = this.copy.watch(listener);
    this.listeners.add(listener);
    return () => {
      unwatch();
      this.listeners.delete(listener);
    };
  }

  /** Calls `listener` when the status changes under it: when a sync stops for the user's word, and when one no longer needs it. Returns the stop. */
  onStatus(listener: () => void): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  /** `browser` until a folder is chosen, and then the folder's name, the access to it, its last sync and the counts it left. */
  async status(): Promise<DriverStatus> {
    let choice: FolderChoice | undefined;
    try {
      choice = await this.device.folder();
    } catch {
      return { location: 'browser' };
    }
    if (choice === undefined) {
      return { location: 'browser' };
    }
    const folder = this.folderOf(choice);
    const allowed = folder === undefined ? 'prompt' : await access(folder).catch(() => 'prompt' as const);
    // A folder on the device whose `.git` is the user's own, which the app leaves alone
    const ownGit = allowed === 'granted' && folder !== undefined && onDevice(choice) && !this.readOnly
      && !(await canKeepHistory(folder).catch(() => true));
    return folderStatus(choice, folder, allowed, ownGit);
  }

  /** The folder on the device the workspace is kept in too, or undefined when it's in the browser only, or in a drive. */
  async chosen(): Promise<FolderHandle | undefined> {
    return (await this.device.folder())?.handle;
  }

  /** The folder in a cloud drive the workspace is kept in too, or undefined when it's in the browser only, or on the device. */
  async chosenDrive(): Promise<DriveFolderRef<StorageDrive> | undefined> {
    return (await this.device.folder())?.drive;
  }

  /** The repo's branch the workspace is kept in too, or undefined when it's not in one. */
  async chosenRepo(): Promise<StorageRepo | undefined> {
    return (await this.device.folder())?.repo;
  }

  /**
   * Keeps the workspace in `folder` too, from now on, and syncs it at once. That first sync stops
   * for the user's word, with what it would add to the folder and to the working copy as the
   * status's review, and a sync with `confirm` does it: an empty folder, or one with only a README
   * or a licence, gets the workspace, and one that keeps a workspace already is merged with it, the
   * newer side winning each file; one in format 1's layout waits for the user's word to upgrade
   * it, which its status asks for. Refuses, choosing nothing, a folder the
   * app may not write, with PERMISSION_DENIED, one that isn't there anymore, with NOT_FOUND, and
   * with FAILED_PRECONDITION one that has other files and no workspace, or keeps a workspace of a
   * newer format. With `history`, the folder is a git repo too, whose history the app keeps, unless
   * it has a `.git` of the user's own, which the app leaves alone.
   */
  use(folder: FolderHandle, { history = false }: { history?: boolean } = {}): Promise<SyncReport> {
    return this.choose(this.reading(folder), { handle: folder }, history && !this.readOnly);
  }

  /**
   * Keeps the workspace in a folder in a cloud drive too, as `use` keeps it in one on the
   * device, with its refusals: PERMISSION_DENIED while the window has given no token for the drive,
   * and FAILED_PRECONDITION where the workspace can't be kept in a drive.
   */
  useDrive(folder: DriveFolderRef<StorageDrive>): Promise<SyncReport> {
    const opened = this.drives?.open(folder);
    if (opened === undefined) {
      return Promise.reject(new RpcError(Code.FAILED_PRECONDITION, "This app can't keep the workspace in a cloud drive"));
    }
    return this.choose(this.reading(opened), chosenDrive(folder));
  }

  /**
   * Keeps the workspace in a branch of a repo on a git host too, as `use` keeps it in a
   * folder on the device, with its refusals: PERMISSION_DENIED while the window has given no token
   * for the host, and FAILED_PRECONDITION where the workspace can't be kept in a repo there.
   */
  useRepo(repo: StorageRepo): Promise<SyncReport> {
    const opened = this.openRepo(repo);
    if (opened === undefined) {
      return Promise.reject(new RpcError(Code.FAILED_PRECONDITION, `This app can't keep the workspace in a repo on ${repo.host}`));
    }
    return this.choose(opened, chosenRepo(repo));
  }

  /**
   * Starts or stops keeping the git history of the folder on the device that the workspace is kept
   * in. On, the next sync commits the folder's files in its `.git`, which it makes where
   * there's none; off, the syncs commit no more, and the folder's `.git` stays as it is. Refuses
   * with FAILED_PRECONDITION where the workspace isn't kept in a folder on the device, or, to turn
   * it on, where the folder has a `.git` of the user's own, and with PERMISSION_DENIED where the
   * app may not read the folder to tell.
   */
  keepHistory(history: boolean): Promise<void> {
    return this.exclusive(async () => {
      const choice = await this.device.folder();
      const folder = choice && this.folderOf(choice);
      if (choice === undefined || folder === undefined || !onDevice(choice) || this.readOnly) {
        throw new RpcError(Code.FAILED_PRECONDITION, 'The workspace is kept in no folder on this device, whose git history the app could keep');
      }
      if (history) {
        await checkHistory(folder);
      }
      this.blobs.clear();
      await this.device.update({ history });
    });
  }

  /** Keeps the workspace in the browser only, from now on. The folder keeps its files. */
  useBrowser(): Promise<void> {
    return this.exclusive(async () => {
      await this.device.choose(undefined);
      this.unwatch();
    });
  }

  /**
   * Syncs now, once no other tab is syncing: undefined when there's no folder, or no access to it,
   * which a later sync catches up on. With `upgrade`, upgrades a folder in format 1's layout, which
   * the status asks for, and otherwise leaves it as it is. With `confirm`, does what the status's
   * review says, which the user agreed to, and with `keep`, keeps the working copy's side of it
   * instead, which it writes to the folder; a sync without either that would delete or replace the
   * working copy's content stops again, as the scheduled syncs do.
   */
  sync(request: SyncFolderRequest = {}): Promise<SyncReport | undefined> {
    const refused = bothRefused(request);
    if (refused !== undefined) {
      return Promise.reject(refused);
    }
    return this.exclusive(async () => {
      let choice = await this.device.folder();
      if (choice === undefined) {
        this.unwatch();
        return undefined;
      }
      const folder = this.folderOf(choice);
      if (folder === undefined || (await access(folder)) !== 'granted') {
        return undefined;
      }
      if (request.upgrade === true && choice.upgrade === 'ask') {
        await this.device.update({ upgrade: 'agreed' });
        choice = { ...choice, upgrade: 'agreed' };
      }
      if (request.undo === true) {
        return this.undoWith(choice, folder);
      }
      const { review } = choice;
      const keepRefusal = keepRefused(request, review, folder.name);
      if (keepRefusal !== undefined) {
        throw keepRefusal;
      }
      return this.syncWith(choice, folder, agreedTo(request, review));
    });
  }

  /**
   * Syncs now, as sync does, and then reads the folder with `read` before any other sync starts, so
   * it reads the folder as the sync left it: undefined when there's no folder, or no access
   * to it. It rejects as the sync does.
   */
  read<T>(read: (folder: FolderHandle) => Promise<T>): Promise<T | undefined> {
    return this.exclusive(async () => {
      const choice = await this.device.folder();
      const folder = choice && this.folderOf(choice);
      if (choice === undefined || folder === undefined || (await access(folder)) !== 'granted') {
        return undefined;
      }
      await this.syncWith(choice, folder);
      return read(folder);
    });
  }

  /** Whether the tab is shown, which only its window knows: a tab syncs when it's shown again, and every 30 seconds while it's shown. */
  visible(shown: boolean): void {
    if (shown && !this.shown) {
      this.schedule(0);
    }
    this.shown = shown;
    this.interval();
  }

  close(): void {
    this.closed = true;
    this.statusListeners.clear();
    if (this.soon !== undefined) {
      this.timers.clearTimeout(this.soon);
    }
    this.unhear();
    this.unwatch();
    this.listeners.clear();
    this.copy.close();
    this.device.close();
  }

  // Keeps the workspace in `folder` too, as `choice` names it, once the checks of `use` pass
  private choose(folder: FolderHandle, named: ChosenFolder, history = false): Promise<SyncReport> {
    return this.exclusive(async () => {
      await checkChosen(folder);
      const choice = newChoice(named, this.now(), history && (await canKeepHistory(folder)));
      this.blobs.clear();
      await this.device.choose(choice);
      return this.syncWith(choice, folder);
    });
  }

  // The chosen folder: the handle on the device, or the drive's folder or the repo's branch opened
  // afresh, or none where a drive's folder or a repo's branch can't be opened
  private folderOf(choice: FolderChoice): FolderHandle | undefined {
    const folder = choice.repo !== undefined ? this.openRepo(choice.repo) : choice.drive === undefined ? choice.handle : this.drives?.open(choice.drive);
    return folder && this.reading(folder);
  }

  private openRepo(repo: StorageRepo): RepoFolder | undefined {
    return this.repos?.open(repo, { known: () => this.device.files(), now: () => this.now().getTime() });
  }

  // Whether the sync writes nothing to the folder, now
  private get readOnly(): boolean {
    return this.readOnlyNow();
  }

  // The folder as the sync reads it: one that refuses writes, for a read-only source
  private reading(folder: FolderHandle): FolderHandle {
    return this.readOnly ? readOnlyFolder(folder) : folder;
  }

  // A sync that finds the folder gone says so in the status, until one finds it again
  private async syncWith(choice: FolderChoice, folder: FolderHandle, agreed?: Agreed): Promise<SyncReport> {
    const report = await this.syncFolder(choice, folder, agreed).catch(async (err: unknown) => {
      if (err instanceof RpcError && err.code === Code.NOT_FOUND) {
        await this.device.update({ missing: true }).catch(() => {});
      }
      throw err;
    });
    await this.watchFolder(choice);
    if (report.deferred) {
      this.schedule(SYNC_AFTER_COMMIT);
    }
    // The review the status shows came, went or changed
    if (JSON.stringify(report.review) !== JSON.stringify(choice.review)) {
      this.statusListeners.forEach((listener) => listener());
    }
    return report;
  }

  // Brings back in the working copy what the last confirmed sync deleted or replaced there, and
  // forgets that sync, so its undo is done once, and then syncs, which writes them to the folder.
  // FAILED_PRECONDITION where there's no such sync, or nothing of it to bring back.
  private async undoWith(choice: FolderChoice, folder: FolderHandle): Promise<SyncReport> {
    const kept = choice.undo;
    if (kept === undefined || this.readOnly) {
      throw new RpcError(Code.FAILED_PRECONDITION, `The folder ${folder.name} has no sync to undo`);
    }
    const undone = await undoSync(this.syncOptions(choice, folder, this.device), kept);
    await this.device.update({ undo: undefined });
    this.statusListeners.forEach((listener) => listener());
    if (undone.restored?.length === 0) {
      throw new RpcError(
        Code.FAILED_PRECONDITION,
        `Nothing of the last sync to undo: what it deleted or replaced changed in this browser since, or its copies in the conflicts folder of ${folder.name} are gone`,
      );
    }
    const report = await this.syncWith({ ...choice, undo: undefined }, folder);
    return {
      ...report, restored: undone.restored, conflicts: [...undone.conflicts, ...report.conflicts],
      skipped: [...new Set([...undone.skipped, ...report.skipped])],
    };
  }

  // A repo's branch commits what the sync wrote once it's done, and the device records the sync's
  // states only then
  private async syncFolder(choice: FolderChoice, folder: FolderHandle, agreed?: Agreed): Promise<SyncReport> {
    if (!(folder instanceof RepoFolder)) {
      const report = await this.syncWithDevice(choice, folder, this.device, agreed);
      // A sync that stopped for the user's word wrote nothing, so it has nothing of its own to commit
      if (choice.history && choice.handle !== undefined && choice.drive === undefined && !this.readOnly && report.review === undefined) {
        await this.commitHistory(folder);
      }
      return report;
    }
    const device = new DeferredDeviceStore(this.device);
    const report = await this.syncWithDevice(choice, folder, device, agreed);
    try {
      await folder.commit(commitMessage);
    } catch (err) {
      if (err instanceof RpcError && err.code === Code.ABORTED) {
        this.schedule(SYNC_AFTER_COMMIT);
      }
      throw err;
    }
    await device.flush();
    return report;
  }

  // A commit in the folder's own repo of what the sync left there, named by what it changed since
  // the last. A commit that fails leaves the sync as it was, and the next sync's commit has both
  private async commitHistory(folder: FolderHandle): Promise<void> {
    try {
      await commitHistory(folder, { message: commitMessage, now: this.now, known: this.blobs });
    } catch (err) {
      this.blobs.clear();
      this.onError(new Error(`The folder's git history has no commit of this sync: ${err instanceof Error ? err.message : String(err)}`));
    }
  }

  private syncWithDevice(choice: FolderChoice, folder: FolderHandle, device: DeviceStore, agreed?: Agreed): Promise<SyncReport> {
    return syncFolder({ ...this.syncOptions(choice, folder, device), ...agreed });
  }

  private syncOptions(choice: FolderChoice, folder: FolderHandle, device: DeviceStore): SyncOptions {
    return {
      folder, drive: choice.drive, workingCopy: this.copy, device, registry: this.registry, author: this.author, now: this.now,
      repo: this.repo, upgrade: choice.upgrade === 'agreed', review: this.review && !this.readOnly, first: choice.lastSync === undefined,
      commit: (prepare) => this.serially(async () => {
        const batch = await prepare();
        return batch && this.copy.commit(batch);
      }),
      heard: (change) => this.listeners.forEach((listener) => listener({ ...change })),
      closed: () => this.closed,
    };
  }

  private serially<T>(task: () => Promise<T>): Promise<T> {
    const run = this.tail.then(task);
    this.tail = run.catch(() => {});
    return run;
  }

  // The next sync, `ms` from now, in place of the one scheduled
  private schedule(ms: number): void {
    if (this.closed) {
      return;
    }
    if (this.soon !== undefined) {
      this.timers.clearTimeout(this.soon);
    }
    this.soon = this.timers.setTimeout(() => {
      this.soon = undefined;
      this.syncSoon();
    }, ms);
  }

  // A sync, or one more after the one running
  private syncSoon(): void {
    if (this.running !== undefined) {
      this.again = true;
      return;
    }
    this.running = (async () => {
      do {
        this.again = false;
        try {
          await this.sync();
        } catch (err) {
          if (!this.closed) {
            this.onError(err);
          }
        }
      } while (this.again && !this.closed);
    })().finally(() => {
      this.running = undefined;
    });
  }

  // Every 30 seconds while the tab is shown, unless the browser reports the folder's changes
  private interval(): void {
    const wanted = this.shown && this.watching === undefined && !this.closed;
    if (wanted && this.every === undefined) {
      this.every = this.timers.setInterval(() => this.syncSoon(), SYNC_EVERY);
    } else if (!wanted && this.every !== undefined) {
      this.timers.clearInterval(this.every);
      this.every = undefined;
    }
  }

  // The browser reports the changes of a folder on the device alone
  private async watchFolder(choice: FolderChoice): Promise<void> {
    if (this.observe === null || this.watching?.chosen === choice.chosen || this.closed) {
      return;
    }
    this.unwatch();
    if (choice.handle === undefined) {
      return;
    }
    try {
      const stop = await this.observe(choice.handle, () => this.schedule(SYNC_AFTER_COMMIT));
      this.watching = { chosen: choice.chosen, stop };
    } catch {
      // The interval syncs instead
    }
    this.interval();
  }

  private unwatch(): void {
    this.watching?.stop();
    this.watching = undefined;
    this.interval();
  }
}

const NO_REPO: RepoServices = {
  appLibraries: () => [],
  lock: async () => ({ libraries: [], runtimes: [] }),
  readMetadata: async () => {
    throw new RpcError(Code.UNIMPLEMENTED, 'no runtime reads the folder\'s bricks');
  },
};
