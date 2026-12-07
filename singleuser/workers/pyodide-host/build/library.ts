// The default library's release, which the tests serve as the default sources' repos, and the app
// and the site take their samples' picture from: each library's folder and version, and the
// samples. The app's assets hold none of it: the app reads the default sources from their repos.
// LIBRARY_RELEASE, in library/sources.ts, is the one place that says where the release comes from.
// It has two kinds, and LIBRARY_RELEASE is the release's:
// - `tree`: libraries and samples in a folder, as the tests' fixtures lay them out;
// - `release`: the published releases of the libraries' repos that the app's default-sources.json
//   names, each by its tag and the SHA-256 of its source archive, source.zip, the repo's libraries
//   and samples in the repo's own layout. fetchDefaultSources() (npm run fetch:libraries) fetches
//   each archive from the release's public download URL, checks it against the pin and keeps it
//   in a cache at the repo's root, by its SHA-256, so npm ci keeps it and a build fetches it once.
//   Whatever reads the release then unpacks the archives from the cache, synchronously, into one
//   folder in the layout libraryFolders() reads, the first time it's read, so that the source
//   stays a plain value that a module can read as it loads.
// describeLibraries() gives each Python library's description, the file a library's repo keeps as
// .dagboard/libraries/<name>.json, written with bridge-core's describer in CPython, as the
// libraries' own release scripts write it, for a library whose folder doesn't keep one.
//
// The release's parts are in library/: where it comes from (sources.ts), fetching its archives
// (fetch.ts), reading a zip (zip.ts), unpacking the archives (unpack.ts), reading what it holds
// (released.ts), and the listings of the default sources' trees that the app's build gives the
// monoserver (trees.ts). This module describes the Python libraries and lays out the default sources'
// repos, and exports the parts' names, which the hosts' builds, the app's and the tests import
// from here.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRIDGE_CORE_PATH, describeInCPython, parseRequirement, projectDependencies } from '@microquant/bridge-core-pyodide';
import { plannedRLibraries, releasedLibraries, releasedSamples, type ReleasedLibrary, rLibraryFolder } from './library/released.ts';
import { DEFAULT_SOURCES_FILE, LIBRARY_RELEASE, type LibrarySource, readPins } from './library/sources.ts';
import { unpackRelease } from './library/unpack.ts';
import { defaultPython } from './python.ts';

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
export {
  DEFAULT_TREES_FILE, DEFAULT_TREES_FORMAT, type DefaultTree, type DefaultTreeEntry, type DefaultTreesFile, fetchDefaultTree, formatDefaultTrees,
  parseDefaultTrees, readDefaultTrees,
} from './library/trees.ts';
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

const ROOT = fileURLToPath(new URL('../../../..', import.meta.url)).replace(/\/$/, '');

/** This package's folder. */
const PACKAGE = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');

/** Where describeLibraries keeps the libraries' descriptions, by a hash of what each is made from: at the repo's root, as the archives' cache. */
export const DESCRIPTIONS_CACHE = join(ROOT, '.cache', 'descriptions');

/** The path of a library's description in its repo, as the libraries' release scripts commit it. */
export const descriptionPath = (name: string): string => `.dagboard/libraries/${name}.json`;

/** The protobuf that bridge-core pins, which describing the bricks in CPython needs, such as `protobuf==6.31.1`. */
export function protobufPin(): string {
  const [bridgeCore] = BRIDGE_CORE_PATH;
  const pin = projectDependencies(readFileSync(join(bridgeCore, 'pyproject.toml'), 'utf8')).find((requirement) => parseRequirement(requirement).name === 'protobuf');
  if (!pin) {
    throw new Error(`${bridgeCore}/pyproject.toml pins no protobuf`);
  }
  return pin;
}

