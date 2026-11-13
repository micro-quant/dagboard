// A fake of GitHub's REST API for the repos the workspace is kept in, which keeps one
// user's repos in memory and answers as GitHub does: a repo, with its default branch and whether
// the token may push, a branch's ref, a commit, a recursive tree with each blob's size, a blob in
// base64, and the writes a commit takes, blobs, a tree on a base tree, the commit and the ref moved
// only as a fast-forward, with the contents API for an empty repo's first file, and refs outside
// refs/heads/, which it lists by their names' start, makes, moves and removes, as the workspace's
// forks are kept. Blobs, trees and commits are named by git's SHA-1s, as GitHub names them; a commit
// made without its author is GitHub's, at the fake's clock. A test makes another device's commits
// with `commit`, and reads the branch with `files` and `text`, and any ref with `refs`, `fileAt` and
// `logOf`. The app's e2e serves it too (@microquant/monoserver/repo-fakes). FakeGitLab keeps repos
// as it does, and answers as GitLab's API does.

import { createHash } from 'node:crypto';
import { base64Decode, base64Encode } from '@bufbuild/protobuf/wire';
import type { RepoHost, StorageRepo } from '@microquant/contracts/storage';
import type { Fetch } from '../../src/bundles/git-hosts.ts';
import { GITHUB_API, GITLAB_API, Repos } from '../../src/store/repo/index.ts';

interface Commit {
  tree: string;
  parent?: string;
  message: string;
  time: number;
}

interface Repo {
  defaultBranch: string;
  push: boolean;
  /** Its branches' commits, by name. */
  refs: Map<string, string>;
  /** Its other refs' commits, by their whole names, as refs/dagboard/forks/main/rates. */
  others: Map<string, string>;
  /** The prefixes of the refs it refuses to make or move, as a ruleset does. */
  refused: string[];
}

// Who made a commit, as a commit object names them: `<name> <<email>> <seconds> <offset>`
type Person = string;

// A person as GitHub's API gives one: in ISO 8601, with its offset, or Z
const personOf = (person: { name?: unknown; email?: unknown; date?: unknown } | undefined, time: number): Person => {
  const date = typeof person?.date === 'string' ? person.date : new Date(time).toISOString();
  const offset = /([+-])(\d\d):(\d\d)$/.exec(date);
  return `${String(person?.name ?? 'GitHub')} <${String(person?.email ?? 'noreply@github.com')}> ${Math.floor(Date.parse(date) / 1000)} ${offset === null ? '+0000' : `${offset[1]}${offset[2]}${offset[3]}`}`;
};

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

const encode = (text: string) => new TextEncoder().encode(text);

export interface FakeGitHubOptions {
  /** The clock commits are made on, in ms. Default: Date.now. */
  clock?: () => number;
  /** Where its API answers. Default: api.github.com, or gitlab.com/api/v4 for FakeGitLab. */
  root?: string;
}

/** One user's repos on GitHub, with its API. */
export class FakeGitHub {
  readonly host: RepoHost = 'github.com';
  /** The token the host accepts: none once the user removes it, or it expires. */
  token: string | undefined;
  /** Answers a request in place of the host, where it gives a Response. */
  fail?: (request: Request) => Response | undefined;
  /** Each request, as `METHOD path?query`, with the API's host left out. */
  readonly requests: string[] = [];
  clock: () => number;
  readonly root: string;
  protected readonly held = new Map<string, Repo>();
  protected readonly blobs = new Map<string, Uint8Array>();
  protected readonly trees = new Map<string, Map<string, string>>();
  // The modes of the files of each tree that aren't a plain file's, by path
  protected readonly modes = new Map<string, Map<string, string>>();
  protected readonly commits = new Map<string, Commit>();
  private readonly given = new Set<Repos>();
  private next = 0;

  constructor({ clock = () => Date.now(), root }: FakeGitHubOptions = {}, host: RepoHost = 'github.com') {
    this.host = host;
    this.clock = clock;
    this.root = root ?? (host === 'github.com' ? GITHUB_API : GITLAB_API);
    this.token = this.tokenGiven();
  }

  /** The host's API, as a fetch. */
  readonly fetch: Fetch = (url, init) => this.handle(new Request(url, init as RequestInit));

