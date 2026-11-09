import de from '@microquant/model/core/i18n/catalogs/de.json';
import { addLanguage, chooseLocale, ENGLISH } from '@microquant/model/core/i18n/locale';
import { afterEach, describe, expect, test } from 'vitest';

import { describeHistogram, describeSingleHistogram } from './histogram-description.ts';

addLanguage('de', async () => ({ catalog: de }));

const _ = null;

describe('describeHistogram', () => {
  afterEach(() => chooseLocale(ENGLISH));

  test("says each series' values, its bins by their labels, and its fullest bin, the first of a tie", () => {
    expect(
      describeHistogram([
        { name: 'AAPL', labels: ['-1.0', '0.0', '1.0'], counts: [2, 5, 5] },
        { name: 'MSFT', labels: ['2.0', '3.0', '4.0'], counts: [1, 0, 0] },
      ])
    ).toBe(
      'Histogram with 2 series: AAPL, MSFT.' +
        ' AAPL: 12 values in 3 bins, at -1.0 to 1.0; the fullest, at 0.0, has 5 values.' +
        ' MSFT: 1 value in 3 bins, at 2.0 to 4.0; the fullest, at 2.0, has 1 value.'
    );
  });

  test('leaves out a series with no values, and says when none has any', () => {
    expect(
      describeHistogram([
        { name: 'A', labels: [''], counts: [0] },
        { name: 'B', labels: ['1'], counts: [3] },
      ])
    ).toBe('Histogram with 1 series: B. B: 3 values in 1 bin, at 1 to 1; the fullest, at 1, has 3 values.');
    expect(describeHistogram([])).toBe('Histogram with no data.');
    expect(describeHistogram([{ name: 'A', labels: [''], counts: [0] }])).toBe('Histogram with no data.');
  });

  test('is in the chosen language, with its counts in the chosen number format', async () => {
    await chooseLocale({ language: 'de', formats: null, timeZone: 'UTC' });
    expect(describeHistogram([{ name: 'A', labels: ['0', '1'], counts: [1500, 2] }])).toBe(
      'Histogramm mit 1 Reihe: A. A: 1.502 Werte in 2 Klassen, bei 0 bis 1; die vollste, bei 0, hat 1.500 Werte.'
    );
  });
});

describe('describeSingleHistogram', () => {
  afterEach(() => chooseLocale(ENGLISH));

  const labels = ['1', '2', '3', '4', '5'];

  test('says all its values, then the values in each tail, in one bin or several', () => {
    expect(
      describeSingleHistogram(labels, [
        { name: 'Tail Min', counts: [1, _, _, _, _], tail: true },
        { name: 'Values', counts: [_, 4, 0, 2, _], tail: false },
        { name: 'Tail Max', counts: [_, _, _, _, 3], tail: true },
      ])
    ).toBe(
      'Histogram of 10 values in 5 bins, at 1 to 5; the fullest, at 2, has 4 values.' +
        ' Tail Min: 1 value, in the bin at 1. Tail Max: 3 values, in the bin at 5.'
    );
    expect(
      describeSingleHistogram(labels, [
        { name: 'Values', counts: [1, 1, 1, _, _], tail: false },
        { name: 'Tail Max', counts: [_, _, _, 1, 1], tail: true },
      ])
    ).toBe(
      'Histogram of 5 values in 5 bins, at 1 to 5; the fullest, at 1, has 1 value.' +
        ' Tail Max: 2 values, in the bins at 4 to 5.'
    );
  });

  test('says when it has no values', () => {
    expect(describeSingleHistogram([], [])).toBe('Histogram with no data.');
  });
});
