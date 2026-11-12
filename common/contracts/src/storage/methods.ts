// The Storage service's methods, each named by its request and what it answers.

const SERVICE = 'singleuser.Storage';

/** StorageStatusRequest → StorageStatus. */
export const STORAGE_STATUS = `${SERVICE}/Status`;
/**
 * UseFolderRequest → StorageStatus: keeps the workspace in the folder too, from now on, and syncs it
 * at once. That first sync stops before it writes anything, with what it would add to the folder
 * and to the browser as the status's `review`, until a Sync with `confirm`.
 */
export const STORAGE_USE_FOLDER = `${SERVICE}/UseFolder`;
/** UseBrowserRequest → StorageStatus: keeps the workspace in the browser only, and leaves the folder its files. */
export const STORAGE_USE_BROWSER = `${SERVICE}/UseBrowser`;
/**
 * SyncFolderRequest → StorageStatus: syncs the folder now, as once the window has its access again,
 * and with `upgrade`, upgrades a folder in the earlier releases' layout first. A sync that would
 * delete or replace the user's work in the browser stops first, and says so in the status's
 * `review`, until a Sync with `confirm`, or with `keep`, which writes the browser's versions back to
 * the folder instead. So does the first sync with a folder just chosen, which says what it would add
 * to each side, or that the folder keeps another workspace, of which `keep` keeps this browser's and
 * `confirm` the folder's. A Sync with `undo` undoes the last one confirmed, which the status's `undo`
 * names.
 */
export const STORAGE_SYNC = `${SERVICE}/Sync`;
/**
 * FolderHistoryRequest → StorageStatus: starts or stops keeping the git history of the folder on
 * the device that the workspace is kept in, from the next sync. Turning it off leaves the
 * folder's `.git` as it is.
 */
export const STORAGE_FOLDER_HISTORY = `${SERVICE}/FolderHistory`;
/** TabVisibility → {}: whether the tab is shown, which only its window knows, and which the syncs follow. */
export const STORAGE_VISIBLE = `${SERVICE}/Visible`;
/**
 * StorageChangesRequest → a stream of StorageChanges: the workspace's objects that change under
 * the window, as a sync brings in what changed in the folder, or another tab saves, so the
 * window reads them again. The first answer comes once the monoserver listens.
 */
export const STORAGE_CHANGES = `${SERVICE}/Changes`;
/**
 * ShareRequest → ShareCheck: where the dagboard lives, for its link. A folder the app may
 * write syncs first, so the check sees the dagboard as saved.
 */
export const STORAGE_SHARE = `${SERVICE}/Share`;

/**
 * DriveTokenRequest → {}: the access token the window has for a cloud drive, or the
 * subscriber's ID token for their account, which the monoserver holds in memory only, or
 * none once the user signs out. A folder in the drive syncs at once with a new one.
 */
export const STORAGE_DRIVE_TOKEN = `${SERVICE}/DriveToken`;
/** DriveFoldersRequest → DriveFolders: the folders in the app's own folder in a cloud drive, which the workspace can be kept in. */
export const STORAGE_DRIVE_FOLDERS = `${SERVICE}/DriveFolders`;
/**
 * UseDriveRequest → StorageStatus: keeps the workspace in a folder in a cloud drive too, from now
 * on, a new one in the app's own folder or one there already, and syncs it at once, as UseFolder does.
 */
export const STORAGE_USE_DRIVE = `${SERVICE}/UseDrive`;

/**
 * RepoTokenRequest → {}: the user's own token for a git host, which the monoserver holds in
 * memory only, or none once the user removes it. A repo on the host syncs at once with a new one.
 * With a path, a repo's own token, for the calls to that repo alone, in place of the host's.
 */
export const STORAGE_REPO_TOKEN = `${SERVICE}/RepoToken`;
/**
 * UseRepoRequest → StorageStatus: keeps the workspace in a branch of a repo on a git host too, from
 * now on, and syncs it at once, as UseFolder does: an empty repo gets the workspace, and one that
 * keeps a workspace is merged with it, once the user confirms the first sync's review, or, where
 * it keeps another workspace, which the review says, gives way to the one the user keeps.
 */
export const STORAGE_USE_REPO = `${SERVICE}/UseRepo`;
