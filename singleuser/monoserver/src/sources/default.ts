// The app's default sources (@microquant/contracts/sources, default-sources.ts): the libraries
// and samples every workspace has, each read from the archive of the release the app pins.
// The archive holds the libraries' folders as they are, `py/<library>/…`, `<library>/py/…`
// and `<library>/r/…`, and the samples' `dagboards/`, each a .dgb file, with the
// `index.json` that lists them. The app fetches it, checks it against the pin's SHA-256, which a
// changed or wrong file fails, and reads its dagboards into a store of its own, in memory, where
// they open read-only and copy into another source. Their files name the libraries' bricks
// `<library>.<module.path>`, by their module path from the libraries' root, as the libraries'
// own samples do (defaultLibraryBrickIds), which the app reads as its ids. A default
// source is the app's, not the workspace's: no record of the workspace names it, so every
// workspace has the app's default sources, at the app's pin, which moves with the app's
// releases. Its code is the app's own, so it's trusted, and its dagboards' bricks run in the
// workspace's hosts. They're library bricks: the stores keep their stored ids,
// `_root.lib/<library>/<module.path>`, and the app names them `<library>/<module.path>`, as any
// source's bricks (SourcesOptions.shortLibraries).
//
// The archive also holds each of its libraries' files, `.dagboard/libraries/<name>.json`, as the
// app's build writes them for the runtime's assets (registry/library.ts): its bricks' metadata,
// which a browser can't compute for hundreds of bricks before their first list. The worker reads
// them before its router starts (defaultSourcesCode), and the registry lists those libraries'
// bricks from them, instead of from the runtime's assets. The bricks run from the archive too: each
// Python library's package, from the folder whose pyproject.toml names the library, which every
// Python worker gets with Start and imports in place of the runtime's wheel of it, and each R
// library, read from the folder whose DESCRIPTION's Package is the library, which every R worker
// gets with Start and attaches in place of the runtime's copy of it. A source whose archive can't
// give a library's file or its code leaves its libraries with neither. Listing the sources reads
// the archive's dagboards and index, once, and opening a source reads its dagboards into its
// store, once.

import { defaultLibraryBrickIds } from '@microquant/contracts/dgb';
import { DAGBOARDS_FOLDER, DGB_EXTENSION, dgbPath, PYPROJECT, readPyproject, SAMPLES_INDEX } from '@microquant/contracts/repo-layout';
import { Code, RpcError } from '@microquant/contracts/rpc';
import type { PackageFile, RLibrary } from '@microquant/contracts/runtime-worker';
import { DagboardSchema } from '@microquant/contracts/shared/dagboard';
import type { RuntimeEnvironmentId } from '@microquant/contracts/shared/runtime';
import type { DefaultSourcePin, Source, SourceSample } from '@microquant/contracts/sources';
import { libraryPackageFiles } from '@microquant/pyodide-host/library-package';
import { readDescription } from '@microquant/r-bridge/description';
import { rLibraryOfFiles } from '@microquant/r-bridge/library-files';
import { unzip } from '../bundles/files.ts';
import { readDgbFile } from '../bundles/repo.ts';
import { any } from '../bundles/workspace.ts';
import { messageOf } from '../errors.ts';
import { loadLibraryFile, type Fetch, type LibraryFile } from '../registry/library.ts';
import type { LibraryBrick } from '../registry/registry.ts';
import { ObjectStore } from '../store/object-store.ts';
import { EmptyDriver, OverlayDriver } from '../store/overlay.ts';
import { readSamples } from './samples.ts';
import type { OpenSource } from './sources/context.ts';

export interface DefaultSourcesOptions {
  /** The default sources, as the app pins them. */
  pins: readonly DefaultSourcePin[];
  /** Reads an archive. Default: the global fetch. */
  fetch?: Fetch;
  /** The app's libraries' bricks, which the samples' dagboards use. Default: none. */
  library?: readonly LibraryBrick[];
  /** The clock for when the app read a source. */
  now?: () => Date;
}

/** Where a default source's archive holds its libraries' files, each `<name>.json`. */
export const LIBRARIES_FOLDER = '.dagboard/libraries';

// What the app read of a source's archive: its dagboards' files, by path, its libraries' files, by
// name, the folder of each library the pin holds whose pyproject.toml names it, with its
// browser-exclude, the folder of each whose DESCRIPTION's Package is it, the files of those
// folders, by path, and when
interface Read {
  dagboards: Map<string, Uint8Array>;
  samples: SourceSample[];
  libraries: Map<string, Uint8Array>;
  folders: Map<string, { folder: string; browserExclude: string[] }>;
  rFolders: Map<string, string>;
  files: Map<string, Uint8Array>;
  lastRead: string;
}

