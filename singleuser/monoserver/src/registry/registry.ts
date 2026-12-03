// The function registry, as the multi-user edition's function service, faasd-central, keeps it:
// - temporary bricks, `_private/<name>`, which the object store keeps as FunctionInfo objects
//   with their code, metadata and runtime id, as faasd-central keeps them in sos, and which
//   `workspace/<name>` names too, as the browser workspace's bricks;
// - the bricks of the other sources the user added, `<namespace>/<module.path>`, which
//   each source's store keeps as the workspace's store does, and which run with that source's data
//   files, and an untrusted source's in its own runtime hosts;
// - library bricks, `_root.lib/<library>/<module.path>`, listed from metadata computed when the
//   app is built (loadLibrary in library.ts), which `<library>/<module.path>`, as a .dgb file
//   refers to one, names too (@microquant/contracts/sources' libraryBrickForms). The default
//   sources' libraries' bricks list by that short id, as any source's brick does, and the
//   others' by their stored id;
// - git libraries' bricks pinned to a commit, `<repo>@<commit>/<module.path>`, which run
//   from that commit, which the workspace's git objects keep, in hosts of its own, as a git source's do.
// Every brick carries a runtime id. A runtime host, such as the Pyodide host, extracts a
// temporary brick's metadata, and runs bricks as brick() gives them, so another language adds a
// host and changes nothing here.

import { clone, create, equals } from '@bufbuild/protobuf';
import { gitReference } from '@microquant/contracts/dgb';
import { displayText } from '@microquant/contracts/names';
import { Code, RpcError } from '@microquant/contracts/rpc';
import {
  ExtractTmpFnMetadataRequestSchema, FunctionInfoSchema, FunctionMetadataSchema, type FunctionCode, type FunctionInfo, type FunctionMetadata,
} from '@microquant/contracts/shared/faasd';
import { RuntimeEnvironmentIdSchema, type RuntimeEnvironmentId } from '@microquant/contracts/shared/runtime';
import { isStoredLibraryBrick, LIBRARY_PREFIX, libraryBrickForms, storedLibraryBrickId, type LibraryBrickForms } from '@microquant/contracts/sources';
import { messageOf } from '../errors.ts';
import type { RuntimeHosts } from '../hosts/host.ts';
import type { ObjectStore, SaveRequest } from '../store/object-store.ts';
import { PRIVATE_BUCKET } from '../store/service.ts';
import { libraryBricksOf, type Brick, type LibraryBrick, type LibraryBricks, type MetadataExtractor, type SourceBricks } from './brick.ts';
import { brickId, browserId, checkBrickName, temporaryName } from './brick-id.ts';
import { FUNCTION_INFO, functionInfo, functionInfoObject, storedInfo, withoutFixtures } from './function-info.ts';
import type { BrickImports } from './imports.ts';

export { libraryBricksOf } from './brick.ts';
export type { Brick, DataFiles, LibraryBrick, LibraryBricks, LiveLibraryBricks, MetadataExtractor, SourceBricks } from './brick.ts';
export { brickId, type BrickId } from './brick-id.ts';
export { FUNCTION_INFO } from './function-info.ts';

// The library bricks by their stored ids
type LibraryMap = Map<string, { name: string; package: string; path: string; info: FunctionInfo }>;

// The library bricks as read from a list: by id, each library's runtime and version, and the list
interface LibraryState {
  from: readonly LibraryBrick[];
  library: LibraryMap;
  runtimes: Map<string, RuntimeEnvironmentId>;
  versions: Map<string, string>;
}

/** The org and bucket of library bricks' ids: `_root.lib/<library>/<module.path>`. */
export const LIBRARY = LIBRARY_PREFIX;

