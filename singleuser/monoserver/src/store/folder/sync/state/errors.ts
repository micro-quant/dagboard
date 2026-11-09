// The failures a sync stops on: a folder of a newer release, and those that end the whole sync rather than one file.

import { Code, RpcError } from '@microquant/contracts/rpc';
import { DriveError } from '../../../drive/api.ts';
import { named, type FolderHandle } from '../../handles.ts';

// Rethrows a newer format version, naming the folder
export function newer(folder: FolderHandle, err: unknown): void {
  if (err instanceof RpcError && err.code === Code.FAILED_PRECONDITION) {
    throw new RpcError(Code.FAILED_PRECONDITION, `The folder ${folder.name} keeps a workspace of a newer release of the app, which this one can't sync: ${err.message}`);
  }
}

// A failure that stops the sync rather than one file: the permission to the folder went, or a
// drive's folder can't be reached, or asks the user to sign in again
export function fatal(err: unknown): void {
  if (named(err, 'NotAllowedError') || named(err, 'SecurityError') || err instanceof DriveError || err instanceof RpcError && err.code === Code.CANCELLED) {
    throw err;
  }
}
