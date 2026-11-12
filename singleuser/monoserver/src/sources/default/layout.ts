// What a default source reads of its repo (default.ts): its libraries' folders, wherever its layout
// keeps them, its sample dagboards, and the libraries' metadata where the repo keeps it.
//
// The libraries' repos lay a library out as the workspace's repo layout does, or with each
// language's library in a folder of its own:
//
//   pyproject.toml, <library>/…            a Python library at the top, as format 3 keeps it
//   <folder>/pyproject.toml, <folder>/<library>/…
//                                          a Python library in a folder, such as py/
//   settings.json, logicbricks/python/<library>/…, pyenv.json
//                                          a Python library as the workspace format that follows
//                                          format 3 keeps it, named by settings.json's library.python
//   DESCRIPTION, R/, inst/                 an R library, an R package, at the top, in a folder, such as
//                                          r/, or in logicbricks/r/<library>/
//   dagboards/<title>.dgb, dagboards/index.json
//                                          the sample dagboards and their index
//   .dagboard/libraries/<library>.json     a Python library's metadata, which the library's release
//                                          script commits at each release tag
//
// A Python library is the folder whose pyproject.toml's [tool.bricks] name, or settings.json's
// library.python, is one of the source's libraries, and its package is the folder of that name in
// it, as Python imports it. An R library is the folder whose DESCRIPTION's Package is one. So the
// bricks' module paths, and the ids the app gives them, `<library>/<module.path>`, are the same in
// every layout. The reader picks only those files, without the packages' tests and bytecode, and
// reads first the few files that say where the libraries are.

import { DAGBOARDS_FOLDER, DGB_EXTENSION, PYPROJECT, readPyproject, SAMPLES_INDEX } from '@microquant/contracts/repo-layout';
import { readDescription } from '@microquant/r-bridge/description';
import { libraryPackageFiles } from '@microquant/pyodide-host/library-package';

/** An R package's DESCRIPTION, at its folder's top. */
export const DESCRIPTION = 'DESCRIPTION';
/** The workspace's settings, which name its libraries in the layout that follows format 3. */
export const SETTINGS = 'settings.json';
/** The Python environment its library needs, with the modules a browser can't run. */
export const PYENV = 'pyenv.json';
/** Where that layout keeps the Python library's package. */
export const PYTHON_FOLDER = 'logicbricks/python';
/** Where a repo keeps a library's metadata. */
export const LIBRARIES_FOLDER = '.dagboard/libraries';

/** A library's metadata in a repo, `.dagboard/libraries/<name>.json`. */
export const libraryFilePath = (name: string): string => `${LIBRARIES_FOLDER}/${name}.json`;

/** A Python library's place in a repo: its folder, its package there, and the modules a browser can't run. */
export interface PythonFolder {
  /** The folder that holds the package, `''` for the top. */
  folder: string;
  /** The package, the library's name. */
  package: string;
  browserExclude: string[];
}

const decode = (bytes: Uint8Array | undefined): string | undefined => (bytes === undefined ? undefined : new TextDecoder().decode(bytes));

const parentOf = (path: string, file: string): string => path.slice(0, -file.length).replace(/\/$/u, '');

// The places a library's marker may be: the top, a folder of it, or, for an R package, a library's
// folder in the layout that follows format 3
const isPyprojectPlace = (path: string): boolean => path === PYPROJECT || /^[^/]+\/pyproject\.toml$/u.test(path);
const isDescriptionPlace = (path: string): boolean => path === DESCRIPTION || /^[^/]+\/DESCRIPTION$/u.test(path) || /^logicbricks\/r\/[^/]+\/DESCRIPTION$/u.test(path);

/** The sample dagboards' files at the repo's top: dagboards/<title>.dgb, and their index. */
export const isDagboardFile = (path: string): boolean =>
  path === SAMPLES_INDEX || (path.startsWith(`${DAGBOARDS_FOLDER}/`) && path.endsWith(DGB_EXTENSION) && !path.slice(DAGBOARDS_FOLDER.length + 1).includes('/'));

const asObject = (text: string | undefined): Record<string, unknown> | undefined => {
  if (text === undefined) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
  } catch {
    return undefined;
  }
};

