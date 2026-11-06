// A library's package as Start's packages carry it, from a tree of its folder: the files of its
// import package by their paths from its parent, its data files among them, without its tests,
// its bytecode, its tools' files or the modules its browser-exclude lists.

import { describe, expect, it } from 'vitest';
import { libraryPackageFiles } from '../src/library-package.ts';

const tree = (paths: string[]): Map<string, Uint8Array> => new Map(paths.map((path, i) => [path, new Uint8Array([i])]));

describe('libraryPackageFiles', () => {
  it("gives the package's files from its parent, with its data files, without tests, bytecode, tools' files or the modules a browser can't run", () => {
    const files = tree([
      'examples/py/pyproject.toml', 'examples/py/README.md', 'examples/py/examples/__init__.py', 'examples/py/examples/stats/ols.py',
      'examples/py/examples/data/prices.csv', 'examples/py/examples/tests/test_ols.py', 'examples/py/examples/tests/data/fixture.csv',
      'examples/py/examples/stats/ols_test.py', 'examples/py/examples/stats/test_ols.py', 'examples/py/examples/conftest.py',
      'examples/py/examples/stats/__pycache__/ols.cpython-314.pyc', 'examples/py/examples/stats/ols.pyc', 'examples/py/examples/.mypy_cache/x.json',
      'examples/py/examples/feeds/yfinance.py', 'examples/py/examples/feeds/frankfurter/__init__.py', 'examples/py/examples/db/duckdb/__init__.py',
      'examples/py/examples/db/duckdb/query.py', 'examples/py/examples/db/duckdb_extra.py', 'examples/py/other/x.py', 'examples/r/R/stl.R',
    ]);
    const found = libraryPackageFiles(files, { folder: 'examples/py', package: 'examples', browserExclude: ['feeds.yfinance', 'db.duckdb'] });
    expect(found.map(({ path }) => path)).toEqual([
      'examples/__init__.py', 'examples/data/prices.csv', 'examples/db/duckdb_extra.py', 'examples/feeds/frankfurter/__init__.py', 'examples/stats/ols.py',
    ]);
    expect(found[0]!.data).toBe(files.get('examples/py/examples/__init__.py'));
  });

  it("reads a library at the tree's top, and gives none for a package the tree doesn't hold", () => {
    const files = tree(['pyproject.toml', 'brickutils/__init__.py', 'brickutils/txt/upper.py', 'brickutilsx/y.py']);
    expect(libraryPackageFiles(files, { folder: '', package: 'brickutils' }).map(({ path }) => path)).toEqual(['brickutils/__init__.py', 'brickutils/txt/upper.py']);
    expect(libraryPackageFiles(files, { folder: 'py/brickutils', package: 'brickutils' })).toEqual([]);
  });
});
