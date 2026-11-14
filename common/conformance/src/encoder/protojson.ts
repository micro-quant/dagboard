// Canonical protojson for the encoder contract: wire_types.Value and type_system.DataType
// (common/contracts/proto). Two encodings of the same message have the same canonical form, so a
// bridge's answer can be compared with a vector whatever protojson writer made it:
// - fields that hold their default are dropped, as in the binary form, except in a oneof, where
//   a default such as "" or false is the value. Unset messages and null are dropped too, and so
//   is an empty message, which no reader tells from an unset one;
// - field names are lowerCamelCase, and enums are names;
// - int64 is a decimal string, float fields are rounded to float32, NaN and the infinities are
//   strings, timestamps are UTC with 0, 3, 6 or 9 fractional digits, and bytes are base64.
// A field the schema doesn't have throws, so a typo in a vector fails loudly.

import { isObject } from '../guards.ts';

type FieldType =
  | 'double' | 'float' | 'int64' | 'int32' | 'string' | 'bool' | 'bytes' | 'Timestamp'
  | { message: string } | { enum: string } | { map: 'int64' | 'string'; value: FieldType };

interface Field {
  type: FieldType;
  repeated?: true;
  oneof?: true;
}

const message = (name: string): FieldType => ({ message: name });
const oneof = (type: FieldType): Field => ({ type, oneof: true });
const one = (type: FieldType): Field => ({ type });
const many = (type: FieldType): Field => ({ type, repeated: true });

const ARRAYS = ['floats', 'strings', 'ints', 'bools', 'timestamps', 'bytes'] as const;
const ELEMENTS: FieldType[] = ['float', 'string', 'int64', 'bool', 'Timestamp', message('Any')];
const ELEMENT_NAMES = ['Float', 'String', 'Int', 'Bool', 'Timestamp', 'Bytes'];
const arrayOf = (prefix: string): Record<string, Field> =>
  Object.fromEntries(ARRAYS.map((field, i) => [field, oneof(message(`${prefix}${ELEMENT_NAMES[i]}Array`))]));

const SCHEMA: Record<string, Record<string, Field>> = {
  // wire_types.proto
  Value: {
    scalar: oneof(message('Scalar')), series: oneof(message('Series')), multimap: oneof(message('MultiMap')),
    dataframe: oneof(message('DataFrame')), error: oneof(message('Error')), none: oneof(message('Empty')),
  },
  Scalar: {
    float: oneof('double'), string: oneof('string'), int: oneof('int64'), bool: oneof('bool'),
    timestamp: oneof('Timestamp'), bytes: oneof(message('Any')),
  },
  Any: { typeRef: one('string'), value: one('bytes') },
  Error: { code: one('string'), message: one('string'), details: one({ map: 'string', value: 'string' }) },
  Empty: {},
  // doubles is Array's only: MultiMap's values are float32
  Array: {
    ...arrayOf(''), doubles: oneof(message('DoubleArray')),
    masked: one({ map: 'int64', value: { enum: 'Mask' } }),
  },
  DoubleArray: { items: many('double') },
  MultiMap: arrayOf('Named'),
  Dimension: { name: one('string'), values: one(message('Array')), size: one('int32') },
  MultiIndex: { dimensions: many(message('Dimension')) },
  Series: { index: one(message('MultiIndex')), values: one(message('Array')), sparse: many('int64') },
  DataFrame: {
    rowsIndex: one(message('MultiIndex')), colsIndex: one(message('MultiIndex')),
    arrays: many(message('Array')), sparse: many(message('IntArray')),
  },
  ...Object.fromEntries(ELEMENT_NAMES.flatMap((name, i) => [
    [`${name}Array`, { items: many(ELEMENTS[i]) }],
    [`Named${name}Array`, { items: many(message(`Named${name}`)) }],
    [`Named${name}`, { name: one('string'), value: one(ELEMENTS[i]) }],
  ])),
  // type_system.proto
  DataType: {
    scalar: oneof({ enum: 'ScalarType' }), series: oneof(message('SeriesType')),
    multimap: oneof(message('MultiMapType')), dataframe: oneof(message('DataFrameType')),
    error: oneof(message('Empty')), none: oneof(message('Empty')),
  },
  SeriesType: {
    index: many({ enum: 'ScalarType' }), values: one({ enum: 'ScalarType' }),
    container: one({ enum: 'SeriesContainerType' }),
  },
  MultiMapType: { values: one({ enum: 'ScalarType' }), container: one({ enum: 'MultiMapContainerType' }) },
  DataFrameType: {
    rowsIndex: many({ enum: 'ScalarType' }), colsIndex: many({ enum: 'ScalarType' }),
    arrays: many({ enum: 'ScalarType' }),
  },
};

