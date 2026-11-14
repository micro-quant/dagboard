// One sync of a folder's driver, once the lock is held and the folder opened: the sync itself
// (../sync.ts), on the working copy, with this tab's commits, over what the device keeps; for a
// repo's branch, the commit of what it wrote, with the device's records deferred until that commit
// is in; for a folder on the device whose history the app keeps, the commit in its own `.git`, which
// keeps the workspace's forks as refs too (../forks.ts), as the packs-only `.git` the app writes in
// a drive's folder does (../../drive/forks.ts). Then the folder watched, a sync scheduled
// where this one deferred, a folder gone recorded as missing, and the status's listeners told when
// its review changed or the folder went or came back. An undo brings back what the last confirmed
// sync deleted or replaced, and then syncs.

import { Code, RpcError } from '@microquant/contracts/rpc';
import { commitMessage } from '../../repo/message.ts';
import { RepoFolder } from '../../repo/folder.ts';
import { DeferredDeviceStore, type DeviceStore, type FolderChoice } from '../device.ts';
import type { FolderHandle } from '../handles.ts';
import { DriveForks } from '../../drive/forks.ts';
import { FolderForks } from '../forks.ts';
import { commitHistory } from '../history.ts';
import { syncFolder, undoSync, type SyncOptions, type SyncReport } from '../sync.ts';
import { onDevice } from './choice.ts';
import { WorkingCopyDriver } from './copy.ts';
import type { Agreed } from './request.ts';
import { SYNC_AFTER_COMMIT } from './timers.ts';
import { messageOf } from '../../../errors.ts';

// For a repo's branch, the commit of the copies a sync or an undo keeps in conflicts/, before it
// changes the working copy, so they're in the branch even when its last commit fails
const copiedTo = (folder: FolderHandle): Pick<SyncOptions, 'copied'> =>
  folder instanceof RepoFolder ? { copied: async () => void (await folder.commit(commitMessage)) } : {};

export abstract class SyncingDriver extends WorkingCopyDriver {
  // A sync that finds the folder gone says so in the status, until one finds it again
  protected async syncWith(choice: FolderChoice, folder: FolderHandle, agreed?: Agreed): Promise<SyncReport> {
    const report = await this.syncFolder(choice, folder, agreed).catch(async (err: unknown) => {
      if (err instanceof RpcError && err.code === Code.NOT_FOUND) {
        await this.device.update({ missing: true }).catch(() => {});
        if (this.missingChanged(choice, true)) {
          this.statusListeners.forEach((listener) => listener());
        }
      }
      throw err;
    });
    // It found the folder, even where it stopped before its last record, as for the user's word or
    // an upgrade
    if (choice.missing === true) {
      await this.device.update({ missing: false });
    }
    const found = this.missingChanged(choice, false);
    await this.watchFolder(choice);
    if (report.deferred) {
      this.schedule(SYNC_AFTER_COMMIT);
    }
    // The review the status shows came, went or changed: since the device's record of the last
    // sync, or since this tab's last sync, as when another tab's sync changed it in between, which
    // the device's record already holds, and which this tab's window hasn't heard of
    const review = JSON.stringify(report.review ?? null);
    const before = this.lastReview;
    this.lastReview = review;
    if (found || review !== JSON.stringify(choice.review ?? null) || (before !== undefined && review !== before)) {
      this.statusListeners.forEach((listener) => listener());
    }
    return report;
  }

  // Whether the folder's being gone, as this sync found it, is news to the status: since the
  // device's record before the sync, or since this tab's last sync, as when another tab's sync
  // recorded it in between, which this tab's window hasn't heard of
  private missingChanged(choice: FolderChoice, missing: boolean): boolean {
    const before = this.lastMissing;
    this.lastMissing = missing;
    return missing !== (choice.missing === true) || (before !== undefined && missing !== before);
  }

  // Brings back in the working copy what the last confirmed sync deleted or replaced there, and
  // forgets that sync, so its undo is done once, and then syncs, which writes them to the folder.
  // FAILED_PRECONDITION where there's no such sync, or nothing of it to bring back.
  protected async undoWith(choice: FolderChoice, folder: FolderHandle): Promise<SyncReport> {
    const kept = choice.undo;
    if (kept === undefined || this.readOnly) {
      throw new RpcError(Code.FAILED_PRECONDITION, `The folder ${folder.name} has no sync to undo`);
    }
    const undone = await undoSync({ ...this.syncOptions(choice, folder, this.device), ...copiedTo(folder) }, kept);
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
  // states only then. The copies the sync keeps in conflicts/ are committed first, before it changes
  // the working copy, so a confirmed sync whose last commit fails still has its undo.
  protected async syncFolder(choice: FolderChoice, folder: FolderHandle, agreed?: Agreed): Promise<SyncReport> {
    if (!(folder instanceof RepoFolder)) {
      const report = await this.syncWithDevice(choice, folder, this.device, agreed);
      // A sync that stopped for the user's word wrote nothing, so it has nothing of its own to commit
      if (choice.history && choice.handle !== undefined && choice.drive === undefined && !this.readOnly && report.review === undefined) {
        await this.commitHistory(folder);
      }
      return report;
    }
    const device = new DeferredDeviceStore(this.device);
    let report: SyncReport;
    try {
      report = await this.syncWithDevice(choice, folder, device, agreed, copiedTo(folder).copied);
      await folder.commit(commitMessage);
    } catch (err) {
      if (err instanceof RpcError && err.code === Code.ABORTED) {
        this.schedule(SYNC_AFTER_COMMIT);
      }
      await device.keepUndo().catch(() => {});
      throw err;
    }
    await device.flush();
    return report;
  }

  // A commit in the folder's own repo of what the sync left there, named by what it changed since
  // the last. A commit that fails leaves the sync as it was, and the next sync's commit has both
  protected async commitHistory(folder: FolderHandle): Promise<void> {
    try {
      await commitHistory(folder, { message: commitMessage, now: this.now, known: this.blobs });
    } catch (err) {
      this.blobs.clear();
      this.onError(new Error(`The folder's git history has no commit of this sync: ${messageOf(err)}`));
    }
  }

  protected syncWithDevice(
    choice: FolderChoice, folder: FolderHandle, device: DeviceStore, agreed?: Agreed, copied?: SyncOptions['copied'],
  ): Promise<SyncReport> {
    return syncFolder({ ...this.syncOptions(choice, folder, device), ...agreed, ...(copied !== undefined && { copied }) });
  }

  protected syncOptions(choice: FolderChoice, folder: FolderHandle, device: DeviceStore): SyncOptions {
    const forks = folder instanceof RepoFolder ? folder.forks
      : onDevice(choice) ? new FolderForks(folder, { make: choice.history === true && !this.readOnly })
        : choice.drive !== undefined ? new DriveForks(folder, { make: !this.readOnly }) : undefined;
    return {
      folder, ...(forks !== undefined && { forks }), drive: choice.drive, workingCopy: this.copy, device, registry: this.registry, author: this.author, now: this.now,
      repo: this.repo, upgrade: choice.upgrade === 'agreed', readOnly: this.readOnly, review: this.review && !this.readOnly, first: choice.lastSync === undefined,
      ...(choice.library !== undefined && { library: choice.library }),
      commit: (prepare) => this.serially(async () => {
        const batch = await prepare();
        return batch && this.copy.commit(batch);
      }),
      heard: (change) => this.listeners.forEach((listener) => listener({ ...change })),
      closed: () => this.closed,
    };
  }
}
