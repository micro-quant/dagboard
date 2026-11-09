// Where the repo layout keeps a workspace's files: the folder of the dagboards' `.dgb` files and
// their results, the gallery's index of sample dagboards, and a workspace brick's `.py` file in the
// package of the workspace's library, with the file names that keep any id, and the readers that
// give a dagboard's title and a brick's name back from a file's name and path.

import { titleFileName } from '../bundles.ts';
import { RepoLayoutError } from './errors.ts';

/** The folder of the dagboards' files. */
export const DAGBOARDS_FOLDER = 'dagboards';
/** The index of the sample dagboards a repo offers the gallery, such as the default library's. */
export const SAMPLES_INDEX = `${DAGBOARDS_FOLDER}/index.json`;
/** The end of a dagboard's file's name. */
export const DGB_EXTENSION = '.dgb';
/** The end of the file of a dagboard's results, which the user keeps with it. */
export const RESULTS_EXTENSION = '.results.json';
const INIT = '__init__.py';

/**
 * A file name for an id: its UTF-8 bytes, with letters, digits, `_`, `-` and `.` kept and every
 * other byte percent-encoded, as is a leading `.`, so the name is never hidden. Different ids
 * give different names, and decodeURIComponent gives the id back.
 */
export function fileName(id: string): string {
  let name = '';
  for (const byte of new TextEncoder().encode(id)) {
    const c = String.fromCharCode(byte);
    name += /[A-Za-z0-9_.-]/.test(c) && !(name === '' && c === '.') ? c : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return name;
}

/**
 * A brick's module path as a path in its package: its dotted parts as folders, each as fileName
 * keeps it, so `txt.uppercase` is `txt/uppercase`. Throws a RepoLayoutError for a name with an
 * empty part, or a part `__init__`, which no file can hold.
 */
export function modulePath(name: string): string {
  const parts = name.split('.');
  if (parts.some((part) => part === '' || part === '__init__')) {
    throw new RepoLayoutError(`the brick ${JSON.stringify(name)} can't be kept as a file: its name has an empty part, or __init__`);
  }
  return parts.map(fileName).join('/');
}

/** The path of the dagboard titled `title`'s `.dgb` file. */
export const dgbPath = (title: string): string => `${DAGBOARDS_FOLDER}/${titleFileName(title)}${DGB_EXTENSION}`;
/** The path of the file of the dagboard titled `title`'s results, when the user keeps them with it. */
export const resultsPath = (title: string): string => `${DAGBOARDS_FOLDER}/${titleFileName(title)}${RESULTS_EXTENSION}`;
/** The path of the workspace brick `name`'s code, in the package of the workspace's library. */
export const brickPath = (library: string, name: string): string => `${library}/${modulePath(name)}.py`;

/** The brick a `.py` path in the package holds, or undefined when no brick's name gives that path. */
export function brickOfPath(path: string): string | undefined {
  if (!path.endsWith('.py') || path.split('/').at(-1) === INIT) {
    return undefined;
  }
  try {
    const name = path.slice(0, -'.py'.length).split('/').map((part) => decodeURIComponent(part)).join('.');
    return `${modulePath(name)}.py` === path ? name : undefined;
  } catch {
    return undefined;
  }
}

/** The title a `.dgb` file's name gives, such as `prices` for `prices.dgb`, or undefined when no title's file has that name. */
export function titleOfDgbName(name: string): string | undefined {
  if (!name.endsWith(DGB_EXTENSION)) {
    return undefined;
  }
  const stem = name.slice(0, -DGB_EXTENSION.length);
  try {
    const title = decodeURIComponent(stem);
    return title !== '' && titleFileName(title) === stem ? title : undefined;
  } catch {
    return undefined;
  }
}
