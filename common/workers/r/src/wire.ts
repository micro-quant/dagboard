// A wire_types.Value as the R bridge reads it (R/decode.R): columns of R vectors in webR's
// WebRDataJs form, which webR's evalR turns into R objects. R doesn't read protobuf, so this is the
// one place a value's protobuf is read for R, and decode.R makes what a brick receives from it by
// the type the brick declares.
//
// A missing element, one in its array's null mask, is NA. Floats go as the bytes of their doubles,
// since webR's channel turns -0 into 0, with the positions of the missing ones beside them. int64s
// are R integers when every one of a column's fits one, and their decimal strings otherwise, which
// decode.R reads as bit64's integer64. A time is its seconds, with its nanoseconds beside
// them, and bytes are raw vectors, with their type_refs beside them.

import type { Timestamp } from '@bufbuild/protobuf/wkt';
import type { Array as WireArray, Dimension, MultiIndex, MultiMap, Scalar, Value } from '@microquant/contracts/shared/wire_types';

/** webR's description of an R object, which its evalR turns into one. */
export type RData =
  | { type: 'null' }
  | { type: 'logical'; names: null; values: (boolean | null)[] }
  | { type: 'integer'; names: null; values: (number | null)[] }
  | { type: 'double'; names: null; values: (number | null)[] }
  | { type: 'character'; names: null; values: (string | null)[] }
  | { type: 'raw'; names: null; values: number[] }
  | { type: 'list'; names: string[] | null; values: RData[] };

const NULL: RData = { type: 'null' };
const chr = (values: (string | null)[]): RData => ({ type: 'character', names: null, values });
const dbl = (values: (number | null)[]): RData => ({ type: 'double', names: null, values });
const int = (values: (number | null)[]): RData => ({ type: 'integer', names: null, values });
const lgl = (values: (boolean | null)[]): RData => ({ type: 'logical', names: null, values });

/** A named R list. */
export function rList(fields: Record<string, RData>): RData {
  return { type: 'list', names: Object.keys(fields), values: Object.values(fields) };
}

/** An unnamed R list. */
const items = (values: RData[]): RData => ({ type: 'list', names: null, values });

/** A column of floats: their doubles' bytes, little-endian, and the positions, from 1, of the missing ones. */
function floats(values: (number | null)[]): RData {
  const view = new DataView(new ArrayBuffer(values.length * 8));
  values.forEach((v, i) => view.setFloat64(i * 8, v ?? Number.NaN, true));
  return rList({
    type: chr(['float']),
    values: { type: 'raw', names: null, values: [...new Uint8Array(view.buffer)] },
    missing: int(values.flatMap((v, i) => (v === null ? [i + 1] : []))),
  });
}

// R's integers are 32-bit, and NA is the smallest
const INT32_MIN = -(2 ** 31) + 1;
const INT32_MAX = 2 ** 31 - 1;

/** int64s, as protojson holds them, as R integers, or as their decimal strings when one doesn't fit. */
function int64s(values: (string | null)[]): RData {
  const numbers = values.map((v) => (v === null ? null : Number(v)));
  return numbers.every((n) => n === null || (n >= INT32_MIN && n <= INT32_MAX)) ? int(numbers) : chr(values);
}

/** Each element, or null where the mask marks it missing. MISSING reads as NULL (wire_types.proto). */
function masking<T>(values: T[], masked: { [key: string]: unknown }): (T | null)[] {
  const keys = Object.keys(masked);
  if (keys.length === 0) {
    return values;
  }
  const out: (T | null)[] = [...values];
  for (const key of keys) {
    const i = Number(key);
    if (i >= 0 && i < out.length) {
      out[i] = null;
    }
  }
  return out;
}

const seconds = (t: Timestamp | undefined): number => Number(t?.seconds ?? 0n);

/** An array's elements, as a column: list(type, values), with nanos for times and refs for bytes. */
function column(array: WireArray | undefined): RData {
  const masked = array?.masked ?? {};
  const union = array?.union;
  switch (union?.case) {
    case 'floats':
    case 'doubles':
      return floats(masking(union.value.items, masked));
    case 'ints':
      return rList({ type: chr(['int']), values: int64s(masking(union.value.items, masked)) });
    case 'strings':
      return rList({ type: chr(['string']), values: chr(masking(union.value.items, masked)) });
    case 'bools':
      return rList({ type: chr(['bool']), values: lgl(masking(union.value.items, masked)) });
    case 'timestamps': {
      const times = masking(union.value.items, masked);
      return rList({
        type: chr(['timestamp']),
        values: dbl(times.map((t) => (t === null ? null : seconds(t)))),
        nanos: int(times.map((t) => t?.nanos ?? 0)),
      });
    }
    case 'bytes': {
      const values = masking(union.value.items, masked);
      return rList({
        type: chr(['bytes']),
        values: items(values.map((b) => (b === null ? NULL : { type: 'raw', names: null, values: [...b.value] }))),
        refs: chr(values.map((b) => b?.typeRef ?? null)),
      });
    }
    default:
      return rList({ type: chr(['empty']) });
  }
}

