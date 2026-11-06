// Which names Storage's Advanced takes for the workspace's library.
import { describe, expect, it } from 'vitest';

import { libraryNameError } from './library-name.ts';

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
