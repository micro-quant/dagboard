// The app's default sources, behind APP_DEFAULT_SOURCES, which a build reads as it reads
// APP_DRIVES: unset or `off`, the app has none, and its libraries are its built-in sources;
// `on`, every workspace has the sources default-sources.json lists, which the monoserver reads
// from their archives (@microquant/contracts/sources, default-sources.ts). The build makes each
// source's archive from the libraries' folders its entry names, in their layout as they are, a zip
// that the same files always give the same bytes of, and pins it at the libraries' release tag and
// the archive's SHA-256. A Vite plugin serves each in dev, and writes it into the build, at
// <base><archives' url><name>-<hash>.zip, and the monoserver's worker gets the pins,
// __DEFAULT_SOURCES__. Each archive also holds the file of each library it holds,
// `.dagboard/libraries/<name>.json`, as the Pyodide host's assets' build wrote it from the same
// tree, which the monoserver lists the library's bricks from: their metadata, which only CPython's
// bridge-core describes, too slow for a browser before its first list. Where the assets aren't
// built, as in a build without Python, the archives hold none, the build warns, and the monoserver
// lists none of those libraries' bricks. The release lists the archives as background files, so the app has them
// offline from its first load, or, with the `first-use` fetch, as lazy ones, which the Service
// Worker keeps once the monoserver first reads them (build/release.ts).
//
// An entry of a published release names its tag, `ref`, and the SHA-256 of the release's source
// archive, `source.zip`, which the libraries' repo's release script publishes with each release:
// its libraries' folders and its samples, in the repo's layout. Before the config is made, the
// build fetches each such archive from the release's public download URL, checks it against the
// entry's SHA-256 and keeps it in a cache, by that SHA-256, so a build fetches it once
// (fetchDefaultSources, in @microquant/pyodide-host/library). The build then serves the release's
// files as it serves a tree's, with the libraries' files added, so the archive the app pins is the
// build's, at the release's tag. Archives at an https URL are refused: the app serves its own.
//
// The samples' default source, the one whose files hold the samples' index, is also where the
// app's pages take the samples from: the welcome's row, the home's chips, the site's gallery and
// /samples/<file> (vite/samples.ts, defaultSamples). The pin moves only with the app's releases, so
// the build reads the same samples a workspace's default source lists, and packs them with the
// snapshots and pictures only the app has, which the pages read from the app's own files, offline
// and before the monoserver has started.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DAGBOARDS_FOLDER, readPyproject, SAMPLES_INDEX } from '@microquant/contracts/repo-layout';
import {
  archiveName, libraryTagVersion, parseDefaultSources, type DefaultSourceEntry, type DefaultSourcePin, type DefaultSourcesFetch, type DefaultSourcesFile,
} from '@microquant/contracts/sources';
import { parseSampleIndex, type Sample } from '@microquant/samples';
import {
  cachedArchive, DEFAULT_SOURCES_CACHE, libraryFolders, LIBRARY_RELEASE, plannedRLibraries, projectValue, releasedLibraries, treeSource,
} from '@microquant/pyodide-host/library';
import { unzipSync, zipSync, type Zippable } from 'fflate';
import type { Plugin, ResolvedConfig } from 'vite';
import { PYODIDE_ASSETS } from './pyodide-assets.ts';

/** The app's default-sources.json. */
const DEFAULT_SOURCES_FILE = fileURLToPath(new URL('../default-sources.json', import.meta.url));

/** Whether `env`'s APP_DEFAULT_SOURCES turns the default sources on: unset, empty or `off` is no. It throws on any other value. */
export function defaultSourcesOn(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  const value = env.APP_DEFAULT_SOURCES?.trim() || 'off';
  if (value !== 'on' && value !== 'off') {
    throw new Error(`APP_DEFAULT_SOURCES must be on, off or unset: ${value}`);
  }
  return value === 'on';
}

/** A default source as the monoserver's worker gets it: its pin, with its archive's path under the app's base for its URL. */
export type DefaultSourceDefine = Omit<DefaultSourcePin, 'url'> & { path: string };

/** The default sources the build makes: each one's pin and archive, and how the app gets them. */
export interface DefaultSourcesBuild {
  fetch: DefaultSourcesFetch;
  /** Their folder under the app's base, ending in `/`. */
  folder: string;
  sources: { define: DefaultSourceDefine; bytes: Uint8Array }[];
  /** Why the archives hold no libraries' files, where they hold none: the assets that have them aren't built. */
  withoutLibraries?: string;
}

/** Where an archive holds a library's file, `.dagboard/libraries/<name>.json`, as the monoserver reads it (sources/default.ts). */
const libraryFilePath = (name: string): string => `.dagboard/libraries/${name}.json`;