function runOutput(command: string, args: string[]): string {
  const result = spawnSync(command, args, { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', maxBuffer: 1 << 26 });
  if (result.error || result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed: ${result.error?.message ?? `exit ${result.signal ?? result.status}`}`);
  }
  return result.stdout;
}

// The files under `folder`, by their paths from it, sorted, without tools' files: hidden ones, but
// the app's own folder, .dagboard/, which a repo keeps its libraries' descriptions in
function filesUnder(folder: string, from = folder): string[] {
  return readdirSync(folder, { withFileTypes: true })
    .filter(({ name }) => (name === '.dagboard' || !name.startsWith('.')) && name !== '__pycache__' && name !== 'node_modules' && !name.endsWith('.egg-info'))
    .flatMap((entry) => (entry.isDirectory() ? filesUnder(join(folder, entry.name), from) : [relative(from, join(folder, entry.name))]))
    .sort();
}

// A hash of the files under each of `folders`
function folderHash(hash: ReturnType<typeof createHash>, folders: readonly string[]): void {
  for (const folder of folders) {
    for (const file of filesUnder(folder)) {
      hash.update(`${file}\0`).update(readFileSync(join(folder, file))).update('\0');
    }
  }
}

/**
 * A venv for `library`, with its requirements.txt and bridge-core's protobuf, in which bridge-core
 * imports its bricks to describe them, kept in `dir` while they and `python` are the same.
 */
function libraryVenv(python: string, library: ReleasedLibrary, dir: string, version: string): string {
  const requirements = join(library.source, 'requirements.txt');
  if (!existsSync(requirements)) {
    throw new Error(`${library.source} has no requirements.txt to describe its bricks with`);
  }
  const stamp = createHash('sha256').update(version).update(readFileSync(requirements)).update(protobufPin()).digest('hex');
  const executable = join(dir, 'bin', 'python');
  if (!existsSync(join(dir, 'stamp')) || readFileSync(join(dir, 'stamp'), 'utf8') !== stamp) {
    console.error(`Installing ${requirements} in ${dir}`);
    rmSync(dir, { recursive: true, force: true });
    runOutput(python, ['-m', 'venv', dir]);
    runOutput(executable, ['-m', 'pip', 'install', '--quiet', '--disable-pip-version-check', '-r', requirements, protobufPin()]);
    writeFileSync(join(dir, 'stamp'), stamp);
  }
  return executable;
}

/** What describeLibraries describes with. */
export interface DescribeOptions {
  /** The libraries to describe, by name. Default: every Python library of the release. */
  only?: ReadonlySet<string>;
  /** A CPython 3.11 or later, whose pip installs each library's requirements. Default: build/python.ts's. */
  python?: string;
  /** Where the descriptions are kept. Default: DESCRIPTIONS_CACHE. */
  cache?: string;
  /** Where each library's venv is kept. Default: this package's .build/. */
  venvs?: string;
}

/**
 * Each Python library of `source`'s description, by its name: the JSON of `python -m
 * bridge_core.library <folder> --browser`, as the libraries' release scripts commit it at
 * `.dagboard/libraries/<name>.json`, without its indents. Each is described in a venv of its own,
 * with its requirements, the first time, and then read from `cache`, by a hash of its files,
 * bridge-core's and the Python's version, so the tests that serve the libraries as repos describe
 * them once.
 */
export function describeLibraries(
  source: LibrarySource = LIBRARY_RELEASE, { only, python = defaultPython(), cache = DESCRIPTIONS_CACHE, venvs = join(PACKAGE, '.build') }: DescribeOptions = {},
): Map<string, string> {
  let version: string | undefined;
  return new Map(releasedLibraries(source).filter(({ name }) => only === undefined || only.has(name)).map((library) => {
    version ??= runOutput(python, ['-VV']);
    const hash = createHash('sha256').update(version);
    folderHash(hash, [library.source, ...BRIDGE_CORE_PATH]);
    const file = join(cache, `${library.name}-${hash.digest('hex').slice(0, 16)}.json`);
    if (!existsSync(file)) {
      const tmp = mkdtempSync(join(tmpdir(), 'describe-'));
      try {
        const venv = libraryVenv(python, library, join(venvs, `venv-${basename(library.source)}`), version);
        const described = JSON.parse(describeInCPython(venv, library.source, tmp)) as { name?: unknown };
        if (described.name !== library.name) {
          throw new Error(`bridge-core described ${library.source} as the library ${String(described.name)}, not ${library.name}`);
        }
        mkdirSync(cache, { recursive: true });
        writeFileSync(`${file}.${process.pid}.part`, `${JSON.stringify(described)}\n`);
        renameSync(`${file}.${process.pid}.part`, file);
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    }
    return [library.name, readFileSync(file, 'utf8')] as const;
  }));
}

// The files under `folder`, by their paths from it under `to`, as a repo holds them, without tools' files
function repoFiles(folder: string, to = ''): [string, Uint8Array][] {
  return filesUnder(folder).map((path) => [`${to}${path.split(sep).join('/')}`, readFileSync(join(folder, path))]);
}

/**
 * The files of each default source's repo at the release tag it names, by the source's name and
 * then by path, as the tests serve them, with each Python library's description where the repo
 * keeps none (describeLibraries). A published release's repo is its archive, as it unpacks. The
 * tree's are laid out as the libraries' repos lay theirs: a source of one Python library holds it
 * at its top, as brickutils' repo does, and any other holds its Python library in py/, its R
 * library in r/, and the samples' dagboards/, as the samples' repo does.
 */
export function defaultSourceRepos(
  source: LibrarySource = LIBRARY_RELEASE,
  { file = DEFAULT_SOURCES_FILE, describe = (only) => describeLibraries(source, { ...options, only }), ...options }: DescribeOptions & {
    /** The default sources' file. Default: the app's default-sources.json. */
    file?: string;
    /** Describes the Python libraries `only` names, by name. Default: describeLibraries. */
    describe?: (only: ReadonlySet<string>) => Map<string, string>;
  } = {},
): Map<string, Map<string, Uint8Array>> {
  const pins = readPins(file);
  const repos = new Map<string, Map<string, Uint8Array>>();
  if (source.kind === 'release') {
    for (const { archive, folder } of unpackRelease(source)) {
      repos.set(archive.name, new Map(repoFiles(folder)));
    }
  } else {
    const pythonLibraries = releasedLibraries(source);
    const r = plannedRLibraries(source);
    let samples = false;
    for (const pin of pins) {
      const own = pythonLibraries.filter(({ name }) => pin.libraries.includes(name));
      const rOwn = r.filter(({ name }) => pin.libraries.includes(name));
      if (own.length + rOwn.length !== pin.libraries.length || own.length > 1 || rOwn.length > 1) {
        throw new Error(`The default source ${pin.name} holds ${pin.libraries.join(', ')}, which the library's release doesn't hold as one Python library and one R library at most`);
      }
      if (own.length === 1 && rOwn.length === 0) {
        repos.set(pin.name, new Map(repoFiles(own[0]!.source)));
        continue;
      }
      if (samples) {
        throw new Error(`The default sources ${pin.name} and another both hold the samples, which the library's release holds once`);
      }
      samples = true;
      repos.set(pin.name, new Map([
        ...own.flatMap((library) => repoFiles(library.source, 'py/')),
        ...rOwn.flatMap(({ name }) => repoFiles(rLibraryFolder(name, source), 'r/')),
        ...repoFiles(join(releasedSamples(source), 'dagboards'), 'dagboards/'),
      ]));
    }
  }
  const python = new Set(releasedLibraries(source).map(({ name }) => name));
  const lacking = new Set(pins.flatMap(({ name, libraries }) => libraries.filter((library) => python.has(library) && repos.get(name)?.has(descriptionPath(library)) === false)));
  const described = describe(lacking);
  for (const { name, libraries } of pins) {
    for (const library of libraries) {
      const text = described.get(library);
      if (text !== undefined && repos.get(name)?.has(descriptionPath(library)) === false) {
        repos.get(name)!.set(descriptionPath(library), new TextEncoder().encode(text));
      }
    }
  }
  return repos;
}
