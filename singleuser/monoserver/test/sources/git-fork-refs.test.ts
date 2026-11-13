// A fork as a ref of the workspace's git: the copy of the user's commits written for its ref, and
// the commits, trees and blobs read back from it, checked by their SHA-1s.

import { Code } from '@microquant/contracts/rpc';
import { describe, expect, it } from 'vitest';
import { commitObject, treeBytes, type GitTreeEntry } from '../../src/sources/git-format.ts';
import { FORK_FILE, forkCopy, forkObjects, isForkName } from '../../src/sources/git-fork-refs.ts';
import { objectSha, type PackObject } from '../../src/sources/git-pack.ts';

const encode = (text: string) => new TextEncoder().encode(text);
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const REPO = 'github.com/acme/rates';
const SUBMODULE = 'c'.repeat(40);
// A blob whose bytes the workspace doesn't keep, such as a README the app doesn't read
const README = 'd'.repeat(40);

// Objects by SHA-1, as a bundle's pack of a fork carries them
class Objects extends Map<string, PackObject> {
  async put(object: PackObject): Promise<string> {
    const sha = await objectSha(object);
    this.set(sha, object);
    return sha;
  }

  async blob(text: string): Promise<string> {
    return this.put({ type: 'blob', bytes: encode(text) });
  }

  async tree(entries: GitTreeEntry[]): Promise<string> {
    return this.put({ type: 'tree', bytes: treeBytes(entries) });
  }
}

// The repo's commit, whose tree has a package, an empty folder, a submodule and a README whose blob
// isn't kept, and the user's two commits on it, each changing the brick
async function fork() {
  const objects = new Objects();
  const empty = await objects.tree([]);
  const tree = async (code: string) => objects.tree([
    { mode: '100644', name: 'README.md', sha: README },
    { mode: '40000', name: 'empty', sha: empty },
    { mode: '160000', name: 'other', sha: SUBMODULE },
    { mode: '100644', name: 'pyproject.toml', sha: await objects.blob('[project]\nname = "rates"\n') },
    { mode: '40000', name: 'rates', sha: await objects.tree([{ mode: '100644', name: 'convert.py', sha: await objects.blob(code) }]) },
  ]);
  const base = { commit: 'a'.repeat(40), tree: await tree('def handle(x):\n    return x\n') };
  const first = await objects.put(commitObject(await tree('def handle(x):\n    return 2 * x\n'), { parent: base.commit, message: 'Twice', time: '2026-10-21T16:00:00.000Z' }));
  const second = await objects.put(commitObject(await tree('def handle(x):\n    return 3 * x\n'), { parent: first, message: 'Three times', time: '2026-10-21T17:00:00.000Z' }));
  return { objects, base, first, second };
}

describe('a fork as a ref', () => {
  it("copies the user's commits on one of the repo's commit's tree, with the blobs the workspace keeps and each commit's whole tree listed", async () => {
    const { objects, base, first, second } = await fork();
    const copy = await forkCopy(objects, { repo: REPO, commit: second, base });
    const tip = copy.objects.get(copy.tip)!;
    expect(decode(tip.bytes)).toMatch(/^tree [0-9a-f]{40}\nparent [0-9a-f]{40}\nauthor dagboard\.ai <noreply@dagboard\.ai> \d+ \+0000\ncommitter .*\n\nThree times\n$/);
    // The README's blob isn't there, and nothing of a submodule's commit
    expect(copy.objects.has(README)).toBe(false);
    expect(copy.objects.has(SUBMODULE)).toBe(false);
    const files = [...copy.objects.values()].filter(({ type }) => type === 'blob').map(({ bytes }) => decode(bytes));
    const listed = files.filter((text) => text.startsWith('{')).map((text) => JSON.parse(text) as { commit: string; tree: string[][] });
    expect(listed.map(({ commit }) => commit).sort()).toEqual([base.commit, first, second].sort());
    expect(listed[0]!.tree.map(([path, mode]) => [path, mode])).toEqual([
      ['README.md', '100644'], ['empty', '40000'], ['other', '160000'], ['pyproject.toml', '100644'], ['rates/convert.py', '100644'],
    ]);
    // The same fork makes the same copy
    expect((await forkCopy(objects, { repo: REPO, commit: second, base })).tip).toBe(copy.tip);
  });

  it("reads back the user's commits, by their SHA-1s, and every tree of them and of the repo's commit", async () => {
    const { objects, base, first, second } = await fork();
    const copy = await forkCopy(objects, { repo: REPO, commit: second, base });
    const read = await forkObjects(copy.objects, copy.tip, 'the ref');
    // What the workspace kept of the fork comes back, and nothing of the copy's own
    expect([...read.keys()].sort()).toEqual([...objects.keys()].sort());
    for (const [sha, object] of read) {
      expect(await objectSha(object)).toBe(sha);
    }
    expect(read.get(first)).toEqual(objects.get(first));
  });

  it("refuses a copy whose listed tree isn't its commit's", async () => {
    const { objects, base, second } = await fork();
    const copy = await forkCopy(objects, { repo: REPO, commit: second, base });
    // The tip's own file, with a file of its tree listed with another SHA-1
    const changed = new Map(copy.objects);
    for (const [sha, object] of copy.objects) {
      const text = object.type === 'blob' ? decode(object.bytes) : '';
      if (text.includes(`"commit": "${second}"`)) {
        changed.set(sha, { type: 'blob', bytes: encode(text.replace(README, 'e'.repeat(40))) });
      }
    }
    await expect(forkObjects(changed, copy.tip, 'the ref')).rejects.toMatchObject({
      code: Code.INVALID_ARGUMENT, message: expect.stringContaining(`the ref isn't a fork the app wrote: its copy of ${second} isn't that commit`),
    });
    await expect(forkObjects(copy.objects, base.commit, 'the ref')).rejects.toMatchObject({ code: Code.INVALID_ARGUMENT });
  });

  it("refuses a fork it can't copy: a commit not kept, the repo's own, or a tree that has the copy's file", async () => {
    const { objects, base } = await fork();
    await expect(forkCopy(objects, { repo: REPO, commit: 'f'.repeat(40), base })).rejects.toMatchObject({ code: Code.INVALID_ARGUMENT });
    await expect(forkCopy(objects, { repo: REPO, commit: base.commit, base })).rejects.toMatchObject({ code: Code.INVALID_ARGUMENT });
    const own = new Objects();
    const tree = await own.tree([{ mode: '100644', name: FORK_FILE, sha: await own.blob('{}') }]);
    const commit = await own.put(commitObject(tree, { parent: base.commit, message: 'Mine', time: '2026-10-21T16:00:00.000Z' }));
    await expect(forkCopy(own, { repo: REPO, commit, base: { commit: base.commit, tree } })).rejects.toMatchObject({
      message: expect.stringContaining(`its tree has a file ${FORK_FILE} of its own`),
    });
  });

  it("names a ref by a local branch's name that git takes", () => {
    expect(['rates-pricing', 'отчёт-анализ', 'v1.2_x'].filter(isForkName)).toEqual(['rates-pricing', 'отчёт-анализ', 'v1.2_x']);
    expect(['', '.hidden', 'a..b', 'a/b', 'a b', 'x.lock', 'a~1'].filter(isForkName)).toEqual([]);
  });
});
