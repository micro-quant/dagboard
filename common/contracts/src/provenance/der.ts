// DER, the ASN.1 encoding of X.509 certificates, of their extensions' values and of ECDSA's
// signatures, as far as the checks of a package's provenance read it: an element's one-byte
// tag, its length, short or long, and its value; a constructed element's children; an OBJECT
// IDENTIFIER's dotted form; and a UTCTime's or GeneralizedTime's date. A malformed element
// throws a plain Error that says what's wrong, which the caller words as its own refusal.

export interface Der {
  tag: number;
  value: Uint8Array;
  whole: Uint8Array;
}

/** The DER element at `at`: its one-byte tag, its value, and the whole element. */
export function readDer(bytes: Uint8Array, at: number): Der {
  const tag = bytes[at];
  let length = bytes[at + 1];
  if (tag === undefined || length === undefined) {
    throw new Error('it ends early');
  }
  let start = at + 2;
  if (length & 0x80) {
    const count = length & 0x7f;
    if (count === 0 || count > 4) throw new Error('a length is too long');
    length = 0;
    for (let i = 0; i < count; i++) {
      length = length * 256 + (bytes[start + i] ?? NaN);
    }
    start += count;
  }
  const end = start + length;
  if (!(end <= bytes.length)) {
    throw new Error('it ends early');
  }
  return { tag, value: bytes.subarray(start, end), whole: bytes.subarray(at, end) };
}

/** A constructed element's children. */
export function children({ value }: Der): Der[] {
  const nodes: Der[] = [];
  for (let at = 0; at < value.length; ) {
    const node = readDer(value, at);
    nodes.push(node);
    at += node.whole.length;
  }
  return nodes;
}

/** An OBJECT IDENTIFIER's dotted form. */
export function oid(value: Uint8Array): string {
  const arcs: number[] = [];
  let arc = 0;
  for (const byte of value) {
    arc = arc * 128 + (byte & 0x7f);
    if (!(byte & 0x80)) {
      arcs.push(arc);
      arc = 0;
    }
  }
  const first = arcs.shift() ?? 0;
  return [Math.min(2, Math.floor(first / 40)), first - 40 * Math.min(2, Math.floor(first / 40)), ...arcs].join('.');
}

/** Whether a SEQUENCE of OBJECT IDENTIFIERs, as extended key usage's, has `wanted`. */
export function includesOid(sequence: Uint8Array, wanted: string): boolean {
  return children(readDer(sequence, 0)).some((node) => node.tag === 0x06 && oid(node.value) === wanted);
}

/** A UTCTime or GeneralizedTime, in UTC. */
export function time(node: Der): Date {
  const text = new TextDecoder().decode(node.value);
  const match = (node.tag === 0x17 ? /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/ : /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/).exec(text);
  if (match === null) throw new Error(`${text} isn't a time`);
  const [, y, mo, d, h, mi, s] = match.map(Number) as number[];
  const year = node.tag === 0x17 ? (y! < 50 ? 2000 + y! : 1900 + y!) : y!;
  return new Date(Date.UTC(year, mo! - 1, d, h, mi, s));
}
