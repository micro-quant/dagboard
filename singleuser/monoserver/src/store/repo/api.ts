// A repo on a git host as the workspace is kept in one: a branch's head commit and its
// tree, a blob's bytes, and a commit of the files a sync changed, through the host's own REST API,
// called from the browser with the user's own token, which the window gives the monoserver and
// nothing keeps. GitHub's is here, and GitLab's in gitlab.ts.
//
// A sync reads the branch's ref, and the commit and its tree, recursive, only when the ref moved,
// so a sync that finds nothing new takes one request (repos.ts keeps the tree it read). On GitHub, a
// commit is one, on top of the head the sync read: a blob for each binary file, the tree on that
// head's, the commit, and the ref moved to it, which GitHub refuses, as ABORTED here, unless it
// follows that head, and as PERMISSION_DENIED where a branch protection rule or a ruleset refuses
// it. An empty repo first gets the README, through the contents API, since its git API refuses to
// write anything until the repo has a commit. The workspace's forks are refs beside the branch,
// written through the same git API (forks/github.ts), which an empty repo takes once the README is in.
//
// The host can't be reached, refused the token or takes no more requests for now: a DriveError,
// which stops a sync rather than skip a file, as a drive's does.

import { base64Decode, base64Encode } from '@bufbuild/protobuf/wire';
import { Code, RpcError } from '@microquant/contracts/rpc';
import type { RepoHost, StorageRepo } from '@microquant/contracts/storage';
import { DriveError } from '../drive/api.ts';
import type { ForkRefs } from '../folder/sync.ts';
import { githubCantWrite, githubRefusedRef, pathOf, rateLimited, type Fetch } from '../../bundles/git-hosts.ts';
import { messageOf } from '../../errors.ts';
import { GitHubForks } from './forks/github.ts';

/** A file of a branch's tree: its blob's SHA-1 and its size, where the host gives it. */
export interface RepoFile {
  sha: string;
  size?: number;
}

/** A branch as a sync reads it. */
export interface RepoHead {
  /** Its head commit, or none in an empty repo. */
  commit?: string;
  /** When that commit was made, in ms, or 0 in an empty repo. */
  time: number;
  /** Its files, by path. */
  files: ReadonlyMap<string, RepoFile>;
}

/** What a sync commits: the files it wrote, and the paths it removed, as null. */
export type RepoChanges = ReadonlyMap<string, Uint8Array | null>;

/** A commit a sync made. */
export interface RepoCommit {
  commit: string;
  /**
   * Whether it follows the head the sync read, so the branch holds that head's files with the
   * changes alone: not where the host put it on top of commits made meanwhile, of other files.
   */
  follows: boolean;
}

/** A host's API for the repos the workspace is kept in. Each call rejects as the module's header says. */
export interface RepoApi {
  readonly host: RepoHost;
  /** The repo's default branch. NOT_FOUND for a repo the token can't see, PERMISSION_DENIED for one it can't write. */
  defaultBranch(repo: Pick<StorageRepo, 'path'>): Promise<string>;
  /** The branch's head commit, or none for a branch that isn't there yet in an empty repo. NOT_FOUND for a branch that isn't there. */
  ref(repo: StorageRepo): Promise<string | undefined>;
  /** The branch at `commit`: its time and its files. */
  head(repo: StorageRepo, commit: string): Promise<RepoHead>;
  /** A blob's bytes. */
  blob(repo: StorageRepo, sha: string): Promise<Uint8Array>;
  /**
   * Commits `changes` on top of the head the sync read, or as the branch's first commit in an
   * empty repo, and moves the branch to it: answers with the commit. ABORTED when the branch moved
   * since that head, as GitHub says, or changed a file of `changes` since, as GitLab says.
   */
  commit(repo: StorageRepo, parent: RepoHead, changes: RepoChanges, message: string): Promise<RepoCommit>;
  /**
   * The refs that keep the forks of the workspace kept on the repo's branch, beside it, where the
   * host keeps them. Default: none, so the branch carries them in a pack.
   */
  forks?(repo: StorageRepo): ForkRefs;
  /**
   * Whether the host takes no ref beside the branch until the repo has a commit, as GitHub's git
   * API and GitLab's branches in an empty repo: the sync then commits the README first, and writes
   * the forks' refs before the rest (folder.ts). Default: false.
   */
  readonly refsNeedCommit?: boolean;
}

