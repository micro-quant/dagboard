// A default source's libraries' metadata at the commit the workspace reads it at (default.ts): the
// bricks the app lists, without importing them. A browser can't describe hundreds of Python
// bricks before their first list, so a Python library's metadata comes, in this order, from:
// - what the workspace kept of it at that commit, from an earlier read;
// - the repo, where it keeps the library's file, `.dagboard/libraries/<name>.json`, as the app's
//   build writes it (registry/library.ts);
// - the app's own description of the library, which its build wrote from the release the app
//   starts new workspaces at: each brick whose code at the commit is the code it describes keeps its
//   metadata, so a commit with the same bricks reads as the release did.
// The workspace keeps what the last two gave, so it reads the same after the app moves to another
// release. A brick none of them describes isn't listed, and the source says which. An R library's
// metadata is read from its bricks' roxygen tags at the commit, as the app's build reads them
// (@microquant/r-bridge's libraryFile).

import type { JsonObject, JsonValue } from '@bufbuild/protobuf';
import type { PackageFile, RLibrary } from '@microquant/contracts/runtime-worker';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { libraryFile } from '@microquant/r-bridge/library';
import type { LibraryFile } from '../../registry/library.ts';
import type { ObjectStore } from '../../store/object-store.ts';

/** The type of the objects the workspace keeps a library's metadata in. */
const KEPT_TYPE = 'google.protobuf.Struct';
/** The prefix of their ids, before `<library>@<commit>`. */
export const KEPT_PREFIX = 'default-sources.library/';

const keptId = (library: string, commit: string): string => `${KEPT_PREFIX}${library}@${commit}`;

// A module that defines a brick, as bridge-core finds one: a line that starts defining handle(),
// whose signature may run over several lines
const BRICK = /^def\s+handle\([\s\S]*\)[\s\S]*:/mu;

/** A library's metadata, and its bricks at the commit that nothing describes, by module path. */
export interface Described {
  file: LibraryFile;
  undescribed: string[];
}

const asLibraryFile = (value: unknown, name: string): LibraryFile | undefined => {
  const file = value as Partial<LibraryFile> | null;
  return typeof file === 'object' && file !== null && file.name === name && Array.isArray(file.bricks) ? file as LibraryFile : undefined;
};

const parse = (bytes: Uint8Array): unknown => {
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    return undefined;
  }
};

/** A brick's code, as a file holds it and bridge-core reads it: its line ends as `\n`. */
const codeText = (bytes: Uint8Array): string => new TextDecoder().decode(bytes).replace(/\r\n?/gu, '\n');

/**
 * The bricks of a Python library's package, by module path, with their code, as bridge-core finds
 * them: each module of `packages`, its files by their paths from the package's parent, in a folder
 * with an `__init__.py`, whose name doesn't start with `_`, that defines handle().
 */
export function packageBricks(packages: readonly PackageFile[], pkg: string): Map<string, string> {
  const bricks = new Map<string, string>();
  const paths = new Set(packages.map(({ path }) => path));
  for (const { path, data } of packages) {
    const name = path.slice(path.lastIndexOf('/') + 1);
    if (!path.startsWith(`${pkg}/`) || !name.endsWith('.py') || name.startsWith('_') || !paths.has(`${path.slice(0, path.lastIndexOf('/'))}/__init__.py`)) continue;
    const code = codeText(data);
    if (BRICK.test(code)) {
      bricks.set(path.slice(pkg.length + 1, -'.py'.length).replaceAll('/', '.'), code);
    }
  }
  return bricks;
}

/**
 * `described`, the app's file of a library, cut down to the bricks of `bricks` whose code is its
 * own, and the other bricks of `bricks`.
 */
export function matchDescription(described: LibraryFile, bricks: ReadonlyMap<string, string>): Described {
  const kept = described.bricks.filter(({ path, info }) => {
    const code = (info as { code?: unknown } | null)?.code;
    return typeof code === 'string' && bricks.get(path) === code.replace(/\r\n?/gu, '\n');
  });
  const held = new Set(kept.map(({ path }) => path));
  return { file: { ...described, bricks: kept }, undescribed: [...bricks.keys()].filter((path) => !held.has(path)).sort() };
}

/** Where a Python library's metadata may come from, beside what the workspace keeps. */
export interface PythonSources {
  /** The repo's own file of the library, at the commit, if it keeps one. */
  repo?: Uint8Array;
  /** The app's own file of the library, as its build wrote it, or undefined where it has none. */
  app: () => Promise<unknown>;
}

/**
 * A Python library's metadata at `commit`, whose package's files are `packages`: what `store`
 * keeps of it, or the repo's, or the app's, cut down to the bricks whose code it describes. It
 * keeps the repo's or the app's in `store` when they describe every brick. Rejects with
 * FAILED_PRECONDITION when none of them describes any brick of it.
 */
export async function describePython(
  store: ObjectStore, library: string, pkg: string, commit: string, packages: readonly PackageFile[], { repo, app }: PythonSources,
): Promise<Described> {
  const kept = await store.get(KEPT_TYPE, keptId(library, commit)).then(({ object }) => asLibraryFile(object?.file, library), () => undefined);
  if (kept !== undefined) {
    return { file: kept, undescribed: [] };
  }
  const bricks = packageBricks(packages, pkg);
  const own = repo === undefined ? undefined : asLibraryFile(parse(repo), library);
  const given = own ?? asLibraryFile(await app().catch(() => undefined), library);
  if (given === undefined) {
    throw new RpcError(Code.FAILED_PRECONDITION, `The app has no description of the library ${library} at commit ${commit.slice(0, 7)}, so it can't list its Logic Bricks`);
  }
  const described = own !== undefined ? { file: own, undescribed: [] } : matchDescription(given, bricks);
  if (described.file.bricks.length === 0 && bricks.size > 0) {
    throw new RpcError(
      Code.FAILED_PRECONDITION,
      `The app's description of the library ${library} is of version ${given.version}, whose Logic Bricks differ from those at commit ${commit.slice(0, 7)}, so it can't list them`,
    );
  }
  if (described.undescribed.length === 0) {
    await store.save({
      type: KEPT_TYPE, id: keptId(library, commit), object: { '@type': KEPT_TYPE, file: described.file as unknown as JsonValue } satisfies JsonObject,
    }).catch(() => {});
  }
  return described;
}

/** An R library's metadata, from its bricks' roxygen tags. */
export const describeR = (library: RLibrary): LibraryFile => libraryFile(library) as unknown as LibraryFile;

/** Drops the metadata `store` keeps of the libraries at commits that aren't `keep`'s, `<library>@<commit>`. */
export async function dropDescriptions(store: ObjectStore, keep: ReadonlySet<string>): Promise<void> {
  const stale = (await store.list(KEPT_TYPE, `^${KEPT_PREFIX.replaceAll('.', '\\.')}`))
    .filter(({ id }) => !keep.has(id.slice(KEPT_PREFIX.length)))
    .map(({ id }) => ({ type: KEPT_TYPE, id }));
  if (stale.length > 0) {
    await store.write({ delete: stale });
  }
}
