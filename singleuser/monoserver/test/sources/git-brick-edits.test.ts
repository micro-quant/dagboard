// The local branch the user's change to a pinned brick goes on, named after the library and the
// dagboard as git takes a branch's name.

import { describe, expect, it } from 'vitest';
import { branchName } from '../../src/sources/git-brick-edits.ts';

describe('branchName', () => {
  it('is the library and the dagboard in lower case, with `-` for each run of other characters', () => {
    expect(branchName('rates', 'FX  Report (draft)!')).toBe('rates-fx-report-draft');
  });

  it('keeps letters and digits in any script, composed, so a title two spellings give one branch', () => {
    expect(branchName('rates', 'Отчёт 2')).toBe('rates-отчёт-2');
    expect(branchName('rates', 'Café')).toBe(branchName('rates', 'Café'));
  });

  it('is `local` where nothing of the names is left', () => {
    expect(branchName('', '…')).toBe('local');
  });
});
