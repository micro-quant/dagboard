// Pushing the workspace to a repo on GitHub or GitLab, through fakes of their REST APIs
// that keep a branch's commits and answer as the hosts do: the first push, on top of a repo's own
// files and into an empty repo, a push of only what changed, the deletes of the workspace's own
// files, a branch that moved since the last push or holds a workspace this one never pushed, one
// that moves while the push writes, one GitHub's rules protect, and the hosts' failures. Also the
// commit each push keeps, and PushRepo's requests, whose token goes to the host alone.

import { base64Decode } from '@bufbuild/protobuf/wire';
import { HOST_TOKEN_METADATA, PUSH_REPO, type HostedRepo, type PushRepoRequest, type RepoPush } from '@microquant/contracts/bundles';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { describe, expect, it } from 'vitest';
import { BundleService } from '../../src/bundles/index.ts';
import { unzip } from '../../src/bundles/files.ts';
import { mayPush, type Fetch } from '../../src/bundles/git-hosts.ts';
import { blobSha, pushBranch, type BranchCommit } from '../../src/bundles/git-push.ts';
import { fromTopFolder } from '../../src/bundles/repo.ts';
import { PUSHES } from '../../src/bundles/workspace.ts';
import { DAGBOARD, dagboardUsing, saveBrick, workspace, type Workspace } from './fixtures.ts';

const encode = (value: string) => new TextEncoder().encode(value);
const TOKEN = 'the-token-of-ada';
const ADA: HostedRepo = { host: 'github.com', path: 'ada/dagboards' };
const TEAM: HostedRepo = { host: 'gitlab.com', path: 'team/finance/dagboards' };
const GITHUB_API = 'https://api.github.com/repos/ada/dagboards';
const GITLAB_API = 'https://gitlab.com/api/v4/projects/team%2Ffinance%2Fdagboards';

async function rejection(promise: Promise<unknown>): Promise<RpcError> {
  const err = await promise.then(() => undefined, (e: unknown) => e);
  expect(err).toBeInstanceOf(RpcError);
  return err as RpcError;
}

// A branch's commits, each with its tree and parent, and the commit the branch is at, if any
class FakeRepo {
  readonly trees = new Map<string, Map<string, Uint8Array>>();
  readonly commits = new Map<string, { tree: string; parent?: string; message: string; author?: { name: string; email: string } }>();
  head?: string;
  private made = 0;

  /** A repo whose branch has `files` as its first commit, or an empty repo. */
  constructor(files?: Map<string, Uint8Array>) {
    if (files !== undefined) {
      this.commit(files, 'Initial commit');
    }
  }

  /** A commit of `files` on top of the branch, as the host or someone else pushes it. */
  commit(files: Map<string, Uint8Array>, message: string, author?: { name: string; email: string }): string {
    this.head = this.newCommit(this.tree(files), this.head, message, author);
    return this.head;
  }

  /** A commit on top of the branch of these files changed, as someone else pushes it. */
  change(files: Record<string, string>, message: string): string {
    return this.commit(new Map([...this.files(), ...Object.entries(files).map(([path, text]) => [path, encode(text)] as const)]), message);
  }

  tree(files: Map<string, Uint8Array>): string {
    const sha = this.sha();
    this.trees.set(sha, new Map(files));
    return sha;
  }

  newCommit(tree: string, parent: string | undefined, message: string, author?: { name: string; email: string }): string {
    const sha = this.sha();
    this.commits.set(sha, { tree, ...(parent !== undefined && { parent }), message, ...(author !== undefined && { author }) });
    return sha;
  }

  /** The files of a commit, by default the branch's. */
  files(commit = this.head): Map<string, Uint8Array> {
    return commit === undefined ? new Map() : this.trees.get(this.commits.get(commit)!.tree)!;
  }

  /** The messages of the commits after `from`, up to `to`, oldest first: undefined when `from` isn't one of `to`'s. */
  since(from: string, to: string): string[] | undefined {
    const messages: string[] = [];
    for (let at: string | undefined = to; at !== from; at = this.commits.get(at)!.parent) {
      if (at === undefined || !this.commits.has(at)) {
        return undefined;
      }
      messages.push(this.commits.get(at)!.message);
    }
    return messages.reverse();
  }

  private sha(): string {
    return (++this.made).toString(16).padStart(40, '0');
  }
}

interface Request {
  method: string;
  /** The URL, after the API's root. */
  route: string;
  body?: Record<string, unknown>;
}

// An answer: a status, its headers and JSON body, or a network failure
type Reply = { status?: number; headers?: Record<string, string>; body?: unknown };
type Answer = Reply | 'offline';

interface FakeHost {
  fetch: Fetch;
  /** The requests sent, in order. */
  asked: Request[];
  /** The headers each request sent, in order. */
  headers: Record<string, string>[];
  /** Answers a request before the host does, unless it gives undefined, as a failure, or a push from elsewhere meanwhile. */
  before?: (request: Request) => Answer | undefined;
}

// A host whose API answers for one repo at `root`, and only to the user's token
function fakeHost(root: string, answer: (request: Request) => Promise<Reply | undefined>): FakeHost {
  const host: FakeHost = {
    asked: [],
    headers: [],
    fetch: async (url, init = {}) => {
      const request: Request = { method: init.method ?? 'GET', route: url.slice(root.length), ...(init.body !== undefined && { body: JSON.parse(init.body) }) };
      host.asked.push(request);
      host.headers.push(init.headers ?? {});
      const early = host.before?.(request);
      if (early === 'offline') {
        throw new TypeError('Failed to fetch');
      }
      const reply = init.headers?.Authorization !== `Bearer ${TOKEN}`
        ? { status: 401, body: { message: 'Bad credentials' } }
        : early ?? (url.startsWith(root) ? await answer(request) : undefined) ?? { status: 404, body: { message: 'Not Found' } };
      return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
        status: reply.status ?? 200, headers: { 'Content-Type': 'application/json', ...reply.headers },
      });
    },
  };
  return host;
}

// The writes a host was sent
const writes = (host: FakeHost, from = 0) => host.asked.slice(from).filter(({ method }) => method !== 'GET').map(({ method, route }) => `${method} ${route}`);

