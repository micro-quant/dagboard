// The folder's buttons and lines: the offers to keep the workspace in a folder, a drive or a repo,
// the chooser of the one the user is setting up, the review of a sync that stopped for their word,
// how the folder syncs and what failed.
import { useRef, useState, type ReactNode } from 'react';
import { Text, VisuallyHidden } from '@mantine/core';
import type { GitHost, WorkspaceDrive } from '@microquant/api-core';
import { formatList, t } from '@microquant/model/core/i18n/locale';

import { useBackend } from '../backend/BackendProvider.tsx';
import { ACCOUNT, DriveFolderChooser } from './DriveFolders.tsx';
import { folderButtons, offeredUndo, type Offers } from './folder-buttons.tsx';
import { FolderDetails } from './FolderStatus.tsx';
import {
  hostName,
  RepoChooser,
  RepoOwnSyncToken,
  RepoTokenPrompt,
  ServerRepoChooser,
  type ServerKind,
} from './RepoChooser.tsx';
import { driveName } from './storage-text.ts';
import { SyncReviewPrompt } from './SyncReview.tsx';
import { useHiddenReview } from './useHiddenReview.ts';
import { useFolderAction, useStorageStatus } from './workspace-storage.ts';
import { useFocusChecks } from '../utils/menu-focus.ts';

/** The folder's buttons, and what it says under them, where the port keeps the workspace in one. */
interface FolderParts {
  buttons: ReactNode[];
  /** Its lines: why to keep it in a folder, how the folder syncs or why it can't, and what failed. */
  lines: ReactNode;
}

/**
 * The folder's buttons and lines, which "Kept in", the cloud option and Where it's kept show, with
 * the offers to keep the workspace in a folder that `offers` names.
 */
export function useFolderParts(offers: Offers): FolderParts {
  const { storage } = useBackend();
  const { data } = useStorageStatus();
  const action = useFolderAction();
  const { run, failed } = action;
  // The drive whose folder the user is choosing
  const [choosing, setChoosing] = useState<WorkspaceDrive>();
  // The git host whose repo the user is naming, or the kind of git server by its URL
  const [naming, setNaming] = useState<GitHost | ServerKind>();
  const folder = data?.location === 'folder' ? data.folder : undefined;
  const review = useHiddenReview(folder);
  // The folder's lines, where the focus goes as the review goes, since they say what happened
  const details = useRef<HTMLDivElement>(null);
  const keepFocus = useFocusChecks();
  // How the last sync the user asked for ended, and how many times it was said, so the same line
  // said again is a change a screen reader reads
  const [said, setSaid] = useState({ text: '', times: 0 });
  const say = (text: string) =>
    setSaid(({ times }) => ({ text, times: times + 1 }));
  const { reviewHidden, setReviewHidden } = review;
  // Where Sync now is offered, and wherever a place was just chosen, as from Share via git, whose
  // first sync waits for the user's word
  const reviews = offers.sync || folder?.review?.first !== undefined;
  const repo = folder?.repo;
  const hosts =
    offers.repos && storage?.useRepo ? (storage.repoHosts ?? []) : [];
  const drives =
    offers.drives && storage?.signInDrive
      ? (storage.drives ?? []).filter(
          ({ id }) => offers.account || id !== ACCOUNT
        )
      : [];
  // Signs in to the drive first, from the click, unless this browser has a sign-in to it
  const chooseIn = (toward: WorkspaceDrive) => {
    if (storage?.driveSignedIn?.(toward.id)) {
      setChoosing(toward);
      return;
    }
    void run(async (port) => {
      if (await port.signInDrive!(toward.id)) setChoosing(toward);
      return undefined;
    });
  };

  const buttons = folderButtons({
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
    leaveTo: details,
    keepFocus,
    say,
  });

  const lines = (
    <>
      {data && !folder && (
        <PlaceOffers
          device={Boolean(offers.device && storage?.chooseFolder)}
          drives={drives}
          hosts={hosts}
        />
      )}
      {naming === 'url' || naming === 'local' ? (
        <ServerRepoChooser
          kind={naming}
          action={action}
          onChosen={() => setNaming(undefined)}
          onCancel={() => setNaming(undefined)}
        />
      ) : (
        naming && (
          <RepoChooser
            host={naming}
            action={action}
            onChosen={() => setNaming(undefined)}
            onCancel={() => setNaming(undefined)}
          />
        )
      )}
      {repo && folder?.access === 'prompt' && (
        <RepoTokenPrompt host={repo.host} path={repo.path} action={action} />
      )}
      {repo && (
        <RepoOwnSyncToken
          repo={repo}
          prompted={folder?.access === 'prompt'}
          action={action}
        />
      )}
      {choosing && (
        <DriveFolderChooser
          drive={choosing}
          action={action}
          onChosen={() => setChoosing(undefined)}
          onCancel={() => setChoosing(undefined)}
        />
      )}
      {reviews &&
        folder?.review &&
        !reviewHidden &&
        folder.access === 'granted' &&
        storage?.confirmSync && (
          <SyncReviewPrompt
            folder={folder}
            review={folder.review}
            action={action}
            canKeep={storage.keepSync !== undefined}
            onCancel={() => setReviewHidden(true)}
            leaveTo={details}
          />
        )}
      {folder && (
        <FolderDetails
          ref={details}
          folder={folder}
          undo={offeredUndo(offers, storage, folder)}
        />
      )}
      {failed && (
        <Text size="xs" c="red" role="alert" data-testid="storage-folder-failed">
          {failed}
        </Text>
      )}
      {/* On the page before a sync starts, so a screen reader reads what changes in it */}
      {offers.sync && (
        <VisuallyHidden role="status" data-testid="storage-sync-said">
          <span key={said.times}>{said.text}</span>
        </VisuallyHidden>
      )}
    </>
  );
  return { buttons, lines };
}

/**
 * Why to keep the workspace in a folder, a drive or a repo too, while it's kept in this browser
 * alone, for each the card offers.
 */
function PlaceOffers({
  device,
  drives,
  hosts,
}: {
  /** Whether the card offers a folder on the device. */
  device: boolean;
  drives: readonly WorkspaceDrive[];
  hosts: readonly GitHost[];
}) {
  return (
    <>
      {device && (
        <Text size="xs" c="dimmed">
          {t(
            'Also keeps the workspace in a folder on this device, synced as you work. A Dropbox, OneDrive or iCloud folder takes it to other devices.'
          )}
        </Text>
      )}
      {drives.length > 0 && (
        <Text size="xs" c="dimmed" data-testid="storage-drives">
          {t(
            "{also, select, or {Or in} other {Also keeps the workspace in}} a folder in {drives}, synced as you work, so it's in other browsers and on other devices.",
            {
              also: device ? 'or' : 'also',
              drives: formatList(drives.map(driveName), 'disjunction'),
            }
          )}
        </Text>
      )}
      {hosts.length > 0 && (
        <Text size="xs" c="dimmed" data-testid="storage-repos">
          {t(
            '{also, select, or {Or in} other {Also keeps the workspace in}} a repo on {hosts}, committed to as you work with your own token.',
            {
              also: device || drives.length > 0 ? 'or' : 'also',
              hosts: formatList(hosts.map(hostName), 'disjunction'),
            }
          )}
        </Text>
      )}
    </>
  );
}
