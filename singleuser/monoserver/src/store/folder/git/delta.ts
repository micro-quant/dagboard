// A delta of a pack (pack.ts), as git writes it: the sizes of its base and of the object it makes,
// then its instructions, each a copy of a run of the base's bytes or bytes of its own.

// The object a delta makes of `source`: its copies of the source's bytes, and its own
export function applyDelta(source: Uint8Array, delta: Uint8Array): Uint8Array {
  let at = 0;
  const size = () => {
    let value = 0;
    let shift = 0;
    let byte: number;
    do {
      byte = delta[at++]!;
      value += (byte & 0x7f) * 2 ** shift;
      shift += 7;
    } while (byte & 0x80);
    return value;
  };
  if (size() !== source.length) {
    throw new Error("a delta in the repo's pack doesn't fit its base");
  }
  const target = new Uint8Array(size());
  let out = 0;
  while (at < delta.length) {
    const op = delta[at++]!;
    if (op & 0x80) {
      let offset = 0;
      let length = 0;
      for (let i = 0; i < 4; i++) {
        if (op & (1 << i)) offset += delta[at++]! * 2 ** (8 * i);
      }
      for (let i = 0; i < 3; i++) {
        if (op & (1 << (4 + i))) length += delta[at++]! * 2 ** (8 * i);
      }
      length ||= 0x10000;
      target.set(source.subarray(offset, offset + length), out);
      out += length;
    } else if (op > 0) {
      target.set(delta.subarray(at, at + op), out);
      at += op;
      out += op;
    } else {
      throw new Error("a delta in the repo's pack has an instruction 0");
    }
  }
  if (out !== target.length) {
    throw new Error("a delta in the repo's pack makes an object of another size");
  }
  return target;
}
