// The library bricks the samples name are described by the files of the default sources'
// libraries that the snapshots compute on, so a sample that names a brick the libraries don't
// describe for the browser fails here, by name, before its snapshot does.

import { defaultRepos } from '@microquant/monoserver/node';
import { describe, expect, it } from 'vitest';
import { missingBricks } from '../../src/bricks.ts';

describe("the samples' library bricks", () => {
  it("are in the default sources' libraries", () => {
    expect(missingBricks(defaultRepos().libraries)).toEqual([]);
  }, 600_000);
});
