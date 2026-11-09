// Where the repo layout keeps each of its parts, and what a path of it names: the dagboard whose
// file it is, or the brick whose code or metadata it holds.

import { titleFileName } from '@microquant/contracts/bundles';
import { brickOfPath, modulePath as layoutModulePath } from '@microquant/contracts/repo-layout';
import { REPO_WIDGETS } from '@microquant/contracts/widget-packages';
import { invalid } from '../files.ts';
import { layoutError } from './encoding.ts';

export { brickOfPath, titleFileName };

export const PYPROJECT = 'pyproject.toml';
export const README = 'README.md';
export const GITIGNORE = '.gitignore';
export const LOCK = '.dagboard/lock.json';
/** The git objects of the commits an export's dagboards pin. */
export const PINNED_PACK = '.dagboard/git/pinned.pack';
/** The git objects of the user's own commits that a workspace's dagboards pin, in the place it's kept. */
export const FORKS_PACK = '.dagboard/git/forks.pack';
export const REPO_USER_SETTINGS = '.dagboard/settings/user.json';
export const REPO_APPEARANCE = '.dagboard/settings/appearance.json';
/** The package's marker, in its folder and each folder of it that holds bricks. */
export const INIT = '__init__.py';

export const DAGBOARDS = 'dagboards/';
export const DGB = '.dgb';
export const RESULTS = '.results.json';
export const SNAPSHOTS = '.dagboard/snapshots/';
const METADATA = '.dagboard/bricks/';
export const DATA = 'data/';

/**
 * Whether a path of a repo is in the workspace's own folders, whose files are all the workspace's,
 * with `library` its brick library's: a file there that the workspace doesn't write is one it no
 * longer has, which a push deletes.
 */
export const ownedPath = (library: string, path: string): boolean =>
  [DAGBOARDS, '.dagboard/', DATA, REPO_WIDGETS, `${library}/`].some((folder) => path.startsWith(folder));

/** Where the repo keeps each of its parts, from a dagboard's title, a brick's name or a data file's path. */
export const dgbPath = (title: string): string => `${DAGBOARDS}${titleFileName(title)}${DGB}`;
export const resultsPath = (title: string): string => `${DAGBOARDS}${titleFileName(title)}${RESULTS}`;
export const repoSnapshotPath = (title: string): string => `${SNAPSHOTS}${titleFileName(title)}.json`;
export const brickPath = (library: string, name: string): string => `${library}/${modulePath(name)}.py`;
export const metadataPath = (name: string): string => `${METADATA}${modulePath(name)}.json`;
export const repoDataPath = (path: string): string => `${DATA}${path}`;

/**
 * A brick's module path as a path in its package: its dotted parts as folders, each as fileName
 * keeps it, so `txt.uppercase` is `txt/uppercase` (@microquant/contracts/repo-layout). Throws
 * INVALID_ARGUMENT for a name with an empty part, or a part `__init__`, which no file can hold.
 */
export function modulePath(name: string): string {
  return layoutError(() => layoutModulePath(name));
}

/** The title of the dagboard whose `.dgb`, results or snapshot file is at `path`, or undefined when no title's file is there. */
export function titleOf(path: string): string | undefined {
  return titleOfPath(path, DAGBOARDS, DGB) ?? titleOfPath(path, DAGBOARDS, RESULTS) ?? titleOfPath(path, SNAPSHOTS, '.json');
}

/** The brick whose metadata `.dagboard/bricks/` keeps at `path`, or undefined when none's is kept there. */
export function metadataBrick(path: string): string | undefined {
  return path.startsWith(METADATA) && path.endsWith('.json') ? brickOfPath(`${path.slice(METADATA.length, -'.json'.length)}.py`) : undefined;
}

/** The title a dagboard's file name gives, or undefined when no title's file has that name. */
export function titleOfPath(path: string, prefix: string, suffix: string): string | undefined {
  if (!path.startsWith(prefix) || !path.endsWith(suffix) || path.slice(prefix.length).includes('/')) {
    return undefined;
  }
  try {
    const title = decodeURIComponent(path.slice(prefix.length, -suffix.length));
    return title !== '' && titleFileName(title) === path.slice(prefix.length, -suffix.length) ? title : undefined;
  } catch {
    return undefined;
  }
}

/** Checks a data file's path is relative, with every part a name, so extracting the zip writes inside its folder. Throws INVALID_ARGUMENT otherwise. */
export function checkDataPath(path: string): void {
  if (path.split('/').some((part) => part === '' || part === '.' || part === '..') || path.includes('\\')) {
    throw invalid(`${JSON.stringify(`${DATA}${path}`)} isn't a path inside ${DATA}`);
  }
}
