// A folder's driver's status, from what the device keeps of the folder: its name, the access to
// it, its last sync and the counts that sync left, and what waits for the user's word.

import type { FolderAccess, FolderStatus } from '../../driver.ts';
import type { FolderChoice } from '../device.ts';
import type { FolderHandle } from '../handles.ts';

/**
 * The name the status shows: a drive's folder's own, a repo's branch as its host and path, or the
 * folder's handle's, since the File System Access API gives no path.
 */
export const folderName = (choice: FolderChoice, folder: FolderHandle | undefined): string =>
  choice.drive?.name ?? (choice.repo && `${choice.repo.host}/${choice.repo.path}`) ?? folder?.name ?? '';

/**
 * The status of the folder `choice` names, opened as `folder`, with the access the app has to it,
 * and whether it's a folder on the device with a `.git` of the user's own. The history the app
 * keeps shows only where the `.git` is the app's: one of the user's own shows as `ownGit` instead.
 * The undo shows when its sync ran and what it deleted and replaced, not where it keeps their copies.
 */
export function folderStatus(choice: FolderChoice, folder: FolderHandle | undefined, allowed: FolderAccess, ownGit: boolean): FolderStatus {
  const { drive, repo, lastSync, conflicts, skipped, missing, upgrade, history, review, undo } = choice;
  return {
    location: 'folder', folder: folderName(choice, folder),
    ...(drive !== undefined && { drive: drive.drive }), ...(repo !== undefined && { repo }),
    access: allowed, ...(lastSync !== undefined && { lastSync }),
    conflicts, skipped, ...(missing && { missing: true }), ...(upgrade === 'ask' && { upgrade: true }), ...(review !== undefined && { review }),
    ...(undo !== undefined && { undo: { at: undo.at, deleted: undo.deleted, replaced: undo.replaced } }),
    ...(history && !ownGit && { history: true }), ...(ownGit && { ownGit: true }),
  };
}
