// Files' sizes in English formats: megabytes with one decimal, or none for a limit, and kilobytes
// of at least 1.
import { chooseLocale, ENGLISH } from '@microquant/model/core/i18n/locale';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { fileLabel, kilobytes, MB, megabytes } from './sizes.ts';

describe("files' sizes", () => {
  beforeEach(() => chooseLocale({ ...ENGLISH, formats: 'en-US' }));
  afterEach(() => chooseLocale(ENGLISH));

  it('are megabytes, exact or as a limit says them', () => {
    expect(megabytes(2.5 * MB)).toBe('2.5 MB');
    expect(megabytes(20 * MB)).toBe('20.0 MB');
    expect(megabytes(20 * MB, false)).toBe('20 MB');
  });

  it('are kilobytes, at least 1', () => {
    expect(kilobytes(0)).toBe('1 kB');
    expect(kilobytes(12 * 1024)).toBe('12 kB');
  });

  it('label a file in kilobytes below a megabyte, and in megabytes from one', () => {
    expect(fileLabel(new File([new Uint8Array(MB - 1)], 'a.csv'))).toBe('a.csv (1,024 kB)');
    expect(fileLabel(new File([new Uint8Array(MB)], 'b.csv'))).toBe('b.csv (1.0 MB)');
  });
});