// A recursive tree's folders, then its files, as both hosts list them
function treeOf(files: Map<string, Uint8Array>): { path: string; type: string; bytes?: Uint8Array }[] {
  const folders = new Set([...files.keys()].flatMap((path) => path.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('/'))));
  return [...[...folders].map((path) => ({ path, type: 'tree' })), ...[...files].map(([path, bytes]) => ({ path, type: 'blob', bytes }))];
}

// GitHub's API for ada/dagboards, whose default branch, main, is the repo's, and which the token may push to unless `push` is false,
// moving main unless `protect`, as a branch protection rule refuses it
function github(repo: FakeRepo, { truncated = false, push = true, protect = false } = {}): FakeHost {
  const blobs = new Map<string, Uint8Array>();
  return fakeHost(GITHUB_API, async ({ method, route, body = {} }) => {
    const call = `${method} ${route}`;
    if (call === 'GET ') {
      return { body: { full_name: 'ada/dagboards', default_branch: 'main', permissions: { pull: true, push } } };
    }
    if (call === 'GET /branches/main') {
      return repo.head === undefined ? undefined : { body: { name: 'main', commit: { sha: repo.head } } };
    }
    if (call === 'GET /git/ref/heads/main') {
      return repo.head === undefined
        ? { status: 409, body: { message: 'Git Repository is empty.' } }
        : { body: { ref: 'refs/heads/main', object: { type: 'commit', sha: repo.head } } };
    }
    // The contents API makes an empty repo's first commit
    if (call === 'PUT /contents/README.md') {
      expect(body.branch).toBe('main');
      if (repo.head !== undefined) {
        return { status: 422, body: { message: '"sha" wasn\'t supplied.' } };
      }
      const sha = repo.commit(new Map([['README.md', base64Decode(body.content as string)]]), body.message as string);
      return { status: 201, body: { content: { path: 'README.md' }, commit: { sha } } };
    }
    let match = /^GET \/git\/commits\/(\w{40})$/.exec(call);
    if (match) {
      const commit = repo.commits.get(match[1]!);
      return commit && { body: { sha: match[1], tree: { sha: commit.tree }, message: commit.message } };
    }
    match = /^GET \/git\/trees\/(\w{40})\?recursive=1$/.exec(call);
    if (match) {
      const files = repo.trees.get(match[1]!);
      const tree = files && (await Promise.all(treeOf(files).map(async ({ path, type, bytes }) => ({
        path, type, mode: bytes ? '100644' : '040000', sha: bytes ? await blobSha(bytes) : '0'.repeat(40), ...(bytes && { size: bytes.length }),
      }))));
      return tree && { body: { sha: match[1], truncated, tree } };
    }
    match = /^GET \/compare\/(\w{40})\.\.\.(\w{40})$/.exec(call);
    if (match) {
      const since = repo.since(match[1]!, match[2]!);
      return since && { body: { status: 'ahead', commits: since.map((message) => ({ commit: { message } })) } };
    }
    if (call === 'POST /git/blobs') {
      expect(body.encoding).toBe('base64');
      const bytes = base64Decode(body.content as string);
      const sha = await blobSha(bytes);
      blobs.set(sha, bytes);
      return { status: 201, body: { sha } };
    }
    if (call === 'POST /git/trees') {
      const files = new Map(repo.trees.get(body.base_tree as string));
      for (const entry of body.tree as { path: string; mode: string; type: string; sha?: string | null; content?: string }[]) {
        expect(entry).toMatchObject({ mode: '100644', type: 'blob' });
        const bytes = entry.content === undefined ? entry.sha && blobs.get(entry.sha) : encode(entry.content);
        if (entry.sha === null ? !files.delete(entry.path) : bytes === undefined) {
          return { status: 422, body: { message: 'GitRPC::BadObjectState' } };
        }
        if (bytes) {
          files.set(entry.path, bytes);
        }
      }
      return { status: 201, body: { sha: repo.tree(files) } };
    }
    if (call === 'POST /git/commits') {
      const [parent] = body.parents as string[];
      return { status: 201, body: { sha: repo.newCommit(body.tree as string, parent, body.message as string) } };
    }
    // A fast-forward only
    if (call === 'PATCH /git/refs/heads/main') {
      expect(body.force).toBe(false);
      if (repo.since(repo.head!, body.sha as string) === undefined) {
        return { status: 422, body: { message: 'Update is not a fast forward' } };
      }
      if (protect) {
        return { status: 422, body: { message: 'Protected branch update failed for refs/heads/main.' } };
      }
      repo.head = body.sha as string;
      return { body: { ref: 'refs/heads/main', object: { sha: repo.head } } };
    }
    return undefined;
  });
}

