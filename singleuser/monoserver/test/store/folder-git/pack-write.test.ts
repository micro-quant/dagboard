// A pack and its index as the app writes them for a repo of packs alone: git's own command line
// checks and reads them, the repo's reader finds each object in them, and the same objects make the
// same pack, whatever their order.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { objectSha, type PackObject } from '../../../src/sources/git-pack.ts';
import { Pack } from '../../../src/store/folder/git/pack.ts';
import { writePackFiles } from '../../../src/store/folder/git/pack-write.ts';
import { git } from '../../sharing/git.ts';
import { treeBytes } from './repo.ts';

const bytes = (text: string) => new TextEncoder().encode(text);
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));

// A blob, one larger than a byte of size holds, a tree of both and a commit of the tree
async function objects(): Promise<PackObject[]> {
  const small: PackObject = { type: 'blob', bytes: bytes('hello, world\n') };
  const large: PackObject = { type: 'blob', bytes: bytes('x = 1\n'.repeat(5000)) };
  const tree: PackObject = { type: 'tree', bytes: treeBytes([['100644', 'a.txt', await objectSha(small)], ['100644', 'b.py', await objectSha(large)]]) };
  const commit: PackObject = {
    type: 'commit',
    bytes: bytes(`tree ${await objectSha(tree)}\nauthor A <a@example.com> 1700000000 +0000\ncommitter A <a@example.com> 1700000000 +0000\n\nFirst\n`),
  };
  return [small, large, tree, commit];
}

describe('a pack the app writes', () => {
  it('is a pack and index that git checks, and reads each object of', async () => {
    const all = await objects();
    const { name, pack, index } = await writePackFiles(all);
    expect(name).toMatch(/^pack-[0-9a-f]{40}$/);
    const repo = mkdtempSync(join(tmpdir(), 'mq-pack-'));
    roots.push(repo);
    git(repo, 'init', '--quiet', '--bare');
    writeFileSync(join(repo, 'objects', 'pack', `${name}.pack`), pack);
    writeFileSync(join(repo, 'objects', 'pack', `${name}.idx`), index);

    const verified = git(repo, 'verify-pack', '-v', join(repo, 'objects', 'pack', `${name}.idx`));
    for (const object of all) {
      expect(verified).toContain(await objectSha(object));
    }
    // git's own index of the pack is the app's, byte for byte
    git(repo, 'index-pack', '-o', join(repo, 'git.idx'), join(repo, 'objects', 'pack', `${name}.pack`));
    expect(new Uint8Array(readFileSync(join(repo, 'git.idx')))).toEqual(index);
    const commit = await objectSha(all[3]!);
    expect(git(repo, 'show', `${commit}:a.txt`)).toBe('hello, world\n');
    git(repo, 'update-ref', 'refs/heads/main', commit);
    git(repo, 'fsck', '--strict');
  });

  it("is read by the repo's reader, and the same objects in another order make the same pack", async () => {
    const all = await objects();
    const files = await writePackFiles(all);
    expect(await writePackFiles([...all].reverse())).toEqual(files);
    const pack = new Pack(files.index, new Blob([files.pack]));
    const ids = await Promise.all(all.map(objectSha));
    expect(pack.ids()).toEqual([...ids].sort());
    for (const [i, object] of all.entries()) {
      const read = await pack.read(pack.offsetOf(ids[i]!)!, () => Promise.reject(new Error('no delta')));
      expect(read).toEqual({ type: object.type, bytes: object.bytes });
    }
  });
});
