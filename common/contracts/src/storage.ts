// The single-user edition's Storage methods: where the monoserver's object store
// keeps the workspace, as its storage driver says, and, where the browser lets a page keep it in a
// folder on the device too, the methods that choose the folder, go back to the
// browser alone and sync. The app's backend-worker calls them and the monoserver serves them, over
// the postMessage RPC (rpc.ts), as Bundles' are (bundles.ts): they have no gateway method and no
// proto, so their names are in the `singleuser.` package. A folder crosses the port as its
// FileSystemDirectoryHandle, which postMessage copies as it copies bytes. Share says where a
// dagboard lives, for the link that opens it there. The cloud drives the workspace can be
// kept in are named here too, with the methods that give the monoserver the window's
// token for one, list the folders in the app's own folder there and keep the workspace in one. A
// subscriber's dagboard.ai account is one more such place: the account service's
// storage, which the window gives the monoserver the subscriber's Firebase ID token for. A repo
// on GitHub is one more place: the workspace is kept on one of its branches, as flat files
// in the repo layout, with the user's own token for the host, which the window gives the monoserver.
// A write the browser refuses for want of storage carries a reason of its own, STORAGE_FULL, which
// the app says in the user's language.
//
// Both ends are here because backend-worker and the monoserver may share only the contracts.

// The declarations are in storage/, one module per area, and re-exported here: the methods'
// names in methods.ts; where the workspace is kept, its status, in status.ts; a folder on the device
// and its requests in folder.ts; a sync's review, its undo and the Sync request in sync.ts; the tab's
// visibility and the changes under the window in changes.ts; where a dagboard lives, for Share, in
// share.ts; the cloud drives and the subscriber's account in drives.ts; a repo on a git host in
// repos.ts; and STORAGE_FULL, the browser's refusal for want of storage, in errors.ts.

export {
  STORAGE_CHANGES, STORAGE_DRIVE_FOLDERS, STORAGE_DRIVE_TOKEN, STORAGE_FOLDER_HISTORY, STORAGE_REPO_TOKEN, STORAGE_SHARE, STORAGE_STATUS,
  STORAGE_SYNC, STORAGE_USE_BROWSER, STORAGE_USE_DRIVE, STORAGE_USE_FOLDER, STORAGE_USE_REPO, STORAGE_VISIBLE,
} from './storage/methods.ts';
export type { BrowserStorageStatus, FolderStorageStatus, LibraryNameStatus, StorageLocation, StorageStatus, StorageStatusRequest } from './storage/status.ts';
export type { FolderAccess, FolderHistoryRequest, StorageFolderHandle, UseBrowserRequest, UseFolderRequest } from './storage/folder.ts';
export {
  SYNC_REPLACE_LIMIT, type SyncChange, type SyncFirst, type SyncFolderRequest, type SyncReview, type SyncUndo,
} from './storage/sync.ts';
export type { StorageChanges, StorageChangesRequest, TabVisibility } from './storage/changes.ts';
export type { BrowserShare, DriveShare, FolderShare, GitShare, RepoShare, ShareCheck, ShareRequest } from './storage/share.ts';
export {
  ACCOUNT_DRIVE, DRIVE_NAMES, DRIVE_PROVIDERS, DRIVE_SIGN_IN_CHANNEL, DRIVE_SIGN_IN_PAGE, STORAGE_DRIVES, type DriveFolderRef, type DriveFolders,
  type DriveFoldersRequest, type DriveProvider, type DriveTokenRequest, type StorageDrive, type UseDriveRequest,
} from './storage/drives.ts';
export {
  gitServer, isGitServer, REPO_FILE_LIMIT, type GitServer, type RepoHost, type RepoTokenRequest, type StorageRepo, type UseRepoRequest,
} from './storage/repos.ts';
export { BROWSER_STORAGE_ERROR_DOMAIN, isQuotaExceeded, STORAGE_FULL } from './storage/errors.ts';
