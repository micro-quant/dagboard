// Why a backend would refuse a pick within its limits, beyond what the files' sizes say.
import { CODE_IMPORT_LIMITS, type CodeImportLimits } from '@microquant/api-core';
import { describe, expect, it } from 'vitest';

import { problemOf, problemOfFiles } from './problems.ts';

const file = (name: string) => new File(['x'], name);
const NOTEBOOKS: CodeImportLimits = { extensions: ['.ipynb', '.py'], maxDataFiles: 2, maxFileBytes: 1024 };

describe('a pick', () => {
  it("is refused for code the backend doesn't convert, naming what it does", () => {
    expect(problemOf({ code: file('book.xlsx'), data: [], prompt: '' }, NOTEBOOKS)).toBe(
      "book.xlsx can't be converted. Choose a notebook (.ipynb) or a Python module (.py)."
    );
  });

  it('is refused for too many data files, or two of one name, but not for a sheet\'s', () => {
    const data = [file('a.csv'), file('b.csv'), file('c.csv')];
    expect(problemOf({ code: file('r.py'), data, prompt: '' }, NOTEBOOKS)).toBe('3 data files is too many. Remove some, to keep 2 at most.');
    expect(problemOf({ code: file('r.py'), data: [file('r.py')], prompt: '' }, NOTEBOOKS)).toBe('Two files are named r.py. Remove one.');
    expect(problemOf({ code: file('book.xlsx'), data, prompt: '' }, { ...CODE_IMPORT_LIMITS, maxDataFiles: 2 })).toBeUndefined();
  });

  it("is refused for a repo's URL a conversion wouldn't take", () => {
    expect(problemOf({ code: null, repo: 'https://gitlab.com/ada/sales', data: [], prompt: '' }, CODE_IMPORT_LIMITS)).toBe(
      'Only repos on GitHub convert, not gitlab.com/ada/sales.'
    );
    expect(problemOf({ code: null, repo: 'https://github.com/ada/sales', data: [], prompt: '' }, CODE_IMPORT_LIMITS)).toBeUndefined();
  });
});

describe('files given at once', () => {
  it('are refused as two files of code', () => {
    expect(problemOfFiles([file('a.py'), file('b.ipynb')], CODE_IMPORT_LIMITS)).toBe(
      'A conversion takes one file of code at a time: remove b.ipynb or a.py.'
    );
  });
});
