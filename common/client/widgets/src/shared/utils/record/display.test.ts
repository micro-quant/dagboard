import { describe, expect, it } from 'vitest';

import { formatFieldValue } from './display.ts';

describe("a field's value on the card", () => {
  it('shows an empty value as a dash, whatever its type', () => {
    expect(formatFieldValue({ name: 'x', type: 'boolean' }, null)).toBe('—');
    expect(formatFieldValue({ name: 'x', type: 'string' }, '  ')).toBe('—');
    expect(formatFieldValue({ name: 'x', type: 'multiselect' }, [])).toBe('—');
  });

  it('shows a text as it is, and an int in its format', () => {
    expect(formatFieldValue({ name: 'x', type: 'select' }, 'Sell')).toBe('Sell');
    expect(formatFieldValue({ name: 'x', type: 'int', format: '0.0' }, 3)).toBe('3.0');
  });
});
