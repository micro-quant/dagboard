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
// Worker keeps once the monoserver first reads them (build/release.ts). An entry of a published
// release, by its ref and SHA-256, or archives at an https URL, are refused until the build
// fetches a release's archive.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  archiveName, libraryTagVersion, parseDefaultSources, type DefaultSourcePin, type DefaultSourcesFetch, type DefaultSourcesFile,
} from '@microquant/contracts/sources';
import { libraryFolders, LIBRARY_RELEASE, plannedRLibraries, releasedLibraries } from '@microquant/pyodide-host/library';
import { zipSync, type Zippable } from 'fflate';
import type { Plugin, ResolvedConfig } from 'vite';
import { PYODIDE_ASSETS } from './pyodide-assets.ts';

/** The app's default-sources.json. */
export const DEFAULT_SOURCES_FILE = fileURLToPath(new URL('../default-sources.json', import.meta.url));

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
export const libraryFilePath = (name: string): string => `.dagboard/libraries/${name}.json`;

/**
 * The files of `libraries`, by their paths in an archive, from `folder`, the Pyodide host's assets'
 * `libraries/`, as their build wrote them, byte for byte. Throws on a library it has no file of, or
 * whose file is another library's or another release's than `ref`: the assets were built from
 * another tree.
 */
export function libraryFiles(folder: string, libraries: readonly string[], ref: string): Map<string, Uint8Array> {
  const again = 'build them again with npm run build:assets --workspace @microquant/pyodide-host';
  return new Map(libraries.map((name) => {
    const path = join(folder, `${name}.json`);
    if (!existsSync(path)) {
      throw new Error(`${folder} has no file of the library ${name}, which a default source holds: ${again}`);
    }
    const bytes = readFileSync(path);
    const file = JSON.parse(bytes.toString('utf8')) as { name?: unknown; version?: unknown };
    const release = typeof file.version === 'string' ? `library/${libraryTagVersion(file.version)}` : undefined;
    if (file.name !== name || release !== ref) {
      throw new Error(`${path} is the file of ${String(file.name)} at ${release ?? 'no version'}, not of ${name} at ${ref}: ${again}`);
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
export function treeLibraries(root: string, tree: readonly string[]): { libraries: string[]; ref: string } {
  const folders = tree.map((folder) => join(root, folder));
  const source = { ...LIBRARY_RELEASE, root };
  const python = releasedLibraries(source).filter(({ source: folder }) => isUnder(folder, folders));
  // In the order of their folders, as plannedRLibraries() reads them
  const rFolders = libraryFolders(root, 'r');
  const r = plannedRLibraries(source).filter((_, i) => isUnder(rFolders[i]!, folders)).map(({ name }) => name);
  const version = python[0]?.version;
  if (version === undefined) {
    throw new Error(`${tree.join(', ')}, a default source's folders, hold no Python library, whose version its release is`);
  }
  return { libraries: [...python.map(({ name }) => name), ...r].sort(), ref: `library/${libraryTagVersion(version)}` };
}

/**
 * The libraries that the default sources of `file` hold, by name, sorted, from their folders in
 * `root`, the libraries' root: those whose bricks and code the monoserver takes from the archives,
 * and not from the Pyodide host's assets. A source of a published release holds none here, since
 * the build refuses one.
 */
export function defaultSourcesLibraries(file = DEFAULT_SOURCES_FILE, root = LIBRARY_RELEASE.root): string[] {
  return readDefaultSources(file).sources.flatMap((entry) => ('tree' in entry ? treeLibraries(root, entry.tree).libraries : [])).sort();
}

/** Where buildDefaultSources reads from. */
export interface DefaultSourcesInputs {
  /** The default sources' file. Default: the app's default-sources.json. */
  file?: string;
  /** The libraries' root, which the archives hold folders of. Default: the default library's release's. */
  root?: string;
  /** The Pyodide host's assets, whose `libraries/` the archives take their libraries' files from. Default: its dist/. */
  assets?: string;
}

/**
 * The default sources of `file`, each source's archive made from its folders in `root`, the
 * libraries' root, with its libraries' files from the `libraries/` of `assets`, the Pyodide host's,
 * where they're built (libraryFiles), and pinned at its libraries' release tag and the archive's SHA-256.
 */
export function buildDefaultSources({ file = DEFAULT_SOURCES_FILE, root = LIBRARY_RELEASE.root, assets = PYODIDE_ASSETS }: DefaultSourcesInputs = {}): DefaultSourcesBuild {
  const libraries = join(assets, 'libraries');
  const { archives, sources } = readDefaultSources(file);
  if (/^[a-z]+:/i.test(archives.url)) {
    throw new Error(`default-sources.json's archives are at ${archives.url}: the build serves them from the app's own hosting for now, at a folder under its base`);
  }
  // The assets' build writes the list last
  const withLibraries = existsSync(join(libraries, 'index.json'));
  const built = sources.map((entry) => {
    if (!('tree' in entry)) {
      throw new Error(`The default source ${entry.name} names a published release, ${entry.ref}: the build makes the archives from the libraries' folders for now`);
    }
    const held = treeLibraries(root, entry.tree);
    const files = treeFiles(root, entry.tree);
    if (withLibraries) {
      libraryFiles(libraries, held.libraries, held.ref).forEach((bytes, path) => files.set(path, bytes));
    }
    const bytes = archiveOf(files);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const { name, title, repo } = entry;
    const define: DefaultSourceDefine = { name, title, repo, ...held, sha256, path: `${archives.url}${archiveName({ name, sha256 })}` };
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
