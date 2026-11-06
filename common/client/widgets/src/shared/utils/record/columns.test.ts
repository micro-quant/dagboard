import { describe, expect, it } from 'vitest';

import { COLUMN_TYPES, columnFieldType } from './columns.ts';
import { FIELD_TYPES } from './field.ts';

describe("a record's columns", () => {
  it('has a column type for every field type', () => {
    expect(Object.keys(COLUMN_TYPES).sort()).toEqual([...FIELD_TYPES, 'file'].sort());
  });

  it('types a field by its column', () => {
    expect(columnFieldType({ name: 'x', type: 'int', values: [] })).toBe('int');
    expect(columnFieldType({ name: 'x', type: 'float', values: [] })).toBe('number');
    expect(columnFieldType({ name: 'x', type: 'bool', values: [] })).toBe('boolean');
    expect(columnFieldType({ name: 'x', type: 'bytes', values: [] })).toBe('file');
    expect(columnFieldType({ name: 'x', type: 'str', values: [] })).toBe('string');
  });

  it('holds dates in a timestamp column when each is a whole day in UTC', () => {
    const day = new Date('2025-01-02T00:00:00Z');
    expect(columnFieldType({ name: 'x', type: 'datetime', values: [] })).toBe('date');
    expect(columnFieldType({ name: 'x', type: 'datetime', values: [day, null] })).toBe('date');
    expect(
      columnFieldType({ name: 'x', type: 'date', values: [new Date('2025-01-02T00:00:00.001Z')] })
    ).toBe('datetime');
  });
});
