import { describe, expect, test } from 'vitest';

import { fromWireTypesNamedValue } from './wire-types-named-value-converter.ts';

const INT = { scalar: 'INT' as const };

describe('reading a named value', () => {
  test('keeps its name', () => {
    expect(
      fromWireTypesNamedValue(
        { name: 'x', value: { scalar: { int: '42' } } },
        INT
      )
    ).toEqual(expect.objectContaining({ name: 'x', value: 42 }));
  });

  test('names one whose JSON leaves the name out "", as protobuf leaves an empty name out', () => {
    expect(
      fromWireTypesNamedValue({ value: { scalar: { int: '42' } } }, INT)
    ).toEqual(expect.objectContaining({ name: '', value: 42 }));
  });
});
