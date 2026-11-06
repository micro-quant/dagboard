import { Code } from '@microquant/api-core';
import { describe, expect, it } from 'vitest';
import { Unreachable } from '../../src/drive-sign-in/errors.ts';
import { requestTokens } from '../../src/drive-sign-in/tokens.ts';

const CONFIG = { clientId: 'client', authorize: 'https://sign-in.example/authorize', token: 'https://sign-in.example/token', scope: 'files' };

// Calls requestTokens with a fake token endpoint that answers `answer`, and gives the request it got too
async function exchange(answer: () => Response | Promise<Response>, fields: Record<string, string>, scope?: string) {
  const requests: { url: string; init: RequestInit }[] = [];
  const fetch = async (url: string, init: RequestInit) => {
    requests.push({ url, init });
    return answer();
  };
  const session = await requestTokens({ fetch, name: 'The Drive', expiry: (seconds) => 1000 + Number(seconds) }, CONFIG, fields, scope);
  return { session, requests };
}

describe("a provider's token endpoint", () => {
  it("posts the fields as a form with the app's client ID, and keeps the tokens, expiry and scopes it answers", async () => {
    const { session, requests } = await exchange(
      () => Response.json({ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 60, scope: 'files more' }),
      { grant_type: 'authorization_code', code: 'the-code', code_verifier: 'the-verifier' }, 'files',
    );
    expect(session).toEqual({ access: 'access-1', expires: 1060, refresh: 'refresh-1', scope: 'files more' });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.url).toBe(CONFIG.token);
    expect(requests[0]!.init.method).toBe('POST');
    expect(Object.fromEntries(new URLSearchParams(String(requests[0]!.init.body)))).toEqual({
      client_id: 'client', grant_type: 'authorization_code', code: 'the-code', code_verifier: 'the-verifier',
    });
  });

  it('keeps the refresh token it renewed with, and the scopes asked for, where the answer has neither', async () => {
    const { session } = await exchange(() => Response.json({ access_token: 'access-2', expires_in: 60 }), { grant_type: 'refresh_token', refresh_token: 'refresh-1' }, 'files');
    expect(session).toEqual({ access: 'access-2', expires: 1060, refresh: 'refresh-1', scope: 'files' });
  });

  it("rejects as unreachable where the endpoint can't be reached or fails, so the window tries again", async () => {
    await expect(exchange(() => Promise.reject(new TypeError('offline')), {})).rejects.toBeInstanceOf(Unreachable);
    await expect(exchange(() => new Response('', { status: 503 }), {})).rejects.toThrow('The Drive answered 503');
  });

  it("rejects with PERMISSION_DENIED and the provider's reason where it refuses or gives no access token", async () => {
    for (const [answer, said] of [
      [Response.json({ error: 'invalid_grant', error_description: 'The code expired' }, { status: 400 }), 'The code expired'],
      [Response.json({ error: 'invalid_grant' }, { status: 400 }), 'invalid_grant'],
      [new Response('not json', { status: 401 }), '401'],
      [Response.json({ access_token: '' }), '200'],
    ] as const) {
      const refused = await exchange(() => answer, {}).then(() => undefined, (err: unknown) => err);
      if (!(refused instanceof Response)) {
        throw new Error(`Expected the error Response, got ${String(refused)}`);
      }
      expect(await refused.json()).toMatchObject({ code: Code.PERMISSION_DENIED, message: `The Drive refused the app's sign-in: ${said}` });
    }
  });
});
