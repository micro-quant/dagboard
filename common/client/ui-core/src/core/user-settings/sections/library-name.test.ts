// Which names Storage's Advanced takes for the workspace's library, and which the user may give it before others reach it.
import { describe, expect, it } from 'vitest';

import { libraryNameError, newLibraryNameError } from './library-name.ts';

const LIBRARIES = new Set(['brickutils', 'examples']);

describe('libraryNameError', () => {
  it('takes a Python identifier that no library of the app has', () => {
    expect(libraryNameError('mine', LIBRARIES)).toBeUndefined();
    expect(libraryNameError('_my_lib2', LIBRARIES)).toBeUndefined();
  });

  it("refuses a name that isn't a Python identifier", () => {
    for (const name of ['2lib', 'my lib', 'my-lib', 'café']) {
      expect(libraryNameError(name, LIBRARIES)).toBe(
        'A library name starts with a letter or _, and has only letters, digits and _, with no spaces or accents.'
      );
    }
  });

  it("refuses one of the app's libraries", () => {
    expect(libraryNameError('examples', LIBRARIES)).toBe(
      "examples is one of the app's libraries: pick another name."
    );
  });
});

describe('newLibraryNameError', () => {
  it('takes a lower-case Python package name that no library of the app has', () => {
    expect(newLibraryNameError('ada_rates', LIBRARIES)).toBeUndefined();
  });

  it("refuses what libraryNameError refuses, workspace, upper case and Python's keywords", () => {
    expect(newLibraryNameError('my lib', LIBRARIES)).toBe(
      libraryNameError('my lib', LIBRARIES)
    );
    expect(newLibraryNameError('examples', LIBRARIES)).toBe(
      "examples is one of the app's libraries: pick another name."
    );
    expect(newLibraryNameError('workspace', LIBRARIES)).toBe(
      "Every workspace's library is called workspace until it's named: pick another name."
    );
    expect(newLibraryNameError('Rates', LIBRARIES)).toBe(
      'Use lower case: a library name has lower-case letters, digits and _.'
    );
    expect(newLibraryNameError('class', LIBRARIES)).toBe(
      "class is one of Python's keywords: pick another name."
    );
  });
});
