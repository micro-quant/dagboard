// A folder's driver's working copy, as the store sees it: every read goes to the working copy, and
// every commit too, one at a time with the sync's, scheduling a sync a second after one that changed
// something. Its listeners hear the other tabs' commits, through the working copy, and each change a
// sync of this tab's brings in from the folder.

import type { Batch, CommitResult, DataFile, ObjectChange, ObjectRecord } from '../../driver.ts';
import { ScheduledDriver } from './schedule.ts';
import { SYNC_AFTER_COMMIT } from './timers.ts';

export abstract class WorkingCopyDriver extends ScheduledDriver {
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
}
