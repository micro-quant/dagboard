import type {
  Array_MaskJson,
  ArrayJson,
  DoubleArrayJson,
  FloatArrayJson,
} from '@microquant/contracts/shared/wire_types';

import { numberToTimestamp } from '../../date-utils.ts';

/**
 * A float array's items, as the decoder keeps them: protobuf JSON writes NaN and the infinities as the strings
 * 'NaN', 'Infinity' and '-Infinity', which float columns hold as they come.
 */
export const floatItems = (floats: FloatArrayJson | DoubleArrayJson) =>
  floats.items as number[] | undefined;

/**
 * An array's floats, from `doubles` or `floats`: both hold FLOAT, `doubles` with every digit of a 64-bit float and
 * `floats` rounded to 32 bits.
 */
export const floatsOf = (array: ArrayJson | undefined) =>
  array?.doubles ?? array?.floats;

/**
 * An array's items with null for each element its null mask marks. A masked slot holds a placeholder, and MISSING
 * reads as NULL (wire_types.proto).
 */
export function unmask<T>(array: ArrayJson, items: T[]): (T | null)[] {
  const masked = Object.keys(array.masked ?? {});
  if (masked.length === 0) {
    return items;
  }
  const out: (T | null)[] = [...items];
  for (const key of masked) {
    const i = Number(key);
    if (Number.isInteger(i) && i >= 0 && i < out.length) {
      out[i] = null;
    }
  }
  return out;
}

/**
 * An array's items and null mask, from values that may hold null: a null or undefined element keeps its slot, which
 * holds `placeholder`, so positions line up for readers that ignore the mask (wire_types.proto).
 */
export function maskNulls<T, U>(
  values: readonly (T | null | undefined)[],
  item: (value: T) => U,
  placeholder: U
): { items: U[]; masked: { [key: string]: Array_MaskJson } } {
  const masked: { [key: string]: Array_MaskJson } = {};
  const items = values.map((value, i) => {
    if (value === null || value === undefined) {
      masked[i] = 'NULL';
      return placeholder;
    }
    return item(value);
  });
  return { items, masked };
}

// A masked slot's placeholders: protojson writes a float's NaN as 'NaN', and an empty Timestamp as the epoch
export const NAN = 'NaN' as unknown as number;
export const EPOCH = numberToTimestamp(0);

/**
 * A float as protobuf JSON holds it: NaN, Infinity and -Infinity as the strings 'NaN', 'Infinity' and '-Infinity',
 * which protobuf-es refuses as numbers. A float read from the wire may already be one of those strings. An empty
 * text, as a cleared number field gives, is NaN, the empty float, rather than the 0 that Number('') makes of it.
 */
export function toWireFloat(value: unknown): number {
  const n = typeof value === 'string' && value.trim() === '' ? Number.NaN : Number(value);
  if (Number.isNaN(n)) {
    return NAN;
  }
  if (n === Infinity) {
    return 'Infinity' as unknown as number;
  }
  if (n === -Infinity) {
    return '-Infinity' as unknown as number;
  }
  return n;
}