/** Where GitHub's API answers. */
export const GITHUB_API = 'https://api.github.com';

/** The file an empty repo's first commit holds. */
const FIRST = 'README.md';

/** A text file's mode, which the sync writes all files with. */
const FILE_MODE = '100644';

/**
 * The token a host's calls send, as a drive's session gives it: with a repo's path, that repo's
 * own where it has one, which `refused` then names too.
 */
export interface RepoSession {
  /** The token, or undefined while the window gave none, or once the host refused it. */
  token(path?: string): string | undefined;
  /** Hears that the host refused `token`, sent to the repo at `path`, which the window then replaces. */
  refused(token: string, path?: string): void;
}

/** GitHub's REST API, with the session's token. */
export class GitHubRepos implements RepoApi {
  readonly host = 'github.com' as const;
  readonly refsNeedCommit = true;
  private readonly calls: HostCalls;
  private readonly root: string;

  constructor(session: RepoSession, { fetch, root = GITHUB_API }: { fetch?: Fetch; root?: string } = {}) {
    this.calls = new HostCalls('github.com', session, {
      ...(fetch !== undefined && { fetch }), accept: 'application/vnd.github+json', write: githubCantWrite,
    });
    this.root = root;
  }

  async defaultBranch({ path }: Pick<StorageRepo, 'path'>): Promise<string> {
    const repo = await this.json<{ default_branch?: string; permissions?: { push?: boolean } }>('GET', this.base(path), path);
    if (repo.permissions?.push === false) {
      throw await this.calls.cantWrite(path);
    }
    if (!repo.default_branch) {
      throw this.calls.missing(path);
    }
    return repo.default_branch;
  }

  async ref(repo: StorageRepo): Promise<string | undefined> {
    // GitHub answers 409 for an empty repo, and 404 for a branch that isn't there
    const at = await this.json<{ object?: { sha?: string } } | 404 | 409>(
      'GET', `${this.base(repo.path)}/git/ref/heads/${pathOf(repo.branch)}`, repo.path, undefined, [404, 409],
    );
    if (at === 409) {
      return undefined;
    }
    if (at === 404) {
      throw new RpcError(Code.NOT_FOUND, `github.com/${repo.path} has no branch ${repo.branch} that your token can see`);
    }
    return sha(at.object?.sha, repo);
  }

  async head(repo: StorageRepo, commit: string): Promise<RepoHead> {
    const base = this.base(repo.path);
    const made = await this.json<{ tree?: { sha?: string }; committer?: { date?: string } }>('GET', `${base}/git/commits/${commit}`, repo.path);
    const tree = await this.json<{ truncated?: boolean; tree?: { path: string; type: string; sha: string; size?: number }[] }>(
      'GET', `${base}/git/trees/${sha(made.tree?.sha, repo)}?recursive=1`, repo.path,
    );
    if (tree.truncated) {
      throw new DriveError(Code.RESOURCE_EXHAUSTED, `github.com/${repo.path} has more files than GitHub lists at once, so the app can't keep the workspace in it`);
    }
    const files = new Map<string, RepoFile>();
    for (const entry of tree.tree ?? []) {
      if (entry.type === 'blob') {
        files.set(entry.path, { sha: entry.sha, ...(entry.size !== undefined && { size: entry.size }) });
      }
    }
    const time = Date.parse(made.committer?.date ?? '');
    return { commit, time: Number.isFinite(time) ? time : 0, files };
  }