  /** The monoserver's repos over this one, holding its token, as a tab's window gives it. */
  repos(options: { fileLimit?: number } = {}): Repos {
    const repos = new Repos({ fetch: this.fetch, [this.host === 'github.com' ? 'github' : 'gitlab']: this.root, ...options });
    if (this.token !== undefined) {
      repos.setToken(this.host, this.token);
    }
    this.given.add(repos);
    return repos;
  }

  /** Lets the app use the host, or not, as the user gives or removes the token: the host's token, and the one each tab holds. */
  allow(allowed: boolean): void {
    this.token = allowed ? this.tokenGiven() : undefined;
    this.given.forEach((repos) => repos.setToken(this.host, this.token));
  }

  private tokenGiven(): string {
    return `${this.host === 'github.com' ? 'github' : 'gitlab'}-token-1`;
  }

  /** Makes a repo, empty, or with `files` as its first commit, and answers with its branch, as the workspace is kept in it. */
  repo(path: string, files?: Record<string, string | Uint8Array>, { push = true, branch = 'main' }: { push?: boolean; branch?: string } = {}): StorageRepo {
    this.held.set(path, { defaultBranch: branch, push, refs: new Map(), others: new Map(), refused: [] });
    const repo: StorageRepo = { host: this.host, path, branch };
    if (files !== undefined) {
      this.commitNow(repo, 'Initial commit', files);
    }
    return repo;
  }

  /** Commits `files`, and the removals of the paths given as null, to the branch, as another device does, at `time`. */
  async commit(repo: StorageRepo, message: string, files: Record<string, string | Uint8Array | null>, time = this.clock()): Promise<string> {
    return this.commitNow(repo, message, files, time);
  }

  /** The branch's files, by path. */
  files(repo: StorageRepo): Map<string, Uint8Array> {
    const head = this.held.get(repo.path)?.refs.get(repo.branch);
    const tree = head === undefined ? new Map<string, string>() : this.trees.get(this.commits.get(head)!.tree)!;
    return new Map([...tree].map(([path, sha]) => [path, this.blobs.get(sha)!]));
  }

  /** The branch's paths, in order. */
  paths(repo: StorageRepo): string[] {
    return [...this.files(repo).keys()].sort();
  }

  /** A file's text on the branch, or undefined when it isn't there. */
  text(repo: StorageRepo, path: string): string | undefined {
    const bytes = this.files(repo).get(path);
    return bytes && new TextDecoder().decode(bytes);
  }

  /** The branch's commits' messages, newest first. */
  log(repo: StorageRepo): string[] {
    const messages: string[] = [];
    for (let at = this.held.get(repo.path)?.refs.get(repo.branch); at !== undefined; at = this.commits.get(at)?.parent) {
      messages.push(this.commits.get(at)!.message);
    }
    return messages;
  }

  /** The branch's head commit, or none in an empty repo. */
  head(repo: StorageRepo): string | undefined {
    return this.held.get(repo.path)?.refs.get(repo.branch);
  }

  /** The repo's refs whose whole names start with `prefix`, branches as refs/heads/<name>, with their commits. */
  refs(repo: StorageRepo, prefix: string): Record<string, string> {
    const kept = this.held.get(repo.path)!;
    return Object.fromEntries([...[...kept.refs].map(([name, commit]) => [`refs/heads/${name}`, commit]), ...kept.others].filter(([ref]) => ref.startsWith(prefix)).sort());
  }

  /** Moves a ref, by its whole name, to `commit`, or removes it, as another device's push does. */
  setRef(repo: StorageRepo, ref: string, commit: string | undefined): void {
    const kept = this.held.get(repo.path)!;
    const [refs, name] = ref.startsWith('refs/heads/') ? [kept.refs, ref.slice('refs/heads/'.length)] : [kept.others, ref];
    if (commit === undefined) {
      refs.delete(name);
    } else {
      refs.set(name, commit);
    }
  }

  /** Refuses to make or move a ref whose whole name starts with `prefix`, as a ruleset that takes only branches and tags does. */
  refuse(repo: StorageRepo, prefix: string): void {
    this.held.get(repo.path)!.refused.push(prefix);
  }

