// A private repo as a git source, through the port router as backend-worker calls it, on a
// fake GitHub that answers Acme/Secret only with the user's token, and its files only through its
// contents API: the app asks with no token first, and sends the token once GitHub says it has no
// public repo of that name, to that repo alone; the source says it's private, its update's review
// and its library's versions read it with the token, and its commit opens from the workspace's git
// objects with no token at all. A public repo its owner makes private later is read with the token
// too. Without a token, or with one GitHub refuses, it says what to give.

import 'fake-indexeddb/auto';
import { createHash } from 'node:crypto';
import { IDBFactory } from 'fake-indexeddb';
import type { HostedRepo } from '@microquant/contracts/bundles';
import { Client, Code, serve, type RpcError } from '@microquant/contracts/rpc';
import {
  SOURCES_ADD, SOURCES_GIT_VERSIONS, SOURCES_LIST, SOURCES_REVIEW_UPDATE, type GitVersions, type ListSourcesResponse, type Source,
  type SourceUpdateReview,
} from '@microquant/contracts/sources';
import { afterEach, describe, expect, it } from 'vitest';
import type { Fetch, HostRoots } from '../../src/bundles/git-hosts.ts';
import { pyprojectText } from '../../src/bundles/repo.ts';
import { createRouter } from '../../src/router.ts';
import { GitSources } from '../../src/sources/index.ts';
import { ObjectStore } from '../../src/store/index.ts';
import { Repos } from '../../src/store/repo/index.ts';
import { brickMeta, t } from '../engine/builders.ts';
import { FakeHost } from '../hosts/fake-host.ts';

const NAMESPACE = 'github.com/acme/secret';
const TOKEN = 'github-token-1';
const FIRST = 'a'.repeat(40);
const SECOND = 'b'.repeat(40);
const CONVERT = 'def handle(x):\n    return x * 2\n';
const CONVERT_2 = 'def handle(x):\n    return x * 3\n';

const encode = (text: string) => new TextEncoder().encode(text);
const blobSha = (bytes: Uint8Array) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

const COMMITS: Record<string, { message: string; parent?: string; files: Map<string, Uint8Array> }> = {
  [FIRST]: { message: 'Secret rates', files: new Map([['pyproject.toml', encode(pyprojectText('secret'))], ['secret/fx.py', encode(CONVERT)]]) },
  [SECOND]: { message: 'Triple', parent: FIRST, files: new Map([['pyproject.toml', encode(pyprojectText('secret'))], ['secret/fx.py', encode(CONVERT_2)]]) },
};

const ROOTS: HostRoots = { githubApi: 'https://api.github.test', githubRaw: 'https://raw.github.test', gitlabApi: 'https://gitlab.test/api/v4' };
const API = `${ROOTS.githubApi}/repos/Acme/Secret`;
const PUBLIC = `${ROOTS.githubApi}/repos/Acme/Open`;

interface Asked {
  url: string;
  token?: string;
}

