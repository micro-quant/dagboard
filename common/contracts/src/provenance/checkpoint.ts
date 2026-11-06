// A transparency log's checkpoint, the signed note that commits the log to a tree's size and root
// hash. Only the note's signatures whose 4-byte key hint is the start of the log's id are tried,
// and one of them must verify with the log's key over the note's text up to the blank line, its
// last newline included.

import { equal, fromBase64, utf8 } from './bytes.ts';
import { invalid } from './errors.ts';
import { integer } from './json.ts';
import type { Log } from './log.ts';
import { verify } from './signature.ts';

/**
 * A checkpoint, a signed note: its origin, the tree's size and its root hash, each on a line, a
 * blank line, then a line per signature, `— <name> <base64 of the key's 4-byte hint and the signature>`.
 */
export async function readCheckpoint(note: string, log: Log, what: string): Promise<{ treeSize: number; rootHash: Uint8Array }> {
  const split = note.indexOf('\n\n');
  if (split < 0) {
    throw invalid(`${what}'s checkpoint isn't a signed note`);
  }
  const body = note.slice(0, split + 1);
  const [, size, root] = body.split('\n');
  const hint = log.keyId.subarray(0, 4);
  const signatures = note
    .slice(split + 2)
    .split('\n')
    .flatMap((line) => {
      const match = /^— \S+ (\S+)$/.exec(line);
      return match === null ? [] : [fromBase64(match[1], what)];
    })
    .filter((signature) => equal(signature.subarray(0, 4), hint));
  for (const signature of signatures) {
    if (await verify(log.key, signature.subarray(4), utf8(body))) {
      return { treeSize: integer(size, what), rootHash: fromBase64(root, what) };
    }
  }
  throw invalid(`${what}'s checkpoint isn't signed by the log`);
}
