import { describe, expect, it } from 'vitest';
import { authorizeUrl, challenge, random, type DriveSignInConfig } from '../../src/drive-sign-in/request.ts';

const REDIRECT = 'https://app.example/drive-sign-in.html';
const CODE: DriveSignInConfig = { clientId: 'client', authorize: 'https://sign-in.example/authorize?ignored=1', token: 'https://sign-in.example/token', scope: 'files offline', params: { prompt: 'consent' }, hint: 'login_hint' };

describe("a provider's sign-in request", () => {
  it('asks for a code with PKCE where the provider has a token endpoint, with its parameters and the account hint', () => {
    const url = new URL(authorizeUrl(CODE, REDIRECT, 'the-state', 'the-challenge', 'user@example.com'));
    expect(url.origin + url.pathname).toBe('https://sign-in.example/authorize');
    expect([...url.searchParams]).toEqual([
      ['client_id', 'client'], ['redirect_uri', REDIRECT], ['response_type', 'code'], ['scope', 'files offline'], ['state', 'the-state'],
      ['code_challenge', 'the-challenge'], ['code_challenge_method', 'S256'], ['prompt', 'consent'], ['login_hint', 'user@example.com'],
    ]);
  });

  it('asks for the access token itself without a challenge, and for no scope where the config has none', () => {
    const url = new URL(authorizeUrl({ clientId: 'client', authorize: 'https://sign-in.example/authorize', scope: '' }, REDIRECT, 'the-state'));
    expect(Object.fromEntries(url.searchParams)).toEqual({ client_id: 'client', redirect_uri: REDIRECT, response_type: 'token', state: 'the-state' });
  });

  it("sends no hint to a provider that takes none, or without the session's email", () => {
    expect(new URL(authorizeUrl({ ...CODE, hint: undefined }, REDIRECT, 's', 'c', 'user@example.com')).search).not.toContain('example.com');
    expect(new URL(authorizeUrl(CODE, REDIRECT, 's', 'c')).searchParams.has('login_hint')).toBe(false);
  });

  it("makes PKCE's S256 challenge of a verifier, in base64url", async () => {
    // The example of PKCE's specification, RFC 7636's appendix B
    expect(await challenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  it('makes random strings of the bytes asked for, in base64url, a new one each time', () => {
    expect(random(16)).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(random(48)).toMatch(/^[A-Za-z0-9_-]{64}$/);
    expect(random(16)).not.toBe(random(16));
  });
});
