// What the device records of a folder as it's chosen: a drive's folder and a repo's branch by
// what opens them again, a new choice's counts and history, and which choices are on the device.

import { describe, expect, it } from 'vitest';
import { chosenDrive, chosenRepo, newChoice, onDevice } from '../../../src/store/folder/driver/choice.ts';
import { MemoryFolder } from '../memory-folder.ts';

describe('the chosen folder', () => {
  it('records a drive\'s folder by its drive, id and name alone', () => {
    const picked = { drive: 'onedrive' as const, id: 'f1', name: 'Work', extra: 'not kept' };
    expect(chosenDrive(picked)).toEqual({ drive: { drive: 'onedrive', id: 'f1', name: 'Work' } });
  });

  it('records a repo\'s branch by its host, path and branch alone', () => {
    const named = { host: 'github.com' as const, path: 'ada/work', branch: 'main', extra: 'not kept' };
    expect(chosenRepo(named)).toEqual({ repo: { host: 'github.com', path: 'ada/work', branch: 'main' } });
  });
});

describe('newChoice', () => {
  const handle = new MemoryFolder();

  it('is chosen now, with no sync yet', () => {
    expect(newChoice({ handle }, new Date('2026-01-02T03:04:05Z'), false)).toEqual({ handle, chosen: '2026-01-02T03:04:05.000Z', conflicts: 0, skipped: 0 });
  });

  it('keeps the folder\'s history only when asked', () => {
    expect(newChoice({ handle }, new Date(0), true).history).toBe(true);
    expect(newChoice({ handle }, new Date(0), false)).not.toHaveProperty('history');
  });
});

describe('onDevice', () => {
  const base = { chosen: '2026-01-01T00:00:00.000Z', conflicts: 0, skipped: 0 };

  it('is a folder on the device alone', () => {
    expect(onDevice({ ...base, handle: new MemoryFolder() })).toBe(true);
    expect(onDevice({ ...base, drive: { drive: 'dropbox', id: 'd', name: 'D' } })).toBe(false);
    expect(onDevice({ ...base, repo: { host: 'gitlab.com', path: 'ada/work', branch: 'main' } })).toBe(false);
    expect(onDevice(base)).toBe(false);
  });
});