// Each enum's names, by number. The first is the default, 0.
const ENUMS: Record<string, Record<number, string>> = {
  Mask: { 0: 'MISSING', 1: 'NULL' },
  ScalarType: {
    0: 'UNKNOWN', 10: 'FLOAT', 20: 'INT', 30: 'STRING', 31: 'URL', 32: 'MARKDOWN', 33: 'HTML', 40: 'BOOL',
    50: 'TIMESTAMP', 51: 'DATETIME', 52: 'DATE', 54: 'EPOCH', 55: 'ISO8601', 56: 'DATETIME64', 70: 'BYTES',
  },
  SeriesContainerType: { 0: 'SERIES', 1: 'LIST', 2: 'NDARRAY', 3: 'TIMESERIES' },
  MultiMapContainerType: { 0: 'MAP', 1: 'ORDEREDMAP', 2: 'MULTIMAP', 3: 'ORDEREDMULTIMAP' },
};

const camel = (key: string): string => key.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());

class ProtojsonError extends Error {
  name = 'ProtojsonError';
}

const fail = (path: string, why: string): never => {
  throw new ProtojsonError(`${path}: ${why}`);
};

function int64(x: unknown, path: string): string {
  if ((typeof x === 'number' && Number.isSafeInteger(x)) || (typeof x === 'string' && /^-?\d+$/.test(x))) {
    const n = BigInt(x);
    if (n >= -(2n ** 63n) && n < 2n ** 63n) {
      return n.toString();
    }
  }
  return fail(path, `${JSON.stringify(x)} isn't an int64`);
}

const SPECIAL_FLOATS = new Set(['NaN', 'Infinity', '-Infinity']);

function float(x: unknown, bits: 32 | 64, path: string): number | string {
  if (typeof x === 'string') {
    if (SPECIAL_FLOATS.has(x)) {
      return x;
    }
    // protojson also reads a number in a string
    const n = Number(x);
    return x.trim() !== '' && !Number.isNaN(n) ? float(n, bits, path) : fail(path, `${JSON.stringify(x)} isn't a number`);
  }
  if (typeof x !== 'number') {
    return fail(path, `${JSON.stringify(x)} isn't a number`);
  }
  const n = bits === 32 ? Math.fround(x) : x;
  return Number.isFinite(n) ? n : n > 0 ? 'Infinity' : '-Infinity';
}

const TIME = /^(\d{4})-(\d\d)-(\d\d)[Tt](\d\d):(\d\d):(\d\d)(?:\.(\d{1,9}))?([Zz]|[+-]\d\d:\d\d)$/;

/** An RFC 3339 time as protojson writes a Timestamp: in UTC, with 0, 3, 6 or 9 fractional digits. */
export function timestamp(x: unknown, path = '$'): string {
  const m = typeof x === 'string' ? TIME.exec(x) : null;
  if (!m) {
    return fail(path, `${JSON.stringify(x)} isn't an RFC 3339 time with a zone`);
  }
  const [year, month, day, hour, minute, second] = m.slice(1, 7).map(Number);
  const zone = m[8].toUpperCase();
  const offset = zone === 'Z' ? 0 : (zone[0] === '-' ? -1 : 1) * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(4, 6)));
  // setUTCFullYear, unlike Date.UTC, takes years before 100 as they are
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute - offset, second, 0);
  const nanos = (m[7] ?? '').padEnd(9, '0');
  const digits = nanos === '000000000' ? '' : nanos.endsWith('000000') ? nanos.slice(0, 3)
    : nanos.endsWith('000') ? nanos.slice(0, 6) : nanos;
  return `${date.toISOString().slice(0, 19)}${digits ? `.${digits}` : ''}Z`;
}

