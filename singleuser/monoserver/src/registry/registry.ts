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

import { clone, create, equals, type JsonObject } from '@bufbuild/protobuf';
import { gitReference } from '@microquant/contracts/dgb';
import { bucketLabel, displayText } from '@microquant/contracts/names';
import { Code, RpcError } from '@microquant/contracts/rpc';
import {
  ExtractTmpFnMetadataRequestSchema, FunctionInfoSchema, FunctionMetadataSchema, type ExtractTmpFnMetadataRequest, type FunctionCode,
  type FunctionInfo, type FunctionMetadata,
} from '@microquant/contracts/shared/faasd';
import { RuntimeEnvironmentIdSchema, type RuntimeEnvironmentId } from '@microquant/contracts/shared/runtime';
import {
  BROWSER_NAMESPACE, isStoredLibraryBrick, LIBRARY_PREFIX, libraryBrickForms, storedLibraryBrickId, type LibraryBrickForms,
} from '@microquant/contracts/sources';
import { messageOf } from '../errors.ts';
import type { RuntimeHosts } from '../hosts/host.ts';
import { fromGatewayJson, toGatewayJson } from '../protojson.ts';
import type { Sources } from '../sources/sources.ts';
import type { ObjectStore, SaveRequest } from '../store/object-store.ts';
import { PRIVATE_BUCKET } from '../store/service.ts';
import type { BrickImports } from './imports.ts';

/** The object type temporary bricks are stored as, as faasd-central stores them in sos. */
export const FUNCTION_INFO = 'mq.faasd.FunctionInfo';

/** The org and bucket of library bricks' ids: `_root.lib/<library>/<module.path>`. */
export const LIBRARY = LIBRARY_PREFIX;

/** A brick of a library, from the library's precomputed metadata. */
export interface LibraryBrick {
  /** The library's name in the app, such as `brickutils`, which its bricks' ids and names start with. */
  library: string;
  /** The package its runtime imports the brick from, such as `brickutils`. */
  package: string;
  /** The module's path in the package, such as `txt.uppercase`. */
  path: string;
  /** Its metadata, with its runtime id, and its code. */
  info: FunctionInfo;
  /** The library's version, such as `0.1.0`, which a workspace's lock pins. */
  version?: string;
}

/** The data files a brick reads, from its source's store. */
export interface DataFiles {
  dataPaths(): Promise<string[]>;
  dataFile(path: string): Promise<Uint8Array | undefined>;
}

/**
 * A brick as its runtime runs it: a library brick by its package and module path, a temporary one
 * by its code, with the data files of its source when that isn't the browser workspace,
 * and the runtime hosts of its own that an untrusted source's bricks run in.
 */
export type Brick =
  | { kind: 'library'; package: string; path: string; info: FunctionInfo }
  | { kind: 'temporary'; info: FunctionInfo; data?: DataFiles; hosts?: RuntimeHosts; imports?: BrickImports };

/** What the registry asks of the sources the user added. */
export type SourceBricks = Pick<Sources, 'ofBrick' | 'readable' | 'brickId' | 'checkWritable'> & Partial<Pick<Sources, 'brickImports'>>;

/** Reads a temporary brick's metadata from its code: what a runtime's ExtractTmpFnMetadata answers. */
export interface MetadataExtractor {
  /** Rejects with a RpcError for code the runtime can't read, or a runtime it doesn't host. */
  extractMetadata(runtime: RuntimeEnvironmentId, request: ExtractTmpFnMetadataRequest): Promise<FunctionMetadata>;
}

export interface FunctionRegistryOptions {
  /** Where temporary bricks are kept. */
  store: ObjectStore;
  extractor: MetadataExtractor;
  /** The library bricks. Default: none. */
  library?: readonly LibraryBrick[];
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
}

