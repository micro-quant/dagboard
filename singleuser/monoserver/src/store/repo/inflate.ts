// zlib's inflate as a git server's pack needs it: each object of a pack is a zlib stream
// with nothing that says where it ends but the stream itself, so this reads one stream from a
// position and answers with its bytes and where the stream ended, which the browser's
// DecompressionStream doesn't say. It's RFC 1950's wrapper over RFC 1951's deflate, decoded a bit
// at a time as zlib's puff.c does, and checks the stream's Adler-32 and the size the pack gives.

import { Code, RpcError } from '@microquant/contracts/rpc';
import { adler32, readUint32 } from '../../bytes.ts';

// The lengths' and distances' bases and extra bits, by code
const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DISTANCE_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DISTANCE_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
// The order a dynamic block lists its code lengths' code lengths in
const CODE_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
const MAX_BITS = 15;

// A canonical Huffman code: how many codes each length has, and the symbols in code order
interface Huffman {
  count: Uint16Array;
  symbol: Uint16Array;
}

let fixed: { lengths: Huffman; distances: Huffman } | undefined;

/**
 * The bytes of the zlib stream at `start`, which must inflate to `size` bytes, and where it ends,
 * past its Adler-32. Throws INVALID_ARGUMENT, naming `where`, for one that doesn't.
 */
export function inflate(bytes: Uint8Array, start: number, size: number, where: string): { bytes: Uint8Array; end: number } {
  const fail = (why: string) => new RpcError(Code.INVALID_ARGUMENT, `${where} holds an object that doesn't inflate: ${why}`);
  const [cmf, flg] = [bytes[start], bytes[start + 1]];
  if (cmf === undefined || flg === undefined || (cmf & 0x0f) !== 8 || (cmf * 256 + flg) % 31 !== 0 || flg & 0x20) {
    throw fail(`no zlib header at byte ${start}`);
  }
  const bits = new Bits(bytes, start + 2, fail);
  const out = new Uint8Array(size);
  let at = 0;
  const put = (byte: number) => {
    if (at >= size) {
      throw fail(`it holds more than the ${size} bytes it says`);
    }
    out[at++] = byte;
  };
  for (let last = false; !last;) {
    last = bits.read(1) === 1;
    const type = bits.read(2);
    if (type === 0) {
      const { length, from } = bits.stored();
      if (at + length > size) {
        throw fail(`it holds more than the ${size} bytes it says`);
      }
      out.set(bytes.subarray(from, from + length), at);
      at += length;
      continue;
    }
    if (type === 3) {
      throw fail('a block of an unknown type');
    }
    const codes = type === 1 ? fixedCodes() : dynamicCodes(bits, fail);
    for (;;) {
      const symbol = bits.decode(codes.lengths);
      if (symbol < 256) {
        put(symbol);
        continue;
      }
      if (symbol === 256) {
        break;
      }
      const code = symbol - 257;
      if (code >= LENGTH_BASE.length) {
        throw fail('a length code out of range');
      }
      const length = LENGTH_BASE[code]! + bits.read(LENGTH_EXTRA[code]!);
      const distanceCode = bits.decode(codes.distances);
      if (distanceCode >= DISTANCE_BASE.length) {
        throw fail('a distance code out of range');
      }
      const distance = DISTANCE_BASE[distanceCode]! + bits.read(DISTANCE_EXTRA[distanceCode]!);
      if (distance > at) {
        throw fail('a distance back past its start');
      }
      for (let i = 0; i < length; i++) {
        put(out[at - distance]!);
      }
    }
  }
  if (at !== size) {
    throw fail(`it holds ${at} bytes, not the ${size} it says`);
  }
  const end = bits.position();
  if (end + 4 > bytes.length || readUint32(bytes, end) !== adler32(out)) {
    throw fail("its Adler-32 isn't its bytes'");
  }
  return { bytes: out, end: end + 4 };
}

// The stream's bits, least significant first, read a byte at a time as they're needed, so the
// stream's end is the byte after the last one read
class Bits {
  private readonly bytes: Uint8Array;
  private readonly fail: (why: string) => RpcError;
  private at: number;
  private buffer = 0;
  private count = 0;

  constructor(bytes: Uint8Array, start: number, fail: (why: string) => RpcError) {
    this.bytes = bytes;
    this.at = start;
    this.fail = fail;
  }

