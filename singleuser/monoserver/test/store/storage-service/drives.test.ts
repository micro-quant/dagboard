// The Storage methods for the cloud drives on their own, over a drive in memory: the folder the
// workspace is kept in, by id or by name, and the requests refused.

import { Code, type RpcError } from '@microquant/contracts/rpc';
import { describe, expect, it, vi } from 'vitest';
import type { DriveItem, Drives } from '../../../src/store/drive/index.ts';
import type { FolderDriver } from '../../../src/store/folder/index.ts';
import { holdDriveToken, listDriveFolders, useDriveFolder } from '../../../src/store/storage-service/drives.ts';

const APP: DriveItem = { id: 'app', name: 'Apps', kind: 'folder', modified: 0 } as DriveItem;

// A drive whose app folder holds `children`, reached for `provider` alone
function drivesOf(provider: string, children: DriveItem[]) {
  const made: string[] = [];
  const setToken = vi.fn();
  const api = {
    appFolder: async () => APP,
    children: async () => children,
    item: async (id: string) => children.find((child) => child.id === id) ?? expect.unreachable(`no item ${id}`),
    makeFolder: async (_parent: DriveItem, name: string) => {
      made.push(name);
      return { id: `new-${name}`, name, kind: 'folder', modified: 0 } as DriveItem;
    },
  };
  const drives = { has: (drive: string) => drive === provider, api: () => api, setToken } as unknown as Drives;
  return { drives, made, setToken };
}

const item = (id: string, name: string, kind: 'folder' | 'file', modified = 0) => ({ id, name, kind, modified }) as DriveItem;

const refusal = (promise: Promise<unknown>) => promise.then(() => expect.unreachable('the call should have failed'), (e: unknown) => e as RpcError);

describe('the cloud drives', () => {
  it('lists the folders in the app folder by name', async () => {
    const { drives } = drivesOf('dropbox', [item('b', 'Beta', 'folder'), item('f', 'notes.txt', 'file'), item('a', 'Alpha', 'folder')]);
    expect(await listDriveFolders(drives, { drive: 'dropbox' })).toEqual({
      folders: [{ drive: 'dropbox', id: 'a', name: 'Alpha' }, { drive: 'dropbox', id: 'b', name: 'Beta' }],
    });
  });

  it("keeps the workspace in the newest folder of the name, as the drive compares names, or makes one", async () => {
    const { drives, made } = drivesOf('dropbox', [item('old', 'rates', 'folder', 1), item('new', 'Rates', 'folder', 2)]);
    const useDrive = vi.fn(async () => {});
    const folder = { useDrive } as unknown as FolderDriver;

    await useDriveFolder(folder, drives, undefined, { drive: 'dropbox', name: ' RATES ' });
    expect(useDrive).toHaveBeenLastCalledWith({ drive: 'dropbox', id: 'new', name: 'Rates' });

    await useDriveFolder(folder, drives, undefined, { drive: 'dropbox', name: 'Other' });
    expect(made).toEqual(['Other']);
    expect(useDrive).toHaveBeenLastCalledWith({ drive: 'dropbox', id: 'new-Other', name: 'Other' });
  });

  it("refuses a drive the app can't reach, a name with a slash, a file, and a source's folder", async () => {
    const { drives } = drivesOf('dropbox', [item('f', 'notes.txt', 'file'), item('s', 'Shared', 'folder')]);
    const useDrive = vi.fn(async () => {});
    const folder = { useDrive } as unknown as FolderDriver;
    const sources = { folder: async () => undefined, drive: async ({ id }: { id: string }) => (id === 's' ? 'Prices' : undefined) };

    expect(await refusal(useDriveFolder(folder, drives, sources, { drive: 'onedrive', name: 'x' } as never))).toMatchObject({ code: Code.FAILED_PRECONDITION });
    expect(await refusal(useDriveFolder(folder, drives, sources, { drive: 'nowhere', name: 'x' } as never))).toMatchObject({ code: Code.INVALID_ARGUMENT });
    expect(await refusal(useDriveFolder(folder, drives, sources, { drive: 'dropbox', name: 'a/b' }))).toMatchObject({ code: Code.INVALID_ARGUMENT });
    expect(await refusal(useDriveFolder(folder, drives, sources, { drive: 'dropbox', id: 'f' }))).toMatchObject({
      code: Code.FAILED_PRECONDITION, message: '"notes.txt" isn\'t a folder',
    });
    expect(await refusal(useDriveFolder(folder, drives, sources, { drive: 'dropbox', id: 's' }))).toMatchObject({
      code: Code.INVALID_ARGUMENT, message: "Shared is the source Prices already, so the workspace can't be kept there too: remove the source first",
    });
    expect(useDrive).not.toHaveBeenCalled();
  });

  it('holds a token, or forgets it, and refuses an empty one', () => {
    const { drives, setToken } = drivesOf('dropbox', []);
    holdDriveToken(drives, { drive: 'dropbox', token: 't' });
    holdDriveToken(drives, { drive: 'dropbox' });
    expect(setToken.mock.calls).toEqual([['dropbox', 't'], ['dropbox', undefined]]);
    expect(() => holdDriveToken(drives, { drive: 'dropbox', token: '' })).toThrow('DriveToken takes the access token, or none');
  });
});
