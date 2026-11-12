// The workspace's git objects: a repo's commits kept by the SHA-1s git names their blobs,
// trees and submodules by, read through fakes of GitHub's and GitLab's APIs, each file checked
// against its blob's SHA-1 and each folder against its tree's, read again without the host, a
// blob that two commits share kept and read once, and the commits no source needs collected, with
// what only they reach. The SHA-1s are those git itself wrote for these files (`git ls-tree -r -t`).
// A bundle's pack of commits is one git itself reads, and is checked again as it's unpacked.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { describe, expect, it } from 'vitest';
import { unzip } from '../../src/bundles/files.ts';
import type { Fetch, HostRoots } from '../../src/bundles/git-hosts.ts';
import { treeSha } from '../../src/sources/git-format.ts';
import { BLOB_TYPE, GIT_TYPE, GitObjects } from '../../src/sources/git-objects.ts';
import { readPack, writePack } from '../../src/sources/git-pack.ts';
import { EmptyDriver, ObjectStore, OverlayDriver } from '../../src/store/index.ts';

const encode = (text: string) => new TextEncoder().encode(text);
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

const ROOTS: HostRoots = { githubApi: 'https://api.github.test', githubRaw: 'https://raw.github.test', gitlabApi: 'https://gitlab.test/api/v4' };
const REPO = { host: 'github.com', path: 'Acme/Rates' } as const;
const API = `${ROOTS.githubApi}/repos/Acme/Rates`;
const LAB_REPO = { host: 'gitlab.com', path: 'team/rates' } as const;
const LAB_API = `${ROOTS.gitlabApi}/projects/team%2Frates`;

const FIRST = 'a'.repeat(40);
const SECOND = 'b'.repeat(40);
const T0 = Date.parse('2026-10-26T12:00:00.000Z');
const HOUR = 60 * 60 * 1000;

const PYPROJECT = '[tool.bricks]\nname = "rates"\n';
const CONVERT = 'def handle(x):\n    return x * 1.1\n';
const CONVERT_2 = 'def handle(x):\n    return x * 1.2\n';
const OLD = 'def handle(x):\n    return x\n';
const FX = 'rate\n1.1\n';

// A tree's entry as GitHub lists it, with a file's text, which the raw files answer
interface Entry {
  path: string;
  type: 'blob' | 'tree' | 'commit';
  mode: string;
  sha: string;
  text?: string;
}

const SHAS = {
  readme: '6077acf293cd1eb6003b996281b54b33b98689ff', pyproject: 'bf5cc59c84ae5775146be3766838db72332389bc',
  notes: 'bfa655111293037a5564088d1a9bbca4cbcf446b', fx: '13dd3c0b931b11b89c69a9c74622fc5b0271922c',
  convert: '605446d808f4b5280d7b0b87fff06e05a2f3c798', convert2: '8149897d28094bbfdf17db962c196b142393530b', old: 'aa2b3e001427b0528e293f739f2ce714312440f8',
  data: '3c1856b9d203663ff374ca1d0d543b01fa1fe3d3',
};

