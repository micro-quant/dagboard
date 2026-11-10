import { describe, expect, it } from 'vitest';
import { dueRefresh, RENEW_BEFORE_MS, Renewals, renewIn, type Timers } from '../../src/drive-sign-in/renewal.ts';

const CONFIG = { clientId: 'client', authorize: 'https://sign-in.example/authorize', token: 'https://sign-in.example/token', scope: '' };
const TOKEN_ITSELF = { clientId: 'client', authorize: 'https://sign-in.example/authorize', scope: '' };
const SESSION = { access: 'a', expires: 10 * 60_000, refresh: 'r' };

describe('the renewals of a sign-in', () => {
  it('renews with the refresh token once the sign-in expires within RENEW_BEFORE_MS', () => {
    expect(dueRefresh(SESSION, CONFIG, SESSION.expires - RENEW_BEFORE_MS - 1)).toBeUndefined();
    expect(dueRefresh(SESSION, CONFIG, SESSION.expires - RENEW_BEFORE_MS)).toBe('r');
    expect(dueRefresh(SESSION, CONFIG, SESSION.expires + 1)).toBe('r');
  });

  it('never renews without a refresh token or a token endpoint', () => {
    expect(dueRefresh({ access: 'a', expires: 0 }, CONFIG, 1)).toBeUndefined();
    expect(dueRefresh(SESSION, TOKEN_ITSELF, SESSION.expires)).toBeUndefined();
    expect(renewIn({ access: 'a', expires: 0 }, CONFIG, 1)).toBeUndefined();
    expect(renewIn(SESSION, TOKEN_ITSELF, 0)).toBeUndefined();
    expect(renewIn(SESSION, undefined, 0)).toBeUndefined();
    expect(renewIn(undefined, CONFIG, 0)).toBeUndefined();
  });

  it('schedules the renewal RENEW_BEFORE_MS before the sign-in expires, at once where that has passed', () => {
    expect(renewIn(SESSION, CONFIG, 0)).toBe(SESSION.expires - RENEW_BEFORE_MS);
    expect(renewIn(SESSION, CONFIG, SESSION.expires)).toBe(0);
  });

  it("keeps one renewal of each provider's, and none once stopped", () => {
    const pending = new Map<number, { ms: number; run: () => void }>();
    let next = 0;
    const timers: Timers = {
      setTimeout: (run, ms) => (pending.set(++next, { ms, run }), next),
      clearTimeout: (timer) => void pending.delete(Number(timer)),
    };
    const renewed: string[] = [];
    const renewals = new Renewals<string>(timers, (provider) => renewed.push(provider));
    renewals.later('a', 100);
    renewals.later('a', 200);
    renewals.later('b', 300);
    expect([...pending.values()].map(({ ms }) => ms)).toEqual([200, 300]);
    // A timer that ran is gone, as the browser's are
    pending.forEach(({ run }, id) => {
      pending.delete(id);
      run();
    });
    expect(renewed).toEqual(['a', 'b']);
    renewals.later('a', 100);
    renewals.later('a', undefined);
    renewals.later('b', 300);
    expect(pending.size).toBe(1);
    renewals.stop();
    expect(pending.size).toBe(0);
    renewals.later('a', 100);
    expect(pending.size).toBe(0);
  });
});
