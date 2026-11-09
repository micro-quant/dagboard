// The folder's buttons, as the card's offers and the folder's condition call for: a folder, drive
// or repo to keep the workspace in, the button that lets the folder sync again, Sync now, Undo
// last sync and Review sync while it syncs, then sign-out of the drive and back to this browser.
import type { ReactNode, RefObject } from 'react';
import type {
  GitHost,
  WorkspaceDrive,
  WorkspaceFolder,
  WorkspaceStorage,
  WorkspaceStorageStatus,
  WorkspaceSyncUndo,
} from '@microquant/api-core';
import { formatDate, t } from '@microquant/model/core/i18n/locale';

import { CardButton } from '../user-settings/SettingsParts.tsx';
import { refocusIfLost, type KeepFocus } from '../utils/menu-focus.ts';
import { driveOf } from './DriveFolders.tsx';
import { folderCondition } from './FolderStatus.tsx';
import {
  hostName,
  isServer,
  serverKind,
  type ServerKind,
} from './RepoChooser.tsx';
import type { HiddenReview } from './useHiddenReview.ts';
import type { FolderAction } from './workspace-storage.ts';

/** Where a card offers to keep the workspace: in a folder on the device, in a cloud drive, in a repo on a git host. */
export interface Offers {
  device: boolean;
  drives: boolean;
  /** The subscriber's account too, with the drives, which only they open, so no one else gets the workspace there. */
  account: boolean;
  repos: boolean;
  /** Keep in this browser only, where the card has no other way back to the browser. Default: offered. */
  browser?: boolean;
  /** Sync now, where the port syncs on demand. Default: not offered. */
  sync?: boolean;
}

/** What the folder's buttons are made from. */
interface FolderButtonsInput {
  offers: Offers;
  storage: WorkspaceStorage | undefined;
  status: WorkspaceStorageStatus | undefined;
  action: FolderAction;
  /** The cloud drives the card offers, as the port has them. */
  drives: readonly WorkspaceDrive[];
  /** The git hosts the card offers, as the port has them. */
  hosts: readonly GitHost[];
  review: HiddenReview;
  /** Whether the card shows the reviews of syncs that stopped for the user's word. */
  reviews: boolean;
  /** Starts choosing a folder in the drive, once signed in to it. */
  onKeepInDrive: (drive: WorkspaceDrive) => void;
  /** Starts naming a repo on the git host, or on a git server by its URL. */
  onKeepInRepo: (host: GitHost | ServerKind) => void;
  /** The folder's lines, which say what happened, for the focus once Undo last sync goes. */
  leaveTo: RefObject<HTMLElement | null>;
  /** Starts a focus check that the card owns, which stops as it unmounts. */
  keepFocus: KeepFocus;
  /** Says how a sync the user asked for ended, where nothing else on the card does. */
  say: (said: string) => void;
}

/** The last sync's undo, where the card offers Undo last sync: with Sync now, while the folder syncs. */
export function offeredUndo(
  offers: Offers,
  storage: WorkspaceStorage | undefined,
  folder: WorkspaceFolder
): WorkspaceSyncUndo | undefined {
  return offers.sync && storage?.undoSync && folderCondition(folder) === 'syncs'
    ? folder.undo
    : undefined;
}