// GitLab's API for team/finance/dagboards, which lists the tree `perPage` files a page, and gives
// the token's user `access` to the project, Maintainer (40) by default, and `group` to its group,
// and says whether they may push to main, `canPush`, where given
function gitlab(
  repo: FakeRepo, perPage = 100, { access = 40, group, canPush }: { access?: number; group?: number; canPush?: boolean } = {},
): FakeHost {
  return fakeHost(GITLAB_API, async ({ method, route, body = {} }) => {
    const call = `${method} ${route}`;
    if (call === 'GET ') {
      return {
        body: {
          path_with_namespace: 'team/finance/dagboards', default_branch: repo.head === undefined ? null : 'main', empty_repo: repo.head === undefined,
          permissions: { project_access: { access_level: access }, group_access: group === undefined ? null : { access_level: group } },
        },
      };
    }
    let commit = /^GET \/repository\/commits\/(\w{40})$/.exec(call);
    if (commit) {
      const found = repo.commits.get(commit[1]!);
      return found && {
        body: {
          id: commit[1], message: found.message, parent_ids: found.parent === undefined ? [] : [found.parent],
          author_name: found.author?.name ?? 'Ada', author_email: found.author?.email ?? 'ada@example.com',
        },
      };
    }
    if (call === 'GET /repository/branches/main') {
      return repo.head === undefined ? undefined : { body: { name: 'main', commit: { id: repo.head }, ...(canPush !== undefined && { can_push: canPush }) } };
    }
    const match = /^GET \/repository\/tree\?ref=(\w{40})&recursive=true&per_page=100&page=(\d+)$/.exec(call);
    if (match) {
      const tree = await Promise.all(treeOf(repo.files(match[1])).map(async ({ path, type, bytes }) => ({
        id: bytes ? await blobSha(bytes) : '0'.repeat(40), name: path.split('/').pop(), type, path, mode: bytes ? '100644' : '040000',
      })));
      const page = Number(match[2]);
      return { headers: { 'X-Next-Page': page * perPage < tree.length ? String(page + 1) : '' }, body: tree.slice((page - 1) * perPage, page * perPage) };
    }
    commit = /^GET \/repository\/compare\?from=(\w{40})&to=(\w{40})$/.exec(call);
    if (commit) {
      const since = repo.since(commit[1]!, commit[2]!);
      return since && { body: { commits: since.map((message) => ({ message })), diffs: [] } };
    }
    // Each action must fit the branch as it is then
    if (call === 'POST /repository/commits') {
      expect(body.branch).toBe('main');
      const files = new Map(repo.files());
      for (const { action, file_path: path, content, encoding } of body.actions as { action: string; file_path: string; content?: string; encoding?: string }[]) {
        if (action === 'create' ? files.has(path) : !files.has(path)) {
          return { status: 400, body: { message: action === 'create' ? 'A file with this name already exists' : "A file with this name doesn't exist" } };
        }
        if (action === 'delete') {
          files.delete(path);
        } else {
          expect(['text', 'base64']).toContain(encoding);
          files.set(path, encoding === 'base64' ? base64Decode(content!) : encode(content!));
        }
      }
      const parent = repo.head;
      const id = repo.commit(files, body.commit_message as string, body.author_name === undefined ? undefined : {
        name: body.author_name as string, email: body.author_email as string,
      });
      return { status: 201, body: { id, message: body.commit_message, parent_ids: parent === undefined ? [] : [parent] } };
    }
    return undefined;
  });
}

// Files by path, as base64, to compare
const listing = (files: Map<string, Uint8Array>) => Object.fromEntries([...files].map(([path, bytes]) => [path, Buffer.from(bytes).toString('base64')]));

const LICENSED = () => new Map([['LICENSE', encode('MIT License\n')], ['scripts/build.py', encode('print(1)\n')]]);
// Data that git would call binary
const BINARY = new Uint8Array([0x50, 0x41, 0x52, 0x31, 0, 1, 0xff]);

// A workspace that pushes to `host`, with a brick, two dagboards that use it, a CSV and a binary data file
async function sample(host: FakeHost): Promise<Workspace> {
  const ws = workspace({ git: { fetch: host.fetch } });
  await saveBrick(ws, '_private/double', 'def handle(x):\n    return 2 * x\n');
  await ws.store.save({ type: DAGBOARD, id: 'D1', object: dagboardUsing('_private/double') });
  await ws.store.save({ type: DAGBOARD, id: 'D2', object: dagboardUsing('_private/double') });
  await ws.store.write({ data: [{ path: 'prices.csv', bytes: encode('close\n1\n') }, { path: 'raw.bin', bytes: BINARY }] });
  return ws;
}

// The files a repo to share holds of the workspace, by path in the repo
const repoFiles = async (ws: Workspace) => fromTopFolder(unzip(await ws.bundles.exportRepo()));

const push = (ws: Workspace, repo: HostedRepo, options: Partial<PushRepoRequest> = {}, token = TOKEN) =>
  ws.bundles.pushRepo({ repo, message: 'Share the workspace', ...options }, token);

// A push that commits, and its commit
async function commitOf(pushing: Promise<RepoPush>): Promise<string> {
  const pushed = await pushing;
  expect(pushed.kind).toBe('pushed');
  return pushed.kind === 'pushed' ? pushed.commit : '';
}

// The commit the workspace keeps as its last push to each repo
async function pushes(ws: Workspace): Promise<unknown> {
  const kept = await ws.store.get(PUSHES.type, PUSHES.id).catch((err: unknown) => (err instanceof RpcError && err.code === Code.NOT_FOUND ? undefined : Promise.reject(err)));
  return kept?.object;
}

// What changed between two sets of files: the paths written, and those deleted
function changed(before: Map<string, Uint8Array>, after: Map<string, Uint8Array>): { put: string[]; removed: string[] } {
  return {
    put: [...after].filter(([path, bytes]) => !before.has(path) || Buffer.compare(before.get(path)!, bytes) !== 0).map(([path]) => path).sort(),
    removed: [...before.keys()].filter((path) => !after.has(path)).sort(),
  };
}

