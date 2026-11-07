// What the user picked, and what of it a conversion converts: the code, or else a repo's URL.
import { CODE_IMPORT_LIMITS } from '@microquant/api-core';
import { describe, expect, it } from 'vitest';

import { convertedName, convertibleOf, NOTHING_PICKED, pickedOf } from './picked.ts';

const file = (name: string) => new File(['x'], name);

describe('what converts of a pick', () => {
  it('is nothing without code or a repo', () => {
    expect(convertibleOf(NOTHING_PICKED)).toBeUndefined();
    expect(convertibleOf({ ...NOTHING_PICKED, repo: '  ' })).toBeUndefined();
  });

  it('is the code, named by its file, before a repo', () => {
    const code = file('report.ipynb');
    const convertible = convertibleOf({ code, repo: 'https://github.com/ada/sales', data: [], prompt: 'Weekly' });
    expect(convertible?.code).toBe(code);
    expect(convertible && convertedName(convertible)).toBe('report.ipynb');
  });

  it('is else the trimmed repo, named as the user reads it', () => {
    const convertible = convertibleOf({ ...NOTHING_PICKED, repo: ' https://github.com/ada/sales/tree/main/report ' });
    expect(convertible).toEqual({ code: null, data: [], prompt: '', repo: 'https://github.com/ada/sales/tree/main/report' });
    expect(convertible && convertedName(convertible)).toBe('github.com/ada/sales/tree/main/report');
  });
});

describe('files given at once', () => {
  it('pick a CSV file as the code only when no other code is among them', () => {
    expect(pickedOf([file('a.csv'), file('b.csv')], '', CODE_IMPORT_LIMITS).code?.name).toBe('a.csv');
    expect(pickedOf([file('a.csv'), file('m.py')], '', CODE_IMPORT_LIMITS).code?.name).toBe('m.py');
    expect(pickedOf([file('a.json')], 'p', CODE_IMPORT_LIMITS)).toMatchObject({ code: null, prompt: 'p' });
  });
});
