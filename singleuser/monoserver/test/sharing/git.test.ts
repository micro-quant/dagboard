// Sharing bricks and dagboards through a shared git repo. Each user keeps their workspace in a
// folder that is a working tree of the same repo, in format 2, the workspace as a
// dagboard repo, and commits, pushes and pulls with their own git, through a bare repo that
// stands in for the remote, such as GitHub's:
// - a workspace pushed and cloned computes in the other user's app with the code its author saved,
//   and git has a dagboard's last results only when they're kept with it;
// - changes go both ways by commit, a .py edited in the clone too, and a sync with nothing to do
//   leaves the working tree clean;
// - edits of different dagboards merge, and so do two users' new dagboards;
// - edits of different inputs of one dagboard merge into a .dgb that both workspaces read;
// - a dagboard or a brick both changed keeps git's conflict markers, and the workspace its own
//   version, until the user resolves it.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { JsonObject } from '@bufbuild/protobuf';
import { defaultLibraryBrickIds, readDgb } from '@microquant/contracts/dgb';
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import { releasedSamples } from '@microquant/pyodide-host/library';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { diskFolder } from './disk-folder.ts';
import { changes, commitAll, git, tryGit } from './git.ts';
import { dagboardOf, DOUBLE, SQUARE, TRIPLE, User } from './users.ts';

let root: string;
let origin: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'mq-sharing-'));
  origin = join(root, 'origin.git');
  git(root, 'init', '--quiet', '--bare', origin);
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

// A new repo at `name`, whose main branch is pushed to the remote once it has a commit
function newRepo(name: string): string {
  const tree = join(root, name);
  mkdirSync(tree);
  git(tree, 'init', '--quiet');
  git(tree, 'remote', 'add', 'origin', origin);
  return tree;
}

// A clone of the remote at `name`
function clone(name: string): string {
  const tree = join(root, name);
  git(root, 'clone', '--quiet', origin, tree);
  return tree;
}

// Ana keeps her workspace, with what `prepare` saves in it, in a new repo, commits it and pushes it;
// Ben clones it and keeps his own workspace, which is empty, there
async function shared(prepare: (ana: User) => Promise<void>): Promise<{ ana: User; ben: User; anas: string; bens: string }> {
  const ana = new User('Ana');
  await prepare(ana);
  const anas = newRepo('ana');
  await ana.keepIn(diskFolder(anas));
  commitAll(anas, "Ana's workspace");
  git(anas, 'push', '--quiet', '--set-upstream', 'origin', 'main');

  const bens = clone('ben');
  const ben = new User('Ben');
  await ben.keepIn(diskFolder(bens));
  return { ana, ben, anas, bens };
}

// Ana's workspace has the Doubling dagboard, its brick and its snapshot
const cloned = () =>
  shared(async (ana) => {
    await ana.saveBrick('double', DOUBLE);
    await ana.saveDagboard('Doubling', dagboardOf('double', 21));
    await ana.computeAndSave('Doubling');
  });

// Saves, syncs and commits what `change` does in a user's workspace
async function committed(user: User, tree: string, message: string, change: () => Promise<void>): Promise<void> {
  await change();
  await user.sync();
  commitAll(tree, message);
}

// What git's conflict markers hold in a file, as [ours, theirs] for each conflict, trimmed
const conflictsIn = (path: string): string[][] =>
  [...readFileSync(path, 'utf8').matchAll(/^<<<<<<< .*\n([^]*?)=======\n([^]*?)>>>>>>> .*$/gm)].map(([, ours, theirs]) => [ours.trim(), theirs.trim()]);

