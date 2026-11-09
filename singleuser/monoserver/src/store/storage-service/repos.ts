// The Storage service's methods for the git hosts: the user's token for a host, or a private
// source's own, and the branch of a repo the workspace is kept in.

import { hostedRepo } from '@microquant/contracts/bundles';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { isGitServer, type RepoHost, type RepoTokenRequest, type UseRepoRequest } from '@microquant/contracts/storage';
import type { FolderDriver } from '../folder/index.ts';
import type { Repos } from '../repo/repos.ts';

/**
 * Holds the user's token for the git host, or forgets the host's, and a repo there syncs at once
 * with a new one. With a path, it's a private source's own token instead, for that repo alone on
 * GitHub or GitLab, which leaves the host's token and the syncs as they are.
 */
export function holdRepoToken(repos: Repos, request: RepoTokenRequest): void {
  const host = hostOf(request, repos);
  if (request.token !== undefined && (typeof request.token !== 'string' || request.token === '')) {
    throw new RpcError(Code.INVALID_ARGUMENT, 'RepoToken takes the token, or none');
  }
  if (request.path === undefined) {
    repos.setToken(host, request.token);
    return;
  }
  const repo = typeof request.path === 'string' ? hostedRepo(`https://${host}/${request.path}`) : undefined;
  if (repo === undefined || repo.host !== host) {
    throw new RpcError(Code.INVALID_ARGUMENT, "RepoToken takes a source's repo as its path on GitHub or GitLab, <owner>/<name>");
  }
  repos.setSourceToken(repo, request.token);
}

/**
 * Keeps the workspace in a branch of a repo on the git host too, through `folder`, its driver: the
 * request's branch, or the repo's default branch. NOT_FOUND for a repo the token can't see, or a
 * branch that isn't there, and PERMISSION_DENIED for a repo it can't write.
 */
export async function useRepoBranch(folder: FolderDriver, repos: Repos, request: UseRepoRequest): Promise<void> {
  const host = hostOf(request, repos);
  const server = isGitServer(host);
  const trimmed = typeof request.path === 'string' ? request.path.trim().replace(/^\/+|\/+$/g, '') : '';
  // A git server's repo is its URL's path, `.git` and all, and GitLab's projects may be in groups within groups
  const path = server ? trimmed : trimmed.replace(/\.git$/, '');
  const rule = host === 'github.com' ? /^[\w.-]+\/[\w.-]+$/ : host === 'gitlab.com' ? /^[\w.-]+(\/[\w.-]+)+$/ : /^[\w.~-]+(\/[\w.~-]+)*$/;
  if (!rule.test(path) || path.split('/').some((part) => part === '.' || part === '..')) {
    throw new RpcError(Code.INVALID_ARGUMENT, server ? "UseRepo takes the path of the repo's URL on the server" : host === 'gitlab.com' ? 'UseRepo takes the project as <group>/<name>' : 'UseRepo takes the repo as <owner>/<name>');
  }
  if (request.branch !== undefined && (typeof request.branch !== 'string' || request.branch.trim() === '')) {
    throw new RpcError(Code.INVALID_ARGUMENT, 'UseRepo takes a branch, or none for the default branch');
  }
  // A git server on the device may ask for no token
  if (!server && !repos.signedIn(host)) {
    throw new RpcError(Code.PERMISSION_DENIED, `Give your ${host} token to keep the workspace in a repo there`);
  }
  // The user names the server here, which its client may call from now on
  if (server) {
    repos.name(host);
  }
  const branch = request.branch?.trim() || (await repos.api(host).defaultBranch({ path }));
  await folder.useRepo({ host, path, branch });
}

// The request's git host, which `repos` must reach: GitHub, GitLab or a git server by its URL's origin
function hostOf(request: { host?: unknown } | undefined, repos: Repos): RepoHost {
  const host = request?.host;
  if (host !== 'github.com' && host !== 'gitlab.com' && !isGitServer(host)) {
    throw new RpcError(Code.INVALID_ARGUMENT, `The app knows no git host ${JSON.stringify(host)}`);
  }
  repos.api(host);
  return host;
}
