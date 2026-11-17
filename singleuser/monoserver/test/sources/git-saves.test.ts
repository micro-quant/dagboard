// A git source the user may push to, through the port router as backend-worker calls it, on
// a fake of GitHub's API that names each object by the SHA-1 git names it by, and answers whether
// the user's token may push: read-write at a branch it may push to, found again on each read, and
// read-only without a token, where it may not, or at a tag. A save commits on top of the source's
// commit and pushes to the branch, and the source moves to the commit, pinned and trusted. A push
// that fails keeps the save, says why, and goes through on a later read, as one a protected branch
// refuses does once its rules allow it. A branch with others' commits refuses the push, and its
// update, once applied, carries the saves on top of it.

import 'fake-indexeddb/auto';
import { createHash } from 'node:crypto';
import { IDBFactory } from 'fake-indexeddb';
import { Client, Code, serve, type RpcError } from '@microquant/contracts/rpc';
import {
  SOURCES_ADD, SOURCES_APPLY_UPDATE, SOURCES_LIST, SOURCES_REVIEW_UPDATE, type ListSourcesResponse, type Source, type SourceUpdateReview,
} from '@microquant/contracts/sources';
import { STORAGE_SHARE, type ShareCheck } from '@microquant/contracts/storage';
import { afterEach, describe, expect, it } from 'vitest';
import type { Fetch, HostRoots } from '../../src/bundles/git-hosts.ts';
import { pyprojectText } from '../../src/bundles/repo.ts';
import { createRouter } from '../../src/router.ts';
import { ACCESS_FOR } from '../../src/sources/git-saves.ts';
import { GitSources } from '../../src/sources/index.ts';
import { readPinOf } from '../../src/sources/pinned.ts';
import { SOURCE_RECORDS } from '../../src/sources/records.ts';
import { ObjectStore } from '../../src/store/index.ts';
import type { SaveRequest, WriteBatch } from '../../src/store/object-store.ts';
import { brickMeta, fn, t } from '../engine/builders.ts';
import { FakeHost } from '../hosts/fake-host.ts';

const NAMESPACE = 'github.com/acme/rates';
const TOKEN = 'github-token-of-ada';
const NOW = Date.parse('2026-10-30T15:00:00.000Z');
const CONVERT = 'def handle(x):\n    return x * 2\n';
const CONVERT_2 = 'def handle(x):\n    return x * 3\n';
const ROOTS: HostRoots = { githubApi: 'https://api.github.test', githubRaw: 'https://raw.github.test', gitlabApi: 'https://gitlab.test/api/v4' };
const API = `${ROOTS.githubApi}/repos/Acme/Rates`;

const encode = (text: string) => new TextEncoder().encode(text);
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const objectSha = (type: string, bytes: Uint8Array) => createHash('sha1').update(`${type} ${bytes.length}\0`).update(bytes).digest('hex');

type Tree = Map<string, { mode: string; sha: string }>;

// The SHA-1 of the tree of these files, by path, as git builds it, with a tree for each folder
function treeSha(files: Tree): string {
  const entries: Tree = new Map();
  const folders = new Map<string, Tree>();
  for (const [path, file] of files) {
    const [name, ...rest] = path.split('/') as [string, ...string[]];
    if (rest.length === 0) {
      entries.set(name, file);
    } else {
      folders.set(name, (folders.get(name) ?? new Map()).set(rest.join('/'), file));
    }
  }
  folders.forEach((inner, name) => entries.set(name, { mode: '40000', sha: treeSha(inner) }));
  const key = (name: string, mode: string) => Buffer.from(mode === '40000' ? `${name}/` : name);
  const sorted = [...entries].sort(([a, x], [b, y]) => Buffer.compare(key(a, x.mode), key(b, y.mode)));
  return objectSha('tree', Buffer.concat(sorted.flatMap(([name, { mode, sha }]) => [Buffer.from(`${mode} ${name}\0`), Buffer.from(sha, 'hex')])));
}