export class FunctionRegistry {
  private readonly store: ObjectStore;
  private readonly extractor: MetadataExtractor;
  private readonly sources?: SourceBricks;
  private readonly library = new Map<string, { name: string; package: string; path: string; info: FunctionInfo }>();
  // Each library's runtime, which all its bricks run in, and its version
  private readonly runtimes = new Map<string, RuntimeEnvironmentId>();
  private readonly versions = new Map<string, string>();
  // The libraries whose bricks the app names `<library>/<module.path>`
  private readonly shortLibraries: ReadonlySet<string>;
  // A library brick's ids, `_root.lib/<library>/<module.path>` and `<library>/<module.path>`, for
  // the libraries above and those named short, so a short id of a library the app lacks reads as missing
  private readonly forms: LibraryBrickForms = libraryBrickForms({ has: (library) => this.runtimes.has(library) || this.shortLibraries.has(library) });
  // The ids the app gives the bricks: short for the libraries named short, stored for the others
  private readonly appForms: LibraryBrickForms;
  private readonly missingBrickHint?: string;

  constructor(options: FunctionRegistryOptions) {
    this.store = options.store;
    this.extractor = options.extractor;
    this.sources = options.sources;
    this.missingBrickHint = options.missingBrickHint;
    this.shortLibraries = new Set(options.shortLibraries);
    this.appForms = libraryBrickForms(this.shortLibraries);
    for (const brick of options.library ?? []) {
      const id = storedLibraryBrickId(brick);
      const runtime = brick.info.metadata?.runtimeEnvId;
      if (runtime === undefined) {
        throw new Error(`library brick ${id} has no runtime id`);
      }
      if (this.library.has(id)) {
        throw new Error(`library brick ${id} is there twice`);
      }
      const libraryRuntime = this.runtimes.get(brick.library) ?? runtime;
      if (!equals(RuntimeEnvironmentIdSchema, libraryRuntime, runtime)) {
        throw new Error(`library brick ${id} has another runtime than the rest of ${brick.library}`);
      }
      this.runtimes.set(brick.library, libraryRuntime);
      if (brick.version !== undefined) {
        this.versions.set(brick.library, brick.version);
      }
      this.library.set(id, { name: `${brick.library}.${brick.path}`, package: brick.package, path: brick.path, info: brick.info });
    }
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
   * default source's library: its library is older than the dagboard, or the app doesn't have the library.
   */
  private missingBrick(functionId: string, library: string): string {
    const name = displayText(this.appForms.short(functionId));
    const shown = name.slice(0, name.lastIndexOf('/'));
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
        throw new RpcError(Code.NOT_FOUND, this.missingBrick(functionId, parts.environment));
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
        type: FUNCTION_INFO, id: name, object: { '@type': FUNCTION_INFO, ...(toGatewayJson(FunctionInfoSchema, info) as JsonObject) }, disallowOverwrite,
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
      type: FUNCTION_INFO, id: id.name, object: { '@type': FUNCTION_INFO, ...(toGatewayJson(FunctionInfoSchema, info) as JsonObject) }, disallowOverwrite,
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

/** A function id's parts: a library brick's org, bucket, environment and path, or a temporary brick's bucket and name. */
export type BrickId =
  | { kind: 'temporary'; bucket: string; name: string }
  | { kind: 'library'; org: string; bucket: string; environment: string; path: string };

/**
 * A function id's parts, in faasd-central's grammar (utils/fn-id-utils.go):
 * `<org>.<bucket>/<environment>/<path>` for a function in a repository, which is a library brick
 * here, such as `_root.lib/examples/math.sqrt`, and `<org>.<bucket>/<path>` or `_private/<path>`
 * for a temporary one. Throws INVALID_ARGUMENT, as faasd-central does, for any other id.
 */
export function brickId(functionId: string): BrickId {
  const parts = functionId.split('/');
  if (parts.length === 3 && parts[0].includes('.')) {
    const dot = parts[0].indexOf('.');
    return { kind: 'library', org: parts[0].slice(0, dot), bucket: parts[0].slice(dot + 1), environment: parts[1], path: parts[2] };
  }
  if (parts.length === 2) {
    if (parts[0] !== PRIVATE_BUCKET && !parts[0].includes('.')) {
      throw new RpcError(Code.INVALID_ARGUMENT, "field 'FunctionId' is not in the correct format, expected '<org>.<bucket>/<fnPath>'");
    }
    return { kind: 'temporary', bucket: parts[0], name: parts[1] };
  }
  throw new RpcError(Code.INVALID_ARGUMENT, "field 'FunctionId' is not in the correct format");
}

// Python's keywords, which `keyword.kwlist` lists. Its soft keywords, such as `match` and `type`, are identifiers
const KEYWORDS = new Set([
  'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif', 'else',
  'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise',
  'return', 'try', 'while', 'with', 'yield',
]);

// A temporary brick's name, which saves and imports check: Python identifiers, in ASCII,
// joined by single dots, none of them a keyword, such as `math.square` or `_helper`. A dot stands
// for a folder, as in a module's path. The brick editor's save form in ui-core
// (SaveFunctionForm.tsx) takes the same names. Bricks already stored with another name still open
// and run.
function checkBrickName(name: string): void {
  if (!name.split('.').every((part) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(part) && !KEYWORDS.has(part))) {
    throw new RpcError(Code.INVALID_ARGUMENT, `${JSON.stringify(name)} isn't a brick name: names are Python identifiers of letters, digits `
      + 'and underscores joined by single dots, such as math.square or _helper, and none of them a keyword such as class');
  }
}

// The browser workspace's bricks are `_private/<name>`, which `workspace/<name>` names too
const browserId = (functionId: string): string =>
  (functionId.startsWith(`${BROWSER_NAMESPACE}/`) ? `${PRIVATE_BUCKET}/${functionId.slice(BROWSER_NAMESPACE.length + 1)}` : functionId);

// A brick a store keeps, by its name there
async function storedInfo(store: ObjectStore, name: string, functionId: string): Promise<FunctionInfo> {
  let object: JsonObject | null;
  try {
    object = (await store.get(FUNCTION_INFO, name)).object;
  } catch (err) {
    throw wrapped(err, 'could not retrieve FunctionInfo from store');
  }
  const info = functionInfo(object);
  if (info === undefined) {
    throw new RpcError(Code.INTERNAL, `could not retrieve FunctionInfo from store: ${functionId} isn't a FunctionInfo`);
  }
  return info;
}

// The edition's one bucket is _private: another bucket's temporary bricks don't exist here
function temporaryName(id: { bucket: string; name: string }): string {
  if (id.bucket !== PRIVATE_BUCKET) {
    throw new RpcError(Code.NOT_FOUND, `there's no ${bucketLabel(id.bucket)} bucket here: the workspace's bricks are your own`);
  }
  return id.name;
}

// A stored FunctionInfo, or undefined when the object is something else
function functionInfo(object: JsonObject | null): FunctionInfo | undefined {
  const { '@type': typeUrl, ...fields } = object ?? {};
  if (typeof typeUrl !== 'string' || typeUrl.slice(typeUrl.lastIndexOf('/') + 1) !== FUNCTION_INFO) {
    return undefined;
  }
  return fromGatewayJson(FunctionInfoSchema, fields);
}

// As faasd-central lists metadata (registry.go:functionMetadataWithoutFixtures)
function withoutFixtures(metadata: FunctionMetadata): FunctionMetadata {
  const copy = clone(FunctionMetadataSchema, metadata);
  for (const input of copy.inputs) {
    if (input.spec !== undefined) {
      input.spec.fixture = undefined;
    }
  }
  return copy;
}

// faasd-central wraps the store's error and keeps its code
const wrapped = (err: unknown, context: string): RpcError =>
  new RpcError(err instanceof RpcError ? err.code : Code.INTERNAL, `${context}: ${messageOf(err)}`);