  read(n: number): number {
    while (this.count < n) {
      const byte = this.bytes[this.at++];
      if (byte === undefined) {
        throw this.fail('it ends early');
      }
      this.buffer |= byte << this.count;
      this.count += 8;
    }
    const value = this.buffer & ((1 << n) - 1);
    this.buffer >>>= n;
    this.count -= n;
    return value;
  }

  decode({ count, symbol }: Huffman): number {
    let [code, first, index] = [0, 0, 0];
    for (let length = 1; length <= MAX_BITS; length++) {
      code |= this.read(1);
      const n = count[length]!;
      if (code - n < first) {
        return symbol[index + (code - first)]!;
      }
      index += n;
      first = (first + n) << 1;
      code <<= 1;
    }
    throw this.fail('a code that no table holds');
  }

  // A stored block's length and where its bytes start, from the next whole byte, moving past them
  stored(): { length: number; from: number } {
    this.buffer = 0;
    this.count = 0;
    const [a, b, c, d] = [this.bytes[this.at], this.bytes[this.at + 1], this.bytes[this.at + 2], this.bytes[this.at + 3]];
    if (a === undefined || b === undefined || c === undefined || d === undefined) {
      throw this.fail('it ends early');
    }
    const length = a | (b << 8);
    if ((c | (d << 8)) !== (~length & 0xffff)) {
      throw this.fail("a stored block's length doesn't match its complement");
    }
    const from = this.at + 4;
    if (from + length > this.bytes.length) {
      throw this.fail('it ends early');
    }
    this.at = from + length;
    return { length, from };
  }

  // The byte after the last one read: the bits left over are the last byte's padding
  position(): number {
    return this.at;
  }
}

function huffman(lengths: ArrayLike<number>): Huffman {
  const count = new Uint16Array(MAX_BITS + 1);
  for (let i = 0; i < lengths.length; i++) {
    count[lengths[i]!]!++;
  }
  count[0] = 0;
  const offsets = new Uint16Array(MAX_BITS + 1);
  for (let length = 1; length < MAX_BITS; length++) {
    offsets[length + 1] = offsets[length]! + count[length]!;
  }
  const symbol = new Uint16Array(lengths.length);
  for (let i = 0; i < lengths.length; i++) {
    if (lengths[i] !== 0) {
      symbol[offsets[lengths[i]!]!++] = i;
    }
  }
  return { count, symbol };
}

function fixedCodes(): { lengths: Huffman; distances: Huffman } {
  if (fixed === undefined) {
    const lengths = new Uint8Array(288);
    lengths.fill(8, 0, 144);
    lengths.fill(9, 144, 256);
    lengths.fill(7, 256, 280);
    lengths.fill(8, 280, 288);
    fixed = { lengths: huffman(lengths), distances: huffman(new Uint8Array(30).fill(5)) };
  }
  return fixed;
}

function dynamicCodes(bits: Bits, fail: (why: string) => RpcError): { lengths: Huffman; distances: Huffman } {
  const lengthCount = bits.read(5) + 257;
  const distanceCount = bits.read(5) + 1;
  const codeCount = bits.read(4) + 4;
  if (lengthCount > 286 || distanceCount > 30) {
    throw fail('a block with too many codes');
  }
  const codeLengths = new Uint8Array(19);
  for (let i = 0; i < codeCount; i++) {
    codeLengths[CODE_ORDER[i]!] = bits.read(3);
  }
  const codes = huffman(codeLengths);
  const lengths = new Uint8Array(lengthCount + distanceCount);
  for (let i = 0; i < lengths.length;) {
    const symbol = bits.decode(codes);
    if (symbol < 16) {
      lengths[i++] = symbol;
      continue;
    }
    // 16 repeats the last length, and 17 and 18 a length of 0
    if (symbol === 16 && i === 0) {
      throw fail('a repeat with nothing before it');
    }
    const value = symbol === 16 ? lengths[i - 1]! : 0;
    const repeat = symbol === 16 ? 3 + bits.read(2) : symbol === 17 ? 3 + bits.read(3) : 11 + bits.read(7);
    if (i + repeat > lengths.length) {
      throw fail('code lengths past the block\'s count');
    }
    lengths.fill(value, i, i + repeat);
    i += repeat;
  }
  if (lengths[256] === 0) {
    throw fail('a block with no end code');
  }
  return { lengths: huffman(lengths.subarray(0, lengthCount)), distances: huffman(lengths.subarray(lengthCount)) };
}
