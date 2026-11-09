// The folders of a default source's archive that hold its libraries (default.ts): each Python
// library's, whose pyproject.toml names it, and each R library's, whose DESCRIPTION's Package is it.

import { PYPROJECT, readPyproject } from '@microquant/contracts/repo-layout';
import { readDescription } from '@microquant/r-bridge/description';

// An R package's DESCRIPTION, at its folder's top
export const DESCRIPTION = 'DESCRIPTION';
export const isDescription = (path: string): boolean => path === DESCRIPTION || path.endsWith(`/${DESCRIPTION}`);
const folderOf = (path: string, file: string): string => path.slice(0, -file.length).replace(/\/$/u, '');

// The folder of each of `libraries` whose DESCRIPTION's Package is it, the first by path where two
// are. A DESCRIPTION of another package, such as one that a library's tests hold, is no library's
// folder.
export function rLibraryFolders(files: Map<string, Uint8Array>, libraries: readonly string[]): Map<string, string> {
  const folders = new Map<string, string>();
  for (const path of [...files.keys()].filter(isDescription).sort()) {
    const name = readDescription(new TextDecoder().decode(files.get(path))).Package;
    if (name !== undefined && libraries.includes(name) && !folders.has(name)) {
      folders.set(name, folderOf(path, DESCRIPTION));
    }
  }
  return folders;
}

// A library's pyproject.toml, at its folder's top
export const isPyproject = (path: string): boolean => path === PYPROJECT || path.endsWith(`/${PYPROJECT}`);

// The folder of each of `libraries` whose pyproject.toml's [tool.bricks] names it, the first by
// path where two do, with its browser-exclude. A pyproject.toml that names no library is no
// library's folder.
export function libraryFolders(files: Map<string, Uint8Array>, libraries: readonly string[]): Map<string, { folder: string; browserExclude: string[] }> {
  const folders = new Map<string, { folder: string; browserExclude: string[] }>();
  for (const path of [...files.keys()].filter(isPyproject).sort()) {
    let named;
    try {
      named = readPyproject(new TextDecoder().decode(files.get(path)));
    } catch {
      continue;
    }
    if (libraries.includes(named.name) && !folders.has(named.name)) {
      folders.set(named.name, { folder: folderOf(path, PYPROJECT), browserExclude: named.browserExclude });
    }
  }
  return folders;
}