// GitHub's API and raw files for Acme/Rates, a public repo, which keeps its blobs, trees, commits
// and branches as git does: it reads with no token, writes only with the user's, which may push
// while `push` is true, moves a branch only on to a commit that follows it, and while `protect`
// is false, as a branch protection rule refuses it, and answers 503 to every request with a token
// while `down` is true
class Hub {
  readonly blobs = new Map<string, Uint8Array>();
  readonly trees = new Map<string, Tree>();
  readonly commits = new Map<string, { tree: string; parent?: string; message: string }>();
  readonly branches: Record<string, string> = {};
  push = true;
  protect = false;
  down = false;
  /** Each request, as `<method> <path after the API>`, with the token it came with. */
  readonly asked: { request: string; token?: string }[] = [];

  /** A commit of `files` on top of `parent`, as someone pushes it with git. */
  commit(files: Record<string, string>, message: string, parent?: string): string {
    const tree: Tree = new Map();
    for (const [path, text] of Object.entries(files)) {
      const bytes = encode(text);
      const sha = objectSha('blob', bytes);
      this.blobs.set(sha, bytes);
      tree.set(path, { mode: '100644', sha });
    }
    return this.made(this.keep(tree), parent, message, `Ada <ada@example.com> ${NOW / 1000} +0000`);
  }

  /** The files of a commit, by path. */
  files(commit: string): Record<string, string> {
    const tree = this.trees.get(this.commits.get(commit)!.tree)!;
    return Object.fromEntries([...tree].map(([path, { sha }]) => [path, decode(this.blobs.get(sha)!)]));
  }

