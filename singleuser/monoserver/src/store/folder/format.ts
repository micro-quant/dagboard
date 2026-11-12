// Which workspace format a folder keeps (bundles/repo/layout.ts), from its own files: format 4,
// where its lock says so or it has one of format 4's files, settings.json, pyenv.json, renv.json or
// `logicbricks/`, or else format 3. The app reads a folder in format 4 and writes none: the
// workspace isn't kept in one, and a source in one syncs read-only, as a folder the app may not
// write to does, its library's package in `logicbricks/python/<library>/`.

import { Code, RpcError } from '@microquant/contracts/rpc';
import { LOGICBRICKS_FOLDER, pythonLibraryFolder } from '@microquant/contracts/repo-layout';
import { format4Unwritten, isFormat4, LOCK, lockText, MARKER_FILES } from '../../bundles/repo.ts';
import { bytesOf, findFile, names, type FolderHandle } from './handles.ts';

/**
 * Whether `folder` keeps a workspace in format 4: by its own files, and unless `lock` is false,
 * which leaves it to the caller that reads the lock anyway, by its lock.
 */
export async function keepsFormat4(folder: FolderHandle, { lock: byLock = true }: { lock?: boolean } = {}): Promise<boolean> {
  const found = await names(folder);
  const own = found.filter((name) => MARKER_FILES.includes(name) || name === LOGICBRICKS_FOLDER).map((name) => (name === LOGICBRICKS_FOLDER ? `${name}/` : name));
  if (isFormat4(own)) {
    return true;
  }
  const lock = byLock ? await findFile(folder, LOCK) : undefined;
  return lock !== undefined && isFormat4([LOCK], lockText(await bytesOf(lock.handle)));
}

/** The folder of `library`'s package in `folder`, without its `/`: `<library>`, or `logicbricks/python/<library>` in format 4. */
export async function pythonFolderOf(folder: FolderHandle, library: string): Promise<string> {
  return (await keepsFormat4(folder)) ? pythonLibraryFolder(library).slice(0, -1) : library;
}

/**
 * The refusal, naming the folder, of one that keeps a workspace in format 4, which the app would
 * write format 3's files beside, as a folder the workspace is kept in.
 */
export const format4Refusal = (folder: FolderHandle): RpcError => new RpcError(
  Code.FAILED_PRECONDITION,
  `${format4Unwritten(`The folder ${folder.name}`)}: a newer release of the app keeps the workspace there, and this one keeps it in a folder of format 3, or an empty one`,
);
