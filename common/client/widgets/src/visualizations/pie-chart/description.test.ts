import de from '@microquant/model/core/i18n/catalogs/de.json';
import { addLanguage, chooseLocale, ENGLISH } from '@microquant/model/core/i18n/locale';
import { afterEach, describe, expect, test } from 'vitest';

import { describePie } from './description.ts';

addLanguage('de', async () => ({ catalog: de }));

describe('describePie', () => {
  afterEach(() => chooseLocale(ENGLISH));

  test("names the value column, and each slice's value and share of the sum, in the pie's order", () => {
    expect(
      describePie('Weight', [
        { name: 'Stocks', value: 1234.56789 },
        { name: 'Bonds', value: 567.1 },
        { name: 'Cash', value: NaN },
      ])
    ).toBe('Pie chart of Weight with 2 slices. Slices: Stocks: 1,234.57 (68.5%); Bonds: 567.1 (31.5%).');
  });

  test('counts the slices past the tenth', () => {
    const slices = Array.from({ length: 12 }, (_, i) => ({ name: `S${i + 1}`, value: 1 }));
    const description = describePie('n', slices);
    expect(description).toMatch(/^Pie chart of n with 12 slices\. Slices: S1: 1 \(8\.3%\);/);
    expect(description).toMatch(/S10: 1 \(8\.3%\); and 2 more\.$/);
  });

  test('says when it has no slices, and gives no share when the values sum to nothing', () => {
    expect(describePie('Weight', [])).toBe('Pie chart with no data.');
    expect(describePie('Weight', [{ name: 'A', value: 0 }])).toBe(
      'Pie chart of Weight with 1 slice. Slices: A: 0 (0%).'
    );
  });

  test('is in the chosen language and number formats', async () => {
    await chooseLocale({ language: 'de', formats: null, timeZone: 'UTC' });
    expect(describePie('Gewicht', [{ name: 'A', value: 1234.5 }, { name: 'B', value: 765.5 }])).toBe(
      // German puts a no-break space before the percent sign
      'Kreisdiagramm von Gewicht mit 2 Segmenten. Segmente: A: 1.234,5 (61,7\u00a0%); B: 765,5 (38,3\u00a0%).'
    );
  });
});