function bytes(x: unknown, path: string): string {
  if (typeof x !== 'string' || !/^[A-Za-z0-9+/_-]*={0,2}$/.test(x)) {
    return fail(path, `${JSON.stringify(x)} isn't base64`);
  }
  return Buffer.from(x, 'base64').toString('base64');
}

function enumName(x: unknown, name: string, path: string): string {
  const names = ENUMS[name];
  if (typeof x === 'number' && Object.hasOwn(names, x)) {
    return names[x];
  }
  if (typeof x === 'string' && Object.values(names).includes(x)) {
    return x;
  }
  return fail(path, `${JSON.stringify(x)} isn't a ${name}`);
}

/** The canonical form of one value of a field's type. */
function single(x: unknown, type: FieldType, path: string): unknown {
  if (typeof type === 'object') {
    if ('message' in type) {
      return canonicalMessage(x, type.message, path);
    }
    if ('enum' in type) {
      return enumName(x, type.enum, path);
    }
    if (!isObject(x)) {
      return fail(path, 'expected a map');
    }
    const entries = Object.entries(x).map(([key, value]): [string, unknown] =>
      [type.map === 'int64' ? int64(key, path) : key, single(value, type.value, `${path}[${JSON.stringify(key)}]`)]);
    return Object.fromEntries(entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  }
  switch (type) {
    case 'double':
      return float(x, 64, path);
    case 'float':
      return float(x, 32, path);
    case 'int64':
      return int64(x, path);
    case 'int32':
      return typeof x === 'number' && Number.isInteger(x) && Math.abs(x) < 2 ** 31 ? x : fail(path, `${JSON.stringify(x)} isn't an int32`);
    case 'string':
      return typeof x === 'string' ? x : fail(path, `${JSON.stringify(x)} isn't a string`);
    case 'bool':
      return typeof x === 'boolean' ? x : fail(path, `${JSON.stringify(x)} isn't a bool`);
    case 'bytes':
      return bytes(x, path);
    case 'Timestamp':
      return timestamp(x, path);
  }
}

// The defaults that a field outside a oneof drops, as canonical forms
function isDefault(x: unknown, type: FieldType): boolean {
  if (Array.isArray(x)) {
    return x.length === 0;
  }
  if (typeof type === 'object' && 'enum' in type) {
    return x === ENUMS[type.enum][0];
  }
  if (isObject(x)) {
    return Object.keys(x).length === 0;
  }
  return x === '' || x === '0' || x === false || Object.is(x, 0);
}

function canonicalMessage(x: unknown, name: string, path: string): Record<string, unknown> {
  if (!isObject(x)) {
    return fail(path, `expected a ${name} object`);
  }
  const fields = SCHEMA[name];
  const out: [string, unknown][] = [];
  let set: string | undefined;
  for (const [key, value] of Object.entries(x)) {
    const field = camel(key);
    const at = `${path}.${field}`;
    if (!Object.hasOwn(fields, field)) {
      fail(at, `${name} has no field ${field}`);
    }
    if (value === null) {
      continue;
    }
    const spec = fields[field];
    let canonical: unknown;
    if (spec.repeated) {
      if (!Array.isArray(value)) {
        fail(at, 'expected a list');
      }
      canonical = (value as unknown[]).map((item, i) => single(item, spec.type, `${at}[${i}]`));
    } else {
      canonical = single(value, spec.type, at);
    }
    if (spec.oneof) {
      if (set !== undefined) {
        fail(at, `${name} sets both ${set} and ${field}, which are in a oneof`);
      }
      set = field;
    } else if (isDefault(canonical, spec.type)) {
      continue;
    }
    out.push([field, canonical]);
  }
  return Object.fromEntries(out.sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** The canonical form of a wire_types.Value in protojson. Throws if it isn't one. */
export function canonicalValue(x: unknown): Record<string, unknown> {
  return canonicalMessage(x, 'Value', '$');
}

/** The canonical form of a type_system.DataType in protojson. Throws if it isn't one. */
export function canonicalDataType(x: unknown): Record<string, unknown> {
  return canonicalMessage(x, 'DataType', '$');
}
