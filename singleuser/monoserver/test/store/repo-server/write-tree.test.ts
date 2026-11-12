// The trees a commit builds on the head's: the SHA-1s git gives them, the objects a push sends,
// and the trees and blobs it keeps.

import { describe, expect, it } from 'vitest';
import type { GitTreeEntry } from '../../../src/sources/git-format.ts';
import type { PackObject } from '../../../src/sources/git-pack.ts';
import { emptyTree, writeTree, type Building } from '../../../src/store/repo/server/write-tree.ts';

const encode = (text: string) => new TextEncoder().encode(text);

const EMPTY = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const HELLO = 'ce013625030ba8dba906f756967f9e9ca394464a';
// git write-tree of `a` (hello) and `d/b` (x), and of `d` alone
const ROOT = 'ebdeed74f4ec8c2863f42fa14f68a93564d09e3f';
const FOLDER = '2b4c1d0c6f3c005f72eb2ecd2eb2a25edecf9a50';
// git mktree of `a` alone
const ONLY_A = '0976950c1fdbcb52435a433913017bf044b3a58f';

const building = (): Building => ({ trees: new Map(), blobs: new Map(), objects: [] });

describe('writeTree', () => {
  it('names a new tree and its folders as git does, and adds each new tree and blob to push', async () => {
    const built = building();
    const tree = await writeTree(undefined, new Map([['a', encode('hello\n')], ['d/b', encode('x\n')]]), built);

    expect(tree).toBe(ROOT);
    expect(built.objects.map(({ type }) => type)).toEqual(['blob', 'blob', 'tree', 'tree']);
    expect([...built.trees.keys()]).toEqual([FOLDER, ROOT]);
    expect(built.blobs.get(HELLO)).toEqual(encode('hello\n'));
  });

  it('builds on the head\'s tree, keeping the SHA-1s of what the changes don\'t reach and sending only what\'s new', async () => {
    const built = building();
    await writeTree(undefined, new Map([['a', encode('hello\n')], ['d/b', encode('x\n')]]), built);
    const kept: Building = { trees: new Map(built.trees), blobs: new Map(built.blobs), objects: [] };

    expect(await writeTree(ROOT, new Map([['d/b', null]]), kept)).toBe(ONLY_A);
    expect(kept.objects.map(({ type }) => type)).toEqual(['tree']);

    const again: Building = { trees: new Map(built.trees), blobs: new Map(built.blobs), objects: [] };
    expect(await writeTree(ROOT, new Map([['a', encode('hello\n')]]), again)).toBe(ROOT);
    expect(again.objects).toEqual([]);
  });

  it('keeps a file\'s executable mode, and replaces a folder that becomes a file', async () => {
    const trees = new Map<string, GitTreeEntry[]>([['r'.repeat(40), [
      { mode: '100755', name: 'run', sha: HELLO },
      { mode: '40000', name: 'd', sha: FOLDER },
    ]]]);
    const built: Building = { trees, blobs: new Map(), objects: [] };
    const tree = await writeTree('r'.repeat(40), new Map([['run', encode('x\n')], ['d', encode('x\n')]]), built);

    expect(built.trees.get(tree!)).toEqual([
      { mode: '100644', name: 'd', sha: '587be6b4c3f93f93c489c0111bba5596147a26cb' },
      { mode: '100755', name: 'run', sha: '587be6b4c3f93f93c489c0111bba5596147a26cb' },
    ]);
  });

  it('writes a file over a symbolic link or a submodule as a regular file', async () => {
    const trees = new Map<string, GitTreeEntry[]>([['r'.repeat(40), [
      { mode: '120000', name: 'link', sha: HELLO },
      { mode: '160000', name: 'module', sha: 'c'.repeat(40) },
    ]]]);
    const built: Building = { trees, blobs: new Map(), objects: [] };
    const tree = await writeTree('r'.repeat(40), new Map([['link', encode('x\n')], ['module', encode('x\n')]]), built);

    expect(built.trees.get(tree!)).toEqual([
      { mode: '100644', name: 'link', sha: '587be6b4c3f93f93c489c0111bba5596147a26cb' },
      { mode: '100644', name: 'module', sha: '587be6b4c3f93f93c489c0111bba5596147a26cb' },
    ]);
  });

  it('answers undefined once the changes leave nothing in the tree', async () => {
    const built = building();
    await writeTree(undefined, new Map([['a', encode('hello\n')]]), built);

    expect(await writeTree(ONLY_A, new Map([['a', null]]), built)).toBeUndefined();
  });
});

describe('emptyTree', () => {
  it('names the empty tree as git does, and adds it to push only once', async () => {
    const trees = new Map<string, GitTreeEntry[]>();
    const objects: PackObject[] = [];

    expect(await emptyTree(trees, objects)).toBe(EMPTY);
    expect(await emptyTree(trees, objects)).toBe(EMPTY);
    expect(objects).toEqual([{ type: 'tree', bytes: new Uint8Array() }]);
    expect(trees.get(EMPTY)).toEqual([]);
  });
});
