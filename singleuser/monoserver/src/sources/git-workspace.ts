// What a git source's files say of the dagboard workspace its repo keeps, at a commit: the library
// its pyproject.toml names, or its settings.json in workspace format 4, the environment its lock
// says it was made in, what its R libraries require, and the library's package, which the runtime
// hosts its bricks run in import. A repo that isn't a dagboard workspace is refused by its name, as
// adding a source refuses one.

import { Code, RpcError } from '@microquant/contracts/rpc';
import type { PyprojectLibrary } from '@microquant/contracts/repo-layout';
import type { PackageFile } from '@microquant/contracts/runtime-worker';
import { unzip } from '../bundles/files.ts';
import { layoutOf, LOCK, PYPROJECT, type RepoLayout } from '../bundles/repo.ts';
import { declaredFields, pythonDeclarations, type PythonDeclarations } from './declarations.ts';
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
      ? notAWorkspace('repo', name, {
        why: `${name} has no ${PYPROJECT} with a [tool.bricks] table, nor a workspace's settings.json, which name the library its Logic Bricks are`,
      })
      : err;
  }
}

/**
 * What a repo's R libraries require, from their DESCRIPTIONs, as GitObjects.fetch() read them
 * beside its bundle: format 3's, or in format 4, the R library its settings.json names, with its
 * renv.json, where it has one.
 */
const rLibrariesOf = (files: Map<string, Uint8Array> | undefined, layout: RepoLayout): Promise<RLibraryNeeds[]> => {
  const paths = [...(files?.keys() ?? [])].sort();
  if (layout.format === 3) {
    return readRLibraries(paths, async (path) => files?.get(path));
  }
  const { r } = layout.names;
  return readRLibraries(r === undefined ? [] : paths.filter((path) => path === `logicbricks/r/${r}/DESCRIPTION`), async (path) => files?.get(path), layout);
};

/**
 * What a repo's bundle says of its library, in either format, and of the environment its lock says
 * it was made in. Throws FAILED_PRECONDITION for a lock of a newer format than the app reads.
 */
function workspaceOf(bundle: Uint8Array): PyprojectLibrary & { layout: RepoLayout; declarations: PythonDeclarations; locked?: LockedEnvironment } {
  const files = unzip(bundle);
  const newer = (err: RpcError) => new RpcError(Code.FAILED_PRECONDITION, `This repo keeps a workspace of a newer release of the app, which this one can't read: ${err.message}`);
  let layout: RepoLayout;
  try {
    layout = layoutOf(files);
  } catch (err) {
    throw err instanceof RpcError && err.code === Code.FAILED_PRECONDITION ? newer(err) : err;
  }
  const locked = lockedEnvironment(files.get(LOCK), newer);
  const pyproject = layout.format === 3 ? new TextDecoder().decode(files.get(PYPROJECT)) : undefined;
  return { ...layout.library, layout, declarations: pythonDeclarations(layout, pyproject), ...(locked !== undefined && { locked }) };
}

/** The parts of a located source that its repo's files give: its bundle's format, library and lock (workspaceOf), and its R libraries' needs, from `also`. */
export type WorkspaceFields = Pick<LocatedSource, 'format' | 'library' | 'packages' | 'requiresEnvironment' | 'declarations' | 'locked' | 'rLibraries'>;

/** What a read of a repo at a commit says of the workspace it keeps, as a located source gives it. Throws as workspaceOf() does. */
export async function workspaceFields(read: { bundle: Uint8Array; also?: Map<string, Uint8Array> }): Promise<WorkspaceFields> {
  const { layout, declarations, name: library, packages, requiresEnvironment, locked } = workspaceOf(read.bundle);
  const rLibraries = await rLibrariesOf(read.also, layout);
  return {
    format: layout.format, library, packages, ...declaredFields(declarations, requiresEnvironment), ...(locked !== undefined && { locked }),
    ...(rLibraries.length > 0 && { rLibraries }),
  };
}

/**
 * The library's package at a commit, its Python files, helpers included, which the hosts its
 * bricks run in put on their import path, so a brick imports its library's other modules, each
 * at its path from the package's parent, and its pyproject.toml, whose [tool.bricks] packages its
 * bricks may import. Each commit runs in hosts of its own, so the package keeps its name there.
 * A commit in format 4 declares those packages in its pyenv.json, which the hosts get as the
 * pyproject.toml that would declare the same (startPyproject). None for files with no library.
 */
export function packageFiles(files: Map<string, Uint8Array>): PackageFile[] {
  let layout: RepoLayout;
  try {
    layout = layoutOf(files);
  } catch {
    return [];
  }
  const { folder, format, library } = layout;
  const top = folder.slice(0, -`${library.name}/`.length);
  const code = [...files]
    .filter(([path]) => path.startsWith(folder) && path.endsWith('.py'))
    .map(([path, data]) => ({ path: path.slice(top.length), data }));
  const declaration = format === 3 ? files.get(PYPROJECT)! : new TextEncoder().encode(startPyproject(library));
  return [{ path: PYPROJECT, data: declaration }, ...code].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/**
 * The pyproject.toml that declares what a format-4 library declares in its pyenv.json, as Start's
 * packages carry a library's declaration: its name and the packages its bricks import, in
 * [tool.bricks]. It goes to the runtime hosts alone, and no repo has it.
 */
export function startPyproject({ name, packages }: PyprojectLibrary): string {
  return `[tool.bricks]\nname = "${name}"\npackages = [${packages.map((pkg) => `"${pkg}"`).join(', ')}]\n`;
}
