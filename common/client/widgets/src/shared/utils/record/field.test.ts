import { describe, expect, it } from 'vitest';

import { fieldLabel, isFile } from './field.ts';

describe("a record's field", () => {
  it('is labelled by its label, or its name', () => {
    expect(fieldLabel({ name: 'amount' })).toBe('amount');
    expect(fieldLabel({ name: 'amount', label: 'Amount' })).toBe('Amount');
    expect(fieldLabel({ name: 'amount', label: '' })).toBe('');
  });

  it('holds a file as its media type and its data as text', () => {
    expect(isFile({ typeRef: 'image/png', value: 'iVBORw==' })).toBe(true);
    expect(isFile({ typeRef: 'image/png', value: '' })).toBe(true);
    for (const value of [null, 'x', 3, ['x'], new Date(0), { value: 1 }, {}]) {
      expect(isFile(value), JSON.stringify(value)).toBe(false);
    }
  });
});