  /** A file's text at a ref, by its whole name, or undefined. */
  fileAt(repo: StorageRepo, ref: string, path: string): string | undefined {
    const bytes = this.filesAt(this.refs(repo, ref)[ref])?.get(path);
    return bytes && new TextDecoder().decode(bytes);
  }

  /** The paths of a ref's tree, in order. */
  pathsAt(repo: StorageRepo, ref: string): string[] {
    return [...(this.filesAt(this.refs(repo, ref)[ref])?.keys() ?? [])].sort();
  }

  /** The messages of a ref's commits, newest first. */
  logOf(repo: StorageRepo, ref: string): string[] {
    const messages: string[] = [];
    for (let at: string | undefined = this.refs(repo, ref)[ref]; at !== undefined; at = this.commits.get(at)?.parent) {
      messages.push(this.commits.get(at)!.message);
    }
    return messages;
  }

  // A commit's files, by path, or undefined for a commit it hasn't
  protected filesAt(commit: string | undefined): Map<string, Uint8Array> | undefined {
    const tree = commit === undefined ? undefined : this.trees.get(this.commits.get(commit)?.tree ?? '');
    return tree && new Map([...tree].map(([path, sha]) => [path, this.blobs.get(sha)!]));
  }

  protected commitNow(
    repo: StorageRepo, message: string, files: Record<string, string | Uint8Array | null>, time = this.clock(), parent = this.held.get(repo.path)!.refs.get(repo.branch),
  ): string {
    const kept = this.held.get(repo.path)!;
    const tree = new Map(parent === undefined ? [] : this.trees.get(this.commits.get(parent)!.tree)!);
    for (const [path, contents] of Object.entries(files)) {
      if (contents === null) {
        tree.delete(path);
      } else {
        tree.set(path, this.blob(typeof contents === 'string' ? encode(contents) : contents));
      }
    }
    const commit = this.made({ tree: this.tree(tree), ...(parent !== undefined && { parent }), message, time });
    kept.refs.set(repo.branch, commit);
    return commit;
  }

  protected blob(bytes: Uint8Array): string {
    const sha = sha1(bytes);
    this.blobs.set(sha, bytes.slice());
    return sha;
  }

  // Keeps a tree of these files, and their modes where they aren't a plain file's, and answers its SHA-1
  private tree(files: Map<string, string>, modes = new Map<string, string>()): string {
    const sha = folderShas(files, modes).get('')!;
    this.trees.set(sha, files);
    if (modes.size > 0) {
      this.modes.set(sha, modes);
    }
    return sha;
  }

  // Keeps a commit, by the SHA-1 of its object, with GitHub as its author where it names none
  protected made(commit: Commit, author?: Person, committer?: Person): string {
    const by = author ?? personOf(undefined, commit.time);
    const text = `tree ${commit.tree}\n${commit.parent === undefined ? '' : `parent ${commit.parent}\n`}author ${by}\ncommitter ${committer ?? by}\n\n${commit.message}`;
    const sha = createHash('sha1').update(`commit ${Buffer.byteLength(text)}\0`).update(text).digest('hex');
    this.commits.set(sha, commit);
    return sha;
  }

  // A tree's id GitHub's listing gives a folder, which nothing reads
  protected folderId(): string {
    return `a${(++this.next).toString(16).padStart(39, '0')}`;
  }

