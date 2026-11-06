import { describe, expect, it } from 'vitest';
import { accessOf, expiresAt, scopeOf, sessionOf } from '../../src/drive-sign-in/session.ts';

describe('a sign-in as the window keeps it', () => {
  it('reads back a kept sign-in, with its refresh token and scopes where it has them', () => {
    expect(sessionOf({ access: 'a', expires: 5, refresh: 'r', scope: 's t' })).toEqual({ access: 'a', expires: 5, refresh: 'r', scope: 's t' });
    expect(sessionOf({ access: 'a', expires: 5, refresh: '', scope: '' })).toEqual({ access: 'a', expires: 5 });
  });

  it('reads nothing that has no access token or no expiry', () => {
    for (const kept of [null, undefined, 'a', {}, { access: '', expires: 5 }, { access: 'a' }, { access: 'a', expires: '5' }]) {
      expect(sessionOf(kept)).toBeUndefined();
    }
  });

  it('keeps only scopes that are a string with something in it', () => {
    expect(scopeOf('files')).toEqual({ scope: 'files' });
    expect(scopeOf('')).toEqual({});
    expect(scopeOf(3)).toEqual({});
  });

  it("expires when the provider says, and in an hour where it doesn't say a positive number", () => {
    expect(expiresAt(1000, 60)).toBe(61_000);
    expect(expiresAt(1000, '60')).toBe(61_000);
    for (const seconds of [undefined, 0, -5, 'soon', Infinity]) {
      expect(expiresAt(1000, seconds)).toBe(1000 + 3_600_000);
    }
  });

  it('gives the access token only until it expires', () => {
    expect(accessOf({ access: 'a', expires: 10 }, 9)).toBe('a');
    expect(accessOf({ access: 'a', expires: 10 }, 10)).toBeUndefined();
    expect(accessOf(undefined, 0)).toBeUndefined();
  });
});