export interface FunctionRegistryOptions {
  /** Where temporary bricks are kept. */
  store: ObjectStore;
  extractor: MetadataExtractor;
  /** The library bricks, or a list of them that changes, which the registry reads again as it does. Default: none. */
  library?: LibraryBricks;
  /** The sources the user added, whose bricks are `<namespace>/<module.path>`. Default: none. */
  sources?: SourceBricks;
  /**
   * The libraries the app's default sources hold, whose bricks the app names by their short ids,
   * `<library>/<module.path>`, as any source's: listing gives those ids, and either form reads.
   * Default: none, so listing gives every library brick's stored id.
   */
  shortLibraries?: readonly string[];
  /**
   * What the message of a library brick that isn't there ends with: how to get a newer library,
   * such as building it again in a local run, or a newer release. Default: nothing.
   */
  missingBrickHint?: string;
  /**
   * Why the app has no bricks of `library` now, such as the app's default source that holds it
   * being unreadable while its host takes no more requests, which the message of a brick of it that
   * isn't there gives, in place of `missingBrickHint`. Default: none.
   */
  libraryProblem?: (library: string) => string | undefined;
  /**
   * The module path under which `library` leaves `path`, a brick's module path, out of the browser,
   * as one a browser can't run, which the message of a brick of it that isn't there gives, in place
   * of `missingBrickHint`, since no newer library has it here. Default: none.
   */
  leftOut?: (library: string, path: string) => string | undefined;
}

export class FunctionRegistry {
  private readonly store: ObjectStore;
  private readonly extractor: MetadataExtractor;
  private readonly sources?: SourceBricks;
  private readonly librarySource?: LibraryBricks;
  // The library bricks as last read, by id, each library's runtime, which all its bricks run in, and
  // its version, and the list they were read from
  private read?: LibraryState;
  // The libraries whose bricks the app names `<library>/<module.path>`
  private readonly shortLibraries: ReadonlySet<string>;
  // A library brick's ids, `_root.lib/<library>/<module.path>` and `<library>/<module.path>`, for
  // the libraries above and those named short, so a short id of a library the app lacks reads as missing
  private readonly forms: LibraryBrickForms = libraryBrickForms({ has: (library) => this.runtimes.has(library) || this.shortLibraries.has(library) });
  // The ids the app gives the bricks: short for the libraries named short, stored for the others
  private readonly appForms: LibraryBrickForms;
  private readonly missingBrickHint?: string;
  private readonly libraryProblem?: (library: string) => string | undefined;
  private readonly leftOut?: (library: string, path: string) => string | undefined;

  constructor(options: FunctionRegistryOptions) {
    this.store = options.store;
    this.extractor = options.extractor;
    this.sources = options.sources;
    this.missingBrickHint = options.missingBrickHint;
    this.libraryProblem = options.libraryProblem;
    this.leftOut = options.leftOut;
    this.shortLibraries = new Set(options.shortLibraries);
    this.appForms = libraryBrickForms(this.shortLibraries);
    this.librarySource = options.library;
    this.libraryState();
  }

  // The library bricks as the list has them now, read again once it's another list. Throws on a
  // brick with no runtime, one there twice, or a library whose bricks run in two runtimes
  private libraryState(): LibraryState {
    const from = libraryBricksOf(this.librarySource);
    if (this.read?.from === from) {
      return this.read;
    }
    const library: LibraryMap = new Map();
    const runtimes = new Map<string, RuntimeEnvironmentId>();
    const versions = new Map<string, string>();
    for (const brick of from) {
      const id = storedLibraryBrickId(brick);
      const runtime = brick.info.metadata?.runtimeEnvId;
      if (runtime === undefined) {
        throw new Error(`library brick ${id} has no runtime id`);
      }
      if (library.has(id)) {
        throw new Error(`library brick ${id} is there twice`);
      }
      const libraryRuntime = runtimes.get(brick.library) ?? runtime;
      if (!equals(RuntimeEnvironmentIdSchema, libraryRuntime, runtime)) {
        throw new Error(`library brick ${id} has another runtime than the rest of ${brick.library}`);
      }
      runtimes.set(brick.library, libraryRuntime);
      if (brick.version !== undefined) {
        versions.set(brick.library, brick.version);
      }
      library.set(id, { name: `${brick.library}.${brick.path}`, package: brick.package, path: brick.path, info: brick.info });
    }
    this.read = { from, library, runtimes, versions };
    return this.read;
  }

