import { fromJson, type JsonValue } from '@bufbuild/protobuf';
import { ValueSchema } from '@microquant/contracts/shared/wire_types';
import { describe, expect, it } from 'vitest';
import { type RData, rList, toR } from '../src/wire.ts';

const value = (json: JsonValue) => toR(fromJson(ValueSchema, json));

const chr = (...values: (string | null)[]): RData => ({ type: 'character', names: null, values });
const int = (...values: (number | null)[]): RData => ({ type: 'integer', names: null, values });

/** The bytes of these doubles, little-endian, as wire.ts sends floats. */
const doubles = (...values: number[]): RData => {
  const view = new DataView(new ArrayBuffer(values.length * 8));
  values.forEach((v, i) => view.setFloat64(i * 8, v, true));
  return { type: 'raw', names: null, values: [...new Uint8Array(view.buffer)] };
};

describe('toR', () => {
  it('gives an unset value as none', () => {
    expect(toR(undefined)).toEqual(rList({ kind: chr('none') }));
    expect(value({ none: {} })).toEqual(rList({ kind: chr('none') }));
  });

  it('gives floats as their bytes, so that -0 and NaN arrive, with the missing ones beside them', () => {
    expect(value({ series: { values: { doubles: { items: [1.5, '-0', 'NaN', 0] }, masked: { 3: 'NULL' } } } })).toEqual(rList({
      kind: chr('series'),
      values: rList({ type: chr('float'), values: doubles(1.5, -0, Number.NaN, Number.NaN), missing: int(4) }),
      index: { type: 'list', names: null, values: [] },
    }));
  });

  it('gives int64s as integers, or as their decimal strings when one is outside R\'s integers', () => {
    expect(value({ scalar: { int: '7' } })).toEqual(rList({ kind: chr('scalar'), values: rList({ type: chr('int'), values: int(7) }) }));
    // R's NA is its smallest integer
    expect(value({ scalar: { int: '-2147483648' } })).toEqual(rList({
      kind: chr('scalar'),
      values: rList({ type: chr('int'), values: chr('-2147483648') }),
    }));
    expect(value({ series: { values: { ints: { items: ['1', '9223372036854775807'] }, masked: { 0: 'NULL' } } } })).toEqual(rList({
      kind: chr('series'),
      values: rList({ type: chr('int'), values: chr(null, '9223372036854775807') }),
      index: { type: 'list', names: null, values: [] },
    }));
  });

  it('marks masked elements, MISSING too, as NA', () => {
    expect(value({ series: { values: { strings: { items: ['a', ''] }, masked: { 1: 'MISSING' } } } })).toEqual(rList({
      kind: chr('series'),
      values: rList({ type: chr('string'), values: chr('a', null) }),
      index: { type: 'list', names: null, values: [] },
    }));
  });

  it('gives a time as its seconds and nanoseconds, and bytes as raw with their type_ref', () => {
    expect(value({ scalar: { timestamp: '1969-12-31T23:59:58.5Z' } })).toEqual(rList({
      kind: chr('scalar'),
      values: rList({ type: chr('timestamp'), values: { type: 'double', names: null, values: [-2] }, nanos: int(500_000_000) }),
    }));
    expect(value({ scalar: { bytes: { typeRef: 'text/plain', value: 'aGk=' } } })).toEqual(rList({
      kind: chr('scalar'),
      values: rList({
        type: chr('bytes'),
        values: { type: 'list', names: null, values: [{ type: 'raw', names: null, values: [104, 105] }] },
        refs: chr('text/plain'),
      }),
    }));
  });

  it("gives an index's levels, a range without values", () => {
    const series = value({
      series: {
        index: { dimensions: [{ size: 2 }, { name: 'k', size: 1, values: { strings: { items: ['a'] } } }] },
        values: { bools: { items: [true, false] } },
      },
    }) as { values: RData[] };
    expect(series.values[2]).toEqual({
      type: 'list',
      names: null,
      values: [
        rList({ name: chr(''), size: int(2) }),
        rList({ name: chr('k'), size: int(1), values: rList({ type: chr('string'), values: chr('a') }) }),
      ],
    });
  });

  it("gives a dataframe's indexes and arrays", () => {
    expect(value({
      dataframe: {
        rowsIndex: { dimensions: [{ size: 1 }] },
        colsIndex: { dimensions: [{ size: 1, values: { strings: { items: ['x'] } } }] },
        arrays: [{ ints: { items: ['3'] } }],
      },
    })).toEqual(rList({
      kind: chr('dataframe'),
      rows: { type: 'list', names: null, values: [rList({ name: chr(''), size: int(1) })] },
      cols: {
        type: 'list',
        names: null,
        values: [rList({ name: chr(''), size: int(1), values: rList({ type: chr('string'), values: chr('x') }) })],
      },
      arrays: { type: 'list', names: null, values: [rList({ type: chr('int'), values: int(3) })] },
    }));
  });

  it("gives a multimap's names and its values as a column", () => {
    expect(value({ multimap: { floats: { items: [{ name: 'a', value: 1.5 }, { name: 'a', value: 2 }] } } })).toEqual(rList({
      kind: chr('multimap'),
      names: chr('a', 'a'),
      values: rList({ type: chr('float'), values: doubles(1.5, 2), missing: int() }),
    }));
  });

  it("gives a multimap's date with no value, as the client sends one left empty, as missing, and 1970 as itself", () => {
    expect(value({ multimap: { timestamps: { items: [{ name: 'a', value: '2024-01-02T00:00:00Z' }, { name: 'b' }, { name: 'c', value: '1970-01-01T00:00:00Z' }] } } })).toEqual(rList({
      kind: chr('multimap'),
      names: chr('a', 'b', 'c'),
      values: rList({ type: chr('timestamp'), values: { type: 'double', names: null, values: [1704153600, null, 0] }, nanos: int(0, 0, 0) }),
    }));
  });

  it('gives an error value its code and message', () => {
    expect(value({ error: { code: '2', message: 'boom' } })).toEqual(rList({ kind: chr('error'), code: chr('2'), message: chr('boom') }));
  });
});