describe('a shared git repo', () => {
  it('brings a workspace pushed by one user to another, who clones it and computes its dagboards with the code their author saved', async () => {
    const { ben, anas, bens } = await cloned();

    // git has the workspace's files, and leaves out the snapshot, which isn't kept with the dagboard
    expect(git(anas, 'ls-files').split('\n').filter(Boolean)).toEqual([
      '.dagboard/bricks/double.json', '.dagboard/lock.json', '.gitignore', 'README.md', 'dagboards/Doubling.dgb', 'pyproject.toml', 'workspace/__init__.py',
      'workspace/double.py',
    ]);
    expect(await ben.dagboards()).toEqual(['Doubling']);
    expect(await ben.code('double')).toBe(DOUBLE);
    expect(await ben.snapshot('Doubling')).toBeUndefined();
    expect(await ben.compute('Doubling')).toEqual({ 1: 42 });
    // Keeping a workspace in the clone changed none of its files, and .git is left alone
    expect(changes(bens)).toEqual([]);
    git(bens, 'fsck', '--no-progress');
  });

  it("brings a dagboard's last results when they're kept with it, and those of no other", async () => {
    const { ben, anas, bens } = await shared(async (ana) => {
      await ana.saveBrick('double', DOUBLE);
      await ana.saveBrick('triple', TRIPLE);
      await ana.saveDagboard('Doubling', dagboardOf('double', 21));
      await ana.saveDagboard('Tripling', dagboardOf('triple', 2));
      await ana.computeAndSave('Doubling');
      await ana.computeAndSave('Tripling');
      await ana.keepResults('Doubling');
    });

    expect(git(anas, 'ls-files', 'dagboards')).toBe('dagboards/Doubling.dgb\ndagboards/Doubling.results.json\ndagboards/Tripling.dgb\n');
    expect(await ben.snapshot('Doubling')).toEqual({ 1: 42 });
    expect(await ben.snapshot('Tripling')).toBeUndefined();
    expect(changes(bens)).toEqual([]);
  });

  it('brings changes both ways by commit, a .py edited in the clone too, and a sync with nothing to do leaves the working tree clean', async () => {
    const { ana, ben, anas, bens } = await cloned();

    await ben.saveBrick('double', TRIPLE);
    await ben.sync();
    expect(changes(bens)).toEqual([' M .dagboard/bricks/double.json', ' M workspace/double.py']);
    commitAll(bens, 'Triple, not double');
    git(bens, 'push', '--quiet');

    git(anas, 'pull', '--quiet');
    await ana.sync();
    expect(await ana.code('double')).toBe(TRIPLE);
    expect(await ana.compute('Doubling')).toEqual({ 1: 63 });
    await ana.sync();
    expect(changes(anas)).toEqual([]);

    await committed(ana, anas, 'Squaring', async () => {
      await ana.saveBrick('square', SQUARE);
      await ana.saveDagboard('Squaring', dagboardOf('square', 9));
    });
    git(anas, 'push', '--quiet');
    git(bens, 'pull', '--quiet');
    await ben.sync();
    expect(await ben.compute('Squaring')).toEqual({ 1: 81 });
    expect(changes(bens)).toEqual([]);

    // Ben edits the brick's .py in his editor, and his app takes it, with the metadata its code has
    writeFileSync(join(bens, 'workspace/square.py'), DOUBLE);
    await ben.sync();
    expect(await ben.compute('Squaring')).toEqual({ 1: 18 });
    expect(changes(bens)).toEqual([' M .dagboard/bricks/square.json', ' M workspace/square.py']);
    commitAll(bens, 'Double, not square');
    git(bens, 'push', '--quiet');
    git(anas, 'pull', '--quiet');
    await ana.sync();
    expect(await ana.compute('Squaring')).toEqual({ 1: 18 });
    expect(changes(anas)).toEqual([]);
  });

  it("merges two users' edits of different dagboards, and each workspace gets both", async () => {
    const { ana, ben, anas, bens } = await cloned();
    await committed(ana, anas, 'Tripling', async () => {
      await ana.saveBrick('triple', TRIPLE);
      await ana.saveDagboard('Tripling', dagboardOf('triple', 1));
    });
    git(anas, 'push', '--quiet');
    git(bens, 'pull', '--quiet');
    await ben.sync();

    await committed(ana, anas, 'Doubling 5', () => ana.saveDagboard('Doubling', dagboardOf('double', 5)));
    await committed(ben, bens, 'Tripling 7', () => ben.saveDagboard('Tripling', dagboardOf('triple', 7)));
    git(anas, 'push', '--quiet');
    git(bens, 'pull', '--quiet', '--no-edit');
    await ben.sync();
    git(bens, 'push', '--quiet');
    git(anas, 'pull', '--quiet');
    await ana.sync();

    for (const [user, tree] of [[ana, anas], [ben, bens]] as const) {
      expect(await user.compute('Doubling')).toEqual({ 1: 10 });
      expect(await user.compute('Tripling')).toEqual({ 1: 21 });
      expect(changes(tree)).toEqual([]);
    }
  });

  it("merges two users' new dagboards and bricks, which touch no file in common", async () => {
    const { ana, ben, anas, bens } = await cloned();
    await committed(ana, anas, 'Squaring', async () => {
      await ana.saveBrick('square', SQUARE);
      await ana.saveDagboard('Squaring', dagboardOf('square', 3));
    });
    git(anas, 'push', '--quiet');
    await committed(ben, bens, 'Tripling', async () => {
      await ben.saveBrick('triple', TRIPLE);
      await ben.saveDagboard('Tripling', dagboardOf('triple', 3));
    });

    git(bens, 'pull', '--quiet', '--no-edit');
    await ben.sync();
    expect(changes(bens)).toEqual([]);
    git(bens, 'push', '--quiet');
    git(anas, 'pull', '--quiet');
    await ana.sync();

    for (const [user, tree] of [[ana, anas], [ben, bens]] as const) {
      expect(await user.dagboards()).toEqual(['Doubling', 'Squaring', 'Tripling']);
      expect(await user.compute('Squaring')).toEqual({ 1: 9 });
      expect(await user.compute('Tripling')).toEqual({ 1: 9 });
      expect(changes(tree)).toEqual([]);
    }
  });

  it("leaves a dagboard both users changed alone while it has git's conflict markers, keeping the workspace's version, and takes the user's resolution", async () => {
    const { ana, ben, anas, bens } = await cloned();
    await committed(ana, anas, "Ana's tab", () => ana.saveDagboard('Doubling', dagboardOf('double', 21, "Ana's")));
    git(anas, 'push', '--quiet');
    await committed(ben, bens, "Ben's tab", () => ben.saveDagboard('Doubling', dagboardOf('double', 21, "Ben's")));

    const pull = tryGit(bens, 'pull', '--no-edit');
    expect(pull).toMatchObject({ ok: false, output: expect.stringContaining('CONFLICT (content): Merge conflict in dagboards/Doubling.dgb') });
    expect(changes(bens)).toEqual(['UU dagboards/Doubling.dgb']);
    // The conflict is the tab's name, on its line alone
    expect(conflictsIn(join(bens, 'dagboards/Doubling.dgb'))).toEqual([[`"name": "Ben's"`, `"name": "Ana's"`]]);
    const conflicted = readFileSync(join(bens, 'dagboards/Doubling.dgb'), 'utf8');
    await expect(ben.sync()).resolves.toMatchObject({ skipped: 1 });
    await expect(ben.status()).resolves.toMatchObject({ skipped: 1 });
    expect(await ben.tabs('Doubling')).toEqual(["Ben's"]);
    expect(await ben.compute('Doubling')).toEqual({ 1: 42 });
    expect(readFileSync(join(bens, 'dagboards/Doubling.dgb'), 'utf8')).toBe(conflicted);

    // Ben takes Ana's side, and his next sync takes it too
    git(bens, 'checkout', '--theirs', 'dagboards/Doubling.dgb');
    await expect(ben.sync()).resolves.toMatchObject({ skipped: 0 });
    expect(await ben.tabs('Doubling')).toEqual(["Ana's"]);
    commitAll(bens, 'Merge');
    expect(changes(bens)).toEqual([]);
  });

  it("leaves a brick both users changed alone while its .py has git's conflict markers, keeping the workspace's code, and takes the user's resolution", async () => {
    const { ana, ben, anas, bens } = await cloned();
    await committed(ana, anas, 'Square', () => ana.saveBrick('double', SQUARE));
    git(anas, 'push', '--quiet');
    await committed(ben, bens, 'Triple', () => ben.saveBrick('double', TRIPLE));

    const pull = tryGit(bens, 'pull', '--no-edit');
    expect(pull).toMatchObject({ ok: false, output: expect.stringContaining('CONFLICT (content): Merge conflict in workspace/double.py') });
    expect(changes(bens)).toEqual(['UU .dagboard/bricks/double.json', 'UU workspace/double.py']);
    const conflicted = readFileSync(join(bens, 'workspace/double.py'), 'utf8');
    // The .py doesn't read as Python, so the sync skips the brick, and leaves its files as git left them
    await expect(ben.sync()).resolves.toMatchObject({ skipped: 1 });
    await expect(ben.status()).resolves.toMatchObject({ skipped: 1 });
    expect(await ben.code('double')).toBe(TRIPLE);
    expect(await ben.compute('Doubling')).toEqual({ 1: 63 });
    expect(readFileSync(join(bens, 'workspace/double.py'), 'utf8')).toBe(conflicted);
    expect(conflictsIn(join(bens, '.dagboard/bricks/double.json'))).toHaveLength(1);

    // Ben takes Ana's side, and his next sync takes it too
    git(bens, 'checkout', '--theirs', 'workspace/double.py', '.dagboard/bricks/double.json');
    await expect(ben.sync()).resolves.toMatchObject({ skipped: 0 });
    expect(await ben.code('double')).toBe(SQUARE);
    expect(await ben.compute('Doubling')).toEqual({ 1: 441 });
    commitAll(bens, 'Merge');
    expect(changes(bens)).toEqual([]);
  });
});

