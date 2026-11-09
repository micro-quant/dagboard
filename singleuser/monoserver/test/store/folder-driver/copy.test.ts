// A folder's driver's working copy, on its own: reads that go to the working copy, commits one at a
// time with the sync's, each that changes something scheduling a sync a second later, and listeners
// that hear the other tabs' commits and what a sync brings in.

import { describe, expect, it } from 'vitest';
import { WorkingCopyDriver } from '../../../src/store/folder/driver/copy.ts';
import { SYNC_AFTER_COMMIT, type ObjectChange, type ObjectRecord, type SyncReport } from '../../../src/store/index.ts';
import { MemoryDriver } from '../memory-driver.ts';
import { parts } from './parts.ts';

class Probe extends WorkingCopyDriver {
  readonly scheduled: number[] = [];

  async sync(): Promise<SyncReport | undefined> {
    return undefined;
  }

  protected schedule(ms: number): void {
    this.scheduled.push(ms);
  }

  queue<T>(task: () => Promise<T>): Promise<T> {
    return this.serially(task);
  }

  // What a sync brings in from the folder, as it tells the driver's listeners
  bringIn(change: ObjectChange): void {
    this.listeners.forEach((listener) => listener({ ...change }));
  }
}

const DAGBOARD = 'mq.dagboard.Dagboard';
const record = (id: string): ObjectRecord => ({
  type: DAGBOARD, id, object: { '@type': DAGBOARD },
  metadata: { hash: 'aGFzaA==', bytes: '2', schemaVersion: '', author: '', mtimeUtc: '2026-10-19T10:00:00.000Z', parentHash: '', searchMetadata: null },
});

// Lets the other tabs' commits through, which the working copy posts on a timer, as a BroadcastChannel would
const posted = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("a folder's driver's working copy", () => {
  it('reads every object and data file from the working copy', async () => {
    const f = parts();
    const p = new Probe(f.options);
    await f.copy.commit({ puts: [{ record: record('D1') }], data: [{ path: 'rates.csv', bytes: new Uint8Array([1]) }] });
    expect(await p.get(DAGBOARD, 'D1')).toEqual(record('D1'));
    expect(await p.list(DAGBOARD)).toEqual([record('D1')]);
    expect(await p.dataPaths()).toEqual(['rates.csv']);
    expect(await p.dataFiles()).toEqual([{ path: 'rates.csv', bytes: new Uint8Array([1]) }]);
    expect(await p.dataFile('rates.csv')).toEqual(new Uint8Array([1]));
  });

  it('syncs a second after a commit that saves, deletes or keeps a data file, and not after one that changes nothing or fails its check', async () => {
    const p = new Probe(parts().options);
    await p.commit({ puts: [{ record: record('D1') }] });
    await p.commit({ deletes: [{ type: DAGBOARD, id: 'D1' }] });
    await p.commit({ data: [{ path: 'rates.csv', bytes: new Uint8Array([1]) }] });
    expect(p.scheduled).toEqual([SYNC_AFTER_COMMIT, SYNC_AFTER_COMMIT, SYNC_AFTER_COMMIT]);

    await p.commit({});
    expect(await p.commit({ deletes: [{ type: DAGBOARD, id: 'gone', ifPresent: true }] })).toMatchObject({ ok: false });
    expect(p.scheduled).toHaveLength(3);
  });

  it("commits after the sync's commit that came first", async () => {
    const f = parts();
    const p = new Probe(f.options);
    let finish!: () => void;
    const sync = p.queue(() => new Promise<void>((resolve) => (finish = resolve)));
    const commit = p.commit({ puts: [{ record: record('D1') }] });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(await f.copy.get(DAGBOARD, 'D1')).toBeUndefined();
    finish();
    await sync;
    expect(await commit).toMatchObject({ ok: true });
    expect(await f.copy.get(DAGBOARD, 'D1')).toEqual(record('D1'));
  });

  it("hears the other tabs' commits and what a sync brings in, until it stops", async () => {
    const f = parts();
    const p = new Probe(f.options);
    const other = new MemoryDriver(f.storage);
    const heard: ObjectChange[] = [];
    const stop = p.watch((change) => heard.push(change));
    await other.commit({ puts: [{ record: record('D1') }] });
    await posted();
    p.bringIn({ event: 'delete', type: DAGBOARD, id: 'D2' });
    expect(heard).toEqual([{ event: 'update', type: DAGBOARD, id: 'D1' }, { event: 'delete', type: DAGBOARD, id: 'D2' }]);

    stop();
    await other.commit({ puts: [{ record: record('D3') }] });
    await posted();
    p.bringIn({ event: 'delete', type: DAGBOARD, id: 'D4' });
    expect(heard).toHaveLength(2);
  });
});
