// The two sides a folder's sync reads, for the tests of its reading steps on their own: a folder in
// memory, a working copy in memory with a workspace's store over it, and what the device recorded
// of the last sync, on the tests' clock, with the options a sync is given over them.

import { SHARED_TYPES } from '../../../src/store/any.ts';
import type { SyncedFile } from '../../../src/store/folder/device.ts';
import type { SyncOptions } from '../../../src/store/folder/sync/state.ts';
import { workspace, type Workspace } from '../../bundles/fixtures.ts';
import { Clock, MemoryDeviceStore } from '../folder-fakes.ts';
import { MemoryDriver, MemoryStorage } from '../memory-driver.ts';
import { MemoryFolder } from '../memory-folder.ts';

export interface Sides {
  clock: Clock;
  folder: MemoryFolder;
  /** The working copy, and a workspace whose store saves to it. */
  workingCopy: MemoryDriver;
  ws: Workspace;
  device: MemoryDeviceStore;
  options: SyncOptions;
}

// What the reading steps never ask for
const refused = async (): Promise<never> => {
  throw new Error('the reading steps never ask for this');
};

export function sides({ appLibraries = ['examples'] }: { appLibraries?: string[] } = {}): Sides {
  const clock = new Clock();
  const folder = new MemoryFolder({ clock: clock.ms });
  const workingCopy = new MemoryDriver(new MemoryStorage());
  const device = new MemoryDeviceStore();
  return {
    clock, folder, workingCopy, ws: workspace({ driver: workingCopy, now: clock.now }), device,
    options: {
      folder, workingCopy, device, registry: SHARED_TYPES, author: 'tester', now: clock.now,
      repo: { appLibraries: () => appLibraries, lock: refused, readMetadata: refused },
      upgrade: false, commit: refused, heard: () => {}, closed: () => false,
    },
  };
}

/** A file's state as a last sync recorded it. */
export const synced = (path: string, fields: Partial<SyncedFile> = {}): SyncedFile => ({ path, hash: 'h', lastModified: 0, size: 0, ...fields });
