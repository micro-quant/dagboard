// The refs a repo on a git server advertises, read from the server's answer to `info/refs`, and
// the branch a repo's default is, where the server says or not.

import { Code, RpcError } from '@microquant/contracts/rpc';
import { readPktLines } from '../wire.ts';

/** The SHA-1 of a ref that isn't there, in an advertisement and in a push's command. */
export const ZERO = '0'.repeat(40);
/** The capability the app names itself with in its requests. */
export const AGENT = 'agent=dagboard.ai';

/** The refs a repo advertises, by name, and its capabilities. */
export interface Advertised {
  refs: Map<string, string>;
  /** The commits that annotated tags point to, by the tags' names. */
  peeled: Map<string, string>;
  capabilities: Set<string>;
  /** Where HEAD points, where the server says. */
  head?: string;
}

/**
 * The refs and capabilities the repo `where` advertises for the service, from the server's answer
 * to `info/refs`. FAILED_PRECONDITION where the server doesn't speak git's smart HTTP protocol.
 */
export function readAdvertised(bytes: Uint8Array, service: 'git-upload-pack' | 'git-receive-pack', where: string): Advertised {
  // The first line names the service, after its length's 4 digits, on a server that speaks the protocol
  if (decoder.decode(bytes.subarray(4, 4 + `# service=${service}`.length)) !== `# service=${service}`) {
    throw new RpcError(Code.FAILED_PRECONDITION, `${where} isn't a repo the app can reach: the server doesn't speak git's smart HTTP protocol there`);
  }
  const { lines } = readPktLines(bytes, where);
  const advertised: Advertised = { refs: new Map(), peeled: new Map(), capabilities: new Set() };
  for (const [i, line] of lines.slice(1).entries()) {
    const [ref, capabilities] = line.split('\0');
    const [sha, name] = (ref ?? '').split(' ');
    if (i === 0) {
      for (const capability of (capabilities ?? '').split(' ').filter(Boolean)) {
        advertised.capabilities.add(capability);
        if (capability.startsWith('symref=HEAD:')) {
          advertised.head = capability.slice('symref=HEAD:'.length);
        }
      }
    }
    if (sha !== undefined && /^[0-9a-f]{40}$/.test(sha) && sha !== ZERO && name !== undefined) {
      if (name.endsWith('^{}')) {
        advertised.peeled.set(name.slice(0, -'^{}'.length), sha);
      } else {
        advertised.refs.set(name, sha);
      }
    }
  }
  return advertised;
}

/** The default branch's name: where HEAD points, where the server says, else main, master or the first branch. */
export function defaultName({ refs, head }: Advertised): string {
  if (head?.startsWith('refs/heads/')) {
    return head.slice('refs/heads/'.length);
  }
  const branches = [...refs.keys()].filter((ref) => ref.startsWith('refs/heads/')).map((ref) => ref.slice('refs/heads/'.length));
  return ['main', 'master'].find((name) => branches.includes(name)) ?? branches.sort()[0] ?? 'main';
}

const decoder = new TextDecoder();
