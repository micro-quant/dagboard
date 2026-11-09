// What a commit's bytes say: its tree, and its parents, from its header alone.

import { describe, expect, it } from 'vitest';
import { parentsOf, treeOf, type GitObject } from '../../../src/store/folder/git/format.ts';

const commit = (text: string): GitObject => ({ type: 'commit', bytes: new TextEncoder().encode(text) });
const a = 'a'.repeat(40);
const b = 'b'.repeat(40);
const t = 'c'.repeat(40);

describe("the folder's git commits", () => {
  it("reads a commit's tree", () => {
    expect(treeOf(commit(`tree ${t}\nparent ${a}\nauthor A <a@x> 0 +0000\n\nmessage\n`))).toBe(t);
    expect(() => treeOf(commit(`parent ${a}\n\nno tree\n`))).toThrow('a commit in the repo has no tree');
  });

  it("reads a commit's parents: none for a root commit, two for a merge", () => {
    expect(parentsOf(commit(`tree ${t}\nauthor A <a@x> 0 +0000\n\nroot\n`))).toEqual([]);
    expect(parentsOf(commit(`tree ${t}\nparent ${a}\nparent ${b}\nauthor A <a@x> 0 +0000\n\nmerge\n`))).toEqual([a, b]);
  });

  it('reads parents from the header only, not the message', () => {
    expect(parentsOf(commit(`tree ${t}\nparent ${a}\n\nparent ${b}\n`))).toEqual([a]);
  });
});
