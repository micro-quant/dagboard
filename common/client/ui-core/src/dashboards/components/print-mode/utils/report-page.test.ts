import {
  DEFAULT_REPORT_SETTINGS,
  type DashboardSettings,
} from '@microquant/model/dashboards/types/DashboardWrapper';
import { chooseLocale, ENGLISH } from '@microquant/model/core/i18n/locale';
import { afterEach, describe, expect, test, vi } from 'vitest';

import {
  hasOwnPageSetup,
  localePaper,
  marginError,
  paperLabel,
  reportLocale,
  reportPage,
  SCREEN_PRINT_PAPERS,
  screenPage,
} from './report-page.ts';

// A dagboard's settings, with the report's page setup given, or none of its own
function settings(
  report: Partial<DashboardSettings['report']> = {}
): DashboardSettings {
  return {
    refreshOnInputChange: true,
    automaticRefreshTimeout: 0,
    subdagboardSelector: [],
    hideRefreshButton: false,
    report: { ...DEFAULT_REPORT_SETTINGS, ...report },
  };
}

// The formats' locale is worked out once per choice, so each test that stubs the browser's
// starts from a new choice
afterEach(async () => {
  vi.unstubAllGlobals();
  await chooseLocale(ENGLISH);
});

describe('reportLocale', () => {
  test("is the browser's language", () => {
    vi.stubGlobal('navigator', { language: 'de-CH' });
    expect(reportLocale()).toBe('de-CH');
  });

  test("is the runtime's default where the browser's isn't a valid tag, as in a browser started with LANG=C", () => {
    vi.stubGlobal('navigator', { language: 'en-US@posix' });
    const locale = reportLocale();
    expect(locale).toBe(new Intl.DateTimeFormat().resolvedOptions().locale);
    expect(() => new Intl.Locale(locale)).not.toThrow();
  });

  test('is the formats chosen in Settings → Language', async () => {
    vi.stubGlobal('navigator', { language: 'en-US' });
    await chooseLocale({ ...ENGLISH, formats: 'en-GB' });
    try {
      expect(reportLocale()).toBe('en-GB');
    } finally {
      await chooseLocale(ENGLISH);
    }
  });
});

describe('localePaper', () => {
  test('is Letter where the region uses it, from the language alone too', () => {
    expect(localePaper('en-US')).toBe('LETTER');
    expect(localePaper('fr-CA')).toBe('LETTER');
    expect(localePaper('es-MX')).toBe('LETTER');
    expect(localePaper('en')).toBe('LETTER');
  });

  test('is A4 elsewhere, and for a tag it cannot read', () => {
    expect(localePaper('en-GB')).toBe('A4');
    expect(localePaper('de')).toBe('A4');
    expect(localePaper('pt-BR')).toBe('A4');
    expect(localePaper('not a tag')).toBe('A4');
  });
});

describe('reportPage', () => {
  test("of a dagboard with no page setup is the locale's paper, turned as the report is, with margins of 0.4in", () => {
    expect(hasOwnPageSetup(settings())).toBe(false);
    expect(reportPage(settings(), 'en-US')).toEqual({
      paper: 'LETTER',
      width: 11,
      height: 8.5,
      margins: { top: 0.4, right: 0.4, bottom: 0.4, left: 0.4 },
      contentWidth: 10.2,
      // the footer keeps 0.45in of each page
      contentHeight: 7.25,
      headerHeight: 0,
      footerHeight: 0.45,
    });
    expect(reportPage(settings(), 'de-DE')).toMatchObject({
      paper: 'A4',
      width: 11.69,
      height: 8.27,
      contentWidth: 10.89,
      contentHeight: 7.02,
    });
  });

  test("of a dagboard with its own page setup is that setup's, whatever the locale", () => {
    const own = settings({
      orientation: 'Portrait',
      paperSize: 'A3',
      margins: { top: 1, right: 0.5, bottom: 1, left: 0.5 },
    });
    expect(hasOwnPageSetup(own)).toBe(true);
    expect(reportPage(own, 'en-US')).toEqual({
      paper: 'A3',
      width: 11.7,
      height: 16.5,
      margins: { top: 1, right: 0.5, bottom: 1, left: 0.5 },
      contentWidth: 10.7,
      contentHeight: 14.05,
      headerHeight: 0,
      footerHeight: 0.45,
    });
  });

  test('of a dagboard that saved Letter is Letter, whatever the locale', () => {
    const letter = settings({ paperSize: 'LETTER' });
    expect(hasOwnPageSetup(letter)).toBe(true);
    expect(reportPage(letter, 'de-DE')).toMatchObject({
      paper: 'LETTER',
      width: 11,
      height: 8.5,
    });
  });

  test("of a dagboard that saved a size this version doesn't know is the locale's paper", () => {
    const newer = settings({
      paperSize: 'B5' as DashboardSettings['report']['paperSize'],
      margins: { top: 1, right: 1, bottom: 1, left: 1 },
    });
    expect(reportPage(newer, 'en-US')).toMatchObject({
      paper: 'LETTER',
      width: 11,
      height: 8.5,
      margins: { top: 1, right: 1, bottom: 1, left: 1 },
    });
  });

  test("keeps room for its Page Setup's header and footer, where it has them", () => {
    const margins = { top: 0.4, right: 0.4, bottom: 0.4, left: 0.4 };
    const blank = { left: '', center: '  ', right: '' };
    const page = (header = blank, footer = blank) =>
      reportPage(
        settings({ paperSize: 'LETTER', margins, header, footer }),
        'en-US'
      );
    expect(page()).toMatchObject({
      headerHeight: 0,
      footerHeight: 0.45,
      contentHeight: 7.25,
    });
    expect(
      page({ left: '', center: 'Confidential', right: '' })
    ).toMatchObject({ headerHeight: 0.3, footerHeight: 0.45, contentHeight: 6.95 });
    expect(
      page(blank, { left: '', center: '', right: '${date}' })
    ).toMatchObject({ headerHeight: 0, footerHeight: 0.65, contentHeight: 7.05 });
  });

  test('of a dagboard whose saved settings have a report layout mode is its own, even at the defaults', () => {
    const saved = {
      ...settings(),
      loaded: { layoutModes: { report: {} } },
    } as DashboardSettings;
    expect(hasOwnPageSetup(saved)).toBe(true);
    expect(reportPage(saved, 'en-US')).toMatchObject({
      paper: 'A4',
      margins: { top: 0, right: 0, bottom: 0, left: 0 },
    });
  });
});

