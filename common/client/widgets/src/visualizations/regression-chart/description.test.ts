import de from '@microquant/model/core/i18n/catalogs/de.json';
import { addLanguage, chooseLocale, ENGLISH } from '@microquant/model/core/i18n/locale';
import { afterEach, describe, expect, test } from 'vitest';

import { describeRegression } from './description.ts';

addLanguage('de', async () => ({ catalog: de }));

describe('describeRegression', () => {
  afterEach(() => chooseLocale(ENGLISH));

  test("says Y against X, the points' ranges and where the line runs, by its least and greatest X", () => {
    expect(
      describeRegression([
        {
          x: 'SPY',
          y: 'AAPL',
          points: [
            [0.123456789, 2.786413974019782],
            [-1, -2.5],
            [0.5, NaN],
          ],
          fit: [
            [0.5, 0.6],
            [-1, -1.2345678],
            [2, 2.4],
          ],
        },
      ])
    ).toBe(
      'Regression chart of AAPL against SPY. 2 points, SPY from -1 to 0.123457, AAPL from -2.5 to 2.78641.' +
        ' The regression line runs from -1.23457 at -1 to 2.4 at 2.'
    );
  });

  test('names each of several series of X, and leaves out the line without an estimate', () => {
    expect(
      describeRegression([
        { x: 'group A', y: 'rhr', points: [[1, 50]], fit: [] },
        { x: 'group B', y: 'rhr', points: [], fit: [] },
        { x: 'group C', y: 'rhr', points: [[2, 60], [3, 70]], fit: [] },
      ])
    ).toBe(
      'Regression chart of rhr against 2 series: group A, group C.' +
        ' 1 point, group A from 1 to 1, rhr from 50 to 50. 2 points, group C from 2 to 3, rhr from 60 to 70.'
    );
  });

  test('says when it has no points', () => {
    expect(describeRegression([])).toBe('Regression chart with no data.');
    expect(describeRegression([{ x: 'x', y: 'y', points: [[NaN, 1]], fit: [] }])).toBe('Regression chart with no data.');
  });

  test('is in the chosen language and number format', async () => {
    await chooseLocale({ language: 'de', formats: null, timeZone: 'UTC' });
    expect(describeRegression([{ x: 'x', y: 'y', points: [[1.5, 1234.5]], fit: [[1.5, 1000]] }])).toBe(
      'Regressionsdiagramm von y gegen x. 1 Punkt, x von 1,5 bis 1,5, y von 1.234,5 bis 1.234,5.' +
        ' Die Regressionsgerade verläuft von 1.000 bei 1,5 bis 1.000 bei 1,5.'
    );
  });
});