describe('a push to GitHub', () => {
  it("commits the workspace on top of the repo's own files, in one commit, with the text in the tree and each binary file a blob", async () => {
    const repo = new FakeRepo(LICENSED());
    const start = repo.head!;
    const host = github(repo);
    const ws = await sample(host);
    const files = await repoFiles(ws);
    expect([...files.keys()]).toEqual(expect.arrayContaining(['README.md', 'pyproject.toml', '.dagboard/lock.json', 'dagboards/D1.dgb', 'data/raw.bin']));

    expect(await push(ws, ADA)).toEqual({ kind: 'pushed', branch: 'main', commit: repo.head, changed: files.size });
    expect(repo.commits.get(repo.head!)).toMatchObject({ parent: start, message: 'Share the workspace' });
    expect(listing(repo.files())).toEqual(listing(new Map([...LICENSED(), ...files])));
    expect(writes(host)).toEqual(['POST /git/blobs', 'POST /git/trees', 'POST /git/commits', 'PATCH /git/refs/heads/main']);
    expect(host.asked.find(({ route }) => route === '/git/blobs')!.body).toEqual({ content: Buffer.from(BINARY).toString('base64'), encoding: 'base64' });
    // The token goes in each request's Authorization header, and nowhere else
    expect(host.headers.every((headers) => headers.Authorization === `Bearer ${TOKEN}`)).toBe(true);
    expect(JSON.stringify(host.asked)).not.toContain(TOKEN);
    // The workspace keeps the commit it pushed, and nothing of the token
    expect(await pushes(ws)).toEqual({ '@type': PUSHES.type, 'github.com/ada/dagboards': repo.head });
  });

  it('answers unchanged when the branch has the workspace as it is, writing nothing', async () => {
    const repo = new FakeRepo(LICENSED());
    const host = github(repo);
    const ws = await sample(host);
    const commit = await commitOf(push(ws, ADA));
    const sent = host.asked.length;
    expect(await push(ws, ADA, { message: 'Again' })).toEqual({ kind: 'unchanged', branch: 'main', commit });
    expect(writes(host, sent)).toEqual([]);
    expect(repo.head).toBe(commit);
  });

  it("sends only what changed, and deletes the files of the workspace's own folders it no longer has, keeping the repo's others", async () => {
    const repo = new FakeRepo(LICENSED());
    const host = github(repo);
    const ws = await sample(host);
    const commit = await commitOf(push(ws, ADA));
    const before = repo.files();
    await saveBrick(ws, '_private/double', 'def handle(x):\n    return 3 * x\n');
    await ws.store.delete(DAGBOARD, 'D2');
    const after = new Map([...LICENSED(), ...(await repoFiles(ws))]);
    const { put, removed } = changed(before, after);
    expect(put).toContain('workspace/double.py');
    expect(put).not.toContain('data/raw.bin');
    expect(removed).toContain('dagboards/D2.dgb');
    const sent = host.asked.length;

    expect(await push(ws, ADA, { message: 'Triple it' })).toEqual({ kind: 'pushed', branch: 'main', commit: repo.head, changed: put.length + removed.length });
    expect(repo.commits.get(repo.head!)).toMatchObject({ parent: commit, message: 'Triple it' });
    expect(listing(repo.files())).toEqual(listing(after));
    // No blob, since the binary file is as it was, and a tree of the changes alone
    expect(writes(host, sent)).toEqual(['POST /git/trees', 'POST /git/commits', 'PATCH /git/refs/heads/main']);
    const tree = host.asked.find(({ route }, i) => i >= sent && route === '/git/trees')!.body!.tree as { path: string; sha?: null }[];
    expect(tree.filter(({ sha }) => sha !== null).map(({ path }) => path)).toEqual(put);
    expect(tree.filter(({ sha }) => sha === null).map(({ path }) => path)).toEqual(removed);
  });

  it('is refused as moved when the branch moved since the last push, with the commits since, and pushes on top when asked', async () => {
    const repo = new FakeRepo(LICENSED());
    const host = github(repo);
    const ws = await sample(host);
    const last = await commitOf(push(ws, ADA));
    repo.change({ 'README.md': '# Ours\n' }, 'Write our README');
    repo.change({ 'notes.txt': 'hello\n' }, 'Add notes');
    const head = repo.head!;
    const sent = host.asked.length;

    expect(await push(ws, ADA)).toEqual({ kind: 'moved', branch: 'main', head, last, commits: ['Write our README', 'Add notes'] });
    expect(writes(host, sent)).toEqual([]);
    expect(repo.head).toBe(head);
    expect(await pushes(ws)).toEqual({ '@type': PUSHES.type, 'github.com/ada/dagboards': last });

    // On top, the workspace's README replaces theirs, and their notes stay
    expect(await push(ws, ADA, { onTop: true })).toEqual({ kind: 'pushed', branch: 'main', commit: repo.head, changed: 1 });
    expect(repo.commits.get(repo.head!)!.parent).toBe(head);
    expect(listing(repo.files())).toEqual(listing(new Map([...LICENSED(), ['notes.txt', encode('hello\n')], ...(await repoFiles(ws))])));
    expect(await push(ws, ADA)).toEqual({ kind: 'unchanged', branch: 'main', commit: repo.head });
  });

  it("takes the workspace's next push when the branch moved only in files that aren't the workspace's", async () => {
    const repo = new FakeRepo(LICENSED());
    const host = github(repo);
    const ws = await sample(host);
    await push(ws, ADA);
    const head = repo.change({ 'notes.txt': 'hello\n' }, 'Add notes');
    expect(await push(ws, ADA)).toEqual({ kind: 'unchanged', branch: 'main', commit: head });
    expect(await pushes(ws)).toEqual({ '@type': PUSHES.type, 'github.com/ada/dagboards': head });
    await ws.store.delete(DAGBOARD, 'D2');
    expect(await push(ws, ADA)).toMatchObject({ kind: 'pushed' });
    expect(repo.files().has('notes.txt')).toBe(true);
  });

  it("is refused as moved when the branch holds a workspace this one never pushed, and replaces it when pushed on top", async () => {
    const theirs = new Map([...LICENSED(), ['.dagboard/lock.json', encode('{}\n')], ['dagboards/Theirs.dgb', encode('{}\n')]]);
    const repo = new FakeRepo(theirs);
    const head = repo.head!;
    const host = github(repo);
    const ws = await sample(host);

    expect(await push(ws, ADA)).toEqual({ kind: 'moved', branch: 'main', head, commits: [] });
    expect(writes(host)).toEqual([]);
    expect(await pushes(ws)).toBeUndefined();

    expect(await push(ws, ADA, { onTop: true })).toMatchObject({ kind: 'pushed', branch: 'main', commit: repo.head });
    expect(listing(repo.files())).toEqual(listing(new Map([...LICENSED(), ...(await repoFiles(ws))])));
  });

  it('gives an empty repo the README as its first commit, through the contents API, and the rest on top of it', async () => {
    const repo = new FakeRepo();
    const host = github(repo);
    const ws = await sample(host);
    const files = await repoFiles(ws);

    expect(await push(ws, ADA)).toEqual({ kind: 'pushed', branch: 'main', commit: repo.head, changed: files.size });
    expect(listing(repo.files())).toEqual(listing(files));
    const { parent } = repo.commits.get(repo.head!)!;
    expect(listing(repo.files(parent))).toEqual(listing(new Map([['README.md', files.get('README.md')!]])));
    expect(repo.commits.get(parent!)).toEqual({ tree: expect.any(String), message: 'Share the workspace' });
    expect(writes(host)).toEqual(['PUT /contents/README.md', 'POST /git/blobs', 'POST /git/trees', 'POST /git/commits', 'PATCH /git/refs/heads/main']);
    expect(await push(ws, ADA)).toEqual({ kind: 'unchanged', branch: 'main', commit: repo.head });
  });

  it("says which of the token's settings to change when GitHub refuses an empty repo's first write, which leaves the repo empty", async () => {
    const refused = async (answer: Reply) => {
      const repo = new FakeRepo();
      const host = github(repo);
      host.before = ({ method }) => (method === 'GET' ? undefined : answer);
      const ws = await sample(host);
      const err = await rejection(push(ws, ADA));
      expect(err.code).toBe(Code.PERMISSION_DENIED);
      expect(repo.head).toBeUndefined();
      expect(writes(host)).toEqual(['PUT /contents/README.md']);
      expect(await pushes(ws)).toBeUndefined();
      return err.message;
    };
    // A fine-grained token, which a public repo answers to reads it wasn't given
    const fineGrained = await refused({ status: 403, body: { message: 'Resource not accessible by personal access token' } });
    expect(fineGrained).toContain("Your token can't write to github.com/ada/dagboards");
    expect(fineGrained).toContain('https://github.com/settings/personal-access-tokens');
    expect(fineGrained).toContain('under Repository access, choose All repositories or select this repo');
    expect(fineGrained).toContain('under Repository permissions, set Contents to Read and write');
    expect(fineGrained).toContain('Its Resource owner must be ada');
    // dagboard.ai's app, which isn't installed on the repo
    expect(await refused({ status: 403, body: { message: 'Resource not accessible by integration' } })).toContain(
      "dagboard.ai's GitHub app can't write to github.com/ada/dagboards: it reaches only the repos it's installed on",
    );
    // A classic token without the repo scope, which GitHub answers with 404, and one with it, of an account that can't write
    expect(await refused({ status: 404, headers: { 'X-OAuth-Scopes': 'gist, read:user' }, body: { message: 'Not Found' } })).toContain(
      'give it the repo scope at https://github.com/settings/tokens',
    );
    expect(await refused({ status: 403, headers: { 'X-OAuth-Scopes': 'gist, repo' }, body: { message: 'Must have push access to repository' } })).toContain(
      "your GitHub account can't write to github.com/ada/dagboards",
    );
  });

  it('is refused with ABORTED when the branch moves while the push writes, moving no ref and keeping no commit', async () => {
    const repo = new FakeRepo(LICENSED());
    const host = github(repo);
    const ws = await sample(host);
    host.before = ({ method, route }) => {
      if (method === 'POST' && route === '/git/commits') {
        repo.change({ 'notes.txt': 'hello\n' }, 'Add notes');
      }
      return undefined;
    };
    const err = await rejection(push(ws, ADA));
    expect(err).toMatchObject({ code: Code.ABORTED });
    expect(err.message).toContain('moved while the app pushed');
    expect(repo.commits.get(repo.head!)!.message).toBe('Add notes');
    expect(await pushes(ws)).toBeUndefined();
  });

  it("says GitHub's rules refused it, not that the branch moved, on a branch they protect, moving no ref and keeping no commit", async () => {
    const repo = new FakeRepo(LICENSED());
    const head = repo.head;
    const ws = await sample(github(repo, { protect: true }));
    const err = await rejection(push(ws, ADA));
    expect(err).toMatchObject({ code: Code.PERMISSION_DENIED, message: expect.stringContaining('("Protected branch update failed for refs/heads/main")') });
    expect(err.message).not.toContain('moved');
    expect(repo.head).toBe(head);
    expect(await pushes(ws)).toBeUndefined();
  });

  it("says why when GitHub refuses the token or the repo, limits the requests, fails or can't be reached, and writes nothing", async () => {
    const failing = async (before: FakeHost['before'], options: { token?: string; repo?: HostedRepo; truncated?: boolean } = {}) => {
      const repo = new FakeRepo(LICENSED());
      const head = repo.head;
      const host = github(repo, options);
      host.before = before;
      const ws = await sample(host);
      const err = await rejection(push(ws, options.repo ?? ADA, {}, options.token));
      expect(repo.head).toBe(head);
      expect(await pushes(ws)).toBeUndefined();
      return err;
    };
    const writing = (answer: Answer) => ({ method }: Request) => (method === 'GET' ? undefined : answer);
    expect(await failing(undefined, { token: 'an-old-token' })).toMatchObject({ code: Code.UNAUTHENTICATED, message: expect.stringContaining('refused your token') });
    const readOnly = await failing(writing({ status: 403, body: { message: 'Resource not accessible by personal access token' } }));
    expect(readOnly).toMatchObject({ code: Code.PERMISSION_DENIED, message: expect.stringContaining('set Contents to Read and write') });
    const limited = await failing(writing({ status: 403, headers: { 'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset': '1792540800' }, body: {} }));
    expect(limited).toMatchObject({ code: Code.RESOURCE_EXHAUSTED });
    // GitHub's secondary limits, such as 80 blobs a minute, which a push of many files reaches, with requests left in the hour
    const left = { 'X-RateLimit-Remaining': '4870', 'X-OAuth-Scopes': 'repo' };
    const secondary = { message: 'You have exceeded a secondary rate limit. Please wait a few minutes before you try again.' };
    expect(await failing(writing({ status: 403, headers: { ...left, 'Retry-After': '60' }, body: secondary }))).toMatchObject({
      code: Code.RESOURCE_EXHAUSTED, message: 'github.com takes only so many requests at once, and has had more than that from your token. Try again in a minute.',
    });
    expect(await failing(writing({ status: 403, headers: left, body: secondary }))).toMatchObject({
      code: Code.RESOURCE_EXHAUSTED, message: expect.stringContaining('Try again in a minute.'),
    });
    expect(await failing(writing({ status: 429, headers: { ...left, 'Retry-After': '150' }, body: {} }))).toMatchObject({
      code: Code.RESOURCE_EXHAUSTED, message: expect.stringContaining('Try again in 3 minutes.'),
    });
    expect(await failing(undefined, { repo: { host: 'github.com', path: 'ada/missing' } })).toMatchObject({
      code: Code.NOT_FOUND, message: expect.stringContaining('github.com/ada/missing'),
    });
    expect(await failing(undefined, { truncated: true })).toMatchObject({ code: Code.RESOURCE_EXHAUSTED });
    expect(await failing(writing({ status: 502, body: {} }))).toMatchObject({ code: Code.UNAVAILABLE });
    expect(await failing(() => 'offline')).toMatchObject({ code: Code.UNAVAILABLE, message: expect.stringContaining("couldn't reach github.com") });
  });
});