describe('the margins a page takes', () => {
  test('are none for a negative one, so the panels stay within the paper', () => {
    const page = reportPage(
      settings({
        paperSize: 'LETTER',
        orientation: 'Portrait',
        margins: { top: -1, right: -1, bottom: 0.5, left: 0.5 },
      }),
      'en-US'
    );
    expect(page.margins).toEqual({ top: 0, right: 0, bottom: 0.5, left: 0.5 });
    expect(page.contentWidth).toBe(8);
  });

  test("shrink in proportion where they'd leave the panels less than an inch", () => {
    const page = reportPage(
      settings({
        paperSize: 'A6',
        orientation: 'Portrait',
        margins: { top: 0.4, right: 3, bottom: 0.4, left: 1 },
      }),
      'en-US'
    );
    // The paper is 4.1in wide: 3.1in for the margins, three quarters of it on the right
    expect(page.margins.left).toBe(0.77);
    expect(page.margins.right).toBe(2.32);
    expect(page.contentWidth).toBeCloseTo(1.01, 2);
    expect(
      page.margins.left + page.margins.right + page.contentWidth
    ).toBeLessThanOrEqual(page.width);
  });

  test('keep an inch of height between the footer and the margins', () => {
    const page = reportPage(
      settings({
        paperSize: 'A7',
        orientation: 'Portrait',
        margins: { top: 3, right: 0, bottom: 3, left: 0 },
      }),
      'en-US'
    );
    // The paper is 4.1in high, less the footer's 0.45in
    expect(page.margins.top).toBe(page.margins.bottom);
    expect(page.margins.top + page.margins.bottom).toBeLessThanOrEqual(2.65);
    expect(page.contentHeight).toBeGreaterThanOrEqual(1);
  });

  test('keep the ones that fit as they are', () => {
    const margins = { top: 1, right: 0.75, bottom: 1, left: 0.75 };
    expect(
      reportPage(settings({ paperSize: 'A4', margins }), 'en-GB').margins
    ).toEqual(margins);
  });
});

describe('marginError', () => {
  test('refuses a negative margin, and takes 0 or more, or none typed', () => {
    expect(marginError(-0.5)).toBe("A margin can't be negative");
    expect(marginError(0)).toBeUndefined();
    expect(marginError(1.25)).toBeUndefined();
    expect(marginError('')).toBeUndefined();
    expect(marginError(null)).toBeUndefined();
  });
});

describe('screenPage', () => {
  test("is the paper picked, turned as picked, with margins of 0.4in, whatever the dagboard's page setup", () => {
    expect(screenPage('A4', 'Portrait')).toEqual({
      paper: 'A4',
      width: 8.27,
      height: 11.69,
      margins: { top: 0.4, right: 0.4, bottom: 0.4, left: 0.4 },
      contentWidth: 7.47,
      contentHeight: 10.44,
      headerHeight: 0,
      footerHeight: 0.45,
    });
    expect(screenPage('LETTER', 'Landscape')).toMatchObject({
      width: 11,
      height: 8.5,
      contentWidth: 10.2,
      contentHeight: 7.25,
    });
  });

  test("offers the report's papers, by their names", () => {
    expect(Object.keys(SCREEN_PRINT_PAPERS)).toEqual(
      expect.arrayContaining(['A3', 'A4', 'LEGAL', 'LETTER'])
    );
    expect(SCREEN_PRINT_PAPERS.LEGAL).toEqual({ w: 8.5, h: 14 });
    expect(['A4', 'LEGAL', 'LETTER'].map(paperLabel)).toEqual([
      'A4',
      'Legal',
      'Letter',
    ]);
  });
});
