// The library bricks the samples name, against library files as bridge-core writes them: a brick
// they don't describe is named.

import { describe, expect, it } from 'vitest';
import { libraryBricks, missingBricks, type DescribedLibrary } from '../src/bricks.ts';
import { SAMPLES } from '../src/index.ts';
import { readDagboard } from '../src/pack.ts';

// Library files that describe the bricks, by library
const libraries = (bricks: Record<string, string[]>): DescribedLibrary[] =>
  Object.entries(bricks).map(([name, paths]) => ({ name, bricks: paths.map((path) => ({ path })) }));

const SQL = SAMPLES.find((sample) => sample.id === 'SQL on sample data')!;

// Every library brick the samples name, by library
const named = (): Record<string, string[]> => {
  const bricks: Record<string, string[]> = {};
  for (const brick of SAMPLES.flatMap((sample) => libraryBricks(readDagboard(sample)))) {
    const [, library, path] = /^_root\.lib\/([^/]+)\/(.+)$/.exec(brick)!;
    (bricks[library!] ??= []).push(path!);
  }
  return bricks;
};

describe("the samples' library bricks", () => {
  it("are those their dagboards' nodes name, once each", () => {
    expect(libraryBricks(readDagboard(SQL))).toEqual([
      '_root.lib/examples/db.sqlite.list_tables',
      '_root.lib/examples/db.sqlite.query',
      '_root.lib/examples/utils.df.convert_to_ts',
    ]);
  });

  it('are all there when the libraries describe them', () => {
    expect(missingBricks(libraries(named()))).toEqual([]);
  });

  it("are named, with their sample, when a library doesn't describe them", () => {
    const bricks = named();
    bricks.examples = bricks.examples!.filter((path) => !path.startsWith('db.sqlite.'));
    expect(missingBricks(libraries(bricks))).toEqual([
      `"SQL on sample data" names _root.lib/examples/db.sqlite.list_tables, which the libraries' files don't describe`,
      `"SQL on sample data" names _root.lib/examples/db.sqlite.query, which the libraries' files don't describe`,
    ]);
  });
});
