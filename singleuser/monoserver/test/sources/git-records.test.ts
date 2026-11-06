// A git source's record: where it says the source is, on GitHub or GitLab or on a git server, the
// details that open it at another commit, with the saves not pushed yet on top, and the repos a
// namespace names.

import type { JsonObject } from '@bufbuild/protobuf';
import { Code } from '@microquant/contracts/rpc';
import { describe, expect, it } from 'vitest';
import type { SourceRecord } from '../../src/sources/driver.ts';
import { gitOrigin, hostedDetails, pinDetails, repoOf } from '../../src/sources/git-records.ts';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const C = 'c'.repeat(40);

const record = (details: JsonObject): SourceRecord => ({
  namespace: 'github.com/acme/rates', kind: 'git', title: 'acme/rates', access: 'read-only', library: 'rates', added: '2026-01-01T00:00:00Z', details,
});

describe('hostedDetails', () => {
  it('reads the repo, ref, commit, the saves not pushed yet and whether the repo is private', () => {
    expect(hostedDetails(record({ repo: { host: 'github.com', path: 'acme/rates' }, ref: 'main', commit: A }))).toEqual({
      repo: { host: 'github.com', path: 'acme/rates' }, ref: 'main', commit: A, hidden: false,
    });
    expect(hostedDetails(record({ repo: { host: 'gitlab.com', path: 'acme/rates' }, ref: 'main', commit: A, base: B, rebase: C, private: true }))).toEqual({
      repo: { host: 'gitlab.com', path: 'acme/rates' }, ref: 'main', commit: A, base: B, rebase: C, hidden: true,
    });
  });

  it.each([
    ['another host', { repo: { host: 'example.com', path: 'acme/rates' }, ref: 'main', commit: A }],
    ['no path', { repo: { host: 'github.com' }, ref: 'main', commit: A }],
    ['no ref', { repo: { host: 'github.com', path: 'acme/rates' }, commit: A }],
    ['a short commit', { repo: { host: 'github.com', path: 'acme/rates' }, ref: 'main', commit: 'abc' }],
    ['a base that is no commit', { repo: { host: 'github.com', path: 'acme/rates' }, ref: 'main', commit: A, base: 'main' }],
  ])('throws for a record with %s', (_, details) => {
    expect(() => hostedDetails(record(details))).toThrow(/doesn't say which repo and commit it is/);
  });
});

describe('pinDetails', () => {
  it('opens a source on GitHub at another commit, keeping whether it is private', () => {
    expect(pinDetails(record({ repo: { host: 'github.com', path: 'acme/rates' }, ref: 'main', commit: A, private: true }), B)).toEqual({
      repo: { host: 'github.com', path: 'acme/rates' }, ref: 'main', commit: B, private: true,
    });
  });

  it('puts the saves not pushed yet on top of the version, or keeps those an update left behind', () => {
    expect(pinDetails(record({ repo: { host: 'github.com', path: 'acme/rates' }, ref: 'main', commit: A, base: B }), C)).toEqual({
      repo: { host: 'github.com', path: 'acme/rates' }, ref: 'main', commit: C, base: B, rebase: A,
    });
    expect(pinDetails(record({ repo: { host: 'github.com', path: 'acme/rates' }, ref: 'main', commit: A, base: B, rebase: B }), C)).toEqual({
      repo: { host: 'github.com', path: 'acme/rates' }, ref: 'main', commit: C, base: B, rebase: B,
    });
  });

  it('opens a source on a git server at another commit', () => {
    expect(pinDetails(record({ server: { host: 'https://git.example.com', path: 'ada/dagboards.git' }, ref: 'main', commit: A }), B)).toEqual({
      server: { host: 'https://git.example.com', path: 'ada/dagboards.git' }, ref: 'main', commit: B,
    });
  });

  it('refuses a version that is no commit full sha', () => {
    expect(() => pinDetails(record({ repo: { host: 'github.com', path: 'acme/rates' }, ref: 'main', commit: A }), 'v1.0.0'))
      .toThrow(expect.objectContaining({ code: Code.INVALID_ARGUMENT }));
  });
});

describe('repoOf', () => {
  it('names a repo on GitHub or GitLab by its namespace, and refuses another', () => {
    expect(repoOf('github.com/acme/rates')).toEqual({ host: 'github.com', path: 'acme/rates' });
    expect(() => repoOf('example.com/acme/rates')).toThrow(expect.objectContaining({ code: Code.INVALID_ARGUMENT }));
  });
});

describe('gitOrigin', () => {
  it('answers a git read origin, and throws for a read of another kind', () => {
    const origin = { kind: 'git' as const, repo: { host: 'github.com' as const, path: 'acme/rates' }, ref: 'main', commit: A };
    expect(gitOrigin({ origin, bundle: new Uint8Array(), skipped: [] })).toBe(origin);
    expect(() => gitOrigin({ origin: { kind: 'folder', name: 'rates' }, bundle: new Uint8Array(), skipped: [] })).toThrow(/read as a folder/);
  });
});
