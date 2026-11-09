// The runtimes' folders in a release: pyodide/<h>/ for the Pyodide host's assets and webr/<h>/
// for the webR host's, each named by a hash of its files, so new assets are a new folder and the
// files inside keep their names. A release keeps the folder of each environment release it held
// before, by the name in its assets, so that a workspace whose lock pins an earlier release runs it,
// and names each release's folder in a file of its own for the next release build.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isEnvironmentRelease } from '@microquant/contracts/repo-layout';
import { ENVIRONMENT_FILE } from '@microquant/pyodide-host/environment';
import { MANIFEST as WEBR_MANIFEST } from '@microquant/webr-host/plan';
import { hashFolder, releaseId } from '@microquant/release/build';
import { PYODIDE_PATH } from '../../vite/pyodide-assets.ts';
import { WEBR_PATH } from '../../vite/webr-assets.ts';

/** The file under the release's folder that names each environment release's folder, pyodide/<h>/, by the release's name. */
export const RELEASES_FILE = `${PYODIDE_PATH}releases.json`;

/** Each environment release's webR folder, webr/<h>/, by its name, for the next release build. */
export const WEBR_RELEASES_FILE = `${WEBR_PATH}releases.json`;

/** pyodide/<h>/ for the assets in `dir`. */
export async function pyodidePath(dir: string): Promise<string> {
  return `${PYODIDE_PATH}${releaseId(await hashFolder(dir)).slice(0, 16)}/`;
}

/** webr/<h>/ for the webR host's assets in `dir`. */
export async function webrPath(dir: string): Promise<string> {
  return `${WEBR_PATH}${releaseId(await hashFolder(dir)).slice(0, 16)}/`;
}

/** The environment release that the Pyodide host's assets in `dir` name in their environment.json, or undefined for assets that name none. */
export function environmentReleaseOf(dir: string): string | undefined {
  const file = join(dir, ENVIRONMENT_FILE);
  if (!existsSync(file)) {
    return undefined;
  }
  const { release } = JSON.parse(readFileSync(file, 'utf8')) as { release?: unknown };
  return typeof release === 'string' && isEnvironmentRelease(release) ? release : undefined;
}

/** The environment release that the webR host's assets in `dir` name in their webr.json, or undefined for assets that name none. */
export function webrReleaseOf(dir: string): string | undefined {
  const file = join(dir, WEBR_MANIFEST);
  if (!existsSync(file)) {
    return undefined;
  }
  const { release } = JSON.parse(readFileSync(file, 'utf8')) as { release?: unknown };
  return typeof release === 'string' && isEnvironmentRelease(release) ? release : undefined;
}

// Where a release keeps a runtime's folders, each named by its hash, the file that names each
// release's, and how a folder names its release
interface ReleaseFolders {
  root: string;
  file: string;
  releaseOf: (dir: string) => string | undefined;
}

const PYODIDE_FOLDERS: ReleaseFolders = { root: PYODIDE_PATH, file: RELEASES_FILE, releaseOf: environmentReleaseOf };
const WEBR_FOLDERS: ReleaseFolders = { root: WEBR_PATH, file: WEBR_RELEASES_FILE, releaseOf: webrReleaseOf };

/**
 * The earlier environment releases' folders that the release in `previous` holds, by name:
 * those its RELEASES_FILE names, and each other folder pyodide/<h>/ by its environment.json, but
 * `current`, the new build's, which its folder `path` holds. A release whose name the new build has
 * too, in another folder, is the new build's, as `warn` says. Folders that name no release, from
 * before releases had names, stay behind, since no workspace pins them.
 */
export const earlierReleases = (previous: string, path: string, current: string | undefined, warn: (message: string) => void = console.warn): Record<string, string> =>
  keptFolders(PYODIDE_FOLDERS, previous, path, current, warn);

/**
 * The earlier environment releases' webR folders that the release in `previous` holds, by name,
 * as earlierReleases() finds the Pyodide host's: by WEBR_RELEASES_FILE and each folder
 * webr/<h>/'s webr.json, but `current`'s, the new build's, which `path` holds, if it has webR's assets.
 */
export const earlierWebRReleases = (previous: string, path: string | undefined, current: string | undefined, warn: (message: string) => void = console.warn): Record<string, string> =>
  keptFolders(WEBR_FOLDERS, previous, path ?? '', current, warn);

function keptFolders({ root: under, file, releaseOf }: ReleaseFolders, previous: string, path: string, current: string | undefined, warn: (message: string) => void): Record<string, string> {
  const root = join(previous, under);
  if (!existsSync(root)) {
    return {};
  }
  const found: Record<string, string> = {};
  for (const entry of readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory()).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const folder = `${under}${entry.name}/`;
    const release = releaseOf(join(previous, folder));
    if (release !== undefined) {
      found[release] = folder;
    }
  }
  // The folder the previous build named for each release, where it holds it still
  const named = existsSync(join(previous, file)) ? JSON.parse(readFileSync(join(previous, file), 'utf8')) as Record<string, unknown> : {};
  for (const [release, folder] of Object.entries(named)) {
    if (typeof folder === 'string' && found[release] !== undefined && releaseOf(join(previous, folder)) === release) {
      found[release] = folder;
    }
  }
  if (current !== undefined && found[current] !== undefined) {
    if (found[current] !== path) {
      warn(`${current} was built again: its folder is now ${path}, not ${found[current]}`);
    }
    delete found[current];
  }
  return Object.fromEntries(Object.entries(found).filter(([, folder]) => folder !== path).sort(([a], [b]) => (a < b ? -1 : 1)));
}
