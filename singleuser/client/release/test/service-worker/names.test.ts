// The caches' names and the URLs a scope's Service Worker serves a release's files by.

import { expect, it } from 'vitest';
import { fileUrl, scopeNames } from '../../src/service-worker/names.ts';

it('names the caches and the state after the scope', () => {
  expect(scopeNames('https://app.test/base/')).toEqual({
    scopePath: '/base/',
    origin: 'https://app.test',
    prefix: 'mq-release:https://app.test/base/:',
    stateCache: 'mq-release-state:https://app.test/base/',
    stateUrl: 'https://app.test/base/mq-release-state.json',
    manifestUrl: 'https://app.test/base/release.json',
    indexUrl: 'https://app.test/base/index.html',
  });
});

it('serves a file from the scope, and an external file by its own URL', () => {
  const file = { size: 1, sha256: '0'.repeat(64), immutable: true, install: true };
  expect(fileUrl('https://app.test/base/', { ...file, path: 'assets/app-1111.js' })).toBe('https://app.test/base/assets/app-1111.js');
  expect(fileUrl('https://app.test/base/', { ...file, path: 'https://cdn.test/pyodide/numpy.whl' })).toBe('https://cdn.test/pyodide/numpy.whl');
});