/** The folder's buttons, in their order, without the ones the card and the port don't offer. */
export function folderButtons({
  offers,
  storage,
  status: data,
  action,
  drives,
  hosts,
  review,
  reviews,
  onKeepInDrive: chooseIn,
  onKeepInRepo: setNaming,
  leaveTo,
  keepFocus,
  say,
}: FolderButtonsInput): ReactNode[] {
  const { run, working } = action;
  const { reviewHidden, setReviewHidden } = review;
  const folder = data?.location === 'folder' ? data.folder : undefined;
  const drive = folder?.drive;
  const repo = folder?.repo;
  const choose = offers.device && storage?.chooseFolder && (
    <CardButton
      key="choose"
      loading={working}
      onClick={() => void run((port) => port.chooseFolder!())}
    >
      {folder ? t('Choose a folder') : t('Keep in a folder')}
    </CardButton>
  );
  const keepIn = (
    toward: WorkspaceDrive,
    label = t('Keep in {drive, select, dagboard {your dagboard.ai account} other {{name}}}', driveOf(toward))
  ) => (
    <CardButton
      key={`drive-${toward.id}`}
      loading={working}
      onClick={() => chooseIn(toward)}
    >
      {label}
    </CardButton>
  );

  const keepInRepo = (host: GitHost | ServerKind, label: string) => (
    <CardButton
      key={`repo-${host}`}
      disabled={working}
      onClick={() => setNaming(host)}
    >
      {label}
    </CardButton>
  );

  const buttons: ReactNode[] = [];
  if (folder) {
    switch (folderCondition(folder)) {
      case 'missing':
        buttons.push(
          drive
            ? offers.drives &&
              keepIn(drive, t('Choose a folder in {drive, select, dagboard {your dagboard.ai account} other {{name}}}', driveOf(drive)))
            : repo
              ? isServer(repo.host)
                ? offers.repos &&
                  storage?.gitServers &&
                  storage.useRepo &&
                  keepInRepo(
                    serverKind(repo.host),
                    t('Choose a {host} repo', { host: hostName(repo.host) })
                  )
                : hosts.includes(repo.host) &&
                  keepInRepo(
                    repo.host,
                    t('Choose a {host} repo', { host: hostName(repo.host) })
                  )
              : choose
        );
        break;
      case 'token':
        // The repo's token prompt is among the folder's lines
        break;
      case 'prompt':
        if (storage?.allowFolder) {
          buttons.push(
            <CardButton
              key="allow"
              loading={working}
              onClick={() => void run((port) => port.allowFolder!())}
            >
              {drive
                ? t('Sign in to {drive, select, dagboard {your dagboard.ai account} other {{name}}}', driveOf(drive))
                : t('Allow access to {folder}', { folder: folder.name })}
            </CardButton>
          );
        }
        break;
      case 'denied':
        buttons.push(choose);
        break;
      case 'upgrade':
        if (storage?.upgradeFolder) {
          buttons.push(
            <CardButton
              key="upgrade"
              loading={working}
              onClick={() => void run((port) => port.upgradeFolder!())}
            >
              {t('Upgrade folder')}
            </CardButton>
          );
        }
        break;
      case 'syncs':
        if (offers.sync && storage?.sync) {
          buttons.push(
            <CardButton
              key="sync"
              loading={working}
              // A sync that stops for the user's word shows what it would do, and one that fails
              // says so in its alert. One that ends well only changes the folder's line, which a
              // screen reader isn't told of, so the line is said as the sync ends, and nothing else is.
              onClick={() => {
                let synced: string | undefined;
                void run(async (port) => {
                  const status = await port.sync!();
                  const now = status.folder;
                  if (now?.review) setReviewHidden(false);
                  else if (now?.lastSync && folderCondition(now) === 'syncs') {
                    synced = t('Last synced {date}', {
                      date: formatDate(new Date(now.lastSync), true),
                    });
                  }
                  return status;
                }).then((done) => say(done ? (synced ?? '') : ''));
              }}
              data-testid="storage-sync"
            >
              {t('Sync now')}
            </CardButton>
          );
        }
        // Until the next sync the user confirms, the last one can be taken back
        if (offeredUndo(offers, storage, folder)) {
          buttons.push(
            <CardButton
              key="undo"
              loading={working}
              // The undo, done or failed, is forgotten, so the button goes with the focus, which
              // would fall to the page: a screen reader would hear nothing of what happened
              onClick={() =>
                void run((port) => port.undoSync!()).then(() =>
                  keepFocus(() => refocusIfLost(() => [leaveTo.current]))
                )
              }
              data-testid="storage-undo-sync"
            >
              {t('Undo last sync')}
            </CardButton>
          );
        }
        if (reviews && folder.review && reviewHidden && storage?.confirmSync) {
          buttons.push(
            <CardButton
              key="review"
              disabled={working}
              onClick={() => setReviewHidden(false)}
            >
              {t('Review sync')}
            </CardButton>
          );
        }
        break;
    }
  } else if (data) {
    buttons.push(
      choose,
      ...drives.map((toward) => keepIn(toward)),
      ...hosts.map((host) =>
        keepInRepo(host, t('Keep in a {host} repo', { host: hostName(host) }))
      )
    );
  }
  if (drive && folder?.access === 'granted' && storage?.signOutDrive) {
    buttons.push(
      <CardButton
        key="sign-out"
        disabled={working}
        onClick={() => void run((port) => port.signOutDrive!(drive.id))}
      >
        {t('Sign out of {drive, select, dagboard {your dagboard.ai account} other {{name}}}', driveOf(drive))}
      </CardButton>
    );
  }
  if (folder && storage?.useBrowser && offers.browser !== false) {
    buttons.push(
      <CardButton
        key="browser"
        disabled={working}
        onClick={() => void run((port) => port.useBrowser!())}
      >
        {t('Keep in this browser only')}
      </CardButton>
    );
  }
  return buttons.filter(Boolean);
}