  readonly fetch: Fetch = async (url, init) => {
    const token = init?.headers?.Authorization?.replace(/^Bearer /, '');
    const method = init?.method ?? 'GET';
    const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
    const missing = () => json({ message: 'Not Found' }, 404);
    const raw = /^https:\/\/raw\.github\.test\/Acme\/Rates\/([0-9a-f]{40})\/(.+)$/.exec(url);
    if (raw !== null) {
      const sha = this.commits.has(raw[1]!) ? this.trees.get(this.commits.get(raw[1]!)!.tree)!.get(raw[2]!)?.sha : undefined;
      return sha === undefined ? missing() : new Response(this.blobs.get(sha)!.slice());
    }
    if (!url.startsWith(API)) {
      return missing();
    }
    const path = url.slice(API.length);
    this.asked.push({ request: `${method} ${path}`, ...(token !== undefined && { token }) });
    if (token !== undefined && token !== TOKEN) {
      return json({ message: 'Bad credentials' }, 401);
    }
    if (token !== undefined && this.down) {
      return json({ message: 'Service Unavailable' }, 503);
    }
    const body = (init?.body === undefined ? {} : JSON.parse(init.body)) as Record<string, never>;
    const call = `${method} ${path}`;
    if (call === 'GET ') {
      return json({ default_branch: 'main', ...(token !== undefined && { permissions: { pull: true, push: this.push } }) });
    }
    if (call === 'GET /tags?per_page=100') {
      return json([]);
    }
    let match = /^GET \/branches\/(.+)$/.exec(call);
    if (match !== null) {
      return this.branches[match[1]!] === undefined ? missing() : json({ name: match[1], commit: { sha: this.branches[match[1]!] } });
    }
    match = /^GET \/commits\/(.+)$/.exec(call);
    if (match !== null) {
      const ref = decodeURIComponent(match[1]!);
      const commit = this.branches[ref] ?? (ref === 'v1.0.0' ? this.branches.v1 : this.commits.has(ref) ? ref : undefined);
      return commit === undefined ? json({ message: 'No commit found for SHA' }, 422) : new Response(commit);
    }
    match = /^GET \/compare\/([0-9a-f]{40})\.\.\.([0-9a-f]{40})$/.exec(call);
    if (match !== null) {
      const messages: string[] = [];
      for (let at: string | undefined = match[2]; at !== undefined && at !== match[1]; at = this.commits.get(at)?.parent) {
        messages.unshift(this.commits.get(at)!.message);
      }
      return json({ commits: messages.map((message) => ({ commit: { message } })) });
    }
    match = /^GET \/git\/trees\/([0-9a-f]{40})\?recursive=1$/.exec(call);
    if (match !== null && this.commits.has(match[1]!)) {
      const tree = this.trees.get(this.commits.get(match[1]!)!.tree)!;
      return json({
        truncated: false, tree: [...tree].map(([at, { mode, sha }]) => ({ path: at, type: 'blob', mode, sha, size: this.blobs.get(sha)!.length })),
      });
    }
    // Writes, with a token that may push
    if (token === undefined || !this.push) {
      return missing();
    }
    match = /^GET \/git\/commits\/([0-9a-f]{40})$/.exec(call);
    if (match !== null) {
      const commit = this.commits.get(match[1]!);
      return commit === undefined ? missing() : json({ sha: match[1], tree: { sha: commit.tree } });
    }
    if (call === 'POST /git/blobs') {
      const bytes = Buffer.from(body.content, 'base64');
      const sha = objectSha('blob', bytes);
      this.blobs.set(sha, new Uint8Array(bytes));
      return json({ sha }, 201);
    }
    if (call === 'POST /git/trees') {
      const tree: Tree = new Map(this.trees.get(body.base_tree)!);
      for (const { path: at, mode, sha } of body.tree as { path: string; mode: string; sha: string | null }[]) {
        if (sha === null) {
          tree.delete(at);
        } else {
          tree.set(at, { mode, sha });
        }
      }
      return json({ sha: this.keep(tree) }, 201);
    }
    if (call === 'POST /git/commits') {
      const { message, tree, parents: [parent], author } = body as unknown as { message: string; tree: string; parents: [string]; author: { name: string; email: string; date: string } };
      return json({ sha: this.made(tree, parent, message, `${author.name} <${author.email}> ${Date.parse(author.date) / 1000} +0000`) }, 201);
    }
    match = /^GET \/git\/ref\/heads\/(.+)$/.exec(call);
    if (match !== null) {
      return this.branches[match[1]!] === undefined ? missing() : json({ object: { sha: this.branches[match[1]!] } });
    }
    match = /^PATCH \/git\/refs\/heads\/(.+)$/.exec(call);
    if (match !== null) {
      if (!this.follows(body.sha, this.branches[match[1]!]!)) {
        return json({ message: 'Update is not a fast forward' }, 422);
      }
      if (this.protect) {
        return json({ message: `Protected branch update failed for refs/heads/${match[1]}.` }, 422);
      }
      this.branches[match[1]!] = body.sha;
      return json({});
    }
    return missing();
  };

  private keep(tree: Tree): string {
    const sha = treeSha(tree);
    this.trees.set(sha, tree);
    return sha;
  }

  private made(tree: string, parent: string | undefined, message: string, who: string): string {
    const text = `tree ${tree}\n${parent === undefined ? '' : `parent ${parent}\n`}author ${who}\ncommitter ${who}\n\n${message}`;
    const sha = objectSha('commit', encode(text));
    this.commits.set(sha, { tree, ...(parent !== undefined && { parent }), message });
    return sha;
  }

  private follows(sha: string, from: string): boolean {
    for (let at: string | undefined = sha; at !== undefined; at = this.commits.get(at)?.parent) {
      if (at === from) {
        return true;
      }
    }
    return false;
  }
}

const FILES = { 'pyproject.toml': pyprojectText('rates'), 'README.md': '# Rates\n', 'rates/fx/convert.py': CONVERT };

const closing: (() => void)[] = [];
afterEach(() => closing.splice(0).forEach((close) => close()));

