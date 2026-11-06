// The hosts' limits of requests: which answers are a limit, and what the user is told to wait for.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rateLimited, waitOf } from '../../../src/bundles/git-hosts/limits.ts';

const answer = (status: number, headers: Record<string, string> = {}, body = '') => new Response(body, { status, headers });

describe('rateLimited', () => {
  it('isn\'t a limit for an answer other than 403 or 429, or a 403 with requests left and nothing that names a limit', async () => {
    for (const status of [200, 401, 404, 500]) {
      expect(await rateLimited('github.com', 'your token', answer(status, { 'X-RateLimit-Remaining': '0' }))).toBeUndefined();
    }
    expect(await rateLimited('github.com', 'your token', answer(403, { 'X-RateLimit-Remaining': '5' }))).toBeUndefined();
  });

  it('tells the user to wait for a secondary limit, from Retry-After or GitHub\'s message, and leaves the body readable', async () => {
    expect(await rateLimited('github.com', 'your token', answer(403, { 'Retry-After': '120' })))
      .toBe('github.com takes only so many requests at once, and has had more than that from your token. Try again in 2 minutes.');
    const response = answer(403, {}, 'You have exceeded a secondary rate limit');
    expect(await rateLimited('github.com', 'this computer without an account', response))
      .toBe('github.com takes only so many requests at once, and has had more than that from this computer without an account. Try again in a minute.');
    expect(await response.text()).toBe('You have exceeded a secondary rate limit');
  });

  it('says the requests are used up, and when more are allowed where the host says', async () => {
    expect(await rateLimited('gitlab.com', 'your token', answer(429))).toBe('gitlab.com has had all the requests it takes from your token for now.');
    const reset = 1_800_000_000;
    expect(await rateLimited('github.com', 'your token', answer(403, { 'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset': String(reset) })))
      .toBe(`github.com has had all the requests it takes from your token for now. It allows more at ${new Date(reset * 1000).toLocaleTimeString()}.`);
    expect(await rateLimited('gitlab.com', 'your token', answer(429, { 'RateLimit-Remaining': '0', 'RateLimit-Reset': 'soon' })))
      .toBe('gitlab.com has had all the requests it takes from your token for now.');
  });
});

describe('waitOf', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-01-01T12:00:00Z') });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('rounds Retry-After\'s seconds or date up to minutes, and says a minute without one', () => {
    expect(waitOf(null)).toBe('a minute');
    expect(waitOf('0')).toBe('a minute');
    expect(waitOf('61')).toBe('2 minutes');
    expect(waitOf(' 600 ')).toBe('10 minutes');
    expect(waitOf('soon')).toBe('a minute');
    expect(waitOf('Thu, 01 Jan 2026 12:28:00 GMT')).toBe('28 minutes');
    expect(waitOf('Thu, 01 Jan 2026 11:00:00 GMT')).toBe('a minute');
  });
});