/**
 * A default source's libraries as the app runs them: their bricks, the packages of the Python
 * ones, which every Python worker imports, and the R ones, which every R worker attaches.
 */
export interface DefaultLibraryCode {
  bricks: LibraryBrick[];
  packages: PackageFile[];
  rLibraries: RLibrary[];
}

/** The object type dagboards are stored as. */
const DAGBOARD = 'mq.dagboard.Dagboard';

/** The default sources, read from their archives when first asked for, and again after a failed read. */
export class DefaultSources {
  private readonly pins: Map<string, DefaultSourcePin>;
  private readonly fetch: Fetch;
  private readonly library: readonly LibraryBrick[];
  private readonly now: () => Date;
  private readonly reads = new Map<string, Promise<Read>>();
  private readonly opened = new Map<string, Promise<OpenSource>>();
  private readonly stores: ObjectStore[] = [];

  constructor({ pins, fetch = (url) => globalThis.fetch(url), library = [], now = () => new Date() }: DefaultSourcesOptions) {
    this.pins = new Map(pins.map((pin) => [pin.name, pin]));
    this.fetch = fetch;
    this.library = library;
    this.now = now;
  }

  /** The default sources' namespaces, in the pins' order. */
  names(): string[] {
    return [...this.pins.keys()];
  }

  /** Whether `namespace` is a default source's. */
  has(namespace: string): boolean {
    return this.pins.has(namespace);
  }

  /** A default source's title, or undefined for a namespace that isn't one's. */
  title(namespace: string): string | undefined {
    return this.pins.get(namespace)?.title;
  }

  /** The libraries the default sources hold, by name. */
  libraries(): string[] {
    return [...new Set([...this.pins.values()].flatMap(({ libraries }) => libraries))].sort();
  }

  /**
   * The default sources, as List answers them, in the pins' order: read-only, trusted, at their
   * pin's ref, with the samples their index lists, or with the error that kept the app from reading them.
   */
  async list(): Promise<Source[]> {
    return Promise.all([...this.pins.values()].map(async (pin): Promise<Source> => {
      const read = await this.read(pin).then((value) => ({ value }), (err: unknown) => ({ error: messageOf(err) }));
      const samples = 'value' in read ? read.value.samples : [];
      return {
        namespace: pin.name, kind: 'default', title: pin.title, access: 'read-only', library: pin.libraries[0] ?? pin.name, libraries: [...pin.libraries],
        published: false, location: `https://${pin.repo} at ${pin.ref}`,
        status: { writable: false, version: pin.ref, ...('value' in read ? { lastRead: read.value.lastRead } : { error: read.error }) },
        ...(samples.length > 0 && { samples }),
      };
    }));
  }

  /**
   * The default source `namespace` names, open: its dagboards in a store of its own, which are
   * read-only. Throws NOT_FOUND for a namespace that isn't one's, and UNAVAILABLE, with why, when
   * the app can't read its archive now.
   */
  open(namespace: string): Promise<OpenSource> {
    const pin = this.pins.get(namespace);
    if (pin === undefined) {
      return Promise.reject(new RpcError(Code.NOT_FOUND, `No default source is called ${namespace}`));
    }
    let opened = this.opened.get(namespace);
    if (opened === undefined) {
      opened = this.openStore(pin);
      this.opened.set(namespace, opened);
      opened.catch(() => {
        if (this.opened.get(namespace) === opened) {
          this.opened.delete(namespace);
        }
      });
    }
    return opened;
  }

