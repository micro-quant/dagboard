// Where the git hosts' APIs answer, and a repo's path made safe for a URL.

import { describe, expect, it } from 'vitest';
import { HOST_ROOTS, pathOf } from '../../../src/bundles/git-hosts/roots.ts';

describe('HOST_ROOTS', () => {
  it('are the hosts\' own APIs, over HTTPS', () => {
    expect(HOST_ROOTS).toEqual({ githubApi: 'https://api.github.com', githubRaw: 'https://raw.githubusercontent.com', gitlabApi: 'https://gitlab.com/api/v4' });
  });
});

describe('pathOf', () => {
  it('percent-encodes each part of a path and keeps its slashes', () => {
    expect(pathOf('ada/a b.py')).toBe('ada/a%20b.py');
    expect(pathOf('ü/#/?/%')).toBe('%C3%BC/%23/%3F/%25');
    expect(pathOf('feature/x+y&z=1')).toBe('feature/x%2By%26z%3D1');
    expect(pathOf('a//b/')).toBe('a//b/');
    expect(pathOf('')).toBe('');
  });
});
