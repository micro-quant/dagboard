import { afterEach, describe, expect, it } from 'vitest';

import { parseAndValidateScalarMap } from '../../core/custom/ScalarMapInput/utils/parse.ts';
import de from '../../core/i18n/catalogs/de.json';
import { addLanguage, chooseLocale, ENGLISH } from '../../core/i18n/locale.ts';
import type { AnyVariable, TableType } from '../types/LatestWidgetConfig.ts';
import { typeRulesError, variableError } from './variable-error.ts';

addLanguage('de', async () => ({ catalog: de }));

const INVALID_JSON =
  'Invalid JSON: check the quotes, commas and brackets. Keys and text go in double quotes, as in {"name": "value"}.';

const table = (index: (string | null)[], values: number[]): TableType => [
  { name: 'id', type: 'str', isIndex: true, values: index },
  { name: '', type: 'float', isIndex: false, values },
];

describe("a type's rules", () => {
  it('need a json value to parse', () => {
    expect(typeRulesError('json', 'scalar', '{"a": [1]}')).toBeUndefined();
    expect(typeRulesError('json', 'scalar', '')).toBeUndefined();
    expect(typeRulesError('json', 'scalar', '{a: 1}')).toBe(INVALID_JSON);
    expect(typeRulesError('str', 'scalar', '{a: 1}')).toBeUndefined();
  });

  it("need a scalarmap's keys to be unique", () => {
    expect(
      typeRulesError('str', 'scalarmap', [
        ['a', '1'],
        ['b', '1'],
      ])
    ).toBeUndefined();
    expect(
      typeRulesError('str', 'scalarmap', [
        ['a', '1'],
        ['a', '2'],
      ])
    ).toBe('Duplicate key: give each entry a key of its own.');
    // A multimap may repeat a key.
    expect(
      typeRulesError('str', 'multimap', [
        ['a', '1'],
        ['a', '2'],
      ])
    ).toBeUndefined();
  });

  it("need a table's index to be unique, with every row", () => {
    expect(
      typeRulesError('float', 'series', table(['a', 'b'], [1, 2]))
    ).toBeUndefined();
    expect(
      typeRulesError('unknown', 'dataframe', table(['a', 'a'], [1, 2]))
    ).toMatch(/^Duplicate index values found in rows/);
    expect(typeRulesError('float', 'series', table(['a', 'b'], [1]))).toMatch(
      /^Sparse tables are not currently supported/
    );
  });

  it('take an empty value', () => {
    expect(typeRulesError('json', 'scalar', null)).toBeUndefined();
    expect(typeRulesError('float', 'series', undefined)).toBeUndefined();
  });
});

describe('variableError', () => {
  const regexp: AnyVariable = {
    name: 'Regexp',
    type: 'str',
    container: 'scalar',
    schema: { format: 'regex' },
  };

  it("checks the variable's schema", () => {
    expect(variableError(regexp, '^a.*$')).toBeUndefined();
    expect(variableError(regexp, '(')).toBe('Must be a regular expression');
    expect(
      variableError(
        {
          name: 'Size',
          type: 'str',
          container: 'scalar',
          schema: { pattern: '^[0-9]+px$', errorMessage: 'A size in px' },
        },
        '12em'
      )
    ).toBe('A size in px');
  });

  it("checks a form's own isValid", () => {
    const field: AnyVariable = {
      name: 'Port',
      type: 'int',
      container: 'scalar',
      isValid: (value) =>
        value != null && value > 65535 ? 'Too big' : undefined,
    };
    expect(variableError(field, 80)).toBeUndefined();
    expect(variableError(field, 70000)).toBe('Too big');
  });

  it("checks the type's rules first", () => {
    const config: AnyVariable = {
      name: 'Config',
      type: 'json',
      container: 'scalar',
      schema: { maxLength: 2 },
    };
    expect(variableError(config, '{a')).toBe(INVALID_JSON);
    expect(variableError(config, '{"a": 1}')).toBe(
      'Must be at most 2 characters'
    );
    expect(
      variableError({ name: 'x', type: 'float', container: 'scalar' }, 1)
    ).toBeUndefined();
  });
});

describe('the errors of a json value and of a map', () => {
  afterEach(() => chooseLocale(ENGLISH));

  it('say how to fix the value, in the chosen language', async () => {
    const duplicate: [string, string][] = [
      ['a', '1'],
      ['a', '2'],
    ];
    const notBase64 = () =>
      parseAndValidateScalarMap([['a', 'héllo']], 'bytes')[0]?.valueError;
    expect(notBase64()).toBe(
      '“héllo” isn’t valid base64: use only letters, digits, + and /, with = at the end to make a multiple of 4 characters.'
    );

    await chooseLocale({ language: 'de', formats: null, timeZone: null });
    expect(typeRulesError('json', 'scalar', '{a: 1}')).toBe(
      'Ungültiges JSON: Prüfen Sie Anführungszeichen, Kommas und Klammern. Schlüssel und Text stehen in doppelten Anführungszeichen, wie in {"name": "value"}.'
    );
    expect(typeRulesError('str', 'scalarmap', duplicate)).toBe(
      'Doppelter Schlüssel: Geben Sie jedem Eintrag einen eigenen Schlüssel.'
    );
    expect(notBase64()).toBe(
      '„héllo“ ist kein gültiges Base64: Verwenden Sie nur Buchstaben, Ziffern, + und /, mit = am Ende bis zu einem Vielfachen von 4 Zeichen.'
    );
  });
});
