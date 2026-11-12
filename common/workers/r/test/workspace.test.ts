// A format-4 workspace's R library: its package in logicbricks/r/<library>/, named by
// settings.json, checked against settings.json and renv.json, and the same library, with the same
// bricks and library file, as the same package in a format-3 workspace's r/ folder.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { NewerFormatError, RepoLayoutError } from '@microquant/contracts/repo-layout';
import { afterEach, describe, expect, it } from 'vitest';
import { libraryFile } from '../src/library.ts';
import { rLibraryOfFiles } from '../src/library-files.ts';
import { readRLibrary, readWorkspaceRLibrary } from '../src/read-library.ts';
import { descriptionDisagreements, renvMismatches, rLibraryOfWorkspace } from '../src/workspace.ts';

let root = '';

afterEach(() => {
  if (root !== '') rmSync(root, { recursive: true, force: true });
  root = '';
});

function folder(files: Record<string, string>): string {
  root = mkdtempSync(join(tmpdir(), 'r-workspace-'));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

const BRICK = "#' Doubles\n#' @param x numeric\n#' @return numeric\nhandle <- function(x = 1) twice(x)\n";
const DESCRIPTION = 'Package: rdemo\nVersion: 1.5.0\nDepends: R (>= 4.4)\nImports: survival (>= 3.0), MASS, stats\n';

// The package's own files, by their paths in its folder
const PACKAGE = {
  DESCRIPTION, NAMESPACE: '', 'R/twice.R': 'twice <- function(x) 2 * x\n', 'inst/bricks/ts/double.R': BRICK, 'inst/bricks/top.R': BRICK,
  'tests/testthat/test-double.R': '',
};

// A format-3 workspace with the package in r/, and its conversion to format 4
const within = (prefix: string): Record<string, string> => Object.fromEntries(Object.entries(PACKAGE).map(([path, text]) => [`${prefix}${path}`, text]));
const FORMAT3 = { 'pyproject.toml': '[project]\nname = "demo"\nversion = "1.5.0"\n\n[tool.bricks]\nname = "demo"\n', ...within('r/') };
const SETTINGS = JSON.stringify({ format: 4, version: '1.5.0', library: { python: 'demo', r: 'rdemo' } });
const RENV = JSON.stringify({ format: 4, release: 'py-2026.10', r: '>=4.4', packages: { survival: '>=3.0', MASS: '*' } });
const FORMAT4 = { 'settings.json': SETTINGS, 'renv.json': RENV, ...within('logicbricks/r/rdemo/') };

const files = (record: Record<string, string>): Map<string, string> => new Map(Object.entries(record));

describe("a format-4 workspace's R library", () => {
  it("is the same library, with the same bricks and library file, as its format-3 workspace's r/ package", () => {
    const format3 = rLibraryOfFiles(new Map(Object.entries(FORMAT3).filter(([path]) => path.startsWith('r/')).map(([path, text]) => [path.slice(2), text])));
    const format4 = rLibraryOfWorkspace(files(FORMAT4));
    expect(format4?.folder).toBe('logicbricks/r/rdemo/');
    expect(format4?.mismatches).toEqual([]);
    expect(format4?.renv).toEqual(JSON.parse(RENV));
    // The packages are renv.json's, which leaves out R's base ones, as stats
    expect(format4?.library).toEqual({ ...format3, packages: ['survival', 'MASS'] });
    expect(format3.packages).toEqual(['survival', 'MASS', 'stats']);
    expect(libraryFile(format4!.library)).toEqual(libraryFile(format3));
    expect(format4!.library.bricks.map(({ path }) => path)).toEqual(['top', 'ts.double']);
  });

  it('reads from a folder on disk as from its files', () => {
    const fromFolder = readWorkspaceRLibrary(folder({ ...FORMAT4, 'logicbricks/r/other/DESCRIPTION': 'Package: other\nVersion: 1.0\n', 'README.md': '' }));
    expect(fromFolder).toEqual(rLibraryOfWorkspace(files(FORMAT4), root));
    expect(readRLibrary(join(root, 'logicbricks', 'r', 'rdemo'))).toEqual(rLibraryOfFiles(files(PACKAGE)));
  });

  it('takes its packages from its DESCRIPTION without a renv.json', () => {
    const rest = Object.fromEntries(Object.entries(FORMAT4).filter(([path]) => path !== 'renv.json'));
    expect(rLibraryOfWorkspace(files(rest))).toMatchObject({ library: { packages: ['survival', 'MASS', 'stats'] }, mismatches: [] });
    expect(rLibraryOfWorkspace(files(rest))?.renv).toBeUndefined();
  });

  it("is named after the Python library when settings.json names no R library, and that's letters and digits", () => {
    const named = { 'settings.json': '{"format": 4, "library": {"python": "rdemo"}}', ...within('logicbricks/r/rdemo/') };
    expect(rLibraryOfWorkspace(files(named))?.library.name).toBe('rdemo');
    // Without settings.json, the Python library is `workspace`, and so is the R library
    const bare = { 'logicbricks/r/workspace/DESCRIPTION': 'Package: workspace\nVersion: 0.1.0\n', 'logicbricks/r/workspace/inst/bricks/top.R': BRICK };
    expect(rLibraryOfWorkspace(files(bare))?.library.name).toBe('workspace');
  });

  it('is none for a workspace without one', () => {
    expect(rLibraryOfWorkspace(files({ 'settings.json': SETTINGS }))).toBeUndefined();
    expect(rLibraryOfWorkspace(files({}))).toBeUndefined();
    expect(readWorkspaceRLibrary(folder({ 'dagboards/Prices.dgb': '{}' }))).toBeUndefined();
  });

  it("refuses a DESCRIPTION whose Package isn't the library's name, naming both", () => {
    const renamed = { ...FORMAT4, 'logicbricks/r/rdemo/DESCRIPTION': DESCRIPTION.replace('rdemo', 'rother') };
    expect(() => rLibraryOfWorkspace(files(renamed), 'repo')).toThrow(
      "repo/logicbricks/r/rdemo/DESCRIPTION's Package is rother, and repo/settings.json names the R library rdemo",
    );
  });

  it("needs settings.json to name the R library when the Python library's name can't be one", () => {
    const unnamed = { 'settings.json': '{"format": 4, "library": {"python": "my_lib"}}', ...within('logicbricks/r/rdemo/') };
    expect(() => rLibraryOfWorkspace(files(unnamed))).toThrow('settings.json names no R library');
    expect(rLibraryOfWorkspace(files({ 'settings.json': '{"format": 4, "library": {"python": "my_lib"}}' }))).toBeUndefined();
  });

  it('refuses a settings.json or renv.json of a newer format, or that its schema refuses', () => {
    expect(() => rLibraryOfWorkspace(files({ ...FORMAT4, 'settings.json': '{"format": 5}' }))).toThrow(NewerFormatError);
    expect(() => rLibraryOfWorkspace(files({ ...FORMAT4, 'renv.json': '{"format": 4, "r": "4.4"}' }))).toThrow(RepoLayoutError);
  });

  it("says where its DESCRIPTION doesn't agree with renv.json and settings.json, and still reads", () => {
    const drifted = { ...FORMAT4, 'settings.json': SETTINGS.replace('1.5.0', '1.6.0'), 'renv.json': JSON.stringify({ format: 4, packages: { survival: '*', nlme: '*' } }) };
    expect(rLibraryOfWorkspace(files(drifted))).toMatchObject({
      library: { name: 'rdemo', packages: ['survival', 'nlme'] },
      mismatches: [
        "DESCRIPTION's Version is 1.5.0, and settings.json's version 1.6.0",
        "renv.json's r is none, and DESCRIPTION's Depends requires R >=4.4",
        "MASS: renv.json's packages have none, and DESCRIPTION's Depends and Imports *",
        "nlme: renv.json's packages have *, and DESCRIPTION's Depends and Imports none",
        "survival: renv.json's packages have *, and DESCRIPTION's Depends and Imports >=3.0",
      ],
    });
    expect(renvMismatches({ format: 4 }, 'Package: a\nVersion: 1\nImports: stats, utils\n')).toEqual([]);
  });

  it('says each disagreement by its file, its package and both values, for the app to word', () => {
    const description = 'Package: rdemo\nVersion: 1.5.0\nDepends: R (>= 4.4)\nImports: survival (>= 3.0), MASS\n';
    expect(descriptionDisagreements({
      settings: { format: 4, version: '1.6.0' }, renv: { format: 4, packages: { survival: '*', nlme: '>=3.1' } },
    }, description)).toEqual([
      { file: 'settings.json', declared: '1.6.0', described: '1.5.0' },
      { file: 'renv.json', described: '>=4.4' },
      { file: 'renv.json', package: 'MASS', described: '*' },
      { file: 'renv.json', package: 'nlme', declared: '>=3.1' },
      { file: 'renv.json', package: 'survival', declared: '*', described: '>=3.0' },
    ]);
    expect(descriptionDisagreements({}, description)).toEqual([]);
    expect(descriptionDisagreements({ renv: { format: 4, r: '>=4.4', packages: { survival: '>=3.0', MASS: '*' } } }, description)).toEqual([]);
  });
});
