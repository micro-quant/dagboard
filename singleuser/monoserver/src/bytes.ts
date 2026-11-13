// The byte helpers the modules share, most of them for git's formats: hex, the parts of a pack's
// and an index's binary fields, zlib's checksum and the SHA-1 git names its objects by.

/** Whether two byte arrays hold the same bytes. */
export const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/** The bytes in lowercase hex. */
export const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/** The bytes a hex string spells, two digits each, such as a SHA-1 git names an object by. */
export const hexBytes = (digits: string): Uint8Array => Uint8Array.from(digits.match(/../g) ?? [], (pair) => parseInt(pair, 16));

/** The parts, one after another. */
export function concat(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  parts.reduce((at, part) => (out.set(part, at), at + part.length), 0);
  return out;
}

/** An unsigned 32-bit integer in 4 bytes, big-endian, as git's and zlib's binary fields have it. */
export const uint32 = (n: number): Uint8Array => Uint8Array.of(n >>> 24, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff);

/** The unsigned 32-bit integer in the 4 bytes at `at`, big-endian. */
export const readUint32 = (bytes: Uint8Array, at: number): number => (((bytes[at]! << 24) | (bytes[at + 1]! << 16) | (bytes[at + 2]! << 8) | bytes[at + 3]!) >>> 0);

/** zlib's Adler-32 checksum of the bytes, which ends a zlib stream. */
export function adler32(bytes: Uint8Array): number {
  let [a, b] = [1, 0];
  for (const byte of bytes) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

/** The bytes' SHA-1, which git names its objects and ends its packs and index with. */
export const sha1 = async (bytes: Uint8Array): Promise<Uint8Array> => new Uint8Array(await crypto.subtle.digest('SHA-1', new Uint8Array(bytes)));