describe('a push to GitLab', () => {
  it("commits the workspace on top of the project's own files as one commit of actions, reading the tree a page at a time", async () => {
    const repo = new FakeRepo(LICENSED());
    const start = repo.head!;
    const host = gitlab(repo, 2);
    const ws = await sample(host);
    const files = await repoFiles(ws);

    expect(await push(ws, TEAM)).toEqual({ kind: 'pushed', branch: 'main', commit: repo.head, changed: files.size });
    expect(repo.commits.get(repo.head!)).toMatchObject({ parent: start, message: 'Share the workspace' });
    expect(listing(repo.files())).toEqual(listing(new Map([...LICENSED(), ...files])));
    // LICENSE, scripts and scripts/build.py, two a page
    expect(host.asked.filter(({ route }) => route.startsWith('/repository/tree')).map(({ route }) => route.split('page=').pop())).toEqual(['1', '2']);
    expect(writes(host)).toEqual(['POST /repository/commits']);
    const actions = host.asked.at(-1)!.body!.actions as { action: string; file_path: string; encoding: string }[];
    expect(actions.every(({ action }) => action === 'create')).toBe(true);
    expect(actions.find(({ file_path: path }) => path === 'data/raw.bin')).toEqual({
      action: 'create', file_path: 'data/raw.bin', content: Buffer.from(BINARY).toString('base64'), encoding: 'base64',
    });
    expect(actions.find(({ file_path: path }) => path === 'pyproject.toml')).toMatchObject({ encoding: 'text' });
    expect(host.headers.every((headers) => headers.Authorization === `Bearer ${TOKEN}`)).toBe(true);
    expect(JSON.stringify(host.asked)).not.toContain(TOKEN);
    expect(await pushes(ws)).toEqual({ '@type': PUSHES.type, 'gitlab.com/team/finance/dagboards': repo.head });
  });

  it("sends only what changed as updates and deletes, keeping the project's other files, and nothing when nothing did", async () => {
    const repo = new FakeRepo(LICENSED());
    const host = gitlab(repo);
    const ws = await sample(host);
    const commit = await commitOf(push(ws, TEAM));
    expect(await push(ws, TEAM)).toEqual({ kind: 'unchanged', branch: 'main', commit });
    const before = repo.files();
    await saveBrick(ws, '_private/double', 'def handle(x):\n    return 3 * x\n');
    await ws.store.delete(DAGBOARD, 'D2');
    const after = new Map([...LICENSED(), ...(await repoFiles(ws))]);
    const { put, removed } = changed(before, after);
    const sent = host.asked.length;

    expect(await push(ws, TEAM, { message: 'Triple it' })).toEqual({ kind: 'pushed', branch: 'main', commit: repo.head, changed: put.length + removed.length });
    expect(listing(repo.files())).toEqual(listing(after));
    const actions = host.asked.find(({ method }, i) => i >= sent && method === 'POST')!.body!.actions as { action: string; file_path: string }[];
    expect(actions.map(({ action, file_path: path }) => `${action} ${path}`)).toEqual([
      ...put.map((path) => `${before.has(path) ? 'update' : 'create'} ${path}`), ...removed.map((path) => `delete ${path}`),
    ]);
    expect(removed).toContain('dagboards/D2.dgb');
  });

  it('is refused as moved when the branch moved since the last push, and pushes on top when asked', async () => {
    const repo = new FakeRepo(LICENSED());
    const host = gitlab(repo);
    const ws = await sample(host);
    const last = await commitOf(push(ws, TEAM));
    const head = repo.change({ 'README.md': '# Ours\n' }, 'Write our README\n');
    const sent = host.asked.length;

    expect(await push(ws, TEAM)).toEqual({ kind: 'moved', branch: 'main', head, last, commits: ['Write our README\n'] });
    expect(writes(host, sent)).toEqual([]);
    expect(await push(ws, TEAM, { onTop: true })).toEqual({ kind: 'pushed', branch: 'main', commit: repo.head, changed: 1 });
    expect(listing(repo.files())).toEqual(listing(new Map([...LICENSED(), ...(await repoFiles(ws))])));
  });

  it('commits every file to an empty project, on main', async () => {
    const repo = new FakeRepo();
    const host = gitlab(repo);
    const ws = await sample(host);
    const files = await repoFiles(ws);

    expect(await push(ws, TEAM)).toEqual({ kind: 'pushed', branch: 'main', commit: repo.head, changed: files.size });
    expect(listing(repo.files())).toEqual(listing(files));
    expect(host.asked.map(({ method, route }) => `${method} ${route}`)).toEqual(['GET ', 'POST /repository/commits']);
  });

  it('is refused with ABORTED when an action no longer fits the branch, which moved while pushing', async () => {
    const repo = new FakeRepo(LICENSED());
    const host = gitlab(repo);
    const ws = await sample(host);
    host.before = ({ method }) => {
      if (method === 'POST') {
        repo.change({ 'README.md': '# Ours\n' }, 'Write our README');
      }
      return undefined;
    };
    expect(await rejection(push(ws, TEAM))).toMatchObject({ code: Code.ABORTED });
    expect(repo.commits.get(repo.head!)!.message).toBe('Write our README');
    expect(await pushes(ws)).toBeUndefined();
  });

  it('says why when GitLab refuses the token, the project or the protected branch, or limits the requests', async () => {
    const failing = async (before: FakeHost['before'], options: { token?: string; repo?: HostedRepo } = {}) => {
      const repo = new FakeRepo(LICENSED());
      const head = repo.head;
      const host = gitlab(repo);
      host.before = before;
      const err = await rejection(push(await sample(host), options.repo ?? TEAM, {}, options.token));
      expect(repo.head).toBe(head);
      return err;
    };
    expect(await failing(undefined, { token: 'an-old-token' })).toMatchObject({ code: Code.UNAUTHENTICATED });
    const reporter = await failing(({ method }) => (method === 'POST' ? { status: 403, body: { message: '403 Forbidden' } } : undefined));
    expect(reporter).toMatchObject({ code: Code.PERMISSION_DENIED, message: expect.stringContaining('the api scope') });
    // A Developer, refused at the default branch GitLab protects for Maintainers
    const developer = await failing(({ method }) => (method === 'POST' ? { status: 403, body: { message: '403 Forbidden - You are not allowed to push into this branch' } } : undefined));
    expect(developer).toMatchObject({ code: Code.PERMISSION_DENIED, message: expect.stringContaining('The branch is protected in gitlab.com/team/finance/dagboards') });
    expect(developer.message).not.toContain('the api scope');
    expect(await failing(() => ({ status: 429, headers: { 'RateLimit-Reset': '1792540800' }, body: {} }))).toMatchObject({ code: Code.RESOURCE_EXHAUSTED });
    expect(await failing(() => ({ status: 404, body: { message: '404 Project Not Found' } }))).toMatchObject({ code: Code.NOT_FOUND });
  });
});

