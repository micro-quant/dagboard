import de from '@microquant/model/core/i18n/catalogs/de.json';
import { addLanguage, chooseLocale, ENGLISH } from '@microquant/model/core/i18n/locale';
import { afterEach, describe, expect, test } from 'vitest';

import { describeHeatmap, describeTimeSeries, describeTree } from './chart-description.ts';

addLanguage('de', async () => ({ catalog: de }));

describe('describeTimeSeries', () => {
  afterEach(() => chooseLocale(ENGLISH));

  test("says the chart's kind, its series, the range of time of their data, and each one's values", async () => {
    await chooseLocale({ ...ENGLISH, formats: 'en-US', timeZone: 'UTC' });
    const series = [
      {
        name: 'AAPL',
        data: [
          [2000, 1250.5],
          [1000, 2],
        ],
      },
      { name: 'MSFT', data: [[3000, 3]] },
    ];
    expect(describeTimeSeries('bar', series)).toBe(
      'Bar chart with 2 series: AAPL, MSFT. Data ranges from 1/1/1970, 12:00:01 AM to 1/1/1970, 12:00:03 AM.' +
        ' AAPL: 2 values, from 2 to 1,250.5, the last 2.' +
        ' MSFT: 1 value, from 3 to 3, the last 3.'
    );
    expect(describeTimeSeries('bar', [])).toBe('Bar chart with no data.');
    expect(describeTimeSeries('scatter', [{ name: 'A', data: [[1000, NaN]] }])).toBe(
      'Scatter chart with 1 series: A. Data ranges from 1/1/1970, 12:00:01 AM to 1/1/1970, 12:00:01 AM. A: no values.'
    );
  });

  test('writes a chart of days as days, in any time zone', async () => {
    await chooseLocale({ ...ENGLISH, formats: 'en-US', timeZone: 'America/New_York' });
    const series = [
      {
        name: 'Close',
        data: [
          [Date.UTC(2026, 0, 1), 1],
          [Date.UTC(2026, 0, 2), 2],
        ],
      },
    ];
    expect(describeTimeSeries('line', series)).toBe(
      'Line chart with 1 line: Close. Data ranges from 1/1/2026 to 1/2/2026. Close: 2 values, from 1 to 2, the last 2.'
    );
  });

  test('is in the chosen language, with its times in the chosen time zone', async () => {
    await chooseLocale({ language: 'de', formats: null, timeZone: 'Asia/Tokyo' });
    const series = [
      {
        name: 'Preis',
        data: [
          [Date.UTC(2025, 9, 3, 20), 1234.5],
          [Date.UTC(2025, 9, 4, 20), 2.5],
        ],
      },
    ];
    expect(describeTimeSeries('bar', series)).toBe(
      'Balkendiagramm mit 1 Reihe: Preis. Die Daten reichen von 4.10.2025, 05:00:00 bis 5.10.2025, 05:00:00.' +
        ' Preis: 2 Werte, von 2,5 bis 1.234,5, der letzte 2,5.'
    );
    expect(describeTimeSeries('fan', [])).toBe('Fächerdiagramm ohne Daten.');
  });
});

describe('describeHeatmap', () => {
  afterEach(() => chooseLocale(ENGLISH));

  test('says its rows and columns, the range of its values in the number format, and its blank cells', async () => {
    await chooseLocale({ ...ENGLISH, formats: 'en-US' });
    expect(
      describeHeatmap({
        rows: ['1958', '1959', '1960'],
        columns: ['Jan', 'Feb'],
        values: [undefined, 315.58, 316.43, 1234.5, 316.89, undefined],
      })
    ).toBe(
      'Heatmap with 3 rows, from 1958 to 1960, and 2 columns, from Jan to Feb.' +
        ' Its values range from 315.58 to 1,234.5. 2 cells have no value.'
    );
    expect(describeHeatmap({ rows: ['A'], columns: ['x'], values: [undefined] })).toBe(
      'Heatmap with 1 row, from A to A, and 1 column, from x to x. It has no values.'
    );
    expect(describeHeatmap({ rows: [], columns: [], values: [] })).toBe('Heatmap with no data.');
  });

  test('is in the chosen language', async () => {
    await chooseLocale({ language: 'de', formats: null, timeZone: 'UTC' });
    expect(describeHeatmap({ rows: ['2024', '2025'], columns: ['EUR'], values: [1.5, undefined] })).toBe(
      'Heatmap mit 2 Zeilen, von 2024 bis 2025, und 1 Spalte, von EUR bis EUR. Ihre Werte reichen von 1,5 bis 1,5. 1 Zelle hat keinen Wert.'
    );
  });
});

describe('describeTree', () => {
  afterEach(() => chooseLocale(ENGLISH));

  type Node = { node: { name: string; value?: number }; children: Node[] };
  const node = (name: string, value?: number, children: Node[] = []): Node => ({
    node: { name, ...(value !== undefined && { value }) },
    children,
  });

  test('says its items and levels, and its top items with their values in the number format', async () => {
    await chooseLocale({ ...ENGLISH, formats: 'en-US' });
    const tree = [
      node('', 395028.48, [
        node('Smith', 152063.52, [node('Equities', 74441.92), node('TechGrowth', 77621.6)]),
        node('Johnson', undefined, [node('Value', 71636.31999999999), node('Momentum', 2805.6)]),
      ]),
    ];
    expect(describeTree('sunburst', tree)).toBe(
      'Sunburst chart with 6 items in 2 levels. At the top: Smith: 152,064; Johnson: 74,441.9.'
    );
    expect(describeTree('treemap', [node('A', 1)])).toBe('Tree map with 1 item in 1 level. At the top: A: 1.');
    expect(describeTree('treemap', [])).toBe('Tree map with no data.');
  });

  test('names ten top items and counts the rest', async () => {
    await chooseLocale({ ...ENGLISH, formats: 'en-US' });
    const tree = Array.from({ length: 12 }, (_, i) => node(`N${i}`, i));
    expect(describeTree('treemap', tree)).toBe(
      'Tree map with 12 items in 1 level. At the top: ' +
        Array.from({ length: 10 }, (_, i) => `N${i}: ${i}`).join('; ') +
        '; and 2 more.'
    );
  });
});