  private get library(): LibraryMap {
    return this.libraryState().library;
  }

  private get runtimes(): Map<string, RuntimeEnvironmentId> {
    return this.libraryState().runtimes;
  }

  private get versions(): Map<string, string> {
    return this.libraryState().versions;
  }

  /** The app's libraries, by name, with their versions where their files give them. */
  libraries(): { name: string; version?: string }[] {
    return [...this.runtimes.keys()].sort().map((name) => ({ name, ...(this.versions.has(name) && { version: this.versions.get(name)! }) }));
  }

  /** Whether the app names `library`'s bricks by their short ids, `<library>/<module.path>`, as a default source's library. */
  namesShort(library: string): boolean {
    return this.shortLibraries.has(library);
  }

  /** A library brick's stored id, `_root.lib/<library>/<module.path>`, from either form; any other id as it is. */
  storedId(id: string): string {
    return this.forms.stored(id);
  }

  /** The runtime a library's bricks run in, or undefined when there's no such library. */
  libraryRuntime(library: string): RuntimeEnvironmentId | undefined {
    const runtime = this.runtimes.get(library);
    return runtime === undefined ? undefined : clone(RuntimeEnvironmentIdSchema, runtime);
  }

  /**
   * Why a dagboard's library brick isn't there, with the brick and its library as the app names
   * them, such as `microquant/examples/db.sqlite.query`, or `examples/db.sqlite.query` for a
   * default source's library: its library leaves it out of the browser, or is older than the
   * dagboard, or the app doesn't have the library, or couldn't get it, and why.
   */
  private missingBrick(functionId: string, library: string, path: string): string {
    const name = displayText(this.appForms.short(functionId));
    const shown = name.slice(0, name.lastIndexOf('/'));
    const problem = this.runtimes.has(library) ? undefined : this.libraryProblem?.(library);
    if (problem !== undefined) {
      return `\`${name}\` is from the \`${shown}\` library, which the app couldn't read from its source: ${problem}`;
    }
    const module = this.runtimes.has(library) ? this.leftOut?.(library, path) : undefined;
    if (module !== undefined) {
      return `\`${name}\` isn't in this app: the \`${shown}\` library leaves \`${module}\` out of the browser, since it can't run there. Use another brick, or write one that runs in the browser.`;
    }
    const why = isStoredLibraryBrick(functionId) && this.runtimes.has(library)
      ? `\`${name}\` isn't in this app's \`${shown}\` library, which is older than this dagboard.`
      : `\`${name}\` is from the \`${shown}\` library, which this app doesn't have.`;
    return this.missingBrickHint === undefined ? why : `${why} ${this.missingBrickHint}`;
  }

  /**
   * The metadata of every temporary brick, every brick of the sources the user added that the app
   * can read now, and the library bricks whose name the query matches, by id and without input
   * fixtures, as faasd-central's List gives them. A default source's library's brick is listed by
   * its short id, `<library>/<module.path>`, and any other library's by its stored id. A library
   * brick's name is `<library>.<module.path>`, the name the app shows, such as
   * `brickutils.txt.uppercase`, and a query that isn't a regex must equal it.
   */
  async list(query: string, queryIsRegex: boolean): Promise<Record<string, FunctionMetadata>> {
    let matches = (name: string) => name === query;
    if (queryIsRegex) {
      let regex: RegExp;
      try {
        regex = new RegExp(query);
      } catch (err) {
        throw new RpcError(Code.NOT_FOUND, `could not retrieve functions list: ${messageOf(err)}`);
      }
      matches = (name) => regex.test(name);
    }
    const items: Record<string, FunctionMetadata> = {};
    for (const { id, object } of await this.store.list(FUNCTION_INFO)) {
      const info = functionInfo(object);
      if (info?.metadata !== undefined) {
        items[`${PRIVATE_BUCKET}/${id}`] = withoutFixtures(info.metadata);
      }
    }
    for (const source of (await this.sources?.readable()) ?? []) {
      for (const { id, object } of await source.store.list(FUNCTION_INFO)) {
        const info = functionInfo(object);
        if (info?.metadata !== undefined) {
          items[this.sources!.brickId(source, id)] = withoutFixtures(info.metadata);
        }
      }
    }
    for (const [id, { name, info }] of this.library) {
      if (matches(name)) {
        items[this.appForms.short(id)] = withoutFixtures(info.metadata!);
      }
    }
    return items;
  }

