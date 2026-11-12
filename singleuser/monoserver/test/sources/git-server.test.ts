// A repo on a git server by its URL as a git source, through the port router as
// backend-worker calls it, over git's own upload-pack (git-server-fake.ts) with the server's token:
// it's added by its URL at the default branch, a branch or a tag, under a local name, since a
// server's URL isn't the same for everyone, and opens as a folder named by its URL. Adding it names
// the server for its client; its update's review reads the newest commit, and its commit opens from
// the workspace's git objects with no request at all. A server that refuses the token says so.

import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { Client, Code, serve, type RpcError } from '@microquant/contracts/rpc';
import { SOURCES_ADD, SOURCES_APPLY_UPDATE, SOURCES_LIST, SOURCES_REVIEW_UPDATE, type ListSourcesResponse, type Source, type SourceUpdateReview } from '@microquant/contracts/sources';
import type { StorageRepo } from '@microquant/contracts/storage';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pyprojectText } from '../../src/bundles/repo.ts';
import { createRouter } from '../../src/router.ts';
import { GitSources } from '../../src/sources/index.ts';
import { ObjectStore } from '../../src/store/index.ts';
import type { Repos } from '../../src/store/repo/index.ts';
import { brickMeta, t } from '../engine/builders.ts';
import { FakeHost } from '../hosts/fake-host.ts';
import { FakeGitServer } from '../store/git-server-fake.ts';

const CONVERT = 'def handle(x):\n    return x * 2\n';
const CONVERT_2 = 'def handle(x):\n    return x * 3\n';
const FILES = { 'pyproject.toml': pyprojectText('rates'), 'rates/fx.py': CONVERT };

let server: FakeGitServer;
const closing: (() => void)[] = [];
beforeEach(() => {
  server = new FakeGitServer();
});
afterEach(() => {
  closing.splice(0).forEach((close) => close());
  server.close();
});

const BRICK = brickMeta({ x: t.float }, { '': t.float });
const fakeHost = () => new FakeHost({ code: {}, metadata: () => BRICK });

// A router over a workspace in IndexedDB, with the git driver over the fake server's client, which
// holds the server's token as the window gives the monoserver the user's; again() is the next start
function world() {
  const indexedDB = new IDBFactory();
  const open = (repos: Repos) => {
    const store = new ObjectStore({ indexedDB, persist: async () => true });
    closing.push(() => store.close());
    const sources = new GitSources({ library: [], servers: repos, hosts: () => ({ hosts: new Map([['_root.lib/pyodide', fakeHost()]]), close: () => {} }) });
    const router = createRouter({ store, hosts: new Map([['_root.lib/pyodide', fakeHost()]]), library: [], sourceDrivers: [sources] });
    const { port1, port2 } = new MessageChannel();
    closing.push(() => (port1.close(), port2.close()));
    serve(port2, router);
    return new Client(port1);
  };
  const repos = server.repos();
  return { client: open(repos), repos, again: (options?: { token?: boolean }) => open(server.repos(options)) };
}

const urlOf = (repo: StorageRepo) => `${server.host}/${repo.path}`;
const add = (client: Client, repo: string, ref?: string) => client.unary(SOURCES_ADD, { kind: 'git', repo, ...(ref !== undefined && { ref }) }) as Promise<Source>;
const list = async (client: Client) => ((await client.unary(SOURCES_LIST, {})) as ListSourcesResponse).sources;
const errorOf = (call: Promise<unknown>): Promise<RpcError> =>
  call.then(() => expect.unreachable('the call should have failed'), (e: unknown) => e as RpcError);
const code = async (client: Client, functionId: string) => ((await client.unary('mq.faasd.FunctionService/GetFunction', { functionId })) as { code: string }).code;

