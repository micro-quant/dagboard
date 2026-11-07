// The kinds of code file a conversion tells apart by their names: a workbook, a CSV file and the
// code, whatever the case of their endings.
import { CODE_IMPORT_LIMITS, type CodeImportLimits } from '@microquant/api-core';
import { describe, expect, it } from 'vitest';

import { codeExtensionsOf, codeNoun, endsIn, isSheet, isTable, isWorkbook, takes } from './kinds.ts';

// A backend that takes notebooks and modules only, and no CSV file alone
const NOTEBOOKS: CodeImportLimits = { extensions: ['.ipynb', '.py'], maxDataFiles: 10, maxFileBytes: 1024 };

describe("a code file's kind", () => {
  it("is told by its name's ending, in any case", () => {
    expect(endsIn('Report.IPYNB', ['.ipynb'])).toBe(true);
    expect(endsIn('report.ipynb')).toBe(false);
    expect([isWorkbook('Book.XLSM'), isTable('Book.XLSM'), isSheet('Book.XLSM')]).toEqual([true, false, true]);
    expect([isWorkbook('sales.Csv'), isTable('sales.Csv'), isSheet('sales.Csv')]).toEqual([false, true, true]);
    expect(isSheet('report.py')).toBe(false);
  });

  it("names the workbook, the CSV file or the code, as the conversion's steps select it", () => {
    expect(['book.xlsx', 'sales.csv', 'report.ipynb', 'notes.txt'].map(codeNoun)).toEqual(['workbook', 'table', 'code', 'code']);
  });

  it("is code a backend's limits take, a CSV file alone only where they name one", () => {
    expect(codeExtensionsOf(CODE_IMPORT_LIMITS)).toEqual(['.ipynb', '.py', '.zip', '.xlsx', '.xlsm', '.csv']);
    expect(codeExtensionsOf(NOTEBOOKS)).toEqual(['.ipynb', '.py']);
    expect([takes('report.py', NOTEBOOKS), takes('book.xlsx', NOTEBOOKS), takes('sales.csv', CODE_IMPORT_LIMITS)]).toEqual([true, false, false]);
  });
});