// FIRST: the library's code, a data file, a README and notes the app doesn't read, and a
// submodule; rates.txt sorts before the folder rates, as git orders a folder as rates/
const COMMITS: Record<string, { root: string; entries: Entry[] }> = {
  [FIRST]: {
    root: '0f6f742cc28cc1dbf57771b456212402ee75aaf2',
    entries: [
      { path: 'README.md', type: 'blob', mode: '100644', sha: SHAS.readme, text: '# Rates\n' },
      { path: 'data', type: 'tree', mode: '040000', sha: SHAS.data },
      { path: 'data/fx.csv', type: 'blob', mode: '100644', sha: SHAS.fx, text: FX },
      { path: 'pyproject.toml', type: 'blob', mode: '100644', sha: SHAS.pyproject, text: PYPROJECT },
      { path: 'rates.txt', type: 'blob', mode: '100644', sha: SHAS.notes, text: 'notes\n' },
      { path: 'rates', type: 'tree', mode: '040000', sha: 'f7e4e1eddd93ed6721cb00decdefeb31b6fb809e' },
      { path: 'rates/fx', type: 'tree', mode: '040000', sha: 'b237cee2ba891014540518e1780dacc5dc1d9eff' },
      { path: 'rates/fx/convert.py', type: 'blob', mode: '100644', sha: SHAS.convert, text: CONVERT },
      { path: 'rates/old.py', type: 'blob', mode: '100644', sha: SHAS.old, text: OLD },
      { path: 'vendor', type: 'commit', mode: '160000', sha: '1234567890abcdef1234567890abcdef12345678' },
    ],
  },
  // fx.convert changed, and the submodule removed
  [SECOND]: {
    root: '6a084b53032d583f4061b619b64edee8578f5489',
    entries: [
      { path: 'README.md', type: 'blob', mode: '100644', sha: SHAS.readme, text: '# Rates\n' },
      { path: 'data', type: 'tree', mode: '040000', sha: SHAS.data },
      { path: 'data/fx.csv', type: 'blob', mode: '100644', sha: SHAS.fx, text: FX },
      { path: 'pyproject.toml', type: 'blob', mode: '100644', sha: SHAS.pyproject, text: PYPROJECT },
      { path: 'rates.txt', type: 'blob', mode: '100644', sha: SHAS.notes, text: 'notes\n' },
      { path: 'rates', type: 'tree', mode: '040000', sha: '15248f43092409a15ac6a83786ee1e07c9658c25' },
      { path: 'rates/fx', type: 'tree', mode: '040000', sha: 'a652b359d9c20c56dbfb8a818eb91e537dff040f' },
      { path: 'rates/fx/convert.py', type: 'blob', mode: '100644', sha: SHAS.convert2, text: CONVERT_2 },
      { path: 'rates/old.py', type: 'blob', mode: '100644', sha: SHAS.old, text: OLD },
    ],
  },
};

interface Host {
  fetch: Fetch;
  asked: string[];
  branches: Record<string, string>;
  /** What the host answers for a commit's tree and files instead, as a test changes it. */
  tamper: { folders?: Record<string, string>; files?: Record<string, string> };
}

// GitHub's API and raw files for Acme/Rates, whose main branch is at `branches.main`
function github(): Host {
  const host: Host = { asked: [], branches: { main: FIRST }, tamper: {}, fetch: async () => new Response() };
  const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
  host.fetch = async (url) => {
    host.asked.push(url);
    if (url === API) {
      return json({ default_branch: 'main' });
    }
    if (url.startsWith(`${API}/commits/`)) {
      const ref = decodeURIComponent(url.slice(`${API}/commits/`.length));
      return new Response(host.branches[ref] ?? ref);
    }
    for (const [commit, { entries }] of Object.entries(COMMITS)) {
      if (url === `${API}/git/trees/${commit}?recursive=1`) {
        // GitHub's answer names the commit asked for as its sha, not the root tree's
        return json({
          sha: commit, truncated: false,
          tree: entries.map(({ text, ...entry }) => ({
            ...entry, sha: host.tamper.folders?.[entry.path] ?? entry.sha, ...(text !== undefined && { size: encode(text).length }),
          })),
        });
      }
      const raw = `${ROOTS.githubRaw}/Acme/Rates/${commit}/`;
      const entry = url.startsWith(raw) ? entries.find(({ path }) => path === url.slice(raw.length)) : undefined;
      if (entry?.text !== undefined) {
        return new Response(encode(host.tamper.files?.[entry.path] ?? entry.text));
      }
    }
    return new Response('{"message":"Not Found"}', { status: 404 });
  };
  return host;
}

