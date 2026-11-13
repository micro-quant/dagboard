// Where a folder's driver keeps the workspace, as the user chooses: a folder on the device, a folder
// in a cloud drive, or a repo's branch on a git host, each checked, recorded on the device and synced
// at once, under the lock; the folder's git history, turned on or off for a folder on the device;
// or the browser alone again. And which of those is chosen now. A folder in the subscriber's
// account is recorded with the account it's in, and chosen afresh when another account signs in.

import { Code, RpcError } from '@microquant/contracts/rpc';
import { ACCOUNT_DRIVE, type DriveFolderRef, type StorageDrive, type StorageRepo } from '@microquant/contracts/storage';
import type { FolderChoice } from '../device.ts';
import type { FolderHandle } from '../handles.ts';
import { canKeepHistory } from '../history.ts';
import type { SyncReport } from '../sync.ts';
import { checkChosen, checkHistory } from './checks.ts';
import { chosenDrive, chosenRepo, newChoice, onDevice, type ChosenFolder } from './choice.ts';
import { SyncingDriver } from './syncs.ts';

/** The name the workspace's library takes in a folder just chosen, where neither the user's settings nor the folder name one. */
export interface LibraryChoice {
  library?: string;
}

export abstract class ChoosingDriver extends SyncingDriver {
  /** The folder on the device the workspace is kept in too, or undefined when it's in the browser only, or in a drive. */
  async chosen(): Promise<FolderHandle | undefined> {
    return (await this.device.folder())?.handle;
  }

  /** The folder in a cloud drive the workspace is kept in too, or undefined when it's in the browser only, or on the device. */
  async chosenDrive(): Promise<DriveFolderRef<StorageDrive> | undefined> {
    return (await this.device.folder())?.drive;
  }

  /** The repo's branch the workspace is kept in too, or undefined when it's not in one. */
  async chosenRepo(): Promise<StorageRepo | undefined> {
    return (await this.device.folder())?.repo;
  }

  /**
   * Keeps the workspace in `folder` too, from now on, and syncs it at once. That first sync stops
   * for the user's word, with what it would add to the folder and to the working copy as the
   * status's review, and a sync with `confirm` does it: an empty folder, or one with only a README
   * or a licence, gets the workspace, and one that keeps a workspace already is merged with it, the
   * newer side winning each file; one in format 1's layout waits for the user's word to upgrade
   * it, which its status asks for. Refuses, choosing nothing, a folder the
   * app may not write, with PERMISSION_DENIED, one that isn't there anymore, with NOT_FOUND, and
   * with FAILED_PRECONDITION one that has other files and no workspace, or keeps a workspace of a
   * newer format. With `history`, the folder is a git repo too, whose history the app keeps, unless
   * it has a `.git` of the user's own, which the app leaves alone. With `library`, the workspace's
   * library takes that name where neither the user's settings nor the folder name one.
   */
  use(folder: FolderHandle, { history = false, library }: { history?: boolean } & LibraryChoice = {}): Promise<SyncReport> {
    return this.choose(this.reading(folder), { handle: folder }, history && !this.readOnly, library);
  }

  /**
   * Keeps the workspace in a folder in a cloud drive too, as `use` keeps it in one on the
   * device, with its refusals: PERMISSION_DENIED while the window has given no token for the drive,
   * and FAILED_PRECONDITION where the workspace can't be kept in a drive. `library` is as `use`'s.
   */
  useDrive(folder: DriveFolderRef<StorageDrive>, { library }: LibraryChoice = {}): Promise<SyncReport> {
    const opened = this.drives?.open(folder);
    if (opened === undefined) {
      return Promise.reject(new RpcError(Code.FAILED_PRECONDITION, "This app can't keep the workspace in a cloud drive"));
    }
    return this.choose(this.reading(opened), chosenDrive(folder), false, library);
  }