// The user's saves, each a commit of files changed, with null for those it deletes, which
// `added` names those it creates of
const saves = (...changes: { files: Record<string, string | null>; added?: string[] }[]): BranchCommit[] => changes.map(({ files, added = [] }, i) => ({
  message: `Save ${i + 1}\n`, time: new Date('2026-10-30T15:00:00Z'), tree: '0'.repeat(40), added: new Set(added),
  files: new Map(Object.entries(files).map(([path, text]) => [path, text === null ? null : { mode: '100644', bytes: encode(text) }])),
}));
const AUTHOR = { name: 'Dagboard.ai', email: 'app@dagboard.ai' };

describe('a branch push to GitLab', () => {
  it('commits each save as actions on top of the base, creating the files the commit before has not, and answers the last commit', async () => {
    const repo = new FakeRepo(LICENSED());
    const base = repo.head!;
    const host = gitlab(repo);
    const commits = saves(
      { files: { 'dagboards/FX.dgb': 'v1', LICENSE: 'Apache\n' }, added: ['dagboards/FX.dgb'] },
      { files: { 'dagboards/FX.dgb': 'v2', 'scripts/build.py': null } },
    );

    const head = await pushBranch(TEAM, { base, branch: 'main', commits, author: AUTHOR, token: TOKEN }, { fetch: host.fetch });

    expect(head).toBe(repo.head);
    expect(repo.since(base, head)).toEqual(['Save 1\n', 'Save 2\n']);
    expect(listing(repo.files())).toEqual(listing(new Map([['LICENSE', encode('Apache\n')], ['dagboards/FX.dgb', encode('v2')]])));
    expect(writes(host)).toEqual(['POST /repository/commits', 'POST /repository/commits']);
    const actions = host.asked.filter(({ method }) => method === 'POST').map(({ body }) => (body!.actions as { action: string; file_path: string }[])
      .map(({ action, file_path: path }) => `${action} ${path}`));
    expect(actions).toEqual([['update LICENSE', 'create dagboards/FX.dgb'], ['update dagboards/FX.dgb', 'delete scripts/build.py']]);
    expect(host.asked.find(({ method }) => method === 'POST')!.body).toMatchObject({ branch: 'main', author_name: AUTHOR.name, author_email: AUTHOR.email });
  });

  it("is refused when the branch has commits that aren't the base, or the project hasn't the base, writing nothing", async () => {
    const repo = new FakeRepo(LICENSED());
    const base = repo.head!;
    const host = gitlab(repo);
    const commits = saves({ files: { LICENSE: 'Apache\n' } });
    repo.change({ 'README.md': '# Ours\n' }, 'Write our README');

    expect(await rejection(pushBranch(TEAM, { base, branch: 'main', commits, author: AUTHOR, token: TOKEN }, { fetch: host.fetch }))).toMatchObject({
      code: Code.FAILED_PRECONDITION, message: expect.stringContaining("has commits that aren't"),
    });
    expect(await rejection(pushBranch(TEAM, { base: 'f'.repeat(40), branch: 'main', commits, author: AUTHOR, token: TOKEN }, { fetch: host.fetch })))
      .toMatchObject({ code: Code.FAILED_PRECONDITION });
    expect(writes(host)).toEqual([]);
  });

  it('answers the commits a push whose answer was lost put on the branch, and pushes only those it left, writing nothing twice', async () => {
    const repo = new FakeRepo(LICENSED());
    const base = repo.head!;
    const host = gitlab(repo);
    const commits = saves(
      { files: { 'dagboards/FX.dgb': 'v1', LICENSE: 'Apache\n' }, added: ['dagboards/FX.dgb'] },
      { files: { 'dagboards/FX.dgb': 'v2', 'scripts/build.py': null } },
    );
    const branch = (pushed: readonly BranchCommit[]) => pushBranch(TEAM, { base, branch: 'main', commits: pushed, author: AUTHOR, token: TOKEN }, { fetch: host.fetch });
    // The first commit landed, and the push stopped before the second, as when the tab closes
    const first = await branch(commits.slice(0, 1));

    const written = host.asked.length;
    const head = await branch(commits);

    expect(repo.since(base, head)).toEqual(['Save 1\n', 'Save 2\n']);
    expect(repo.commits.get(head)!.parent).toBe(first);
    expect(writes(host, written)).toEqual(['POST /repository/commits']);
    expect(listing(repo.files())).toEqual(listing(new Map([['LICENSE', encode('Apache\n')], ['dagboards/FX.dgb', encode('v2')]])));

    // Both landed, and the answer was lost
    const again = host.asked.length;
    expect(await branch(commits)).toBe(head);
    expect(writes(host, again)).toEqual([]);
  });

  it("is refused when the branch's commits since the base have the push's messages and author, but not its files", async () => {
    const repo = new FakeRepo(LICENSED());
    const base = repo.head!;
    const host = gitlab(repo);
    // Another tab or device saved other text under the same message
    repo.commit(new Map([...repo.files(), ['LICENSE', encode('BSD\n')]]), 'Save 1\n', AUTHOR);

    expect(await rejection(pushBranch(TEAM, { base, branch: 'main', commits: saves({ files: { LICENSE: 'Apache\n' } }), author: AUTHOR, token: TOKEN }, {
      fetch: host.fetch,
    }))).toMatchObject({ code: Code.FAILED_PRECONDITION, message: expect.stringContaining("has commits that aren't") });
    expect(writes(host)).toEqual([]);
  });

  it('is refused with ABORTED when the branch moves while pushing', async () => {
    const repo = new FakeRepo(LICENSED());
    const base = repo.head!;
    const host = gitlab(repo);
    host.before = ({ method }) => {
      if (method === 'POST' && repo.head === base) {
        repo.change({ 'README.md': '# Ours\n' }, 'Write our README');
      }
      return undefined;
    };

    expect(await rejection(pushBranch(TEAM, { base, branch: 'main', commits: saves({ files: { LICENSE: 'Apache\n' } }), author: AUTHOR, token: TOKEN }, {
      fetch: host.fetch,
    }))).toMatchObject({ code: Code.ABORTED });
  });
});

