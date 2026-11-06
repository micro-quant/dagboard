// When a git source's read sends the user's token: never to a repo the host has a public one of,
// only once the host says it has no public repo of that name, and on every read of a repo its
// record says is private.

import type { HostedRepo } from '@microquant/contracts/bundles';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { describe, expect, it } from 'vitest';
import type { Fetch, HostRoots } from '../../src/bundles/git-hosts.ts';
import { readWithToken } from '../../src/sources/git-tokens.ts';

const REPO: HostedRepo = { host: 'github.com', path: 'acme/rates' };
const TOKEN = 'token-of-the-user';
const ROOTS: HostRoots = { githubApi: 'https://api.github.test', githubRaw: 'https://raw.github.test', gitlabApi: 'https://gitlab.test/api/v4' };

// GitHub's API for the repo, public or not, and the URLs asked, with whether each sent a token
function github(isPublic: boolean) {
  const asked: { url: string; token: boolean }[] = [];
  const fetch: Fetch = async (url, init) => {
    asked.push({ url: String(url), token: init?.headers?.Authorization !== undefined });
    return isPublic
      ? new Response('{}', { headers: { 'Content-Type': 'application/json' } })
      : new Response('{"message":"Not Found"}', { status: 404 });
  };
  return { asked, git: { fetch, roots: ROOTS } };
}

// A read that answers what token it was given, and refuses with NOT_FOUND without one, `missing`
function reader(missing: boolean) {
  const tokens: (string | undefined)[] = [];
  const read = async (token?: string) => {
    tokens.push(token);
    if (missing && token === undefined) {
      throw new RpcError(Code.NOT_FOUND, 'no such repo');
    }
    return `read with ${token ?? 'no token'}`;
  };
  return { tokens, read };
}

describe('readWithToken', () => {
  it('reads a repo with no token first, and asks the host nothing when that read answers', async () => {
    const { asked, git } = github(true);
    const { tokens, read } = reader(false);
    expect(await readWithToken(REPO, undefined, () => TOKEN, git, read)).toEqual({ value: 'read with no token' });
    expect(tokens).toEqual([undefined]);
    expect(asked).toEqual([]);
  });

  it('sends the token once the host says it has no public repo of that name, and answers it was sent', async () => {
    const { asked, git } = github(false);
    const { tokens, read } = reader(true);
    expect(await readWithToken(REPO, undefined, () => TOKEN, git, read)).toEqual({ value: `read with ${TOKEN}`, token: TOKEN });
    expect(tokens).toEqual([undefined, TOKEN]);
    expect(asked).toEqual([{ url: `${ROOTS.githubApi}/repos/acme/rates`, token: false }]);
  });

  it('keeps the token from a repo the host has a public one of, and rejects as the read did', async () => {
    const { git } = github(true);
    const { tokens, read } = reader(true);
    await expect(readWithToken(REPO, undefined, () => TOKEN, git, read)).rejects.toMatchObject({ code: Code.NOT_FOUND });
    expect(tokens).toEqual([undefined]);
  });

  it('sends the token on every read of a repo the record says is private, asking the host nothing', async () => {
    const { asked, git } = github(false);
    const { tokens, read } = reader(true);
    expect(await readWithToken(REPO, true, () => TOKEN, git, read)).toEqual({ value: `read with ${TOKEN}`, token: TOKEN });
    expect(tokens).toEqual([TOKEN]);
    expect(asked).toEqual([]);
  });

  it('reads a private repo with no token from what the workspace keeps, and else asks for the token', async () => {
    const { git } = github(false);
    expect(await readWithToken(REPO, true, () => undefined, git, reader(false).read)).toEqual({ value: 'read with no token' });
    await expect(readWithToken(REPO, true, () => undefined, git, reader(true).read)).rejects.toMatchObject({ code: Code.UNAUTHENTICATED });
  });

  it('rejects as the read does without a token, and for an error other than NOT_FOUND', async () => {
    const { asked, git } = github(false);
    await expect(readWithToken(REPO, undefined, () => undefined, git, reader(true).read)).rejects.toMatchObject({ code: Code.NOT_FOUND });
    const failing = async () => {
      throw new RpcError(Code.UNAVAILABLE, 'host down');
    };
    await expect(readWithToken(REPO, undefined, () => TOKEN, git, failing)).rejects.toMatchObject({ code: Code.UNAVAILABLE });
    expect(asked).toEqual([]);
  });
});
