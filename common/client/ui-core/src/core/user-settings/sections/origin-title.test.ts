// How Storage's Imported from names the place each source came from.
import { describe, expect, it } from 'vitest';

import { originTitle } from './origin-title.ts';

describe('originTitle', () => {
  it('names a repo by its host and path, at its ref and short commit', () => {
    expect(
      originTitle({
        kind: 'git',
        repo: { host: 'github.com', path: 'acme/rates' },
        ref: 'main',
        commit: '0123456789abcdef0123456789abcdef01234567',
      })
    ).toBe('The repo github.com/acme/rates at main, commit 0123456');
  });

  it('names a folder, and a folder in a cloud drive with the drive', () => {
    expect(originTitle({ kind: 'folder', name: 'rates' })).toBe(
      'The folder rates'
    );
    expect(
      originTitle({
        kind: 'drive',
        drive: 'google-drive',
        id: 'f1',
        name: 'rates',
      })
    ).toBe('The folder rates in Google Drive');
  });

  it('names a .zip by its file name', () => {
    expect(originTitle({ kind: 'file', name: 'rates.zip' })).toBe('rates.zip');
  });
});
