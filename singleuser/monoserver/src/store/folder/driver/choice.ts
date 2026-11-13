// What the device records of the folder the workspace is kept in, as it's chosen: a folder on the
// device by its handle, a folder in a cloud drive by its drive, id and name, or a repo's branch by
// its host, path and branch. Each is opened afresh from that record for each sync, so the record
// keeps nothing else of the drive's folder or the repo, the user's token least of all.

import type { DriveFolderRef, StorageDrive, StorageRepo } from '@microquant/contracts/storage';
import type { FolderChoice } from '../device.ts';

/** Where the chosen folder is: one of a handle, a drive's folder or a repo's branch. */
export type ChosenFolder = Pick<FolderChoice, 'handle' | 'drive' | 'repo'>;

/** A folder in a cloud drive, as the device records it. */
export const chosenDrive = (folder: DriveFolderRef<StorageDrive>): ChosenFolder => ({ drive: { drive: folder.drive, id: folder.id, name: folder.name } });

/** A repo's branch, as the device records it. */
export const chosenRepo = (repo: StorageRepo): ChosenFolder => ({ repo: { host: repo.host, path: repo.path, branch: repo.branch } });

/**
 * The device's record of a folder just chosen, at `now`: no sync yet, so no conflicts or files
 * skipped, its history kept where the user asked for it and the folder has no `.git` of its own,
 * and the name its library takes where neither side names one, if any.
 */
export function newChoice(named: ChosenFolder, now: Date, history: boolean, library?: string): FolderChoice {
  return { ...named, chosen: now.toISOString(), conflicts: 0, skipped: 0, ...(history && { history: true }), ...(library !== undefined && { library }) };
}

/** Whether the choice is a folder on the device, rather than one in a drive or a repo's branch. */
export const onDevice = (choice: FolderChoice): boolean => choice.handle !== undefined && choice.drive === undefined && choice.repo === undefined;
