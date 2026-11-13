// A repo on a git host that the workspace is kept in, on one of its branches: the hosts, a git
// server by its URL, the requests that give the monoserver the user's token and keep the workspace
// in a repo, and the largest file a repo takes.

/**
 * A git server the user names by its URL, as its origin: `https://` on any host, or
 * `http://` on the device itself, since the browser lets the app's HTTPS page reach plain HTTP on
 * localhost alone. The app reaches it over git's smart HTTP protocol.
 */
export type GitServer = `https://${string}` | `http://${string}`;

/** The git hosts a repo the workspace is kept in may be on: GitHub and GitLab, as HostedRepo names them, or a git server by its URL. */
export type RepoHost = 'github.com' | 'gitlab.com' | GitServer;

// The hosts a server may be on over plain HTTP, as URL writes them
const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];

/**
 * The git server a URL names, as its origin, or undefined for a URL the app can't reach a server
 * at: one that isn't `https://`, or `http://` on the device, or that holds a user name or password.
 */
export function gitServer(url: string): GitServer | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return undefined;
  }
  const reachable = parsed.protocol === 'https:' || (parsed.protocol === 'http:' && LOOPBACK.includes(parsed.hostname));
  return reachable && parsed.username === '' && parsed.password === '' ? (parsed.origin as GitServer) : undefined;
}

/** Whether the host is a git server by its URL, as gitServer() names one, rather than GitHub or GitLab. */
export const isGitServer = (host: unknown): host is GitServer => typeof host === 'string' && gitServer(host) === host;

/** A branch of a repo on a git host, which the workspace is kept in. */
export interface StorageRepo {
  host: RepoHost;
  /** The repo's path there: `<owner>/<name>`, or on a git server by its URL, the path of the repo's URL, such as `ada/dagboards.git`. */
  path: string;
  branch: string;
}

export interface RepoTokenRequest {
  host: RepoHost;
  /**
   * A repo on the host, as StorageRepo's path names it: the token is then that repo's own, which
   * every call to that repo sends in place of the host's, a git source's reads, reviews, updates and
   * pushes, and the syncs of the workspace kept in it, and no call to another repo sends.
   * Default: the token is the host's.
   */
  path?: string;
  /** The token, or none to forget the last. */
  token?: string;
}

export interface UseRepoRequest {
  host: RepoHost;
  path: string;
  /** The branch, which must be there. Default: the repo's default branch. */
  branch?: string;
  /**
   * The name of the workspace's library, as UseFolderRequest's, but a new workspace's is named from
   * the repo's path, and one with bricks of its own whose settings name none must be given one,
   * since others reach the repo (StorageStatus's `unnamedLibrary`).
   */
  library?: string;
}

/**
 * The largest file a repo the workspace is kept in takes, under GitHub's 100 MB refusal: a
 * larger one stays in the browser alone, and the sync counts it as skipped.
 */
export const REPO_FILE_LIMIT = 50 * 1024 * 1024;
