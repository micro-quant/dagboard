// Where a dagboard lives, in the folder the workspace is kept in, for Share: the folder,
// or, where the folder is a git repo's working tree, its branch, the commit HEAD is at, the remote
// the branch pushes to and the commit it had of it, and the dagboard's files that HEAD's commit
// doesn't hold as the folder has them. Those are its `.dgb` and its results, and its library's
// files, which its bricks are, and the modules they import: the files a link pinned to a commit
// must hold for the recipient to see the dagboard as saved. Other dagboards' changes don't count.
//
// A repo the app keeps the history of (history.ts), with no remote, shares as the folder does,
// since nothing of it was pushed anywhere to share a commit from.
//
// It compares the files with git's blobs, as `git status` does, apart from .gitignore: like the
// sync, it leaves hidden files alone, and Python's __pycache__ too. A file whose lines end in CRLF,
// as git's autocrlf checks them out on Windows, is the blob with LF.

import type { FolderShare, GitShare } from '@microquant/contracts/storage';
import { withoutCredentials } from '@microquant/contracts/bundles';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { decode, dgbPath, PYPROJECT, readPyproject, resultsPath } from '../../bundles/repo.ts';
import { isBlob, openRepo } from './git.ts';
import { bytesOf, findFile, ignored, listFiles, type FolderHandle } from './handles.ts';
import { messageOf } from '../../errors.ts';

/** Where the dagboard titled `dagboard` lives in `folder`, which the app may read. */
export async function checkShare(folder: FolderHandle, dagboard: string): Promise<FolderShare | GitShare> {
  const files = await dagboardFiles(folder, dagboard);
  const saved = files.has(dgbPath(dagboard));
  const repo = await openRepo(folder);
  if (repo === undefined) {
    return { where: 'folder', folder: folder.name, access: 'granted', saved };
  }
  try {
    const { branch, head, remote, pushed, upstream } = await repo.state();
    if (remote === undefined && (await repo.keptByApp())) {
      return { where: 'folder', folder: folder.name, access: 'granted', saved };
    }
    const library = await libraryOf(folder);
    const committed = new Map<string, string>();
    if (head !== undefined) {
      if (library !== undefined) {
        for (const [path, id] of await repo.filesAt(head, library)) {
          if (!path.split('/').some(left)) {
            committed.set(path, id);
          }
        }
      }
      for (const path of [dgbPath(dagboard), resultsPath(dagboard)]) {
        const id = await repo.blobAt(head, path);
        if (id !== undefined) {
          committed.set(path, id);
        }
      }
    }
    const uncommitted: string[] = [];
    for (const [path, bytes] of files) {
      const id = committed.get(path);
      if (id === undefined || !(await isBlob(bytes, id))) {
        uncommitted.push(path);
      }
    }
    uncommitted.push(...[...committed.keys()].filter((path) => !files.has(path)));
    return {
      where: 'git',
      folder: folder.name,
      ...(branch !== undefined && { branch }),
      ...(head !== undefined && { head }),
      // Without the token or password a URL may carry, which the client has no use for
      ...(remote !== undefined && { remote: withoutCredentials(remote.url) }),
      ...(pushed !== undefined && { pushed }),
      upstream: upstream === true,
      headPushed: head !== undefined && pushed !== undefined && (pushed === head || (await repo.reaches(pushed, head))),
      inPushed: pushed !== undefined && (await repo.blobAt(pushed, dgbPath(dagboard))) !== undefined,
      saved,
      uncommitted: uncommitted.sort(),
    };
  } catch (err) {
    if (err instanceof RpcError) {
      throw err;
    }
    throw new RpcError(Code.FAILED_PRECONDITION, `The git repo in the folder ${folder.name} can't be read: ${messageOf(err)}`);
  }
}

// The dagboard's files in the folder, by path, with their bytes: its `.dgb` and its results where
// they're there, and its library's files
async function dagboardFiles(folder: FolderHandle, dagboard: string): Promise<Map<string, Uint8Array>> {
  const files = new Map<string, Uint8Array>();
  for (const path of [dgbPath(dagboard), resultsPath(dagboard)]) {
    const file = await findFile(folder, path);
    if (file !== undefined) {
      files.set(path, await bytesOf(file.handle));
    }
  }
  const library = await libraryOf(folder);
  if (library !== undefined) {
    for (const { path, handle } of await listFiles(folder, library, true)) {
      if (!path.split('/').some(left)) {
        files.set(path, await bytesOf(handle));
      }
    }
  }
  return files;
}

// The folder of the library's package, as pyproject.toml names it, or undefined without one
async function libraryOf(folder: FolderHandle): Promise<string | undefined> {
  const file = await findFile(folder, PYPROJECT);
  if (file === undefined) {
    return undefined;
  }
  try {
    return readPyproject(decode(PYPROJECT, await bytesOf(file.handle))).name;
  } catch {
    return undefined;
  }
}

// What the check leaves alone, as the sync does, and Python's cache
const left = (name: string): boolean => ignored(name) || name === '__pycache__';

