// A default source's libraries' metadata at the commit the workspace reads it at (default.ts): the
// bricks the app lists, without importing them. A browser can't describe hundreds of Python
// bricks before their first list, so a Python library's metadata comes, in this order, from:
// - what the workspace kept of it at that commit, from an earlier read;
// - the repo, which keeps the library's file at each release tag, `.dagboard/libraries/<name>.json`,
//   as the library's release script writes it with bridge-core's describer (registry/library.ts).
// The workspace keeps the repo's, so it reads the same offline, and after the app moves to another
// release. A brick the file doesn't describe isn't listed, and the source says which. An R
// library's metadata is read from its bricks' roxygen tags at the commit (@microquant/r-bridge's
// libraryFile).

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

/** The bricks of `bricks` that `described`, a library's file, doesn't list, by module path, sorted. */
export function undescribedBricks(described: LibraryFile, bricks: ReadonlyMap<string, string>): string[] {
  const held = new Set(described.bricks.map(({ path }) => path));
  return [...bricks.keys()].filter((path) => !held.has(path)).sort();
}

/**
 * A Python library's metadata at `commit`, whose package's files are `packages`: what `store`
 * keeps of it, or the repo's own file of it, `repo`, which it keeps in `store` when the file
 * lists every brick of the package. Rejects with FAILED_PRECONDITION when the workspace keeps none
 * and the repo has no file of it.
 */
export async function describePython(
  store: ObjectStore, library: string, pkg: string, commit: string, packages: readonly PackageFile[], repo: Uint8Array | undefined,
): Promise<Described> {
  const kept = await store.get(KEPT_TYPE, keptId(library, commit)).then(({ object }) => asLibraryFile(object?.file, library), () => undefined);
  if (kept !== undefined) {
    return { file: kept, undescribed: [] };
  }
  const file = repo === undefined ? undefined : asLibraryFile(parse(repo), library);
  if (file === undefined) {
    throw new RpcError(
      Code.FAILED_PRECONDITION,
      `The repo keeps no description of the library ${library} at commit ${commit.slice(0, 7)}, .dagboard/libraries/${library}.json, so the app can't list its Logic Bricks`,
    );
  }
  const undescribed = undescribedBricks(file, packageBricks(packages, pkg));
  if (undescribed.length === 0) {
    await store.save({
      type: KEPT_TYPE, id: keptId(library, commit), object: { '@type': KEPT_TYPE, file: file as unknown as JsonValue } satisfies JsonObject,
    }).catch(() => {});
  }
  return { file, undescribed };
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
