// Devices and tabs for the folder's tests: a device has its own IndexedDB, what it
// keeps of the folder in memory, and one sync lock for its tabs. A tab is a workspace over a
// folder's driver, with timers that fire only when the test says, on the tests' clock, and, while
// the tests run over a fake drive, the drives its monoserver reaches, with the drive's token.
// A tab keeps the workspace in a folder, a drive's folder or a repo as the user does in Storage:
// the first sync stops with its review, and the user continues it.

import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import type { DriveFolderRef, StorageDrive, StorageRepo } from '@microquant/contracts/storage';
import { FolderDriver, type FolderDriverOptions, type FolderHandle, type SyncReport } from '../../src/store/index.ts';
import { workspace, type Workspace } from '../bundles/fixtures.ts';
import type { FakeDrive } from './drive-fakes.ts';
import { Lock, ManualTimers, MemoryDeviceStore, type Clock } from './folder-fakes.ts';

let drive: FakeDrive | undefined;

/** Runs the tabs opened from now on over `over`'s API, or over none. */
export function overDrive(over: FakeDrive | undefined): void {
  drive = over;
}

/** A device: its IndexedDB, under a name of its own so its tabs' BroadcastChannel is too, what it keeps of the folder, and its lock. */
export interface Device {
  indexedDB: IDBFactory;
  name: string;
  store: MemoryDeviceStore;
  lock: Lock;
}

let devices = 0;

export function device(): Device {
  return { indexedDB: new IDBFactory(), name: `device-${++devices}`, store: new MemoryDeviceStore(), lock: new Lock() };
}

/** A tab of the device: a workspace over a folder's driver, with the lock, the pinned commits and bricks' metadata of the workspace's bundles, as the app's router gives them. */
export interface Tab extends Workspace {
  driver: FolderDriver;
  timers: ManualTimers;
  /** Resolves once the syncs the tab's timers started, and any the device's other tabs run, are done. */
  settled(): Promise<void>;
  /** The driver's use, useDrive and useRepo, with the first sync's review continued: the report of the sync that did it. */
  use(folder: FolderHandle, options?: { history?: boolean }): Promise<SyncReport>;
  useDrive(folder: DriveFolderRef<StorageDrive>): Promise<SyncReport>;
  useRepo(repo: StorageRepo): Promise<SyncReport>;
}

/**
 * Continues the first sync that `chosen` stopped for its review, as the user does: the report of
 * the sync that did it. A review of a folder that keeps another workspace, which asks the user
 * which one to keep, stays as it is.
 */
export async function continued(driver: FolderDriver, chosen: Promise<SyncReport>): Promise<SyncReport> {
  const report = await chosen;
  return report.review?.first === undefined || report.review.first.another ? report : ((await driver.sync({ confirm: true })) ?? report);
}

export function tab(on: Device, clock: Clock, options: Partial<FolderDriverOptions> = {}): Tab {
  const timers = new ManualTimers();
  const driver = new FolderDriver({
    indexedDB: on.indexedDB, name: on.name, device: on.store, exclusive: on.lock.run, timers, observe: null, now: clock.now,
    repo: {
      appLibraries: () => ws.bundles.appLibraries(), lock: (d, f, o) => ws.bundles.lock(d, f, o), pinnedCommits: (d, o) => ws.bundles.pinnedCommits(d, o),
      readMetadata: (code) => ws.bundles.readMetadata(code),
      pinned: { keep: (pins, pack) => ws.bundles.keepPinned(pins, pack), pack: (commits) => ws.bundles.pack(commits) },
    },
    onError: () => {}, drives: drive?.drives(), ...options,
  });
  const ws = workspace({ driver, now: clock.now });
  return {
    ...ws, driver, timers, settled: () => on.lock.idle(),
    use: (folder, options) => continued(driver, driver.use(folder, options)),
    useDrive: (folder) => continued(driver, driver.useDrive(folder)),
    useRepo: (repo) => continued(driver, driver.useRepo(repo)),
  };
}
