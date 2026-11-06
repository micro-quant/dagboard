// An R library from its folder, in Node: the package's DESCRIPTION, its R/ files and its
// bricks under inst/bricks/, as the webR host's build packs them and the Node harness loads them.
// It reads the folder's files and gives them to rLibraryOfFiles (library-files.ts), which a
// browser worker reads an archive's files with, so a folder and its files give the same library.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { RLibrary } from './library.ts';
import { rLibraryOfFiles } from './library-files.ts';

export { declaredPackages, readDescription } from './description.ts';

// The files under a folder of `root`, by their paths from `root` with /
function filesUnder(root: string, folder: string): [string, string][] {
  const dir = join(root, folder);
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const path = join(entry.parentPath, entry.name);
      return [relative(root, path).split(sep).join('/'), readFileSync(path, 'utf8')];
    });
}

/**
 * The R library in `folder`: its name, version and declared packages from its DESCRIPTION, its R/
 * files in the order its Collate field gives, or else the C locale's, as R installs a package, and
 * its bricks, as rLibraryOfFiles reads them from the folder's files.
 */
export function readRLibrary(folder: string): RLibrary {
  const description = join(folder, 'DESCRIPTION');
  const files = new Map<string, string>([
    ...(existsSync(description) ? [['DESCRIPTION', readFileSync(description, 'utf8')] as [string, string]] : []),
    ...filesUnder(folder, 'R'),
    ...filesUnder(folder, join('inst', 'bricks')),
  ]);
  return rLibraryOfFiles(files, folder);
}

/** The R libraries in `folder`, each a folder with a DESCRIPTION, by name. */
export function readRLibraries(folder: string): RLibrary[] {
  if (!existsSync(folder)) {
    return [];
  }
  return readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(folder, entry.name, 'DESCRIPTION')))
    .map((entry) => readRLibrary(join(folder, entry.name)))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
