// A slot's type read from a saved dagboard, written in full by the app or in compact protojson,
// without the fields at their defaults, by the assistant's save_dagboard
import { describe, expect, test } from 'vitest';
import { fromDataType, toDataType } from './data-type-converter.ts';

describe('fromDataType', () => {
  test('reads a series, a list and a map the app writes', () => {
    expect(fromDataType({ series: { values: 'FLOAT', container: 'SERIES', index: [] } })).toEqual({ type: 'float', container: 'series' });
    expect(fromDataType({ series: { values: 'INT', container: 'LIST' } })).toEqual({ type: 'int', container: 'array' });
    expect(fromDataType({ multimap: { values: 'STRING', container: 'MULTIMAP' } })).toEqual({ type: 'str', container: 'multimap' });
  });

  test("reads an ndarray, as numpy's arrays and R's matrices are typed, as an array", () => {
    expect(fromDataType({ series: { values: 'FLOAT', container: 'NDARRAY' } })).toEqual({ type: 'float', container: 'array' });
    expect(fromDataType({ series: { values: 'INT', container: 'NDARRAY', index: [] } })).toEqual({ type: 'int', container: 'array' });
  });

  test('reads the defaults compact protojson leaves out', () => {
    expect(fromDataType({ series: {} })).toEqual({ type: 'unknown', container: 'series' });
    expect(fromDataType({ series: { values: 'FLOAT' } })).toEqual({ type: 'float', container: 'series' });
    expect(fromDataType({ series: { container: 'LIST' } })).toEqual({ type: 'unknown', container: 'array' });
    expect(fromDataType({ multimap: {} })).toEqual({ type: 'unknown', container: 'scalarmap' });
  });

  test('reads back what toDataType writes', () => {
    for (const container of ['series', 'array', 'multimap', 'scalarmap'] as const) {
      expect(fromDataType(toDataType({ name: 'x', type: 'float', container }))).toEqual({ type: 'float', container });
    }
  });

  test('reads every scalar type a brick may declare, the times as a datetime and a URL as a string', () => {
    for (const scalar of ['TIMESTAMP', 'DATETIME', 'DATETIME64', 'EPOCH', 'ISO8601'] as const) {
      expect(fromDataType({ scalar })).toEqual({ type: 'datetime', container: 'scalar' });
      expect(fromDataType({ series: { values: scalar, container: 'LIST' } })).toEqual({ type: 'datetime', container: 'array' });
    }
    expect(fromDataType({ scalar: 'URL' })).toEqual({ type: 'str', container: 'scalar' });
    expect(fromDataType({ multimap: { values: 'URL' } })).toEqual({ type: 'str', container: 'scalarmap' });
  });

  test('reads a slot with no data type, as an R input whose tag names none, as of unknown type', () => {
    expect(fromDataType(undefined)).toEqual({ type: 'unknown', container: 'scalar' });
    expect(fromDataType(null)).toEqual(fromDataType({ scalar: 'UNKNOWN' }));
  });
});