  /**
   * The libraries the default source `namespace` holds, as the app runs them: their bricks, from
   * the files its archive holds for them, each with `runtime` as its runtime id, or its language's
   * in `languages`, as loadLibraryFile gives them, each Python library's package, from its
   * folder in the archive (libraryPackageFiles), and each R library, from its folder in the archive
   * (rLibraryOfFiles). Rejects when the app can't read the archive, or it lacks a file of one of
   * them, holds one that isn't a library file of that name, lacks a Python library's package, or
   * lacks an R library's folder, or a brick of it that its file lists.
   */
  async libraryCode(namespace: string, runtime: RuntimeEnvironmentId, languages: Record<string, RuntimeEnvironmentId> = {}): Promise<DefaultLibraryCode> {
    const pin = this.pins.get(namespace);
    if (pin === undefined) {
      throw new Error(`No default source is called ${namespace}`);
    }
    const { libraries, folders, rFolders, files } = await this.read(pin);
    const packages: PackageFile[] = [];
    const rLibraries: RLibrary[] = [];
    const bricks = pin.libraries.flatMap((name) => {
      const bytes = libraries.get(name);
      if (bytes === undefined) {
        throw new Error(`${pin.url}, the archive of ${pin.repo} at ${pin.ref}, has no ${libraryFilePath(name)}`);
      }
      let file: unknown;
      try {
        file = JSON.parse(new TextDecoder().decode(bytes));
      } catch (err) {
        throw new Error(`${libraryFilePath(name)} in ${pin.url} isn't JSON: ${messageOf(err)}`, { cause: err });
      }
      const named = (file as { name?: unknown } | null)?.name;
      if (named !== name) {
        throw new Error(`${libraryFilePath(name)} in ${pin.url} is the file of ${JSON.stringify(named)}, not of ${name}`);
      }
      const read = loadLibraryFile(file, runtime, languages);
      const { language, package: pkg } = file as LibraryFile;
      if (language === undefined) {
        const folder = folders.get(name);
        const own = folder === undefined ? [] : libraryPackageFiles(files, { ...folder, package: pkg });
        if (own.length === 0) {
          throw new Error(folder === undefined
            ? `${pin.url}, the archive of ${pin.repo} at ${pin.ref}, has no folder whose ${PYPROJECT} names the library ${name}, so it has no package of it`
            : `${pin.url}, the archive of ${pin.repo} at ${pin.ref}, has no package ${pkg} of the library ${name} in ${folder.folder || 'its top'}`);
        }
        packages.push(...own);
      } else if (language === 'r') {
        rLibraries.push(rLibraryOf(pin, name, rFolders.get(name), files, read));
      }
      return read;
    });
    return { bricks, packages, rLibraries };
  }

  /** Closes the stores of the sources opened. */
  close(): void {
    this.stores.splice(0).forEach((store) => store.close());
    this.opened.clear();
    this.reads.clear();
  }

  // The source's dagboards read into a store of its own, with the app's ids of the libraries' bricks
  // they name. A brick no library of the app has keeps its file's name, which the dagboard shows missing
  private async openStore(pin: DefaultSourcePin): Promise<OpenSource> {
    const read = await this.read(pin).catch((err: unknown) => {
      throw new RpcError(Code.UNAVAILABLE, `The app can't read ${pin.title} now: ${messageOf(err)}`);
    });
    const store = new ObjectStore({ driver: new OverlayDriver(new EmptyDriver()), persist: async () => false });
    this.stores.push(store);
    const ids = defaultLibraryBrickIds(new Set(this.library.map(({ library }) => library)));
    for (const [path, bytes] of read.dagboards) {
      if (path === SAMPLES_INDEX) continue;
      const { id, dagboard, searchMetadata } = readDgbFile(path, bytes, ids);
      await store.save({ type: DAGBOARD, id, object: any(DagboardSchema, DAGBOARD, dagboard), searchMetadata });
    }
    return { namespace: pin.name, browser: false, store, library: pin.libraries[0] ?? pin.name };
  }

