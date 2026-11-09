import de from '@microquant/model/core/i18n/catalogs/de.json';
import { addLanguage, chooseLocale, ENGLISH } from '@microquant/model/core/i18n/locale';
import { afterEach, describe, expect, test } from 'vitest';

import { describeBoxPlot } from './description.ts';

addLanguage('de', async () => ({ catalog: de }));

describe('describeBoxPlot', () => {
  afterEach(() => chooseLocale(ENGLISH));

  test("names each box's five numbers, and lists a few outliers or gives the range of many", () => {
    const many = [1, 2, 3, 4, 5, 6].map((value): [number, number] => [1, value * 10]);
    expect(
      describeBoxPlot(
        ['AAPL', 'MSFT'],
        [
          [1.23456789, 2.5, 3, 4, 5.5],
          [0, 1, 2, 3, 4],
        ],
        [[0, 9.87654321], ...many]
      )
    ).toBe(
      'Box plot with 2 boxes.' +
        ' AAPL: low 1.23457, lower quartile 2.5, median 3, upper quartile 4, high 5.5. 1 outlier: 9.87654.' +
        ' MSFT: low 0, lower quartile 1, median 2, upper quartile 3, high 4. 6 outliers, from 10 to 60.'
    );
  });

  test('says a box without its five numbers has no values, and counts the boxes past the tenth', () => {
    const names = Array.from({ length: 12 }, (_, i) => `B${i + 1}`);
    const description = describeBoxPlot(names, [[1, 2]], []);
    expect(description).toMatch(/^Box plot with 12 boxes\. B1: no values\. B2: no values\./);
    expect(description).toMatch(/B10: no values\. And 2 more boxes\.$/);
    expect(description).not.toMatch(/B11/);
  });

  test('says when it has no boxes', () => {
    expect(describeBoxPlot([], [], [])).toBe('Box plot with no data.');
  });

  test('is in the chosen language and number format', async () => {
    await chooseLocale({ language: 'de', formats: null, timeZone: 'UTC' });
    expect(describeBoxPlot(['A'], [[1.5, 2, 3, 4, 1234.5]], [[0, 2.5]])).toBe(
      'Boxplot mit 1 Box. A: Minimum 1,5, unteres Quartil 2, Median 3, oberes Quartil 4, Maximum 1.234,5. 1 Ausreißer: 2,5.'
    );
  });
});
