// A folder's driver's status from what the device keeps: the folder's name for each kind of
// folder, the fields a choice carries over, the undo without its copies, and the history or the
// user's own `.git`.

import { describe, expect, it } from 'vitest';
import type { FolderChoice } from '../../../src/store/index.ts';
import { folderName, folderStatus } from '../../../src/store/folder/driver/status.ts';
import { MemoryFolder } from '../memory-folder.ts';

const handle = new MemoryFolder({ name: 'Work' });
const base: FolderChoice = { handle, chosen: '2026-01-01T00:00:00.000Z', conflicts: 2, skipped: 1 };
const change = { kind: 'dagboard' as const, name: 'Prices', path: 'dagboards/Prices.dgb' };

describe('folderName', () => {
  it('names a drive\'s folder, a repo\'s branch and a folder on the device', () => {
    expect(folderName({ ...base, handle: undefined, drive: { drive: 'google-drive', id: 'g', name: 'Shared' } }, undefined)).toBe('Shared');
    expect(folderName({ ...base, handle: undefined, repo: { host: 'github.com', path: 'ada/work', branch: 'main' } }, undefined)).toBe('github.com/ada/work');
    expect(folderName(base, handle)).toBe('Work');
    expect(folderName({ ...base, handle: undefined }, undefined)).toBe('');
  });
});

describe('folderStatus', () => {
  it('carries the counts and access, and nothing that isn\'t set', () => {
    expect(folderStatus(base, handle, 'prompt', false)).toEqual({ location: 'folder', folder: 'Work', access: 'prompt', conflicts: 2, skipped: 1 });
  });

  it('carries the drive, the repo, the last sync, a missing folder, an upgrade and a review', () => {
    const review = { deleted: [change], replaced: [] };
    expect(folderStatus({ ...base, handle: undefined, drive: { drive: 'dropbox', id: 'd', name: 'D' }, lastSync: '2026-01-02T00:00:00.000Z', missing: true, upgrade: 'ask', review }, undefined, 'granted', false))
      .toEqual({ location: 'folder', folder: 'D', drive: 'dropbox', access: 'granted', lastSync: '2026-01-02T00:00:00.000Z', conflicts: 2, skipped: 1, missing: true, upgrade: true, review });
    const repo = { host: 'gitlab.com' as const, path: 'ada/work', branch: 'main' };
    expect(folderStatus({ ...base, handle: undefined, repo }, undefined, 'granted', false)).toMatchObject({ folder: 'gitlab.com/ada/work', repo });
  });

  it('asks for no upgrade once the user agreed to it', () => {
    expect(folderStatus({ ...base, upgrade: 'agreed' }, handle, 'granted', false)).not.toHaveProperty('upgrade');
  });

  it('shows an undo without where its copies are kept', () => {
    const undo = { stamp: '2026-01-02T000000Z', at: '2026-01-02T00:00:00.000Z', library: 'work', deleted: [change], replaced: [], paths: [{ path: change.path }] };
    expect(folderStatus({ ...base, undo }, handle, 'granted', false).undo).toEqual({ at: undo.at, deleted: [change], replaced: [] });
  });

  it('shows the history the app keeps, or the user\'s own `.git` in its place', () => {
    expect(folderStatus({ ...base, history: true }, handle, 'granted', false)).toMatchObject({ history: true });
    const own = folderStatus({ ...base, history: true }, handle, 'granted', true);
    expect(own).toMatchObject({ ownGit: true });
    expect(own).not.toHaveProperty('history');
  });
});
