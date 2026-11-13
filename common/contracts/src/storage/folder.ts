// A folder on the device that the workspace is kept in: its handle, whether the app may read
// and write it, and the requests that choose it, keep its git history and go back to the browser alone.

/** Whether the app may read and write the folder, as the File System Access API answers. */
export type FolderAccess = 'granted' | 'prompt' | 'denied';

/**
 * A folder the user chose: a FileSystemDirectoryHandle, typed by what both ends read of it here,
 * since the contracts have no DOM types.
 */
export interface StorageFolderHandle {
  readonly kind: 'directory';
  readonly name: string;
}

export interface UseFolderRequest {
  /** The folder the window's picker gave, which the app may read and write. */
  folder: StorageFolderHandle;
  /**
   * Whether the folder is a git repo too, whose history the app keeps in its `.git`, a commit per
   * sync that changes it. Default: true. A folder with a `.git` of the user's own gets none.
   */
  history?: boolean;
  /**
   * The name of the workspace's library, a Python package's in lower case, for a workspace whose
   * settings name none, where the folder names none either: a folder that keeps a workspace keeps
   * its own. Default: a new workspace's, one with no bricks of its own, is named from the folder's
   * name, and any other keeps the default, `workspace`.
   */
  library?: string;
}

export interface FolderHistoryRequest {
  /** Whether the app keeps the folder's git history, a commit per sync that changes it. */
  history: boolean;
}

/** No fields. */
export type UseBrowserRequest = Record<string, never>;