  /** A brick's metadata and code. */
  async get(functionId: string): Promise<FunctionInfo> {
    return (await this.brick(functionId)).info;
  }

  /**
   * A brick as its runtime runs it, with its metadata and code. Fails as get() does. A library
   * brick's id reads in either form, `_root.lib/<library>/<module.path>` or `<library>/<module.path>`.
   */
  async brick(id: string): Promise<Brick> {
    const functionId = this.forms.stored(id);
    const source = await this.sourceBrick(functionId);
    if (source !== undefined) {
      return {
        kind: 'temporary', info: await storedInfo(source.store, source.name, functionId), data: source.store,
        ...(source.hosts !== undefined && { hosts: source.hosts }), ...(source.imports !== undefined && { imports: source.imports }),
      };
    }
    const git = gitReference(functionId);
    if (git !== undefined) {
      throw new RpcError(
        Code.NOT_FOUND, `${git.repo} at ${git.commit}, which \`${git.path}\` is pinned to, isn't kept in this workspace: add ${git.repo} as a source at that commit, and save the dagboard again`,
      );
    }
    const parts = brickId(browserId(functionId));
    if (parts.kind === 'library') {
      const brick = this.library.get(functionId);
      if (brick === undefined) {
        throw new RpcError(Code.NOT_FOUND, this.missingBrick(functionId, parts.environment, parts.path));
      }
      return { kind: 'library', package: brick.package, path: brick.path, info: clone(FunctionInfoSchema, brick.info) };
    }
    return { kind: 'temporary', info: await storedInfo(this.store, temporaryName(parts), functionId) };
  }

  /**
   * The brick of a source the user added that an id names, `<namespace>/<module.path>`: its name
   * there, the source's store, which keeps it and the data files it reads, the runtime hosts
   * of an untrusted source's own, and what a git library's brick may import. Undefined for any
   * other id, the browser workspace's included.
   */
  async sourceBrick(functionId: string): Promise<{ name: string; store: ObjectStore; hosts?: RuntimeHosts; imports?: BrickImports } | undefined> {
    const of = this.sources === undefined ? undefined : await this.sources.ofBrick(functionId);
    if (of === undefined || of.source.browser) {
      return undefined;
    }
    const imports = await this.sources!.brickImports?.(of.source);
    return {
      name: of.name, store: of.source.store, ...(of.source.hosts !== undefined && { hosts: of.source.hosts }), ...(imports !== undefined && { imports }),
    };
  }

