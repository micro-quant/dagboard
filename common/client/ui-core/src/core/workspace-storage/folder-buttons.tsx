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
export function folderButtons(input: FolderButtonsInput): ReactNode[] {
  const { status } = input;
  const folder = status?.location === 'folder' ? status.folder : undefined;
  const buttons = folder
    ? conditionButtons(input, folder)
    : status
      ? placeButtons(input)
      : [];
  buttons.push(signOutButton(input, folder), browserButton(input, folder));
  return buttons.filter(Boolean);
}

/** The buttons that the folder's condition calls for. */
function conditionButtons(
  input: FolderButtonsInput,
  folder: WorkspaceFolder
): ReactNode[] {
  switch (folderCondition(folder)) {
    case 'missing':
      return [missingButton(input, folder)];
    case 'token':
      // The repo's token prompt is among the folder's lines
      return [];
    case 'prompt':
      return [allowButton(input, folder)];
    case 'denied':
      return [chooseButton(input, folder)];
    case 'upgrade':
      return [upgradeButton(input)];
    case 'syncs':
      return [
        syncButton(input),
        undoButton(input, folder),
        reviewButton(input, folder),
      ];
  }
}

/** Where the workspace is kept in this browser alone: a folder, then each drive and git host offered. */
function placeButtons(input: FolderButtonsInput): ReactNode[] {
  return [
    chooseButton(input, undefined),
    ...input.drives.map((toward) => keepInDriveButton(input, toward)),
    ...input.hosts.map((host) =>
      keepInRepoButton(
        input,
        host,
        t('Keep in a {host} repo', { host: hostName(host) })
      )
    ),
  ];
}

/** A folder on the device, another one where `folder` is kept there already. */
function chooseButton(
  { offers, storage, action: { run, working } }: FolderButtonsInput,
  folder: WorkspaceFolder | undefined
): ReactNode {
  return (
    offers.device &&
    storage?.chooseFolder && (
      <CardButton
        key="choose"
        loading={working}
        onClick={() => void run((port) => port.chooseFolder!())}
      >
        {folder ? t('Choose a folder') : t('Keep in a folder')}
      </CardButton>
    )
  );
}

/** A folder in the cloud drive `toward`, chosen once signed in to it. */
function keepInDriveButton(
  { action: { working }, onKeepInDrive }: FolderButtonsInput,
  toward: WorkspaceDrive,
  label = t('Keep in {drive, select, dagboard {your dagboard.ai account} other {{name}}}', driveOf(toward))
): ReactNode {
  return (
    <CardButton
      key={`drive-${toward.id}`}
      loading={working}
      onClick={() => onKeepInDrive(toward)}
    >
      {label}
    </CardButton>
  );
}

/** A repo on the git host, or on a git server by its URL, which the user names next. */
function keepInRepoButton(
  { action: { working }, onKeepInRepo }: FolderButtonsInput,
  host: GitHost | ServerKind,
  label: string
): ReactNode {
  return (
    <CardButton
      key={`repo-${host}`}
      disabled={working}
      onClick={() => onKeepInRepo(host)}
    >
      {label}
    </CardButton>
  );
}

/** Where the folder is missing: another folder in its drive, another repo on its host, or another folder on the device. */
function missingButton(
  input: FolderButtonsInput,
  folder: WorkspaceFolder
): ReactNode {
  const { offers, storage, hosts } = input;
  const { drive, repo } = folder;
  if (drive) {
    return (
      offers.drives &&
      keepInDriveButton(
        input,
        drive,
        t('Choose a folder in {drive, select, dagboard {your dagboard.ai account} other {{name}}}', driveOf(drive))
      )
    );
  }
  if (!repo) return chooseButton(input, folder);
  const label = t('Choose a {host} repo', { host: hostName(repo.host) });
  if (isServer(repo.host)) {
    return (
      offers.repos &&
      storage?.gitServers &&
      storage.useRepo &&
      keepInRepoButton(input, serverKind(repo.host), label)
    );
  }
  return hosts.includes(repo.host) && keepInRepoButton(input, repo.host, label);
}

/** Where the browser asks again: the click that lets the app use the folder, or signs in to its drive. */
function allowButton(
  { storage, action: { run, working } }: FolderButtonsInput,
  folder: WorkspaceFolder
): ReactNode {
  const { drive } = folder;
  return (
    storage?.allowFolder && (
      <CardButton
        key="allow"
        loading={working}
        onClick={() => void run((port) => port.allowFolder!())}
      >
        {drive
          ? t('Sign in to {drive, select, dagboard {your dagboard.ai account} other {{name}}}', driveOf(drive))
          : t('Allow access to {folder}', { folder: folder.name })}
      </CardButton>
    )
  );
}

/** Where the folder keeps the earlier releases' layout, which doesn't sync until it's upgraded. */
function upgradeButton({
  storage,
  action: { run, working },
}: FolderButtonsInput): ReactNode {
  return (
    storage?.upgradeFolder && (
      <CardButton
        key="upgrade"
        loading={working}
        onClick={() => void run((port) => port.upgradeFolder!())}
      >
        {t('Upgrade folder')}
      </CardButton>
    )
  );
}

/** Sync now, where the card offers it and the port syncs on demand. */
function syncButton({
  offers,
  storage,
  action: { run, working },
  review: { setReviewHidden },
  say,
}: FolderButtonsInput): ReactNode {
  return (
    offers.sync &&
    storage?.sync && (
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
    )
  );
}

/** Undo last sync: until the next sync the user confirms, the last one can be taken back. */
function undoButton(
  {
    offers,
    storage,
    action: { run, working },
    leaveTo,
    keepFocus,
  }: FolderButtonsInput,
  folder: WorkspaceFolder
): ReactNode {
  return (
    offeredUndo(offers, storage, folder) && (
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
    )
  );
}

/** Review sync, which shows again the review of a sync that stopped for the user's word, once hidden. */
function reviewButton(
  {
    storage,
    action: { working },
    review: { reviewHidden, setReviewHidden },
    reviews,
  }: FolderButtonsInput,
  folder: WorkspaceFolder
): ReactNode {
  return (
    reviews &&
    folder.review &&
    reviewHidden &&
    storage?.confirmSync && (
      <CardButton
        key="review"
        disabled={working}
        onClick={() => setReviewHidden(false)}
      >
        {t('Review sync')}
      </CardButton>
    )
  );
}

/** Sign-out of the folder's drive, while the app may use it. */
function signOutButton(
  { storage, action: { run, working } }: FolderButtonsInput,
  folder: WorkspaceFolder | undefined
): ReactNode {
  const drive = folder?.drive;
  return (
    drive &&
    folder?.access === 'granted' &&
    storage?.signOutDrive && (
      <CardButton
        key="sign-out"
        disabled={working}
        onClick={() => void run((port) => port.signOutDrive!(drive.id))}
      >
        {t('Sign out of {drive, select, dagboard {your dagboard.ai account} other {{name}}}', driveOf(drive))}
      </CardButton>
    )
  );
}

/** Back to keeping the workspace in this browser only, where the card offers it. */
function browserButton(
  { offers, storage, action: { run, working } }: FolderButtonsInput,
  folder: WorkspaceFolder | undefined
): ReactNode {
  return (
    folder &&
    storage?.useBrowser &&
    offers.browser !== false && (
      <CardButton
        key="browser"
        disabled={working}
        onClick={() => void run((port) => port.useBrowser!())}
      >
        {t('Keep in this browser only')}
      </CardButton>
    )
  );
}
