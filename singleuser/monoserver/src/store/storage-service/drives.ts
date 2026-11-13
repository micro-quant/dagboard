// The Storage service's methods for the cloud drives: the token the window has for a drive, the
// folders in the app's own folder there, and the one the workspace is kept in.

import { Code, RpcError } from '@microquant/contracts/rpc';
import {
  ACCOUNT_DRIVE, DRIVE_NAMES, STORAGE_DRIVES, type DriveFolders, type DriveFoldersRequest, type DriveTokenRequest, type StorageDrive, type UseDriveRequest,
} from '@microquant/contracts/storage';
import { CASELESS, type DriveItem, type Drives } from '../drive/index.ts';
import type { FolderDriver } from '../folder/index.ts';
import type { PlaceLibrary } from './library.ts';
import { sourceThere, type SourceFolders } from './source-folders.ts';

/** Holds the token the window has for the drive, or forgets the drive's, and a folder in it syncs at once with a new one. */
export function holdDriveToken(drives: Drives, request: DriveTokenRequest): void {
  const drive = driveOf(request, drives);
  if (request.token !== undefined && (typeof request.token !== 'string' || request.token === '')) {
    throw new RpcError(Code.INVALID_ARGUMENT, 'DriveToken takes the access token, or none');
  }
  drives.setToken(drive, request.token);
}

/** The folders in the app's own folder in the drive, by name: Google Drive's "dagboard.ai", made the first time, or the app folder. */
export async function listDriveFolders(drives: Drives, request: DriveFoldersRequest): Promise<DriveFolders> {
  const drive = driveOf(request, drives);
  const api = drives.api(drive);
  const items = await api.children(await api.appFolder());
  const folders = items.filter((item) => item.kind === 'folder').map(({ id, name }) => ({ drive, id, name }));
  return { folders: folders.sort((a, b) => a.name.localeCompare(b.name)) };
}

/**
 * Keeps the workspace in a folder in the drive too, through `folder`, its driver: the folder there
 * with the request's id, or a new one in the app's own folder with its name, or the one of that
 * name there already, but none of `sources`' folders. `library` names the workspace's library for
 * the folder, which others reach, but for the subscriber's account's: it may refuse, before any
 * folder is made.
 */
export async function useDriveFolder(
  folder: FolderDriver, drives: Drives, sources: SourceFolders | undefined, request: UseDriveRequest, library: PlaceLibrary = async () => undefined,
): Promise<void> {
  const drive = driveOf(request, drives);
  const api = drives.api(drive);
  const shared = drive !== ACCOUNT_DRIVE;
  // A workspace whose library must be named first is refused before a new folder is made for it
  const named = 'name' in request && typeof request.name === 'string' ? await library({ name: request.name.trim(), shared }) : undefined;
  let item: DriveItem;
  if ('id' in request && typeof request.id === 'string' && request.id !== '') {
    item = await api.item(request.id);
  } else if ('name' in request && typeof request.name === 'string' && isName(request.name.trim())) {
    // The one of that name there already, as the drive compares names, since Google Drive would make a second
    const name = request.name.trim();
    const parent = await api.appFolder();
    const key = (of: string) => (CASELESS[drive] ? of.toLowerCase() : of);
    const there = (await api.children(parent)).filter((child) => child.kind === 'folder' && key(child.name) === key(name));
    item = there.sort((a, b) => b.modified - a.modified)[0] ?? (await api.makeFolder(parent, name));
  } else {
    throw new RpcError(Code.INVALID_ARGUMENT, 'UseDrive takes the id of a folder in the drive, or the name of a new one, without a slash');
  }
  if (item.kind !== 'folder') {
    throw new RpcError(Code.FAILED_PRECONDITION, `${JSON.stringify(item.name)} isn't a folder`);
  }
  const source = await sources?.drive({ drive, id: item.id });
  if (source !== undefined) {
    throw sourceThere(item.name, source);
  }
  const chosen = named ?? (await library({ name: item.name, shared }));
  const chosenFolder = { drive, id: item.id, name: item.name };
  await (chosen === undefined ? folder.useDrive(chosenFolder) : folder.useDrive(chosenFolder, { library: chosen }));
}

// The request's drive, which `drives` must reach: the account only where the build offers accounts
function driveOf(request: { drive?: unknown } | undefined, drives: Drives): StorageDrive {
  const drive = request?.drive;
  if (!STORAGE_DRIVES.includes(drive as StorageDrive)) {
    throw new RpcError(Code.INVALID_ARGUMENT, `The app knows no cloud drive ${JSON.stringify(drive)}`);
  }
  if (!drives.has(drive as StorageDrive)) {
    throw new RpcError(Code.FAILED_PRECONDITION, `This app can't keep the workspace in ${DRIVE_NAMES[drive as StorageDrive]}`);
  }
  return drive as StorageDrive;
}

// A folder's name, as the drives and the folder's handles take one
const isName = (name: string): boolean => name !== '' && name !== '.' && name !== '..' && !/[/\\]/.test(name);
