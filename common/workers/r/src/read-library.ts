// An R library from its folder, in Node: the package's DESCRIPTION, its R/ files and its
// bricks under inst/bricks/, as the webR host's build packs them and the Node harness loads them.
// It reads the folder's files and gives them to rLibraryOfFiles (library-files.ts), which a
// browser worker reads an archive's files with, so a folder and its files give the same library.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { libraryNames, readSettings, RENV_FILE, rLibraryFolder, SETTINGS_FILE } from '@microquant/contracts/repo-layout';
import type { RLibrary } from './library.ts';
import { rLibraryOfFiles } from './library-files.ts';
import { rLibraryOfWorkspace, type WorkspaceRLibrary } from './workspace.ts';

export { declaredPackages, readDescription } from './description.ts';
export type { WorkspaceRLibrary } from './workspace.ts';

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

/**
 * The R library of the format-4 workspace in `folder`, in logicbricks/r/<library>/, checked
 * against its settings.json and renv.json, as rLibraryOfWorkspace reads it from the same files, or
 * undefined for a workspace with no R library.
 */
export function readWorkspaceRLibrary(folder: string): WorkspaceRLibrary | undefined {
  const read = (file: string): [string, string][] => (existsSync(join(folder, file)) ? [[file, readFileSync(join(folder, file), 'utf8')]] : []);
  const files = new Map<string, string>([...read(SETTINGS_FILE), ...read(RENV_FILE)]);
  const name = libraryNames(files.has(SETTINGS_FILE) ? readSettings(files.get(SETTINGS_FILE)!) : undefined).r;
  const libraries = join(folder, 'logicbricks', 'r');
  // Every library's DESCRIPTION, so a workspace whose settings.json names none is told so
  for (const entry of existsSync(libraries) ? readdirSync(libraries, { withFileTypes: true }) : []) {
    if (entry.isDirectory()) {
      for (const [path, text] of read(`logicbricks/r/${entry.name}/DESCRIPTION`)) files.set(path, text);
    }
  }
  if (name !== undefined) {
    const library = rLibraryFolder(name);
    for (const sub of ['R', join('inst', 'bricks')]) {
      for (const [path, text] of filesUnder(folder, join(library, sub))) files.set(path, text);
    }
  }
  return rLibraryOfWorkspace(files, folder);
}
