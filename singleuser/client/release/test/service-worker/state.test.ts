// The stored state: read back as written, and a fresh one for what isn't a state, and the ready
// releases read back from their caches.

import { describe, expect, it } from 'vitest';
import { readState, readStoredState, storedReleases, writeState, type State } from '../../src/service-worker/state.ts';
import { fixture } from '../browser.ts';
import { MemoryCacheStorage } from '../caches.ts';

describe('readState', () => {
  it('keeps the fields of a stored state', () => {
    const state: State = { current: 'r1', maxSchema: 3, clients: { a: { release: 'r1', since: 5, listed: true } } };
    expect(readState(JSON.parse(JSON.stringify(state)))).toEqual(state);
  });

  it('starts fresh where a field, or the whole, is not what it stores', () => {
    const fresh = { current: null, maxSchema: 0, clients: {} };
    expect(readState(null)).toEqual(fresh);
    expect(readState('state')).toEqual(fresh);
    expect(readState({ current: 1, maxSchema: '3', clients: null })).toEqual(fresh);
    expect(readState({ maxSchema: 2 })).toEqual({ ...fresh, maxSchema: 2 });
  });
});

describe('the state cache', () => {
  const cacheName = 'mq-release-state:https://app.test/';
  const url = 'https://app.test/mq-release-state.json';

  it('has no state before one is written, and reads back what was', async () => {
    const caches = new MemoryCacheStorage();
    expect(await readStoredState(caches, cacheName, url)).toBeUndefined();
    const state: State = { current: 'r1', maxSchema: 2, clients: {} };
    await writeState(caches, cacheName, url, JSON.stringify(state));
    expect(await caches.keys()).toEqual([cacheName]);
    const stored = await caches.match(url, { cacheName });
    expect(stored?.headers.get('content-type')).toBe('application/json');
    expect(await readStoredState(caches, cacheName, url)).toEqual(state);
  });
});

describe('storedReleases', () => {
  const prefix = 'mq-release:https://app.test/:';
  const manifestUrl = 'https://app.test/release.json';

  it("reads each ready release's release.json, and skips a cache without one or not a release's", async () => {
    const caches = new MemoryCacheStorage();
    const ready = fixture({ 'index.html': '<p>ready</p>' }).release;
    await (await caches.open(prefix + ready.id)).put(manifestUrl, new Response(JSON.stringify(ready)));
    await (await caches.open(`${prefix}stopped`)).put('https://app.test/index.html', new Response('<p>stopped</p>'));
    await (await caches.open('other')).put(manifestUrl, new Response(JSON.stringify(ready)));
    const releases = [];
    for await (const release of storedReleases(caches, prefix, manifestUrl)) {
      releases.push(release);
    }
    expect(releases).toEqual([ready]);
  });
});
