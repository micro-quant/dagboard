// When a git source's reads send the user's token for its host. A public repo is read with no
// token, so the token goes only where it must: the app asks with no token first, and sends the token
// only once the host says it has no public repo of that name. A source's record says the repo is
// private once the token read it, and each read of a private source sends the token from then on.
// A commit the workspace's git objects keep is read from them, with no token at all. Nothing here
// logs or keeps the token.

import type { HostedRepo } from '@microquant/contracts/bundles';
import { Code, RpcError } from '@microquant/contracts/rpc';
import type { RepoHost } from '@microquant/contracts/storage';
import { isPublicRepo, type GitHostsOptions } from '../bundles/git-hosts.ts';

/**
 * `read` of the repo, and the token it sent, if any: the user's for the repo, its own or
 * the host's, as `tokens` gives it, where the record says the repo is private, `hidden`, and else
 * none, unless the host has no public repo of that name, as for a repo its owner made private after
 * the user added it. UNAUTHENTICATED for a private repo the window gave no token for, unless what's
 * read is a commit the git objects keep.
 */
export async function readWithToken<T>(
  repo: HostedRepo, hidden: boolean | undefined, tokens: (repo: HostedRepo) => string | undefined, git: GitHostsOptions | undefined,
  read: (token?: string) => Promise<T>,
): Promise<{ value: T; token?: string }> {
  const token = tokens(repo);
  if (hidden === true && token !== undefined) {
    try {
      return { value: await read(token), token };
    } catch (error) {
      // The host refused the token, as a wrong or expired one: the window offers to replace it
      if (isRefusal(error)) {
        throw new TokenNeeded(repo, error.message, true);
      }
      throw error;
    }
  }
  try {
    // A commit the git objects keep needs no token
    return { value: await read() };
  } catch (error) {
    if (!(error instanceof RpcError && error.code === Code.NOT_FOUND)) {
      throw error;
    }
    if (hidden === true) {
      throw new TokenNeeded(repo, `${repo.host}/${repo.path} is a private repo: give your ${repo.host} token to read it`);
    }
    // A repo the host has no public one of, which the user's token may read, as one made private
    // since the source was added, whose record says nothing of it
    if (token !== undefined && !(await isPublicRepo(repo, git))) {
      return { value: await read(token), token };
    }
    throw error;
  }
}

/**
 * The refusal of a private repo that the app reads only once the window gives the user's token for
 * its host, or for the git server it's on, or a new one for a token the host refused, which names
 * the host.
 */
export class TokenNeeded extends RpcError {
  readonly host: RepoHost;
  readonly refused: boolean;

  constructor(repo: { host: RepoHost; path: string }, message: string, refused = false) {
    super(Code.UNAUTHENTICATED, message);
    this.host = repo.host;
    this.refused = refused;
  }
}

/** Whether a host refused the user's token, as a wrong or expired one. */
export const isRefusal = (error: unknown): error is RpcError => error instanceof RpcError && error.code === Code.UNAUTHENTICATED;
