// The dagboard's name field in the toolbar's breadcrumb: the key that saves it and its width.
import { describe, expect, it } from 'vitest';

import { isSaveKey, nameWidth } from './name-field.ts';

const KEY = { ctrlKey: false, metaKey: false, altKey: false, key: 's', code: 'KeyS' };

describe("the dagboard's name field", () => {
  it('saves on Ctrl or ⌘ with S, without Alt', () => {
    expect(isSaveKey({ ...KEY, ctrlKey: true })).toBe(true);
    expect(isSaveKey({ ...KEY, metaKey: true })).toBe(true);
    expect(isSaveKey(KEY)).toBe(false);
    expect(isSaveKey({ ...KEY, ctrlKey: true, altKey: true })).toBe(false);
    expect(isSaveKey({ ...KEY, ctrlKey: true, key: 'a', code: 'KeyA' })).toBe(false);
  });

  it("takes S by its place on a layout that types no Latin letter", () => {
    expect(isSaveKey({ ...KEY, ctrlKey: true, key: 'ы', code: 'KeyS' })).toBe(true);
  });

  it('is as wide as the name typed, or the name, from 12 to 40 characters', () => {
    expect(nameWidth('A dagboard', 'Other')).toBe('14ch');
    expect(nameWidth('', 'A dagboard')).toBe('14ch');
    expect(nameWidth('', 'A')).toBe('12ch');
    expect(nameWidth('x'.repeat(50), '')).toBe('40ch');
  });
});
