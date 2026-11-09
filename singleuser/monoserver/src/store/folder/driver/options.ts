// What a folder's driver is made with: its working copy and what the device keeps, how the records
// a sync brings in are read, its clock, lock, timers and watch, the drives and repos a folder can be
// in, and whether its syncs write to the folder or stop for the user's word. Each has a default, so
// the app passes few of them, and a test passes fakes.

import type { Registry } from '@bufbuild/protobuf';
import type { StorageDriver } from '../../driver.ts';
import type { Drives } from '../../drive/drives.ts';
import type { IndexedDBDriverOptions } from '../../indexeddb.ts';
import type { Repos } from '../../repo/repos.ts';
import type { DeviceStore } from '../device.ts';
import type { RepoServices } from '../sync.ts';
import type { ObserveFolder } from './observe.ts';
import type { Timers } from './timers.ts';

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
