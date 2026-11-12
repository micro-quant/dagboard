// The first-app tutorial's library bricks are in the examples library's description, which its
// repo keeps and the app lists the default sources' bricks from, so a brick that's renamed, or left
// out of the browser's, fails here, by name, rather than in the tutorial.
import { describeLibraries } from '@microquant/pyodide-host/library';
import { AVERAGE_BRICK, PRICES_BRICK, REAL_PRICES_BRICK } from '@microquant/ui-core/core/tips/first-app.ts';
import { describe, expect, it } from 'vitest';

/** The bricks that the library's description lists, by their paths. */
const described = (library: string): string[] =>
  (JSON.parse(describeLibraries(undefined, { only: new Set([library]) }).get(library)!) as { bricks: { path: string }[] }).bricks.map(({ path }) => path);

describe("the first-app tutorial's bricks", () => {
  it("are the examples library's", () => {
    // With the feed of real prices that its end names, which the app runs in the browser
    expect(described('examples')).toEqual(expect.arrayContaining([PRICES_BRICK, AVERAGE_BRICK, REAL_PRICES_BRICK]));
  });
});
