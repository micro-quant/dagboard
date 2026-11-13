// Git's pack format, version 2, as a bundle carries the git objects its dagboards pin: the
// header, each object's type and size, its contents compressed with zlib, and the SHA-1 of what
// comes before, as `git index-pack` reads it. The app writes no deltas, and stores each object in
// zlib's uncompressed blocks, since the bundle's zip compresses the pack already, so a reader knows
// where each object ends without inflating it. It reads only such packs.

import { Code, RpcError } from '@microquant/contracts/rpc';
import { adler32, concat, hex, readUint32, sha1, uint32 } from '../bytes.ts';

/** The objects a pack holds, by git's type. */
export type PackType = 'commit' | 'tree' | 'blob';

export interface PackObject {
  type: PackType;
  bytes: Uint8Array;
}

const TYPES: PackType[] = ['commit', 'tree', 'blob'];
const encoder = new TextEncoder();
const MAGIC = encoder.encode('PACK');
// The most a stored block of deflate holds
const BLOCK = 0xffff;

/** The SHA-1 git names an object by. */
export async function objectSha({ type, bytes }: PackObject): Promise<string> {
  const header = encoder.encode(`${type} ${bytes.length}\0`);
  return hex(await sha1(concat([header, bytes])));
}

/** A pack of these objects, in this order. */
export async function writePack(objects: readonly PackObject[]): Promise<Uint8Array> {
  const parts: Uint8Array[] = [MAGIC, uint32(2), uint32(objects.length)];
  for (const { type, bytes } of objects) {
    parts.push(objectHeader(TYPES.indexOf(type) + 1, bytes.length), storedZlib(bytes));
  }
  const body = concat(parts);
  return concat([body, await sha1(body)]);
}

/** The objects a pack this app wrote holds. Throws INVALID_ARGUMENT, naming `where`, for anything else. */
export async function readPack(pack: Uint8Array, where: string): Promise<PackObject[]> {
  const fail = (why: string) => new RpcError(Code.INVALID_ARGUMENT, `${where} isn't a pack of git objects the app wrote: ${why}`);
  if (pack.length < 32 || MAGIC.some((byte, i) => pack[i] !== byte) || readUint32(pack, 4) !== 2) {
    throw fail('it has no pack header of version 2');
  }
  if (hex(await sha1(pack.subarray(0, pack.length - 20))) !== hex(pack.subarray(pack.length - 20))) {
    throw fail("its checksum isn't its contents'");
  }
  const end = pack.length - 20;
  const objects: PackObject[] = [];
  let at = 12;
  for (let n = readUint32(pack, 8); n > 0; n--) {
    // The type and size, 4 bits of size and then 7 a byte, while the top bit is set
    let byte = pack[at++] ?? 0;
    const type = TYPES[((byte >> 4) & 7) - 1];
    let size = byte & 15;
    for (let shift = 4; byte & 0x80; shift += 7) {
      byte = pack[at++] ?? 0;
      size += (byte & 0x7f) * 2 ** shift;
    }
    if (type === undefined) {
      throw fail('it holds a delta or a tag');
    }
    const read = readStoredZlib(pack, at, end);
    if (read === undefined || read.bytes.length !== size) {
      throw fail(`an object at byte ${at} isn't in zlib's stored blocks, or isn't its size`);
    }
    objects.push({ type, bytes: read.bytes });
    at = read.end;
  }
  if (at !== end) {
    throw fail('it has bytes after its objects');
  }
  return objects;
}

function objectHeader(type: number, size: number): Uint8Array {
  const bytes = [(type << 4) | (size & 15)];
  for (let rest = Math.floor(size / 16); rest > 0; rest = Math.floor(rest / 128)) {
    bytes[bytes.length - 1]! |= 0x80;
    bytes.push(rest & 0x7f);
  }
  return Uint8Array.from(bytes);
}

// zlib's header, deflate's stored blocks, and the Adler-32 of the bytes
function storedZlib(bytes: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [Uint8Array.of(0x78, 0x01)];
  let at = 0;
  do {
    const length = Math.min(BLOCK, bytes.length - at);
    const last = at + length === bytes.length;
    parts.push(Uint8Array.of(last ? 1 : 0, length & 0xff, length >> 8, ~length & 0xff, (~length >> 8) & 0xff), bytes.subarray(at, at + length));
    at += length;
  } while (at < bytes.length);
  parts.push(uint32(adler32(bytes)));
  return concat(parts);
}

function readStoredZlib(pack: Uint8Array, start: number, end: number): { bytes: Uint8Array; end: number } | undefined {
  const [cmf, flg] = [pack[start], pack[start + 1]];
  if (cmf === undefined || flg === undefined || (cmf & 0x0f) !== 8 || (cmf * 256 + flg) % 31 !== 0 || flg & 0x20) {
    return undefined;
  }
  const parts: Uint8Array[] = [];
  let at = start + 2;
  for (let last = false; !last;) {
    const header = pack[at];
    if (header === undefined || (header & 6) !== 0 || at + 5 > end) {
      return undefined;
    }
    last = (header & 1) === 1;
    const length = pack[at + 1]! | (pack[at + 2]! << 8);
    if ((pack[at + 3]! | (pack[at + 4]! << 8)) !== (~length & 0xffff) || at + 5 + length > end) {
      return undefined;
    }
    parts.push(pack.subarray(at + 5, at + 5 + length));
    at += 5 + length;
  }
  const bytes = concat(parts);
  return at + 4 <= end && readUint32(pack, at) === adler32(bytes) ? { bytes, end: at + 4 } : undefined;
}
