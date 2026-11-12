// The default library's Python libraries as the monoserver gives them to the host: each one's
// package in Start's packages (libraryPackageFiles, from its folder in the release), and its
// description, as its repo keeps it, which the tests read its bricks and their fixtures from
// (build/library.ts, describeLibraries, which the global setup ran first).

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { readPyproject } from '@microquant/contracts/repo-layout';
import type { PackageFile } from '@microquant/contracts/runtime-worker';
import type { ValueJson } from '@microquant/contracts/shared/wire_types';
import { describeLibraries, releasedLibraries } from '../../build/library.ts';
import { libraryPackageFiles } from '../../src/library-package.ts';

/** A library's description, as bridge_core.library writes it, with each input's fixture. */
export interface LibraryFile {
  name: string;
  package: string;
  bricks: { path: string; info: { metadata: { inputs?: { name: string; spec?: { fixture?: ValueJson } }[] } } }[];
}

/** Each Python library's description, by name. */
export const LIBRARY_FILES: ReadonlyMap<string, LibraryFile> = new Map([...describeLibraries()].map(([name, text]) => [name, JSON.parse(text) as LibraryFile]));

/** A Python library's description. */
export function libraryFile(name: string): LibraryFile {
  const file = LIBRARY_FILES.get(name);
  if (file === undefined) {
    throw new Error(`The default library's release has no Python library ${name}`);
  }
  return file;
}

// The files of a folder in the tree, by their paths from it, without its tools' folders, such as a venv
function treeOf(folder: string): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  const walk = (at: string): void => {
    for (const name of readdirSync(at).sort().filter((entry) => !entry.startsWith('.'))) {
      const path = join(at, name);
      if (statSync(path).isDirectory()) walk(path);
      else files.set(relative(folder, path).split(sep).join('/'), readFileSync(path));
    }
  };
  walk(folder);
  return files;
}

/** Each Python library's package, as the monoserver gives it with Start from its source. */
export const PACKAGES: PackageFile[] = releasedLibraries().flatMap(({ name, source }) => {
  const { browserExclude } = readPyproject(readFileSync(join(source, 'pyproject.toml'), 'utf8'));
  return libraryPackageFiles(treeOf(source), { folder: '', package: libraryFile(name).package, browserExclude });
});

/** The distributions of the libraries that earlier releases built into the assets, which none loads now. */
export const WHEELS = ['microquant-brickutils', 'microquant-examples'];
