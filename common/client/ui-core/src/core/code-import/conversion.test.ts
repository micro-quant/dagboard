// What a conversion takes of files given at once, as the single-user prompt gives them: the
// code and its data files, a workbook alone, and a CSV file alone, which is the code only with no
// code beside it, on a backend that takes one, and what the AI vendor gets of each.
import { CODE_IMPORT_LIMITS, type CodeImportLimits } from '@microquant/api-core';
import { chooseLocale, ENGLISH } from '@microquant/model/core/i18n/locale';
import { afterEach, describe, expect, it } from 'vitest';

import { conversionKind, fileLabel, NOTHING_PICKED, pickedOf, problemOf, problemOfFiles, vendorLine } from './conversion.ts';

const file = (name: string) => new File(['a,b\n1,2\n'], name);
const names = (files: File[]) => files.map(({ name }) => name);
// Studio's over ai-assistant, which takes notebooks and modules only
const NOTEBOOKS: CodeImportLimits = { extensions: ['.ipynb', '.py'], maxDataFiles: 10, maxFileBytes: 8 * 1024 * 1024 };

describe('files given at once', () => {
  it('are the code, the first the backend takes as code, then its data files', () => {
    const { code, data } = pickedOf([file('sales.csv'), file('report.ipynb'), file('prices.json')], 'Weekly', CODE_IMPORT_LIMITS);
    expect([code?.name, names(data)]).toEqual(['report.ipynb', ['sales.csv', 'prices.json']]);
    expect(problemOfFiles([file('sales.csv'), file('report.ipynb')], CODE_IMPORT_LIMITS)).toBeUndefined();
    expect(problemOfFiles([], CODE_IMPORT_LIMITS)).toBeUndefined();
  });

  it('are a CSV file alone, as the code, with no code beside it', () => {
    const { code, data, prompt } = pickedOf([file('Sales.CSV')], "Forecast next quarter's revenue by region", CODE_IMPORT_LIMITS);
    expect([code?.name, names(data), prompt]).toEqual(['Sales.CSV', [], "Forecast next quarter's revenue by region"]);
    expect(problemOfFiles([file('sales.csv')], CODE_IMPORT_LIMITS)).toBeUndefined();
  });

  it('refuse two CSV files, or a CSV file with other data, without the code that reads them', () => {
    expect(problemOfFiles([file('sales.csv'), file('prices.csv')], CODE_IMPORT_LIMITS)).toBe(
      'A conversion takes one CSV file at a time, or the code that reads them: remove prices.csv, or add the notebook, module, or project that reads them.'
    );
    expect(problemOfFiles([file('prices.json'), file('sales.csv')], CODE_IMPORT_LIMITS)).toBe(
      'A CSV file converts alone, or with the code that reads it: remove prices.json, or add the notebook, module, or project that reads them.'
    );
    expect(problemOfFiles([file('prices.json')], CODE_IMPORT_LIMITS)).toBe(
      'prices.json is a data file: add the notebook, module, or project that reads it.'
    );
  });

  it('refuse a CSV file beside a workbook, which holds its data', () => {
    const { code, data } = pickedOf([file('sales.csv'), file('book.xlsx')], '', CODE_IMPORT_LIMITS);
    expect([code?.name, names(data)]).toEqual(['book.xlsx', ['sales.csv']]);
    expect(problemOfFiles([file('sales.csv'), file('book.xlsx')], CODE_IMPORT_LIMITS)).toBe(
      'A workbook holds its data, so it takes no data files: remove sales.csv.'
    );
  });

  it("are a repo's data, a CSV file among them, beside its URL", () => {
    const repo = 'https://github.com/ada/reports';
    expect(problemOfFiles([file('sales.csv')], CODE_IMPORT_LIMITS, repo)).toBeUndefined();
    expect(problemOfFiles([file('sales.csv'), file('report.ipynb')], CODE_IMPORT_LIMITS, repo)).toBe(
      'A conversion takes a repo or a file of code: remove report.ipynb or github.com/ada/reports.'
    );
  });

  it("take no CSV file alone on a backend that doesn't", () => {
    expect(pickedOf([file('sales.csv')], '', NOTEBOOKS).code).toBeNull();
    expect(problemOfFiles([file('sales.csv')], NOTEBOOKS)).toBe('sales.csv is a data file: add the notebook or module that reads it.');
  });
});

