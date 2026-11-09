import { describe, expect, it } from 'vitest';
import { compareNumbers, textComparator } from './comparators.ts';

describe("the grid's number comparator", () => {
  it('puts missing cells first, then NaN, then the numbers in order', () => {
    const cells = [3, 'Infinity', null, 'NaN', -1, '-Infinity', 0];
    expect([...cells].sort(compareNumbers)).toEqual([
      null,
      'NaN',
      '-Infinity',
      -1,
      0,
      3,
      'Infinity',
    ]);
  });

  it('finds an undefined cell as missing as a null one', () => {
    expect(compareNumbers(undefined, null)).toBe(0);
    expect(compareNumbers(undefined, 'NaN')).toBeLessThan(0);
  });

  it('finds two equal numbers equal', () => {
    expect(compareNumbers(2, 2)).toBe(0);
    expect(compareNumbers('NaN', 'NaN')).toBe(0);
  });
});

describe("the grid's text comparator", () => {
  it('ignores case and accents, and puts missing cells first', () => {
    const compare = textComparator('en');
    expect(['Zoe', 'Banana', null, 'Émile', 'apple'].sort(compare)).toEqual([
      null,
      'apple',
      'Banana',
      'Émile',
      'Zoe',
    ]);
  });
});