// GitLab's API for team/rates at FIRST, which names a SHA-1 `id`, and lists no tree's own
function gitlab(): Host {
  const host: Host = { asked: [], branches: { main: FIRST }, tamper: {}, fetch: async () => new Response() };
  const json = (value: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json', ...headers } });
  const { entries } = COMMITS[FIRST]!;
  host.fetch = async (url) => {
    host.asked.push(url);
    if (url === LAB_API) {
      return json({ default_branch: 'main' });
    }
    if (url === `${LAB_API}/repository/commits/main`) {
      return json({ id: FIRST });
    }
    if (url === `${LAB_API}/repository/tree?ref=${FIRST}&recursive=true&per_page=100&page=1`) {
      return json(entries.map(({ path, type, mode, sha }) => ({ path, type, mode, id: sha })), { 'X-Next-Page': '' });
    }
    const file = new RegExp(`^${LAB_API.replace(/[.%]/g, '\\$&')}/repository/files/([^/]+)/raw\\?ref=${FIRST}$`).exec(url);
    const text = file ? entries.find(({ path }) => path === decodeURIComponent(file[1]!))?.text : undefined;
    return text === undefined ? new Response('{"message":"Not Found"}', { status: 404 }) : new Response(encode(text));
  };
  return host;
}

const memory = () => new ObjectStore({ driver: new OverlayDriver(new EmptyDriver()), persist: async () => false });

function objects(store: ObjectStore, host: Host, now = { at: T0 }): GitObjects {
  return new GitObjects(store, { git: { fetch: host.fetch, roots: ROOTS }, now: () => new Date(now.at) });
}

const ids = async (store: ObjectStore, type: string) => (await store.list(type)).map(({ id }) => id).sort();
const texts = (bundle: Uint8Array) => Object.fromEntries([...unzip(bundle)].map(([path, bytes]) => [path, decode(bytes)]));
const raws = (host: Host) => host.asked.filter((url) => url.startsWith(ROOTS.githubRaw));

async function rejection(promise: Promise<unknown>): Promise<RpcError> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof RpcError) {
      return err;
    }
    throw err;
  }
  throw new Error('it resolved');
}

