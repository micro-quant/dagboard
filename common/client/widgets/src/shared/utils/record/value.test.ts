import { describe, expect, it } from 'vitest';

import type { Field, FieldType } from './field.ts';
import { emptyRecord, fieldValue, isEmpty } from './value.ts';

const field = (type: FieldType): Field => ({ name: 'x', type });

describe("a field's value", () => {
  it('is empty when missing, and a multiselect has no choices', () => {
    expect(fieldValue(field('string'), undefined)).toBeNull();
    expect(fieldValue(field('boolean'), null)).toBeNull();
    expect(fieldValue(field('multiselect'), null)).toEqual([]);
  });

  it('reads a number from text, and no number from a yes or no or an empty text', () => {
    expect(fieldValue(field('number'), ' 1e3 ')).toBe(1000);
    expect(fieldValue(field('int'), '')).toBeNull();
    expect(fieldValue(field('int'), true)).toBeNull();
    expect(fieldValue(field('number'), 'abc')).toBeNull();
  });

  it('reads a yes or no, a date and a list of choices from text', () => {
    expect(fieldValue(field('boolean'), 'YES')).toBe(true);
    expect(fieldValue(field('boolean'), 'no')).toBe(false);
    expect(fieldValue(field('boolean'), 0)).toBe(false);
    expect(fieldValue(field('date'), 0)).toEqual(new Date(0));
    expect(fieldValue(field('datetime'), 'not a date')).toBeNull();
    expect(fieldValue(field('multiselect'), '["a", 1]')).toEqual(['a', '1']);
    expect(fieldValue(field('multiselect'), ' a , b ')).toEqual(['a', 'b']);
    expect(fieldValue(field('multiselect'), '  ')).toEqual([]);
  });

  it('keeps a file, and a date as text in its ISO form', () => {
    expect(fieldValue(field('file'), 'x')).toBeNull();
    expect(fieldValue(field('string'), new Date(0))).toBe('1970-01-01T00:00:00.000Z');
  });

  it('is empty with no text, number, date, choice or file data', () => {
    for (const value of [null, undefined, ' ', NaN, [], { typeRef: '', value: '' }]) {
      expect(isEmpty(value), String(value)).toBe(true);
    }
    for (const value of [false, 0, 'a', ['a'], new Date(0)]) {
      expect(isEmpty(value), String(value)).toBe(false);
    }
  });

  it("is false for a yes or no, in a record of each field's empty value", () => {
    expect(
      emptyRecord([field('boolean'), { name: 'y', type: 'multiselect' }, { name: 'z', type: 'date' }])
    ).toEqual({ x: false, y: [], z: null });
  });
});