const BRICK = brickMeta({ x: t.float }, { '': t.float });
const fakeHost = () => new FakeHost({ code: {}, metadata: () => BRICK });

// A router over a workspace in IndexedDB, with the git driver over the hub, whose main branch is at
// its first commit, which v1.0.0 tags too, and which holds the user's token unless `token` is false,
// as `keys.token` says from then on, where a string is a token of the user's that the host refuses.
// Saves wait for no other.
function world({ token = true }: { token?: boolean } = {}) {
  const keys: { token: boolean | string } = { token };
  const indexedDB = new IDBFactory();
  const hub = new Hub();
  const first = hub.commit(FILES, 'Rates\n');
  hub.branches.main = first;
  hub.branches.v1 = first;
  const clock = { at: NOW };
  const open = () => {
    const store = new ObjectStore({ indexedDB, persist: async () => true });
    closing.push(() => store.close());
    const git = new GitSources({
      git: { fetch: hub.fetch, roots: ROOTS }, library: [], now: () => new Date(clock.at), saveBatch: 0,
      tokens: (repo) => (repo.host !== 'github.com' || keys.token === false ? undefined : keys.token === true ? TOKEN : keys.token),
      hosts: () => ({ hosts: new Map([['_root.lib/pyodide', fakeHost()]]), close: () => {} }),
    });
    const router = createRouter({ store, hosts: new Map([['_root.lib/pyodide', fakeHost()]]), library: [], sourceDrivers: [git] });
    const { port1, port2 } = new MessageChannel();
    closing.push(() => (port1.close(), port2.close()));
    serve(port2, router);
    return { client: new Client(port1), store };
  };
  const { client, store } = open();
  return { client, store, again: () => open().client, hub, first, clock, keys };
}

const add = (client: Client, request: object = {}) => client.unary(SOURCES_ADD, { kind: 'git', repo: 'https://github.com/Acme/Rates', ...request }) as Promise<Source>;
const sourceOf = async (client: Client) => ((await client.unary(SOURCES_LIST, {})) as ListSourcesResponse).sources.find(({ namespace }) => namespace === NAMESPACE)!;
const errorOf = (call: Promise<unknown>): Promise<RpcError> =>
  call.then(() => expect.unreachable('the call should have failed'), (e: unknown) => e as RpcError);

const bucket = { org: '_root', name: NAMESPACE, objectType: 'mq.dagboard.Dagboard' };
const pricing = (title: string) => ({
  '@type': 'mq.dagboard.Dagboard', dag: { nodes: { 1: fn(`${NAMESPACE}/fx.convert`, { x: t.float }, { '': t.float }) } }, tabs: [{ name: title }],
});
// Saves a dagboard, Pricing by default, into the source, with a tab named `title`
const save = (client: Client, title = 'Main', objectId = 'Pricing') => client.unary('mq.object_store.SimpleObjectStore/PutObject', { bucket, objectId, object: pricing(title) });
const tabOf = async (client: Client, objectId = 'Pricing') => {
  const { object } = await client.unary('mq.object_store.SimpleObjectStore/GetObject', { objectRef: { bucket, ref: { objectId } } }) as {
    object: { tabs: { name: string }[] };
  };
  return object.tabs[0]!.name;
};
const DGB = 'dagboards/Pricing.dgb';

// Has a tab's store fail every write after the one that moves the git source's record to a commit
// pushed other than `from`, as though the tab closed right after it. A commit not pushed yet has a
// base, the commit it's on top of. `stopped` says whether the tab has stopped
function stopAfterMove(store: ObjectStore, from: string): { stopped: () => boolean } {
  let stopped = false;
  type Records = { sources: { namespace: string; details?: { commit?: string; base?: string } }[] };
  const moves = (saves: SaveRequest[]) =>
    saves.some(({ id, object }) => id === SOURCE_RECORDS.id && (object as Records).sources.some(
      ({ namespace, details }) => namespace === NAMESPACE && details?.commit !== undefined && details.commit !== from && details.base === undefined,
    ));
  const until = async <T>(saves: SaveRequest[], write: () => Promise<T>): Promise<T> => {
    if (stopped) {
      throw new Error('The tab closed');
    }
    const done = await write();
    stopped = moves(saves);
    return done;
  };
  const [save, write] = [store.save.bind(store), store.write.bind(store)];
  store.save = (request, alsoDelete) => until([request], () => save(request, alsoDelete));
  store.write = (batch: WriteBatch) => until(batch.save ?? [], () => write(batch));
  return { stopped: () => stopped };
}