/**
 * The folder of each of `libraries` that a Python library is in, by name, as `read` gives the
 * markers' files: a pyproject.toml whose [tool.bricks] name is the library, the first by path where
 * two are, or settings.json's library.python, with pyenv.json's browserExclude.
 */
export async function pythonFolders(
  paths: readonly string[], read: (path: string) => Promise<Uint8Array | undefined>, libraries: readonly string[],
): Promise<Map<string, PythonFolder>> {
  const folders = new Map<string, PythonFolder>();
  for (const path of paths.filter(isPyprojectPlace).sort()) {
    let named;
    try {
      named = readPyproject(decode(await read(path)) ?? '');
    } catch {
      continue;
    }
    if (libraries.includes(named.name) && !folders.has(named.name)) {
      folders.set(named.name, { folder: parentOf(path, PYPROJECT), package: named.name, browserExclude: [...named.browserExclude] });
    }
  }
  if (paths.includes(SETTINGS)) {
    const library = asObject(decode(await read(SETTINGS)))?.library;
    const python = typeof library === 'object' && library !== null ? (library as Record<string, unknown>).python : undefined;
    if (typeof python === 'string' && libraries.includes(python) && !folders.has(python)) {
      const excluded = paths.includes(PYENV) ? asObject(decode(await read(PYENV)))?.browserExclude : undefined;
      const browserExclude = Array.isArray(excluded) ? excluded.filter((module): module is string => typeof module === 'string') : [];
      folders.set(python, { folder: PYTHON_FOLDER, package: python, browserExclude });
    }
  }
  return folders;
}

/** The folder of each of `libraries` that an R library is in, by name: the one whose DESCRIPTION's Package is it, the first by path. */
export async function rFolders(
  paths: readonly string[], read: (path: string) => Promise<Uint8Array | undefined>, libraries: readonly string[],
): Promise<Map<string, string>> {
  const folders = new Map<string, string>();
  for (const path of paths.filter(isDescriptionPlace).sort()) {
    const name = readDescription(decode(await read(path)) ?? '').Package;
    if (name !== undefined && libraries.includes(name) && !folders.has(name)) {
      folders.set(name, parentOf(path, DESCRIPTION));
    }
  }
  return folders;
}

/** A Python library's files in a repo, by their paths there, as its package's files are (libraryPackageFiles), and its marker's. */
export function pythonFiles(paths: readonly string[], { folder, package: pkg, browserExclude }: PythonFolder): string[] {
  const top = folder === '' ? '' : `${folder}/`;
  const empty = new Uint8Array();
  return libraryPackageFiles(new Map(paths.map((path) => [path, empty])), { folder, package: pkg, browserExclude }).map(({ path }) => `${top}${path}`);
}

/** An R library's files in a repo: its DESCRIPTION and NAMESPACE, and what's under its R/ and inst/, as R installs the package. */
export function rFiles(paths: readonly string[], folder: string): string[] {
  const top = folder === '' ? '' : `${folder}/`;
  return paths.filter((path) => {
    if (!path.startsWith(top)) return false;
    const rest = path.slice(top.length);
    return rest === DESCRIPTION || rest === 'NAMESPACE' || rest.startsWith('R/') || rest.startsWith('inst/');
  });
}

/**
 * The paths a default source of `libraries` reads of its repo: the markers that say where its
 * libraries are, those libraries' files, its sample dagboards and its libraries' metadata, which
 * `read` reads the markers of.
 */
export async function pickDefaultFiles(
  paths: readonly string[], read: (path: string) => Promise<Uint8Array | undefined>, libraries: readonly string[],
): Promise<string[]> {
  const python = await pythonFolders(paths, read, libraries);
  const r = await rFolders(paths, read, libraries);
  const markers = [...[...python.values()].map(({ folder }) => (folder === '' ? PYPROJECT : `${folder}/${PYPROJECT}`)), SETTINGS, PYENV];
  return [...new Set([
    ...markers.filter((path) => paths.includes(path)),
    ...[...python.values()].flatMap((folder) => pythonFiles(paths, folder)),
    ...[...r.values()].flatMap((folder) => rFiles(paths, folder)),
    ...paths.filter(isDagboardFile),
    ...libraries.map(libraryFilePath).filter((path) => paths.includes(path)),
  ])].sort();
}