describe("the workspace's git objects", () => {
  it('keep a commit by the SHA-1s git names its blobs, folders and submodules by, and read it again without the host', async () => {
    const store = memory();
    const host = github();
    const read = await objects(store, host).fetch(REPO);
    expect(read.origin).toEqual({ kind: 'git', repo: REPO, ref: 'main', commit: FIRST });
    expect(texts(read.bundle)).toEqual({ 'pyproject.toml': PYPROJECT, 'rates/fx/convert.py': CONVERT, 'rates/old.py': OLD, 'data/fx.csv': FX });
    expect(read.skipped).toEqual([]);

    // The tree whole, with the README's and notes' SHA-1s, but only the blobs the app reads
    expect(await ids(store, GIT_TYPE)).toEqual([
      `git/commit/${FIRST}`, ...[COMMITS[FIRST]!.root, SHAS.data, 'f7e4e1eddd93ed6721cb00decdefeb31b6fb809e', 'b237cee2ba891014540518e1780dacc5dc1d9eff'].map((sha) => `git/tree/${sha}`),
    ].sort());
    expect(await ids(store, BLOB_TYPE)).toEqual([SHAS.pyproject, SHAS.convert, SHAS.old, SHAS.fx].sort());
    const { object: root } = await store.get(GIT_TYPE, `git/tree/${COMMITS[FIRST]!.root}`);
    expect(root).toMatchObject({
      entries: [
        { mode: '100644', name: 'README.md', sha: SHAS.readme }, { mode: '40000', name: 'data', sha: SHAS.data },
        { mode: '100644', name: 'pyproject.toml', sha: SHAS.pyproject }, { mode: '100644', name: 'rates.txt', sha: SHAS.notes },
        { mode: '40000', name: 'rates', sha: 'f7e4e1eddd93ed6721cb00decdefeb31b6fb809e' },
        { mode: '160000', name: 'vendor', sha: '1234567890abcdef1234567890abcdef12345678' },
      ],
    });
    expect(await objects(store, host).commit(FIRST)).toEqual({ repo: 'github.com/acme/rates', tree: COMMITS[FIRST]!.root, read: new Date(T0).toISOString(), skipped: [] });

    // Another tab, or the next start, reads the commit from the store alone
    const offline = github();
    offline.fetch = async () => {
      throw new Error('offline');
    };
    const again = await objects(store, offline).fetch(REPO, FIRST);
    expect(again.origin).toEqual({ kind: 'git', repo: REPO, ref: FIRST, commit: FIRST });
    expect(texts(again.bundle)).toEqual(texts(read.bundle));
  });

  it('keep a blob that two commits share once, and read it from the store rather than the host', async () => {
    const store = memory();
    const host = github();
    await objects(store, host).fetch(REPO);
    host.branches.main = SECOND;
    const asked = raws(host).length;
    const read = await objects(store, host).fetch(REPO, 'main', FIRST);
    expect(texts(read.bundle)['rates/fx/convert.py']).toBe(CONVERT_2);
    expect(raws(host).slice(asked)).toEqual([`${ROOTS.githubRaw}/Acme/Rates/${SECOND}/rates/fx/convert.py`]);
    expect(await ids(store, BLOB_TYPE)).toEqual([SHAS.pyproject, SHAS.convert, SHAS.convert2, SHAS.old, SHAS.fx].sort());
  });

  it("keep GitLab's commits too, whose trees it doesn't name, by the same SHA-1s", async () => {
    const store = memory();
    const read = await objects(store, gitlab()).fetch(LAB_REPO);
    expect(texts(read.bundle)).toEqual({ 'pyproject.toml': PYPROJECT, 'rates/fx/convert.py': CONVERT, 'rates/old.py': OLD, 'data/fx.csv': FX });
    expect((await objects(store, gitlab()).commit(FIRST))?.tree).toBe(COMMITS[FIRST]!.root);
  });

  it("read a private GitLab project with the user's token on each request", async () => {
    const lab = gitlab();
    const tokens: (string | undefined)[] = [];
    const host: Host = { ...lab, fetch: (url, init) => (tokens.push(init?.headers?.Authorization), lab.fetch(url, init)) };
    const read = await objects(memory(), host).fetch(LAB_REPO, undefined, undefined, 'gitlab-token-1');
    expect(texts(read.bundle)).toMatchObject({ 'rates/fx/convert.py': CONVERT });
    expect(tokens.length).toBe(lab.asked.length);
    expect(new Set(tokens)).toEqual(new Set(['Bearer gitlab-token-1']));
  });

  it("refuse a file that isn't the blob its tree lists, or a folder that isn't the tree the host names, and keep nothing", async () => {
    const store = memory();
    const host = github();
    host.tamper = { files: { 'rates/old.py': 'def handle(x):\n    return -x\n' } };
    expect(await rejection(objects(store, host).fetch(REPO))).toMatchObject({
      code: Code.UNAVAILABLE, message: `github.com/Acme/Rates answered a file for rates/old.py at ${FIRST} that isn't the one its tree lists`,
    });
    host.tamper = { folders: { rates: COMMITS[SECOND]!.entries.find(({ path }) => path === 'rates')!.sha } };
    expect(await rejection(objects(store, host).fetch(REPO))).toMatchObject({
      code: Code.UNAVAILABLE, message: `github.com/Acme/Rates's folder rates at ${FIRST} isn't the one its listing names`,
    });
    expect(await ids(store, GIT_TYPE)).toEqual([]);
    expect(await ids(store, BLOB_TYPE)).toEqual([]);
  });

  it('collect the commits no source needs, an hour after they were read, with the trees and blobs only they reach', async () => {
    const store = memory();
    const host = github();
    const now = { at: T0 };
    await objects(store, host, now).fetch(REPO);
    host.branches.main = SECOND;
    await objects(store, host, now).fetch(REPO);

    // Within the hour, as a review's commit is until the user applies it
    now.at = T0 + HOUR / 2;
    await objects(store, host, now).collect([SECOND]);
    expect(await objects(store, host, now).commit(FIRST)).toBeDefined();

    now.at = T0 + 2 * HOUR;
    await objects(store, host, now).collect([SECOND]);
    expect(await ids(store, GIT_TYPE)).toEqual([
      `git/commit/${SECOND}`, ...[COMMITS[SECOND]!.root, SHAS.data, '15248f43092409a15ac6a83786ee1e07c9658c25', 'a652b359d9c20c56dbfb8a818eb91e537dff040f'].map((sha) => `git/tree/${sha}`),
    ].sort());
    expect(await ids(store, BLOB_TYPE)).toEqual([SHAS.pyproject, SHAS.convert2, SHAS.old, SHAS.fx].sort());
    expect(texts((await objects(store, host, now).fetch(REPO, SECOND)).bundle)['rates/fx/convert.py']).toBe(CONVERT_2);

    await objects(store, host, now).collect([]);
    expect(await ids(store, GIT_TYPE)).toEqual([]);
    expect(await ids(store, BLOB_TYPE)).toEqual([]);
  });

  it('name a tree by the SHA-1 git names it by', async () => {
    expect(await treeSha([{ mode: '100644', name: 'fx.csv', sha: SHAS.fx }])).toBe(SHAS.data);
  });

  it("pack the commits' trees and the blobs kept, as git itself reads the pack", async () => {
    const store = memory();
    const host = github();
    await objects(store, host).fetch(REPO);
    host.branches.main = SECOND;
    await objects(store, host).fetch(REPO);
    const { pack, packed } = await objects(store, host).pack([FIRST, SECOND, FIRST, 'c'.repeat(40)]);
    expect(packed).toEqual(new Map([[FIRST, { tree: COMMITS[FIRST]!.root }], [SECOND, { tree: COMMITS[SECOND]!.root }]]));
    expect(gitObjects(pack)).toEqual([
      ...[...Object.values(COMMITS).flatMap(({ entries }) => entries.filter(({ type }) => type === 'tree').map(({ sha }) => sha)), ...Object.values(COMMITS).map(({ root }) => root)]
        .map((sha) => `${sha} tree`),
      ...[SHAS.pyproject, SHAS.convert, SHAS.convert2, SHAS.old, SHAS.fx].map((sha) => `${sha} blob`),
    ].filter((line, i, all) => all.indexOf(line) === i).sort());
  });

  it('unpack a commit into another workspace, which reads it without the host, as it was kept', async () => {
    const store = memory();
    const host = github();
    const read = await objects(store, host).fetch(REPO);
    const { pack } = await objects(store, host).pack([FIRST]);

    const other = memory();
    const offline = github();
    offline.fetch = async () => {
      throw new Error('offline');
    };
    const pins = [{ repo: 'github.com/acme/rates', commit: FIRST, tree: COMMITS[FIRST]!.root }];
    const unpacked = await objects(other, offline).unpack(pack, pins, 'the pack', { keep: true });
    expect(Object.fromEntries([...unpacked.get(FIRST)!.files].map(([path, bytes]) => [path, decode(bytes)]))).toEqual(texts(read.bundle));
    expect(await objects(other, offline).commit(FIRST)).toEqual({ ...(await objects(store, host).commit(FIRST)), packed: true });
    expect(texts((await objects(other, offline).fetch(REPO, FIRST, undefined, undefined, { packed: true })).bundle)).toEqual(texts(read.bundle));
    expect(await ids(other, BLOB_TYPE)).toEqual(await ids(store, BLOB_TYPE));

    // Its host confirms the tree once it answers, from the blobs kept here
    const online = github();
    expect(texts((await objects(other, online).fetch(REPO, FIRST)).bundle)).toEqual(texts(read.bundle));
    expect(raws(online)).toEqual([]);
    expect(await objects(other, offline).commit(FIRST)).toEqual(await objects(store, host).commit(FIRST));
    expect(texts((await objects(other, offline).fetch(REPO, FIRST)).bundle)).toEqual(texts(read.bundle));
  });

  it("read a repo's commit from its host, not as a bundle's pack gives it another tree", async () => {
    const store = memory();
    const host = github();
    await objects(store, host).fetch(REPO);
    host.branches.main = SECOND;
    const second = await objects(store, host).fetch(REPO);
    // A pack that gives FIRST the files of SECOND: each object is named by its own bytes, so it unpacks
    const { pack } = await objects(store, host).pack([SECOND]);
    const pins = [{ repo: 'github.com/acme/rates', commit: FIRST, tree: COMMITS[SECOND]!.root }];
    const offline = github();
    offline.fetch = async () => {
      throw new Error('offline');
    };
    const other = memory();
    await objects(other, offline).unpack(pack, pins, 'the pack', { keep: true });
    expect(await objects(other, offline).commit(FIRST)).toMatchObject({ tree: COMMITS[SECOND]!.root, packed: true });

    // Only the dagboards that pin it read it as it came
    expect(await objects(other, offline).files(FIRST)).toBeUndefined();
    expect(await rejection(objects(other, offline).fetch(REPO, FIRST))).toBeDefined();
    expect(texts((await objects(other, offline).fetch(REPO, FIRST, undefined, undefined, { packed: true })).bundle)).toEqual(texts(second.bundle));

    // A git source added at it reads the host's tree, which replaces the bundle's
    const first = texts((await objects(other, github()).fetch(REPO, FIRST)).bundle);
    expect(first['rates/fx/convert.py']).toBe(CONVERT);
    expect(await objects(other, offline).commit(FIRST)).toEqual({ repo: 'github.com/acme/rates', tree: COMMITS[FIRST]!.root, read: new Date(T0).toISOString(), skipped: [] });
    expect(texts((await objects(other, offline).fetch(REPO, FIRST, undefined, undefined, { packed: true })).bundle)).toEqual(first);

    // A pack can't take the mark off a commit its host gave, nor give it another tree
    await objects(store, host).unpack((await objects(store, host).pack([FIRST])).pack, [{ ...pins[0]!, tree: COMMITS[FIRST]!.root }], 'the pack', { keep: true });
    expect((await objects(store, host).commit(FIRST))?.packed).toBeUndefined();
  });

  it("refuse a pack that isn't the one written, or misses a tree or a file of the code, and keep nothing", async () => {
    const store = memory();
    const host = github();
    await objects(store, host).fetch(REPO);
    const { pack } = await objects(store, host).pack([FIRST]);
    const pins = [{ repo: 'github.com/acme/rates', commit: FIRST, tree: COMMITS[FIRST]!.root }];
    const other = memory();

    const changed = pack.slice();
    changed[40] ^= 1;
    expect(await rejection(objects(other, host).unpack(changed, pins, 'the pack', { keep: true }))).toMatchObject({
      code: Code.INVALID_ARGUMENT, message: "the pack isn't a pack of git objects the app wrote: its checksum isn't its contents'",
    });
    // A file of the code changed is another blob, which no tree names
    const objectsOf = await readPack(pack, 'the pack');
    const without = await writePack(objectsOf.map((object) => (decode(object.bytes) === OLD ? { ...object, bytes: encode('import os\n') } : object)));
    expect(await rejection(objects(other, host).unpack(without, pins, 'the pack', { keep: true }))).toMatchObject({
      code: Code.INVALID_ARGUMENT, message: `the pack has no rates/old.py of github.com/acme/rates at ${FIRST}`,
    });
    const other2 = [{ ...pins[0]!, tree: COMMITS[SECOND]!.root }];
    expect(await rejection(objects(other, host).unpack(pack, other2, 'the pack', { keep: true }))).toMatchObject({
      code: Code.INVALID_ARGUMENT, message: `the pack has no tree ${COMMITS[SECOND]!.root} of github.com/acme/rates at ${FIRST}`,
    });
    expect(await ids(other, GIT_TYPE)).toEqual([]);
    expect(await ids(other, BLOB_TYPE)).toEqual([]);

    // Nor can a bundle give a commit the workspace keeps another tree
    host.branches.main = SECOND;
    await objects(store, host).fetch(REPO);
    const both = await objects(store, host).pack([FIRST, SECOND]);
    expect(await rejection(objects(store, host).unpack(both.pack, [{ ...pins[0]!, tree: COMMITS[SECOND]!.root }], 'the pack'))).toMatchObject({
      code: Code.INVALID_ARGUMENT, message: `the pack gives github.com/acme/rates at ${FIRST} the tree ${COMMITS[SECOND]!.root}, but the workspace keeps it with ${COMMITS[FIRST]!.root}`,
    });
  });
});

