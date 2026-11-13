// The cloud drives the workspace can be kept in, and the subscriber's dagboard.ai account, one more
// such place: their names, the page their sign-in comes back to, their folders, and the requests that
// give the monoserver the window's token for one, list its folders and keep the workspace in one.

/**
 * The cloud drives the workspace can be kept in, and that drive items shared with the user open
 * from: Google Drive, with the `drive.file` scope, OneDrive, through Microsoft
 * Graph's app folder, and Dropbox's app folder.
 */
export type DriveProvider = 'google-drive' | 'onedrive' | 'dropbox';

export const DRIVE_PROVIDERS: readonly DriveProvider[] = ['google-drive', 'onedrive', 'dropbox'];

/**
 * A subscriber's dagboard.ai account, as a place to keep the workspace in a folder of, as in a
 * cloud drive: the account service's storage (account-storage.ts), which the user
 * signs in to with their account, and which only they open, from any browser they sign in to.
 */
export const ACCOUNT_DRIVE = 'dagboard';

/** Where the workspace can be kept in a folder that isn't on the device: a cloud drive, or the subscriber's account. */
export type StorageDrive = DriveProvider | typeof ACCOUNT_DRIVE;

export const STORAGE_DRIVES: readonly StorageDrive[] = [...DRIVE_PROVIDERS, ACCOUNT_DRIVE];

/** Each drive's name, and the account's, as the app shows it in a sentence. */
export const DRIVE_NAMES: Readonly<Record<StorageDrive, string>> = {
  'google-drive': 'Google Drive', onedrive: 'OneDrive', dropbox: 'Dropbox', [ACCOUNT_DRIVE]: 'your dagboard.ai account',
};

/**
 * The app's page that each drive's sign-in sends the user back to, under the app's base, which
 * answers the window that opened the sign-in on DRIVE_SIGN_IN_CHANNEL, with the sign-in's
 * parameters, the `state` it was opened with among them.
 */
export const DRIVE_SIGN_IN_PAGE = 'drive-sign-in.html';

/** The BroadcastChannel the sign-in page answers on. */
export const DRIVE_SIGN_IN_CHANNEL = 'microquant-drive-sign-in';

/**
 * A folder in a cloud drive, by the drive's id for it, with its name when it was chosen: in one of
 * StorageDrive's for the workspace's folder, which may be in the subscriber's account too.
 */
export interface DriveFolderRef<D extends StorageDrive = DriveProvider> {
  drive: D;
  id: string;
  name: string;
}

export interface DriveTokenRequest {
  drive: StorageDrive;
  /** The access token, or none to forget the last. */
  token?: string;
}

export interface DriveFoldersRequest {
  drive: StorageDrive;
}

export interface DriveFolders {
  /** The folders in the app's own folder, or the account's top folder, by name. */
  folders: DriveFolderRef<StorageDrive>[];
}

/**
 * A folder in the app's own folder, or the account's top folder: one there, by its id, or a new one,
 * by its name. `library` names the workspace's library: as UseRepoRequest's does for a drive others
 * reach, and as UseFolderRequest's does for the subscriber's account, which no one else opens.
 */
export type UseDriveRequest = ({ drive: StorageDrive; id: string } | { drive: StorageDrive; name: string }) & { library?: string };
