// The default library's release, which the assets take the brick libraries from, and the app and
// the site their samples: each library's wheel, or an R library's source package, and version,
// and the samples. LIBRARY_RELEASE, in library/sources.ts, is the one place that says where the
// release comes from. It has two kinds:
// - `tree`: this commit's libraries and samples, in userlibs/, which the library's own script,
//   userlibs/release/release.py, builds;
// - `release`: the published releases of the libraries' repos that the app's default-sources.json
//   names, each by its tag and the SHA-256 of its source archive, source.zip, the repo's libraries
//   and samples in the repo's own layout. fetchDefaultSources() (npm run fetch:libraries) fetches
//   each archive from the release's public download URL, checks it against the pin and keeps it
//   in a cache at the repo's root, by its SHA-256, so npm ci keeps it and a build fetches it once.
//   Whatever reads the release then unpacks the archives from the cache, synchronously, into one
//   folder in the layout libraryFolders() reads, the first time it's read, so that the source
//   stays a plain value that a module can read as it loads. pip builds the wheels from the
//   unpacked folders, and the R libraries are read from theirs.
//
// The release's parts are in library/: where it comes from (sources.ts), fetching its archives
// (fetch.ts), reading a zip (zip.ts), unpacking the archives (unpack.ts) and reading what it holds
// (released.ts). This module builds it, and exports the parts' names, which the hosts' builds,
// the app's and the tests import from here.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RLibrary } from '@microquant/r-bridge/library';
import { readRLibrary } from '@microquant/r-bridge/read-library';
import { plannedRLibraries, releasedLibraries, releasedRLibraries, type ReleasedLibrary } from './library/released.ts';
import { LIBRARY_RELEASE, type LibrarySource } from './library/sources.ts';

export {
  cachedArchive,
  DEFAULT_SOURCES_CACHE,
  DEFAULT_SOURCES_FILE,
  FETCH_COMMAND,
  LIBRARIES_CACHE,
  LIBRARY_RELEASE,
  type LibrarySource,
  type PinnedArchive,
  pinnedRelease,
  readPins,
  type ReleaseSource,
  SOURCE_ARCHIVE,
  type TreeSource,
  treeSource,
} from './library/sources.ts';
export { downloadArchive, fetchDefaultSources, type FetchDefaultSourcesOptions, type FetchOptions, keepArchive, sourceArchiveUrl } from './library/fetch.ts';
export { readZip, type ZipFile } from './library/zip.ts';
export { type UnpackedArchive, unpackRelease } from './library/unpack.ts';
export {
  libraryFolders,
  plannedRLibraries,
  projectValue,
  releasedLibraries,
  type ReleasedLibrary,
  releasedRLibraries,
  releasedSamples,
  rLibraryFolder,
} from './library/released.ts';

/** What release.py's build writes in manifest.json (userlibs/release/README.md). */
export interface Manifest {
  format: string;
  version: string;
  commit: string;
  dirty: boolean;
  previous: { tag: string; version: string | null; commit: string } | null;
  /** Each library's wheel, or an R library's source package, <Package>_<Version>.tar.gz */
  libraries: ({ name: string; distribution: string; sha256: string } & ({ wheel: string } | { package: string }))[];
  /** Each sample's file, by its path in the release, such as dagboards/index.json */
  samples: { path: string; sha256: string }[];
  bricks: { added: string[]; changed: string[]; removed: string[] };
}

/**
 * A release built into a folder: each library's wheel by its distribution, and its R libraries.
 * The tree's has the manifest its script writes; a published release's manifest is its own asset,
 * which its source archive doesn't hold.
 */
export interface Release {
  manifest?: Manifest;
  wheels: Map<string, string>;
  rLibraries: RLibrary[];
}

export const MANIFEST_FORMAT = 'library-release/1';

function runScript(python: string, args: string[]): void {
  const result = spawnSync(python, args, { stdio: ['ignore', 'inherit', 'inherit'] });
  if (result.error || result.status !== 0) {
    throw new Error(`${python} ${args.join(' ')} failed: ${result.error?.message ?? `exit ${result.signal ?? result.status}`}`);
  }
}

/**
 * Builds the release into `out`, an empty folder, with `python`, a CPython 3.11 or later whose pip
 * builds the wheels.
 * - The tree's: with its script, and checks it holds the wheels of releasedLibraries() and the
 *   source packages of plannedRLibraries(), at their versions. A build of the app is no release,
 *   so it lists the bricks changed since HEAD, not since the previous release: that works in CI's
 *   shallow clones, and whether or not the version moved.
 * - A published release's: each library's wheel with pip wheel --no-deps of its unpacked folder,
 *   as the repos' release scripts build it, and the R libraries read from their folders, which
 *   needs neither the script nor git.
 */
export function buildRelease(python: string, out: string, source: LibrarySource = LIBRARY_RELEASE): Release {
  if (source.kind === 'release') {
    mkdirSync(out, { recursive: true });
    const wheels = new Map(releasedLibraries(source).map((library) => [library.distribution, buildLibraryWheel(python, library, out)] as const));
    return { wheels, rLibraries: releasedRLibraries(source) };
  }
  runScript(python, [source.script, 'build', '--out', out, '--python', python, '--since', 'HEAD']);
  const manifest = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8')) as Manifest;
  return { manifest, wheels: releaseWheels(manifest, out, releasedLibraries(source)), rLibraries: releaseRLibraries(manifest, out, plannedRLibraries(source)) };
}