  async blob(repo: StorageRepo, blob: string): Promise<Uint8Array> {
    const read = await this.json<{ content?: string; encoding?: string }>('GET', `${this.base(repo.path)}/git/blobs/${blob}`, repo.path);
    if (read.encoding !== 'base64' || typeof read.content !== 'string') {
      throw new DriveError(Code.UNAVAILABLE, `GitHub answered what the app can't read for a file of github.com/${repo.path}`);
    }
    return base64Decode(read.content.replaceAll('\n', ''));
  }

  async commit(repo: StorageRepo, parent: RepoHead, changes: RepoChanges, message: string): Promise<RepoCommit> {
    const base = this.base(repo.path);
    let head = parent.commit;
    const rest = new Map(changes);
    if (head === undefined) {
      const readme = changes.get(FIRST) ?? new Uint8Array();
      rest.delete(FIRST);
      const created = await this.json<{ commit?: { sha?: string } } | 422>(
        'PUT', `${base}/contents/${FIRST}`, repo.path, { message, content: base64Encode(readme), branch: repo.branch }, [422],
      );
      // GitHub answers 422 once the file is there, made meanwhile
      if (created === 422) {
        throw moved(repo);
      }
      head = sha(created.commit?.sha, repo);
      if (rest.size === 0) {
        return { commit: head, follows: true };
      }
    }
    const { tree: { sha: tree } = {} } = await this.json<{ tree?: { sha?: string } }>('GET', `${base}/git/commits/${head}`, repo.path);
    const entries: Record<string, unknown>[] = [];
    for (const [path, bytes] of [...rest].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      if (bytes === null) {
        entries.push({ path, mode: FILE_MODE, type: 'blob', sha: null });
        continue;
      }
      const text = textOf(bytes);
      if (text !== undefined) {
        entries.push({ path, mode: FILE_MODE, type: 'blob', content: text });
      } else {
        const blob = await this.json<{ sha?: string }>('POST', `${base}/git/blobs`, repo.path, { content: base64Encode(bytes), encoding: 'base64' });
        entries.push({ path, mode: FILE_MODE, type: 'blob', sha: sha(blob.sha, repo) });
      }
    }
    const made = await this.json<{ sha?: string }>('POST', `${base}/git/trees`, repo.path, { base_tree: sha(tree, repo), tree: entries });
    const commit = await this.json<{ sha?: string }>('POST', `${base}/git/commits`, repo.path, { message, tree: sha(made.sha, repo), parents: [head] });
    // A ref that isn't a fast-forward any more, since the branch moved meanwhile, is refused with
    // 422, and so is one that a branch protection rule or a ruleset refuses, where the branch is
    // still at the head: that one isn't retried, since the next sync would be refused the same way
    const updated = await this.calls.send(
      'PATCH', `${base}/git/refs/heads/${pathOf(repo.branch)}`, repo.path, { sha: sha(commit.sha, repo), force: false }, [422],
    );
    if (updated.status === 422) {
      if ((await this.ref(repo).catch(() => undefined)) === head) {
        throw new RpcError(Code.PERMISSION_DENIED, await githubRefusedRef(repo.path, repo.branch, updated));
      }
      throw moved(repo);
    }
    return { commit: sha(commit.sha, repo), follows: true };
  }

  /** The refs that keep the forks of the workspace kept on the repo's branch, beside it (forks/github.ts). */
  forks(repo: StorageRepo): ForkRefs {
    return new GitHubForks(this.calls, this.base(repo.path), repo);
  }

  private base(path: string): string {
    return `${this.root}/repos/${path}`;
  }

  private json<T>(method: string, url: string, path: string, body?: unknown, allowed: number[] = []): Promise<T> {
    return this.calls.json<T>(method, url, path, body, allowed);
  }
}

/** A host's REST API as the repos' APIs call it, with the session's token, and its refusals as the module's header says. */
export class HostCalls {
  readonly host: RepoHost;
  private readonly session: RepoSession;
  private readonly fetch: Fetch;
  private readonly accept: string;
  // Why a token can't write the repo, and what it needs, from the host's answer to a write it refused, if any
  private readonly write: (path: string, response?: Response) => Promise<string>;

