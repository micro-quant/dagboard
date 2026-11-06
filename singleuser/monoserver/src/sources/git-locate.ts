// Adding a git source: the checks of the repo's URL and ref the user gives, a repo on GitHub or
// GitLab, or on a git server the app can reach, and the source a repo on GitHub or GitLab is, at the
// commit read: read-write where the user's token for its host may push to its branch, and else
// read-only, with why.

import { hostedRepo, isRef, type HostedRepo } from '@microquant/contracts/bundles';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { publishedNamespace, type AddSourceRequest } from '@microquant/contracts/sources';
import type { LocatedSource } from './driver.ts';
import { serverRepo, type ServerRepo } from './git-server-sources.ts';
import type { WorkspaceFields } from './git-workspace.ts';

/** The repo a request to add a git source names: on GitHub or GitLab, or on a git server. */
export type GitTarget = { repo: HostedRepo; server?: undefined } | { server: ServerRepo; repo?: undefined };

/**
 * The repo a request names, on a git server only `onServers`, the app reaching git servers:
 * INVALID_ARGUMENT for a URL that isn't a repo's on GitHub or GitLab, or on a git server the app can
 * reach, or a ref that can't be one.
 */
export function gitTarget({ repo: url, ref }: AddSourceRequest, onServers: boolean): GitTarget {
  const repo = url === undefined ? undefined : hostedRepo(url);
  const server = url === undefined || repo !== undefined || !onServers ? undefined : serverRepo(url);
  if (repo === undefined && server === undefined) {
    throw new RpcError(
      Code.INVALID_ARGUMENT,
      `${url === undefined ? 'A git source' : JSON.stringify(url)} isn't a repo on GitHub or GitLab${onServers ? ', or on a git server at an https:// URL or on this device' : ''}: give its URL, such as https://github.com/<owner>/<repo>`,
    );
  }
  if (ref !== undefined && !isRef(ref)) {
    throw new RpcError(Code.INVALID_ARGUMENT, `${JSON.stringify(ref)} can't name a branch, tag or commit`);
  }
  return server !== undefined ? { server } : { repo: repo! };
}

/** What adding a repo on GitHub or GitLab found of it. */
export interface HostedFound {
  repo: HostedRepo;
  /** The ref read, the one the user asked for, or the default branch's name. */
  ref: string;
  commit: string;
  /** Whether the read sent the user's token, so the repo is private. */
  private: boolean;
  /** Whether the window gave the user's token for its host. */
  hasToken: boolean;
  /** Whether that token may push to `ref`, as the host says. */
  writable: boolean;
}

/** The source a repo on GitHub or GitLab is, at the commit read, with `fields`, what its files say of its workspace. */
export function hostedLocated(fields: WorkspaceFields, { repo, ref, commit, private: hidden, hasToken, writable }: HostedFound): LocatedSource {
  return {
    ...fields, uri: publishedNamespace(repo), title: repo.path,
    location: `https://${repo.host}/${repo.path} at ${ref}${hidden ? ', a private repo' : ''}`, writable,
    ...(!writable && {
      readOnly: !hasToken
        ? `The app saves to a repo only with your ${repo.host} token`
        : `Your ${repo.host} token may not push to ${ref} of ${repo.path}, or ${ref} isn't a branch`,
    }),
    details: { repo: { host: repo.host, path: repo.path }, ref, commit, ...(hidden && { private: true }) },
  };
}
