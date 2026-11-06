// What a git source's files say of the dagboard workspace its repo keeps, at a commit: the library
// its pyproject.toml names, the environment its lock says it was made in, what its R libraries
// require, and the library's package, which the runtime hosts its bricks run in import. A repo that
// isn't a dagboard workspace is refused by its name, as adding a source refuses one.

import { Code, RpcError } from '@microquant/contracts/rpc';
import type { PyprojectLibrary } from '@microquant/contracts/repo-layout';
import type { PackageFile } from '@microquant/contracts/runtime-worker';
import { unzip } from '../bundles/files.ts';
import { decode, LOCK, PYPROJECT, readPyproject } from '../bundles/repo.ts';
import type { LocatedSource } from './driver.ts';
import {
  isNotAWorkspace, lockedEnvironment, notAWorkspace, readRLibraries, type LockedEnvironment, type RLibraryNeeds,
} from './workspace-files.ts';

/**
 * What a repo's read answers, refusing one that isn't a dagboard workspace, by its name, as adding a
 * source does: the read itself refuses only a repo with no pyproject.toml that names a library.
 */
export async function workspaceRead<T>(name: string, read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (err) {
    throw isNotAWorkspace(err)
      ? notAWorkspace('repo', name, { why: `${name} has no ${PYPROJECT} with a [tool.bricks] table, which names the library its Logic Bricks are` })
      : err;
  }
}

/** What a repo's R libraries require, from their DESCRIPTIONs, as GitObjects.fetch() read them beside its bundle. */
export const rLibrariesOf = (files: Map<string, Uint8Array> | undefined): Promise<RLibraryNeeds[]> =>
  readRLibraries([...(files?.keys() ?? [])].sort(), async (path) => files?.get(path));

/**
 * What a repo's bundle says of its library, and of the environment its lock says it was made in.
 * Throws FAILED_PRECONDITION for a lock of a newer format than the app reads.
 */
export function workspaceOf(bundle: Uint8Array): PyprojectLibrary & { locked?: LockedEnvironment } {
  const files = unzip(bundle);
  const library = readPyproject(decode(PYPROJECT, files.get(PYPROJECT)!));
  const locked = lockedEnvironment(files.get(LOCK), (err) =>
    new RpcError(Code.FAILED_PRECONDITION, `This repo keeps a workspace of a newer release of the app, which this one can't read: ${err.message}`));
  return { ...library, ...(locked !== undefined && { locked }) };
}

/** The parts of a located source that its repo's files give: its bundle's library and lock (workspaceOf), and its R libraries' needs, from `also`. */
export type WorkspaceFields = Pick<LocatedSource, 'library' | 'packages' | 'requiresEnvironment' | 'locked' | 'rLibraries'>;

/** What a read of a repo at a commit says of the workspace it keeps, as a located source gives it. Throws as workspaceOf() does. */
export async function workspaceFields(read: { bundle: Uint8Array; also?: Map<string, Uint8Array> }): Promise<WorkspaceFields> {
  const { name: library, packages, requiresEnvironment, locked } = workspaceOf(read.bundle);
  const rLibraries = await rLibrariesOf(read.also);
  return { library, packages, ...(requiresEnvironment !== undefined && { requiresEnvironment }), ...(locked !== undefined && { locked }), ...(rLibraries.length > 0 && { rLibraries }) };
}

/**
 * The library's package at a commit, its Python files, helpers included, which the hosts its
 * bricks run in put on their import path, so a brick imports its library's other modules,
 * and its pyproject.toml, whose [tool.bricks] packages its bricks may import. Each commit
 * runs in hosts of its own, so the package keeps its name there.
 */
export function packageFiles(files: Map<string, Uint8Array>): PackageFile[] {
  const pyproject = files.get(PYPROJECT);
  const library = pyproject === undefined ? undefined : readPyproject(decode(PYPROJECT, pyproject)).name;
  return library === undefined ? [] : [...files]
    .filter(([path]) => path === PYPROJECT || (path.startsWith(`${library}/`) && path.endsWith('.py')))
    .map(([path, data]) => ({ path, data }));
}
