// The refs a repo on a git server advertises, as read from the server's answer to `info/refs`,
// and the default branch they name.

import { Code, RpcError } from '@microquant/contracts/rpc';
import { describe, expect, it } from 'vitest';
import { defaultName, readAdvertised, ZERO } from '../../../src/store/repo/server/advertised.ts';
import { concat, flush, pktLine } from '../../../src/store/repo/wire.ts';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const C = 'c'.repeat(40);

const answer = (service: string, ...lines: string[]) =>
  concat([pktLine(`# service=${service}\n`), flush(), ...lines.map((line) => pktLine(`${line}\n`)), flush()]);

describe('readAdvertised', () => {
  it('reads the refs, the capabilities of the first line, HEAD and the commits annotated tags point to', () => {
    const advertised = readAdvertised(answer('git-upload-pack',
      `${A} HEAD\0multi_ack shallow symref=HEAD:refs/heads/trunk agent=git/2.45`,
      `${A} refs/heads/trunk`,
      `${B} refs/tags/v1`,
      `${C} refs/tags/v1^{}`,
    ), 'git-upload-pack', 'https://git.example.com/ada/repo.git');

    expect(advertised.refs).toEqual(new Map([['HEAD', A], ['refs/heads/trunk', A], ['refs/tags/v1', B]]));
    expect(advertised.peeled).toEqual(new Map([['refs/tags/v1', C]]));
    expect([...advertised.capabilities]).toEqual(['multi_ack', 'shallow', 'symref=HEAD:refs/heads/trunk', 'agent=git/2.45']);
    expect(advertised.head).toBe('refs/heads/trunk');
  });

  it('reads an empty repo, which advertises only its capabilities, as no refs', () => {
    const advertised = readAdvertised(answer('git-receive-pack', `${ZERO} capabilities^{}\0report-status delete-refs`), 'git-receive-pack', 'repo');

    expect(advertised.refs.size).toBe(0);
    expect(advertised.peeled.size).toBe(0);
    expect(advertised.capabilities).toEqual(new Set(['report-status', 'delete-refs']));
    expect(advertised.head).toBeUndefined();
  });

  it('refuses an answer that names another service, or none, naming the repo', () => {
    for (const bytes of [answer('git-receive-pack'), new TextEncoder().encode('<html>Sign in</html>')]) {
      let error: unknown;
      try {
        readAdvertised(bytes, 'git-upload-pack', 'https://git.example.com/ada/repo.git');
      } catch (err) {
        error = err;
      }
      expect(error).toBeInstanceOf(RpcError);
      expect((error as RpcError).code).toBe(Code.FAILED_PRECONDITION);
      expect((error as RpcError).message).toContain('https://git.example.com/ada/repo.git isn\'t a repo the app can reach');
    }
  });
});

describe('defaultName', () => {
  const advertised = (branches: string[], head?: string) => ({
    refs: new Map(branches.map((branch) => [`refs/heads/${branch}`, A])),
    peeled: new Map<string, string>(),
    capabilities: new Set<string>(),
    ...(head !== undefined && { head }),
  });

  it('takes the branch HEAD points to, where the server says', () => {
    expect(defaultName(advertised(['main', 'trunk'], 'refs/heads/trunk'))).toBe('trunk');
  });

  it('else takes main, then master, then the first branch by name, then main for an empty repo', () => {
    expect(defaultName(advertised(['dev', 'master', 'main']))).toBe('main');
    expect(defaultName(advertised(['dev', 'master']))).toBe('master');
    expect(defaultName(advertised(['zeta', 'dev']))).toBe('dev');
    expect(defaultName(advertised([]))).toBe('main');
    expect(defaultName(advertised(['dev'], 'refs/tags/v1'))).toBe('dev');
  });
});
