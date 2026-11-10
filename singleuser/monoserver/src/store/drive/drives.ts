// The cloud drives as the monoserver reaches them: the access token the window gave
// it for each drive, in memory only, and each drive's API over it, which opens a drive's folder
// for the folder's driver to sync. The window keeps the sign-in, as it keeps the AI key (item 6),
// and gives the monoserver a token again as it renews one, or once the user signs in
// again after the drive refused the last. Where the build offers subscribers' accounts, the
// account's storage is one more drive (account.ts), whose token is the subscriber's ID token.

import { Code, RpcError } from '@microquant/contracts/rpc';
import { ACCOUNT_DRIVE, DRIVE_NAMES, type DriveFolderRef, type StorageDrive } from '@microquant/contracts/storage';
import type { FolderHandle } from '../folder/handles.ts';
import { AccountDrive, accountOfToken } from './account.ts';
import type { DriveApi, DriveSession, Fetch } from './api.ts';
import { Dropbox, type DropboxRoots } from './dropbox.ts';
import { driveFolder } from './folder.ts';
import { GoogleDrive, type GoogleRoots } from './google.ts';
import { OneDrive } from './onedrive.ts';

export interface DrivesOptions {
  /** Default: the global fetch. */
  fetch?: Fetch;
  /** Where each drive's API answers. Default: the drives' own. */
  google?: GoogleRoots;
  graph?: string;
  dropbox?: DropboxRoots;
  /** The account service's origin, where the build offers subscribers' accounts. Default: none, so there's no account's storage. */
  account?: string;
}

export class Drives {
  private readonly tokens = new Map<StorageDrive, string>();
  private readonly apis: Partial<Record<StorageDrive, DriveApi>>;
  private readonly listeners = new Set<(provider: StorageDrive) => void>();

  constructor({ fetch, google, graph, dropbox, account }: DrivesOptions = {}) {
    this.apis = {
      'google-drive': new GoogleDrive(this.session('google-drive'), { fetch, roots: google }),
      onedrive: new OneDrive(this.session('onedrive'), { fetch, root: graph }),
      dropbox: new Dropbox(this.session('dropbox'), { fetch, roots: dropbox }),
      ...(account !== undefined && { dagboard: new AccountDrive(this.session('dagboard'), { service: account, fetch }) }),
    };
  }

  /** Whether the monoserver reaches the drive: every cloud drive, and the account where the build offers accounts. */
  has(provider: StorageDrive): boolean {
    return this.apis[provider] !== undefined;
  }

  /** The drive's API, over the token the window gave. FAILED_PRECONDITION for the account where the build offers none. */
  api(provider: StorageDrive): DriveApi {
    const api = this.apis[provider];
    if (api === undefined) {
      throw new RpcError(Code.FAILED_PRECONDITION, `This app can't keep the workspace in ${DRIVE_NAMES[provider]}`);
    }
    return api;
  }

  /** The drive's folder, as a handle that lists it afresh, or undefined for the account where the build offers none. */
  open(folder: DriveFolderRef): FolderHandle;
  open(folder: DriveFolderRef<StorageDrive>): FolderHandle | undefined;
  open(folder: DriveFolderRef<StorageDrive>): FolderHandle | undefined {
    const api = this.apis[folder.drive];
    return api && driveFolder(api, this.session(folder.drive), folder.id, folder.name);
  }

  /** Whether the monoserver holds a token for the drive that it didn't refuse. */
  signedIn(provider: StorageDrive): boolean {
    return this.tokens.has(provider);
  }

  /**
   * The subscriber whose ID token the monoserver holds for the account's storage, by its user id,
   * or undefined where it holds none, or one it can't read.
   */
  account(): string | undefined {
    const token = this.tokens.get(ACCOUNT_DRIVE);
    return token === undefined ? undefined : accountOfToken(token);
  }

  /** Holds `token` for the drive, or forgets the drive's with undefined, and tells the listeners. */
  setToken(provider: StorageDrive, token: string | undefined): void {
    if (token === undefined) {
      this.tokens.delete(provider);
    } else {
      this.tokens.set(provider, token);
    }
    this.listeners.forEach((listener) => listener(provider));
  }

  /** Calls `listener` as a drive's token is given, forgotten or refused. Returns the unsubscribe. */
  onChange(listener: (provider: StorageDrive) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private session(provider: StorageDrive): DriveSession {
    return {
      token: () => this.tokens.get(provider),
      refused: (token) => {
        if (this.tokens.get(provider) === token) {
          this.setToken(provider, undefined);
        }
      },
    };
  }
}
