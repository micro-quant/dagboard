// The parts of a package's provenance check that read the transparency log (src/provenance/):
// an inclusion proof's path to the root hash, checked against every leaf of trees built here as
// RFC 9162 defines them, a checkpoint's signed note, and the strict readers of the attestation's
// JSON.

import { describe, expect, it } from 'vitest';
import { concat, sha256, toBase64 } from '../src/provenance/bytes.ts';
import { readCheckpoint } from '../src/provenance/checkpoint.ts';
import { ProvenanceError } from '../src/provenance/errors.ts';
import { verifyInclusionPath } from '../src/provenance/inclusion-proof.ts';
import { field, integer, json, text } from '../src/provenance/json.ts';
import type { Log } from '../src/provenance/log.ts';

const utf8 = (value: string) => new TextEncoder().encode(value);

async function refusal(promise: Promise<unknown>): Promise<ProvenanceError> {
  const err = await promise.then(() => undefined, (e: unknown) => e);
  expect(err).toBeInstanceOf(ProvenanceError);
  return err as ProvenanceError;
}

function syncRefusal(run: () => unknown): ProvenanceError {
  try {
    run();
  } catch (err) {
    expect(err).toBeInstanceOf(ProvenanceError);
    return err as ProvenanceError;
  }
  throw new Error('it was accepted');
}

// --- A Merkle tree, as RFC 9162 §2.1.1 defines it, and its inclusion proofs, §2.1.3.1 ---

const leaf = (body: Uint8Array) => sha256(concat(new Uint8Array([0]), body));
const node = (left: Uint8Array, right: Uint8Array) => sha256(concat(new Uint8Array([1]), left, right));

/** The largest power of two smaller than `n`, which splits a tree of `n` leaves. */
const split = (n: number) => {
  let k = 1;
  while (k * 2 < n) k *= 2;
  return k;
};

async function rootHash(bodies: Uint8Array[]): Promise<Uint8Array> {
  if (bodies.length === 1) return leaf(bodies[0]!);
  const k = split(bodies.length);
  return node(await rootHash(bodies.slice(0, k)), await rootHash(bodies.slice(k)));
}

async function path(m: number, bodies: Uint8Array[]): Promise<Uint8Array[]> {
  if (bodies.length === 1) return [];
  const k = split(bodies.length);
  return m < k ? [...(await path(m, bodies.slice(0, k))), await rootHash(bodies.slice(k))] : [...(await path(m - k, bodies.slice(k))), await rootHash(bodies.slice(0, k))];
}

const entries = (n: number) => Array.from({ length: n }, (_, i) => utf8(`entry ${i}`));

describe("an inclusion proof's path", () => {
  it('reaches the root hash from every leaf of trees of 1 to 17 leaves', async () => {
    for (let n = 1; n <= 17; n++) {
      const bodies = entries(n);
      const root = await rootHash(bodies);
      for (let m = 0; m < n; m++) {
        await expect(verifyInclusionPath(bodies[m]!, { logIndex: m, treeSize: n, rootHash: root, hashes: await path(m, bodies) }, 'it')).resolves.toBeUndefined();
      }
    }
  });

  it("doesn't reach it from another leaf or index, to another root, or with a hash changed or missing", async () => {
    const message = "it's inclusion proof doesn't reach the log's root hash";
    for (const n of [2, 5, 8, 13]) {
      const bodies = entries(n);
      const root = await rootHash(bodies);
      for (let m = 0; m < n; m++) {
        const hashes = await path(m, bodies);
        const proof = { logIndex: m, treeSize: n, rootHash: root, hashes };
        const fails = async (body: Uint8Array, changed: Partial<typeof proof>) => {
          const err = await refusal(verifyInclusionPath(body, { ...proof, ...changed }, 'it'));
          expect(err.reason).toBe('invalid');
          return err.message;
        };
        expect(await fails(utf8('another entry'), {})).toBe(message);
        expect(await fails(bodies[(m + 1) % n]!, {})).toBe(message);
        // Another index may take a path of another length through the tree
        expect(await fails(bodies[m]!, { logIndex: (m + 1) % n })).toMatch(/^it's inclusion proof (doesn't reach the log's root hash|has more hashes than the log's tree)$/);
        expect(await fails(bodies[m]!, { hashes: hashes.slice(0, -1) })).toBe(message);
        expect(await fails(bodies[m]!, { rootHash: await leaf(bodies[m]!) })).toBe(message);
        const flipped = hashes.map((hash) => hash.slice());
        flipped[0]![0] = flipped[0]![0]! ^ 1;
        expect(await fails(bodies[m]!, { hashes: flipped })).toBe(message);
      }
    }
  });

  it('is refused with more hashes than the tree has, or for an entry past its end', async () => {
    const bodies = entries(6);
    const root = await rootHash(bodies);
    const hashes = await path(4, bodies);
    expect((await refusal(verifyInclusionPath(bodies[4]!, { logIndex: 4, treeSize: 6, rootHash: root, hashes: [...hashes, root] }, 'it'))).message).toBe(
      "it's inclusion proof has more hashes than the log's tree",
    );
    expect((await refusal(verifyInclusionPath(bodies[0]!, { logIndex: 0, treeSize: 1, rootHash: await leaf(bodies[0]!), hashes: [root] }, 'it'))).message).toBe(
      "it's inclusion proof has more hashes than the log's tree",
    );
    expect((await refusal(verifyInclusionPath(bodies[4]!, { logIndex: 6, treeSize: 6, rootHash: root, hashes }, 'it'))).message).toBe(
      "it's inclusion proof is for an entry past the end of the log",
    );
    expect((await refusal(verifyInclusionPath(bodies[0]!, { logIndex: 0, treeSize: 0, rootHash: root, hashes: [] }, 'it'))).message).toBe(
      "it's inclusion proof is for an entry past the end of the log",
    );
  });
});

