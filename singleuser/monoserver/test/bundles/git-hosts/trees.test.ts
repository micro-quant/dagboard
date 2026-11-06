// What a host's listing of a repo reads as: its files, its folders and submodules, and its tags.

import { describe, expect, it } from 'vitest';
import { entriesOf, fileOf, tagsOf } from '../../../src/bundles/git-hosts/trees.ts';

const SHA = 'a'.repeat(40);

describe('fileOf', () => {
  it('keeps the size, SHA-1 and mode a host gives, and marks a symbolic link', () => {
    expect(fileOf({ path: 'a.py', type: 'blob', size: 3, mode: '100644', sha: SHA })).toEqual({ path: 'a.py', size: 3, sha: SHA, mode: '100644' });
    expect(fileOf({ path: 'link', type: 'blob', mode: '120000' })).toEqual({ path: 'link', mode: '120000', link: true });
    expect(fileOf({ path: 'empty', type: 'blob', size: 0 })).toEqual({ path: 'empty', size: 0 });
  });
});

describe('entriesOf', () => {
  it('lists the folders and submodules that have a mode and a SHA-1, and no file', () => {
    expect(entriesOf([
      { path: 'ada', type: 'tree', mode: '040000', sha: SHA },
      { path: 'sub', type: 'commit', mode: '160000', sha: SHA },
      { path: 'bare', type: 'tree' },
      { path: 'a.py', type: 'blob', mode: '100644', sha: SHA },
    ])).toEqual([{ path: 'ada', type: 'tree', mode: '040000', sha: SHA }, { path: 'sub', type: 'commit', mode: '160000', sha: SHA }]);
  });
});

describe('tagsOf', () => {
  it('keeps the tags that name a full commit, in the host\'s order', () => {
    expect(tagsOf([{ name: 'v2', commit: SHA }, { name: 'v1', commit: 'abc' }, { commit: SHA }, { name: 'v0' }, { name: 'v3', commit: SHA.toUpperCase() }]))
      .toEqual([{ name: 'v2', commit: SHA }]);
  });
});