  /**
   * Keeps the workspace in a branch of a repo on a git host too, as `use` keeps it in a
   * folder on the device, with its refusals: PERMISSION_DENIED while the window has given no token
   * for the host, and FAILED_PRECONDITION where the workspace can't be kept in a repo there.
   * `library` is as `use`'s.
   */
  useRepo(repo: StorageRepo, { library }: LibraryChoice = {}): Promise<SyncReport> {
    const opened = this.openRepo(repo);
    if (opened === undefined) {
      return Promise.reject(new RpcError(Code.FAILED_PRECONDITION, `This app can't keep the workspace in a repo on ${repo.host}`));
    }
    return this.choose(opened, chosenRepo(repo), false, library);
  }

  /**
   * Starts or stops keeping the git history of the folder on the device that the workspace is kept
   * in. On, the next sync commits the folder's files in its `.git`, which it makes where
   * there's none; off, the syncs commit no more, and the folder's `.git` stays as it is. Refuses
   * with FAILED_PRECONDITION where the workspace isn't kept in a folder on the device, or, to turn
   * it on, where the folder has a `.git` of the user's own, and with PERMISSION_DENIED where the
   * app may not read the folder to tell.
   */
  keepHistory(history: boolean): Promise<void> {
    return this.exclusive(async () => {
      const choice = await this.device.folder();
      const folder = choice && this.folderOf(choice);
      if (choice === undefined || folder === undefined || !onDevice(choice) || this.readOnly) {
        throw new RpcError(Code.FAILED_PRECONDITION, 'The workspace is kept in no folder on this device, whose git history the app could keep');
      }
      if (history) {
        await checkHistory(folder);
      }
      this.blobs.clear();
      await this.device.update({ history });
    });
  }

  /** Keeps the workspace in the browser only, from now on. The folder keeps its files. */
  useBrowser(): Promise<void> {
    return this.exclusive(async () => {
      await this.device.choose(undefined);
      this.unwatch();
    });
  }

  // Keeps the workspace in `folder` too, as `choice` names it, once the checks of `use` pass, with
  // the name its library takes where neither side names one
  protected choose(folder: FolderHandle, named: ChosenFolder, history = false, library?: string): Promise<SyncReport> {
    return this.exclusive(async () => {
      await checkChosen(folder, { readOnly: this.readOnly });
      const account = this.accountOf(named);
      const choice = { ...newChoice(named, this.now(), history && (await canKeepHistory(folder)), library), ...(account !== undefined && { account }) };
      this.blobs.clear();
      await this.device.choose(choice);
      return this.syncWith(choice, folder);
    });
  }

  /**
   * The choice as the account signed in now has its folder, under the lock, before a sync. Two
   * accounts give a folder of the same name the same id, so where another account than the one the
   * device recorded signs in on this browser, the device's records of the last syncs are the other
   * account's folder's: synced against them, the files that folder had and this one lacks would
   * count as deleted there, and this browser's changes would be written to it. The folder is then
   * chosen afresh, in the account signed in now, so its next sync is a first one, which names what
   * it adds to each side, or the two workspaces where the folder keeps another, and waits for the
   * user's word before it writes anything. A record from before the device kept the account takes
   * the one signed in now.
   */
  protected async inAccount(choice: FolderChoice): Promise<FolderChoice> {
    const account = this.accountOf(choice);
    if (account === undefined || account === choice.account) {
      return choice;
    }
    if (choice.account === undefined) {
      await this.device.update({ account });
      return { ...choice, account };
    }
    const chosen = { ...newChoice(chosenDrive(choice.drive!), this.now(), false), account };
    await this.device.choose(chosen);
    this.statusListeners.forEach((listener) => listener());
    return chosen;
  }

  // The account signed in now, for a folder in the subscriber's account, where the token says
  private accountOf(named: ChosenFolder): string | undefined {
    return named.drive?.drive === ACCOUNT_DRIVE ? this.drives?.account() : undefined;
  }
}
