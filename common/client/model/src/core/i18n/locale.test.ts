import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  addLanguage,
  appLanguages,
  chooseLocale,
  dateTimeFormat,
  ENGLISH,
  formatDate,
  formatList,
  formatsOr,
  formatLocale,
  languageName,
  localeChoice,
  numberFormat,
  numberSeparators,
  PSEUDO_LOCALE,
  reportMissing,
  subscribeLocale,
  t,
  textDirection,
  translatorIn,
  tText,
} from './locale.ts';
import { parseLocaleChoice } from './choice.ts';
import { pseudoLocalize } from './pseudo.ts';

addLanguage('it', async () => ({ catalog: { "Defaults to '{'y'}'": "Se manca, '{'y'}'", 'Open {name}': 'Apri {name}', '{n, plural, one {# brick} other {# bricks}}': '{n, plural, one {# brick} other {# brick}}' } }));
addLanguage(PSEUDO_LOCALE, async () => ({ pseudo: pseudoLocalize }));

function withBrowser(language: string) {
  vi.stubGlobal('navigator', { language });
}

afterEach(async () => {
  vi.unstubAllGlobals();
  reportMissing(undefined);
  await chooseLocale(ENGLISH);
});

describe('t', () => {
  it('is the English message in English, with its values', () => {
    expect(t('Open {name}', { name: 'Prices' })).toBe('Open Prices');
  });

  it("is the chosen language's translation, and English where its catalog has none, which dev builds hear of", async () => {
    const report = vi.fn();
    reportMissing(report);
    await chooseLocale({ language: 'it', formats: null, timeZone: null });
    expect(t('Open {name}', { name: 'Prezzi' })).toBe('Apri Prezzi');
    expect(t('{n, plural, one {# brick} other {# bricks}}', { n: 2 })).toBe('2 brick');
    expect(t('Close')).toBe('Close');
    expect(report).toHaveBeenCalledWith('Close');
  });

  it('is accented, longer and in brackets in the pseudo-locale', async () => {
    await chooseLocale({ language: PSEUDO_LOCALE, formats: null, timeZone: null });
    const text = t('Save {name}', { name: 'x' });
    expect(text).toMatch(/^\[Šáṽé x~+\]$/);
    expect(text.length).toBeGreaterThanOrEqual(Math.ceil('Save x'.length * 1.35));
  });
});

