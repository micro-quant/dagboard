// How the folder the workspace is kept in syncs, or why it doesn't: what it needs first, if
// anything, as the row's line and its buttons both read it, then what Undo last sync brings back
// and the folder's conflict copies and skipped files.
import type { ReactNode, Ref } from 'react';
import { Stack, Text } from '@mantine/core';
import type { WorkspaceFolder, WorkspaceSyncUndo } from '@microquant/api-core';
import { formatDate, t } from '@microquant/model/core/i18n/locale';

import { driveOf } from './DriveFolders.tsx';
import { hostName } from './RepoChooser.tsx';
import { SyncUndoNote } from './SyncReview.tsx';

/**
 * What the folder needs before it syncs, the first that applies, in this order: it's gone, a
 * repo's token is missing or refused, the browser or the drive asks for access again, the
 * browser blocked access, or its layout needs an upgrade. Otherwise it syncs, or its sync waits
 * for the user's review.
 */
type FolderCondition =
  | 'missing'
  | 'token'
  | 'prompt'
  | 'denied'
  | 'upgrade'
  | 'syncs';

export function folderCondition(folder: WorkspaceFolder): FolderCondition {
  if (folder.missing) return 'missing';
  if (folder.repo && folder.access === 'prompt') return 'token';
  if (folder.access === 'prompt') return 'prompt';
  if (folder.access === 'denied') return 'denied';
  if (folder.upgrade) return 'upgrade';
  return 'syncs';
}

/** The folder's line: what it needs, or when it last synced, or why its sync is paused. */
function FolderStatus({ folder }: { folder: WorkspaceFolder }): ReactNode {
  const { drive, repo } = folder;
  switch (folderCondition(folder)) {
    case 'missing':
      return (
        <Text size="xs" c="red">
          {repo
            ? t(
                'The branch {branch} of {repo} was deleted or renamed. Choose a repo.',
                { branch: repo.branch, repo: repo.path }
              )
            : t('The folder was moved or deleted. Choose a folder.')}
        </Text>
      );
    case 'token':
      return (
        <Text size="xs" c="dimmed">
          {repo &&
            t(
              "No {host} token in this browser, or {host} refused it, so the repo doesn't sync. Add a token that can read and write {repo}.",
              { host: hostName(repo.host), repo: repo.path }
            )}
        </Text>
      );
    case 'prompt':
      return (
        <Text size="xs" c="dimmed">
          {drive
            ? t(
                "Not signed in to {drive, select, dagboard {your dagboard.ai account} other {{name}}} in this browser, so the folder doesn't sync.",
                driveOf(drive)
              )
            : t(
                'The browser asks for access on each visit before the folder syncs.'
              )}
        </Text>
      );
    case 'denied':
      return (
        <Text size="xs" c="red">
          {t('The browser blocked access to the folder. Choose a folder.')}
        </Text>
      );
    case 'upgrade':
      return (
        <Text size="xs" c="red">
          {t(
            "The folder uses an older layout and doesn't sync. Upgrade it: its old files move to its conflicts folder."
          )}
        </Text>
      );
    case 'syncs':
      return folder.review?.first?.another ? (
        <Text size="xs" c="red" data-testid="storage-last-sync">
          {t('Sync paused: {folder} keeps another workspace.', {
            folder: folder.name,
          })}
        </Text>
      ) : folder.review?.first ? (
        <Text size="xs" c="red" data-testid="storage-last-sync">
          {t('Sync paused: review the first sync with {folder}.', {
            folder: folder.name,
          })}
        </Text>
      ) : folder.review ? (
        <Text size="xs" c="red" data-testid="storage-last-sync">
          {t('Sync paused: it would delete or replace work in this browser.')}
        </Text>
      ) : (
        <Text size="xs" c="dimmed" data-testid="storage-last-sync">
          {folder.lastSync
            ? t('Last synced {date}', {
                date: formatDate(new Date(folder.lastSync), true),
              })
            : t('Not synced yet')}
        </Text>
      );
  }
}

/** The lines on the conflict copies and the files skipped, where there are any. */
function folderCounts({ conflicts, skipped }: WorkspaceFolder): string[] {
  return [
    ...(conflicts > 0
      ? [
          t(
            "{conflicts, plural, one {# conflict copy} other {# conflict copies}} in the folder's conflicts folder, each the version that lost to a newer one.",
            { conflicts }
          ),
        ]
      : []),
    ...(skipped > 0
      ? [
          t(
            "{skipped, plural, one {# file the last sync couldn't read or write, left where it is.} other {# files the last sync couldn't read or write, left where they are.}}",
            { skipped }
          ),
        ]
      : []),
  ];
}

/**
 * The folder's line, then what Undo last sync brings back, where it's offered, and the folder's
 * conflict copies and skipped files. It takes the focus from a review that goes, so it may be
 * focused, though not tabbed to.
 */
export function FolderDetails({
  ref,
  folder,
  undo,
}: {
  ref?: Ref<HTMLDivElement>;
  folder: WorkspaceFolder;
  /** The last sync's undo, where the row offers Undo last sync. */
  undo: WorkspaceSyncUndo | undefined;
}) {
  return (
    <Stack ref={ref} gap={4} tabIndex={-1} data-testid="storage-folder">
      <FolderStatus folder={folder} />
      {undo && <SyncUndoNote folder={folder} undo={undo} />}
      {folderCounts(folder).map((line) => (
        <Text key={line} size="xs" c="dimmed">
          {line}
        </Text>
      ))}
    </Stack>
  );
}
