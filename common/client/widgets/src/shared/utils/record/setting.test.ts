import { describe, expect, it } from 'vitest';

import { schemaField } from './setting.ts';

describe("a JSON Schema property's field", () => {
  it('takes its type from the type, then the enum, then the format', () => {
    const typeOf = (property: Record<string, unknown>) =>
      schemaField('x', property, false).type;
    expect(typeOf({ type: 'array', enum: ['a'] })).toBe('multiselect');
    expect(typeOf({ type: 'integer', enum: [1, 2] })).toBe('select');
    expect(typeOf({ type: 'integer' })).toBe('int');
    expect(typeOf({ type: 'number' })).toBe('number');
    expect(typeOf({ type: 'boolean' })).toBe('boolean');
    expect(typeOf({ type: 'string', format: 'date' })).toBe('date');
    expect(typeOf({ type: 'string', format: 'date-time' })).toBe('datetime');
    expect(typeOf({ type: 'string', format: 'email' })).toBe('string');
    expect(typeOf({})).toBe('string');
  });

  it("takes its choices as text, and its limits from the first keyword that's a number", () => {
    expect(
      schemaField('x', { enum: [1, true], minimum: '1', minLength: 2, maxItems: 4 }, true)
    ).toEqual({ name: 'x', type: 'select', required: true, options: ['1', 'true'], min: 2, max: 4 });
  });

  it('leaves out a title, a pattern or a description that is not text', () => {
    expect(schemaField('x', { title: 1, pattern: null, description: [] }, false)).toEqual({
      name: 'x',
      type: 'string',
    });
  });
});
