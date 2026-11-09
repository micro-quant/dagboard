// One sync of a folder's driver, on its own, around the sync itself, which these tests stand in
// for: a folder gone recorded as missing, a sync scheduled where one deferred its work, the status's
// listeners told when its review changed, the folder's git history committed where the user asked
// for it, and an undo refused where there's nothing to undo.

import { Code, RpcError } from '@microquant/contracts/rpc';
import type { SyncReview } from '@microquant/contracts/storage';
import { describe, expect, it } from 'vitest';
import { SyncingDriver } from '../../../src/store/folder/driver/syncs.ts';
import { SYNC_AFTER_COMMIT, type FolderChoice, type FolderDriverOptions, type FolderHandle, type SyncReport } from '../../../src/store/index.ts';
import { MemoryFolder } from '../memory-folder.ts';
import { onDevice, parts, report, type Parts } from './parts.ts';

class Probe extends SyncingDriver {
  readonly scheduled: number[] = [];
  // What the sync itself answers next, in order: a report, or a failure
  readonly answers: (SyncReport | Error)[] = [];

  async sync(): Promise<SyncReport | undefined> {
    return undefined;
  }

  protected schedule(ms: number): void {
    this.scheduled.push(ms);
  }

  protected async syncWithDevice(): Promise<SyncReport> {
    const answer = this.answers.shift() ?? report();
    if (answer instanceof Error) {
      throw answer;
    }
    return answer;
  }

  syncChoice(choice: FolderChoice, folder: FolderHandle): Promise<SyncReport> {
    return this.syncWith(choice, folder);
  }

  undo(choice: FolderChoice, folder: FolderHandle): Promise<SyncReport> {
    return this.undoWith(choice, folder);
  }

  hearStatus(listener: () => void): void {
    this.statusListeners.add(listener);
  }
}

function probe(options: Partial<FolderDriverOptions> = {}): { p: Probe; f: Parts; heard: () => number } {
  const f = parts(options);
  const p = new Probe(f.options);
  let told = 0;
  p.hearStatus(() => told++);
  return { p, f, heard: () => told };
}

const REVIEW: SyncReview = { deleted: [{ path: 'dagboards/D1.dgb', kind: 'dagboard', name: 'D1' }], replaced: [] };

