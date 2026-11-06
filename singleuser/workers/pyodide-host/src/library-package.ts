// A brick library's package as a worker imports it from Start's packages
// (@microquant/contracts/runtime-worker), rather than from the library's wheel in the assets: the
// files of its import package, from a tree of the library's folder, such as a default source's
// archive holds, by their paths from the package's parent, as Python finds them on the import path.
// It leaves out what the assets' wheel leaves out (build/repack.py): the modules the library's
// browser-exclude lists, each with what's under it, which a browser can't run, and its tests. Its
// data files stay, such as the CSV files a brick reads beside its package's modules. Bytecode stays
// out too: the worker compiles what it imports.

import type { PackageFile } from '@microquant/contracts/runtime-worker';

/** Where a library's package is in a tree of files, and what it leaves out. */
export interface LibraryPackage {
  /** The library's folder in the tree, which holds its pyproject.toml, such as `examples/py`, or `''` for the tree's top. */
  folder: string;
  /** Its import package, a folder of `folder`, such as `examples`. */
  package: string;
  /** Its pyproject.toml's `[tool.bricks]` browser-exclude: module paths in the package, such as `feeds.yfinance`. */
  browserExclude?: readonly string[];
}

// pytest's test files and folders, which the wheels leave out
const isTest = (parts: readonly string[]): boolean => {
  const name = parts.at(-1)!;
  return parts.slice(0, -1).includes('tests') || name === 'conftest.py' || (name.endsWith('.py') && (name.startsWith('test_') || name.endsWith('_test.py')));
};

// Bytecode, and what tools and editors leave beside the sources
const isNoSource = (parts: readonly string[]): boolean =>
  parts.some((part) => part === '__pycache__' || part.startsWith('.')) || parts.at(-1)!.endsWith('.pyc');

/**
 * The files of the package that `library` places in `files`, a tree by its paths, each at its path
 * from the package's parent, such as `examples/stats/ols.py`, in path order, without its tests, its
 * bytecode and the modules its browser-exclude lists. None when the tree has no such package.
 */
export function libraryPackageFiles(files: ReadonlyMap<string, Uint8Array>, library: LibraryPackage): PackageFile[] {
  const top = library.folder === '' ? '' : `${library.folder}/`;
  const prefix = `${top}${library.package}/`;
  const excluded = (library.browserExclude ?? []).map((path) => path.replaceAll('.', '/'));
  const leftOut = (rest: string): boolean => excluded.some((path) => rest === `${path}.py` || rest.startsWith(`${path}/`));
  return [...files.keys()].filter((path) => path.startsWith(prefix)).sort().flatMap((path) => {
    const inPackage = path.slice(prefix.length);
    const parts = inPackage.split('/');
    if (parts.some((part) => part === '') || isTest(parts) || isNoSource(parts) || leftOut(inPackage)) {
      return [];
    }
    return [{ path: path.slice(top.length), data: files.get(path)! }];
  });
}