/** A scalar, as a column of one. */
function scalar(s: Scalar): RData {
  const union = s.union;
  switch (union.case) {
    case 'float':
      return floats([union.value]);
    case 'int':
      return rList({ type: chr(['int']), values: int64s([union.value]) });
    case 'string':
      return rList({ type: chr(['string']), values: chr([union.value]) });
    case 'bool':
      return rList({ type: chr(['bool']), values: lgl([union.value]) });
    case 'timestamp':
      return rList({ type: chr(['timestamp']), values: dbl([seconds(union.value)]), nanos: int([union.value.nanos]) });
    case 'bytes':
      return rList({
        type: chr(['bytes']),
        values: items([{ type: 'raw', names: null, values: [...union.value.value] }]),
        refs: chr([union.value.typeRef]),
      });
    default:
      return rList({ type: chr(['empty']) });
  }
}

/** An index's levels: list(name, size, values), with no values for a range. */
function levels(index: MultiIndex | undefined): RData {
  return items((index?.dimensions ?? []).map((d: Dimension) => {
    const hasValues = d.values !== undefined && d.values.union.case !== undefined;
    return rList({
      name: chr([d.name]),
      size: int([d.size]),
      ...(hasValues ? { values: column(d.values) } : {}),
    });
  }));
}

/** A multimap's names, and its values as a column. */
function multimap(mm: MultiMap): RData {
  const union = mm.union;
  const named: { name: string }[] = union.case === undefined ? [] : union.value.items;
  const names = chr(named.map((item) => item.name));
  switch (union.case) {
    case 'floats':
      return rList({ kind: chr(['multimap']), names, values: floats(union.value.items.map((i) => i.value)) });
    case 'ints':
      return rList({ kind: chr(['multimap']), names, values: rList({ type: chr(['int']), values: int64s(union.value.items.map((i) => i.value)) }) });
    case 'strings':
      return rList({ kind: chr(['multimap']), names, values: rList({ type: chr(['string']), values: chr(union.value.items.map((i) => i.value)) }) });
    case 'bools':
      return rList({ kind: chr(['multimap']), names, values: rList({ type: chr(['bool']), values: lgl(union.value.items.map((i) => i.value)) }) });
    case 'timestamps':
      // A date with no value, as the client sends a map's row whose date is left empty, is NA,
      // rather than the unset Timestamp's 1970-01-01
      return rList({
        kind: chr(['multimap']),
        names,
        values: rList({
          type: chr(['timestamp']),
          values: dbl(union.value.items.map((i) => (i.value === undefined ? null : seconds(i.value)))),
          nanos: int(union.value.items.map((i) => i.value?.nanos ?? 0)),
        }),
      });
    case 'bytes':
      return rList({
        kind: chr(['multimap']),
        names,
        values: rList({
          type: chr(['bytes']),
          values: items(union.value.items.map((i) => ({ type: 'raw', names: null, values: [...(i.value?.value ?? [])] }))),
          refs: chr(union.value.items.map((i) => i.value?.typeRef ?? '')),
        }),
      });
    default:
      return rList({ kind: chr(['multimap']), names, values: rList({ type: chr(['empty']) }) });
  }
}

/** A value, as decode.R reads it. An unset value is none, as bridge-core reads it. */
export function toR(value: Value | undefined): RData {
  const union = value?.union;
  switch (union?.case) {
    case 'scalar':
      return rList({ kind: chr(['scalar']), values: scalar(union.value) });
    case 'series':
      return rList({ kind: chr(['series']), values: column(union.value.values), index: levels(union.value.index) });
    case 'dataframe':
      return rList({
        kind: chr(['dataframe']),
        rows: levels(union.value.rowsIndex),
        cols: levels(union.value.colsIndex),
        arrays: items(union.value.arrays.map(column)),
      });
    case 'multimap':
      return multimap(union.value);
    case 'error':
      return rList({ kind: chr(['error']), code: chr([union.value.code]), message: chr([union.value.message]) });
    default:
      return rList({ kind: chr(['none']) });
  }
}