describe('a checkpoint', () => {
  const P256 = { name: 'ECDSA', namedCurve: 'P-256' } as const;

  /** A log of the tests' own: its key, as the trusted root gives it, its id, and a signer of notes. */
  async function testLog(): Promise<{ log: Log; sign: (note: string, hint?: Uint8Array) => Promise<string> }> {
    const pair = await crypto.subtle.generateKey(P256, true, ['sign', 'verify']);
    const key = new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey));
    const keyId = await sha256(key);
    const sign = async (note: string, hint: Uint8Array = keyId.subarray(0, 4)) => {
      const raw = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, utf8(note)));
      return toBase64(concat(hint, derSignature(raw)));
    };
    return { log: { key, keyId }, sign };
  }

  const root = new Uint8Array(32).fill(5);
  const note = `rekor.test - 1\n12\n${toBase64(root)}\n`;

  it("gives the tree's size and root hash of a note the log signed, among other logs' signatures", async () => {
    const { log, sign } = await testLog();
    const other = await testLog();
    const signed = `${note}\n— other.test ${await other.sign(note)}\n— rekor.test ${await sign(note)}\n`;
    await expect(readCheckpoint(signed, log, 'it')).resolves.toEqual({ treeSize: 12, rootHash: root });
  });

  it("is refused when it isn't a signed note, or the log didn't sign it", async () => {
    const { log, sign } = await testLog();
    const other = await testLog();
    const refused = async (checkpoint: string) => (await refusal(readCheckpoint(checkpoint, log, 'it'))).message;
    expect(await refused(`${note}— rekor.test ${await sign(note)}\n`)).toBe("it's checkpoint isn't a signed note");
    expect(await refused(`${note}\n`)).toBe("it's checkpoint isn't signed by the log");
    // Another log's signature, with this log's hint
    expect(await refused(`${note}\n— rekor.test ${await other.sign(note, log.keyId.subarray(0, 4))}\n`)).toBe("it's checkpoint isn't signed by the log");
    // This log's signature, with another hint, isn't tried
    expect(await refused(`${note}\n— rekor.test ${await sign(note, new Uint8Array(4))}\n`)).toBe("it's checkpoint isn't signed by the log");
    // The note changed after it was signed
    expect(await refused(`${note.replace('\n12\n', '\n13\n')}\n— rekor.test ${await sign(note)}\n`)).toBe("it's checkpoint isn't signed by the log");
    // A signature line that isn't one
    expect(await refused(`${note}\n- rekor.test ${await sign(note)}\n`)).toBe("it's checkpoint isn't signed by the log");
  });

  it("is refused when the note the log signed has a size that isn't a whole number", async () => {
    const { log, sign } = await testLog();
    const odd = `rekor.test - 1\ntwelve\n${toBase64(root)}\n`;
    expect(await refusal(readCheckpoint(`${odd}\n— rekor.test ${await sign(odd)}\n`, log, 'it'))).toMatchObject({
      reason: 'invalid',
      message: "it's attestation has a value that isn't a whole number",
    });
  });
});

describe("the attestation's JSON", () => {
  it('reads a whole number from a number or a string of digits, and nothing else', () => {
    expect(integer(12, 'it')).toBe(12);
    expect(integer('1697019812', 'it')).toBe(1697019812);
    expect(integer('0', 'it')).toBe(0);
    for (const value of [-1, '-1', 1.5, '1.5', '1e3', ' 1', '', 2 ** 53, String(2 ** 53), null, undefined, [1]]) {
      expect(syncRefusal(() => integer(value, 'it')).message).toBe("it's attestation has a value that isn't a whole number");
    }
  });

  it("reads a field of an object only, and text only from a string", () => {
    expect(field({ a: undefined }, 'a', 'it')).toBeUndefined();
    for (const value of [undefined, null, 'a', ['a'], {}]) {
      expect(syncRefusal(() => field(value, 'a', 'it')).message).toBe("it's attestation has no a");
    }
    expect(text('a', 'it')).toBe('a');
    expect(syncRefusal(() => text(1, 'it')).message).toBe("it's attestation has a value that isn't text");
  });

  it("reads JSON from bytes, and refuses bytes that aren't", () => {
    expect(json(utf8('{"a":[1]}'), 'it')).toEqual({ a: [1] });
    expect(syncRefusal(() => json(utf8('{a:1}'), 'it')).message).toBe("it's attestation has a part that isn't JSON");
  });
});

/** WebCrypto's ECDSA signature, r and s, as DER's SEQUENCE of two INTEGERs. */
function derSignature(raw: Uint8Array): Uint8Array {
  const integer = (value: Uint8Array) => {
    let start = 0;
    while (start < value.length - 1 && value[start] === 0) start++;
    const unsigned = value[start]! & 0x80 ? [0, ...value.subarray(start)] : [...value.subarray(start)];
    return [0x02, unsigned.length, ...unsigned];
  };
  const half = raw.length / 2;
  const body = [...integer(raw.subarray(0, half)), ...integer(raw.subarray(half))];
  return new Uint8Array([0x30, body.length, ...body]);
}