// GitHub's API for Acme/Secret, a private repo, which it answers only for the token it accepts, and
// as missing otherwise, as GitHub does, and for Acme/Open, a public one at FIRST, with raw files,
// until its owner makes it private, `open.hidden`, when it answers as Acme/Secret does
function github(branches: Record<string, string>, accepted: { token?: string }, open: { hidden: boolean }) {
  const asked: Asked[] = [];
  const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
  const missing = () => new Response('{"message":"Not Found"}', { status: 404 });
  const fetch: Fetch = async (sent, init) => {
    const token = init?.headers?.Authorization?.replace(/^Bearer /, '');
    asked.push({ url: sent, ...(token !== undefined && { token }) });
    if (token !== undefined && token !== accepted.token) {
      return new Response('{"message":"Bad credentials"}', { status: 401 });
    }
    // GitHub's names of owners and repos ignore case
    const url = sent.replace(/\/repos\/acme\/secret/i, '/repos/Acme/Secret').replace(/\/repos\/acme\/open/i, '/repos/Acme/Open');
    const raw = `${ROOTS.githubRaw}/Acme/Open/${FIRST}/`;
    if (!open.hidden && url.startsWith(raw) && COMMITS[FIRST]!.files.has(url.slice(raw.length))) {
      const bytes = COMMITS[FIRST]!.files.get(url.slice(raw.length))!;
      return new Response(bytes.slice(), { headers: { 'Content-Length': String(bytes.length) } });
    }
    const [api, visible] = url.startsWith(PUBLIC) ? [PUBLIC, !open.hidden || token !== undefined] : [API, token !== undefined];
    if (!visible || !url.startsWith(api)) {
      return missing();
    }
    if (url === api) {
      return json({ default_branch: 'main' });
    }
    if (url === `${api}/tags?per_page=100`) {
      return json([{ name: 'v1.0.0', commit: { sha: FIRST } }]);
    }
    if (url.startsWith(`${api}/commits/`)) {
      const ref = decodeURIComponent(url.slice(`${api}/commits/`.length));
      const commit = (api === PUBLIC ? { main: FIRST } : branches)[ref] ?? (ref in COMMITS ? ref : undefined);
      return commit === undefined ? new Response('{"message":"No commit found for SHA"}', { status: 422 }) : new Response(commit);
    }
    const compare = /\/compare\/([0-9a-f]+)\.\.\.([0-9a-f]+)$/.exec(url);
    if (compare !== null) {
      const messages: string[] = [];
      for (let at: string | undefined = compare[2]; at !== undefined && at !== compare[1]; at = COMMITS[at]?.parent) {
        messages.unshift(COMMITS[at]!.message);
      }
      return json({ commits: messages.map((message) => ({ commit: { message } })) });
    }
    for (const [commit, { files }] of Object.entries(COMMITS)) {
      if (url === `${api}/git/trees/${commit}?recursive=1`) {
        return json({ truncated: false, tree: [...files].map(([path, bytes]) => ({ path, type: 'blob', size: bytes.length, mode: '100644', sha: blobSha(bytes) })) });
      }
      // A private repo's files come raw through the contents API
      const contents = /\/contents\/(.+)\?ref=([0-9a-f]{40})$/.exec(url);
      const bytes = contents !== null && contents[2] === commit && init?.headers?.Accept === 'application/vnd.github.raw+json'
        ? files.get(decodeURIComponent(contents[1]!)) : undefined;
      if (bytes !== undefined) {
        return new Response(bytes.slice(), { headers: { 'Content-Length': String(bytes.length) } });
      }
    }
    return missing();
  };
  return { fetch, asked };
}

const closing: (() => void)[] = [];
afterEach(() => closing.splice(0).forEach((close) => close()));

const BRICK = brickMeta({ x: t.float }, { '': t.float });
const fakeHost = () => new FakeHost({ code: {}, metadata: () => BRICK });

// A router over a workspace in IndexedDB, with the git driver over the fake GitHub, which holds
// `tokens.github`, as the window gives the monoserver the user's token, or the repos' `tokens`
function world({ token, tokens }: { token?: string; tokens?: (repo: HostedRepo) => string | undefined } = {}) {
  const indexedDB = new IDBFactory();
  const branches: Record<string, string> = { main: FIRST };
  const accepted = { token: TOKEN };
  const held: { token?: string } = { ...(token !== undefined && { token }) };
  const openRepo = { hidden: false };
  const { fetch, asked } = github(branches, accepted, openRepo);
  const open = () => {
    const store = new ObjectStore({ indexedDB, persist: async () => true });
    closing.push(() => store.close());
    const git = new GitSources({
      git: { fetch, roots: ROOTS }, library: [], tokens: tokens ?? ((repo) => (repo.host === 'github.com' ? held.token : undefined)),
      hosts: () => ({ hosts: new Map([['_root.lib/pyodide', fakeHost()]]), close: () => {} }),
    });
    const router = createRouter({ store, hosts: new Map([['_root.lib/pyodide', fakeHost()]]), library: [], sourceDrivers: [git] });
    const { port1, port2 } = new MessageChannel();
    closing.push(() => (port1.close(), port2.close()));
    serve(port2, router);
    return new Client(port1);
  };
  return { client: open(), again: open, branches, accepted, held, asked, openRepo };
}

