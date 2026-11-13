// A repo's host as the app asks it, the one place its requests are sent: each with the user's
// token for the host, where there is one, as a bearer token in the Authorization header and
// nowhere else, and each answer that isn't OK mapped to the RpcError that says why, with the
// refusals the hosts' modules name for a repo, a ref or a file that isn't there.

import { EMPTY_REPO, GIT_HOSTS_ERROR_DOMAIN, type HostedRepo } from '@microquant/contracts/bundles';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { rateLimited } from './limits.ts';
import type { Fetch } from './roots.ts';
import { messageOf } from '../../errors.ts';

// Whether `error` refuses a repo as empty (Host.emptyRepo)
const isEmptyRepo = (error: RpcError): boolean =>
  error.details.some((detail) => {
    const { reason, domain } = detail as { reason?: unknown; domain?: unknown };
    return reason === EMPTY_REPO && domain === GIT_HOSTS_ERROR_DOMAIN;
  });

/** A repo's host, which answers its requests, with the user's token for a private repo, or says why it doesn't. */
export class Host {
  readonly repo: HostedRepo;
  readonly name: string;
  readonly token?: string;
  private readonly fetch: Fetch;

  constructor(repo: HostedRepo, fetch: Fetch, token?: string) {
    this.repo = repo;
    this.name = `${repo.host}/${repo.path}`;
    this.fetch = fetch;
    this.token = token;
  }

  missingRepo = (): RpcError => new RpcError(Code.NOT_FOUND, this.token === undefined
    ? `There's no public repo ${this.name}. Check its URL; for a private repo, add it as a source with your token for ${this.repo.host}.`
    : `There's no repo ${this.name} that your token can see. Check its URL, and that the token can read the repo.`);
  missingRef = (ref: string) => (): RpcError =>
    new RpcError(Code.NOT_FOUND, `${this.name} has no branch, tag or commit ${JSON.stringify(ref)}, or isn't a ${this.token === undefined ? 'public repo' : 'repo your token can see'}`);
  missingFile = (path: string) => (): RpcError => new RpcError(Code.NOT_FOUND, `${this.name} has no file ${path}`);
  // A repo with no commit, whose ErrorInfo lets the app say so in the user's language
  emptyRepo = (): RpcError => new RpcError(Code.FAILED_PRECONDITION, `The repo ${this.name} is empty: it has no commit yet.`, [
    { '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: EMPTY_REPO, domain: GIT_HOSTS_ERROR_DOMAIN, metadata: { repo: this.name } },
  ]);

  // A commit's full sha, as a host answered it for `ref`, or UNAVAILABLE for anything else
  commitOf(commit: unknown, ref: string): string {
    if (typeof commit !== 'string' || !/^[0-9a-f]{40}$/.test(commit)) {
      throw new RpcError(Code.UNAVAILABLE, `${this.name} answered no commit for ${ref}`);
    }
    return commit;
  }

  async json<T>(url: string, missing: () => RpcError): Promise<T> {
    return (await (await this.get(url, missing, { Accept: 'application/json' })).json()) as T;
  }

  // Whether the host answers `url`, rather than that it has nothing there, or that the repo is empty
  async has(url: string): Promise<boolean> {
    try {
      await (await this.get(url, () => new RpcError(Code.NOT_FOUND, url), { Accept: 'application/json' })).body?.cancel();
      return true;
    } catch (error) {
      if (error instanceof RpcError && (error.code === Code.NOT_FOUND || isEmptyRepo(error))) {
        return false;
      }
      throw error;
    }
  }

  async text(url: string, missing: () => RpcError, headers: Record<string, string>): Promise<string> {
    return (await this.get(url, missing, headers)).text();
  }

  // The body, read until it has more than `limit` bytes, when it's dropped and the answer is undefined
  async bytes(url: string, missing: () => RpcError, limit = Infinity, headers?: Record<string, string>): Promise<Uint8Array | undefined> {
    const response = await this.get(url, missing, headers);
    try {
      if (Number(response.headers.get('Content-Length')) > limit) {
        await response.body?.cancel();
        return undefined;
      }
      if (response.body === null || limit === Infinity) {
        return new Uint8Array(await response.arrayBuffer());
      }
      // The length may be the compressed body's, or missing, so the body is counted as it comes
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
        size += chunk.value.length;
        if (size > limit) {
          await reader.cancel();
          return undefined;
        }
        chunks.push(chunk.value);
      }
      const bytes = new Uint8Array(size);
      chunks.reduce((at, chunk) => (bytes.set(chunk, at), at + chunk.length), 0);
      return bytes;
    } catch (err) {
      throw this.unreachable(err);
    }
  }

  // A JSON page, and the next page's number, which GitLab's X-Next-Page gives, empty on the last
  async page<T>(url: string, missing: () => RpcError): Promise<{ body: T; next: string | null }> {
    const response = await this.get(url, missing, { Accept: 'application/json' });
    return { body: (await response.json()) as T, next: response.headers.get('X-Next-Page') || null };
  }

  private unreachable = (err: unknown): RpcError =>
    new RpcError(Code.UNAVAILABLE, `The app couldn't reach ${this.repo.host}: ${messageOf(err)}`);

  private async get(url: string, missing: () => RpcError, headers?: Record<string, string>): Promise<Response> {
    const fetch = this.fetch;
    const sent = this.token === undefined ? headers : { ...headers, Authorization: `Bearer ${this.token}` };
    let response: Response;
    try {
      response = await fetch(url, sent === undefined ? undefined : { headers: sent });
    } catch (err) {
      throw this.unreachable(err);
    }
    if (response.ok) {
      return response;
    }
    const limited = await rateLimited(this.repo.host, this.token === undefined ? 'this computer without an account' : 'your token', response);
    if (limited !== undefined) {
      throw new RpcError(Code.RESOURCE_EXHAUSTED, limited);
    }
    if (response.status === 401 && this.token !== undefined) {
      throw new RpcError(Code.UNAUTHENTICATED, `${this.repo.host} refused your token: it may be wrong or expired. Give a new one.`);
    }
    if (response.status === 403 && this.token !== undefined) {
      throw new RpcError(Code.PERMISSION_DENIED, `Your token can't read ${this.name}: give it read access to the repo's contents.`);
    }
    // GitHub answers 409 for an empty repo's commits, trees and files, whatever the ref
    if (response.status === 409 && this.repo.host === 'github.com') {
      throw this.emptyRepo();
    }
    // and 422 for a ref it can't resolve
    if (response.status === 404 || response.status === 409 || response.status === 422) {
      throw missing();
    }
    throw new RpcError(Code.UNAVAILABLE, `${this.repo.host} answered ${response.status} ${response.statusText} for ${this.name}`.trimEnd());
  }
}