describe('what the vendor gets', () => {
  it("is a CSV file's columns and first rows, and the results' first rows", () => {
    expect(vendorLine('Anthropic', 'sales.csv')).toBe(
      "Anthropic gets the CSV file's columns and first 10 rows, your prompt and the first 10 rows of the Logic Bricks' results, with your key. The rest of its data stays in this browser."
    );
    expect(vendorLine('Anthropic', 'book.xlsx')).toMatch(/^Anthropic gets the workbook's formulas and layout/);
    expect(vendorLine('Anthropic', 'report.ipynb')).toBe(vendorLine('Anthropic', undefined));
    expect(vendorLine(undefined, 'sales.csv')).toMatch(/^Your organization's AI provider gets your code/);
  });
});

describe("files' sizes", () => {
  const MB = 1024 * 1024;
  const sized = (name: string, size: number) => new File([new Uint8Array(size)], name);
  const LIMITS: CodeImportLimits = { ...NOTEBOOKS, maxRequestBytes: 12 * MB };

  afterEach(() => chooseLocale(ENGLISH));

  it('are in English formats by default', async () => {
    await chooseLocale({ ...ENGLISH, formats: 'en-US' });
    expect(fileLabel(sized('big.csv', 2.5 * MB))).toBe('big.csv (2.5 MB)');
    expect(fileLabel(sized('small.csv', 12 * 1024))).toBe('small.csv (12 kB)');
    expect(problemOf({ code: sized('report.py', 9 * MB), data: [], prompt: '' }, LIMITS)).toBe(
      'report.py is 9.0 MB, over the 8 MB limit for a file.'
    );
    expect(problemOf({ code: sized('report.py', 7 * MB), data: [sized('sales.csv', 6 * MB)], prompt: '' }, LIMITS)).toBe(
      'The files are 13.0 MB in all, over the 12 MB limit. Remove some.'
    );
  });

  it("follow the chosen formats' decimal separator and units", async () => {
    await chooseLocale({ language: 'en', formats: 'fr-FR', timeZone: null });
    const space = '[\\s\\u00a0\\u202f]';
    expect(fileLabel(sized('big.csv', 2.5 * MB))).toMatch(new RegExp(`^big\\.csv \\(2,5${space}Mo\\)$`));
    expect(fileLabel(sized('small.csv', 12 * 1024))).toMatch(new RegExp(`^small\\.csv \\(12${space}ko\\)$`));
    expect(problemOf({ code: sized('report.py', 9 * MB), data: [], prompt: '' }, LIMITS)).toMatch(
      new RegExp(`^report\\.py is 9,0${space}Mo, over the 8${space}Mo limit for a file\\.$`)
    );
    expect(problemOf({ code: sized('report.py', 7 * MB), data: [sized('sales.csv', 6 * MB)], prompt: '' }, LIMITS)).toMatch(
      new RegExp(`^The files are 13,0${space}Mo in all, over the 12${space}Mo limit\\. Remove some\\.$`)
    );
  });
});

describe('what a conversion converted, as the analytics count it', () => {
  it("is the kind of the code's file, never its name, or a repo", () => {
    const kind = (name: string) => conversionKind({ ...NOTHING_PICKED, code: file(name) });
    expect(['Report.IPYNB', 'app.py', 'project.zip', 'Budget.xlsx', 'macros.xlsm', 'sales.csv'].map(kind)).toEqual([
      'notebook',
      'script',
      'project',
      'spreadsheet',
      'spreadsheet',
      'spreadsheet',
    ]);
    expect(conversionKind({ ...NOTHING_PICKED, repo: 'https://github.com/ada/prices' })).toBe('repo');
    expect(conversionKind(NOTHING_PICKED)).toBe('script');
  });
});
