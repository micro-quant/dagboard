// When a folder's driver syncs on its own, on its own: the sync scheduled last in place of the one
// before, one sync at a time with one more after it however often it was asked meanwhile, failures
// to onError until closed, every 30 seconds while the tab is shown, and on the browser's reports of
// a folder on the device's changes in place of that interval.

import { describe, expect, it } from 'vitest';
import { ScheduledDriver } from '../../../src/store/folder/driver/schedule.ts';
import { SYNC_AFTER_COMMIT, SYNC_EVERY, type FolderChoice, type FolderDriverOptions, type FolderHandle, type ObserveFolder, type SyncReport } from '../../../src/store/index.ts';
import { MemoryFolder } from '../memory-folder.ts';
import { onDevice, parts, type Parts } from './parts.ts';

class Probe extends ScheduledDriver {
  // The syncs started, each ended by the test
  readonly runs: { end: (err?: unknown) => void }[] = [];

  sync(): Promise<SyncReport | undefined> {
    return new Promise((resolve, reject) => this.runs.push({ end: (err) => (err === undefined ? resolve(undefined) : reject(err)) }));
  }

  later(ms: number): void {
    this.schedule(ms);
  }

  soonAsked(): void {
    this.syncSoon();
  }

  show(shown: boolean): void {
    this.shown = shown;
    this.interval();
  }

  watchChoice(choice: FolderChoice): Promise<void> {
    return this.watchFolder(choice);
  }

  stopWatching(): void {
    this.unwatch();
  }

  shut(): void {
    this.closed = true;
    this.interval();
  }
}

// A probe, and its fakes, with the first runs' microtasks let through
function probe(options: Partial<FolderDriverOptions> = {}): { p: Probe; f: Parts; settle: () => Promise<void> } {
  const f = parts(options);
  return { p: new Probe(f.options), f, settle: () => new Promise((resolve) => setTimeout(resolve, 0)) };
}

// An observer of folders, which the test reports changes through
function observer(fails = false): { observe: ObserveFolder; watched: FolderHandle[]; stopped: FolderHandle[]; report: () => void } {
  const watched: FolderHandle[] = [];
  const stopped: FolderHandle[] = [];
  let changed = () => {};
  const observe: ObserveFolder = async (folder, onChange) => {
    if (fails) {
      throw new Error('not here');
    }
    watched.push(folder);
    changed = onChange;
    return () => stopped.push(folder);
  };
  return { observe, watched, stopped, report: () => changed() };
}

describe("a folder's driver's schedule", () => {
  it('syncs at the time asked last, in place of the one asked before', () => {
    const { p, f } = probe();
    p.later(SYNC_AFTER_COMMIT);
    p.later(5000);
    f.timers.advance(SYNC_AFTER_COMMIT);
    expect(p.runs).toHaveLength(0);
    f.timers.advance(4000);
    expect(p.runs).toHaveLength(1);
  });

  it('runs one sync at a time, and one more after it however often one was asked meanwhile', async () => {
    const { p, settle } = probe();
    p.soonAsked();
    p.soonAsked();
    p.soonAsked();
    expect(p.runs).toHaveLength(1);
    p.runs[0].end();
    await settle();
    expect(p.runs).toHaveLength(2);
    p.runs[1].end();
    await settle();
    expect(p.runs).toHaveLength(2);
    p.soonAsked();
    expect(p.runs).toHaveLength(3);
  });

  it("tells onError why a sync failed, and goes on; once closed, it tells nothing and schedules nothing", async () => {
    const { p, f, settle } = probe();
    const failure = new Error('no folder');
    p.soonAsked();
    p.runs[0].end(failure);
    await settle();
    expect(f.errors).toEqual([failure]);

    p.soonAsked();
    p.shut();
    p.runs[1].end(new Error('after closing'));
    await settle();
    expect(f.errors).toEqual([failure]);
    p.later(0);
    expect(f.timers.pending).toBe(0);
  });

  it("syncs every 30 seconds while the tab is shown, and not while it's hidden", () => {
    const { p, f } = probe();
    p.show(true);
    f.timers.advance(SYNC_EVERY);
    expect(p.runs).toHaveLength(1);
    p.show(false);
    expect(f.timers.pending).toBe(0);
    p.show(true);
    p.show(true);
    expect(f.timers.pending).toBe(1);
  });

  it("watches a folder on the device in place of the interval, syncing a second after each change it reports, until it's unwatched", async () => {
    const o = observer();
    const { p, f } = probe({ observe: o.observe });
    const folder = new MemoryFolder();
    p.show(true);
    await p.watchChoice(onDevice(folder));
    expect(o.watched).toEqual([folder]);
    expect(f.timers.pending).toBe(0);

    o.report();
    f.timers.advance(SYNC_AFTER_COMMIT);
    expect(p.runs).toHaveLength(1);

    await p.watchChoice(onDevice(folder));
    expect(o.watched).toEqual([folder]);

    const other = new MemoryFolder({ name: 'other' });
    await p.watchChoice(onDevice(other, { chosen: '2026-10-19T11:00:00.000Z' }));
    expect(o.stopped).toEqual([folder]);
    expect(o.watched).toEqual([folder, other]);

    p.stopWatching();
    expect(o.stopped).toEqual([folder, other]);
    expect(f.timers.pending).toBe(1);
  });

  it("watches nothing without an observer, for a choice that isn't on the device, or once closed, and keeps the interval where the watch fails", async () => {
    const folder = new MemoryFolder();
    const none = probe({ observe: null });
    none.p.show(true);
    await none.p.watchChoice(onDevice(folder));
    expect(none.f.timers.pending).toBe(1);

    const o = observer();
    const drive = probe({ observe: o.observe });
    await drive.p.watchChoice({ drive: { drive: 'onedrive', id: 'f1', name: 'Work' }, chosen: '2026-10-19T10:00:00.000Z', conflicts: 0, skipped: 0 });
    const closed = probe({ observe: o.observe });
    closed.p.shut();
    await closed.p.watchChoice(onDevice(folder));
    expect(o.watched).toEqual([]);

    const failing = probe({ observe: observer(true).observe });
    failing.p.show(true);
    await failing.p.watchChoice(onDevice(folder));
    expect(failing.f.timers.pending).toBe(1);
  });
});
