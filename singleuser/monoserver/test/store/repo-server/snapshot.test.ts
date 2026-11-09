// A commit's snapshot: the upload-pack request for it, the snapshot read from the objects of the
// pack a server sends, and its files as a source's tree and as a branch's head list them.

import { Code, RpcError } from '@microquant/contracts/rpc';
import { describe, expect, it } from 'vitest';
import { treeBytes, type GitTreeEntry } from '../../../src/sources/git-format.ts';
import type { PackObject } from '../../../src/sources/git-pack.ts';
import { fetchRequest, headFiles, readSnapshot, sourceEntries, type Snapshot } from '../../../src/store/repo/server/snapshot.ts';

const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const encode = (text: string) => new TextEncoder().encode(text);
// A pkt-line as git writes it: its length, with the 4 digits', in hex, then the line
const pkt = (line: string) => `${(line.length + 4).toString(16).padStart(4, '0')}${line}`;

const COMMIT = '1'.repeat(40);
const ROOT = '2'.repeat(40);
const FOLDER = '3'.repeat(40);
const HELLO = 'ce013625030ba8dba906f756967f9e9ca394464a';
const X = '587be6b4c3f93f93c489c0111bba5596147a26cb';
const MODULE = '4'.repeat(40);

describe('fetchRequest', () => {
  it('wants the commit with a depth of 1, and the capabilities the app asks for that the server has', () => {
    expect(decode(fetchRequest(COMMIT, new Set(['shallow', 'ofs-delta', 'no-progress', 'multi_ack'])))).toBe(
      `${pkt(`want ${COMMIT} ofs-delta no-progress agent=dagboard.ai\n`)}${pkt('deepen 1\n')}0000${pkt('done\n')}`,
    );
  });

  it('asks for no depth where the server can\'t shallow', () => {
    expect(decode(fetchRequest(COMMIT, new Set()))).toBe(`${pkt(`want ${COMMIT} agent=dagboard.ai\n`)}0000${pkt('done\n')}`);
  });
});

describe('readSnapshot', () => {
  const root: GitTreeEntry[] = [{ mode: '100644', name: 'a', sha: HELLO }];
  const commit = (text: string): PackObject => ({ type: 'commit', bytes: encode(text) });
  const objects = (made: PackObject) => new Map<string, PackObject>([
    [COMMIT, made],
    [ROOT, { type: 'tree', bytes: treeBytes(root) }],
    [HELLO, { type: 'blob', bytes: encode('hello\n') }],
  ]);

  it('reads the commit\'s tree and committer\'s time, and keeps the trees and blobs', () => {
    const snapshot = readSnapshot(objects(commit(`tree ${ROOT}\nauthor A <a@x> 1 +0000\ncommitter C <c@x> 1700000000 +0200\n\nm\n`)), COMMIT, 'repo');

    expect(snapshot).toEqual({ commit: COMMIT, tree: ROOT, time: 1700000000000, trees: new Map([[ROOT, root]]), blobs: new Map([[HELLO, encode('hello\n')]]) });
  });

  it('refuses a pack without the commit, a commit without a tree, and a pack without its tree, naming the repo', () => {
    const refusals: [Map<string, PackObject>, string][] = [
      [new Map(), `repo didn't send the commit ${COMMIT}`],
      [objects({ type: 'blob', bytes: encode('') }), `repo didn't send the commit ${COMMIT}`],
      [objects(commit('author A <a@x> 1 +0000\n\nm\n')), `repo sent a commit ${COMMIT} with no tree`],
      [objects(commit(`tree ${FOLDER}\n\nm\n`)), `repo didn't send the tree of ${COMMIT}`],
    ];
    for (const [pack, message] of refusals) {
      let error: unknown;
      try {
        readSnapshot(pack, COMMIT, 'repo');
      } catch (err) {
        error = err;
      }
      expect(error).toBeInstanceOf(RpcError);
      expect((error as RpcError).code).toBe(Code.UNAVAILABLE);
      expect((error as RpcError).message).toContain(message);
    }
  });
});

// A root with a file, an executable, a symbolic link, a submodule and a folder with a file whose blob isn't kept
const snapshot: Snapshot = {
  commit: COMMIT,
  tree: ROOT,
  time: 0,
  trees: new Map([
    [ROOT, [
      { mode: '100644', name: 'a', sha: HELLO },
      { mode: '100755', name: 'run', sha: HELLO },
      { mode: '120000', name: 'link', sha: X },
      { mode: '160000', name: 'lib', sha: MODULE },
      { mode: '40000', name: 'd', sha: FOLDER },
    ]],
    [FOLDER, [{ mode: '100644', name: 'b', sha: '5'.repeat(40) }]],
  ]),
  blobs: new Map([[HELLO, encode('hello\n')], [X, encode('a')]]),
};

describe('sourceEntries', () => {
  it('lists the folders, submodules and files, with symbolic links marked, and the bytes kept by path', () => {
    const { files, entries, bytes } = sourceEntries(snapshot);

    expect(files).toEqual([
      { path: 'a', sha: HELLO, mode: '100644', size: 6 },
      { path: 'run', sha: HELLO, mode: '100755', size: 6 },
      { path: 'link', sha: X, mode: '120000', size: 1, link: true },
      { path: 'd/b', sha: '5'.repeat(40), mode: '100644', size: 0 },
    ]);
    expect(entries).toEqual([
      { path: 'lib', type: 'commit', mode: '160000', sha: MODULE },
      { path: 'd', type: 'tree', mode: '40000', sha: FOLDER },
    ]);
    expect([...bytes.keys()]).toEqual(['a', 'run', 'link']);
  });
});

describe('headFiles', () => {
  it('lists the files by path with their SHA-1s and sizes, leaving out submodules', () => {
    expect(headFiles(snapshot)).toEqual(new Map([
      ['a', { sha: HELLO, size: 6 }],
      ['run', { sha: HELLO, size: 6 }],
      ['link', { sha: X, size: 1 }],
      ['d/b', { sha: '5'.repeat(40), size: 0 }],
    ]));
  });
});
