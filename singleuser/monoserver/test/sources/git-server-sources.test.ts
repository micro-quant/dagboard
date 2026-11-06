// The repos on git servers that URLs name, and where a source on a git server is, as its record
// keeps it.

import type { JsonObject } from '@bufbuild/protobuf';
import { describe, expect, it } from 'vitest';
import type { SourceRecord } from '../../src/sources/driver.ts';
import { serverDetails, serverName, serverRepo } from '../../src/sources/git-server-sources.ts';

const A = 'a'.repeat(40);

const record = (details: JsonObject): SourceRecord => ({
  namespace: 'dagboards', kind: 'git', title: 'ada/dagboards', access: 'read-only', library: 'dagboards', added: '2026-01-01T00:00:00Z', details,
});

describe('serverRepo', () => {
  it('names a repo on a server at an https:// URL, or on this device, by its origin and path', () => {
    expect(serverRepo('https://git.example.com/ada/dagboards.git')).toEqual({ host: 'https://git.example.com', path: 'ada/dagboards.git' });
    expect(serverRepo(' http://localhost:3000/ada/dagboards/ ')).toEqual({ host: 'http://localhost:3000', path: 'ada/dagboards' });
  });

  it.each([
    'http://git.example.com/ada/dagboards',
    'https://ada:secret@git.example.com/ada/dagboards',
    'https://git.example.com/',
    'https://git.example.com/ada%2Fdagboards',
    'https://git.example.com/ada/dag boards',
    'not a url',
  ])('names no repo for %s', (url) => {
    expect(serverRepo(url)).toBeUndefined();
  });

  it('names a repo by its URL', () => {
    const repo = serverRepo('https://git.example.com/ada/dagboards.git');
    expect(repo && serverName(repo)).toBe('https://git.example.com/ada/dagboards.git');
  });
});

describe('serverDetails', () => {
  it('reads where a source on a server is, and nothing for one on GitHub or GitLab', () => {
    expect(serverDetails(record({ server: { host: 'https://git.example.com', path: 'ada/dagboards.git' }, ref: 'main', commit: A }))).toEqual({
      server: { host: 'https://git.example.com', path: 'ada/dagboards.git' }, ref: 'main', commit: A,
    });
    expect(serverDetails(record({ repo: { host: 'github.com', path: 'acme/rates' }, ref: 'main', commit: A }))).toBeUndefined();
  });

  it.each([
    ['a host that is no origin', { server: { host: 'https://git.example.com/ada', path: 'dagboards.git' }, ref: 'main', commit: A }],
    ['no path', { server: { host: 'https://git.example.com' }, ref: 'main', commit: A }],
    ['no ref', { server: { host: 'https://git.example.com', path: 'ada/dagboards.git' }, commit: A }],
    ['a short commit', { server: { host: 'https://git.example.com', path: 'ada/dagboards.git' }, ref: 'main', commit: 'abc' }],
  ])('throws for a record with %s', (_, details) => {
    expect(() => serverDetails(record(details))).toThrow(/doesn't say which repo and commit it is/);
  });
});