describe('a repo on a git server as a git source', () => {
  it("is added by its URL, at the default branch, under its library's name, untrusted and read-only", async () => {
    const repo = server.repo('ada/rates.git', FILES);
    const w = world();

    const source = await add(w.client, urlOf(repo));

    expect(source).toMatchObject({
      namespace: 'rates', kind: 'git', access: 'read-only', untrusted: true, published: false, title: 'ada/rates',
      location: 'http://localhost:3000/ada/rates.git at main',
    });
    expect(await code(w.client, 'rates/fx')).toBe(CONVERT);
    expect(server.requests).toEqual([
      'GET /ada/rates.git/info/refs?service=git-upload-pack', 'GET /ada/rates.git/info/refs?service=git-upload-pack', 'POST /ada/rates.git/git-upload-pack',
    ]);
  });

  it('is added at a branch, or at a tag, annotated or not', async () => {
    const repo = server.repo('ada/rates.git', FILES);
    const first = server.head(repo)!;
    server.tag(repo, 'v1.0.0', first, 'One');
    server.tag(repo, 'light', first);
    server.commit({ ...repo, branch: 'next' }, 'Triple', { 'rates/fx.py': CONVERT_2 });
    const w = world();

    expect(await add(w.client, urlOf(repo), 'next')).toMatchObject({ location: 'http://localhost:3000/ada/rates.git at next', status: { version: server.head({ ...repo, branch: 'next' }) } });
    expect(await code(w.client, 'rates/fx')).toBe(CONVERT_2);
    for (const tag of ['v1.0.0', 'light']) {
      expect(await add(w.client, urlOf(repo), tag)).toMatchObject({ location: `http://localhost:3000/ada/rates.git at ${tag}`, status: { version: first } });
    }
    expect((await errorOf(add(w.client, urlOf(repo), 'nope'))).code).toBe(Code.NOT_FOUND);
  });

  it("reviews its update from the server, and opens its commit from the workspace's git objects on the next start, with no request", async () => {
    const repo = server.repo('ada/rates.git', FILES);
    const first = server.head(repo)!;
    const w = world();
    await add(w.client, urlOf(repo));
    const second = server.commit(repo, 'Triple', { 'rates/fx.py': CONVERT_2 });

    const review = await w.client.unary(SOURCES_REVIEW_UPDATE, { namespace: 'rates' }) as SourceUpdateReview;
    expect(review).toMatchObject({ from: first, to: second, files: [{ path: 'rates/fx.py', change: 'changed' }] });
    expect(await w.client.unary(SOURCES_APPLY_UPDATE, { namespace: 'rates', version: second })).toMatchObject({ status: { version: second } });
    expect(await code(w.client, 'rates/fx')).toBe(CONVERT_2);

    server.requests.length = 0;
    const later = w.again();
    expect(await code(later, 'rates/fx')).toBe(CONVERT_2);
    expect(server.requests).toEqual([]);
  });

  it('leaves out its symbolic links, which hold only the paths they point to, and opens its commit without them on the next start', async () => {
    const repo = server.repo('ada/rates.git', FILES);
    const w = world();
    await add(w.client, urlOf(repo));
    const linked = server.commit(repo, 'Link', { 'rates/fx.py': CONVERT_2 }, { 'rates/shared.py': '../../shared/convert.py', 'data/rates.csv': '/home/ada/rates.csv' });

    const review = await w.client.unary(SOURCES_REVIEW_UPDATE, { namespace: 'rates' }) as SourceUpdateReview;
    expect(review.files.map(({ path, change }) => [path, change])).toEqual([['rates/fx.py', 'changed']]);
    await w.client.unary(SOURCES_APPLY_UPDATE, { namespace: 'rates', version: linked });
    expect(await code(w.client, 'rates/fx')).toBe(CONVERT_2);

    server.requests.length = 0;
    expect(await code(w.again(), 'rates/fx')).toBe(CONVERT_2);
    expect(server.requests).toEqual([]);
  });

  it('says so when the server refuses the token, or a repo or a URL that it can\'t be', async () => {
    const repo = server.repo('ada/rates.git', FILES);
    const w = world();
    // The server's token changed since the window gave it
    server.token = 'server-token-2';

    expect((await errorOf(add(w.client, urlOf(repo)))).code).toBe(Code.UNAUTHENTICATED);
    server.token = undefined;
    expect((await errorOf(add(w.client, `${server.host}/ada/missing.git`))).code).toBe(Code.NOT_FOUND);
    expect((await errorOf(add(w.client, 'http://192.168.1.20:3000/ada/rates.git'))).code).toBe(Code.INVALID_ARGUMENT);
    expect((await list(w.client)).map(({ namespace }) => namespace)).toEqual(['workspace']);
  });

  it("asks for the server's token in place once a review finds the server refused it, until the window gives another", async () => {
    const repo = server.repo('ada/rates.git', FILES);
    const w = world();
    await add(w.client, urlOf(repo));
    expect((await list(w.client))[1]?.status).not.toHaveProperty('askToken');
    // The server's token changed since the window gave it
    server.token = 'server-token-2';
    server.commit(repo, 'Triple', { 'rates/fx.py': CONVERT_2 });

    const err = await errorOf(w.client.unary(SOURCES_REVIEW_UPDATE, { namespace: 'rates' }));
    expect(err.code).toBe(Code.UNAUTHENTICATED);
    expect(err.message).toBe('http://localhost:3000 refused your token: it may be wrong or expired. Give a new one to read http://localhost:3000/ada/rates.git');
    expect((await list(w.client))[1]?.status.askToken).toEqual({ host: server.host, to: 'read', refused: true });

    // The window gives the new token: the source asks no more, and its review goes through
    w.repos.setToken(server.host, 'server-token-2');
    expect((await list(w.client))[1]?.status).not.toHaveProperty('askToken');
    expect(await w.client.unary(SOURCES_REVIEW_UPDATE, { namespace: 'rates' })).toMatchObject({ files: [{ path: 'rates/fx.py', change: 'changed' }] });
  });

  it("is read with its repo's own token in place of the server's, lists its repo, and asks for a new one of its own once the server refuses it", async () => {
    const repo = server.repo('ada/rates.git', FILES);
    const w = world();
    // The server's token the window gave reaches no repo: the repo's own does
    const own = server.token!;
    w.repos.setToken(server.host, 'a-token-for-other-repos');
    w.repos.setSourceToken({ host: server.host, path: 'ada/rates.git' }, own);

    expect(await add(w.client, urlOf(repo))).toMatchObject({ namespace: 'rates' });
    expect((await list(w.client))[1]).toMatchObject({ repo: { host: server.host, path: 'ada/rates.git' } });
    expect((await list(w.client))[1]?.status).not.toHaveProperty('askToken');

    // The server refuses the repo's own token: the source asks for its own, and the server's stays
    server.token = 'server-token-2';
    server.commit(repo, 'Triple', { 'rates/fx.py': CONVERT_2 });
    expect((await errorOf(w.client.unary(SOURCES_REVIEW_UPDATE, { namespace: 'rates' }))).code).toBe(Code.UNAUTHENTICATED);
    expect((await list(w.client))[1]?.status.askToken).toEqual({ host: server.host, to: 'read', refused: true });
    expect(w.repos.token(server.host)).toBe('a-token-for-other-repos');

    w.repos.setSourceToken({ host: server.host, path: 'ada/rates.git' }, 'server-token-2');
    expect((await list(w.client))[1]?.status).not.toHaveProperty('askToken');
    expect(await w.client.unary(SOURCES_REVIEW_UPDATE, { namespace: 'rates' })).toMatchObject({ files: [{ path: 'rates/fx.py', change: 'changed' }] });
  });

  it("asks for the server's token in place once a review finds the server asks for one the window didn't give, as on a new start", async () => {
    const repo = server.repo('ada/rates.git', FILES);
    const w = world();
    await add(w.client, urlOf(repo));
    const later = w.again({ token: false });

    const err = await errorOf(later.unary(SOURCES_REVIEW_UPDATE, { namespace: 'rates' }));
    expect(err.code).toBe(Code.UNAUTHENTICATED);
    expect(err.message).toBe('http://localhost:3000 asks for a token to read http://localhost:3000/ada/rates.git: give your token for it');
    expect((await list(later))[1]?.status.askToken).toEqual({ host: server.host, to: 'read' });
  });
});