/**
 * Builds `library`'s wheel into `out` with `python`'s pip wheel --no-deps, and gives its path.
 * Throws unless pip made one wheel, whose name starts with the library's distribution, as a
 * wheel's file name writes it, with _ for -, and its version.
 */
export function buildLibraryWheel(python: string, library: ReleasedLibrary, out: string): string {
  const into = mkdtempSync(join(out, 'wheel-'));
  try {
    runScript(python, ['-m', 'pip', 'wheel', '--no-deps', '--quiet', '--disable-pip-version-check', '-w', into, library.source]);
    const built = readdirSync(into).filter((file) => file.endsWith('.whl'));
    const prefix = `${library.distribution.replace(/[-_.]+/g, '_').toLowerCase()}-${library.version}-`;
    if (built.length !== 1 || !built[0]!.toLowerCase().startsWith(prefix)) {
      throw new Error(`pip wheel made ${built.join(', ') || 'no wheel'} for ${library.distribution} ${library.version}`);
    }
    const path = join(out, built[0]!);
    renameSync(join(into, built[0]!), path);
    return path;
  } finally {
    rmSync(into, { recursive: true, force: true });
  }
}

/**
 * The R libraries the release holds, without the rest of the release. The tree's from their
 * source packages: `python`, a CPython 3.11 or later, writes them into `out` with the script's
 * r-packages, which needs no pip, and each is read as buildRelease reads it. A published
 * release's from their unpacked folders, as releasedRLibraries() reads them, which needs neither
 * `python` nor `out`. The webR host's build takes them so.
 */
export function buildRPackages(python: string, out: string, source: LibrarySource = LIBRARY_RELEASE): RLibrary[] {
  if (source.kind === 'release') {
    return releasedRLibraries(source);
  }
  runScript(python, [source.script, 'r-packages', '--out', out]);
  return plannedRLibraries(source).map(({ name, version }) => readRPackage(join(out, `${name}_${version}.tar.gz`), name, version));
}

/**
 * The wheel of each of `planned` in the release in `dir`, by distribution, once its manifest has
 * those libraries alone, at their version, and each wheel is the file it names.
 */
export function releaseWheels(manifest: Manifest, dir: string, planned: ReleasedLibrary[]): Map<string, string> {
  if (manifest.format !== MANIFEST_FORMAT) {
    throw new Error(`${dir}'s manifest is ${manifest.format}, not ${MANIFEST_FORMAT}`);
  }
  const wheels = manifest.libraries.flatMap((library) => ('wheel' in library ? [library] : []));
  const held = wheels.map(({ distribution }) => `${distribution} ${manifest.version}`).sort();
  const wanted = planned.map(({ distribution, version }) => `${distribution} ${version}`).sort();
  if (held.join() !== wanted.join()) {
    throw new Error(`The library's release holds ${held.join(', ') || 'nothing'}, not ${wanted.join(', ') || 'nothing'}`);
  }
  return new Map(wheels.map(({ distribution, wheel, sha256 }) => {
    const path = join(dir, wheel);
    if (!isFile(path, sha256)) {
      throw new Error(`${path} isn't the wheel the release's manifest names`);
    }
    return [distribution, path];
  }));
}

/**
 * The R library in each of `planned`'s source packages in the release in `dir`, by name,
 * once its manifest has those R libraries alone, at their version, and each package is the file
 * it names.
 */
export function releaseRLibraries(manifest: Manifest, dir: string, planned: { name: string; version: string }[]): RLibrary[] {
  const packages = manifest.libraries.flatMap((library) => ('package' in library ? [library] : []));
  const held = packages.map(({ name }) => `${name} ${manifest.version}`).sort();
  const wanted = planned.map(({ name, version }) => `${name} ${version}`).sort();
  if (held.join() !== wanted.join()) {
    throw new Error(`The library's release holds the R libraries ${held.join(', ') || 'none'}, not ${wanted.join(', ') || 'none'}`);
  }
  return packages.map(({ name, package: file, sha256 }) => {
    const path = join(dir, file);
    if (!isFile(path, sha256)) {
      throw new Error(`${path} isn't the R package the release's manifest names`);
    }
    return readRPackage(path, name, manifest.version);
  }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

const isFile = (path: string, sha256: string): boolean => existsSync(path) && createHash('sha256').update(readFileSync(path)).digest('hex') === sha256;

/** The R library in the source package at `path`, which tar unpacks: its folder, `name`, as R CMD build lays it out, at `version`. */
export function readRPackage(path: string, name: string, version: string): RLibrary {
  if (!existsSync(path)) {
    throw new Error(`${path}, the R library ${name}'s source package, isn't there`);
  }
  const tmp = mkdtempSync(join(tmpdir(), 'r-package-'));
  try {
    const result = spawnSync('tar', ['-xzf', path, '-C', tmp], { stdio: ['ignore', 'inherit', 'pipe'], encoding: 'utf8' });
    if (result.error || result.status !== 0) {
      throw new Error(`tar couldn't unpack ${path}: ${result.error?.message ?? result.stderr}`);
    }
    if (!existsSync(join(tmp, name, 'DESCRIPTION'))) {
      throw new Error(`${path} has no ${name}/DESCRIPTION, so it isn't the R library ${name}'s source package`);
    }
    const library = readRLibrary(join(tmp, name));
    if (library.name !== name || library.version !== version) {
      throw new Error(`${path} holds ${library.name} ${library.version}, not ${name} ${version}`);
    }
    return library;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
