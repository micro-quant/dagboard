// handle()'s defaults: the literals they may be, and the wire_types.Values they encode to, as
// R/encode.R encodes them.

import type { JsonObject, JsonValue } from '@bufbuild/protobuf';

import { parse, UnreadableBrick, type Expr } from './expr.ts';

const STRING_TYPES = ['STRING', 'URL', 'MARKDOWN', 'HTML'];

// The groups of scalar types that convert to each other, as encode.R's SCALAR_GROUPS
const SCALAR_GROUPS: Record<string, number> = {
  FLOAT: 1, INT: 1, STRING: 2, URL: 2, BOOL: 3, TIMESTAMP: 4, DATETIME: 4, DATETIME64: 4, DATE: 4, EPOCH: 4, ISO8601: 4, BYTES: 5,
};

// A default's value: a literal, as R evaluates it, or `none` for NULL
type Literal = { type: 'INT' | 'FLOAT' | 'STRING' | 'BOOL'; value: number | string | boolean } | { type: 'NA' } | { type: 'NULL' };

const NAS: Record<string, true> = { NA: true, NA_integer_: true, NA_real_: true, NA_character_: true };

export function literal(text: string): Literal {
  let e: Expr;
  try {
    e = parse(text);
  } catch {
    throw new UnreadableBrick(`a library brick's default is a literal, not ${text.trim()}`);
  }
  if (e.kind === 'string') return { type: 'STRING', value: e.value };
  if (e.kind === 'number') {
    if (e.text.endsWith('L')) return { type: 'INT', value: Number(e.text.slice(0, -1)) };
    return { type: 'FLOAT', value: e.text === '-Inf' ? -Infinity : Number(e.text) };
  }
  if (e.kind === 'name') {
    if (e.name === 'TRUE' || e.name === 'FALSE') return { type: 'BOOL', value: e.name === 'TRUE' };
    if (e.name === 'NULL') return { type: 'NULL' };
    if (NAS[e.name]) return { type: 'NA' };
    if (e.name === 'Inf') return { type: 'FLOAT', value: Infinity };
  }
  throw new UnreadableBrick(`a library brick's default is a literal, not ${text.trim()}`);
}

const jsonDouble = (value: number): JsonValue =>
  Number.isNaN(value) ? 'NaN' : value === Infinity ? 'Infinity' : value === -Infinity ? '-Infinity' : value;

/** A default's wire_types.Value, in protojson, by the declared type, as encode.R's encode_value. */
export function encodeDefault(value: Literal, declared: JsonObject | undefined, name: string): JsonObject {
  if (value.type === 'NULL') {
    return { none: {} };
  }
  if (declared !== undefined && !('scalar' in declared)) {
    throw new UnreadableBrick(`${name}'s default is a scalar, which this reader encodes only as a scalar type`);
  }
  if (value.type === 'NA') {
    return { none: {} };
  }
  const st = (declared?.scalar as string | undefined) ?? value.type;
  if (SCALAR_GROUPS[st] !== SCALAR_GROUPS[value.type]) {
    throw new UnreadableBrick(`${name}'s default is ${value.type}, not the ${st} its tag declares`);
  }
  if (st === 'INT') {
    if (!Number.isInteger(value.value)) {
      throw new UnreadableBrick(`${name}'s default isn't whole, as its type INT needs`);
    }
    return { scalar: { int: String(value.value) } };
  }
  if (st === 'FLOAT') return { scalar: { float: jsonDouble(value.value as number) } };
  if (STRING_TYPES.includes(st)) return { scalar: { string: value.value as string } };
  return { scalar: { bool: value.value as boolean } };
}