  constructor(
    host: RepoHost, session: RepoSession,
    { fetch = (url, init) => globalThis.fetch(url, init), accept = 'application/json', write }: { fetch?: Fetch; accept?: string; write: (path: string, response?: Response) => Promise<string> },
  ) {
    this.host = host;
    this.session = session;
    this.fetch = fetch;
    this.accept = accept;
    this.write = write;
  }

  /** The JSON the host answers, or the status of an answer in `allowed`, which the caller takes as it means. */
  async json<T>(method: string, url: string, path: string, body?: unknown, allowed: number[] = []): Promise<T> {
    const response = await this.send(method, url, path, body, allowed);
    if (allowed.includes(response.status)) {
      return response.status as T;
    }
    try {
      return (await response.json()) as T;
    } catch (err) {
      throw new DriveError(Code.UNAVAILABLE, `${this.host} answered what the app can't read for ${this.host}/${path}: ${messageOf(err)}`);
    }
  }

  /** The host's answer, which is ok, or has its status in `allowed`. */
  async send(method: string, url: string, path: string, body?: unknown, allowed: number[] = []): Promise<Response> {
    const token = this.session.token(path);
    if (token === undefined) {
      throw this.signIn();
    }
    const headers: Record<string, string> = { Accept: this.accept, Authorization: `Bearer ${token}` };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    let response: Response;
    try {
      response = await this.fetch(url, { method, headers, ...(body !== undefined && { body: JSON.stringify(body) }) });
    } catch (err) {
      throw new DriveError(Code.UNAVAILABLE, `The app couldn't reach ${this.host}: ${messageOf(err)}`);
    }
    if (!response.ok && !allowed.includes(response.status)) {
      throw await this.failed(method, response, token, path);
    }
    return response;
  }

  missing(path: string): RpcError {
    return new RpcError(Code.NOT_FOUND, `There's no repo ${this.host}/${path} that your token can see. Check the repo's name, and that the token has access to it.`);
  }

  async cantWrite(path: string, response?: Response): Promise<RpcError> {
    return new RpcError(Code.PERMISSION_DENIED, await this.write(path, response));
  }

  private async failed(method: string, response: Response, token: string, path: string): Promise<RpcError> {
    const limited = await rateLimited(this.host, 'your token', response);
    if (limited !== undefined) {
      return new DriveError(Code.RESOURCE_EXHAUSTED, limited);
    }
    if (response.status === 401) {
      this.session.refused(token, path);
      return this.signIn();
    }
    // GitHub answers 404 rather than 403 to some writes a token may not make, in a repo it can read
    if (response.status === 403 || (this.host === 'github.com' && response.status === 404 && method !== 'GET')) {
      return this.cantWrite(path, response);
    }
    if (response.status === 404) {
      return this.missing(path);
    }
    return new DriveError(Code.UNAVAILABLE, `${this.host} answered ${response.status} ${response.statusText} for ${this.host}/${path}`.trimEnd());
  }

  // The error that asks the user for their token again
  private signIn(): DriveError {
    return new DriveError(Code.UNAUTHENTICATED, `${this.host} refused your token, or has none: paste a new one to sync`);
  }
}

/** The error a commit gives when the branch moved since the sync read it. */
export const moved = (repo: StorageRepo): RpcError =>
  new RpcError(Code.ABORTED, `The branch ${repo.branch} of ${repo.host}/${repo.path} moved while the app committed to it: the next sync brings its changes in`);

/** A commit's, a tree's or a blob's sha from the host's answer, which must have one. */
export function sha(value: string | undefined, repo: Pick<StorageRepo, 'host' | 'path'>): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{40}$/.test(value)) {
    throw new DriveError(Code.UNAVAILABLE, `${repo.host} answered no commit for ${repo.host}/${repo.path}`);
  }
  return value;
}

/** The bytes as text, when they're UTF-8 with no NUL, which git would call binary, else undefined. */
export function textOf(bytes: Uint8Array): string | undefined {
  if (bytes.includes(0)) {
    return undefined;
  }
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return undefined;
  }
}
