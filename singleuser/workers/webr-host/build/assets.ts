// Builds the webR host's assets: the static folder a host starts webR from, which the app
// serves at webr/, or webr/<h>/ in its release, and loads only when the first R brick runs.
//   npm run build:assets --workspace @microquant/webr-host [-- --out <dir>]
// build/plan.ts says what goes in: webR's runtime, unmodified, from its release's tarball on GitHub,
// R's recommended packages, as webR's package repository builds them, in packages/, the R
// bridge's files from common/workers/r/R/, R's brick libraries, read from the default library's
// release (@microquant/pyodide-host/library): from the source packages of them that
// userlibs/release/release.py writes, or from a published release's unpacked folders, whose
// archives the build fetches first (npm run fetch:libraries), the managed R environment in environment.json, and the licence texts of webR and R, each file from
// outside checked against its SHA-256. A library that declares a package off the environment fails
// the build. The downloads are kept in .build/, so a later build reads them from there. <dir> is
// dist/ by default, and is emptied first. The manifest, webr.json, says what the folder holds: the
// environment release it's part of, Python's and R's, webR's and R's versions, R's
// packages, and each file's SHA-256. It needs curl and tar, and, for the tree's release, python3, a
// CPython 3.11 or later, or the one the PYTHON environment variable names. Relative paths are from the folder npm was run in.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildRPackages, fetchDefaultSources } from '@microquant/pyodide-host/library';
import { ENVIRONMENT_RELEASE } from '@microquant/pyodide-host/plan';
import type { RLibrary } from '@microquant/r-bridge/library';
import { ENVIRONMENT_FILE } from '../src/environment.ts';
import { R_PACKAGES, R_VERSION, WEBR_VERSION } from '../src/runtime.ts';
import {
  BRIDGE_FOLDER, BRIDGE_SOURCES, LIBRARIES, LICENSE_TEXTS, MANIFEST, PACKAGE, PACKAGES_FOLDER, type Pinned, R_PACKAGE_FILES, rEnvironment, RUNTIME_FILES, WEBR,
} from './plan.ts';

const USAGE = 'Usage: npm run build:assets --workspace @microquant/webr-host [-- --out <dir>]';

/** Where the downloads are kept between builds. */
export const CACHE = join(PACKAGE, '.build');

/** What webr.json holds. */
export interface Manifest {
  /** The environment release, Python's and R's, such as py-2026.10: @microquant/pyodide-host's ENVIRONMENT_RELEASE. */
  release: string;
  webr: string;
  r: string;
  packages: { name: string; version: string }[];
  /** Each file's SHA-256, in hex, by its path in the folder. */
  files: Record<string, string>;
}

/** Reads `[--out <dir>]`, with a relative path from `cwd`. */
export function parseArgs(argv: string[], cwd: string): { out: string } {
  if (argv.length === 0) {
    return { out: join(PACKAGE, 'dist') };
  }
  if (argv.length !== 2 || argv[0] !== '--out') {
    throw new Error(USAGE);
  }
  return { out: resolve(cwd, argv[1]!) };
}

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

function run(command: string, args: string[]): void {
  const result = spawnSync(command, args, { stdio: ['ignore', 'inherit', 'inherit'] });
  if (result.error || result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed: ${result.error?.message ?? `exit ${result.signal ?? result.status}`}`);
  }
}

/** The file at `pin.url`, kept in `cache` as `name`: downloaded unless it's there, and checked against its SHA-256 either way. */
export function download(pin: Pinned, name: string, cache = CACHE, log: (line: string) => void = console.error): string {
  const file = join(cache, name);
  if (!existsSync(file)) {
    mkdirSync(cache, { recursive: true });
    log(`Downloading ${pin.url}`);
    run('curl', ['-fsSL', '--retry', '4', '-o', `${file}.tmp`, pin.url]);
    renameSync(`${file}.tmp`, file);
  }
  const actual = sha256(readFileSync(file));
  if (actual !== pin.sha256) {
    rmSync(file, { force: true });
    throw new Error(`${pin.url} has SHA-256 ${actual}, not ${pin.sha256}, so the build won't use it`);
  }
  return file;
}

/** The files under `dir`, by their paths in it, sorted. */
function filesUnder(dir: string, from = dir): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory() ? filesUnder(join(dir, entry.name), from) : [relative(from, join(dir, entry.name))]))
    .sort();
}

