// Which release each client runs: seen running, forgotten once gone, and the releases kept.

import { describe, expect, it } from 'vitest';
import { keptReleases, markRunning, NEW_CLIENT_GRACE, settleClients, type TrackedClient } from '../../src/service-worker/clients.ts';

describe('markRunning', () => {
  it('marks a named client seen once, and ignores one it never named', () => {
    const clients: Record<string, TrackedClient> = { a: { release: 'r1', since: 0 } };
    expect(markRunning(clients, 'a')).toBe(true);
    expect(clients.a.listed).toBe(true);
    expect(markRunning(clients, 'a')).toBe(false);
    expect(markRunning(clients, 'b')).toBe(false);
    expect(clients).toEqual({ a: { release: 'r1', since: 0, listed: true } });
  });
});

describe('settleClients', () => {
  const known = (release: string): boolean => release !== 'gone';

  it('marks a live client seen, and keeps a new one through its grace', () => {
    const clients: Record<string, TrackedClient> = { live: { release: 'r1', since: 0 }, starting: { release: 'r1', since: 0 } };
    expect(settleClients(clients, new Set(['live']), NEW_CLIENT_GRACE, known)).toBe(true);
    expect(clients).toEqual({ live: { release: 'r1', since: 0, listed: true }, starting: { release: 'r1', since: 0 } });
    expect(settleClients(clients, new Set(['live']), NEW_CLIENT_GRACE, known)).toBe(false);
  });

  it('forgets a client gone after it was seen, or past its grace', () => {
    const clients: Record<string, TrackedClient> = { seen: { release: 'r1', since: 0, listed: true }, late: { release: 'r1', since: 0 } };
    expect(settleClients(clients, new Set(), NEW_CLIENT_GRACE + 1, known)).toBe(true);
    expect(clients).toEqual({});
  });

  it("forgets a seen client whose release it no longer has, and marks an unseen live one first", () => {
    const clients: Record<string, TrackedClient> = { seen: { release: 'gone', since: 0, listed: true }, unseen: { release: 'gone', since: 0 } };
    expect(settleClients(clients, new Set(['seen', 'unseen']), 0, known)).toBe(true);
    expect(clients).toEqual({ unseen: { release: 'gone', since: 0, listed: true } });
  });
});

describe('keptReleases', () => {
  it('keeps the current release, those being precached, and each one a client runs', () => {
    const kept = keptReleases('r3', ['r4'], { a: { release: 'r1', since: 0 }, b: { release: 'r1', since: 0, listed: true } });
    expect([...kept].sort()).toEqual(['r1', 'r3', 'r4']);
    expect([...keptReleases(null, [], {})]).toEqual([null]);
  });
});