describe('whether the user may push to a branch', () => {
  it("asks GitHub for the repo's push permission and the branch, with the user's token", async () => {
    const repo = new FakeRepo(LICENSED());
    const may = (host: FakeHost, ref = 'main', token: string | undefined = TOKEN) => mayPush(ADA, ref, { fetch: host.fetch }, token);

    expect(await may(github(repo))).toBe(true);
    expect(await may(github(repo, { push: false }))).toBe(false);
    // A tag or a commit isn't a branch
    expect(await may(github(repo), 'v1.0.0')).toBe(false);
    // A token the host refuses says nothing of what the user may do
    expect(await rejection(may(github(repo), 'main', 'an-old-token'))).toMatchObject({ code: Code.UNAUTHENTICATED });
    const asked = github(repo);
    expect(await mayPush(ADA, 'main', { fetch: asked.fetch })).toBe(false);
    expect(asked.asked).toEqual([]);
  });

  it("takes GitLab's Developer access or above, to the project or its group", async () => {
    const repo = new FakeRepo(LICENSED());
    const may = (access: number, group?: number, ref = 'main') => mayPush(TEAM, ref, { fetch: gitlab(repo, 100, { access, group }).fetch }, TOKEN);

    expect(await may(40)).toBe(true);
    expect(await may(30)).toBe(true);
    expect(await may(20)).toBe(false);
    expect(await may(10, 30)).toBe(true);
    expect(await may(40, undefined, 'v1.0.0')).toBe(false);
  });

  it("takes GitLab's word on the branch, which a protected one, as GitLab makes main, gives Maintainers alone", async () => {
    const repo = new FakeRepo(LICENSED());
    const may = (access: number, canPush: boolean) => mayPush(TEAM, 'main', { fetch: gitlab(repo, 100, { access, canPush }).fetch }, TOKEN);

    expect(await may(30, false)).toBe(false);
    expect(await may(40, true)).toBe(true);
    expect(await may(30, true)).toBe(true);
    // A branch's word never lets a Reporter push
    expect(await may(20, true)).toBe(false);
  });

  it("rejects when the host fails, which the next read asks again", async () => {
    const host = github(new FakeRepo(LICENSED()));
    host.before = () => ({ status: 503, body: { message: 'Unavailable' } });

    expect(await rejection(mayPush(ADA, 'main', { fetch: host.fetch }, TOKEN))).toMatchObject({ code: Code.UNAVAILABLE });
  });
});

