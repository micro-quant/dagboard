// The types of code a conversion takes, as the pick names them, and the ones a backend's limits
// take.
import { CODE_IMPORT_LIMITS, type CodeImportLimits } from '@microquant/api-core';
import { describe, expect, it } from 'vitest';

import { CODE_TYPES, codeTypesOf, either } from './code-types.ts';

const NOTEBOOKS: CodeImportLimits = { extensions: ['.ipynb', '.py'], maxDataFiles: 10, maxFileBytes: 1024 };

describe('the types of code', () => {
  it('are every type on a backend that takes them all, in their order', () => {
    expect(codeTypesOf(CODE_IMPORT_LIMITS)).toEqual(CODE_TYPES);
    expect(codeTypesOf(CODE_IMPORT_LIMITS).map(({ noun }) => noun)).toEqual(['notebook', 'module', 'project', 'workbook', 'CSV file']);
  });

  it("are only the notebook and the module on a backend whose limits take only them", () => {
    expect(codeTypesOf(NOTEBOOKS).map(({ named }) => named)).toEqual(['a notebook (.ipynb)', 'a Python module (.py)']);
  });

  it('are listed as a choice', () => {
    expect(either(['a notebook', 'a module', 'a zip'])).toBe('a notebook, a module, or a zip');
    expect(either(['a notebook'])).toBe('a notebook');
  });
});
