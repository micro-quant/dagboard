// What a folder's driver keeps, on its own: its defaults, the folder a choice names, opened afresh
// and read-only where the driver writes nothing, a token for a drive or a git host heard as a reason
// to sync at once, and its commits one at a time.

import { Code, RpcError } from '@microquant/contracts/rpc';
import { describe, expect, it } from 'vitest';
import { Drives } from '../../../src/store/drive/index.ts';
import { FolderDriverState } from '../../../src/store/folder/driver/state.ts';
import type { FolderChoice } from '../../../src/store/index.ts';
import { RepoFolder, Repos } from '../../../src/store/repo/index.ts';
import { MemoryFolder } from '../memory-folder.ts';
import { onDevice, parts } from './parts.ts';

class Probe extends FolderDriverState {
  readonly scheduled: number[] = [];

  protected schedule(ms: number): void {
    this.scheduled.push(ms);
  }

  open(choice: FolderChoice) {
    return this.folderOf(choice);
  }

  queue<T>(task: () => Promise<T>): Promise<T> {
    return this.serially(task);
  }

  readMetadata(code: string) {
    return this.repo.readMetadata(code);
  }

  kept() {
    return { author: this.author, review: this.review, readOnly: this.readOnly, now: this.now() instanceof Date };
  }

  stopHearing(): void {
    this.unhear();
  }
}

const DRIVE_FOLDER = { drive: 'google-drive' as const, id: 'g1', name: 'Work' };
const REPO = { host: 'github.com' as const, path: 'ada/work', branch: 'main' };

describe("a folder's driver's state", () => {
  it('writes to the folder, stops for the review, is by no one and reads no brick, by default', async () => {
    const probe = new Probe(parts().options);
    expect(probe.kept()).toEqual({ author: '', review: true, readOnly: false, now: true });
    await expect(probe.readMetadata('def handle(x):\n    return x\n')).rejects.toMatchObject({ code: Code.UNIMPLEMENTED });
  });

  it('opens a folder on the device by its handle, and, while the driver is read-only, as one that refuses writes', async () => {
    let readOnly = false;
    const probe = new Probe(parts({ readOnly: () => readOnly }).options);
    const folder = new MemoryFolder({ name: 'Work' });
    expect(probe.open(onDevice(folder))).toBe(folder);

    readOnly = true;
    const reading = probe.open(onDevice(folder));
    expect(reading).not.toBe(folder);
    expect(reading?.name).toBe('Work');
    await expect(reading!.getFileHandle('new.txt', { create: true })).rejects.toThrow();
    expect(folder.paths()).toEqual([]);
  });

  it("opens no drive's folder or repo's branch without the drives or the repos", () => {
    const probe = new Probe(parts().options);
    expect(probe.open({ drive: DRIVE_FOLDER, chosen: '2026-10-19T10:00:00.000Z', conflicts: 0, skipped: 0 })).toBeUndefined();
    expect(probe.open({ repo: REPO, chosen: '2026-10-19T10:00:00.000Z', conflicts: 0, skipped: 0 })).toBeUndefined();
  });

  it("opens a drive's folder and a repo's branch afresh for each choice, by what the device records", () => {
    const probe = new Probe(parts({ drives: new Drives(), repos: new Repos() }).options);
    const drive = probe.open({ drive: DRIVE_FOLDER, chosen: '2026-10-19T10:00:00.000Z', conflicts: 0, skipped: 0 });
    expect(drive?.name).toBe('Work');
    expect(probe.open({ drive: DRIVE_FOLDER, chosen: '2026-10-19T10:00:00.000Z', conflicts: 0, skipped: 0 })).not.toBe(drive);
    expect(probe.open({ repo: REPO, chosen: '2026-10-19T10:00:00.000Z', conflicts: 0, skipped: 0 })).toBeInstanceOf(RepoFolder);
  });

  it('syncs at once as a token for a drive or a git host is given, until it stops hearing them', () => {
    const drives = new Drives();
    const repos = new Repos();
    const probe = new Probe(parts({ drives, repos }).options);
    drives.setToken('dropbox', 't1');
    repos.setToken('github.com', 't2');
    expect(probe.scheduled).toEqual([0, 0]);

    probe.stopHearing();
    drives.setToken('dropbox', 't3');
    repos.setToken('github.com', undefined);
    expect(probe.scheduled).toEqual([0, 0]);
  });

  it('commits one at a time, and goes on after one that fails', async () => {
    const probe = new Probe(parts().options);
    const order: string[] = [];
    let finish!: () => void;
    const first = probe.queue(async () => {
      order.push('first starts');
      await new Promise<void>((resolve) => (finish = resolve));
      order.push('first ends');
      throw new RpcError(Code.ABORTED, 'stopped');
    });
    const second = probe.queue(async () => {
      order.push('second');
      return 2;
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(order).toEqual(['first starts']);

    finish();
    await expect(first).rejects.toMatchObject({ code: Code.ABORTED });
    expect(await second).toBe(2);
    expect(order).toEqual(['first starts', 'first ends', 'second']);
  });
});
