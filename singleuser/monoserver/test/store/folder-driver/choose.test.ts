// Where a folder's driver keeps the workspace, on its own, around the sync itself, which these tests
// stand in for: a folder recorded once its checks pass, with its git history where the user asked
// for it, the refusals where the app can't keep it, the history turned on and off, and the browser
// alone again.

import { Code, RpcError } from '@microquant/contracts/rpc';
import { describe, expect, it } from 'vitest';
import { ChoosingDriver } from '../../../src/store/folder/driver/choose.ts';
import type { FolderDriverOptions, FolderHandle, ObserveFolder, SyncReport } from '../../../src/store/index.ts';
import { MemoryFolder } from '../memory-folder.ts';
import { parts, report, type Parts } from './parts.ts';

class Probe extends ChoosingDriver {
  async sync(): Promise<SyncReport | undefined> {
    return undefined;
  }

  protected async syncWithDevice(): Promise<SyncReport> {
    return report();
  }
}

function probe(options: Partial<FolderDriverOptions> = {}): { p: Probe; f: Parts } {
  const f = parts(options);
  return { p: new Probe(f.options), f };
}

describe("a folder's driver's choice", () => {
  it('keeps the workspace in a folder once its checks pass, recording it as chosen now, and syncs it', async () => {
    const { p, f } = probe();
    const folder = new MemoryFolder();
    expect(await p.use(folder)).toEqual(report());
    expect(f.device.choice).toEqual({ handle: folder, chosen: '2026-10-19T10:00:00.000Z', conflicts: 0, skipped: 0 });
    expect(await p.chosen()).toBe(folder);
    expect(await p.chosenDrive()).toBeUndefined();
    expect(await p.chosenRepo()).toBeUndefined();
    expect(f.lock.most).toBe(1);
  });

  it('records nothing for a folder its checks refuse', async () => {
    const { p, f } = probe();
    const folder = new MemoryFolder();
    folder.put('notes.txt', 'mine');
    await expect(p.use(folder)).rejects.toMatchObject({ code: Code.FAILED_PRECONDITION });
    expect(f.device.choice).toBeUndefined();
    expect(await p.chosen()).toBeUndefined();
  });

  it('keeps the git history where the user asks for it, unless the driver is read-only', async () => {
    const asked = probe();
    await asked.p.use(new MemoryFolder(), { history: true });
    expect(asked.f.device.choice?.history).toBe(true);

    const readOnly = probe({ readOnly: true });
    await readOnly.p.use(new MemoryFolder(), { history: true });
    expect(readOnly.f.device.choice).not.toHaveProperty('history');
  });

  it("refuses a cloud drive's folder or a repo's branch where the app has no drives or repos", async () => {
    const { p, f } = probe();
    await expect(p.useDrive({ drive: 'onedrive', id: 'f1', name: 'Work' })).rejects.toThrow(new RpcError(Code.FAILED_PRECONDITION, "This app can't keep the workspace in a cloud drive"));
    await expect(p.useRepo({ host: 'github.com', path: 'ada/work', branch: 'main' })).rejects.toThrow(new RpcError(Code.FAILED_PRECONDITION, "This app can't keep the workspace in a repo on github.com"));
    expect(f.device.choice).toBeUndefined();
  });

  it('turns the git history of the folder kept on and off, and refuses where no folder on the device is kept, or the driver is read-only', async () => {
    const refused = new RpcError(Code.FAILED_PRECONDITION, 'The workspace is kept in no folder on this device, whose git history the app could keep');
    const { p, f } = probe();
    await expect(p.keepHistory(true)).rejects.toThrow(refused);

    await p.use(new MemoryFolder());
    await p.keepHistory(true);
    expect(f.device.choice?.history).toBe(true);
    await p.keepHistory(false);
    expect(f.device.choice?.history).toBe(false);

    f.device.choice = { drive: { drive: 'onedrive', id: 'f1', name: 'Work' }, chosen: '2026-10-19T10:00:00.000Z', conflicts: 0, skipped: 0 };
    await expect(p.keepHistory(true)).rejects.toThrow(refused);

    const readOnly = probe({ readOnly: true });
    await readOnly.p.use(new MemoryFolder());
    await expect(readOnly.p.keepHistory(false)).rejects.toThrow(refused);
  });

  it('goes back to the browser alone, forgetting the folder and its watch, and leaving its files', async () => {
    const stopped: FolderHandle[] = [];
    const observe: ObserveFolder = async (folder) => () => stopped.push(folder);
    const { p, f } = probe({ observe });
    const folder = new MemoryFolder();
    folder.put('README.md', '# Work');
    await p.use(folder);
    await p.useBrowser();
    expect(f.device.choice).toBeUndefined();
    expect(stopped).toEqual([folder]);
    expect(folder.paths()).toEqual(['README.md']);
  });
});
