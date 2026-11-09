// A pack and its index, version 2, built here byte by byte: an object found by its id through the
// index's fan-out, offsets past 2 GiB in the index's table of large offsets, whole objects and
// deltas by offset and by id, and the packs and entries it refuses.

import { zlibSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import type { GitObject } from '../../../src/store/folder/git/format.ts';
import { Pack } from '../../../src/store/folder/git/pack.ts';

const bytes = (text: string) => new TextEncoder().encode(text);
const text = (data: Uint8Array) => new TextDecoder().decode(data);
const unhex = (id: string) => Uint8Array.from(id.match(/../g)!, (pair) => parseInt(pair, 16));

// An entry's header: its type and size, 4 bits of the size then 7 a byte
function header(type: number, size: number): number[] {
  const out = [(type << 4) | (size & 0x0f)];
  let rest = size >> 4;
  while (rest > 0) {
    out[out.length - 1]! |= 0x80;
    out.push(rest & 0x7f);
    rest >>= 7;
  }
  return out;
}

// A delta's distance back to its base, as an offset delta writes it
function distance(back: number): number[] {
  const out = [back & 0x7f];
  while ((back >>= 7) > 0) {
    back -= 1;
    out.unshift(0x80 | (back & 0x7f));
  }
  return out;
}

// A version 2 index of `ids` at `offsets`, each offset at or past 2^31 put in the table of large offsets
function index(entries: [string, number][], version = 2): Uint8Array {
  const sorted = [...entries].sort(([a], [b]) => (a < b ? -1 : 1));
  const large: number[] = [];
  const out: number[] = [0xff, 0x74, 0x4f, 0x63, 0, 0, 0, version];
  const u32 = (value: number) => out.push((value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff);
  for (let first = 0; first < 256; first++) {
    u32(sorted.filter(([id]) => parseInt(id.slice(0, 2), 16) <= first).length);
  }
  sorted.forEach(([id]) => out.push(...unhex(id)));
  sorted.forEach(() => u32(0));
  for (const [, offset] of sorted) {
    if (offset < 2 ** 31) {
      u32(offset);
    } else {
      u32(0x80000000 | large.length);
      large.push(offset);
    }
  }
  for (const offset of large) {
    u32(Math.floor(offset / 2 ** 32));
    u32(offset % 2 ** 32);
  }
  return new Uint8Array(out);
}

const BLOB = 'aa'.repeat(20);
const OFS = '01'.repeat(20);
const REF = 'ff'.repeat(20);
const OUTSIDE = '77'.repeat(20);
const FILLER = '55'.repeat(20);

// A pack of a blob, a blob that barely compresses, a delta of the first by offset, more than 128
// bytes back, and a delta by id of a blob outside the pack
function pack(): { index: Uint8Array; file: Blob } {
  const parts: number[] = [...bytes('PACK'), 0, 0, 0, 2, 0, 0, 0, 4];
  const offsets: [string, number][] = [];
  const add = (id: string, entry: number[]) => {
    offsets.push([id, parts.length]);
    parts.push(...entry);
  };
  const base = bytes('hello, world');
  add(BLOB, [...header(3, base.length), ...zlibSync(base)]);
  let seed = 1;
  const noise = Uint8Array.from({ length: 300 }, () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 24);
  add(FILLER, [...header(3, noise.length), ...zlibSync(noise)]);
  // "hello!world": copy 5, insert "!", copy 5 from 7
  const delta = [12, 11, 0x90, 5, 0x01, 0x21, 0x91, 7, 5];
  add(OFS, [...header(6, delta.length), ...distance(parts.length - offsets[0]![1]), ...zlibSync(new Uint8Array(delta))]);
  // "bye": insert all 3 bytes into an object made from a base of 4
  const ref = [4, 3, 0x03, ...bytes('bye')];
  add(REF, [...header(7, ref.length), ...unhex(OUTSIDE), ...zlibSync(new Uint8Array(ref))]);
  parts.push(...new Array(20).fill(0));
  return { index: index(offsets), file: new Blob([new Uint8Array(parts)]) };
}

describe("the folder's git packs", () => {
  it('finds each object by its id, and none for an id it lacks', () => {
    const { index, file } = pack();
    const found = new Pack(index, file);
    expect(found.offsetOf(BLOB)).toBe(12);
    expect(found.offsetOf(OFS)! - found.offsetOf(BLOB)!).toBeGreaterThan(128);
    expect(found.offsetOf(REF)).toBeGreaterThan(found.offsetOf(OFS)!);
    expect(found.offsetOf('00'.repeat(20))).toBeUndefined();
    expect(found.offsetOf('ab'.repeat(20))).toBeUndefined();
  });

  it('reads a whole object, a delta by offset and a delta by id, whose base it asks for', async () => {
    const { index, file } = pack();
    const found = new Pack(index, file);
    const asked: string[] = [];
    const base = async (id: string): Promise<GitObject> => {
      asked.push(id);
      return { type: 'tree', bytes: bytes('abcd') };
    };
    const blob = await found.read(found.offsetOf(BLOB)!, base);
    expect([blob.type, text(blob.bytes)]).toEqual(['blob', 'hello, world']);
    expect((await found.read(found.offsetOf(FILLER)!, base)).bytes.length).toBe(300);
    const ofs = await found.read(found.offsetOf(OFS)!, base);
    expect([ofs.type, text(ofs.bytes)]).toEqual(['blob', 'hello!world']);
    expect(asked).toEqual([]);
    const ref = await found.read(found.offsetOf(REF)!, base);
    expect([ref.type, text(ref.bytes)]).toEqual(['tree', 'bye']);
    expect(asked).toEqual([OUTSIDE]);
  });

  it('reads offsets past 2 GiB from the table of large offsets', () => {
    const far = 2 ** 33 + 12345;
    const found = new Pack(index([[BLOB, 12], [REF, far], [OFS, 2 ** 31]]), new Blob([]));
    expect(found.offsetOf(BLOB)).toBe(12);
    expect(found.offsetOf(REF)).toBe(far);
    expect(found.offsetOf(OFS)).toBe(2 ** 31);
  });

  it('refuses an index of another version, an offset with no object, and an entry of an unknown type', async () => {
    expect(() => new Pack(index([[BLOB, 12]], 1), new Blob([]))).toThrow('a pack index of a version other than 2');
    expect(() => new Pack(new Uint8Array(8 + 256 * 4), new Blob([]))).toThrow('a pack index of a version other than 2');

    const { index: good, file } = pack();
    await expect(new Pack(good, file).read(13, async () => { throw new Error('no base'); })).rejects.toThrow('has no object at 13');

    const odd = new Uint8Array([...bytes('PACK'), 0, 0, 0, 2, 0, 0, 0, 1, ...header(5, 1), ...zlibSync(bytes('x')), ...new Array(20).fill(0)]);
    await expect(new Pack(index([[BLOB, 12]]), new Blob([odd])).read(12, async () => { throw new Error('no base'); }))
      .rejects.toThrow('an object of type 5 at 12');
  });
});
