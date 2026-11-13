// What git's smart HTTP protocol sends over the wire: pkt-lines, each a 4-digit hex length
// and its bytes, with 0000 as a flush, and the pack a fetch answers with, whose objects may be
// deltas of others in it, by their offset or their SHA-1, as a server packs them. The app writes
// no deltas (git-pack.ts), but reads them here, and checks the pack's SHA-1 and each object's size.

import { Code, RpcError } from '@microquant/contracts/rpc';
import { concat, hex, readUint32, sha1 } from '../../bytes.ts';
import { objectSha, type PackObject, type PackType } from '../../sources/git-pack.ts';
import { DriveError } from '../drive/api.ts';
import { inflate } from './inflate.ts';

export { concat } from '../../bytes.ts';

const encoder = new TextEncoder();
const decoder = new TextDecoder();
// A pkt-line's most bytes, its length's 4 included
const MAX_PKT = 65520;
const TYPES: (PackType | undefined)[] = [undefined, 'commit', 'tree', 'blob'];
const TAG = 4;
const OFS_DELTA = 6;
const REF_DELTA = 7;

/** The line as a pkt-line. */
export function pktLine(line: string): Uint8Array {
  const bytes = encoder.encode(line);
  if (bytes.length + 4 > MAX_PKT) {
    throw new RpcError(Code.INVALID_ARGUMENT, 'A line of git\'s protocol is too long');
  }
  return concat([encoder.encode((bytes.length + 4).toString(16).padStart(4, '0')), bytes]);
}

/** A flush-pkt. */
export const flush = (): Uint8Array => encoder.encode('0000');

/**
 * The lines of the pkt-lines in `bytes`, from `start`, without their newlines or the flushes,
 * until `stop` says a line is the last, or the bytes end: answers with where the next byte is.
 * Throws a DriveError, naming `where`, for an ERR line, or bytes that aren't pkt-lines.
 */
export function readPktLines(bytes: Uint8Array, where: string, stop?: (line: string) => boolean, start = 0): { lines: string[]; end: number } {
  const lines: string[] = [];
  let at = start;
  while (at < bytes.length) {
    const length = Number.parseInt(decoder.decode(bytes.subarray(at, at + 4)), 16);
    if (!Number.isInteger(length) || at + 4 > bytes.length || (length !== 0 && (length < 4 || at + length > bytes.length))) {
      throw new DriveError(Code.UNAVAILABLE, `${where} answered what isn't git's protocol`);
    }
    if (length === 0) {
      at += 4;
      continue;
    }
    const line = decoder.decode(bytes.subarray(at + 4, at + length)).replace(/\n$/, '');
    at += length;
    if (line.startsWith('ERR ')) {
      throw new DriveError(Code.UNAVAILABLE, `${where} said: ${line.slice(4)}`);
    }
    lines.push(line);
    if (stop?.(line)) {
      break;
    }
  }
  return { lines, end: at };
}

/**
 * The objects of the pack an upload-pack answer holds after its shallow lines and its NAK, by
 * their SHA-1s, with each delta applied to its base. Throws a DriveError, naming `where`, for an
 * answer or a pack that isn't one.
 */
export async function readServerPack(answer: Uint8Array, where: string): Promise<Map<string, PackObject>> {
  const { lines, end } = readPktLines(answer, where, (line) => line === 'NAK' || line.startsWith('ACK '));
  if (!lines.some((line) => line === 'NAK' || line.startsWith('ACK '))) {
    throw new DriveError(Code.UNAVAILABLE, `${where} sent no pack`);
  }
  try {
    return await readPackObjects(answer.subarray(end), where);
  } catch (err) {
    throw err instanceof RpcError && err.code === Code.INVALID_ARGUMENT ? new DriveError(Code.UNAVAILABLE, err.message) : err;
  }
}

// A pack's object as it's stored: its type, or the base of its delta, and its inflated bytes
interface Stored {
  type?: PackType;
  base?: { offset: number } | { sha: string };
  bytes: Uint8Array;
}

