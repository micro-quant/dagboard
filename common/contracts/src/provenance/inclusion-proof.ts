// The transparency log entry's inclusion proof (RFC 9162 §2.1.3.2): the proof's tree must be the
// one a checkpoint the log signed commits to, by its size and root hash, and hashing the entry's
// body as a leaf, `SHA-256(0x00 || body)`, with each of the proof's hashes in turn as a node,
// `SHA-256(0x01 || left || right)`, must reach that root hash, with no hash left over or missing.

import type { InclusionProof, TlogEntry } from './bundle.ts';
import { concat, equal, sha256 } from './bytes.ts';
import { readCheckpoint } from './checkpoint.ts';
import { invalid } from './errors.ts';
import type { Log } from './log.ts';

/** The entry's inclusion proof (RFC 9162 §2.1.3.2), up to the root hash of a checkpoint the log signed. */
export async function verifyInclusion(entry: TlogEntry, log: Log, what: string): Promise<void> {
  const proof = entry.inclusionProof!;
  const checkpoint = await readCheckpoint(proof.checkpoint, log, what);
  if (checkpoint.treeSize !== proof.treeSize || !equal(checkpoint.rootHash, proof.rootHash)) {
    throw invalid(`${what}'s inclusion proof isn't for the log's checkpoint`);
  }
  await verifyInclusionPath(entry.body, proof, what);
}

/**
 * The proof's path from the leaf `body`, at the proof's index in a tree of its size, through its
 * hashes, up to its root hash (RFC 9162 §2.1.3.2's verification).
 */
export async function verifyInclusionPath(body: Uint8Array, proof: Omit<InclusionProof, 'checkpoint'>, what: string): Promise<void> {
  let index = proof.logIndex;
  let last = proof.treeSize - 1;
  if (index > last) {
    throw invalid(`${what}'s inclusion proof is for an entry past the end of the log`);
  }
  let hash = await sha256(concat(new Uint8Array([0]), body));
  for (const sibling of proof.hashes) {
    if (last === 0) {
      throw invalid(`${what}'s inclusion proof has more hashes than the log's tree`);
    }
    if (index % 2 === 1 || index === last) {
      hash = await sha256(concat(new Uint8Array([1]), sibling, hash));
      if (index % 2 === 0) {
        while (index % 2 === 0 && index !== 0) {
          index = Math.floor(index / 2);
          last = Math.floor(last / 2);
        }
      }
    } else {
      hash = await sha256(concat(new Uint8Array([1]), hash, sibling));
    }
    index = Math.floor(index / 2);
    last = Math.floor(last / 2);
  }
  if (last !== 0 || !equal(hash, proof.rootHash)) {
    throw invalid(`${what}'s inclusion proof doesn't reach the log's root hash`);
  }
}
