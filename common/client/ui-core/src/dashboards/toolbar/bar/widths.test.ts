// Whether the toolbar is compact, so that what comes after Share goes into ⋯.
import { describe, expect, it } from 'vitest';

import { COMPACT_WIDTH, isCompact } from './widths.ts';

describe("the toolbar's compact width", () => {
  it('follows its own width once measured', () => {
    expect(isCompact(COMPACT_WIDTH - 1, false)).toBe(true);
    expect(isCompact(COMPACT_WIDTH, true)).toBe(false);
  });

  it("follows the screen's until then", () => {
    expect(isCompact(0, true)).toBe(true);
    expect(isCompact(0, false)).toBe(false);
  });
});