/** The objects of a pack of version 2 or 3, by their SHA-1s, with each delta applied. Throws INVALID_ARGUMENT, naming `where`, for anything else. */
export async function readPackObjects(pack: Uint8Array, where: string): Promise<Map<string, PackObject>> {
  const fail = (why: string) => new RpcError(Code.INVALID_ARGUMENT, `${where} sent a pack the app can't read: ${why}`);
  if (pack.length < 32 || decoder.decode(pack.subarray(0, 4)) !== 'PACK' || ![2, 3].includes(readUint32(pack, 4))) {
    throw fail('it has no pack header');
  }
  const end = pack.length - 20;
  if (hex(await sha1(pack.subarray(0, end))) !== hex(pack.subarray(end))) {
    throw fail("its checksum isn't its contents'");
  }
  const stored = new Map<number, Stored>();
  let at = 12;
  for (let n = readUint32(pack, 8); n > 0; n--) {
    const offset = at;
    // The type and size, 4 bits of size and then 7 a byte, while the top bit is set
    let byte = pack[at++] ?? 0;
    const type = (byte >> 4) & 7;
    let size = byte & 15;
    for (let shift = 4; byte & 0x80; shift += 7) {
      byte = pack[at++] ?? 0;
      size += (byte & 0x7f) * 2 ** shift;
    }
    let base: Stored['base'];
    if (type === OFS_DELTA) {
      // The base's distance back, 7 bits a byte, each byte after the first adding one
      byte = pack[at++] ?? 0;
      let back = byte & 0x7f;
      while (byte & 0x80) {
        byte = pack[at++] ?? 0;
        back = (back + 1) * 128 + (byte & 0x7f);
      }
      base = { offset: offset - back };
    } else if (type === REF_DELTA) {
      base = { sha: hex(pack.subarray(at, at + 20)) };
      at += 20;
    } else if (TYPES[type] === undefined && type !== TAG) {
      throw fail(`an object of type ${type} at byte ${offset}`);
    }
    const read = inflate(pack, at, size, where);
    stored.set(offset, { ...(TYPES[type] !== undefined && { type: TYPES[type] }), ...(base !== undefined && { base }), bytes: read.bytes });
    at = read.end;
    if (at > end) {
      throw fail('its objects run past its checksum');
    }
  }
  if (at !== end) {
    throw fail('it has bytes after its objects');
  }
  // Each object whole, by its offset and by its SHA-1: a delta's once its base is, which comes
  // before it by offset, but may come anywhere by SHA-1
  const whole = new Map<number, PackObject>();
  const objects = new Map<string, PackObject>();
  for (let pending = [...stored]; pending.length > 0;) {
    const left: typeof pending = [];
    for (const [offset, object] of pending) {
      let made: PackObject | undefined;
      if (object.base === undefined) {
        // A tag, which a fetch of a commit doesn't need, is left out
        made = object.type === undefined ? undefined : { type: object.type, bytes: object.bytes };
      } else {
        const base = 'offset' in object.base ? whole.get(object.base.offset) : objects.get(object.base.sha);
        if (base === undefined) {
          left.push([offset, object]);
          continue;
        }
        made = { type: base.type, bytes: applyDelta(base.bytes, object.bytes, fail) };
      }
      if (made !== undefined) {
        whole.set(offset, made);
        objects.set(await objectSha(made), made);
      }
    }
    if (left.length === pending.length) {
      throw fail("a delta whose base isn't in it");
    }
    pending = left;
  }
  return objects;
}

// The object a delta makes of its base: copies of the base's bytes and bytes of its own
function applyDelta(base: Uint8Array, delta: Uint8Array, fail: (why: string) => RpcError): Uint8Array {
  let at = 0;
  const size = () => {
    let [value, shift, byte] = [0, 0, 0x80];
    while (byte & 0x80) {
      byte = delta[at++] ?? 0;
      value += (byte & 0x7f) * 2 ** shift;
      shift += 7;
    }
    return value;
  };
  if (size() !== base.length) {
    throw fail("a delta whose base isn't the size it says");
  }
  const out = new Uint8Array(size());
  let written = 0;
  while (at < delta.length) {
    const op = delta[at++]!;
    if (op & 0x80) {
      let [offset, length] = [0, 0];
      for (let i = 0; i < 4; i++) {
        if (op & (1 << i)) {
          offset += (delta[at++] ?? 0) * 2 ** (8 * i);
        }
      }
      for (let i = 0; i < 3; i++) {
        if (op & (1 << (4 + i))) {
          length += (delta[at++] ?? 0) * 2 ** (8 * i);
        }
      }
      length ||= 0x10000;
      if (offset + length > base.length || written + length > out.length) {
        throw fail('a delta that copies past its base or its object');
      }
      out.set(base.subarray(offset, offset + length), written);
      written += length;
    } else if (op > 0) {
      if (at + op > delta.length || written + op > out.length) {
        throw fail('a delta that adds past its end');
      }
      out.set(delta.subarray(at, at + op), written);
      at += op;
      written += op;
    } else {
      throw fail('a delta with an op of 0');
    }
  }
  if (written !== out.length) {
    throw fail("a delta that doesn't make the size it says");
  }
  return out;
}
