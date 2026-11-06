import { describe, expect, it } from 'vitest';
import { DOT_COLORS, dotColor } from './dot.ts';

describe('dotColor', () => {
  it('gives the first colour to an empty name', () => {
    expect(dotColor('')).toBe(DOT_COLORS[0]);
  });

  it('picks the colour from a hash of the name', () => {
    // 'a' is 97, which leaves 1; 'ab' is 97 × 31 + 98 = 3105, which leaves 0
    expect(dotColor('a')).toBe(DOT_COLORS[1]);
    expect(dotColor('ab')).toBe(DOT_COLORS[0]);
  });

  it('gives a name the same colour each time, one of the dots\' colours', () => {
    const name = 'Revenue by region, quarterly';
    expect(dotColor(name)).toBe(dotColor(name));
    expect(DOT_COLORS).toContain(dotColor(name));
  });

  it('keeps the hash unsigned for a long name', () => {
    expect(DOT_COLORS).toContain(dotColor('x'.repeat(500)));
  });
});
