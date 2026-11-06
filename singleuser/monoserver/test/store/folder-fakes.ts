// Fakes for the folder's driver: a clock that moves when told, what a device keeps of
// the folder in memory, the sync lock its tabs share, and timers that fire when the test says.

import type { DeviceStore, FolderChoice, SyncedFile, Timers } from '../../src/store/index.ts';

/** The tests' clock, which only moves when told. */
export class Clock {
  time = Date.parse('2026-10-19T10:00:00.000Z');
  readonly now = () => new Date(this.time);
  readonly ms = () => this.time;

  /** Moves on by `ms`, a second by default. */
  tick(ms = 1000): void {
    this.time += ms;
  }
}

/** What a device keeps of the folder, in memory. `failRecord` fails its next records, as a sync stopped there. */
export class MemoryDeviceStore implements DeviceStore {
  choice?: FolderChoice;
  readonly synced = new Map<string, SyncedFile>();
  failRecord = 0;

  async folder(): Promise<FolderChoice | undefined> {
    return this.choice && { ...this.choice };
  }

  async choose(choice: FolderChoice | undefined): Promise<void> {
    this.choice = choice && { ...choice };
    this.synced.clear();
  }

  async update(fields: Partial<Pick<FolderChoice, 'lastSync' | 'conflicts' | 'skipped' | 'missing'>>): Promise<void> {
    if (this.choice !== undefined) {
      this.choice = { ...this.choice, ...fields };
    }
  }

  async files(): Promise<SyncedFile[]> {
    return [...this.synced.values()].map((file) => ({ ...file }));
  }

  async record(files: SyncedFile[], forget: string[] = []): Promise<void> {
    if (this.failRecord > 0) {
      this.failRecord--;
      throw new Error('stopped');
    }
    files.forEach((file) => this.synced.set(file.path, { ...file }));
    forget.forEach((path) => this.synced.delete(path));
  }

  close(): void {}
}

/** One lock for a device's tabs, as a Web Lock, which counts how many held it at once. */
export class Lock {
  private tail: Promise<unknown> = Promise.resolve();
  // The tasks that hold the lock or wait for it
  private asked = 0;
  holders = 0;
  most = 0;

  readonly run = <T>(task: () => Promise<T>): Promise<T> => {
    this.asked++;
    const run = this.tail.then(async () => {
      this.most = Math.max(this.most, ++this.holders);
      try {
        return await task();
      } finally {
        this.holders--;
        this.asked--;
      }
    });
    this.tail = run.catch(() => {});
    return run;
  };

  /**
   * Resolves once no task holds the lock or waits for it, as when the syncs the timers started
   * are done. A driver asks for the lock again for the sync it owes as soon as one ends, before
   * any timer can fire, so the lock is idle only when it stays free past a timer's turn.
   */
  async idle(): Promise<void> {
    do {
      await this.tail;
      await new Promise((resolve) => setTimeout(resolve, 0));
    } while (this.asked > 0);
  }
}

/** Timers that fire only when `advance` passes their time. */
export class ManualTimers implements Timers {
  private now = 0;
  private next = 0;
  private readonly timers = new Map<number, { at: number; run: () => void; every?: number }>();

  setTimeout(run: () => void, ms: number): unknown {
    this.timers.set(++this.next, { at: this.now + ms, run });
    return this.next;
  }

  clearTimeout(timer: unknown): void {
    this.timers.delete(timer as number);
  }

  setInterval(run: () => void, ms: number): unknown {
    this.timers.set(++this.next, { at: this.now + ms, run, every: ms });
    return this.next;
  }

  clearInterval(timer: unknown): void {
    this.timers.delete(timer as number);
  }

  /** How many timers are set. */
  get pending(): number {
    return this.timers.size;
  }

  /** Moves on by `ms`, firing the timers due on the way, in time order. */
  advance(ms: number): void {
    const end = this.now + ms;
    for (;;) {
      const due = [...this.timers].filter(([, timer]) => timer.at <= end).sort(([, a], [, b]) => a.at - b.at)[0];
      if (due === undefined) {
        break;
      }
      const [id, timer] = due;
      this.now = timer.at;
      if (timer.every === undefined) {
        this.timers.delete(id);
      } else {
        timer.at += timer.every;
      }
      timer.run();
    }
    this.now = end;
  }
}

