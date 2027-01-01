// Writes release.json over a folder: each file's path, size and SHA-256, with whether
// its name holds its hash, whether a window needs it before it switches, and whether it's cached
// only when first fetched, as the caller says, and the external files the caller lists,
// outside the app's origin, by their https URLs, such as Pyodide's own files on jsDelivr,
// and the host's own pages beside it, which the Service Worker leaves to the network.

import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { parseRelease, RELEASE_FILE, RELEASE_FORMAT, type Release, type ReleaseFile } from '../src/protocol.ts';

export interface ReleaseOptions {
  /** The code the release was built from. */
  build: string;
  /** The workspace store's schema version. */
  schema: number;
  /** Whether a file's name holds its hash. Default: no file's. */
  immutable?: (path: string) => boolean;
  /** Whether a window needs a file before it switches to the release. Default: every file. */
  install?: (path: string) => boolean;
  /** Whether a file that isn't installed is cached only when first fetched, not in the background. Default: no file. */
  lazy?: (path: string) => boolean;
  /** Whether the release lists a file. Default: every file but release.json and the .br files. */
  include?: (path: string) => boolean;
  /** Files outside the folder and the app's origin, each by its https URL as its path, marked by the caller. Default: none. */
  external?: readonly ReleaseFile[];
  /** For the external files under a folder's URL, a second folder with the same files, by the first's URL. Default: none. */
  fallbacks?: Record<string, string>;
  /** The host's own pages beside the release, each a folder ending in `/`, which `include` leaves out. Default: none. */
  pages?: readonly string[];
  /** Default: releaseId() of the files. */
  id?: string;
}

/**
 * Writes `dir`/release.json, listing every file in `dir` but release.json itself and the .br
 * files beside them (build/brotli.ts), and the external files, and gives the release. The folder
 * needs an app.html, or an index.html where the host has no landing page, which navigations get.
 * The same folder gives the same bytes.
 */
export async function writeRelease(dir: string, options: ReleaseOptions): Promise<Release> {
  const { build, schema, immutable = () => false, install = () => true, lazy = () => false, include = () => true, external = [], fallbacks = {}, pages = [] } = options;
  const own = (await hashFolder(dir, (path) => path !== RELEASE_FILE && !path.endsWith('.br') && include(path)))
    .map((file): ReleaseFile => ({ ...file, immutable: immutable(file.path), install: install(file.path), ...(lazy(file.path) ? { lazy: true } : {}) }));
  const files = [...own, ...external].sort((a, b) => compare(a.path, b.path));
  const release = parseRelease({ format: RELEASE_FORMAT, id: options.id ?? releaseId(files), build, schema, files, fallbacks, pages });
  await writeFile(join(dir, RELEASE_FILE), formatRelease(release));
  return release;
}

/**
 * A release's default id: the SHA-256 of its files' `<sha256>  <path>` lines, as sha256sum writes
 * them, sorted by path. A rebuild of the same files is then the same release.
 */
export function releaseId(files: readonly Pick<ReleaseFile, 'path' | 'sha256'>[]): string {
  const lines = [...files].sort((a, b) => compare(a.path, b.path)).map((file) => `${file.sha256}  ${file.path}\n`);
  return createHash('sha256').update(lines.join('')).digest('hex');
}

/** release.json's text: the release's fields, then its files one per line, then its fallbacks, if any. */
export function formatRelease({ files, fallbacks, ...head }: Release): string {
  const fields = JSON.stringify(head, null, 2).slice(0, -2);
  const lines = files.map(({ path, size, sha256, immutable, install, lazy }) =>
    `    ${JSON.stringify({ path, size, sha256, immutable, install, ...(lazy ? { lazy } : {}) })}`);
  const tail = fallbacks === undefined ? '' : `,\n  "fallbacks": ${JSON.stringify(fallbacks, null, 2).replace(/\n/g, '\n  ')}`;
  return `${fields},\n  "files": [${lines.length ? `\n${lines.join(',\n')}\n  ` : ''}]${tail}\n}\n`;
}

/** The path, size and SHA-256 of each file under `dir` that `include` takes, sorted by path. */
export async function hashFolder(dir: string, include: (path: string) => boolean = () => true): Promise<Pick<ReleaseFile, 'path' | 'size' | 'sha256'>[]> {
  const files: Pick<ReleaseFile, 'path' | 'size' | 'sha256'>[] = [];
  for (const path of (await listFiles(dir)).filter(include)) {
    const body = await readFile(join(dir, path));
    files.push({ path, size: body.length, sha256: createHash('sha256').update(body).digest('hex') });
  }
  return files;
}

/** The files under `dir`, as paths from it with `/` between folders, sorted. */
export async function listFiles(dir: string): Promise<string[]> {
  const paths: string[] = [];
  const walk = async (folder: string): Promise<void> => {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const full = join(folder, entry.name);
      const path = relative(dir, full).split(sep).join('/');
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile()) {
        paths.push(path);
      } else {
        throw new Error(`${path} is a ${entry.isSymbolicLink() ? 'symbolic link' : 'special file'}: a release holds plain files`);
      }
    }
  };
  await walk(dir);
  return paths.sort(compare);
}

// By UTF-16 code units, as the files are listed whatever the locale
function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
