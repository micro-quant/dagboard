// Reading a repo on GitHub or GitLab from the browser, through the hosts' own REST APIs, which
// answer any origin's CORS requests, with no proxy: the ref, or the default branch, resolved to a
// commit, the files of the tree at that commit, with their folders and the SHA-1s git names them
// by, which the workspace's git objects keep, and each file's bytes at that commit. Public repos
// with no token, and a private repo the user adds as a source with their own token for its host,
// whose files GitHub then gives through its API, since raw.githubusercontent.com takes no token
// from the browser. Also whether the user's token may push to a branch, a library's versions, and
// what the hosts' refusals of a push say.
//
// A tree takes 2 or 3 API requests, and on GitLab a request more per 100 files; an update's commit
// messages take one more, and a library's versions 3 more. Without an account, GitHub allows 60
// API requests an hour per IP address, and GitLab 500 a minute. A GitHub tree that the app's build
// lists already, as it lists each default source's at its release tag, takes none (listedTree).
//
// This module keeps the functions the rest of the app calls, which choose the host. Their parts
// are in git-hosts/: the fetch and the hosts' API roots (roots.ts), the one place a request is
// sent, with the token, and its answer mapped to an error (host.ts), the hosts' limits of requests
// (limits.ts), what a listing reads as (trees.ts), and each host's requests and answers, with
// their request counts (github.ts, gitlab.ts).

import type { HostedRepo } from '@microquant/contracts/bundles';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { githubListedTree, githubMayPush, githubRepoApi, githubTree, githubVersions } from './git-hosts/github.ts';
import { gitlabMayPush, gitlabProjectApi, gitlabTree, gitlabVersions } from './git-hosts/gitlab.ts';
import { Host } from './git-hosts/host.ts';
import { HOST_ROOTS, type GitHostsOptions } from './git-hosts/roots.ts';
import type { GitTree, ListedTree, RepoVersions } from './git-hosts/trees.ts';

export { githubCantWrite, githubRefusedRef } from './git-hosts/github.ts';
export { gitlabProtected } from './git-hosts/gitlab.ts';
export { rateLimited } from './git-hosts/limits.ts';
export { HOST_ROOTS, pathOf, type Fetch, type GitHostsOptions, type HostRoots } from './git-hosts/roots.ts';
export type { GitTree, ListedEntry, ListedTree, TreeEntry, TreeFile } from './git-hosts/trees.ts';

/**
 * The repo's tree at `ref`, or its default branch, read with `token`, the user's for the host, for
 * a private repo. Rejects with NOT_FOUND for a repo that isn't there or is private, or that the
 * token can't see, or a ref it hasn't; FAILED_PRECONDITION, with EMPTY_REPO, for a repo with no
 * commit yet; UNAUTHENTICATED for a token the host refuses;
 * RESOURCE_EXHAUSTED once the host's limit of requests is used up, or for a tree too large for the
 * host to list; and UNAVAILABLE when the host can't be reached or fails.
 */
export function readTree(
  repo: HostedRepo, ref: string | undefined, { fetch = (url, init) => globalThis.fetch(url, init), roots = HOST_ROOTS }: GitHostsOptions = {}, token?: string,
): Promise<GitTree> {
  const host = new Host(repo, fetch, token);
  return repo.host === 'github.com' ? githubTree(host, ref, roots) : gitlabTree(host, ref, roots);
}

/**
 * The repo's tree at the commit `listed` names, from that listing, which the app's build made, as
 * readTree() answers it, with no request until a file is read: its files are read as readTree()'s
 * are, rejecting with NOT_FOUND where the host has no such file, as for a repo that isn't public.
 * Undefined for a repo on another host than GitHub, whose listings the build doesn't make.
 */
export function listedTree(
  repo: HostedRepo, listed: ListedTree, { fetch = (url, init) => globalThis.fetch(url, init), roots = HOST_ROOTS }: GitHostsOptions = {}, token?: string,
): GitTree | undefined {
  return repo.host === 'github.com' ? githubListedTree(new Host(repo, fetch, token), listed, roots) : undefined;
}

/**
 * Whether the host has a public repo `repo`, asked with no token: false for one that isn't there or
 * is private. Rejects as readTree() does for anything else.
 */
export function isPublicRepo(repo: HostedRepo, options: GitHostsOptions = {}): Promise<boolean> {
  return seesRepo(repo, options);
}

/**
 * Whether the host shows the repo `repo` to `token`, the user's token for it, or with no token, to
 * anyone: false for one that isn't there, or that the token can't see. Rejects as readTree() does
 * for anything else.
 */
export async function seesRepo(
  repo: HostedRepo, { fetch = (url, init) => globalThis.fetch(url, init), roots = HOST_ROOTS }: GitHostsOptions = {}, token?: string,
): Promise<boolean> {
  const host = new Host(repo, fetch, token);
  const api = repo.host === 'github.com' ? githubRepoApi(host, roots) : gitlabProjectApi(host, roots);
  try {
    await host.json(api, host.missingRepo);
    return true;
  } catch (error) {
    if (error instanceof RpcError && error.code === Code.NOT_FOUND) {
      return false;
    }
    throw error;
  }
}

/**
 * Whether the user may push to the branch `ref` of `repo` with `token`, their token for its host:
 * on GitHub, where the repo's `permissions.push` says so, and on GitLab, where the branch's
 * `can_push` says so, which a protected branch, as GitLab makes a project's default branch, says for
 * Maintainers alone; where a branch doesn't say, where the project's or its group's access level is
 * Developer or above. False without a token, for a token that can't read the repo, and for a ref
 * that isn't a branch, such as a tag or a commit. Rejects with UNAUTHENTICATED for a token the host
 * refuses, as a wrong or expired one, which says nothing of what the user may do, RESOURCE_EXHAUSTED
 * once the host's limit of requests is used up, and UNAVAILABLE when the host can't be reached or fails.
 */
export async function mayPush(
  repo: HostedRepo, ref: string, { fetch = (url, init) => globalThis.fetch(url, init), roots = HOST_ROOTS }: GitHostsOptions = {}, token?: string,
): Promise<boolean> {
  if (token === undefined) {
    return false;
  }
  const host = new Host(repo, fetch, token);
  try {
    return await (repo.host === 'github.com' ? githubMayPush(host, ref, roots) : gitlabMayPush(host, ref, roots));
  } catch (error) {
    if (error instanceof RpcError && (error.code === Code.NOT_FOUND || error.code === Code.PERMISSION_DENIED)) {
      return false;
    }
    throw error;
  }
}

/**
 * The repo's newest 100 tags, as its host lists them, and its default branch's head, with `token`
 * for a private repo. Rejects as readTree() does.
 */
export async function readVersions(
  repo: HostedRepo, { fetch = (url, init) => globalThis.fetch(url, init), roots = HOST_ROOTS }: GitHostsOptions = {}, token?: string,
): Promise<RepoVersions> {
  const host = new Host(repo, fetch, token);
  return repo.host === 'github.com' ? githubVersions(host, roots) : gitlabVersions(host, roots);
}
