// What the folder driver's classes are made with in their own tests: a working copy and what the
// device keeps, both in memory, a lock its tabs share, timers that fire only when the test says, the
// tests' clock, and the failures the driver reports. And a sync's report, with nothing in it.

import type { FolderChoice, FolderDriverOptions, FolderHandle, SyncReport } from '../../../src/store/index.ts';
import { Clock, Lock, ManualTimers, MemoryDeviceStore } from '../folder-fakes.ts';
import { MemoryDriver, MemoryStorage } from '../memory-driver.ts';

export interface Parts {
  storage: MemoryStorage;
  copy: MemoryDriver;
  device: MemoryDeviceStore;
  timers: ManualTimers;
  lock: Lock;
  clock: Clock;
  errors: unknown[];
  options: FolderDriverOptions;
}

/** A driver's options over fakes, with `options` on top. The driver watches no folder unless `options` gives it a way to. */
export function parts(options: Partial<FolderDriverOptions> = {}): Parts {
  const storage = new MemoryStorage();
  const copy = new MemoryDriver(storage);
  const device = new MemoryDeviceStore();
  const timers = new ManualTimers();
  const lock = new Lock();
  const clock = new Clock();
  const errors: unknown[] = [];
  return {
    storage, copy, device, timers, lock, clock, errors,
    options: { workingCopy: copy, device, timers, exclusive: lock.run, now: clock.now, observe: null, onError: (err) => errors.push(err), ...options },
  };
}

/** A sync's report that wrote, brought in and skipped nothing, with `fields` on top. */
export const report = (fields: Partial<SyncReport> = {}): SyncReport => ({
  written: [], removed: [], imported: [], deleted: [], conflicts: [], skipped: [], deferred: false, ...fields,
});

/** The device's record of a folder on the device, chosen at `chosen`, with `fields` on top. */
export const onDevice = (handle: FolderHandle, fields: Partial<FolderChoice> = {}): FolderChoice => ({
  handle, chosen: '2026-10-19T10:00:00.000Z', conflicts: 0, skipped: 0, ...fields,
});
