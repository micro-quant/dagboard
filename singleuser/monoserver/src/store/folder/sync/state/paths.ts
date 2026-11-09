// Where the folder keeps things, and the helpers that map and compare its paths.

import { resultsPath, titleOf } from '../../../../bundles/repo.ts';

// Where things are kept, by path or path prefix
export const DAGBOARDS = 'dagboards/';
export const SNAPSHOTS = '.dagboard/snapshots/';
export const METADATA = '.dagboard/bricks';
export const DATA = 'data/';
// Where an earlier release kept each widget's package file
export const PACKAGES = '.dagboard/widgets/';
// Format 1's folders, which only it keeps
export const FORMAT_1 = ['functions', 'snapshots', 'settings'];

// Where conflicts/<time>/ keeps a copy of a path's file: a snapshot's with its dagboard's, as the
// results kept with a dagboard are, so no copy is in a hidden folder
export function keptPlace(path: string): string {
  const title = path.startsWith(SNAPSHOTS) ? titleOf(path) : undefined;
  return title === undefined ? path : resultsPath(title);
}

// The path a dagboard's snapshot is synced by
export const snapshotOf = (path: string): string => `${SNAPSHOTS}${path.slice(DAGBOARDS.length, -'.dgb'.length)}.json`;

// Whether a file in dagboards/ is one of format 1's: a dagboard's .json, which format 2 never writes
export const keptByFormat1 = (path: string): boolean => path.endsWith('.json') && !path.endsWith('.results.json');

// Paths that macOS and Windows take for the same: by case and Unicode normalization
export const fold = (path: string): string => path.normalize('NFC').toLowerCase();

// The folders a path is in, outermost first: `a/b/c.py` is in `a` and `a/b`
export const foldersOf = (path: string): string[] => path.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('/'));