  protected async handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.slice(new URL(this.root).pathname.replace(/\/$/, '').length);
    this.requests.push(`${request.method} ${path}${url.search}`);
    const failed = this.fail?.(request);
    if (failed !== undefined) {
      return failed;
    }
    if (this.token === undefined || request.headers.get('Authorization') !== `Bearer ${this.token}`) {
      return json({ message: 'Bad credentials' }, 401);
    }
    const match = /^\/repos\/([^/]+\/[^/]+)(\/.*)?$/.exec(path);
    const repo = match && this.held.get(match[1]);
    if (!match || !repo) {
      return json({ message: 'Not Found' }, 404);
    }
    const rest = match[2] ?? '';
    const body = request.method === 'GET' || request.method === 'DELETE' ? undefined : ((await request.json()) as Record<string, unknown>);
    const empty = repo.refs.size === 0;
    const repoOf = (branch: string): StorageRepo => ({ host: 'github.com', path: match[1]!, branch });
    let at: RegExpExecArray | null;
    if (request.method === 'GET' && rest === '') {
      return json({ default_branch: repo.defaultBranch, private: true, permissions: { pull: true, push: repo.push } });
    }
    if (request.method === 'GET' && (at = /^\/git\/ref\/heads\/(.+)$/.exec(rest))) {
      if (empty) {
        return json({ message: 'Git Repository is empty.' }, 409);
      }
      const head = repo.refs.get(decodeURIComponent(at[1]));
      return head === undefined ? json({ message: 'Not Found' }, 404) : json({ ref: `refs/heads/${at[1]}`, object: { sha: head, type: 'commit' } });
    }
    if (request.method === 'GET' && (at = /^\/git\/(matching-refs|ref)\/(.+)$/.exec(rest))) {
      if (empty) {
        return json({ message: 'Git Repository is empty.' }, 409);
      }
      const ref = `refs/${decodeURIComponent(at[2])}`;
      const refs = Object.entries(this.refs(repoOf(repo.defaultBranch), ref)).map(([name, sha]) => ({ ref: name, object: { sha, type: 'commit' } }));
      if (at[1] === 'matching-refs') {
        return json(refs);
      }
      const exact = refs.find(({ ref: name }) => name === ref);
      return exact === undefined ? json({ message: 'Not Found' }, 404) : json(exact);
    }
    if (request.method === 'GET' && (at = /^\/git\/commits\/([0-9a-f]{40})$/.exec(rest))) {
      const commit = this.commits.get(at[1]);
      return commit === undefined
        ? json({ message: 'Not Found' }, 404)
        : json({
          sha: at[1], tree: { sha: commit.tree }, parents: commit.parent === undefined ? [] : [{ sha: commit.parent }], message: commit.message,
          committer: { date: new Date(commit.time).toISOString() },
        });
    }
    if (request.method === 'GET' && (at = /^\/git\/trees\/([0-9a-f]{40})$/.exec(rest))) {
      const tree = this.trees.get(at[1]);
      if (tree === undefined) {
        return json({ message: 'Not Found' }, 404);
      }
      const modes = this.modes.get(at[1]);
      const entries = [...tree].map(([file, sha]) => ({ path: file, mode: modes?.get(file) ?? '100644', type: 'blob', sha, size: this.blobs.get(sha)!.length }));
      const folders = folderShas(tree, modes ?? new Map());
      folders.delete('');
      return json({ sha: at[1], tree: [...entries, ...[...folders].map(([folder, sha]) => ({ path: folder, mode: '040000', type: 'tree', sha }))], truncated: false });
    }
    if (request.method === 'GET' && (at = /^\/git\/blobs\/([0-9a-f]{40})$/.exec(rest))) {
      const bytes = this.blobs.get(at[1]);
      return bytes === undefined ? json({ message: 'Not Found' }, 404) : json({ sha: at[1], size: bytes.length, encoding: 'base64', content: base64Encode(bytes) });
    }
    if (!repo.push && request.method !== 'GET') {
      return json({ message: 'Resource not accessible by personal access token' }, 403);
    }
    if (request.method === 'PUT' && (at = /^\/contents\/(.+)$/.exec(rest))) {
      const file = decodeURIComponent(at[1]);
      const branch = typeof body!.branch === 'string' ? body!.branch : repo.defaultBranch;
      if (this.files({ host: 'github.com', path: match[1], branch }).has(file)) {
        return json({ message: 'Invalid request. "sha" wasn\'t supplied.' }, 422);
      }
      const commit = this.commitNow({ host: 'github.com', path: match[1], branch }, String(body!.message), { [file]: base64Decode(String(body!.content)) });
      return json({ commit: { sha: commit } }, 201);
    }
    if (empty) {
      return json({ message: 'Git Repository is empty.' }, 409);
    }
    if (request.method === 'POST' && rest === '/git/blobs') {
      return json({ sha: this.blob(base64Decode(String(body!.content))) }, 201);
    }
    if (request.method === 'POST' && rest === '/git/trees') {
      // On a base tree, or none
      const base = body!.base_tree === undefined ? new Map<string, string>() : this.trees.get(String(body!.base_tree));
      if (base === undefined) {
        return json({ message: 'Invalid tree' }, 422);
      }
      const tree = new Map(base);
      const modes = new Map(body!.base_tree === undefined ? [] : this.modes.get(String(body!.base_tree)) ?? []);
      for (const entry of body!.tree as { path: string; mode?: string; sha?: string | null; content?: string }[]) {
        if (entry.content !== undefined) {
          tree.set(entry.path, this.blob(encode(entry.content)));
        } else if (entry.sha === null) {
          tree.delete(entry.path);
        } else if (entry.sha !== undefined && this.blobs.has(entry.sha)) {
          tree.set(entry.path, entry.sha);
        } else {
          return json({ message: 'Invalid sha' }, 422);
        }
        modes.delete(entry.path);
        if (entry.sha !== null && entry.mode !== undefined && entry.mode !== '100644') {
          modes.set(entry.path, entry.mode);
        }
      }
      return json({ sha: this.tree(tree, modes) }, 201);
    }
    if (request.method === 'POST' && rest === '/git/commits') {
      const parents = body!.parents as string[];
      if (!this.trees.has(String(body!.tree)) || parents.some((parent) => !this.commits.has(parent))) {
        return json({ message: 'Tree SHA does not exist' }, 422);
      }
      const time = this.clock();
      type Given = { name?: unknown; email?: unknown; date?: unknown } | undefined;
      const author = body!.author === undefined ? undefined : personOf(body!.author as Given, time);
      const committer = body!.committer === undefined ? author : personOf(body!.committer as Given, time);
      const commit = this.made({ tree: String(body!.tree), ...(parents[0] !== undefined && { parent: parents[0] }), message: String(body!.message), time }, author, committer);
      return json({ sha: commit }, 201);
    }
    if (request.method === 'POST' && rest === '/git/refs') {
      const ref = String(body!.ref);
      const sha = String(body!.sha);
      if (repo.refused.some((prefix) => ref.startsWith(prefix))) {
        return json({ message: 'Repository rule violations found\n\nCannot create ref due to creations being restricted.' }, 422);
      }
      if (!/^refs\/[^/]+\/.+/.test(ref) || !this.commits.has(sha)) {
        return json({ message: 'Reference update failed' }, 422);
      }
      if (this.refs(repoOf(repo.defaultBranch), ref)[ref] !== undefined) {
        return json({ message: 'Reference already exists' }, 422);
      }
      this.setRef(repoOf(repo.defaultBranch), ref, sha);
      return json({ ref, object: { sha, type: 'commit' } }, 201);
    }
    if ((request.method === 'PATCH' || request.method === 'DELETE') && (at = /^\/git\/refs\/(.+)$/.exec(rest)) && !at[1].startsWith('heads/')) {
      const ref = `refs/${decodeURIComponent(at[1])}`;
      const head = this.refs(repoOf(repo.defaultBranch), ref)[ref];
      if (head === undefined) {
        return json({ message: 'Reference does not exist' }, 422);
      }
      if (repo.refused.some((prefix) => ref.startsWith(prefix))) {
        return json({ message: 'Repository rule violations found' }, 422);
      }
      if (request.method === 'DELETE') {
        this.setRef(repoOf(repo.defaultBranch), ref, undefined);
        return new Response(null, { status: 204 });
      }
      const sha = String(body!.sha);
      let follows = false;
      for (let parent = this.commits.get(sha)?.parent; parent !== undefined; parent = this.commits.get(parent)?.parent) {
        follows ||= parent === head;
      }
      if (!this.commits.has(sha) || (body!.force !== true && !follows)) {
        return json({ message: 'Update is not a fast forward' }, 422);
      }
      this.setRef(repoOf(repo.defaultBranch), ref, sha);
      return json({ ref, object: { sha, type: 'commit' } });
    }
    if (request.method === 'PATCH' && (at = /^\/git\/refs\/heads\/(.+)$/.exec(rest))) {
      const branch = decodeURIComponent(at[1]);
      const head = repo.refs.get(branch);
      const commit = String(body!.sha);
      // Only a fast-forward: the new commit follows the branch's head
      let follows = false;
      for (let parent = this.commits.get(commit)?.parent; parent !== undefined; parent = this.commits.get(parent)?.parent) {
        follows ||= parent === head;
      }
      if (head === undefined || !follows) {
        return json({ message: 'Update is not a fast forward' }, 422);
      }
      repo.refs.set(branch, commit);
      return json({ ref: `refs/heads/${branch}`, object: { sha: commit } });
    }
    return json({ message: `The fake doesn't answer ${request.method} ${rest}` }, 404);
  }
}


