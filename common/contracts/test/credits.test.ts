import { describe, expect, it } from 'vitest';
import { microcredits, TOKEN_KINDS } from '../src/credits.ts';

describe('microcredits', () => {
  it("charges each kind's tokens at its rate, in millionths of a credit", () => {
    const rates = { input: 195, cache_read: 10, cache_write: 244, output: 975 };
    expect(microcredits(rates, { input: 1_000, cache_read: 20_000, output: 500 })).toBe(195_000 + 200_000 + 487_500);
    expect(microcredits(rates, {})).toBe(0);
  });

  it('knows the four kinds of token', () => {
    expect(TOKEN_KINDS).toEqual(['input', 'cache_read', 'cache_write', 'output']);
  });
});
