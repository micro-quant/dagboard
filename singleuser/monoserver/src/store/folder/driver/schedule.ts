// When a folder's driver syncs on its own: the next sync scheduled, in place of the one before, one
// sync at a time, with one more after it where one was asked for meanwhile, every 30 seconds while
// the tab is shown, and on the browser's reports of the folder's changes in place of that interval,
// for a folder on the device where the browser has them. A scheduled sync's failure goes to
// onError, and nothing is scheduled once the driver is closed.

import type { SyncFolderRequest } from '@microquant/contracts/storage';
import type { FolderChoice } from '../device.ts';
import type { SyncReport } from '../sync.ts';
import { FolderDriverState } from './state.ts';
import { SYNC_AFTER_COMMIT, SYNC_EVERY } from './timers.ts';

export abstract class ScheduledDriver extends FolderDriverState {
  /** Syncs now, once no other tab is syncing (../driver.ts). */
  abstract sync(request?: SyncFolderRequest): Promise<SyncReport | undefined>;

  // The next sync, `ms` from now, in place of the one scheduled
  protected schedule(ms: number): void {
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
  protected syncSoon(): void {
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
  protected interval(): void {
    const wanted = this.shown && this.watching === undefined && !this.closed;
    if (wanted && this.every === undefined) {
      this.every = this.timers.setInterval(() => this.syncSoon(), SYNC_EVERY);
    } else if (!wanted && this.every !== undefined) {
      this.timers.clearInterval(this.every);
      this.every = undefined;
    }
  }

  // The browser reports the changes of a folder on the device alone
  protected async watchFolder(choice: FolderChoice): Promise<void> {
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

  protected unwatch(): void {
    this.watching?.stop();
    this.watching = undefined;
    this.interval();
  }
}