// The SHA-1 of git's blob object for `bytes`, synchronously, as the fake keeps its blobs by it
const sha1 = (bytes: Uint8Array): string => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

// The SHA-1s git names the trees of these files by, and their modes where they aren't a plain
// file's: each folder's, by its path, and the top one's as ''
function folderShas(files: ReadonlyMap<string, string>, modes: ReadonlyMap<string, string>): Map<string, string> {
  type Folder = { files: Map<string, [string, string]>; folders: Map<string, Folder> };
  const top: Folder = { files: new Map(), folders: new Map() };
  for (const [path, sha] of files) {
    const parts = path.split('/');
    let folder = top;
    for (const part of parts.slice(0, -1)) {
      let next = folder.folders.get(part);
      if (next === undefined) {
        next = { files: new Map(), folders: new Map() };
        folder.folders.set(part, next);
      }
      folder = next;
    }
    folder.files.set(parts.at(-1)!, [modes.get(path) ?? '100644', sha]);
  }
  const shas = new Map<string, string>();
  const walk = (folder: Folder, path: string): string => {
    const entries = [
      ...[...folder.files].map(([name, [mode, sha]]) => ({ key: name, name, mode, sha })),
      ...[...folder.folders].map(([name, inner]) => ({ key: `${name}/`, name, mode: '40000', sha: walk(inner, path === '' ? name : `${path}/${name}`) })),
    ].sort((a, b) => Buffer.compare(Buffer.from(a.key), Buffer.from(b.key)));
    const bytes = Buffer.concat(entries.flatMap(({ name, mode, sha }) => [Buffer.from(`${mode} ${name}\0`), Buffer.from(sha, 'hex')]));
    const sha = createHash('sha1').update(`tree ${bytes.length}\0`).update(bytes).digest('hex');
    shas.set(path, sha);
    return sha;
  };
  walk(top, '');
  return shas;
}

