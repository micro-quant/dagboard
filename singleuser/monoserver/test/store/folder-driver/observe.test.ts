// The browser's reports of a folder's changes: none without FileSystemObserver, and with it, a
// recursive watch whose stop disconnects it.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { folderObserver } from '../../../src/store/folder/driver/observe.ts';
import type { FolderHandle } from '../../../src/store/index.ts';
import { MemoryFolder } from '../memory-folder.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('folderObserver', () => {
  it('is null where the browser has no FileSystemObserver', () => {
    expect(folderObserver()).toBeNull();
  });

  it('watches the folder and the folders in it, until stopped', async () => {
    const watched: { folder: FolderHandle; recursive: boolean }[] = [];
    let report!: () => void;
    const disconnect = vi.fn();
    vi.stubGlobal('FileSystemObserver', class {
      constructor(callback: () => void) {
        report = callback;
      }

      async observe(folder: FolderHandle, { recursive }: { recursive: boolean }): Promise<void> {
        watched.push({ folder, recursive });
      }

      disconnect = disconnect;
    });
    const folder = new MemoryFolder();
    const changed = vi.fn();
    const stop = await folderObserver()!(folder, changed);
    expect(watched).toEqual([{ folder, recursive: true }]);
    report();
    expect(changed).toHaveBeenCalledTimes(1);
    stop();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });
});