/**
 * The files of `libraries`, by their paths in an archive, from `folder`, the Pyodide host's assets'
 * `libraries/`, as their build wrote them, byte for byte. Throws on a library it has no file of, or
 * whose file is another library's or of another version than `version`: the assets were built from
 * another tree, or the default source pins a release of another version than the tree's libraries.
 */
export function libraryFiles(folder: string, libraries: readonly string[], version: string): Map<string, Uint8Array> {
  const again = 'build them with npm run build:assets --workspace @microquant/pyodide-host from a tree whose libraries are at the default sources\' version';
  return new Map(libraries.map((name) => {
    const path = join(folder, `${name}.json`);
    if (!existsSync(path)) {
      throw new Error(`${folder} has no file of the library ${name}, which a default source holds: ${again}`);
    }
    const bytes = readFileSync(path);
    const file = JSON.parse(bytes.toString('utf8')) as { name?: unknown; version?: unknown };
    const found = typeof file.version === 'string' ? file.version : undefined;
    if (file.name !== name || found !== version) {
      throw new Error(`${path} is the file of ${String(file.name)} at ${found ?? 'no version'}, not of ${name} at ${version}: ${again}`);
    }
    return [libraryFilePath(name), bytes] as const;
  }));
}

/** default-sources.json, checked. */
export const readDefaultSources = (file = DEFAULT_SOURCES_FILE): DefaultSourcesFile => parseDefaultSources(JSON.parse(readFileSync(file, 'utf8')));

// Files of a library's folder that are no part of it: a tool's or an editor's, a cache's, or a build's
const isSkipped = (name: string): boolean => name.startsWith('.') || name === '__pycache__' || name === 'node_modules' || name.endsWith('.pyc') || name.endsWith('.egg-info');

/** The files of the folders `tree` names in `root`, by their paths from `root`, as an archive holds them. Throws on a folder that isn't there. */
export function treeFiles(root: string, tree: readonly string[]): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  const walk = (folder: string) => {
    for (const name of readdirSync(folder).sort()) {
      if (isSkipped(name)) continue;
      const path = join(folder, name);
      if (statSync(path).isDirectory()) walk(path);
      else files.set(relative(root, path).split(sep).join('/'), readFileSync(path));
    }
  };
  for (const folder of tree) {
    const path = join(root, folder);
    if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) {
      throw new Error(`${path}, a default source's folder, isn't there`);
    }
    walk(path);
  }
  return files;
}

/** A zip of `files`, entries in path order, each stamped 1980-01-01 00:00, so the same files give the same bytes. */
export function archiveOf(files: ReadonlyMap<string, Uint8Array>): Uint8Array {
  // fflate writes the time in local fields, so it's built from them, and every time zone writes the same bytes
  const mtime = new Date(1980, 0, 1);
  const entries: Zippable = {};
  for (const path of [...files.keys()].sort()) {
    entries[path] = [files.get(path)!, { level: 6, mtime }];
  }
  return zipSync(entries);
}

const isUnder = (path: string, folders: readonly string[]): boolean => folders.some((folder) => path === folder || path.startsWith(`${folder}${sep}`));

/**
 * The libraries the folders `tree` names in `root` hold, by name, Python's from their
 * pyproject.toml and R's from their DESCRIPTION, and the release tag of their version, which the
 * libraries share. Throws when they hold none.
 */
/** The libraries a default source's archive holds, by name, sorted, their version, and the release's tag. */
export interface HeldLibraries {
  libraries: string[];
  version: string;
  ref: string;
}

export function treeLibraries(root: string, tree: readonly string[]): HeldLibraries {
  const folders = tree.map((folder) => join(root, folder));
  const source = treeSource(root);
  const python = releasedLibraries(source).filter(({ source: folder }) => isUnder(folder, folders));
  // In the order of their folders, as plannedRLibraries() reads them
  const rFolders = libraryFolders(root, 'r');
  const r = plannedRLibraries(source).filter((_, i) => isUnder(rFolders[i]!, folders)).map(({ name }) => name);
  const version = python[0]?.version;
  if (version === undefined) {
    throw new Error(`${tree.join(', ')}, a default source's folders, hold no Python library, whose version its release is`);
  }
  return { libraries: [...python.map(({ name }) => name), ...r].sort(), version, ref: `library/${libraryTagVersion(version)}` };
}

// The fetch and its cache are the Pyodide host's, whose builds fetch the pinned releases too
export { DEFAULT_SOURCES_CACHE, fetchDefaultSources, SOURCE_ARCHIVE } from '@microquant/pyodide-host/library';

/** A default source of a published release. */
type ReleaseEntry = Extract<DefaultSourceEntry, { ref: string }>;

const sha256Of = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

// A library's marker at the top of a release's archive, or in its language's folder, where the
// repo's release script finds its libraries
const PYTHON_MARKERS = ['pyproject.toml', 'py/pyproject.toml'];
const R_MARKERS = ['DESCRIPTION', 'r/DESCRIPTION'];

