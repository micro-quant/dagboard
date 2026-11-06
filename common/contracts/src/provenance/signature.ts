// ECDSA signatures with WebCrypto, as Sigstore makes them: a key in a SubjectPublicKeyInfo on
// P-256 or P-384, and a signature in DER, a SEQUENCE of r and s, which WebCrypto takes as r and
// s side by side, each of the curve's size. A key or a signature the app can't read doesn't
// verify: it never throws.

import { buffer } from './bytes.ts';
import { children, oid, readDer } from './der.ts';

export type Hash = 'SHA-256' | 'SHA-384';

const CURVES: Record<string, { name: string; size: number; hash: Hash }> = {
  '1.2.840.10045.3.1.7': { name: 'P-256', size: 32, hash: 'SHA-256' },
  '1.3.132.0.34': { name: 'P-384', size: 48, hash: 'SHA-384' },
};

/**
 * Whether `signature`, ECDSA's DER, is the key's over `data`, a SubjectPublicKeyInfo's EC key on
 * P-256 or P-384, hashed with `hash` or, by default, the curve's hash.
 */
export async function verify(spki: Uint8Array, signature: Uint8Array, data: Uint8Array, hash?: Hash): Promise<boolean> {
  let curve: { name: string; size: number; hash: Hash } | undefined;
  let raw: Uint8Array;
  try {
    const [algorithm] = children(readDer(spki, 0));
    curve = CURVES[oid(children(algorithm!)[1]!.value)];
    if (curve === undefined) return false;
    raw = rawSignature(signature, curve.size);
  } catch {
    return false;
  }
  const key = await crypto.subtle.importKey('spki', buffer(spki), { name: 'ECDSA', namedCurve: curve.name }, false, ['verify']);
  return crypto.subtle.verify({ name: 'ECDSA', hash: hash ?? curve.hash }, key, buffer(raw), buffer(data));
}

/** ECDSA's DER signature, a SEQUENCE of r and s, as WebCrypto's r and s of `size` bytes each. */
export function rawSignature(der: Uint8Array, size: number): Uint8Array {
  const [r, s] = children(readDer(der, 0));
  const raw = new Uint8Array(size * 2);
  [r!, s!].forEach(({ value }, i) => {
    const integer = value.subarray(value.findIndex((byte) => byte !== 0));
    if (integer.length > size) throw new Error('a signature is too long');
    raw.set(integer, size * (i + 1) - integer.length);
  });
  return raw;
}