describe('chooseLocale', () => {
  it('tells its listeners, and makes a language the app has no catalog for English', async () => {
    const listener = vi.fn();
    const stop = subscribeLocale(listener);
    await chooseLocale({ language: 'xx', formats: 'en-GB', timeZone: null });
    expect(localeChoice()).toEqual({ language: 'en', formats: 'en-GB', timeZone: null });
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    await chooseLocale(ENGLISH);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('keeps the later of two choices', async () => {
    const first = chooseLocale({ language: 'it', formats: null, timeZone: null });
    const second = chooseLocale({ language: 'en', formats: 'en-GB', timeZone: null });
    await Promise.all([first, second]);
    expect(localeChoice().formats).toBe('en-GB');
  });
});

describe('tText', () => {
  it('shows text that is data, braces and all, in the chosen language', async () => {
    expect(tText('Defaults to {y}')).toBe('Defaults to {y}');
    await chooseLocale({ language: 'it', formats: null, timeZone: null });
    expect(tText('Defaults to {y}')).toBe('Se manca, {y}');
    expect(tText('Not in the catalog {x}')).toBe('Not in the catalog {x}');
  });
});

describe('translatorIn', () => {
  it("translates in a language without choosing it, and is English in one the app doesn't offer", async () => {
    const italian = await translatorIn('it');
    expect(italian('Open {name}', { name: 'Prezzi' })).toBe('Apri Prezzi');
    expect(italian('{n, plural, one {# brick} other {# bricks}}', { n: 2 })).toBe('2 brick');
    expect(t('Open {name}', { name: 'Prices' })).toBe('Open Prices');
    expect(localeChoice()).toEqual(ENGLISH);
    expect((await translatorIn('xx'))('Open {name}', { name: 'x' })).toBe('Open x');
  });
});

describe('formatLocale', () => {
  it("is the browser's in English, as before a language is chosen", () => {
    withBrowser('de-DE');
    expect(formatLocale(ENGLISH)).toBe('de-DE');
    withBrowser('en-GB');
    expect(formatLocale(ENGLISH)).toBe('en-GB');
    withBrowser('en-US-u-ca-gregory');
    expect(formatLocale(ENGLISH)).toBe('en-US-u-ca-gregory');
  });

  it("is the browser's where its language is the chosen one, and the chosen one in the browser's region otherwise", () => {
    withBrowser('it-CH');
    expect(formatLocale({ language: 'it', formats: null, timeZone: null })).toBe('it-CH');
    withBrowser('de-DE');
    expect(formatLocale({ language: 'it', formats: null, timeZone: null })).toBe('it-DE');
    withBrowser('de');
    expect(formatLocale({ language: 'it', formats: null, timeZone: null })).toBe('it');
  });

  it("is in the Gregorian calendar with Latin digits, where the browser's locale has another calendar or digits", async () => {
    withBrowser('th-TH');
    expect(formatLocale(ENGLISH)).toBe('th-TH-u-ca-gregory');
    withBrowser('fa-IR');
    expect(formatLocale(ENGLISH)).toBe('fa-IR-u-ca-gregory-nu-latn');
    withBrowser('ar-EG');
    expect(formatLocale(ENGLISH)).toBe('ar-EG-u-nu-latn');
    await chooseLocale({ ...ENGLISH });
    const date = Date.UTC(2026, 10, 3, 12);
    expect(formatDate(date)).toMatch(/2026/);
    expect(numberFormat().format(1234.5)).toMatch(/^1\D?234\D5$/);
    withBrowser('fa-IR');
    expect(formatLocale({ language: 'it', formats: null, timeZone: null })).toBe('it-IR');
  });

  it("works the current choice's out once, and again for each new choice", async () => {
    withBrowser('de-DE');
    await chooseLocale({ ...ENGLISH });
    expect(formatLocale()).toBe('de-DE');
    const built = vi.spyOn(Intl, 'DateTimeFormat');
    expect(formatLocale()).toBe('de-DE');
    expect(built).not.toHaveBeenCalled();
    built.mockRestore();
    await chooseLocale({ language: 'it', formats: null, timeZone: null });
    expect(formatLocale()).toBe('it-DE');
    await chooseLocale({ language: 'it', formats: 'en-GB', timeZone: null });
    expect(formatLocale()).toBe('en-GB');
  });

  it('is the chosen formats where there are some', () => {
    withBrowser('de-DE');
    expect(formatLocale({ language: 'it', formats: 'en-US', timeZone: null })).toBe('en-US');
  });

  it("is en-US where the browser's tag isn't valid or there's none", () => {
    withBrowser('');
    expect(formatLocale(ENGLISH)).toBe('en-US');
  });
});

describe('the formats', () => {
  it('format numbers and dates in the chosen locale and time zone', async () => {
    await chooseLocale({ language: 'en', formats: 'de-DE', timeZone: 'Asia/Tokyo' });
    expect(numberFormat().format(1234.5)).toBe('1.234,5');
    const date = new Date(Date.UTC(2026, 9, 28, 20, 0));
    expect(dateTimeFormat({ dateStyle: 'short' }).format(date)).toBe('29.10.26');
    expect(dateTimeFormat({ dateStyle: 'short', timeZone: 'UTC' }).format(date)).toBe('28.10.26');
  });
});

describe('formatDate', () => {
  it("is toLocaleDateString's and toLocaleString's text, in the chosen formats and time zone", async () => {
    const date = new Date(Date.UTC(2026, 9, 28, 20, 5));
    await chooseLocale({ language: 'en', formats: 'en-GB', timeZone: 'Asia/Tokyo' });
    expect(formatDate(date)).toBe('29/10/2026');
    expect(formatDate(date, true)).toMatch(/^29\/10\/2026\D+05:05:00$/);
    await chooseLocale({ language: 'en', formats: 'en-US', timeZone: null });
    expect(formatDate(date, true)).toBe(date.toLocaleString('en-US'));
  });
});

describe('formatList', () => {
  it("joins with the chosen language's words, not the formats'", async () => {
    expect(formatList(['Dropbox', 'OneDrive', 'Google Drive'], 'disjunction')).toBe('Dropbox, OneDrive, or Google Drive');
    await chooseLocale({ language: 'it', formats: 'en-GB', timeZone: null });
    expect(formatList(['Dropbox', 'OneDrive'], 'disjunction')).toBe('Dropbox o OneDrive');
    expect(formatList(['A', 'B'])).toBe('A e B');
  });
});

describe('formatsOr', () => {
  it('is the fixed locale until a user picks formats or another language', async () => {
    withBrowser('de-DE');
    expect(formatsOr('en-GB')).toBe('en-GB');
    await chooseLocale({ language: 'en', formats: 'fr-FR', timeZone: null });
    expect(formatsOr('en-GB')).toBe('fr-FR');
    await chooseLocale({ language: 'it', formats: null, timeZone: null });
    expect(formatsOr('en-GB')).toBe('it-DE');
  });
});

describe('numberSeparators', () => {
  it("are English's until a user picks formats or another language", async () => {
    withBrowser('de-DE');
    expect(numberSeparators()).toBeUndefined();
    await chooseLocale({ language: PSEUDO_LOCALE, formats: null, timeZone: null });
    expect(numberSeparators()).toBeUndefined();
    await chooseLocale({ language: 'en', formats: 'de-DE', timeZone: null });
    expect(numberSeparators()).toEqual({ group: '.', decimal: ',' });
    await chooseLocale({ language: 'it', formats: null, timeZone: null });
    expect(numberSeparators()).toEqual({ group: '.', decimal: ',' });
    // de-CH's group is ’ or ', by the runtime's ICU data
    await chooseLocale({ language: 'en', formats: 'de-CH', timeZone: null });
    expect(numberSeparators()).toEqual({ group: new Intl.NumberFormat('de-CH').format(1000).charAt(1), decimal: '.' });
  });
});

describe('parseLocaleChoice', () => {
  it('reads a saved choice back, and English or the defaults for what it no longer has', () => {
    expect(parseLocaleChoice({ language: 'it', formats: 'en-GB', timeZone: 'Europe/Rome' })).toEqual({ language: 'it', formats: 'en-GB', timeZone: 'Europe/Rome' });
    expect(parseLocaleChoice({ language: 'it', formats: '??', timeZone: 'Mars/Base' })).toEqual({ language: 'it', formats: null, timeZone: null });
    expect(parseLocaleChoice({ language: 'xx', formats: null, timeZone: null })).toEqual(ENGLISH);
    expect(parseLocaleChoice('it')).toEqual(ENGLISH);
    expect(parseLocaleChoice(null)).toEqual(ENGLISH);
  });
});

describe('the languages', () => {
  it('list English first, then those added', () => {
    expect(appLanguages()).toEqual(['en', 'it', PSEUDO_LOCALE]);
  });

  it('are named in themselves, with their direction', () => {
    expect(languageName('de')).toBe('Deutsch');
    expect(languageName('it')).toBe('Italiano');
    expect(languageName('pt')).toBe('Português');
    expect(textDirection('it')).toBe('ltr');
    expect(textDirection('ar')).toBe('rtl');
    expect(textDirection('he-IL')).toBe('rtl');
  });
});
