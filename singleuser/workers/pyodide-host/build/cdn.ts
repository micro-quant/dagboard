// The assets of a release that takes Pyodide's own files from jsDelivr, made from the
// assets that build/assets.ts writes: the same folder without Pyodide's core, standard library and
// packages, and a lock that names those packages by their URLs in jsDelivr's copy of the pinned
// release, never `latest`, with the release's own SHA-256, which Pyodide checks. The lock, the
// libraries' files and the wheels the build makes stay. It gives every external file with its size
// and SHA-256, taken from the files the repo already pins, not from the CDN: the core and the
// standard library from the npm package, whose integrity package-lock.json pins and whose files are
// the release's, and the packages from bridge-core-pyodide's folder, which fetch.ts checked against the release's
// lock. The release lists them, so the Service Worker and the window check each one before use.

import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { lockFile, PACKAGE_DIR, PYODIDE_VERSION } from '@microquant/bridge-core-pyodide';
import { PYODIDE_CDN_ORIGIN } from '@microquant/contracts/mcp-app';
import type { Lockfile } from 'pyodide';

/** jsDelivr's copy of the pinned Pyodide release's full build. */
export const CDN_URL = `${PYODIDE_CDN_ORIGIN}/pyodide/v${PYODIDE_VERSION}/full/`;

/** Where the files the release pins are: the npm package's core, and the release's packages in bridge-core-pyodide's folder. */
export const PINNED_FOLDERS = { core: dirname(createRequire(import.meta.url).resolve('pyodide/package.json')), packages: PACKAGE_DIR };

/** Pyodide's own files that loadPyodide fetches from its folder besides the packages: its module, WebAssembly and standard library. */
export const CORE_FILES = ['pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip'];

/** A file that the release takes from outside the app. */
export interface ExternalFile {
  /** Its name in the folder. */
  name: string;
  url: string;
  size: number;
  /** In lower-case hex. */
  sha256: string;
}

export interface CdnOptions {
  /** The folder's URL, ending in `/`. Default: CDN_URL. */
  url?: string;
  /** Where the core's files are. Default: the npm package's folder. */
  core?: string;
  /** Where the release's packages are. Default: bridge-core-pyodide's folder. */
  packages?: string;
  /** The release's lock. Default: the npm package's. */
  lock?: Lockfile;
}

const hashOf = (body: Buffer): string => createHash('sha256').update(body).digest('hex');

/**
 * Writes into `out`, emptied first, the assets in `assets` for a release that takes Pyodide's own
 * files from the folder at `url`, and gives those files, sorted by name.
 */
export function cdnAssets(assets: string, out: string, options: CdnOptions = {}): ExternalFile[] {
  const { url = CDN_URL, core = PINNED_FOLDERS.core, packages = PINNED_FOLDERS.packages, lock: release = lockFile() } = options;
  if (!/^https:\/\/[^?#]+\/$/.test(url)) {
    throw new Error(`Pyodide's folder must be an https URL ending in /: ${url}`);
  }
  const lock = JSON.parse(readFileSync(join(assets, 'pyodide-lock.json'), 'utf8')) as Lockfile;
  const external: ExternalFile[] = [];
  const add = (name: string, path: string, expected?: string): void => {
    if (!existsSync(path)) {
      throw new Error(`${path} isn't there: run npm run fetch --workspace @microquant/bridge-core-pyodide`);
    }
    const body = readFileSync(path);
    const sha256 = hashOf(body);
    if (expected !== undefined && sha256 !== expected) {
      throw new Error(`${path} isn't the release's ${name}: its SHA-256 is ${sha256}, not ${expected}`);
    }
    external.push({ name, url: `${url}${name}`, size: body.length, sha256 });
  };
  for (const name of CORE_FILES) {
    add(name, join(core, name));
  }
  const entries = Object.fromEntries(Object.entries(lock.packages).map(([name, entry]) => {
    // Pyodide's own packages are the release's files, by name; the wheels the build makes aren't in its lock
    const own = release.packages[name];
    if (own === undefined || own.file_name !== entry.file_name) {
      return [name, entry];
    }
    add(own.file_name, join(packages, own.file_name), own.sha256);
    return [name, { ...entry, file_name: `${url}${own.file_name}`, sha256: own.sha256 }];
  }));

  const leave = new Set(external.map((file) => file.name));
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  cpSync(assets, out, { recursive: true, filter: (from) => !leave.has(relative(assets, from)) });
  writeFileSync(join(out, 'pyodide-lock.json'), `${JSON.stringify({ ...lock, packages: entries }, null, 2)}\n`);
  return external.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