  // The source's archive, read once, and again after a failure
  private read(pin: DefaultSourcePin): Promise<Read> {
    let read = this.reads.get(pin.name);
    if (read === undefined) {
      read = readArchive(pin, this.fetch).then((files) => ({ ...files, lastRead: this.now().toISOString() }));
      this.reads.set(pin.name, read);
      read.catch(() => {
        if (this.reads.get(pin.name) === read) {
          this.reads.delete(pin.name);
        }
      });
    }
    return read;
  }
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

// An R package's DESCRIPTION, at its folder's top
const DESCRIPTION = 'DESCRIPTION';
const isDescription = (path: string): boolean => path === DESCRIPTION || path.endsWith(`/${DESCRIPTION}`);
const folderOf = (path: string, file: string): string => path.slice(0, -file.length).replace(/\/$/u, '');

// The folder of each of `libraries` whose DESCRIPTION's Package is it, the first by path where two
// are. A DESCRIPTION of another package, such as one that a library's tests hold, is no library's
// folder.
function rLibraryFolders(files: Map<string, Uint8Array>, libraries: readonly string[]): Map<string, string> {
  const folders = new Map<string, string>();
  for (const path of [...files.keys()].filter(isDescription).sort()) {
    const name = readDescription(new TextDecoder().decode(files.get(path))).Package;
    if (name !== undefined && libraries.includes(name) && !folders.has(name)) {
      folders.set(name, folderOf(path, DESCRIPTION));
    }
  }
  return folders;
}

// The R library `name` from its folder in `pin`'s archive, whose `files` hold it, once it holds
// each brick its library file lists, `listed`
function rLibraryOf(pin: DefaultSourcePin, name: string, folder: string | undefined, files: Map<string, Uint8Array>, listed: readonly LibraryBrick[]): RLibrary {
  const archive = `${pin.url}, the archive of ${pin.repo} at ${pin.ref},`;
  if (folder === undefined) {
    throw new Error(`${archive} has no folder whose ${DESCRIPTION} names the R library ${name}, so it has no code of it`);
  }
  const prefix = folder === '' ? '' : `${folder}/`;
  const own = new Map([...files].flatMap(([path, bytes]) => (path.startsWith(prefix) ? [[path.slice(prefix.length), bytes] as const] : [])));
  const library = rLibraryOfFiles(own, `${pin.url}'s ${folder || 'top'}`);
  const held = new Set(library.bricks.map(({ path }) => path));
  const missing = listed.filter(({ path }) => !held.has(path)).map(({ path }) => path);
  if (missing.length > 0) {
    throw new Error(`${archive} has no code of the R library ${name}'s bricks ${missing.join(', ')} in ${folder || 'its top'}, which its ${libraryFilePath(name)} lists`);
  }
  return library;
}

// A library's pyproject.toml, at its folder's top
const isPyproject = (path: string): boolean => path === PYPROJECT || path.endsWith(`/${PYPROJECT}`);

// The folder of each of `libraries` whose pyproject.toml's [tool.bricks] names it, the first by
// path where two do, with its browser-exclude. A pyproject.toml that names no library is no
// library's folder.
function libraryFolders(files: Map<string, Uint8Array>, libraries: readonly string[]): Map<string, { folder: string; browserExclude: string[] }> {
  const folders = new Map<string, { folder: string; browserExclude: string[] }>();
  for (const path of [...files.keys()].filter(isPyproject).sort()) {
    let named;
    try {
      named = readPyproject(new TextDecoder().decode(files.get(path)));
    } catch {
      continue;
    }
    if (libraries.includes(named.name) && !folders.has(named.name)) {
      folders.set(named.name, { folder: folderOf(path, PYPROJECT), browserExclude: named.browserExclude });
    }
  }
  return folders;
}

/** How the app reads its default sources' libraries: `fetch` reads each archive. */
export interface DefaultSourcesCodeOptions {
  fetch: Fetch;
  runtime: RuntimeEnvironmentId;
  languages?: Record<string, RuntimeEnvironmentId>;
  /** Says why a source's archive can't give its libraries. Default: nothing. */
  onError?: (source: DefaultSourcePin, err: unknown) => void;
}

/**
 * The library code the app runs with default sources: the bricks it lists, `assets`', the
 * runtime's, with the bricks of each library a default source holds read from that source's
 * archive instead, the packages of the Python ones, which every Python worker gets with Start,
 * and the R ones, which every R worker gets with Start (DefaultSources.libraryCode), each archive
 * read with `fetch` once, while the assets' are read. The libraries of a source whose archive the
 * app can't read, or which lacks one's file or code, have neither bricks nor code, and `onError`
 * says why. A library no default source holds keeps the assets' bricks.
 */
export async function defaultSourcesCode(
  assets: readonly LibraryBrick[] | Promise<readonly LibraryBrick[]>, pins: readonly DefaultSourcePin[],
  { fetch, runtime, languages = {}, onError = () => {} }: DefaultSourcesCodeOptions,
): Promise<DefaultLibraryCode> {
  const defaults = new DefaultSources({ pins, fetch });
  try {
    const own = Promise.all(pins.map((pin) => defaults.libraryCode(pin.name, runtime, languages).catch((err: unknown): DefaultLibraryCode => {
      onError(pin, err);
      return { bricks: [], packages: [], rLibraries: [] };
    })));
    const [listed, read] = await Promise.all([assets, own]);
    const held = new Set(defaults.libraries());
    return {
      bricks: [...listed.filter(({ library }) => !held.has(library)), ...read.flatMap(({ bricks }) => bricks)],
      packages: read.flatMap(({ packages }) => packages),
      rLibraries: read.flatMap(({ rLibraries }) => rLibraries),
    };
  } finally {
    defaults.close();
  }
}

/** The library bricks the app lists with default sources, as defaultSourcesCode gives them. */
export const defaultSourcesLibrary = async (
  assets: readonly LibraryBrick[] | Promise<readonly LibraryBrick[]>, pins: readonly DefaultSourcePin[], options: DefaultSourcesCodeOptions,
): Promise<LibraryBrick[]> => (await defaultSourcesCode(assets, pins, options)).bricks;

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
