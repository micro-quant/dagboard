// Adding a git source: the repo and ref a request names, and the source a repo on GitHub or GitLab
// is, read-write where the user's token may push to its branch, and else read-only, with why.

import { Code } from '@microquant/contracts/rpc';
import { describe, expect, it } from 'vitest';
import { gitTarget, hostedLocated } from '../../src/sources/git-locate.ts';

const A = 'a'.repeat(40);
const REPO = { host: 'github.com' as const, path: 'acme/rates' };

describe('gitTarget', () => {
  it('names a repo on GitHub or GitLab, whether or not the app reaches git servers', () => {
    expect(gitTarget({ kind: 'git', repo: 'https://github.com/acme/rates', ref: 'main' }, false)).toEqual({ repo: REPO });
    expect(gitTarget({ kind: 'git', repo: 'https://gitlab.com/acme/rates' }, true)).toEqual({ repo: { host: 'gitlab.com', path: 'acme/rates' } });
  });

  it('names a repo on a git server only where the app reaches git servers', () => {
    expect(gitTarget({ kind: 'git', repo: 'https://git.example.com/ada/dagboards.git' }, true)).toEqual({
      server: { host: 'https://git.example.com', path: 'ada/dagboards.git' },
    });
    expect(() => gitTarget({ kind: 'git', repo: 'https://git.example.com/ada/dagboards.git' }, false)).toThrow(expect.objectContaining({
      code: Code.INVALID_ARGUMENT, message: expect.not.stringContaining('git server'),
    }));
  });

  it('refuses a request with no repo, or a ref that names no branch, tag or commit', () => {
    expect(() => gitTarget({ kind: 'git' }, true)).toThrow(expect.objectContaining({ code: Code.INVALID_ARGUMENT, message: expect.stringContaining('A git source') }));
    expect(() => gitTarget({ kind: 'git', repo: 'https://github.com/acme/rates', ref: 'a..b' }, false)).toThrow(expect.objectContaining({ code: Code.INVALID_ARGUMENT }));
  });
});

describe('hostedLocated', () => {
  const fields = { library: 'rates', packages: undefined };

  it('is read-write where the token may push, and says the repo is private where the read sent the token', () => {
    expect(hostedLocated(fields, { repo: REPO, ref: 'main', commit: A, private: true, hasToken: true, writable: true })).toEqual({
      library: 'rates', packages: undefined, uri: 'github.com/acme/rates', title: 'acme/rates',
      location: 'https://github.com/acme/rates at main, a private repo', writable: true,
      details: { repo: REPO, ref: 'main', commit: A, private: true },
    });
  });

  it('says why it is read-only, with no token or with one that may not push', () => {
    expect(hostedLocated(fields, { repo: REPO, ref: 'main', commit: A, private: false, hasToken: false, writable: false })).toMatchObject({
      writable: false, readOnly: 'The app saves to a repo only with your github.com token', location: 'https://github.com/acme/rates at main',
      details: { repo: REPO, ref: 'main', commit: A },
    });
    expect(hostedLocated(fields, { repo: REPO, ref: 'v1', commit: A, private: false, hasToken: true, writable: false }).readOnly)
      .toBe("Your github.com token may not push to v1 of acme/rates, or v1 isn't a branch");
  });
});
