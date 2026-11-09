// The lookups over the ready releases: which release lists a request, which caches may hold its
// copy, and which cached files a new release can copy.

import { describe, expect, it } from 'vitest';
import { copySources, findHit, homesOf, knownRelease, otherNames } from '../../src/service-worker/known.ts';
import { fixture } from '../browser.ts';

const scope = 'https://app.test/';
const prefix = `mq-release:${scope}:`;

const first = knownRelease(fixture({
  'index.html': '<p>first</p>',
  'assets/app-1111.js': { body: 'app one', immutable: true },
  'assets/shared-aaaa.js': { body: 'shared', immutable: true },
}).release, prefix, scope);
const second = knownRelease(fixture({
  'index.html': '<p>second</p>',
  'assets/shared-aaaa.js': { body: 'shared', immutable: true },
  'moved/shared.js': { body: 'shared' },
}).release, prefix, scope);

describe('knownRelease', () => {
  it("names the release's cache after its id, and its files by URL", () => {
    expect(first.cache).toBe(prefix + first.release.id);
    expect([...first.files.keys()]).toEqual(['https://app.test/assets/app-1111.js', 'https://app.test/assets/shared-aaaa.js', 'https://app.test/index.html']);
  });
});

describe('findHit', () => {
  it("looks only in a client's own release", () => {
    expect(findHit('https://app.test/index.html', second, first, [first, second])?.home).toBe(second);
    expect(findHit('https://app.test/assets/app-1111.js', second, first, [first, second])).toBeUndefined();
  });

  it('gives a client the network served only immutable names, the current release first', () => {
    expect(findHit('https://app.test/index.html', undefined, first, [first, second])).toBeUndefined();
    expect(findHit('https://app.test/assets/shared-aaaa.js', undefined, second, [first, second])?.home).toBe(second);
    expect(findHit('https://app.test/assets/app-1111.js', undefined, second, [first, second])?.home).toBe(first);
    expect(findHit('https://app.test/assets/app-1111.js', undefined, undefined, [first])?.home).toBe(first);
  });
});

describe('homesOf', () => {
  it('tries the other releases that list the same file under an immutable name, its own first', () => {
    const url = 'https://app.test/assets/shared-aaaa.js';
    expect(homesOf(url, { file: second.files.get(url)!, home: second }, [first, second])).toEqual([second, first]);
  });

  it('tries only its own release for a mutable name', () => {
    const url = 'https://app.test/index.html';
    expect(homesOf(url, { file: second.files.get(url)!, home: second }, [first, second])).toEqual([second]);
  });
});

describe('otherNames', () => {
  const third = knownRelease(fixture({
    'index.html': '<p>third</p>',
    'pyodide/cccc/shared.js': { body: 'shared', immutable: true },
    'pyodide/cccc/other.js': { body: 'other', immutable: true },
  }).release, prefix, scope);

  const fourth = knownRelease(fixture({ 'index.html': '<p>fourth</p>', 'pyodide/dddd/shared.js': { body: 'shared', immutable: true } }).release, prefix, scope);

  it('lists the same immutable file under its other names, the current release first, never a mutable name', () => {
    const url = 'https://app.test/assets/shared-aaaa.js';
    expect(otherNames(url, { file: first.files.get(url)!, home: first }, third, [first, second, fourth, third])).toEqual([
      { url: 'https://app.test/pyodide/cccc/shared.js', home: third },
      { url: 'https://app.test/pyodide/dddd/shared.js', home: fourth },
    ]);
  });

  it('lists nothing for a mutable file', () => {
    const url = 'https://app.test/moved/shared.js';
    expect(otherNames(url, { file: second.files.get(url)!, home: second }, third, [first, second, third])).toEqual([]);
  });

  it('goes by the extension too, as a copy keeps its type', () => {
    const renamed = knownRelease(fixture({ 'index.html': '<p>renamed</p>', 'assets/shared-aaaa.mjs': { body: 'shared', immutable: true } }).release, prefix, scope);
    const url = 'https://app.test/assets/shared-aaaa.js';
    expect(otherNames(url, { file: first.files.get(url)!, home: first }, renamed, [first, renamed])).toEqual([]);
  });
});

describe('copySources', () => {
  it('lists each cached file by hash and extension, under every name', () => {
    const sources = copySources([first, second]);
    const shared = second.files.get('https://app.test/moved/shared.js')!;
    expect(sources.get(`${shared.sha256} .js`)).toEqual([
      { url: 'https://app.test/assets/shared-aaaa.js', cache: first.cache },
      { url: 'https://app.test/assets/shared-aaaa.js', cache: second.cache },
      { url: 'https://app.test/moved/shared.js', cache: second.cache },
    ]);
  });
});
