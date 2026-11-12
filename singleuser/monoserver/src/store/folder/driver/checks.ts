// A folder's checks before the driver keeps the workspace in it, or keeps its git history: each
// reads the folder and refuses with the RpcError the window shows, and none writes, so a folder
// refused is left as it was, and the device keeps the choice it had.

import { Code, RpcError } from '@microquant/contracts/rpc';
import { format4Refusal, keepsFormat4 } from '../format.ts';
import { access, present, type FolderHandle } from '../handles.ts';
import { canKeepHistory } from '../history.ts';
import { checkFormat, keepsWorkspace } from '../sync.ts';

/**
 * Refuses, in this order, a folder the app may not write, with PERMISSION_DENIED, one that isn't
 * there anymore, with NOT_FOUND, and with FAILED_PRECONDITION one that keeps a workspace in format
 * 4, which the app reads and doesn't write yet, unless it's `readOnly`, as a source's folder may be,
 * one that has other files and no workspace, or keeps a workspace of a newer format.
 */
export async function checkChosen(folder: FolderHandle, { readOnly = false }: { readOnly?: boolean } = {}): Promise<void> {
  if ((await access(folder)) !== 'granted') {
    throw new RpcError(Code.PERMISSION_DENIED, `The app may not read and write the folder ${folder.name}`);
  }
  await present(folder);
  const format4 = await keepsFormat4(folder);
  if (format4 && !readOnly) {
    throw format4Refusal(folder);
  }
  if (!format4 && !(await keepsWorkspace(folder))) {
    throw new RpcError(Code.FAILED_PRECONDITION, `The folder ${folder.name} has other files, and no workspace: choose an empty folder, or one that keeps a workspace`);
  }
  await checkFormat(folder);
}

/**
 * Refuses to keep the git history of a folder the app may not read, with PERMISSION_DENIED, and of
 * one with a `.git` of the user's own, which the app leaves alone, with FAILED_PRECONDITION.
 */
export async function checkHistory(folder: FolderHandle): Promise<void> {
  if ((await access(folder)) !== 'granted') {
    throw new RpcError(Code.PERMISSION_DENIED, `The app may not read the folder ${folder.name}`);
  }
  if (!(await canKeepHistory(folder))) {
    throw new RpcError(Code.FAILED_PRECONDITION, `The folder ${folder.name} has a git repo of its own, which the app leaves alone`);
  }
}