/** A DESCRIPTION's field, such as its Package. */
const descriptionField = (text: string, field: string): string | undefined => new RegExp(`^${field}:[ \\t]*(\\S+)`, 'm').exec(text)?.[1];

/**
 * The files of `entry`'s archive, which fetchDefaultSources keeps in `cache`, by their paths in it,
 * and the libraries it holds: each Python library's, whose pyproject.toml names it, and each R
 * library's, whose DESCRIPTION's Package is it, at the archive's top or in its py/ or r/ folder.
 * Throws when it isn't fetched, isn't the one pinned, holds no Python library, or its libraries'
 * version isn't the release's tag.
 */
export function releaseArchive(entry: ReleaseEntry, cache = DEFAULT_SOURCES_CACHE): { files: Map<string, Uint8Array>; held: HeldLibraries } {
  const path = cachedArchive(entry, cache);
  if (!existsSync(path)) {
    throw new Error(`The default source ${entry.name}'s archive, of ${entry.repo}'s release ${entry.ref}, isn't fetched: the build fetches it first (fetchDefaultSources, npm run fetch:libraries)`);
  }
  const bytes = readFileSync(path);
  if (sha256Of(bytes) !== entry.sha256) {
    throw new Error(`${path} isn't the archive of ${entry.repo}'s release ${entry.ref} that default-sources.json pins: fetch it again`);
  }
  const files = new Map(Object.entries(unzipSync(bytes)).filter(([name]) => !name.endsWith('/')));
  const text = (name: string) => new TextDecoder().decode(files.get(name));
  const python = PYTHON_MARKERS.filter((name) => files.has(name)).map((name) => ({ name: readPyproject(text(name)).name, version: projectValue(text(name), 'version') }));
  const r = R_MARKERS.filter((name) => files.has(name)).map((name) => ({ name: descriptionField(text(name), 'Package'), version: descriptionField(text(name), 'Version') }));
  const version = python[0]?.version;
  if (version === undefined) {
    throw new Error(`${entry.repo}'s release ${entry.ref}, the default source ${entry.name}, holds no Python library, whose version its release is`);
  }
  const other = [...python, ...r].filter((library) => library.name === undefined || library.version !== version);
  if (other.length > 0 || libraryTagVersion(version) !== entry.ref) {
    const listed = [...python, ...r].map((library) => `${library.name ?? 'a package with no name'} ${library.version ?? 'with no version'}`).join(', ');
    throw new Error(`${entry.repo}'s release ${entry.ref}, the default source ${entry.name}, holds ${listed}: a release's libraries carry its tag's version`);
  }
  return { files, held: { libraries: [...python, ...r].map(({ name }) => name!).sort(), version, ref: entry.ref } };
}

/**
 * The libraries that the default sources of `file` hold, by name, sorted: those whose bricks and
 * code the monoserver takes from the archives, and not from the Pyodide host's assets. A tree's,
 * from their folders in `root`, the libraries' root, and a release's, from its archive in `cache`,
 * which fetchDefaultSources fetched.
 */
export function defaultSourcesLibraries(file = DEFAULT_SOURCES_FILE, root = LIBRARY_RELEASE.root, cache = DEFAULT_SOURCES_CACHE): string[] {
  return readDefaultSources(file).sources
    .flatMap((entry) => ('tree' in entry ? treeLibraries(root, entry.tree) : releaseArchive(entry, cache).held).libraries).sort();
}

/** Where buildDefaultSources and defaultSamples read from. */
interface DefaultSourcesInputs {
  /** The default sources' file. Default: the app's default-sources.json. */
  file?: string;
  /** The libraries' root, which the archives hold folders of. Default: the default library's release's. */
  root?: string;
  /** The Pyodide host's assets, whose `libraries/` the archives take their libraries' files from. Default: its dist/. */
  assets?: string;
  /** Where the releases' archives are, which fetchDefaultSources fetched. Default: DEFAULT_SOURCES_CACHE. */
  cache?: string;
}

/**
 * The default sources of `file`, each source's archive made from its folders in `root`, the
 * libraries' root, or from its release's archive in `cache`, with its libraries' files from the
 * `libraries/` of `assets`, the Pyodide host's, where they're built (libraryFiles), and pinned at
 * its libraries' release tag, or the release's, and the archive's SHA-256.
 */