const add = (client: Client, repo = 'https://github.com/Acme/Secret') => client.unary(SOURCES_ADD, { kind: 'git', repo }) as Promise<Source>;
const list = async (client: Client) => ((await client.unary(SOURCES_LIST, {})) as ListSourcesResponse).sources;
const errorOf = (call: Promise<unknown>): Promise<RpcError> =>
  call.then(() => expect.unreachable('the call should have failed'), (e: unknown) => e as RpcError);
const code = async (client: Client, functionId: string) => ((await client.unary('mq.faasd.FunctionService/GetFunction', { functionId })) as { code: string }).code;

describe('a private repo as a git source', () => {
  it("is added with the user's token, once GitHub says it has no public repo of that name, and says it's private", async () => {
    const w = world({ token: TOKEN });

    expect(await add(w.client)).toMatchObject({
      namespace: NAMESPACE, kind: 'git', access: 'read-only', untrusted: true, private: true, location: 'https://github.com/Acme/Secret at main, a private repo',
    });
    expect(await code(w.client, `${NAMESPACE}/fx`)).toBe(CONVERT);
    // Asked with no token first, then whether the repo is public, and then with the token, through the API alone
    expect(w.asked.slice(0, 3)).toEqual([{ url: API }, { url: API }, { url: API, token: TOKEN }]);
    expect(w.asked.slice(3).every(({ token }) => token === TOKEN)).toBe(true);
    expect(w.asked.some(({ url }) => url.startsWith(ROOTS.githubRaw))).toBe(false);
    expect(w.asked.filter(({ url }) => url.includes('/contents/')).map(({ url }) => url)).toEqual([
      `${API}/contents/pyproject.toml?ref=${FIRST}`, `${API}/contents/secret/fx.py?ref=${FIRST}`,
    ]);
    expect((await list(w.client))[1]).toMatchObject({ namespace: NAMESPACE, private: true });
  });

  it('reads a public repo with no token, and sends it only to ask whether the user may push', async () => {
    const w = world({ token: TOKEN });

    const source = await add(w.client, 'https://github.com/Acme/Open');

    expect(source).not.toHaveProperty('private');
    expect(source.location).toBe('https://github.com/Acme/Open at main');
    expect(source.access).toBe('read-only');
    expect(w.asked.length).toBeGreaterThan(0);
    expect(w.asked.filter(({ token }) => token !== undefined).map(({ url }) => url)).toEqual([PUBLIC]);
  });

  it("says to give a token for a repo GitHub doesn't show without one, and asks with none", async () => {
    const w = world();

    const err = await errorOf(add(w.client));

    expect(err.code).toBe(Code.NOT_FOUND);
    expect(err.message).toContain('for a private repo, add it as a source with your token for github.com');
    expect(w.asked.every(({ token }) => token === undefined)).toBe(true);
    expect(await list(w.client)).toHaveLength(1);
  });

  it("reviews its update with the token, and opens its commit from the workspace's git objects without one", async () => {
    const w = world({ token: TOKEN });
    await add(w.client);
    w.branches.main = SECOND;
    const asked = w.asked.length;

    const review = await w.client.unary(SOURCES_REVIEW_UPDATE, { namespace: NAMESPACE }) as SourceUpdateReview;

    expect(review).toMatchObject({ from: FIRST, to: SECOND, commits: ['Triple'] });
    // Its record says it's private, so it asks with the token alone
    expect(w.asked.slice(asked).every(({ token }) => token === TOKEN)).toBe(true);

    // The next start, before the window gives the token again
    delete w.held.token;
    const later = w.again();
    const before = w.asked.length;
    expect(await code(later, `${NAMESPACE}/fx`)).toBe(CONVERT);
    expect(w.asked.slice(before)).toEqual([]);
    const err = await errorOf(later.unary(SOURCES_REVIEW_UPDATE, { namespace: NAMESPACE }));
    expect(err.code).toBe(Code.UNAUTHENTICATED);
    expect(err.message).toBe('github.com/Acme/Secret is a private repo: give your github.com token to read it');
  });

  it('reviews a public repo its owner made private since, with the token, and without one says the host shows none', async () => {
    const w = world({ token: TOKEN });
    expect(await add(w.client, 'https://github.com/Acme/Open')).not.toHaveProperty('private');
    w.openRepo.hidden = true;
    const asked = w.asked.length;

    const review = await w.client.unary(SOURCES_REVIEW_UPDATE, { namespace: 'github.com/acme/open' }) as SourceUpdateReview;

    expect(review).toMatchObject({ from: FIRST, to: FIRST, commits: [], files: [] });
    // Asked with no token first, then whether the repo is public, and then with the token
    expect(w.asked.slice(asked, asked + 3)).toEqual([{ url: `${PUBLIC}/commits/main` }, { url: PUBLIC }, { url: `${PUBLIC}/commits/main`, token: TOKEN }]);

    delete w.held.token;
    const err = await errorOf(w.client.unary(SOURCES_REVIEW_UPDATE, { namespace: 'github.com/acme/open' }));
    expect(err.code).toBe(Code.NOT_FOUND);
  });

  it("lists its library's versions with the token", async () => {
    const w = world({ token: TOKEN });
    await add(w.client);
    const asked = w.asked.length;

    const versions = await w.client.unary(SOURCES_GIT_VERSIONS, { repo: NAMESPACE }) as GitVersions;

    expect(versions).toMatchObject({ repo: NAMESPACE, tags: [{ name: 'v1.0.0', commit: FIRST }], head: { branch: 'main', commit: FIRST } });
    expect(w.asked.slice(asked).filter(({ token }) => token === TOKEN).length).toBeGreaterThan(0);
  });

  it("is read with its own token, ahead of the host's, which syncs keep", async () => {
    const repos = new Repos();
    const w = world({ tokens: (repo) => repos.sourceToken(repo) });
    // The host's token can't see Acme/Secret: GitHub refuses it
    repos.setToken('github.com', 'workspace-sync-token');
    repos.setSourceToken({ host: 'github.com', path: 'Acme/Secret' }, TOKEN);

    expect(await add(w.client)).toMatchObject({ namespace: NAMESPACE, private: true, repo: { host: 'github.com', path: expect.stringMatching(/^acme\/secret$/i) } });
    expect(w.asked.filter(({ token }) => token !== undefined).every(({ token }) => token === TOKEN)).toBe(true);
    expect(repos.token('github.com')).toBe('workspace-sync-token');

    // Another repo is read with the host's
    const asked = w.asked.length;
    await add(w.client, 'https://github.com/Acme/Open');
    expect(new Set(w.asked.slice(asked).flatMap(({ token }) => (token === undefined ? [] : [token])))).toEqual(new Set(['workspace-sync-token']));
  });

  it('stops with UNAUTHENTICATED once GitHub refuses the token', async () => {
    const w = world({ token: TOKEN });
    await add(w.client);
    w.branches.main = SECOND;
    w.accepted.token = 'github-token-2';

    const err = await errorOf(w.client.unary(SOURCES_REVIEW_UPDATE, { namespace: NAMESPACE }));

    expect(err.code).toBe(Code.UNAUTHENTICATED);
    expect(err.message).toBe('github.com refused your token: it may be wrong or expired. Give a new one.');
  });

  it('asks for its token in place once the window gives none, as after a reload, or one GitHub refuses', async () => {
    const w = world({ token: TOKEN });
    await add(w.client);
    expect((await list(w.client))[1]?.status).not.toHaveProperty('askToken');

    // Another tab, as after a reload that forgot the token: the commit opens from the git objects
    delete w.held.token;
    expect((await list(w.again()))[1]).toMatchObject({ namespace: NAMESPACE, access: 'read-only', status: { askToken: { host: 'github.com', to: 'read' } } });

    w.held.token = TOKEN;
    w.accepted.token = 'github-token-2';
    expect((await list(w.again()))[1]?.status.askToken).toEqual({ host: 'github.com', to: 'read', refused: true });

    w.accepted.token = TOKEN;
    expect((await list(w.again()))[1]?.status).not.toHaveProperty('askToken');
  });
});