  /**
   * Saves a temporary brick with the metadata its runtime extracts from its code, and answers
   * with that metadata, as faasd-central's SaveTmp does. Throws INVALID_ARGUMENT for a name that
   * isn't a brick name (checkBrickName).
   */
  async saveTemporary(code: FunctionCode, disallowOverwrite = false): Promise<FunctionMetadata> {
    let store = this.store;
    let name: string;
    const of = this.sources === undefined ? undefined : await this.sources.ofBrick(code.functionId);
    if (of !== undefined && !of.source.browser) {
      await this.sources!.checkWritable(of.source);
      ({ store } = of.source);
      ({ name } = of);
    } else {
      const id = brickId(browserId(this.forms.stored(code.functionId)));
      if (id.kind === 'library') {
        throw new RpcError(Code.INVALID_ARGUMENT, 'cannot save functions that exist within a repository');
      }
      name = temporaryName(id);
    }
    checkBrickName(name);
    const runtime = code.runtimeEnvId;
    if (runtime === undefined) {
      throw new RpcError(Code.INVALID_ARGUMENT, 'a temporary brick needs a runtime_env_id');
    }
    const metadata = await this.readMetadata(runtime, code.code);
    const info = create(FunctionInfoSchema, { metadata, code: code.code });
    try {
      await store.save({
        type: FUNCTION_INFO, id: name, object: functionInfoObject(info), disallowOverwrite,
      });
    } catch (err) {
      throw new RpcError(Code.ABORTED, `could not save function to Object Store: ${messageOf(err)}`);
    }
    return metadata;
  }

  /**
   * A temporary brick's metadata, as `runtime` reads it from its code, with that runtime's id, as
   * saveTemporary saves it. Rejects as the runtime does, or with NOT_FOUND.
   */
  async readMetadata(runtime: RuntimeEnvironmentId, code: string): Promise<FunctionMetadata> {
    let metadata: FunctionMetadata;
    try {
      metadata = clone(FunctionMetadataSchema, await this.extractor.extractMetadata(runtime, create(ExtractTmpFnMetadataRequestSchema, { code })));
    } catch (err) {
      throw err instanceof RpcError ? err : new RpcError(Code.NOT_FOUND, `could not retrieve meta data from worker: ${messageOf(err)}`);
    }
    metadata.runtimeEnvId = clone(RuntimeEnvironmentIdSchema, runtime);
    return metadata;
  }

  /** Every temporary brick, by id, with its code and metadata. */
  async temporaryBricks(): Promise<{ functionId: string; info: FunctionInfo }[]> {
    const bricks: { functionId: string; info: FunctionInfo }[] = [];
    for (const { id, object } of await this.store.list(FUNCTION_INFO)) {
      const info = functionInfo(object);
      if (info !== undefined) {
        bricks.push({ functionId: `${PRIVATE_BUCKET}/${id}`, info });
      }
    }
    return bricks;
  }

  /**
   * The save that keeps a temporary brick with the code and metadata it already has, such as a
   * bundle's, so no runtime reads it again. Throws INVALID_ARGUMENT for an id that isn't
   * `_private/<name>` with a brick name (checkBrickName), or metadata without a runtime id.
   */
  temporarySave(functionId: string, info: FunctionInfo, disallowOverwrite = false): SaveRequest {
    const id = brickId(functionId);
    if (id.kind === 'library' || id.bucket !== PRIVATE_BUCKET) {
      throw new RpcError(Code.INVALID_ARGUMENT, `${displayText(functionId)} isn't one of your own bricks: only those are saved here`);
    }
    checkBrickName(id.name);
    if (info.metadata?.runtimeEnvId === undefined) {
      throw new RpcError(Code.INVALID_ARGUMENT, `the temporary brick ${functionId} needs a runtime_env_id`);
    }
    return {
      type: FUNCTION_INFO, id: id.name, object: functionInfoObject(info), disallowOverwrite,
    };
  }

  /** Deletes a temporary brick, or a brick of a source the user added. One that isn't there is NOT_FOUND, as sos answers. */
  async deleteTemporary(functionId: string): Promise<void> {
    const of = this.sources === undefined ? undefined : await this.sources.ofBrick(functionId);
    if (of !== undefined && !of.source.browser) {
      await this.sources!.checkWritable(of.source);
      await of.source.store.delete(FUNCTION_INFO, of.name);
      return;
    }
    const id = brickId(browserId(this.forms.stored(functionId)));
    if (id.kind === 'library') {
      throw new RpcError(Code.INVALID_ARGUMENT, 'cannot delete functions that exist within a repository');
    }
    await this.store.delete(FUNCTION_INFO, temporaryName(id));
  }
}