describe("a git source's access", () => {
  it('is read-write at a branch the user may push to, which its saves are pushed to', async () => {
    const w = world();

    const source = await add(w.client);

    expect(source).toMatchObject({ namespace: NAMESPACE, access: 'read-write', status: { writable: true, pushesTo: 'main', version: w.first } });
    // The token goes to the API alone, to ask whether it may push
    expect(w.hub.asked.filter(({ token }) => token !== undefined).map(({ request }) => request)).toEqual(['GET ', 'GET /branches/main']);
  });

  it('is read-only without a token, where the token may not push, and at a tag, which says why when asked for read-write', async () => {
    const without = world({ token: false });
    expect(await add(without.client)).toMatchObject({ access: 'read-only', status: { writable: false } });
    expect(without.hub.asked.every(({ token }) => token === undefined)).toBe(true);
    expect((await errorOf(add(world({ token: false }).client, { access: 'read-write' }))).message).toContain('only with your github.com token');

    const refused = world();
    refused.hub.push = false;
    expect(await add(refused.client)).toMatchObject({ access: 'read-only' });
    expect((await sourceOf(refused.client)).status).not.toHaveProperty('pushesTo');

    const tagged = world();
    expect(await add(tagged.client, { ref: 'v1.0.0' })).toMatchObject({ access: 'read-only', location: 'https://github.com/Acme/Rates at v1.0.0' });
    expect((await errorOf(add(world().client, { ref: 'v1.0.0', access: 'read-write' }))).message).toContain("v1.0.0 isn't a branch");
  });

  it("is found again on each read, once the host's last answer is ACCESS_FOR old, and refuses saves while read-only", async () => {
    const w = world();
    await add(w.client);
    w.hub.push = false;
    expect(await sourceOf(w.client)).toMatchObject({ access: 'read-write' });

    w.clock.at += ACCESS_FOR;
    expect(await sourceOf(w.client)).toMatchObject({ access: 'read-only', status: { writable: false } });
    expect(await errorOf(save(w.client))).toMatchObject({ code: Code.FAILED_PRECONDITION });
    expect(w.hub.branches.main).toBe(w.first);

    w.hub.push = true;
    w.clock.at += ACCESS_FOR;
    expect(await sourceOf(w.client)).toMatchObject({ access: 'read-write', status: { writable: true, pushesTo: 'main' } });
  });
});

