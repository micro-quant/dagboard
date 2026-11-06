// An R library from its folder's files, by their paths from it, without R or Node: the package's
// DESCRIPTION, its R/ files and its bricks under inst/bricks/. A browser worker reads one so from
// an archive's files, and read-library.ts from a folder on disk, in Node, so both give the same
// library for the same files.

import type { RLibrary } from '@microquant/contracts/runtime-worker';
import { declaredPackages, readDescription } from './description.ts';

/** A library folder's file: its text, or its bytes in UTF-8. */
export type RLibraryFile = string | Uint8Array;

const BRICKS = 'inst/bricks/';
const SOURCES = 'R/';
const byC = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The R library whose folder holds `files`, by their paths from it with /, such as `DESCRIPTION`,
 * `R/series.R` and `inst/bricks/ts/stl.R`: its name, version and declared packages from its
 * DESCRIPTION, its R/ files in the order its Collate field gives, or else every .R file under R/
 * in the C locale's order, as R installs a package, and each .R file under inst/bricks/ as a brick.
 * `where` names the folder in errors. Throws where its DESCRIPTION is missing, lacks a Package or
 * a Version, names a package that isn't letters and digits, or declares a package R wouldn't
 * take, and where its Collate names a file that isn't there.
 */
export function rLibraryOfFiles(files: ReadonlyMap<string, RLibraryFile>, where = ''): RLibrary {
  const at = (path: string): string => (where === '' ? path : `${where}/${path}`);
  const decoder = new TextDecoder();
  const text = (path: string): string | undefined => {
    const file = files.get(path);
    return file === undefined || typeof file === 'string' ? file : decoder.decode(file);
  };
  const descriptionText = text('DESCRIPTION');
  if (descriptionText === undefined) {
    throw new Error(`${at('DESCRIPTION')} isn't there`);
  }
  const description = readDescription(descriptionText);
  const { Package: name, Version: version } = description;
  if (!name || !version) {
    throw new Error(`${at('DESCRIPTION')} needs a Package and a Version`);
  }
  if (!/^[A-Za-z][A-Za-z0-9]*$/.test(name)) {
    throw new Error(`${at('DESCRIPTION')}'s Package is ${name}: a library's name has letters and digits alone, since the app's brick ids have no . or / in it`);
  }
  let packages: string[];
  try {
    packages = declaredPackages(description);
  } catch (err) {
    throw new Error(`${at('DESCRIPTION')}'s Depends or Imports: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
  }
  const rFiles = (folder: string): string[] => [...files.keys()].filter((path) => path.startsWith(folder) && path.endsWith('.R')).sort(byC);
  // Without empty entries, as roxygen2 writes Collate with an empty first line, and an empty Collate is none, as release.py takes it
  const collate = (description.Collate ?? '').split(/\s+/).filter((file) => file !== '').map((file) => `${SOURCES}${file.replace(/^['"]|['"]$/g, '')}`);
  const sources = (collate.length > 0 ? collate : rFiles(SOURCES)).map((path) => {
    const source = text(path);
    if (source === undefined) {
      throw new Error(`${at(path)}, which its DESCRIPTION's Collate names, isn't there`);
    }
    return { path, text: source };
  });
  const bricks = rFiles(BRICKS).map((path) => ({ path: path.slice(BRICKS.length, -'.R'.length).replaceAll('/', '.'), code: text(path)! }));
  return { name, version, packages, sources, bricks };
}
