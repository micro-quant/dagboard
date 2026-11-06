// How an update reads its source again: a repo at the ref and commit the user trusted, a drive's
// folder by its id or the one picked in its place, and nothing at once for a folder or a .zip.
import type { BundleOrigin, SourceRead, Sources } from '@microquant/api-core';
import { describe, expect, it, vi } from 'vitest';

import { readAgain } from './update-step.ts';

const READ: SourceRead = {
  origin: { kind: 'folder', name: 'rates' },
  bundle: new Uint8Array(),
  skipped: [],
};

const GIT: BundleOrigin = {
  kind: 'git',
  repo: { host: 'github.com', path: 'acme/rates' },
  ref: 'main',
  commit: '0123456789abcdef0123456789abcdef01234567',
};

const DRIVE: BundleOrigin = {
  kind: 'drive',
  drive: 'google-drive',
  id: 'folder-1',
  name: 'rates',
};

const stubSources = (overrides: Partial<Sources> = {}) => {
  const readRepo = vi.fn<Sources['readRepo']>(async () => READ);
  const readDrive = vi.fn<NonNullable<Sources['readDrive']>>(async () => READ);
  return {
    sources: { readRepo, readDrive, ...overrides },
    readRepo,
    readDrive,
  };
};

describe('readAgain', () => {
  it('reads a repo at the ref it was trusted at, with the commits since its commit', async () => {
    const { sources, readRepo } = stubSources();
    await expect(readAgain(sources, GIT)).resolves.toBe(READ);
    expect(readRepo).toHaveBeenCalledWith(
      { host: 'github.com', path: 'acme/rates' },
      'main',
      '0123456789abcdef0123456789abcdef01234567'
    );
  });

  it("reads a drive's folder by its id, or the folder picked in its place", async () => {
    const { sources, readDrive } = stubSources();
    await readAgain(sources, DRIVE);
    expect(readDrive).toHaveBeenLastCalledWith('google-drive', 'folder-1');
    await readAgain(sources, DRIVE, 'folder-2');
    expect(readDrive).toHaveBeenLastCalledWith('google-drive', 'folder-2');
  });

  it("rejects a drive's folder where the app reads no drives", async () => {
    const { sources } = stubSources({ readDrive: undefined });
    await expect(readAgain(sources, DRIVE)).rejects.toThrow(
      "This app doesn't read sources from Google Drive"
    );
  });

  it('reads nothing at once for a folder or a .zip', async () => {
    const { sources, readRepo, readDrive } = stubSources();
    await expect(
      readAgain(sources, { kind: 'folder', name: 'rates' })
    ).resolves.toBeUndefined();
    await expect(
      readAgain(sources, { kind: 'file', name: 'rates.zip' })
    ).resolves.toBeUndefined();
    expect(readRepo).not.toHaveBeenCalled();
    expect(readDrive).not.toHaveBeenCalled();
  });
});