/** The R libraries, from their source packages, which `python` writes with release.py in a temporary folder. */
function rLibraries(python: string): RLibrary[] {
  const tmp = mkdtempSync(join(tmpdir(), 'webr-r-packages-'));
  try {
    return buildRPackages(python, join(tmp, 'r'));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** Builds the assets into `out`, which it empties first, and gives their manifest. `python` writes the R libraries' source packages. */
export function buildAssets(
  out: string,
  { cache = CACHE, log = console.error, python = process.env.PYTHON || 'python3' }: { cache?: string; log?: (line: string) => void; python?: string } = {},
): Manifest {
  // Refuses a library that declares a package off the environment
  const libraries = rLibraries(python);
  const environment = rEnvironment(libraries);
  const tarball = download(WEBR, `webr-${WEBR.version}.tar.gz`, cache, log);
  const texts = LICENSE_TEXTS.map((pin) => ({ file: pin.file, path: download(pin, `${WEBR.version}-${pin.file}`, cache, log) }));
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  // The tarball's folder is webr-<version>/; macOS's tar left extended headers that GNU tar warns of
  const folder = `webr-${WEBR.version}`;
  const extract = spawnSync('tar', ['-xzf', tarball, '-C', out, '--strip-components=1', ...RUNTIME_FILES.map((file) => `${folder}/${file}`)], {
    stdio: ['ignore', 'inherit', 'pipe'],
    encoding: 'utf8',
  });
  if (extract.error || extract.status !== 0) {
    throw new Error(`tar couldn't unpack ${tarball}: ${extract.stderr.split('\n').filter((line) => !line.includes('unknown extended header')).join('\n')}`);
  }
  for (const { file, path } of texts) {
    copyFileSync(path, join(out, file));
  }
  mkdirSync(join(out, BRIDGE_FOLDER));
  for (const file of readdirSync(BRIDGE_SOURCES).filter((name) => name.endsWith('.R'))) {
    copyFileSync(join(BRIDGE_SOURCES, file), join(out, BRIDGE_FOLDER, file));
  }
  writeFileSync(join(out, LIBRARIES), `${JSON.stringify(libraries)}\n`);
  writeFileSync(join(out, ENVIRONMENT_FILE), `${JSON.stringify(environment, null, 2)}\n`);
  mkdirSync(join(out, PACKAGES_FOLDER));
  for (const pkg of R_PACKAGE_FILES) {
    copyFileSync(download(pkg, pkg.file, cache, log), join(out, PACKAGES_FOLDER, pkg.file));
    // A licence the package carries itself, which the app's licences file shows beside it
    if ('inArchive' in pkg.licenseText) {
      const text = spawnSync('tar', ['-xzOf', join(out, PACKAGES_FOLDER, pkg.file), pkg.licenseText.inArchive], { maxBuffer: 1 << 24 });
      if (text.error || text.status !== 0 || text.stdout.length === 0) {
        throw new Error(`tar couldn't read ${pkg.licenseText.inArchive} from ${pkg.file}: ${text.error?.message ?? `exit ${text.status}`}`);
      }
      writeFileSync(join(out, PACKAGES_FOLDER, `${pkg.name}-${basename(pkg.licenseText.inArchive)}`), text.stdout);
    }
  }
  const files = Object.fromEntries(filesUnder(out).map((path) => [path, sha256(readFileSync(join(out, path)))]));
  const manifest: Manifest = { release: ENVIRONMENT_RELEASE, webr: WEBR_VERSION, r: R_VERSION, packages: R_PACKAGES.map((pkg) => ({ ...pkg })), files };
  writeFileSync(join(out, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
  const bytes = Object.keys(files).reduce((total, path) => total + statSync(join(out, path)).size, 0);
  log(`webR ${WEBR_VERSION}, with R ${R_VERSION}, is in ${out}: ${Object.keys(files).length} files, ${(bytes / 2 ** 20).toFixed(1)} MiB`);
  return manifest;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { out } = parseArgs(process.argv.slice(2), process.env.INIT_CWD ?? process.cwd());
    // The pinned releases' archives, which the R libraries come from where the release is one
    await fetchDefaultSources();
    // npm runs scripts in this package's folder, and says in INIT_CWD where it was run
    buildAssets(out);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}
