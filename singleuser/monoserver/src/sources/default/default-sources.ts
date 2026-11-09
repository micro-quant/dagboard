// The app's default sources (default.ts): listing them, opening each one's dagboards in a store of
// its own, and giving the libraries each one holds as the app runs them.

import { defaultLibraryBrickIds } from '@microquant/contracts/dgb';
import { PYPROJECT, SAMPLES_INDEX } from '@microquant/contracts/repo-layout';
import { Code, RpcError } from '@microquant/contracts/rpc';
import type { PackageFile, RLibrary } from '@microquant/contracts/runtime-worker';
import { DagboardSchema } from '@microquant/contracts/shared/dagboard';
import type { RuntimeEnvironmentId } from '@microquant/contracts/shared/runtime';
import type { DefaultSourcePin, Source } from '@microquant/contracts/sources';
import { libraryPackageFiles } from '@microquant/pyodide-host/library-package';
import { readDgbFile } from '../../bundles/repo.ts';
import { any } from '../../bundles/workspace.ts';
import { messageOf } from '../../errors.ts';
import { loadLibraryFile, type Fetch, type LibraryFile } from '../../registry/library.ts';
import type { LibraryBrick } from '../../registry/registry.ts';
import { ObjectStore } from '../../store/object-store.ts';
import { EmptyDriver, OverlayDriver } from '../../store/overlay.ts';
import type { OpenSource } from '../sources/context.ts';
import { libraryFilePath, readArchive, type Read } from './archive.ts';
import { rLibraryOf } from './r-library.ts';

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