export function buildDefaultSources({ file = DEFAULT_SOURCES_FILE, root = LIBRARY_RELEASE.root, assets = PYODIDE_ASSETS, cache = DEFAULT_SOURCES_CACHE }: DefaultSourcesInputs = {}): DefaultSourcesBuild {
  const libraries = join(assets, 'libraries');
  const { archives, sources } = readDefaultSources(file);
  if (/^[a-z]+:/i.test(archives.url)) {
    throw new Error(`default-sources.json's archives are at ${archives.url}: the build serves them from the app's own hosting for now, at a folder under its base`);
  }
  // The assets' build writes the list last
  const withLibraries = existsSync(join(libraries, 'index.json'));
  const built = sources.map((entry) => {
    const { files, held } = 'tree' in entry ? { files: treeFiles(root, entry.tree), held: treeLibraries(root, entry.tree) } : releaseArchive(entry, cache);
    if (withLibraries) {
      libraryFiles(libraries, held.libraries, held.version).forEach((bytes, path) => files.set(path, bytes));
    }
    const bytes = archiveOf(files);
    const sha256 = sha256Of(bytes);
    const { name, title, repo } = entry;
    const define: DefaultSourceDefine = { name, title, repo, libraries: held.libraries, ref: held.ref, sha256, path: `${archives.url}${archiveName({ name, sha256 })}` };
    return { define, bytes };
  });
  return {
    fetch: archives.fetch, folder: archives.url, sources: built,
    ...(!withLibraries && {
      withoutLibraries: `${libraries} has no libraries' files, so the default sources' archives hold none, and no brick of theirs is listed: `
        + 'build them with npm run build:assets --workspace @microquant/pyodide-host',
    }),
  };
}

/** Serves the default sources' archives in dev, and writes them into the build's folder, at their paths under the base. */
export function defaultSources(built: DefaultSourcesBuild): Plugin {
  let config: ResolvedConfig;
  return {
    name: 'default-sources',
    configResolved(resolved) {
      config = resolved;
      if (built.withoutLibraries !== undefined) {
        config.logger.warn(built.withoutLibraries);
      }
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = req.url === undefined ? undefined : decodeURIComponent(new URL(req.url, 'http://app').pathname);
        if (path === undefined || !path.startsWith(config.base)) {
          next();
          return;
        }
        const source = built.sources.find(({ define }) => define.path === path.slice(config.base.length));
        if (source === undefined) {
          next();
          return;
        }
        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Content-Length', source.bytes.length);
        res.end(source.bytes);
      });
    },
    generateBundle() {
      for (const { define, bytes } of built.sources) {
        this.emitFile({ type: 'asset', fileName: define.path, source: bytes });
      }
    },
  };
}

/** The samples of the samples' default source, which the app's pages show with the default sources on. */
export interface DefaultSamples {
  /** The source's name. */
  name: string;
  /** Its samples, as its index lists them, checked. */
  samples: Sample[];
  /** A folder that holds its dagboards/, with their index, as the libraries' root lays them out. */
  folder: string;
  /** The libraries the default sources hold, by name, whose bricks the samples' dagboards name. */
  libraries: string[];
}

/**
 * The samples of the first default source of `file` whose files hold the samples' index,
 * dagboards/index.json: a tree's, from its folders in `root`, the libraries' root, or a release's,
 * from its archive in `cache`, whose dagboards/ it writes beside the archive, in a folder named by
 * its SHA-256, once. Throws when no default source holds the samples, since the app's pages show
 * them, or their index isn't one the pages can show.
 */
export function defaultSamples({ file = DEFAULT_SOURCES_FILE, root = LIBRARY_RELEASE.root, cache = DEFAULT_SOURCES_CACHE }: Omit<DefaultSourcesInputs, 'assets'> = {}): DefaultSamples {
  const libraries = defaultSourcesLibraries(file, root, cache);
  for (const entry of readDefaultSources(file).sources) {
    let folder: string;
    if ('tree' in entry) {
      if (!entry.tree.some((held) => SAMPLES_INDEX.startsWith(`${held}/`)) || !existsSync(join(root, SAMPLES_INDEX))) continue;
      folder = root;
    } else {
      const { files } = releaseArchive(entry, cache);
      if (!files.has(SAMPLES_INDEX)) continue;
      folder = join(cache, entry.sha256);
      if (!existsSync(join(folder, SAMPLES_INDEX))) {
        // Written beside and moved, so a build stopped midway leaves no part of it
        const part = `${folder}.${process.pid}.part`;
        rmSync(part, { recursive: true, force: true });
        for (const [path, bytes] of files) {
          if (!path.startsWith(`${DAGBOARDS_FOLDER}/`)) continue;
          mkdirSync(dirname(join(part, path)), { recursive: true });
          writeFileSync(join(part, path), bytes);
        }
        rmSync(folder, { recursive: true, force: true });
        renameSync(part, folder);
      }
    }
    const index = join(folder, SAMPLES_INDEX);
    return { name: entry.name, samples: parseSampleIndex(JSON.parse(readFileSync(index, 'utf8')), `${SAMPLES_INDEX} of the default source ${entry.name}`), folder, libraries };
  }
  throw new Error(`No default source of ${file} holds the samples' ${SAMPLES_INDEX}, which the app's pages show`);
}
