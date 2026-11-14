// A pack of objects and its index, version 2, as git writes them in `.git/objects/pack/`, for a
// repo whose objects are packs alone, as the app keeps one in a cloud drive, where each file is a
// request of its own. Each object is whole, without deltas, and compressed with zlib. The objects
// go in the order of their ids, so the same objects make the same pack, which is named by its
// checksum, as git names one.
//
// The index gives each object's id, in order, under a fan-out of their first bytes, the CRC-32 of
// its entry in the pack and its offset, one past 2 GiB in a table of large offsets, then the
// pack's checksum and its own.

import { zlibSync } from 'fflate';
import { concat, hex, hexBytes, sha1, uint32 } from '../../../bytes.ts';
import type { PackObject } from '../../../sources/git-pack.ts';
import { objectSha } from '../../../sources/git-pack.ts';

const TYPES = { commit: 1, tree: 2, blob: 3 } as const;
const encoder = new TextEncoder();

/** A pack and its index, with the name git gives their files, `pack-<checksum>`. */
export interface PackFiles {
  name: string;
  pack: Uint8Array<ArrayBuffer>;
  index: Uint8Array<ArrayBuffer>;
}

/** The pack and index of these objects, each once, in the order of their ids. */
export async function writePackFiles(objects: readonly PackObject[]): Promise<PackFiles> {
  const byId = new Map<string, PackObject>();
  for (const object of objects) {
    byId.set(await objectSha(object), object);
  }
  const ids = [...byId.keys()].sort();
  const parts: Uint8Array[] = [encoder.encode('PACK'), uint32(2), uint32(ids.length)];
  const entries: { id: string; offset: number; crc: number }[] = [];
  let offset = 12;
  for (const id of ids) {
    const { type, bytes } = byId.get(id)!;
    const entry = concat([entryHeader(TYPES[type], bytes.length), zlibSync(bytes)]);
    entries.push({ id, offset, crc: crc32(entry) });
    parts.push(entry);
    offset += entry.length;
  }
  const body = concat(parts);
  const checksum = await sha1(body);
  const pack = concat([body, checksum]);

  const fanout: Uint8Array[] = [];
  for (let first = 0, at = 0; first < 256; first++) {
    while (at < ids.length && parseInt(ids[at]!.slice(0, 2), 16) <= first) {
      at++;
    }
    fanout.push(uint32(at));
  }
  const large: Uint8Array[] = [];
  const offsets = entries.map(({ offset: at }) => {
    if (at < 2 ** 31) {
      return uint32(at);
    }
    large.push(uint32(Math.floor(at / 2 ** 32)), uint32(at % 2 ** 32));
    return uint32((0x80000000 | (large.length / 2 - 1)) >>> 0);
  });
  const indexBody = concat([
    Uint8Array.of(0xff, 0x74, 0x4f, 0x63), uint32(2), ...fanout, ...ids.map(hexBytes), ...entries.map(({ crc }) => uint32(crc)), ...offsets, ...large, checksum,
  ]);
  return { name: `pack-${hex(checksum)}`, pack, index: concat([indexBody, await sha1(indexBody)]) };
}

// An entry's type and size: 4 bits of the size, then 7 a byte, while the top bit is set
function entryHeader(type: number, size: number): Uint8Array {
  const bytes = [(type << 4) | (size & 15)];
  for (let rest = Math.floor(size / 16); rest > 0; rest = Math.floor(rest / 128)) {
    bytes[bytes.length - 1]! |= 0x80;
    bytes.push(rest & 0x7f);
  }
  return Uint8Array.from(bytes);
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return c >>> 0;
});

// The CRC-32 that zip and git's pack index use
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
