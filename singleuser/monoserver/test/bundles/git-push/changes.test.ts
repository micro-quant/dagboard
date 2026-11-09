// What a push of the workspace changes on a branch, and when it stops because the branch moved.

import { describe, expect, it } from 'vitest';
import { blobSha } from '../../../src/bundles/git-push/blobs.ts';
import { changesOf, movedSince } from '../../../src/bundles/git-push/changes.ts';
import type { Push } from '../../../src/bundles/git-push/push.ts';

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
const HEAD = 'b'.repeat(40);
const LAST = 'c'.repeat(40);

const pushOf = (files: Record<string, string>, more: Partial<Push> = {}): Push => ({
  files: new Map(Object.entries(files).map(([path, text]) => [path, encode(text)])),
  owned: (path) => path.startsWith('dagboards/'),
  message: 'Push',
  token: 'token',
  ...more,
});

describe('changesOf', () => {
  it('puts the files the branch lacks or has otherwise, in path order, and deletes only the owned files the workspace lacks', async () => {
    const blobs = new Map([
      ['README.md', await blobSha(encode('same'))],
      ['b.py', await blobSha(encode('old'))],
      ['dagboards/gone.dgb', 'd'.repeat(40)],
      ['LICENSE', 'e'.repeat(40)],
    ]);
    const { put, removed } = await changesOf(pushOf({ 'b.py': 'new', 'README.md': 'same', 'a.py': 'added' }), blobs);
    expect(put.map(([path]) => path)).toEqual(['a.py', 'b.py']);
    expect(removed).toEqual(['dagboards/gone.dgb']);
  });

  it('changes nothing on a branch that has the same files', async () => {
    const blobs = new Map([['a.py', await blobSha(encode('x'))]]);
    expect(await changesOf(pushOf({ 'a.py': 'x' }), blobs)).toEqual({ put: [], removed: [] });
  });
});

describe('movedSince', () => {
  const never = async (): Promise<string[]> => {
    throw new Error('not asked');
  };

  it('goes on top when asked to, or when the branch is still at the last push', async () => {
    expect(await movedSince(pushOf({}, { onTop: true, last: LAST }), new Map(), HEAD, never)).toBeUndefined();
    expect(await movedSince(pushOf({}, { last: HEAD }), new Map(), HEAD, never)).toBeUndefined();
  });

  it('stops, with no commits, for a branch holding a workspace this one never pushed', async () => {
    expect(await movedSince(pushOf({}), new Map([['.dagboard/lock.json', HEAD]]), HEAD, never)).toEqual([]);
    expect(await movedSince(pushOf({}), new Map([['a.py', HEAD]]), HEAD, never)).toBeUndefined();
  });

  it('stops with the commits since the last push for a branch that moved', async () => {
    const asked: string[] = [];
    const commits = await movedSince(pushOf({}, { last: LAST }), new Map(), HEAD, async (last) => {
      asked.push(last);
      return ['Theirs'];
    });
    expect(commits).toEqual(['Theirs']);
    expect(asked).toEqual([LAST]);
  });
});