// The objects of a pack as git itself reads them, `<sha> <type>`, in SHA-1 order
function gitObjects(pack: Uint8Array): string[] {
  const dir = mkdtempSync(join(tmpdir(), 'pack-'));
  try {
    execFileSync('git', ['init', '-q', dir]);
    writeFileSync(join(dir, 'test.pack'), pack);
    execFileSync('git', ['-C', dir, 'index-pack', 'test.pack'], { stdio: 'pipe' });
    const listed = execFileSync('git', ['-C', dir, 'verify-pack', '-v', 'test.idx'], { encoding: 'utf8' });
    return listed.split('\n').filter((line) => /^[0-9a-f]{40} /.test(line)).map((line) => line.split(' ').slice(0, 2).join(' ')).sort();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("the workspace's local commits", () => {
  const CHANGED = 'from rates.old import handle as old\n\ndef handle(x):\n    return old(x) * 3\n';

  it("commit a changed file on a local branch, as the parent's whole tree with that file changed, which git itself writes alike", async () => {
    const store = memory();
    const host = github();
    const now = { at: T0 };
    await objects(store, host, now).fetch(REPO);
    now.at = T0 + HOUR / 4;
    const sha = await objects(store, host, now).commitFiles(FIRST, new Map([['rates/fx/convert.py', encode(CHANGED)]]), { branch: 'rates-pricing', message: 'Triple it' });

    // Read again without the host, with the sibling module it imports as it was
    const offline = github();
    offline.fetch = async () => {
      throw new Error('offline');
    };
    expect(texts((await objects(store, offline).fetch(REPO, sha)).bundle)).toEqual({
      'pyproject.toml': PYPROJECT, 'rates/fx/convert.py': CHANGED, 'rates/old.py': OLD, 'data/fx.csv': FX,
    });
    const kept = await objects(store, offline).commit(sha);
    const time = new Date(T0 + HOUR / 4).toISOString();
    expect(kept).toMatchObject({ repo: 'github.com/acme/rates', skipped: [], local: { parent: FIRST, branch: 'rates-pricing', message: 'Triple it', time } });
    expect(await objects(store, offline).branches()).toEqual([{ repo: 'github.com/acme/rates', name: 'rates-pricing', base: FIRST, head: sha }]);

    // git's own tree of the parent's with the file changed, and the commit's SHA-1 of its object
    const tree = gitTree((await objects(store, offline).pack([FIRST])).pack, COMMITS[FIRST]!.root, 'rates/fx/convert.py', CHANGED);
    expect(kept!.tree).toBe(tree);
    const seconds = (T0 + HOUR / 4) / 1000;
    const author = `dagboard.ai <noreply@dagboard.ai> ${seconds} +0000`;
    expect(sha).toBe(gitHash('commit', `tree ${tree}\nparent ${FIRST}\nauthor ${author}\ncommitter ${author}\n\nTriple it\n`));

    // Another commit moves the branch's head, from its base
    const next = await objects(store, offline, now).commitFiles(sha, new Map([['rates/old.py', encode('def handle(x):\n    return 2 * x\n')]]), {
      branch: 'rates-pricing', message: 'Double the old',
    });
    expect(await objects(store, offline).branches()).toEqual([{ repo: 'github.com/acme/rates', name: 'rates-pricing', base: FIRST, head: next }]);
    expect((await objects(store, offline).commit(next))?.local?.parent).toBe(sha);

    // The branch keeps its base, its head and the commit between them, which publishing it pushes,
    // and the others go
    now.at = T0 + 3 * HOUR;
    await objects(store, offline, now).collect([]);
    expect((await ids(store, GIT_TYPE)).filter((id) => id.startsWith('git/commit/'))).toEqual([`git/commit/${FIRST}`, `git/commit/${sha}`, `git/commit/${next}`].sort());
    expect(texts((await objects(store, offline).fetch(REPO, next)).bundle)['rates/fx/convert.py']).toBe(CHANGED);
    expect((await objects(store, offline).localCommits(next)).commits.map(({ sha: id }) => id)).toEqual([sha, next]);
  });

  it("pack the user's commits back to the repo's, as git reads them, which another workspace keeps on their branch, checked", async () => {
    const store = memory();
    const host = github();
    const now = { at: T0 };
    await objects(store, host, now).fetch(REPO);
    now.at = T0 + HOUR / 4;
    const branch = { branch: 'rates-pricing' };
    const sha = await objects(store, host, now).commitFiles(FIRST, new Map([['rates/fx/convert.py', encode(CHANGED)]]), { ...branch, message: 'Triple it' });
    const next = await objects(store, host, now).commitFiles(sha, new Map([['rates/old.py', encode('def handle(x):\n    return 2 * x\n')]]), {
      ...branch, message: 'Double the old',
    });
    const { pack, packed } = await objects(store, host).pack([next]);
    const base = { commit: FIRST, tree: COMMITS[FIRST]!.root };
    const tree = (await objects(store, host).commit(next))!.tree;
    expect(packed).toEqual(new Map([[next, { tree, branch: 'rates-pricing', base }]]));
    expect(gitObjects(pack).filter((line) => line.endsWith(' commit'))).toEqual([`${sha} commit`, `${next} commit`].sort());

    const offline = github();
    offline.fetch = async () => {
      throw new Error('offline');
    };
    const other = memory();
    const pin = { repo: 'github.com/acme/rates', commit: next, tree, local: true as const, ...branch, base };
    await objects(other, offline).unpack(pack, [pin], 'the pack', { keep: true });
    const chain = async (at: GitObjects) => {
      const { base: from, branch: on, commits } = await at.localCommits(next);
      return { from, on, commits: commits.map(({ sha: id, commit: { tree: t, local }, files }) => ({ id, t, local, files })) };
    };
    expect(await chain(objects(other, offline))).toEqual(await chain(objects(store, host)));
    expect(await objects(other, offline).branches()).toEqual([{ repo: 'github.com/acme/rates', name: 'rates-pricing', base: FIRST, head: next }]);

    // Refused: a chain that doesn't start at the base, or a pin whose tree isn't its commit's
    for (const wrong of [{ ...pin, base: { ...base, commit: SECOND } }, { ...pin, tree: base.tree }]) {
      expect(await rejection(objects(memory(), offline).unpack(pack, [wrong], 'the pack'))).toMatchObject({ code: Code.INVALID_ARGUMENT });
    }
  });

  it('refuse a commit on a parent the workspace doesn\'t keep', async () => {
    expect(await rejection(objects(memory(), github()).commitFiles(FIRST, new Map(), { branch: 'b', message: 'm' }))).toMatchObject({ code: Code.NOT_FOUND });
  });
});

// The SHA-1 git names an object of this type and contents by
function gitHash(type: string, text: string): string {
  return execFileSync('git', ['hash-object', '-t', type, '--stdin', '--literally'], { input: text, encoding: 'utf8' }).trim();
}

// The tree git itself writes for `root`, from a pack that holds its trees, with the file at `path` changed to `text`
function gitTree(pack: Uint8Array, root: string, path: string, text: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'tree-'));
  try {
    execFileSync('git', ['init', '-q', dir]);
    const git = (args: string[], input?: string | Uint8Array) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', input }).trim();
    git(['index-pack', '--stdin'], pack);
    git(['read-tree', root]);
    const blob = git(['hash-object', '-w', '--stdin'], text);
    git(['update-index', '--cacheinfo', `100644,${blob},${path}`]);
    // The pack holds only the blobs the app reads
    return git(['write-tree', '--missing-ok']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
