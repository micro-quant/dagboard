import { describe, expect, test } from 'vitest';

import {
  currentUrl,
  fillFields,
  fillPlaceholders,
  hasFields,
  isolated,
} from './page-setup-text.ts';

describe('hasFields', () => {
  test('is whether any of the three texts has more than spaces', () => {
    expect(hasFields(undefined)).toBe(false);
    expect(hasFields({ left: '', center: ' ', right: '' })).toBe(false);
    expect(hasFields({ left: '', center: '', right: '${date}' })).toBe(true);
  });
});

describe('fillPlaceholders', () => {
  const values = { date: 'Nov 2, 2026', dashboardName: 'prices' };

  test('fills each placeholder in, and leaves the rest of the text as it is', () => {
    expect(fillPlaceholders('Confidential · ${date}', values)).toBe(
      'Confidential · Nov 2, 2026'
    );
    expect(fillPlaceholders('${dashboardName} (${date})', values)).toBe(
      'prices (Nov 2, 2026)'
    );
    expect(fillPlaceholders('No placeholder, $5 {x}', values)).toBe(
      'No placeholder, $5 {x}'
    );
  });

  test('leaves out a placeholder with no value, such as the page count in the browser print', () => {
    expect(fillPlaceholders('Page ${pageCount}', values)).toBe('Page ');
  });
});

describe('isolated', () => {
  test('sets a text with Arabic or Hebrew letters apart, and leaves other text as it is', () => {
    expect(isolated('تقرير 2024')).toBe('\u2068تقرير 2024\u2069');
    expect(isolated('דוח מכירות')).toBe('\u2068דוח מכירות\u2069');
    expect(isolated('Sales 2024')).toBe('Sales 2024');
    expect(isolated('Отчёт 2024')).toBe('Отчёт 2024');
    expect(isolated('')).toBe('');
  });

  test("keeps an Arabic name's digits from pulling the date after it in front of it", () => {
    const filled = fillPlaceholders('Report: ${dashboardName} - ${date}', {
      dashboardName: 'تقرير المبيعات 2024',
      date: '11/10/2026',
    });
    expect(filled).toBe('Report: \u2068تقرير المبيعات 2024\u2069 - 11/10/2026');
  });
});

describe('fillFields', () => {
  test('fills the three texts in, trimmed', () => {
    expect(
      fillFields(
        { left: 'ZZ ${dashboardName}', center: '', right: '${pageCount} ' },
        { dashboardName: 'prices' }
      )
    ).toEqual({ left: 'ZZ prices', center: '', right: '' });
  });
});

describe('currentUrl', () => {
  test("is the dagboard's address with its host, which opens it from the printed page", () => {
    const at = (origin: string, pathname: string) =>
      currentUrl({ origin, pathname });
    // a space stays encoded, so the address still works as a link
    expect(at('https://dagboard.ai', '/dagboards/Prices%20and%20indicators')).toBe(
      'https://dagboard.ai/dagboards/Prices%20and%20indicators'
    );
    // a name in another script reads as written
    expect(
      at('https://dagboard.ai', `/dagboards/${encodeURIComponent('Курсы валют')}`)
    ).toBe('https://dagboard.ai/dagboards/Курсы%20валют');
    expect(at('https://dagboard.ai', `/dagboards/${encodeURIComponent('株価')}`)).toBe(
      'https://dagboard.ai/dagboards/株価'
    );
    // an encoded slash or ? in a name stays encoded, and a broken sequence is left as it is
    expect(at('http://localhost:5173', '/acme/data/dagboards/P%2FL%3F%C3')).toBe(
      'http://localhost:5173/acme/data/dagboards/P%2FL%3F%C3'
    );
  });
});
