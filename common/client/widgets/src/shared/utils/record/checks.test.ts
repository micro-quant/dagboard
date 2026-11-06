import { describe, expect, it } from 'vitest';

import { compilePattern, fieldError } from './checks.ts';

describe("a field's pattern", () => {
  it('compiles with the u flag, or without flags when it needs them off', () => {
    expect(compilePattern('^\\p{Lu}')?.flags).toBe('u');
    expect(compilePattern('^\\d{3}\\-\\d{4}$')?.flags).toBe('');
    expect(compilePattern('(')).toBeNull();
  });

  it('is checked only on a text', () => {
    expect(fieldError({ name: 'x', type: 'number', pattern: '^a' }, 3)).toBeUndefined();
    expect(fieldError({ name: 'x', type: 'select', pattern: '^a' }, 'b')).toBe('Must match ^a');
  });

  it('counts the fewest choices and the least number', () => {
    expect(fieldError({ name: 'x', type: 'multiselect', min: 2 }, ['a'])).toBe('Choose at least 2');
    expect(fieldError({ name: 'x', type: 'int', max: 2 }, 3)).toBe('Must be at most 2');
    expect(fieldError({ name: 'x', type: 'date', min: 2 }, new Date(0))).toBeUndefined();
  });
});
