// An R library from its folder, or from its folder's files by path: its DESCRIPTION, its R/ files
// in the order R collates them, its bricks by module path, and the library file the app's build
// writes from them.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { libraryFile } from '../src/library.ts';
import { rLibraryOfFiles } from '../src/library-files.ts';
import { declaredPackages, readDescription, readRLibraries, readRLibrary } from '../src/read-library.ts';

let root = '';

afterEach(() => {
  if (root !== '') rmSync(root, { recursive: true, force: true });
});

function folder(files: Record<string, string>): string {
  root = mkdtempSync(join(tmpdir(), 'r-library-'));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

const DESCRIPTION = 'Package: demo\nVersion: 0.2.0\nTitle: A demo\n  of a library\n';
const BRICK = "#' Doubles\n#' @param x numeric\n#' @return numeric\nhandle <- function(x = 1) twice(x)\n";

describe('an R library', () => {
  it("reads its DESCRIPTION's fields, with their continuation lines", () => {
    expect(readDescription(DESCRIPTION)).toEqual({ Package: 'demo', Version: '0.2.0', Title: 'A demo of a library' });
  });

  it('has its R/ files in the C locale\'s order, or its Collate\'s, and its bricks by module path', () => {
    const files = { 'demo/R/b.R': 'twice <- function(x) 2 * x\n', 'demo/R/a.R': 'A <- 1\n', 'demo/inst/bricks/ts/double.R': BRICK, 'demo/inst/bricks/top.R': BRICK };
    const library = readRLibrary(join(folder({ ...files, 'demo/DESCRIPTION': DESCRIPTION }), 'demo'));
    expect(library).toMatchObject({ name: 'demo', version: '0.2.0', packages: [] });
    expect(library.sources.map(({ path }) => path)).toEqual(['R/a.R', 'R/b.R']);
    expect(library.bricks.map(({ path }) => path)).toEqual(['top', 'ts.double']);
    rmSync(root, { recursive: true, force: true });
    const collated = readRLibrary(join(folder({ ...files, 'demo/DESCRIPTION': `${DESCRIPTION}Collate: 'b.R' a.R\n` }), 'demo'));
    expect(collated.sources.map(({ path }) => path)).toEqual(['R/b.R', 'R/a.R']);
  });

  it("takes its Collate in roxygen2's layout, one file per line after an empty first line", () => {
    const files = { 'demo/R/b.R': 'twice <- function(x) 2 * x\n', 'demo/R/a.R': 'A <- 1\n', 'demo/DESCRIPTION': `${DESCRIPTION}Collate: \n    'b.R'\n    'a.R'\n` };
    const library = readRLibrary(join(folder(files), 'demo'));
    expect(library.sources.map(({ path }) => path)).toEqual(['R/b.R', 'R/a.R']);
  });

  it('declares the packages its Depends and Imports name, without R and their versions', () => {
    const description = readDescription('Package: demo\nVersion: 1.0\nDepends: R (>= 4.4), stats\nImports: survival (>= 3.0),\n  MASS, nlme, stats\n');
    expect(declaredPackages(description)).toEqual(['stats', 'survival', 'MASS', 'nlme']);
    expect(declaredPackages({})).toEqual([]);
    expect(() => declaredPackages({ Imports: 'survival MASS' })).toThrow("survival MASS isn't an R package's name");
    folder({ 'demo/DESCRIPTION': 'Package: demo\nVersion: 1.0\nImports: MASS, 2bad\n' });
    expect(() => readRLibrary(join(root, 'demo'))).toThrow(/demo\/DESCRIPTION's Depends or Imports: 2bad isn't/);
  });

  it('is each folder with a DESCRIPTION, by name, and needs a name of letters and digits', () => {
    folder({ 'zeta/DESCRIPTION': 'Package: zeta\nVersion: 1.0\n', 'alpha/DESCRIPTION': 'Package: alpha\nVersion: 1.0\n', 'notes/README.md': '' });
    expect(readRLibraries(root).map(({ name }) => name)).toEqual(['alpha', 'zeta']);
    expect(readRLibraries(join(root, 'none'))).toEqual([]);
    writeFileSync(join(root, 'zeta', 'DESCRIPTION'), 'Package: my.lib\nVersion: 1.0\n');
    expect(() => readRLibraries(root)).toThrow(/letters and digits alone/);
  });

  it("gives the app's library file: each brick's metadata and code, in R", () => {
    const file = libraryFile({ name: 'demo', version: '0.2.0', packages: [], sources: [], bricks: [{ path: 'ts.double', code: BRICK }] });
    expect(file).toEqual({
      bricks: [{
        info: { code: BRICK, metadata: { doc: 'Doubles', inputs: [{ name: 'x', spec: { dataType: { scalar: 'FLOAT' }, defaultValue: { scalar: { float: 1 } } } }], outputs: [{ name: '', dataType: { scalar: 'FLOAT' } }] } },
        path: 'ts.double',
      }],
      distribution: 'demo',
      language: 'r',
      name: 'demo',
      package: 'demo',
      version: '0.2.0',
    });
    expect(() => libraryFile({ name: 'demo', version: '1', packages: [], sources: [], bricks: [{ path: 'bad', code: 'handle <- function(x = f()) x' }] })).toThrow(/demo's brick bad:/);
  });

  it("is the same library from its folder's files, by path, as from the folder", () => {
    const files = {
      DESCRIPTION: `${DESCRIPTION}Imports: stats\n`, 'R/b.R': 'twice <- function(x) 2 * x\n', 'R/a.R': 'A <- 1\n', 'R/notes.txt': 'not R\n',
      'inst/bricks/ts/double.R': BRICK, 'inst/bricks/top.R': BRICK, 'inst/bricks/README.md': '', 'tests/testthat/test-double.R': '',
    };
    const fromFolder = readRLibrary(join(folder(Object.fromEntries(Object.entries(files).map(([path, text]) => [`demo/${path}`, text]))), 'demo'));
    const bytes = new Map(Object.entries(files).map(([path, text]) => [path, new TextEncoder().encode(text)]));
    const fromFiles = rLibraryOfFiles(bytes, 'examples/r');
    expect(fromFiles).toEqual(fromFolder);
    expect(fromFiles).toEqual({
      name: 'demo', version: '0.2.0', packages: ['stats'],
      sources: [{ path: 'R/a.R', text: 'A <- 1\n' }, { path: 'R/b.R', text: 'twice <- function(x) 2 * x\n' }],
      bricks: [{ path: 'top', code: BRICK }, { path: 'ts.double', code: BRICK }],
    });
    expect(rLibraryOfFiles(new Map(Object.entries(files)))).toEqual(fromFiles);
  });

  it('refuses files without a DESCRIPTION, or with a Collate that names a file not there, naming where', () => {
    expect(() => rLibraryOfFiles(new Map([['R/a.R', 'A <- 1\n']]), 'examples/r')).toThrow("examples/r/DESCRIPTION isn't there");
    expect(() => rLibraryOfFiles(new Map([['DESCRIPTION', 'Package: demo\n']]))).toThrow('DESCRIPTION needs a Package and a Version');
    expect(() => rLibraryOfFiles(new Map([['DESCRIPTION', `${DESCRIPTION}Collate: a.R b.R\n`], ['R/a.R', 'A <- 1\n']]), 'r'))
      .toThrow("r/R/b.R, which its DESCRIPTION's Collate names, isn't there");
  });
});