describe("a git blob's SHA-1", () => {
  it('is the one git names it by', async () => {
    expect(await blobSha(encode('hello\n'))).toBe('ce013625030ba8dba906f756967f9e9ca394464a');
    expect(await blobSha(new Uint8Array())).toBe('e69de29bb2d1d6434b8b29ae775ad8c2e48c5391');
  });
});

describe('PushRepo', () => {
  const call = (ws: Workspace, body: unknown, metadata: Record<string, string> = { [HOST_TOKEN_METADATA]: TOKEN }) =>
    Promise.resolve().then(() => new BundleService(ws.bundles).methods()[PUSH_REPO]!(body, { metadata, signal: new AbortController().signal }));

  it('pushes the workspace with the token its metadata brings, which the workspace keeps nothing of', async () => {
    const repo = new FakeRepo(LICENSED());
    const host = github(repo);
    const ws = await sample(host);
    expect(await call(ws, { repo: ADA, message: '  Share it\n' })).toEqual({ kind: 'pushed', branch: 'main', commit: repo.head, changed: expect.any(Number) });
    expect(repo.commits.get(repo.head!)!.message).toBe('Share it');
    expect(JSON.stringify(await pushes(ws))).not.toContain(TOKEN);
    expect(Buffer.from(await ws.bundles.export()).includes(TOKEN)).toBe(false);
  });

  it('asks for the token first, sending nothing to the host', async () => {
    const host = github(new FakeRepo(LICENSED()));
    const ws = await sample(host);
    for (const metadata of [{}, { [HOST_TOKEN_METADATA]: '  ' }] as Record<string, string>[]) {
      expect(await rejection(call(ws, { repo: ADA, message: 'Share it' }, metadata))).toMatchObject({
        code: Code.UNAUTHENTICATED, message: expect.stringContaining('Paste your token for github.com'),
      });
    }
    expect(host.asked).toEqual([]);
  });

  it('refuses a request that names no repo on GitHub or GitLab, no message, or an onTop that is neither true nor false', async () => {
    const ws = await sample(github(new FakeRepo()));
    for (const body of [
      {}, { repo: ADA }, { repo: ADA, message: ' ' }, { repo: ADA, message: 1 }, { repo: { host: 'example.com', path: 'ada/dagboards' }, message: 'Share it' },
      { repo: { host: 'github.com', path: 'ada' }, message: 'Share it' }, { repo: 'github.com/ada/dagboards', message: 'Share it' },
      { repo: ADA, message: 'Share it', onTop: 'yes' },
    ]) {
      expect(await rejection(call(ws, body)), JSON.stringify(body)).toMatchObject({ code: Code.INVALID_ARGUMENT });
    }
  });
});
