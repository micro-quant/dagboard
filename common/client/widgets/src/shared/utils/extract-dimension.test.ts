import { expect, test } from 'vitest';

import { extractDimension } from './extract-dimension.ts';

test('validate extractDimension (valid)', () => {
  // // no values
  expect(extractDimension([])).toStrictEqual([]);
  // // one value
  expect(extractDimension([1])).toStrictEqual([1]);
  // all unique
  expect(extractDimension([1, 2, 3, 4], false)).toStrictEqual([1, 2, 3, 4]);
  // all same
  expect(extractDimension([1, 1, 1, 1], false)).toStrictEqual([1]);
  // repeating subarray
  expect(extractDimension([1, 2, 1, 2], false)).toStrictEqual([1, 2]);
  // repeating subarray (more values)
  expect(extractDimension([1, 2, 3, 4, 5, 1, 2, 3, 4, 5], false)).toStrictEqual(
    [1, 2, 3, 4, 5]
  );
  // repeating elements
  expect(extractDimension([1, 1, 1, 2, 2, 2], false)).toStrictEqual([1, 2]);
  // repeating elements (more values)
  expect(
    extractDimension([1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5], false)
  ).toStrictEqual([1, 2, 3, 4, 5]);
  // repeating elements, and the whole array repeating
  expect(extractDimension([1, 1, 2, 2, 1, 1, 2, 2], false)).toStrictEqual([
    1, 2,
  ]);
  // all undefined
  expect(extractDimension([undefined, undefined], false)).toStrictEqual([
    undefined,
  ]);
});

test('validate extractDimension (invalid)', () => {
  // stops repeating
  expect(() => extractDimension([1, 2, 1], false)).toThrow(
    'The column is not a valid dimension'
  );
  // stops repeating (more values)
  expect(() => extractDimension([1, 2, 3, 1, 2, 3, 1, 2], false)).toThrow(
    'The column is not a valid dimension'
  );
  // no pattern
  expect(() => extractDimension([1, 2, 3, 5, 6, 5, 1, 2], false)).toThrow(
    'The column is not a valid dimension'
  );
  // a later copy of the whole array differs from the first
  expect(() => extractDimension([1, 2, 1, 3], false)).toThrow(
    'The column is not a valid dimension'
  );
  // a later copy of the repeated elements differs from the first
  expect(() => extractDimension([1, 1, 2, 2, 1, 1, 3, 3], false)).toThrow(
    'The column is not a valid dimension'
  );
  // a value repeats within the array
  expect(() => extractDimension([1, 2, 2, 1, 2, 2], false)).toThrow(
    'The column is not a valid dimension'
  );
});
