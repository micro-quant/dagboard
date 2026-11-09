// A push's requests to a host: the token, the body, the answers it lets through, and the errors.

import type { HostedRepo } from '@microquant/contracts/bundles';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { describe, expect, it } from 'vitest';
import { PushApi, sha } from '../../../src/bundles/git-push/api.ts';

const REPO: HostedRepo = { host: 'github.com', path: 'ada/repo' };
const GITLAB: HostedRepo = { host: 'gitlab.com', path: 'ada/repo' };

const apiAnswering = (repo: HostedRepo, answer: () => Response) => {
  const sent: { url: string; init: RequestInit }[] = [];
  const api = new PushApi(repo, 'tok', async (url, init) => {
    sent.push({ url: String(url), init: init ?? {} });
    return answer();
  });
  return { api, sent };
};

const codeOf = async (promise: Promise<unknown>): Promise<number | undefined> => {
  try {
    await promise;
  } catch (err) {
    return err instanceof RpcError ? err.code : undefined;
  }
  return undefined;
};

describe('PushApi', () => {
  it('sends the token as a bearer token, and JSON only with a body', async () => {
    const { api, sent } = apiAnswering(REPO, () => Response.json({ ok: 1 }));
    expect(await api.json('GET', 'https://api.example/a')).toEqual({ ok: 1 });
    await api.json('POST', 'https://api.example/b', { x: 1 });
    expect(sent[0]?.init).toEqual({ method: 'GET', headers: { Accept: 'application/json', Authorization: 'Bearer tok' } });
    expect(sent[1]?.init).toEqual({
      method: 'POST', headers: { Accept: 'application/json', Authorization: 'Bearer tok', 'Content-Type': 'application/json' }, body: '{"x":1}',
    });
  });

  it('gives undefined for an allowed status, and the answer itself to answer()', async () => {
    const { api } = apiAnswering(REPO, () => new Response('', { status: 422 }));
    expect(await api.json('GET', 'https://api.example/a', undefined, [422])).toBeUndefined();
    expect((await api.answer('PATCH', 'https://api.example/a', {}, [422])).status).toBe(422);
  });

  it('reads the next page from X-Next-Page, empty on the last', async () => {
    let next = '2';
    const { api } = apiAnswering(GITLAB, () => Response.json([], { headers: { 'X-Next-Page': next } }));
    expect(await api.page('https://api.example/tree')).toEqual({ body: [], next: '2' });
    next = '';
    expect(await api.page('https://api.example/tree')).toEqual({ body: [], next: null });
  });

  it('maps refusals and failures to their codes', async () => {
    expect(await codeOf(apiAnswering(REPO, () => new Response('', { status: 401 })).api.json('GET', 'https://api.example/a'))).toBe(Code.UNAUTHENTICATED);
    expect(await codeOf(apiAnswering(REPO, () => new Response('{}', { status: 404 })).api.json('POST', 'https://api.example/a', {}))).toBe(Code.PERMISSION_DENIED);
    expect(await codeOf(apiAnswering(REPO, () => new Response('{}', { status: 404 })).api.json('GET', 'https://api.example/a'))).toBe(Code.NOT_FOUND);
    expect(await codeOf(apiAnswering(GITLAB, () => new Response('{}', { status: 403 })).api.json('POST', 'https://api.example/a', {}))).toBe(Code.PERMISSION_DENIED);
    expect(await codeOf(apiAnswering(GITLAB, () => new Response('', { status: 500 })).api.json('GET', 'https://api.example/a'))).toBe(Code.UNAVAILABLE);
    const unreachable = new PushApi(REPO, 'tok', async () => {
      throw new Error('offline');
    });
    expect(await codeOf(unreachable.json('GET', 'https://api.example/a'))).toBe(Code.UNAVAILABLE);
  });
});

describe('sha', () => {
  it('takes a 40-digit hex sha, and refuses anything else as no commit', () => {
    const { api } = apiAnswering(REPO, () => Response.json({}));
    expect(sha('a'.repeat(40), api)).toBe('a'.repeat(40));
    expect(() => sha(undefined, api)).toThrow('github.com answered no commit for github.com/ada/repo');
    expect(() => sha('A'.repeat(40), api)).toThrow(RpcError);
  });
});
