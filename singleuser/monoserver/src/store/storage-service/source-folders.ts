// The sources the user added whose folders sync, as the Storage methods see them: the workspace
// can't be kept in one of their folders too, since two syncs would write it.

import { Code, RpcError } from '@microquant/contracts/rpc';
import type { ShareCheck } from '@microquant/contracts/storage';
import type { SourcesChange } from '../../sources/sources.ts';
import type { FolderHandle } from '../folder/handles.ts';

/** The sources the user added whose folders sync, which the workspace can't be kept in too, since two syncs would write them. */
export interface SourceFolders {
  /** The title of the source whose folder on the device is `folder`, or undefined for none. */
  folder(folder: FolderHandle): Promise<string | undefined>;
  /** The title of the source whose folder in a drive is `drive`'s, or undefined for none. */
  drive(drive: { drive: string; id: string }): Promise<string | undefined>;
  /** Where the dagboard of the source the user added with the namespace `bucket` lives, for Share's link (Sources.share). */
  share?(bucket: string, dagboard: string): Promise<ShareCheck>;
  /** Calls `listener` with each change made to the sources elsewhere (Sources.onChange). Returns the unsubscribe. */
  onChange?(listener: (change: SourcesChange) => void): () => void;
}

// The refusal of a folder that a source syncs already
export const sourceThere = (name: string, source: string): RpcError =>
  new RpcError(Code.INVALID_ARGUMENT, `${name} is the source ${source} already, so the workspace can't be kept there too: remove the source first`);
