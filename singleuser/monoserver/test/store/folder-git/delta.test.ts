// A pack's delta applied to its base: its copies of the base's bytes and its own bytes, and the
// deltas it refuses, whose sizes or instructions don't fit.

import { describe, expect, it } from 'vitest';
import { applyDelta } from '../../../src/store/folder/git/delta.ts';

const bytes = (text: string) => new TextEncoder().encode(text);
const text = (data: Uint8Array) => new TextDecoder().decode(data);

// A size as a delta writes it: 7 bits a byte, least significant first
function size(value: number): number[] {
  const out: number[] = [];
  do {
    let byte = value & 0x7f;
    value = Math.floor(value / 128);
    if (value > 0) byte |= 0x80;
    out.push(byte);
  } while (value > 0);
  return out;
}

describe("the folder's git deltas", () => {
  it("copies runs of the base's bytes and inserts its own", () => {
    const base = bytes('hello, world');
    // Copy 5 bytes from 0; insert "!"; copy 5 bytes from 7
    const delta = [...size(base.length), ...size(11), 0x90, 5, 0x01, 0x21, 0x91, 7, 5];
    expect(text(applyDelta(base, new Uint8Array(delta)))).toBe('hello!world');
  });

  it('reads sizes of several bytes and offsets and lengths of several bytes', () => {
    const base = new Uint8Array(70000).map((_, i) => i % 251);
    // Copy 300 bytes from 0x10010: offset bytes 0 and 2, length bytes 0 and 1
    const delta = [...size(base.length), ...size(300), 0x80 | 0x01 | 0x04 | 0x10 | 0x20, 0x10, 0x01, 300 & 0xff, 300 >> 8];
    expect(applyDelta(base, new Uint8Array(delta))).toEqual(base.subarray(0x10010, 0x10010 + 300));
  });

  it('copies 0x10000 bytes where a copy gives no length', () => {
    const base = new Uint8Array(0x10000 + 5).map((_, i) => i % 7);
    const delta = [...size(base.length), ...size(0x10000), 0x80 | 0x01, 5];
    expect(applyDelta(base, new Uint8Array(delta))).toEqual(base.subarray(5, 5 + 0x10000));
  });

  it("refuses a delta whose base isn't the size it names", () => {
    expect(() => applyDelta(bytes('abc'), new Uint8Array([...size(4), ...size(1), 0x01, 0x61]))).toThrow("doesn't fit its base");
  });

  it('refuses an instruction 0', () => {
    expect(() => applyDelta(bytes('abc'), new Uint8Array([...size(3), ...size(1), 0x00]))).toThrow('has an instruction 0');
  });

  it("refuses a delta that makes an object of another size than it names", () => {
    expect(() => applyDelta(bytes('abc'), new Uint8Array([...size(3), ...size(5), 0x01, 0x61]))).toThrow('makes an object of another size');
  });
});
