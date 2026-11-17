import { afterEach, describe, expect, it, vi } from 'vitest';

import de from '../../../i18n/catalogs/de.json';
import { addLanguage, chooseLocale, ENGLISH } from '../../../i18n/locale.ts';
import { generateDefault } from '../../../utils/default-data-util.ts';
import type { ScalarMap } from '../../../../dashboards/types/LatestWidgetConfig.ts';
import { parseAndValidateScalarMap } from './parse.ts';

addLanguage('de', async () => ({ catalog: de }));

describe("a bytes map's values", () => {
  it('are Anys with their bytes in base64, as the wire has them, with no error for a new entry', () => {
    const [entry] = parseAndValidateScalarMap(
      [['k', generateDefault('bytes', 'scalar')]],
      'bytes'
    );
    expect(entry).toEqual({ key: 'k', value: { typeRef: '', value: '' } });

    const [image] = parseAndValidateScalarMap(
      [['logo', { typeRef: 'image/png', value: 'aGk=' }]],
      'bytes'
    );
    expect(image).toEqual({
      key: 'logo',
      value: { typeRef: 'image/png', value: 'aGk=' },
    });
  });

  it('take base64 text as an Any of it, and say when it is not base64', () => {
    const [text, bad] = parseAndValidateScalarMap(
      [
        ['k', 'aGk='],
        ['j', 'hi!'],
      ],
      'bytes'
    );
    expect(text).toEqual({ key: 'k', value: { typeRef: '', value: 'aGk=' } });
    expect(bad?.value).toEqual({ typeRef: '', value: 'hi!' });
    expect(bad?.valueError).toMatch(/^“hi!” isn’t valid base64: /);
  });
});

describe("a whole-number map's values", () => {
  const valuesOf = (...raws: unknown[]) =>
    parseAndValidateScalarMap(
      raws.map((raw) => ['k', raw]) as ScalarMap,
      'int'
    ).map(({ value, valueError }) => ({ value, valueError }));

  it('read whole numbers in plain and exponent notation as they are', () => {
    expect(valuesOf(3, '42', '1e3', 1e21, '1e21', -2e22)).toEqual([
      { value: 3, valueError: undefined },
      { value: 42, valueError: undefined },
      { value: 1000, valueError: undefined },
      { value: 1e21, valueError: undefined },
      { value: 1e21, valueError: undefined },
      { value: -2e22, valueError: undefined },
    ]);
  });

  it('round a fraction towards zero, with a warning, however small it is', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(valuesOf(2.5, '2.5', 1e-7, '1e-7', -7.9)).toEqual([
        { value: 2, valueError: undefined },
        { value: 2, valueError: undefined },
        { value: 0, valueError: undefined },
        { value: 0, valueError: undefined },
        { value: -7, valueError: undefined },
      ]);
      expect(warn).toHaveBeenCalledTimes(5);
      expect(warn).toHaveBeenCalledWith('Expected int, received float (1e-7); rounding to 0.');
    } finally {
      warn.mockRestore();
    }
  });

  it('say a value that isn’t finite isn’t a whole number', () => {
    for (const raw of [Infinity, -Infinity, 'Infinity', '-Infinity', NaN]) {
      const [entry] = valuesOf(raw);
      expect(entry?.valueError).toBe(
        `“${String(raw)}” isn’t a whole number: enter one in its place.`
      );
      expect(entry?.value).toBe(0);
    }
  });
});

describe('a stored value that its map can’t hold', () => {
  afterEach(() => chooseLocale(ENGLISH));

  const errorOf = (raw: unknown, type: Parameters<typeof parseAndValidateScalarMap>[1]) =>
    parseAndValidateScalarMap([['k', raw]] as ScalarMap, type)[0]?.valueError;

  it('says what is wrong with it and what to do, in the app’s language', async () => {
    expect(errorOf('abc', 'int')).toBe('“abc” isn’t a whole number: enter one in its place.');
    expect(errorOf('yes', 'bool')).toBe('“yes” isn’t yes or no: turn the switch on or off.');
    expect(errorOf('2024-01-02', 'datetime')).toBe(
      '“2024-01-02” isn’t a date and time: pick one in its place.'
    );
    expect(errorOf(new Date(NaN), 'datetime')).toBe(
      'This value isn’t a date and time: pick one in its place.'
    );
    expect(errorOf(12, 'bytes')).toBe('“12” isn’t base64 text: enter base64 in its place.');
    const [entry] = parseAndValidateScalarMap(['k'] as unknown as ScalarMap, 'str');
    expect(entry?.keyError).toMatch(/^This entry isn’t a key with a value: /);
    expect(entry?.valueError).toBe(entry?.keyError);

    await chooseLocale({ language: 'de', formats: null, timeZone: null });
    expect(errorOf('abc', 'int')).toBe('„abc“ ist keine ganze Zahl: Geben Sie stattdessen eine ein.');
    expect(errorOf({ a: 1 }, 'bool')).toBe(
      '„{"a":1}“ ist weder Ja noch Nein: Schalten Sie den Schalter ein oder aus.'
    );
  });

  it('flags a float that isn’t a number, but not a number, NaN or an empty value', () => {
    expect(errorOf('abc', 'float')).toBe('“abc” isn’t a number: enter one in its place.');
    expect(errorOf(true, 'float')).toBe('“true” isn’t a number: enter one in its place.');
    for (const raw of [1.5, '2.5', NaN, 'NaN', null, '']) {
      expect(errorOf(raw, 'float')).toBeUndefined();
    }
  });
});
