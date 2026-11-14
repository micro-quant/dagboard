// The repo's refs on their own, over a `.git` folder in memory: HEAD on a branch, detached or
// naming neither, refs loose, packed or symbolic, those under a prefix, and the remote and upstream
// the config gives.

import { describe, expect, it } from 'vitest';
import { GitRefReader } from '../../../src/store/folder/git/refs.ts';
import { GitFolder, id } from './repo.ts';

class Probe extends GitRefReader {}

const state = async (git: GitFolder) => new Probe(git.dir).state();

describe("the folder's git refs", () => {
  it('reads nothing without HEAD, or with a HEAD that names neither a branch nor a commit', async () => {
    expect(await state(new GitFolder())).toEqual({});
    expect(await state(await new GitFolder().write('HEAD', 'ref: refs/tags/v1\n'))).toEqual({});
    expect(await state(await new GitFolder().write('HEAD', 'garbage\n'))).toEqual({});
  });

  it('reads a detached HEAD as its commit alone, whatever the config says', async () => {
    const git = await new GitFolder().write('HEAD', `${id('a')}\n`);
    await git.write('config', '[remote "origin"]\n\turl = u\n');
    expect(await state(git)).toEqual({ head: id('a') });
  });

  it('reads a branch before its first commit, and its commit, loose or packed', async () => {
    const git = await new GitFolder().write('HEAD', 'ref: refs/heads/main\n');
    expect(await state(git)).toEqual({ branch: 'main' });
    await git.write('packed-refs', `# pack-refs with: peeled fully-peeled sorted\n${id('b')} refs/heads/main\n^${id('c')}\n`);
    expect(await state(git)).toEqual({ branch: 'main', head: id('b') });
    // A loose ref wins over a packed one
    await git.write('refs/heads/main', `${id('a')}\n`);
    expect(await state(git)).toEqual({ branch: 'main', head: id('a') });
  });

  it('follows symbolic refs, up to five of them', async () => {
    const git = await new GitFolder().write('HEAD', 'ref: refs/heads/r0\n');
    for (let n = 0; n < 5; n++) {
      await git.write(`refs/heads/r${n}`, `ref: refs/heads/r${n + 1}\n`);
    }
    await git.write('refs/heads/r5', `${id('a')}\n`);
    expect(await state(git)).toEqual({ branch: 'r0', head: id('a') });

    await git.write('HEAD', 'ref: refs/heads/s0\n');
    for (let n = 0; n < 6; n++) {
      await git.write(`refs/heads/s${n}`, `ref: refs/heads/s${n + 1}\n`);
    }
    await git.write('refs/heads/s6', `${id('a')}\n`);
    expect(await state(git)).toEqual({ branch: 's0' });
  });

  it("reads origin, when the config names no upstream, and the commit it has of the branch", async () => {
    const git = await new GitFolder().write('HEAD', 'ref: refs/heads/main\n');
    await git.write('refs/heads/main', `${id('a')}\n`);
    await git.write('config', '[remote "origin"]\n\turl = https://example.com/r.git\n');
    expect(await state(git)).toEqual({ branch: 'main', head: id('a'), remote: { name: 'origin', url: 'https://example.com/r.git' } });
    await git.write('packed-refs', `${id('b')} refs/remotes/origin/main\n`);
    expect(await state(git)).toMatchObject({ pushed: id('b') });
    expect(await state(git)).not.toHaveProperty('upstream');
  });

  it("follows the branch's upstream: its remote and the branch it merges", async () => {
    const git = await new GitFolder().write('HEAD', 'ref: refs/heads/feat/x\n');
    await git.write('refs/heads/feat/x', `${id('a')}\n`);
    await git.write('refs/remotes/up/trunk', `${id('c')}\n`);
    await git.write('config', [
      '[remote "origin"]', '\turl = o', '[remote "up"]', '\turl = u', '[branch "feat/x"]', '\tremote = up', '\tmerge = refs/heads/trunk',
    ].join('\n'));
    expect(await state(git)).toEqual({ branch: 'feat/x', head: id('a'), remote: { name: 'up', url: 'u' }, pushed: id('c'), upstream: true });
  });

  it('reads no remote whose URL the config lacks, and no commit for a merge that is not a branch', async () => {
    const git = await new GitFolder().write('HEAD', 'ref: refs/heads/main\n');
    await git.write('config', '[branch "main"]\n\tremote = ghost\n\tmerge = refs/heads/main\n');
    expect(await state(git)).toEqual({ branch: 'main', upstream: true });

    await git.write('config', '[remote "origin"]\n\turl = o\n[branch "main"]\n\tmerge = refs/tags/v1\n');
    await git.write('refs/remotes/origin/main', `${id('b')}\n`);
    expect(await state(git)).toEqual({ branch: 'main', remote: { name: 'origin', url: 'o' } });
  });

  it('lists the refs under a prefix, loose and packed, a loose ref first, and none of a prefix it has no ref under', async () => {
    const git = await new GitFolder().write('HEAD', 'ref: refs/heads/main\n');
    expect(await new Probe(git.dir).refsUnder('refs/dagboard/forks/main/')).toEqual(new Map());
    await git.write('packed-refs', [
      '# pack-refs with: peeled fully-peeled sorted', `${id('a')} refs/dagboard/forks/main/one`, `${id('b')} refs/dagboard/forks/main/two`,
      `${id('c')} refs/dagboard/forks/other/three`, `${id('d')} refs/heads/main`, '',
    ].join('\n'));
    await git.write('refs/dagboard/forks/main/two', `${id('e')}\n`);
    await git.write('refs/dagboard/forks/main/deep/four', `${id('f')}\n`);
    // A lock git holds while it writes a ref, and a symbolic ref, aren't refs of a commit
    await git.write('refs/dagboard/forks/main/five.lock', `${id('a')}\n`);
    await git.write('refs/dagboard/forks/main/six', 'ref: refs/heads/main\n');
    expect(await new Probe(git.dir).refsUnder('refs/dagboard/forks/main/')).toEqual(new Map([
      ['one', id('a')], ['two', id('e')], ['deep/four', id('f')],
    ]));
  });
});
