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
// The driver is built from classes in driver/, one on another, each with its part: what it keeps
// (state.ts), when it syncs on its own (schedule.ts), the working copy it reads and commits to
// (copy.ts), one sync's run, with a repo's commit and the folder's git history (syncs.ts), and the
// choice of where the workspace is kept (choose.ts). FolderDriver adds the status, the syncs the
// window asks for and the reads after them, the tab's visibility and closing. Its other parts in
// driver/ are functions and types: what it's made with (options.ts), when it syncs on its own
// (timers.ts), the lock the syncs run under (lock.ts), the browser's reports of the folder's changes
// (observe.ts), the folder's checks before it's kept (checks.ts), what the device records of it
// (choice.ts), the status (status.ts), and what a sync asked for by the window says of the review
// (request.ts).

import type { SyncFolderRequest } from '@microquant/contracts/storage';
import type { DriverStatus, StorageDriver } from '../driver.ts';
import type { FolderChoice } from './device.ts';
import { ChoosingDriver } from './driver/choose.ts';
import { onDevice } from './driver/choice.ts';
import type { FolderDriverOptions } from './driver/options.ts';
import { agreedTo, bothRefused, keepRefused } from './driver/request.ts';
import { folderStatus } from './driver/status.ts';
import { access, type FolderHandle } from './handles.ts';
import { canKeepHistory } from './history.ts';
import type { SyncReport } from './sync.ts';

export { webLock } from './driver/lock.ts';
export type { ObserveFolder } from './driver/observe.ts';
export type { FolderDriverOptions } from './driver/options.ts';
export { SYNC_AFTER_COMMIT, SYNC_EVERY, type Timers } from './driver/timers.ts';

export class FolderDriver extends ChoosingDriver implements StorageDriver {
  constructor(options: FolderDriverOptions = {}) {
    super(options);
    // A tab that opens is shown
    this.schedule(0);
    this.interval();
  }

  /** Calls `listener` when the status changes under it: when a sync stops for the user's word, when one no longer needs it, and when one finds the folder gone or back. Returns the stop. */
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
      choice = await this.inAccount(choice);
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
      const recorded = await this.device.folder();
      const choice = recorded && (await this.inAccount(recorded));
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
}
