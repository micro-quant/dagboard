// The git reader, on repos the git command line makes, as a user's git leaves the folder
// their workspace is kept in: loose objects and refs, and once git gc packs them, packed refs and
// packs whose objects are deltas of others, by offset and by id.

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { blobSha } from '../../src/bundles/git-push/blobs.ts';
import { openRepo, type GitRepo } from '../../src/store/folder/git.ts';
import { diskFolder } from '../sharing/disk-folder.ts';
import { commitAll, git } from '../sharing/git.ts';

let root: string;
let tree: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'mq-git-'));
  tree = join(root, 'tree');
  mkdirSync(tree);
  git(tree, 'init', '--quiet');
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const write = (path: string, text: string) => {
  mkdirSync(join(tree, path, '..'), { recursive: true });
  writeFileSync(join(tree, path), text);
};

// A file of many lines, so that git packs its versions as deltas of each other
const lines = (changed: number) => Array.from({ length: 400 }, (_, i) => `line ${i}${i === changed ? ' changed' : ''}\n`).join('');

async function repo(): Promise<GitRepo> {
  const found = await openRepo(diskFolder(tree));
  expect(found).toBeDefined();
  return found!;
}

const rev = (spec: string) => git(tree, 'rev-parse', spec).trim();

// What git has of each file under `dir` at `commit`, by path
function lsTree(commit: string, dir: string): Map<string, string> {
  const out = git(tree, 'ls-tree', '-r', commit, '--', `${dir}/`);
  return new Map(out.split('\n').filter(Boolean).map((line) => {
    const [meta, path] = line.split('\t');
    return [path!, meta!.split(' ')[2]!];
  }));
}

// Three commits of a workspace's files, each changing a line of the brick
function history(): string[] {
  const commits: string[] = [];
  for (const changed of [0, 1, 2]) {
    write('workspace/prices.py', lines(changed));
    write('workspace/txt/upper.py', `# ${changed}\n`);
    write('dagboards/Prices.dgb', `{"version": ${changed}}\n`);
    commitAll(tree, `Version ${changed}`);
    commits.push(rev('HEAD'));
  }
  return commits;
}

