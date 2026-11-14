// A pack of the repo's objects, version 2, with its index, as git writes them in
// `.git/objects/pack/`: an object's offset found by its id in the index, and its bytes read from
// the pack and inflated, with a delta (delta.ts) applied to its base, by offset or by id.

import { unzlibSync } from 'fflate';
import { hex } from '../../../bytes.ts';
import { applyDelta } from './delta.ts';
import type { GitObject } from './format.ts';

// The types a pack numbers its entries with, and its two deltas
const PACK_TYPES = [undefined, 'commit', 'tree', 'blob', 'tag'] as const;
const OFS_DELTA = 6;
const REF_DELTA = 7;

// A pack and its index, version 2: the index's sorted ids, with each object's offset in the pack,
// and the next one's, which ends its bytes
export class Pack {
  private readonly index: Uint8Array;
  private readonly file: Blob;
  private readonly count: number;
  private ends?: Map<number, number>;

  constructor(index: Uint8Array, file: Blob) {
    const view = new DataView(index.buffer, index.byteOffset, index.byteLength);
    if (view.getUint32(0) !== 0xff744f63 || view.getUint32(4) !== 2) {
      throw new Error('the repo has a pack index of a version other than 2');
    }
    this.index = index;
    this.file = file;
    this.count = view.getUint32(8 + 255 * 4);
  }

  /** The ids of the objects the pack holds, in order. */
  ids(): string[] {
    const names = 8 + 256 * 4;
    return Array.from({ length: this.count }, (_, i) => hex(this.index.subarray(names + i * 20, names + i * 20 + 20)));
  }

  offsetOf(id: string): number | undefined {
    const view = new DataView(this.index.buffer, this.index.byteOffset, this.index.byteLength);
    const first = parseInt(id.slice(0, 2), 16);
    let low = first === 0 ? 0 : view.getUint32(8 + (first - 1) * 4);
    let high = view.getUint32(8 + first * 4);
    const names = 8 + 256 * 4;
    while (low < high) {
      const mid = (low + high) >>> 1;
      const found = hex(this.index.subarray(names + mid * 20, names + mid * 20 + 20));
      if (found === id) {
        return this.offsetAt(mid);
      }
      if (found < id) low = mid + 1;
      else high = mid;
    }
    return undefined;
  }

  // The offset of the object the index has at `i`
  private offsetAt(i: number): number {
    const view = new DataView(this.index.buffer, this.index.byteOffset, this.index.byteLength);
    const offsets = 8 + 256 * 4 + this.count * 24;
    const offset = view.getUint32(offsets + i * 4);
    if ((offset & 0x80000000) === 0) {
      return offset;
    }
    const large = offsets + this.count * 4 + (offset & 0x7fffffff) * 8;
    return view.getUint32(large) * 2 ** 32 + view.getUint32(large + 4);
  }

  async read(offset: number, base: (id: string) => Promise<GitObject>): Promise<GitObject> {
    const end = this.endOf(offset);
    const bytes = new Uint8Array(await this.file.slice(offset, end).arrayBuffer());
    let at = 0;
    let byte = bytes[at++]!;
    const type = (byte >> 4) & 7;
    while (byte & 0x80) {
      byte = bytes[at++]!;
    }
    if (type === OFS_DELTA) {
      byte = bytes[at++]!;
      let back = byte & 0x7f;
      while (byte & 0x80) {
        byte = bytes[at++]!;
        back = (back + 1) * 128 + (byte & 0x7f);
      }
      const source = await this.read(offset - back, base);
      return { type: source.type, bytes: applyDelta(source.bytes, unzlibSync(bytes.subarray(at))) };
    }
    if (type === REF_DELTA) {
      const source = await base(hex(bytes.subarray(at, at + 20)));
      return { type: source.type, bytes: applyDelta(source.bytes, unzlibSync(bytes.subarray(at + 20))) };
    }
    const name = PACK_TYPES[type];
    if (name === undefined) {
      throw new Error(`the repo's pack has an object of type ${type} at ${offset}`);
    }
    return { type: name, bytes: unzlibSync(bytes.subarray(at)) };
  }

  // Where the object at `offset` ends: at the next object, or at the pack's checksum
  private endOf(offset: number): number {
    if (this.ends === undefined) {
      const offsets = Array.from({ length: this.count }, (_, i) => this.offsetAt(i)).sort((a, b) => a - b);
      this.ends = new Map(offsets.map((start, i) => [start, offsets[i + 1] ?? this.file.size - 20]));
    }
    const end = this.ends.get(offset);
    if (end === undefined) {
      throw new Error(`the repo's pack has no object at ${offset}`);
    }
    return end;
  }
}
