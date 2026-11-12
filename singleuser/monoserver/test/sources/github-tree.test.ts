// A library's repo read from GitHub's own listing of its tree, in the shape GitHub answers it: the
// answer's sha is the commit asked for, not its root tree's, the folders are listed with their
// trees' SHA-1s and the mode 040000, and some files are executable, 100755. The fixture is such an
// answer, with the SHA-1s git itself names the files and folders by, so the trees the reader
// rebuilds from it are checked against git's, not against the reader's own idea of them.

import { readFileSync } from 'node:fs';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { describe, expect, it } from 'vitest';
import type { HostRoots } from '../../src/bundles/git-hosts.ts';
import { BLOB_TYPE, GIT_TYPE, GitObjects } from '../../src/sources/git-objects.ts';
import { pickDefaultFiles } from '../../src/sources/index.ts';
import { EmptyDriver, ObjectStore, OverlayDriver } from '../../src/store/index.ts';

interface Listed {
  path: string;
  mode: string;
  type: string;
  sha: string;
  size?: number;
  url: string;
}

/** GitHub's answer for a commit's tree, recursive, with the commit, its root tree's SHA-1 as git names it, and its files' text. */
interface Fixture {
  commit: string;
  root: string;
  answer: { sha: string; url: string; tree: Listed[]; truncated: boolean };
  files: Record<string, string>;
}

const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/github-tree.json', import.meta.url), 'utf8')) as Fixture;

const ROOTS: HostRoots = { githubApi: 'https://api.github.test', githubRaw: 'https://raw.github.test', gitlabApi: 'https://gitlab.test/api/v4' };
const REPO = { host: 'github.com', path: 'micro-quant/brickutils' } as const;
const API = `${ROOTS.githubApi}/repos/${REPO.path}`;
const RAW = `${ROOTS.githubRaw}/${REPO.path}/${FIXTURE.commit}/`;
const TAG = 'v1.4.12';

// GitHub for the fixture's repo, whose tag names its commit, answering `listing` for its tree
function github(listing: Listed[] = FIXTURE.answer.tree) {
  const asked: string[] = [];
  const fetch = async (url: string) => {
    asked.push(url);
    if (url === `${API}/commits/${TAG}`) {
      return new Response(FIXTURE.commit);
    }
    if (url === `${API}/git/trees/${FIXTURE.commit}?recursive=1`) {
      return new Response(JSON.stringify({ ...FIXTURE.answer, tree: listing }), { headers: { 'Content-Type': 'application/json' } });
    }
    const text = url.startsWith(RAW) ? FIXTURE.files[decodeURIComponent(url.slice(RAW.length))] : undefined;
    return text === undefined ? new Response('404: Not Found', { status: 404 }) : new Response(text);
  };
  return { fetch, asked };
}

const memory = () => new ObjectStore({ driver: new OverlayDriver(new EmptyDriver()), persist: async () => false });
const objects = (store: ObjectStore, fetch: (url: string) => Promise<Response>) => new GitObjects(store, { git: { fetch, roots: ROOTS } });
const pick = (paths: readonly string[], read: (path: string) => Promise<Uint8Array | undefined>) => pickDefaultFiles(paths, read, ['brickutils']);
const ids = async (store: ObjectStore, type: string) => (await store.list(type)).map(({ id }) => id);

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

describe("a repo read from GitHub's listing of its tree", () => {
  it('reads the files a default source picks, and keeps the commit with the root tree git names it by', async () => {
    expect(FIXTURE.answer.sha).toBe(FIXTURE.commit);
    expect(FIXTURE.answer.tree.some(({ mode }) => mode === '100755')).toBe(true);
    const store = memory();
    const read = await objects(store, github().fetch).fetchPicked(REPO, TAG, pick);
    expect(read).toMatchObject({ ref: TAG, commit: FIXTURE.commit });
    expect([...read.files.keys()].sort()).toEqual([
      '.dagboard/libraries/brickutils.json', 'brickutils/__init__.py', 'brickutils/txt/__init__.py', 'brickutils/txt/uppercase.py', 'pyproject.toml',
    ]);
    expect(new TextDecoder().decode(read.files.get('brickutils/txt/uppercase.py'))).toBe(FIXTURE.files['brickutils/txt/uppercase.py']);
    expect(await objects(store, github().fetch).commit(FIXTURE.commit)).toMatchObject({ repo: 'github.com/micro-quant/brickutils', tree: FIXTURE.root });

    // Read again with no host
    const offline = github();
    expect((await objects(store, offline.fetch).fetchPicked(REPO, FIXTURE.commit, pick)).files).toEqual(read.files);
    expect(offline.asked).toEqual([]);
  });

  it('reads the whole source, and keeps the commit with the root tree git names it by', async () => {
    const store = memory();
    const read = await objects(store, github().fetch).fetch(REPO, TAG);
    expect(read.origin).toEqual({ kind: 'git', repo: REPO, ref: TAG, commit: FIXTURE.commit });
    expect(await objects(store, github().fetch).commit(FIXTURE.commit)).toMatchObject({ tree: FIXTURE.root });
  });

  it("refuses a listing whose folder isn't the tree its entries make, as an executable file listed as a plain one, and keeps nothing", async () => {
    const store = memory();
    const listing = FIXTURE.answer.tree.map((entry) => (entry.path === 'release/build.sh' ? { ...entry, mode: '100644' } : entry));
    expect(await rejection(objects(store, github(listing).fetch).fetchPicked(REPO, TAG, pick))).toMatchObject({
      code: Code.UNAVAILABLE, message: `github.com/micro-quant/brickutils's folder release at ${FIXTURE.commit} isn't the one its listing names`,
    });
    expect(await ids(store, GIT_TYPE)).toEqual([]);
    expect(await ids(store, BLOB_TYPE)).toEqual([]);
  });
});