describe("a folder's driver's sync", () => {
  it('records a folder the sync found gone as missing, and rejects as the sync did', async () => {
    const { p, f } = probe();
    const folder = new MemoryFolder();
    f.device.choice = onDevice(folder);
    p.answers.push(new RpcError(Code.INTERNAL, 'broken'));
    await expect(p.syncChoice(onDevice(folder), folder)).rejects.toMatchObject({ code: Code.INTERNAL });
    expect(f.device.choice.missing).toBeUndefined();

    p.answers.push(new RpcError(Code.NOT_FOUND, 'gone'));
    await expect(p.syncChoice(onDevice(folder), folder)).rejects.toMatchObject({ code: Code.NOT_FOUND });
    expect(f.device.choice.missing).toBe(true);
  });

  it('no longer records the folder as missing once a sync finds it, even one that stops for the review or an upgrade', async () => {
    for (const stopped of [report({ review: REVIEW }), report({ upgrade: true })]) {
      const { p, f } = probe();
      const folder = new MemoryFolder();
      f.device.choice = onDevice(folder, { missing: true });
      p.answers.push(stopped);
      await p.syncChoice(f.device.choice, folder);
      expect(f.device.choice.missing).toBe(false);
    }
  });

  it("tells the status's listeners when a sync finds the folder gone, and when one finds it again, and not when that stayed", async () => {
    const { p, f, heard } = probe();
    const folder = new MemoryFolder();
    f.device.choice = onDevice(folder);
    await p.syncChoice(f.device.choice, folder);
    expect(heard()).toBe(0);

    p.answers.push(new RpcError(Code.NOT_FOUND, 'gone'));
    await expect(p.syncChoice(f.device.choice, folder)).rejects.toMatchObject({ code: Code.NOT_FOUND });
    expect(heard()).toBe(1);
    p.answers.push(new RpcError(Code.NOT_FOUND, 'gone'));
    await expect(p.syncChoice(f.device.choice, folder)).rejects.toMatchObject({ code: Code.NOT_FOUND });
    expect(heard()).toBe(1);

    // found again by a sync that stops for the user's word, whose review is news too: told once
    p.answers.push(report({ review: REVIEW }));
    await p.syncChoice(f.device.choice, folder);
    expect(heard()).toBe(2);
    p.answers.push(report({ review: REVIEW }));
    await p.syncChoice({ ...f.device.choice, review: REVIEW }, folder);
    expect(heard()).toBe(2);
  });

  it("tells the status's listeners when another tab's sync recorded the folder gone or found since this tab's last, which the device holds already", async () => {
    const { p, heard } = probe();
    const folder = new MemoryFolder();
    await p.syncChoice(onDevice(folder), folder);
    expect(heard()).toBe(0);

    p.answers.push(new RpcError(Code.NOT_FOUND, 'gone'));
    await expect(p.syncChoice(onDevice(folder, { missing: true }), folder)).rejects.toMatchObject({ code: Code.NOT_FOUND });
    expect(heard()).toBe(1);

    await p.syncChoice(onDevice(folder, { missing: false }), folder);
    expect(heard()).toBe(2);
    await p.syncChoice(onDevice(folder, { missing: false }), folder);
    expect(heard()).toBe(2);
  });

  it('syncs again a second after a sync that deferred some of its work', async () => {
    const { p } = probe();
    const folder = new MemoryFolder();
    await p.syncChoice(onDevice(folder), folder);
    expect(p.scheduled).toEqual([]);
    p.answers.push(report({ deferred: true }));
    await p.syncChoice(onDevice(folder), folder);
    expect(p.scheduled).toEqual([SYNC_AFTER_COMMIT]);
  });

  it("tells the status's listeners when the review came, went or changed, and not when it stayed", async () => {
    const { p, heard } = probe();
    const folder = new MemoryFolder();
    await p.syncChoice(onDevice(folder), folder);
    expect(heard()).toBe(0);

    p.answers.push(report({ review: REVIEW }));
    await p.syncChoice(onDevice(folder), folder);
    expect(heard()).toBe(1);

    p.answers.push(report({ review: REVIEW }));
    await p.syncChoice(onDevice(folder, { review: REVIEW }), folder);
    expect(heard()).toBe(1);

    await p.syncChoice(onDevice(folder, { review: REVIEW }), folder);
    expect(heard()).toBe(2);
  });

  it("tells the status's listeners when another tab's sync changed the review since this tab's last, which the device holds already", async () => {
    const { p, heard } = probe();
    const folder = new MemoryFolder();
    p.answers.push(report({ review: REVIEW }));
    await p.syncChoice(onDevice(folder), folder);
    expect(heard()).toBe(1);

    const grown: SyncReview = { deleted: [...REVIEW.deleted, { path: 'dagboards/D2.dgb', kind: 'dagboard', name: 'D2' }], replaced: [] };
    p.answers.push(report({ review: grown }));
    await p.syncChoice(onDevice(folder, { review: grown }), folder);
    expect(heard()).toBe(2);

    await p.syncChoice(onDevice(folder), folder);
    expect(heard()).toBe(3);
    await p.syncChoice(onDevice(folder), folder);
    expect(heard()).toBe(3);
  });

  it("commits the folder's git history after a sync where the user asked for it, not after one that stopped for the review", async () => {
    const { p } = probe();
    const kept = new MemoryFolder();
    p.answers.push(report({ review: REVIEW }));
    await p.syncChoice(onDevice(kept, { history: true }), kept);
    expect(kept.paths().filter((path) => path.startsWith('.git/'))).toEqual([]);
    await p.syncChoice(onDevice(kept, { history: true }), kept);
    expect(kept.paths().filter((path) => path.startsWith('.git/'))).not.toEqual([]);

    const notAsked = new MemoryFolder();
    await p.syncChoice(onDevice(notAsked), notAsked);
    expect(notAsked.paths()).toEqual([]);
  });

  it("commits no git history while read-only, and tells onError of a commit that failed, as the sync still succeeds", async () => {
    const readOnly = probe({ readOnly: true });
    const folder = new MemoryFolder();
    await readOnly.p.syncChoice(onDevice(folder, { history: true }), folder);
    expect(folder.paths()).toEqual([]);

    const { p, f } = probe();
    folder.detach();
    expect(await p.syncChoice(onDevice(folder, { history: true }), folder)).toEqual(report());
    expect(f.errors).toHaveLength(1);
    expect(String(f.errors[0])).toMatch(/^Error: The folder's git history has no commit of this sync: /);
  });

  it('refuses to undo where no sync is kept to undo, or the driver is read-only', async () => {
    const folder = new MemoryFolder({ name: 'Work' });
    const undo = { stamp: 's1', at: '2026-10-19T10:00:00.000Z', library: 'workspace', deleted: [], replaced: [], paths: [] };
    await expect(probe().p.undo(onDevice(folder), folder)).rejects.toThrow(new RpcError(Code.FAILED_PRECONDITION, 'The folder Work has no sync to undo'));
    await expect(probe({ readOnly: true }).p.undo(onDevice(folder, { undo }), folder)).rejects.toMatchObject({ code: Code.FAILED_PRECONDITION });
  });
});
