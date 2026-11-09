// The repo's objects on their own, over a `.git` folder in memory: loose objects, a tag followed to
// what it tags, a tree's entries, and what it does without packs or objects.

import { describe, expect, it } from 'vitest';
import type { GitObject } from '../../../src/store/folder/git/format.ts';
import { GitObjectReader, MissingObject } from '../../../src/store/folder/git/objects.ts';
import { GitFolder, id, treeBytes } from './repo.ts';

class Probe extends GitObjectReader {
  get = (name: string, type: GitObject['type']) => this.object(name, type);
  entries = (name: string) => this.tree(name);
  file = (path: string) => this.text(path);
}

const text = (data: Uint8Array) => new TextDecoder().decode(data);

describe("the folder's git objects", () => {
  it('reads a loose object of the type asked for, and refuses another type', async () => {
    const git = await new GitFolder().object(id('b'), 'blob', 'hello\n');
    const probe = new Probe(git.dir);
    expect(text((await probe.get(id('b'), 'blob')).bytes)).toBe('hello\n');
    await expect(probe.get(id('b'), 'commit')).rejects.toThrow(`${id('b')} is a blob, not a commit`);
  });

  it('follows a tag, and a tag of a tag, to the object it tags, unless a tag is asked for', async () => {
    const git = await new GitFolder().object(id('c'), 'commit', `tree ${id('e')}\n\nc\n`);
    await git.object(id('1'), 'tag', `object ${id('c')}\ntype commit\ntag v1\n\none\n`);
    await git.object(id('2'), 'tag', `object ${id('1')}\ntype tag\ntag v2\n\ntwo\n`);
    const probe = new Probe(git.dir);
    expect((await probe.get(id('2'), 'commit')).type).toBe('commit');
    expect(text((await probe.get(id('2'), 'tag')).bytes)).toContain('tag v2');
  });

  it('stops following tags after five', async () => {
    const git = await new GitFolder().object(id('c'), 'commit', `tree ${id('e')}\n\nc\n`);
    let target = id('c');
    for (const n of ['1', '2', '3', '4', '5', '6']) {
      await git.object(id(n), 'tag', `object ${target}\ntype tag\ntag t${n}\n\n`);
      target = id(n);
    }
    const probe = new Probe(git.dir);
    expect((await probe.get(id('5'), 'commit')).type).toBe('commit');
    await expect(probe.get(id('6'), 'commit')).rejects.toThrow(`${id('6')} is a tag, not a commit`);
  });

  it("reads a tree's entries by name, and refuses one cut short", async () => {
    const git = await new GitFolder().object(id('e'), 'tree', treeBytes([['100644', 'a b.txt', id('b')], ['40000', 'sub', id('d')], ['160000', 'mod', id('f')]]));
    await git.object(id('d'), 'tree', treeBytes([['100644', 'x', id('b')]]).subarray(0, 20));
    const probe = new Probe(git.dir);
    expect(await probe.entries(id('e'))).toEqual(new Map([
      ['a b.txt', { mode: '100644', id: id('b') }],
      ['sub', { mode: '40000', id: id('d') }],
      ['mod', { mode: '160000', id: id('f') }],
    ]));
    await expect(probe.entries(id('d'))).rejects.toThrow(`the tree ${id('d')} can't be read`);
  });

  it('reads no object it lacks, with or without a pack folder, and skips an index without its pack', async () => {
    const bare = new Probe(new GitFolder().dir);
    await expect(bare.get(id('a'), 'blob')).rejects.toBeInstanceOf(MissingObject);

    const lone = await new GitFolder().write(`objects/pack/pack-${id('9')}.idx`, new Uint8Array(8));
    await expect(new Probe(lone.dir).get(id('a'), 'blob')).rejects.toThrow(`the repo has no object ${id('a')}`);

    // objects/pack as a file
    const odd = await new GitFolder().write('objects/pack', 'x');
    await expect(new Probe(odd.dir).get(id('a'), 'blob')).rejects.toBeInstanceOf(MissingObject);
  });

  it("reads the `.git` folder's files as text, and none where there's no file", async () => {
    const git = await new GitFolder().write('HEAD', 'ref: refs/heads/main\n');
    const probe = new Probe(git.dir);
    expect(await probe.file('HEAD')).toBe('ref: refs/heads/main\n');
    expect(await probe.file('refs/heads/main')).toBeUndefined();
  });
});
