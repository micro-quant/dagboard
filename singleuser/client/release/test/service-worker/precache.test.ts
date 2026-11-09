// A release's files going into its cache: copied where a ready release's cache holds them,
// downloaded and checked otherwise, the install files before release.json, and the rest after.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { copySources, knownRelease, type Known } from '../../src/service-worker/known.ts';
import { fill, fillInstall, fillOthers, type PrecacheScope } from '../../src/service-worker/precache.ts';
import { fixture, type Fixture } from '../browser.ts';
import { MemoryCacheStorage } from '../caches.ts';

const scope = 'https://app.test/';
const prefix = `mq-release:${scope}:`;
const manifestUrl = `${scope}release.json`;

const release = fixture({
  'index.html': '<p>index</p>',
  'assets/app-1111.js': { body: 'app', immutable: true },
  'assets/later-2222.js': { body: 'later', immutable: true, install: false },
  'assets/lazy-3333.js': { body: 'lazy', immutable: true, install: false, lazy: true },
  'https://cdn.test/py/numpy.whl': { body: 'numpy', immutable: true },
}, { fallbacks: { 'https://cdn.test/py/': 'https://mirror.test/py/' } });

// A Service Worker scope whose network serves a fixture's bodies, and records what it fetched
function scopeOf({ release: { files }, bodies }: Fixture, down: string[] = []): { caches: MemoryCacheStorage; fetched: string[]; fetch: PrecacheScope['fetch'] } {
  const byUrl = new Map(files.map((file) => [new URL(file.path, scope).href, bodies.get(file.path)!]));
  const fetched: string[] = [];
  return {
    caches: new MemoryCacheStorage(),
    fetched,
    fetch: async (input) => {
      const url = typeof input === 'string' ? input : input.url;
      fetched.push(url);
      const body = byUrl.get(url) ?? byUrl.get(url.replace('https://mirror.test/py/', 'https://cdn.test/py/'));
      return down.some((host) => url.startsWith(host)) || !body ? new Response('missing', { status: 404 }) : new Response(body.slice());
    },
  };
}

const file = (path: string) => release.release.files.find((entry) => entry.path === path)!;

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('fill', () => {
  it('downloads a file, checked, and leaves one the cache holds', async () => {
    const sw = scopeOf(release);
    const cache = await sw.caches.open('target');
    await fill(sw, scope, cache, file('assets/app-1111.js'), new Map());
    await fill(sw, scope, cache, file('assets/app-1111.js'), new Map());
    expect(sw.fetched).toEqual(['https://app.test/assets/app-1111.js']);
    expect(await (await cache.match('https://app.test/assets/app-1111.js'))?.text()).toBe('app');
  });

  it("copies a file a ready release's cache holds, and doesn't download one it may only copy", async () => {
    const sw = scopeOf(release);
    const ready = knownRelease(release.release, prefix, scope);
    await (await sw.caches.open(ready.cache)).put('https://app.test/assets/app-1111.js', new Response('app'));
    const cache = await sw.caches.open('target');
    await fill(sw, scope, cache, file('assets/app-1111.js'), copySources([ready]));
    await fill(sw, scope, cache, file('assets/lazy-3333.js'), copySources([ready]), false);
    expect(sw.fetched).toEqual([]);
    expect(cache.urls()).toEqual(['https://app.test/assets/app-1111.js']);
  });

  it("tries an external file's fallback, and rejects with the first failure", async () => {
    const sw = scopeOf(release, ['https://cdn.test/']);
    const cache = await sw.caches.open('target');
    await fill(sw, scope, cache, file('https://cdn.test/py/numpy.whl'), new Map(), true, release.release.fallbacks);
    expect(sw.fetched).toEqual(['https://cdn.test/py/numpy.whl', 'https://mirror.test/py/numpy.whl']);
    expect(cache.urls()).toEqual(['https://cdn.test/py/numpy.whl']);
    const failing = scopeOf(release, ['https://cdn.test/', 'https://mirror.test/']);
    await expect(fill(failing, scope, await failing.caches.open('target'), file('https://cdn.test/py/numpy.whl'), new Map(), true, release.release.fallbacks))
      .rejects.toThrow('https://cdn.test/py/numpy.whl: HTTP 404');
  });
});

describe('fillInstall', () => {
  it('caches the install files and the index, then release.json', async () => {
    const sw = scopeOf(release);
    const name = prefix + release.release.id;
    await fillInstall(sw, scope, name, release.release, new Map(), manifestUrl);
    const urls = (await sw.caches.open(name)).urls();
    expect([...urls].sort()).toEqual(['https://app.test/assets/app-1111.js', 'https://app.test/index.html', 'https://app.test/release.json', 'https://cdn.test/py/numpy.whl']);
    expect(urls.at(-1)).toBe(manifestUrl);
  });

  it('rejects on a file that fails, before release.json', async () => {
    const sw = scopeOf(release, ['https://cdn.test/', 'https://mirror.test/']);
    const name = prefix + release.release.id;
    await expect(fillInstall(sw, scope, name, release.release, new Map(), manifestUrl)).rejects.toThrow('HTTP 404');
    expect((await sw.caches.open(name)).urls()).not.toContain(manifestUrl);
  });
});

describe('fillOthers', () => {
  let sw: ReturnType<typeof scopeOf>;
  let ready: Known;

  beforeEach(async () => {
    sw = scopeOf(release);
    ready = knownRelease(release.release, prefix, scope);
    await fillInstall(sw, scope, ready.cache, release.release, new Map(), manifestUrl);
    sw.fetched.length = 0;
  });

  it('caches the rest but the lazy files, while the release is current', async () => {
    expect(await fillOthers(sw, scope, ready, new Map(), () => true)).toBe(true);
    expect(sw.fetched).toEqual(['https://app.test/assets/later-2222.js']);
    expect(await fillOthers(sw, scope, ready, new Map(), () => false)).toBe(true);
    expect(sw.fetched).toHaveLength(1);
  });

  it('says a file failed, and warns about it', async () => {
    sw.fetch = async () => new Response('missing', { status: 404 });
    expect(await fillOthers(sw, scope, ready, new Map(), () => true)).toBe(false);
    expect(console.warn).toHaveBeenCalledWith('[release] assets/later-2222.js:', expect.any(Error));
  });
});