describe('a dagboard file, .dgb, in a shared git repo', () => {
  const TITLE = 'Prices and indicators';
  const PATH = `dagboards/${TITLE}.dgb`;
  // The default library's sample, with the app's ids for the library's bricks it names
  const SAMPLE = join(releasedSamples(), PATH);

  // An input's default value on a node of the dagboard, as the node's inputs panel sets it
  function withInput(dagboard: JsonObject, node: number, input: string, int: number): JsonObject {
    const copy = structuredClone(dagboard) as DagboardJson;
    copy.dag!.nodes![node]!.function!.inputs!.find(({ name }) => name === input)!.spec!.defaultValue = { scalar: { int: String(int) } };
    return copy as JsonObject;
  }

  // The default values of the inputs on a node of a user's dagboard, by name
  async function inputs(user: User, node: number): Promise<Record<string, unknown>> {
    const dagboard = await user.dagboard(TITLE) as DagboardJson;
    return Object.fromEntries(dagboard.dag!.nodes![node]!.function!.inputs!.map(({ name, spec }) => [name, spec?.defaultValue?.scalar]));
  }

  const sample = () => shared((ana) => ana.saveDagboard(TITLE, { '@type': 'mq.dagboard.Dagboard', ...readDgb(readFileSync(SAMPLE), defaultLibraryBrickIds(['brickutils', 'examples'])).dagboard as JsonObject }));

  it("merges two users' changes to different inputs of one dagboard into a .dgb that both workspaces read with both", async () => {
    const { ana, ben, anas, bens } = await sample();
    // Ana makes the Bollinger bands' window 30, and Ben the MACD's slow window 40
    await committed(ana, anas, 'Bollinger window 30', async () => ana.saveDagboard(TITLE, withInput((await ana.dagboard(TITLE))!, 4, 'window', 30)));
    git(anas, 'push', '--quiet');
    await committed(ben, bens, 'MACD slow window 40', async () => ben.saveDagboard(TITLE, withInput((await ben.dagboard(TITLE))!, 6, 'window_slow', 40)));

    git(bens, 'pull', '--quiet', '--no-edit');
    await ben.sync();
    // The merged file is the one Ben's app writes for the merged dagboard
    expect(changes(bens)).toEqual([]);
    git(bens, 'push', '--quiet');
    git(anas, 'pull', '--quiet');
    await ana.sync();

    for (const [user, tree] of [[ana, anas], [ben, bens]] as const) {
      expect(await inputs(user, 4)).toMatchObject({ window: { int: '30' } });
      expect(await inputs(user, 6)).toMatchObject({ window_slow: { int: '40' }, window_fast: { int: '12' } });
      expect(changes(tree)).toEqual([]);
    }
  });

  it('conflicts on that one line when two users change the same input', async () => {
    const { ana, ben, anas, bens } = await sample();
    await committed(ana, anas, 'Bollinger window 10', async () => ana.saveDagboard(TITLE, withInput((await ana.dagboard(TITLE))!, 4, 'window', 10)));
    git(anas, 'push', '--quiet');
    await committed(ben, bens, 'Bollinger window 50', async () => ben.saveDagboard(TITLE, withInput((await ben.dagboard(TITLE))!, 4, 'window', 50)));

    expect(tryGit(bens, 'pull', '--no-edit')).toMatchObject({ ok: false, output: expect.stringContaining(`Merge conflict in ${PATH}`) });
    expect(conflictsIn(join(bens, PATH))).toEqual([['"int": "50"', '"int": "10"']]);
  });
});
