import { describe, expect, it } from 'vitest';
import { priceDecimals, priceFormatOf } from './price-format.ts';

describe("the Stock Chart's prices", () => {
  it('shows two decimals, or more to give the greatest price five significant digits', () => {
    expect(priceDecimals([])).toBe(2);
    expect(priceDecimals([182.5, Number.NaN])).toBe(2);
    expect(priceDecimals([1.0877])).toBe(4);
    expect(priceDecimals([1e-20])).toBe(10);
  });

  it('steps the scale by its last decimal', () => {
    expect(priceFormatOf([0.5]).minMove).toBeCloseTo(0.00001, 12);
    expect(priceFormatOf([182.5]).minMove).toBeCloseTo(0.01, 12);
  });
});
