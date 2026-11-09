// A default source's archive (default.ts): reading it from the pin's URL, checking it against the
// pin's SHA-256, and picking from it the samples' dagboards and index, the libraries' files and the
// libraries' folders.

import { DAGBOARDS_FOLDER, DGB_EXTENSION, dgbPath, SAMPLES_INDEX } from '@microquant/contracts/repo-layout';
import type { DefaultSourcePin, SourceSample } from '@microquant/contracts/sources';
import { unzip } from '../../bundles/files.ts';
import type { Fetch } from '../../registry/library.ts';
import { readSamples } from '../samples.ts';
import { isDescription, isPyproject, libraryFolders, rLibraryFolders } from './folders.ts';

/** Where a default source's archive holds its libraries' files, each `<name>.json`. */
export const LIBRARIES_FOLDER = '.dagboard/libraries';

// What the app read of a source's archive: its dagboards' files, by path, its libraries' files, by
// name, the folder of each library the pin holds whose pyproject.toml names it, with its
// browser-exclude, the folder of each whose DESCRIPTION's Package is it, the files of those
// folders, by path, and when
export interface Read {
  dagboards: Map<string, Uint8Array>;
  samples: SourceSample[];
  libraries: Map<string, Uint8Array>;
  folders: Map<string, { folder: string; browserExclude: string[] }>;
  rFolders: Map<string, string>;
  files: Map<string, Uint8Array>;
  lastRead: string;
}

/**
 * The dagboards and samples of a default source's archive, its libraries' files, by name, the
 * folder of each library the pin holds whose pyproject.toml names it, and of each whose
 * DESCRIPTION's Package is it, with those folders' files, which `fetch` reads from the pin's URL, once its SHA-256 is the pin's. Rejects when the archive
 * can't be read, or isn't the one pinned.
 */
export async function readArchive(pin: DefaultSourcePin, fetch: Fetch): Promise<Omit<Read, 'lastRead'>> {
  const response = await fetch(pin.url);
  if (!response.ok) {
    throw new Error(`could not read ${pin.url}: ${response.status} ${response.statusText}`.trimEnd());
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  const digest = await sha256Hex(bytes);
  if (digest !== pin.sha256) {
    throw new Error(`${pin.url} isn't the archive of ${pin.repo} at ${pin.ref} that the app pins: its SHA-256 is ${digest}, not ${pin.sha256}`);
  }
  const files = unzip(bytes, (path) => isDagboardFile(path) || libraryOfPath(path) !== undefined || isPyproject(path) || isDescription(path));
  const dagboards = new Map([...files].filter(([path]) => isDagboardFile(path)));
  const libraries = new Map([...files].flatMap(([path, file]) => {
    const name = libraryOfPath(path);
    return name === undefined ? [] : [[name, file] as const];
  }));
  const folders = libraryFolders(files, pin.libraries);
  const rFolders = rLibraryFolders(files, pin.libraries);
  const prefixes = [...[...folders.values()].map(({ folder }) => folder), ...rFolders.values()].map((folder) => (folder === '' ? '' : `${folder}/`));
  const code = prefixes.length === 0 ? new Map<string, Uint8Array>() : unzip(bytes, (path) => prefixes.some((prefix) => path.startsWith(prefix)));
  const index = dagboards.get(SAMPLES_INDEX);
  return { dagboards, samples: index === undefined ? [] : readSamples(index, (id) => dagboards.has(dgbPath(id))), libraries, folders, rFolders, files: code };
}

// The samples' files, dagboards/<title>.dgb and their index, at the archive's top, as the
// libraries' folders keep them
const isDagboardFile = (path: string): boolean =>
  path === SAMPLES_INDEX || (path.startsWith(`${DAGBOARDS_FOLDER}/`) && path.endsWith(DGB_EXTENSION) && !path.slice(DAGBOARDS_FOLDER.length + 1).includes('/'));

/** A library's file in a default source's archive, `.dagboard/libraries/<name>.json`. */
export const libraryFilePath = (name: string): string => `${LIBRARIES_FOLDER}/${name}.json`;

// The library whose file `path` is in an archive, or undefined for any other file
function libraryOfPath(path: string): string | undefined {
  const name = path.startsWith(`${LIBRARIES_FOLDER}/`) && path.endsWith('.json') ? path.slice(LIBRARIES_FOLDER.length + 1, -'.json'.length) : '';
  return name === '' || name.includes('/') ? undefined : name;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
  return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