describe('the git reader', () => {
  it("names a blob as git does", async () => {
    write('a.txt', 'hello\n');
    const bytes = readFileSync(join(tree, 'a.txt'));
    expect(await blobSha(new Uint8Array(bytes))).toBe(git(tree, 'hash-object', 'a.txt').trim());
    expect(await blobSha(new Uint8Array())).toBe('e69de29bb2d1d6434b8b29ae775ad8c2e48c5391');
  });

  it('reads a repo before its first commit as its branch alone', async () => {
    expect(await (await repo()).state()).toEqual({ branch: 'main' });
  });

  it("reads no repo in a folder that has none, nor in a linked worktree, whose .git is a file", async () => {
    const plain = join(root, 'plain');
    mkdirSync(plain);
    expect(await openRepo(diskFolder(plain))).toBeUndefined();

    history();
    const linked = join(root, 'linked');
    git(tree, 'worktree', 'add', '--quiet', linked);
    expect(await openRepo(diskFolder(linked))).toBeUndefined();
  });

  it("reads the branch, its commit and its files from loose objects", async () => {
    const commits = history();
    const reader = await repo();

    expect(await reader.state()).toEqual({ branch: 'main', head: commits[2] });
    expect(await reader.blobAt(commits[2]!, 'workspace/prices.py')).toBe(rev(`${commits[2]}:workspace/prices.py`));
    expect(await reader.blobAt(commits[0]!, 'dagboards/Prices.dgb')).toBe(rev(`${commits[0]}:dagboards/Prices.dgb`));
    expect(await reader.blobAt(commits[2]!, 'dagboards/Rates.dgb')).toBeUndefined();
    // A folder isn't a file, and a file has no files under it
    expect(await reader.blobAt(commits[2]!, 'workspace/txt')).toBeUndefined();
    expect(await reader.blobAt(commits[2]!, 'workspace/prices.py/x')).toBeUndefined();
    expect(await reader.filesAt(commits[2]!, 'workspace')).toEqual(lsTree(commits[2]!, 'workspace'));
    expect(await reader.filesAt(commits[2]!, 'nowhere')).toEqual(new Map());
    expect(await reader.reaches(commits[2]!, commits[0]!)).toBe(true);
    expect(await reader.reaches(commits[0]!, commits[2]!)).toBe(false);
  });

  it("reads the remote the branch pushes to, and the commit it has of it, which an unpushed commit leaves behind", async () => {
    const origin = join(root, 'origin.git');
    git(root, 'init', '--quiet', '--bare', origin);
    const commits = history();
    git(tree, 'remote', 'add', 'origin', 'git@github.com:ada/dagboards.git');
    git(tree, 'config', 'remote.origin.pushurl', origin);
    git(tree, 'push', '--quiet', '-u', 'origin', 'main');

    expect(await (await repo()).state()).toEqual({
      branch: 'main', head: commits[2], remote: { name: 'origin', url: 'git@github.com:ada/dagboards.git' }, pushed: commits[2], upstream: true,
    });

    write('dagboards/Prices.dgb', '{"version": 3}\n');
    commitAll(tree, 'Version 3');
    const reader = await repo();
    const state = await reader.state();
    expect(state).toMatchObject({ head: rev('HEAD'), pushed: commits[2] });
    expect(await reader.reaches(state.pushed!, state.head!)).toBe(false);
    expect(await reader.reaches(state.head!, state.pushed!)).toBe(true);
  });

  it('follows the remote and the merge the config gives the branch', async () => {
    history();
    git(tree, 'remote', 'add', 'upstream', 'https://gitlab.com/team/sub/dagboards');
    git(tree, 'update-ref', 'refs/remotes/upstream/trunk', 'HEAD~1');
    git(tree, 'config', 'branch.main.remote', 'upstream');
    git(tree, 'config', 'branch.main.merge', 'refs/heads/trunk');

    expect(await (await repo()).state()).toMatchObject({
      remote: { name: 'upstream', url: 'https://gitlab.com/team/sub/dagboards' }, pushed: rev('HEAD~1'),
    });
  });

  it('reads a detached HEAD as its commit alone', async () => {
    const commits = history();
    git(tree, 'checkout', '--quiet', '--detach', commits[1]!);
    expect(await (await repo()).state()).toEqual({ head: commits[1] });
  });

  it("reads packed refs and packs, whose objects are deltas by offset, once git gc packs them", async () => {
    const origin = join(root, 'origin.git');
    git(root, 'init', '--quiet', '--bare', origin);
    const commits = history();
    git(tree, 'remote', 'add', 'origin', origin);
    git(tree, 'push', '--quiet', '-u', 'origin', 'main');
    git(tree, 'gc', '--quiet', '--aggressive', '--prune=now');
    expect(readFileSync(join(tree, '.git/packed-refs'), 'utf8')).toContain('refs/remotes/origin/main');
    expect(git(tree, 'count-objects', '-v')).toMatch(/^count: 0$/m);
    expect(packedTypes()).toContain(OFS_DELTA);

    const reader = await repo();
    expect(await reader.state()).toEqual({ branch: 'main', head: commits[2], remote: { name: 'origin', url: origin }, pushed: commits[2], upstream: true });
    for (const commit of commits) {
      expect(await reader.filesAt(commit, 'workspace')).toEqual(lsTree(commit, 'workspace'));
      expect(await reader.blobAt(commit, 'dagboards/Prices.dgb')).toBe(rev(`${commit}:dagboards/Prices.dgb`));
    }
    expect(await reader.reaches(commits[2]!, commits[0]!)).toBe(true);
  });

  it('reads packs whose deltas name their base by id', async () => {
    const commits = history();
    git(tree, '-c', 'repack.useDeltaBaseOffset=false', 'repack', '--quiet', '-a', '-d', '-f', '--depth=50', '--window=50');
    git(tree, 'prune-packed');
    expect(packedTypes()).toContain(REF_DELTA);
    expect(packedTypes()).not.toContain(OFS_DELTA);

    const reader = await repo();
    for (const commit of commits) {
      expect(await reader.filesAt(commit, 'workspace')).toEqual(lsTree(commit, 'workspace'));
    }
  });

  it('ends a line of history where a shallow clone has no more of it', async () => {
    history();
    const clone = join(root, 'clone');
    git(root, 'clone', '--quiet', '--depth=1', `file://${tree}`, clone);
    const reader = (await openRepo(diskFolder(clone)))!;
    const { head } = await reader.state();
    expect(head).toBe(rev('HEAD'));
    expect(await reader.reaches(head!, rev('HEAD~2'))).toBe(false);
  });
});

// The types of the objects in the repo's packs, as each entry's first byte has it
const OFS_DELTA = 6;
const REF_DELTA = 7;
function packedTypes(): number[] {
  const dir = join(tree, '.git/objects/pack');
  return readdirSync(dir).filter((name) => name.endsWith('.idx')).flatMap((name) => {
    const index = readFileSync(join(dir, name));
    const pack = readFileSync(join(dir, name.replace(/\.idx$/, '.pack')));
    const count = index.readUInt32BE(8 + 255 * 4);
    const offsets = 8 + 256 * 4 + count * 24;
    return Array.from({ length: count }, (_, i) => (pack[index.readUInt32BE(offsets + i * 4)]! >> 4) & 7);
  });
}