describe('a save into a git source the user may push to', () => {
  it('is a commit on top of the source\'s commit, pushed to its branch, which the source moves to, pinned and trusted, in the other tabs too', async () => {
    const w = world();
    await add(w.client);

    await save(w.client);

    await expect.poll(() => w.hub.branches.main).not.toBe(w.first);
    const pushed = w.hub.branches.main!;
    expect(w.hub.commits.get(pushed)).toMatchObject({ parent: w.first, message: 'Save Pricing.dgb from Dagboard.ai\n' });
    const files = w.hub.files(pushed);
    expect(Object.keys(files).sort()).toEqual([DGB, ...Object.keys(FILES)].sort());
    expect(files['rates/fx/convert.py']).toBe(CONVERT);
    expect(files['README.md']).toBe(FILES['README.md']);
    await expect.poll(async () => (await sourceOf(w.client)).status.version).toBe(pushed);
    expect((await sourceOf(w.client)).status).not.toHaveProperty('error');
    // The pin is written with the record that moves the source to the commit
    expect(await readPinOf(w.store, NAMESPACE, pushed)).toMatchObject({ commit: pushed, trusted: expect.any(String) });

    const other = w.again();
    expect(await tabOf(other)).toBe('Main');
    expect((await sourceOf(other)).status.version).toBe(pushed);

    // The next save goes on top of the commit pushed
    await save(w.client, 'Second');
    await expect.poll(() => w.hub.commits.get(w.hub.branches.main!)?.parent).toBe(pushed);
    expect(w.hub.files(w.hub.branches.main!)[DGB]).toContain('Second');
  });

  it('moves the source to the commit pushed only with its trusted pin, even where the tab stops right after the move', async () => {
    const w = world();
    await add(w.client);
    const tab = stopAfterMove(w.store, w.first);

    await save(w.client);

    await expect.poll(tab.stopped).toBe(true);
    const pushed = w.hub.branches.main!;
    expect(pushed).not.toBe(w.first);
    const other = w.again();
    expect((await sourceOf(other)).status.version).toBe(pushed);
    expect(await readPinOf(w.store, NAMESPACE, pushed)).toMatchObject({ commit: pushed, trusted: expect.any(String) });
  });

  it('is kept when its push fails, which the status says, opens there after a reload, and is pushed on a later read', async () => {
    const w = world();
    await add(w.client);
    w.hub.down = true;

    await save(w.client);

    await expect.poll(async () => (await sourceOf(w.client)).status.error).toContain('kept to push again');
    const source = await sourceOf(w.client);
    expect(source.status.version).not.toBe(w.first);
    expect(w.hub.branches.main).toBe(w.first);
    // Another tab, as after a reload, opens the save from the workspace's git objects
    const other = w.again();
    expect(await tabOf(other)).toBe('Main');
    expect((await sourceOf(other)).status.version).toBe(source.status.version);

    w.hub.down = false;
    await expect.poll(async () => (await sourceOf(w.client)).status.error, { timeout: 5_000 }).toBeUndefined();
    const pushed = w.hub.branches.main!;
    expect(w.hub.commits.get(pushed)).toMatchObject({ parent: w.first });
    expect(w.hub.files(pushed)[DGB]).toContain('Main');
    await expect.poll(async () => (await sourceOf(w.client)).status.version).toBe(pushed);
  });

  it("asks for the host's token while its saves wait for one, as after a reload that forgot it, and pushes them once given", async () => {
    const w = world();
    await add(w.client);
    expect((await sourceOf(w.client)).status.askToken).toBeUndefined();
    // A save its push couldn't send, kept to push again
    w.hub.down = true;
    await save(w.client);
    await expect.poll(async () => (await sourceOf(w.client)).status.error).toContain('kept to push again');
    // Another tab, as after a reload, whose window has no token for the host. The host stays down
    // for requests with a token until then, so the first tab's tries to push again fail meanwhile
    w.keys.token = false;
    const other = w.again();
    await expect.poll(async () => (await sourceOf(other)).status.askToken).toEqual({ host: 'github.com', to: 'push' });
    expect((await sourceOf(other)).status.error).toBe("Your saves aren't pushed to main: give your github.com token to push them");
    expect(w.hub.branches.main).toBe(w.first);

    // The window gives the token: the push is tried again with it, and the source says nothing of the wait meanwhile
    w.hub.down = false;
    w.keys.token = true;
    const given = await sourceOf(other);
    expect(given.status.askToken).toBeUndefined();
    expect(given.status.error).toBeUndefined();
    await expect.poll(() => w.hub.branches.main, { timeout: 5_000 }).not.toBe(w.first);
    expect(w.hub.files(w.hub.branches.main!)[DGB]).toContain('Main');
  });

  it("stays read-write after a reload that forgot the host's token, which it asks for, though no save waits", async () => {
    const w = world();
    await add(w.client);
    // Another tab, as after a reload, whose window has no token for the host
    w.keys.token = false;
    const other = w.again();

    const asking = await sourceOf(other);
    expect(asking).toMatchObject({ access: 'read-write', status: { writable: true, pushesTo: 'main', askToken: { host: 'github.com', to: 'push' } } });
    expect(asking.status).not.toHaveProperty('error');
    // The record keeps the access, so the next tab asks too
    expect((await sourceOf(w.again())).status.askToken).toEqual({ host: 'github.com', to: 'push' });

    w.keys.token = true;
    const given = await sourceOf(other);
    expect(given).toMatchObject({ access: 'read-write', status: { writable: true } });
    expect(given.status).not.toHaveProperty('askToken');
  });

  it("asks for a new token in place of one the host refused, keeps the saves meanwhile, and pushes them with the new one", async () => {
    const w = world();
    await add(w.client);
    // The token expired: the host refuses it, which says nothing of what the user may do
    w.keys.token = 'an-expired-token';
    expect(await sourceOf(w.client)).toMatchObject({
      access: 'read-write', status: { writable: true, askToken: { host: 'github.com', to: 'push', refused: true } },
    });

    await save(w.client);
    await expect.poll(async () => (await sourceOf(w.client)).status.error).toContain('github.com refused your token');
    expect((await sourceOf(w.client)).status.askToken).toEqual({ host: 'github.com', to: 'push', refused: true });
    expect(w.hub.branches.main).toBe(w.first);

    // The window gives a new token: the refusal goes at once, and the saves are pushed with it
    w.keys.token = true;
    const given = await sourceOf(w.client);
    expect(given.status).not.toHaveProperty('askToken');
    expect(given.status).not.toHaveProperty('error');
    await expect.poll(() => w.hub.branches.main, { timeout: 5_000 }).not.toBe(w.first);
    expect(w.hub.files(w.hub.branches.main!)[DGB]).toContain('Main');
  });

  it("gives Share the repo's branch at the commit pushed, which a save not pushed yet doesn't count as in", async () => {
    const w = world();
    await add(w.client);
    const share = (dagboard: string) => w.client.unary(STORAGE_SHARE, { dagboard, bucket: NAMESPACE }) as Promise<ShareCheck>;

    await save(w.client);
    await expect.poll(() => w.hub.branches.main).not.toBe(w.first);
    const pushed = w.hub.branches.main!;
    expect(await share('Pricing')).toEqual({
      where: 'repo', repo: { host: 'github.com', path: 'Acme/Rates', branch: 'main' }, access: 'granted', saved: true, commit: pushed,
    });
    expect(await share('Other')).toMatchObject({ saved: false, commit: pushed });

    w.hub.down = true;
    await save(w.client, 'Second', 'Next');
    expect(await share('Next')).toMatchObject({ where: 'repo', saved: false, commit: pushed });
  });

  it("says GitHub's rules refused it, not that the branch has new commits, on a protected branch, and is pushed once they allow it", async () => {
    const w = world();
    await add(w.client);
    w.hub.protect = true;

    await save(w.client);

    await expect.poll(async () => (await sourceOf(w.client)).status.error).toContain('Protected branch update failed for refs/heads/main');
    const { error } = (await sourceOf(w.client)).status;
    expect(error).toContain('kept to push again');
    expect(error).not.toContain('has new commits');
    expect(w.hub.branches.main).toBe(w.first);

    w.hub.protect = false;
    await expect.poll(async () => (await sourceOf(w.client)).status.error, { timeout: 5_000 }).toBeUndefined();
    expect(w.hub.commits.get(w.hub.branches.main!)).toMatchObject({ parent: w.first });
  });

  it("is refused on a branch with others' commits, whose update, once applied, carries it on top of them", async () => {
    const w = world();
    await add(w.client);
    await save(w.client);
    await expect.poll(() => w.hub.branches.main).not.toBe(w.first);
    const pushed = w.hub.branches.main!;
    // Someone else changes the brick and the dagboard pushed
    const pricingFile = w.hub.files(pushed)[DGB]!;
    const theirs = w.hub.commit({ ...w.hub.files(pushed), 'rates/fx/convert.py': CONVERT_2, [DGB]: pricingFile.replace('"Main"', '"Theirs"') }, 'Triple it\n', pushed);
    w.hub.branches.main = theirs;

    await save(w.client, 'Costs', 'Costs');

    await expect.poll(async () => (await sourceOf(w.client)).status.error).toContain('has new commits');
    expect(w.hub.branches.main).toBe(theirs);
    const review = await w.client.unary(SOURCES_REVIEW_UPDATE, { namespace: NAMESPACE }) as SourceUpdateReview;
    expect(review).toMatchObject({ from: pushed, to: theirs, commits: ['Triple it\n'] });

    await w.client.unary(SOURCES_APPLY_UPDATE, { namespace: NAMESPACE, version: theirs });

    await expect.poll(() => w.hub.commits.get(w.hub.branches.main!)?.parent).toBe(theirs);
    // The save not pushed goes on top of their commits, and the one pushed before leaves theirs as they are
    const files = w.hub.files(w.hub.branches.main!);
    expect(files['rates/fx/convert.py']).toBe(CONVERT_2);
    expect(files[DGB]).toContain('Theirs');
    expect(files['dagboards/Costs.dgb']).toContain('Costs');
    expect(w.hub.commits.get(w.hub.branches.main!)!.message).toBe('Save Costs.dgb from Dagboard.ai\n');
    await expect.poll(async () => (await sourceOf(w.client)).status.version).toBe(w.hub.branches.main);
    expect((await sourceOf(w.client)).status).not.toHaveProperty('error');
    expect(await tabOf(w.client)).toBe('Theirs');
    expect(await tabOf(w.client, 'Costs')).toBe('Costs');
  });

  it("says which of its files the saves not pushed yet change too, whose versions the update keeps, with their diff from them", async () => {
    const w = world();
    await add(w.client);
    await save(w.client);
    await expect.poll(() => w.hub.branches.main).not.toBe(w.first);
    const pushed = w.hub.branches.main!;
    // Someone else renames the dagboard's tab and changes the brick, and the user renames the tab too
    const pricingFile = w.hub.files(pushed)[DGB]!;
    const theirs = w.hub.commit({ ...w.hub.files(pushed), 'rates/fx/convert.py': CONVERT_2, [DGB]: pricingFile.replace('"Main"', '"Theirs"') }, 'Their tab\n', pushed);
    w.hub.branches.main = theirs;
    await save(w.client, 'Mine');
    await expect.poll(async () => (await sourceOf(w.client)).status.error).toContain('has new commits');

    const review = await w.client.unary(SOURCES_REVIEW_UPDATE, { namespace: NAMESPACE }) as SourceUpdateReview;
    const dagboard = review.files.find(({ path }) => path === DGB)!;
    expect(dagboard).toMatchObject({ change: 'changed', kept: true });
    expect(dagboard.diff).toContain('-        "name": "Mine"');
    expect(dagboard.diff).toContain('+        "name": "Theirs"');
    expect(review.files.find(({ path }) => path === 'rates/fx/convert.py')).not.toHaveProperty('kept');

    // As it said, the update keeps the user's version, on top of their commit
    await w.client.unary(SOURCES_APPLY_UPDATE, { namespace: NAMESPACE, version: theirs });
    await expect.poll(() => w.hub.commits.get(w.hub.branches.main!)?.parent).toBe(theirs);
    expect(w.hub.files(w.hub.branches.main!)[DGB]).toContain('"Mine"');
    expect(w.hub.files(w.hub.branches.main!)['rates/fx/convert.py']).toBe(CONVERT_2);
  });
});
