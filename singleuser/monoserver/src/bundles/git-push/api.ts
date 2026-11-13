// A repo's host as a push asks it, the one place a push's requests are sent: each with the user's
// token for the host as a bearer token in the Authorization header and nowhere else, and each
// answer that isn't OK mapped to the RpcError that says why. Also the push's errors that the hosts'
// modules name, and the shas and base64 the hosts' answers and requests carry.

import type { HostedRepo } from '@microquant/contracts/bundles';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { base64Encode } from '@bufbuild/protobuf/wire';
import { githubCantWrite, githubRefusedRef, gitlabProtected, rateLimited, type Fetch } from '../git-hosts.ts';
import { messageOf } from '../../errors.ts';

export const base64 = (bytes: Uint8Array): string => base64Encode(bytes);

// A commit's or a tree's sha from the host's answer, which must have one
export function sha(value: string | undefined, api: PushApi): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{40}$/.test(value)) {
    throw new RpcError(Code.UNAVAILABLE, `${api.repo.host} answered no commit for ${api.name}`);
  }
  return value;
}

// A repo's host, which answers the push's requests with the user's token, or says why it doesn't
export class PushApi {
  readonly repo: HostedRepo;
  readonly name: string;
  private readonly token: string;
  private readonly fetch: Fetch;

  constructor(repo: HostedRepo, token: string, fetch: Fetch) {
    this.repo = repo;
    this.name = `${repo.host}/${repo.path}`;
    this.token = token;
    this.fetch = fetch;
  }

  missingRepo = (): RpcError =>
    new RpcError(Code.NOT_FOUND, `There's no repo ${this.name} that your token can see. Check the repo's URL, and that the token has access to it.`);

  missingBase = (commit: string): RpcError => new RpcError(
    Code.FAILED_PRECONDITION,
    `${this.name} doesn't have the commit ${commit.slice(0, 7)} your changes start on, so nothing was published. Sync the fork with the library's repo, or publish to another repo.`,
  );

  otherCommits = (branch: string): RpcError => new RpcError(
    Code.FAILED_PRECONDITION,
    `The branch ${branch} of ${this.name} has commits that aren't the ones you're publishing, so nothing was published. Delete that branch, or publish to another repo.`,
  );

  refusedRef = async (branch: string, response: Response): Promise<RpcError> =>
    new RpcError(Code.PERMISSION_DENIED, await githubRefusedRef(this.repo.path, branch, response));

  movedMeanwhile = (branch: string): RpcError =>
    new RpcError(Code.ABORTED, `The branch ${branch} of ${this.name} moved while the app pushed to it, so nothing was pushed. Push again.`);

  /**
   * The JSON the host answers, or undefined for an answer whose status is in `allowed`, which the
   * caller takes as it means.
   */
  async json<T>(method: string, url: string, body?: unknown, allowed: number[] = []): Promise<T> {
    const response = await this.send(method, url, body);
    if (allowed.includes(response.status)) {
      return undefined as T;
    }
    await this.check(method, response);
    return (await response.json()) as T;
  }

  /** The host's answer, which is ok, or has its status in `allowed`, which the caller reads. */
  async answer(method: string, url: string, body: unknown, allowed: number[]): Promise<Response> {
    const response = await this.send(method, url, body);
    if (!allowed.includes(response.status)) {
      await this.check(method, response);
    }
    return response;
  }

  // A JSON page, and the next page's number, which GitLab's X-Next-Page gives, empty on the last
  async page<T>(url: string): Promise<{ body: T; next: string | null }> {
    const response = await this.send('GET', url);
    await this.check('GET', response);
    return { body: (await response.json()) as T, next: response.headers.get('X-Next-Page') || null };
  }

  private async send(method: string, url: string, body?: unknown): Promise<Response> {
    const headers: Record<string, string> = { Accept: 'application/json', Authorization: `Bearer ${this.token}` };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    try {
      return await this.fetch(url, { method, headers, ...(body !== undefined && { body: JSON.stringify(body) }) });
    } catch (err) {
      throw new RpcError(Code.UNAVAILABLE, `The app couldn't reach ${this.repo.host}: ${messageOf(err)}`);
    }
  }

  private async check(method: string, response: Response): Promise<void> {
    if (response.ok) {
      return;
    }
    const limited = await rateLimited(this.repo.host, 'your token', response);
    if (limited !== undefined) {
      throw new RpcError(Code.RESOURCE_EXHAUSTED, limited);
    }
    if (response.status === 401) {
      throw new RpcError(Code.UNAUTHENTICATED, `${this.repo.host} refused your token: it may be wrong or expired. Paste a new one.`);
    }
    // GitHub answers 404 rather than 403 to some writes a token may not make, in a repo it can read
    if (this.repo.host === 'github.com' && (response.status === 403 || (response.status === 404 && method !== 'GET'))) {
      throw new RpcError(Code.PERMISSION_DENIED, await githubCantWrite(this.repo.path, response));
    }
    if (response.status === 403) {
      throw new RpcError(
        Code.PERMISSION_DENIED,
        (await gitlabProtected(this.repo.path, response)) ?? `Your token can't push to ${this.name}: give it the api scope, and at least the Developer role in this project.`,
      );
    }
    if (response.status === 404) {
      throw this.missingRepo();
    }
    throw new RpcError(Code.UNAVAILABLE, `${this.repo.host} answered ${response.status} ${response.statusText} for ${this.name}`.trimEnd());
  }
}