/**
 * One user's projects on GitLab, kept as FakeGitHub keeps repos, with GitLab's API: a project, a
 * branch, a commit, a tree 100 files a page with no sizes, a raw blob, a file's metadata as headers
 * or as JSON, and a commit of actions, which goes on whatever the branch has, and refuses a create
 * of a file that's there, an update or delete of one that isn't, or of one changed since the
 * action's last commit, or makes a branch from another, which it refuses where it's there unless
 * the commit forces it. It lists branches by their names' start, gives a file's bytes at a commit,
 * a tree under a path, and removes a branch. `refuse` refuses a commit to the branches whose names
 * start so, as a protected branch does. `hideHeaders` answers as a browser lets the app read GitLab's answers
 * when it exposes none of their headers: a HEAD with no metadata, and a tree's page that names no next.
 */
export class FakeGitLab extends FakeGitHub {
  hideHeaders = false;

  constructor(options: FakeGitHubOptions = {}) {
    super(options, 'gitlab.com');
  }

  protected override async handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.slice(new URL(this.root).pathname.replace(/\/$/, '').length);
    this.requests.push(`${request.method} ${decodeURIComponent(path)}${url.search}`);
    const failed = this.fail?.(request);
    if (failed !== undefined) {
      return failed;
    }
    if (this.token === undefined || request.headers.get('Authorization') !== `Bearer ${this.token}`) {
      return json({ message: '401 Unauthorized' }, 401);
    }
    const match = /^\/projects\/([^/]+)(\/.*)?$/.exec(path);
    const name = match && decodeURIComponent(match[1]);
    const project = name ? this.held.get(name) : undefined;
    if (!match || !name || !project) {
      return json({ message: '404 Project Not Found' }, 404);
    }
    const rest = match[2] ?? '';
    const empty = project.refs.size === 0;
    const repoOf = (branch: string): StorageRepo => ({ host: 'gitlab.com', path: name, branch });
    let at: RegExpExecArray | null;
    if (request.method === 'GET' && rest === '') {
      return json({
        path_with_namespace: name, default_branch: project.defaultBranch, empty_repo: empty,
        permissions: { project_access: { access_level: project.push ? 40 : 20 }, group_access: null },
      });
    }
    // Its branches, those whose names start with the search's after ^, 100 a page at most
    if (request.method === 'GET' && rest === '/repository/branches') {
      const start = (url.searchParams.get('search') ?? '').replace(/^\^/, '');
      const branches = [...project.refs].filter(([branch]) => branch.startsWith(start)).sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([branch, id]) => ({ name: branch, commit: { id, message: this.commits.get(id)!.message } }));
      const per = Math.min(Number(url.searchParams.get('per_page') ?? 20), 100);
      const page = Number(url.searchParams.get('page') ?? 1);
      const next = page * per < branches.length ? String(page + 1) : '';
      return json(branches.slice((page - 1) * per, page * per), 200, this.hideHeaders ? {} : { 'X-Next-Page': next });
    }
    if (request.method === 'GET' && (at = /^\/repository\/branches\/(.+)$/.exec(rest))) {
      const head = project.refs.get(decodeURIComponent(at[1]));
      return head === undefined ? json({ message: '404 Branch Not Found' }, 404) : json({ name: decodeURIComponent(at[1]), commit: { id: head } });
    }
    if (request.method === 'DELETE' && (at = /^\/repository\/branches\/(.+)$/.exec(rest))) {
      const branch = decodeURIComponent(at[1]);
      if (!project.refs.has(branch)) {
        return json({ message: '404 Branch Not Found' }, 404);
      }
      if (!project.push || project.refused.some((prefix) => branch.startsWith(prefix))) {
        return json({ message: '403 Forbidden' }, 403);
      }
      project.refs.delete(branch);
      return new Response(null, { status: 204 });
    }
    if (request.method === 'GET' && (at = /^\/repository\/commits\/([0-9a-f]{40})$/.exec(rest))) {
      const commit = this.commits.get(at[1]);
      return commit === undefined
        ? json({ message: '404 Commit Not Found' }, 404)
        : json({ id: at[1], parent_ids: commit.parent === undefined ? [] : [commit.parent], message: commit.message, committed_date: new Date(commit.time).toISOString() });
    }
    if (request.method === 'GET' && (at = /^\/repository\/files\/([^/]+)\/raw$/.exec(rest))) {
      const bytes = this.filesAt(url.searchParams.get('ref') ?? undefined)?.get(decodeURIComponent(at[1]));
      return bytes === undefined ? json({ message: '404 File Not Found' }, 404) : new Response(bytes.slice(), { headers: { 'Content-Type': 'text/plain' } });
    }
    if (request.method === 'GET' && rest === '/repository/tree') {
      const commit = this.commits.get(url.searchParams.get('ref') ?? '');
      if (commit === undefined) {
        return json({ message: '404 Tree Not Found' }, 404);
      }
      // Under the path asked for, where there's one
      const under = url.searchParams.get('path');
      const files = [...this.trees.get(commit.tree)!].filter(([file]) => under === null || file.startsWith(`${under}/`)).sort(([a], [b]) => (a < b ? -1 : 1));
      if (under !== null && files.length === 0) {
        return json({ message: '404 Tree Not Found' }, 404);
      }
      const folders = [...new Set(files.flatMap(([file]) => file.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('/'))))]
        .filter((folder) => under === null || folder.startsWith(`${under}/`));
      const entries = [
        ...folders.map((folder) => ({ id: this.folderId(), name: folder.split('/').at(-1), type: 'tree', path: folder, mode: '040000' })),
        ...files.map(([file, sha]) => ({ id: sha, name: file.split('/').at(-1), type: 'blob', path: file, mode: '100644' })),
      ];
      const per = Number(url.searchParams.get('per_page') ?? 20);
      const page = Number(url.searchParams.get('page') ?? 1);
      const next = page * per < entries.length ? String(page + 1) : '';
      return json(entries.slice((page - 1) * per, page * per), 200, this.hideHeaders ? {} : { 'X-Next-Page': next });
    }
    if (request.method === 'GET' && (at = /^\/repository\/blobs\/([0-9a-f]{40})\/raw$/.exec(rest))) {
      const bytes = this.blobs.get(at[1]);
      return bytes === undefined ? json({ message: '404 Blob Not Found' }, 404) : new Response(bytes.slice(), { headers: { 'Content-Type': 'text/plain' } });
    }
    if ((request.method === 'HEAD' || request.method === 'GET') && (at = /^\/repository\/files\/([^/]+)$/.exec(rest))) {
      const file = decodeURIComponent(at[1]);
      const repo = repoOf(url.searchParams.get('ref') ?? project.defaultBranch);
      const blob = this.blobOf(repo, file);
      if (blob === undefined) {
        return request.method === 'HEAD' ? new Response(null, { status: 404 }) : json({ message: '404 File Not Found' }, 404);
      }
      const last = this.lastCommit(repo, file)!;
      if (request.method === 'HEAD') {
        return new Response(null, { headers: this.hideHeaders ? {} : { 'X-Gitlab-Blob-Id': blob, 'X-Gitlab-Last-Commit-Id': last } });
      }
      return json({ file_path: file, blob_id: blob, last_commit_id: last, encoding: 'base64', content: base64Encode(this.blobs.get(blob)!) });
    }
    if (request.method === 'POST' && rest === '/repository/commits') {
      if (!project.push) {
        return json({ message: '403 Forbidden' }, 403);
      }
      const body = (await request.json()) as { branch: string; commit_message: string; actions: Record<string, string>[]; start_branch?: string; force?: boolean };
      const repo = repoOf(body.branch);
      if (project.refused.some((prefix) => body.branch.startsWith(prefix))) {
        return json({ message: '403 Forbidden - You are not allowed to push into this branch' }, 403);
      }
      // A branch made from another starts on its commit, and replaces itself only where forced
      const from = body.start_branch !== undefined && body.start_branch !== body.branch ? repoOf(body.start_branch) : repo;
      if (from !== repo) {
        if (project.refs.has(body.branch) && body.force !== true) {
          return json({ message: `A branch called '${body.branch}' already exists. Switch to that branch in order to make changes` }, 400);
        }
        if (!project.refs.has(from.branch)) {
          return json({ message: 'You can only create or edit files when you are on a branch' }, 400);
        }
      } else if (!empty && !project.refs.has(body.branch)) {
        return json({ message: 'You can only create or edit files when you are on a branch' }, 400);
      }
      const files: Record<string, string | Uint8Array | null> = {};
      for (const action of body.actions) {
        const blob = this.blobOf(from, action.file_path);
        if (action.action === 'create' ? blob !== undefined : blob === undefined) {
          return json({ message: `A file with this name ${action.action === 'create' ? 'already exists' : "doesn't exist"}` }, 400);
        }
        if (action.last_commit_id !== undefined && action.last_commit_id !== this.lastCommit(from, action.file_path)) {
          return json({ message: 'You are attempting to update a file that has changed since you started editing it.' }, 400);
        }
        files[action.file_path] = action.action === 'delete' ? null : action.encoding === 'base64' ? base64Decode(action.content) : action.content;
      }
      const parent = project.refs.get(from.branch);
      const id = this.commitNow(repo, body.commit_message, files, this.clock(), parent);
      return json({ id, parent_ids: parent === undefined ? [] : [parent], committed_date: new Date(this.clock()).toISOString() }, 201);
    }
    return json({ message: `The fake doesn't answer ${request.method} ${rest}` }, 404);
  }

  // A file's blob on the branch, or undefined where it isn't there
  private blobOf(repo: StorageRepo, path: string): string | undefined {
    const head = this.head(repo);
    return head === undefined ? undefined : this.trees.get(this.commits.get(head)!.tree)!.get(path);
  }

  // The commit that last changed a file on the branch
  private lastCommit(repo: StorageRepo, path: string): string | undefined {
    for (let at = this.head(repo); at !== undefined; ) {
      const commit = this.commits.get(at)!;
      const before = commit.parent === undefined ? undefined : this.trees.get(this.commits.get(commit.parent)!.tree)!.get(path);
      if (this.trees.get(commit.tree)!.get(path) !== before) {
        return at;
      }
      at = commit.parent;
    }
    return undefined;
  }
}
