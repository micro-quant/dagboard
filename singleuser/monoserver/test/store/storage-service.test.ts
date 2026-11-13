// The Storage methods' refusal of a folder that a source the user added syncs already, which a
// second sync, the workspace's, would write too.

import { Code, type RpcError } from '@microquant/contracts/rpc';
import { describe, expect, it, vi } from 'vitest';
import type { FolderDriver } from '../../src/store/folder/index.ts';
import { ObjectStore } from '../../src/store/index.ts';
import { StorageService } from '../../src/store/storage-service.ts';
import { MemoryDriver, MemoryStorage } from './memory-driver.ts';
import { MemoryFolder } from './memory-folder.ts';

describe('keeping the workspace in a folder', () => {
  it("refuses a source's folder, and keeps it in any other", async () => {
    const store = new ObjectStore({ driver: new MemoryDriver(new MemoryStorage()), persist: async () => false });
    const rates = new MemoryFolder({ name: 'Rates' });
    const other = new MemoryFolder({ name: 'Other' });
    const use = vi.fn(async () => ({}));
    const storage = new StorageService(store, { use } as unknown as FolderDriver, undefined, undefined, {
      folder: async (folder) => (folder === rates ? 'Rates' : undefined),
      drive: async () => undefined,
    });

    const refused = await storage.useFolder({ folder: rates }).then(() => expect.unreachable('the call should have failed'), (e: unknown) => e as RpcError);
    expect(refused).toMatchObject({
      code: Code.INVALID_ARGUMENT, message: "Rates is the source Rates already, so the workspace can't be kept there too: remove the source first",
    });
    expect(use).not.toHaveBeenCalled();

    await storage.useFolder({ folder: other }).catch(() => {});
    // A new workspace's library is named from the folder
    expect(use).toHaveBeenCalledWith(other, { history: true, library: 'other' });
    store.close();
  });
});
