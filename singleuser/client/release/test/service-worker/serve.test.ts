// Serving a listed file from the caches, and keeping what the network gives once it matches.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { knownRelease } from '../../src/service-worker/known.ts';
import { cachedCopy, cachedElsewhere, downloadElsewhere, keepCopy } from '../../src/service-worker/serve.ts';
import { fixture } from '../browser.ts';
import { MemoryCacheStorage } from '../caches.ts';

const scope = 'https://app.test/';
const prefix = `mq-release:${scope}:`;
const url = 'https://app.test/assets/shared-aaaa.js';

const first = knownRelease(fixture({ 'index.html': '<p>first</p>', 'assets/shared-aaaa.js': { body: 'shared', immutable: true } }).release, prefix, scope);
const second = knownRelease(fixture({ 'index.html': '<p>second</p>', 'assets/shared-aaaa.js': { body: 'shared', immutable: true } }).release, prefix, scope);
const hitIn = (home: typeof first) => ({ file: home.files.get(url)!, home });

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('cachedCopy', () => {
  it("finds an immutable name in another ready release's cache, and nothing where none holds it", async () => {
    const caches = new MemoryCacheStorage();
    expect(await cachedCopy(caches, url, hitIn(second), [first, second])).toBeUndefined();
    await (await caches.open(first.cache)).put(url, new Response('shared'));
    expect(await (await cachedCopy(caches, url, hitIn(second), [first, second]))?.text()).toBe('shared');
  });

  it('warns and gives nothing when the caches fail', async () => {
    const caches = new MemoryCacheStorage();
    caches.match = () => Promise.reject(new Error('broken'));
    expect(await cachedCopy(caches, url, hitIn(first), [first])).toBeUndefined();
    expect(console.warn).toHaveBeenCalledWith('[release] assets/shared-aaaa.js:', expect.any(Error));
  });
});

describe('cachedElsewhere', () => {
  const moved = 'https://app.test/pyodide/bbbb/shared.js';

  it("finds a file under another name in that name's release's cache, and nothing where none holds it", async () => {
    const caches = new MemoryCacheStorage();
    expect(await cachedElsewhere(caches, hitIn(first), [{ url: moved, home: second }])).toBeUndefined();
    await (await caches.open(second.cache)).put(moved, new Response('shared'));
    expect(await (await cachedElsewhere(caches, hitIn(first), [{ url: moved, home: second }]))?.text()).toBe('shared');
  });
});

describe('downloadElsewhere', () => {
  const others = [{ url: 'https://app.test/pyodide/gone/shared.js', home: second }, { url: 'https://app.test/pyodide/bbbb/shared.js', home: second }];
  const serving = (files: Record<string, string>) => ({
    fetch: vi.fn(async (input: Request | string) => {
      const body = files[typeof input === 'string' ? input : input.url];
      return body === undefined ? new Response('Not Found', { status: 404 }) : new Response(body);
    }),
  });

  it('downloads the file from the first other name the network serves, checked, through the HTTP cache', async () => {
    const sw = serving({ 'https://app.test/pyodide/bbbb/shared.js': 'shared' });
    expect(await (await downloadElsewhere(sw, hitIn(first), others))?.text()).toBe('shared');
    expect(sw.fetch).toHaveBeenLastCalledWith('https://app.test/pyodide/bbbb/shared.js', { cache: 'default', mode: 'cors' });
  });

  it('gives nothing where no other name serves the file release.json lists', async () => {
    expect(await downloadElsewhere(serving({}), hitIn(first), others)).toBeUndefined();
    expect(await downloadElsewhere(serving({ 'https://app.test/pyodide/bbbb/shared.js': 'other!' }), hitIn(first), others)).toBeUndefined();
    expect(console.warn).toHaveBeenCalledWith('[release] assets/shared-aaaa.js:', expect.any(Error));
  });
});

describe('keepCopy', () => {
  it("keeps a matching response in its release's cache", async () => {
    const caches = new MemoryCacheStorage();
    await caches.open(first.cache);
    await keepCopy(caches, hitIn(first), url, new Response('shared'), new Map([[first.release.id, first]]));
    expect(await (await caches.match(url, { cacheName: first.cache }))?.text()).toBe('shared');
  });

  it('keeps nothing for a dropped release, or one that doesn\'t match', async () => {
    const caches = new MemoryCacheStorage();
    await keepCopy(caches, hitIn(first), url, new Response('shared'), new Map([[first.release.id, first]]));
    expect(await caches.keys()).toEqual([]);
    await caches.open(first.cache);
    await keepCopy(caches, hitIn(first), url, new Response('shared'), new Map());
    await keepCopy(caches, hitIn(first), url, new Response('other!'), new Map([[first.release.id, first]]));
    expect((await caches.open(first.cache)).urls()).toEqual([]);
    expect(console.warn).toHaveBeenCalledTimes(1);
  });
});
