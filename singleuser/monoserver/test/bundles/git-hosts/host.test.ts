// A repo's host as the app asks it: the token sent as a bearer token only where there is one, and
// each answer that isn't OK as the error that says why, which never holds the token.

import { EMPTY_REPO, GIT_HOSTS_ERROR_DOMAIN, type HostedRepo } from '@microquant/contracts/bundles';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { describe, expect, it, vi } from 'vitest';
import { Host } from '../../../src/bundles/git-hosts/host.ts';
import type { Fetch } from '../../../src/bundles/git-hosts/roots.ts';

const TOKEN = 'fake-token-for-tests';

function recording(answer: () => Response): { fetch: Fetch; sent: Parameters<Fetch>[] } {
  const sent: Parameters<Fetch>[] = [];
  return { sent, fetch: (url, init) => (sent.push([url, init]), Promise.resolve(answer())) };
}

async function refusal(promise: Promise<unknown>): Promise<RpcError> {
  const error = await promise.then(() => undefined, (e: unknown) => e);
  if (!(error instanceof RpcError)) {
    throw new Error(`expected an RpcError, got ${String(error)}`);
  }
  return error;
}

const github: HostedRepo = { host: 'github.com', path: 'ada/lib' };
const missing = () => new RpcError(Code.NOT_FOUND, 'missing');

describe('Host\'s requests', () => {
  it('send no token without one, and no headers where the request has none', async () => {
    const { fetch, sent } = recording(() => new Response('{}'));
    const host = new Host(github, fetch);
    await host.json('https://api.test/a', missing);
    await host.bytes('https://raw.test/b', missing);
    expect(sent).toEqual([['https://api.test/a', { headers: { Accept: 'application/json' } }], ['https://raw.test/b', undefined]]);
  });

  it('send the token as a bearer token in the Authorization header alone, with the request\'s own headers', async () => {
    const { fetch, sent } = recording(() => new Response('x'));
    const host = new Host(github, fetch, TOKEN);
    await host.text('https://api.test/a', missing, { Accept: 'application/vnd.github.sha' });
    await host.bytes('https://api.test/b', missing);
    expect(sent).toEqual([
      ['https://api.test/a', { headers: { Accept: 'application/vnd.github.sha', Authorization: `Bearer ${TOKEN}` } }],
      ['https://api.test/b', { headers: { Authorization: `Bearer ${TOKEN}` } }],
    ]);
  });
});

describe('Host\'s refusals', () => {
  it('map each answer to the error that says why, holding no token, and log nothing', async () => {
    const logged = vi.spyOn(console, 'log');
    const warned = vi.spyOn(console, 'warn');
    const failed = vi.spyOn(console, 'error');
    const at = async (status: number, token?: string, host: HostedRepo = github) =>
      refusal(new Host(host, recording(() => new Response('{}', { status })).fetch, token).json('https://api.test/a', missing));
    expect((await at(401, TOKEN)).code).toBe(Code.UNAUTHENTICATED);
    expect((await at(403, TOKEN)).code).toBe(Code.PERMISSION_DENIED);
    expect((await at(401)).code).toBe(Code.UNAVAILABLE);
    expect((await at(404, TOKEN)).message).toBe('missing');
    expect((await at(422)).message).toBe('missing');
    expect((await at(409)).details).toEqual([expect.objectContaining({ reason: EMPTY_REPO, domain: GIT_HOSTS_ERROR_DOMAIN })]);
    expect((await at(409, undefined, { host: 'gitlab.com', path: 'ada/lib' })).message).toBe('missing');
    const failing = await refusal(new Host(github, () => Promise.resolve(new Response('', { status: 500, statusText: 'Server Error' })), TOKEN).json('u', missing));
    expect([failing.code, failing.message]).toEqual([Code.UNAVAILABLE, 'github.com answered 500 Server Error for github.com/ada/lib']);
    const offline = await refusal(new Host(github, () => Promise.reject(new TypeError('Failed to fetch')), TOKEN).json('https://api.test/a', missing));
    expect([offline.code, offline.message]).toEqual([Code.UNAVAILABLE, 'The app couldn\'t reach github.com: Failed to fetch']);
    for (const status of [401, 403, 409, 429, 500]) {
      expect(JSON.stringify(await at(status, TOKEN))).not.toContain(TOKEN);
    }
    expect([...logged.mock.calls, ...warned.mock.calls, ...failed.mock.calls]).toEqual([]);
    vi.restoreAllMocks();
  });

  it('name the repo the token can\'t see, or the public repo there isn\'t', () => {
    const noFetch: Fetch = () => Promise.reject(new Error('no request'));
    expect(new Host(github, noFetch).missingRepo().message).toMatch(/^There's no public repo github\.com\/ada\/lib\./);
    expect(new Host(github, noFetch, TOKEN).missingRef('v1')().message)
      .toBe('github.com/ada/lib has no branch, tag or commit "v1", or isn\'t a repo your token can see');
  });
});

describe('Host\'s answers', () => {
  it('read a body only while it fits the limit, as it comes', async () => {
    const chunks = (n: number) => new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < n; i++) {
          controller.enqueue(new Uint8Array(10).fill(i));
        }
        controller.close();
      },
    });
    const host = (body: () => ReadableStream<Uint8Array>, headers: Record<string, string> = {}) =>
      new Host(github, () => Promise.resolve(new Response(body(), { headers })));
    expect((await host(() => chunks(3)).bytes('u', missing, 30))?.length).toBe(30);
    expect(await host(() => chunks(3)).bytes('u', missing, 29)).toBeUndefined();
    expect(await host(() => chunks(1), { 'Content-Length': '100' }).bytes('u', missing, 50)).toBeUndefined();
    expect((await host(() => chunks(5)).bytes('u', missing))?.length).toBe(50);
  });

  it('take a commit only as its full sha, and the next page from X-Next-Page', async () => {
    const host = new Host(github, () => Promise.resolve(new Response('[1]', { headers: { 'X-Next-Page': '' } })));
    expect(host.commitOf('a'.repeat(40), 'main')).toBe('a'.repeat(40));
    expect(() => host.commitOf('abc', 'main')).toThrow('github.com/ada/lib answered no commit for main');
    expect(await host.page('u', missing)).toEqual({ body: [1], next: null });
  });
});
