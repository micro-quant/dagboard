// The folder's notice: while the workspace is kept in a folder too and the browser wants the
// user's permission again, as it does on a later visit, a card offers to allow access to the
// folder, which needs a click. Once the app may use the folder, and it keeps the workspace in the
// earlier releases' layout, which doesn't sync until it's upgraded, the card offers to upgrade it.
//
// A tab shows each until the user does it or closes it, once per visit, and the Settings drawer's
// "Kept in" offers the same.
//
// For a folder in a cloud drive, the access the card asks for is a sign-in to the drive again,
// which also needs a click. For a repo on a git host, it's a token for the host, which the card
// asks for in Storage.
//
// Once a sync, a scheduled one too, stops for the user's word, since it would delete or replace
// their work in this browser, or since it's the first sync with a place just chosen, the card
// says so and opens Storage, whose sync row shows what it would do.
import { useState } from 'react';
import { Button, CloseButton, Group, Paper, Text } from '@mantine/core';
import type { WorkspaceFolder, WorkspaceStorage } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';

import { useBackend } from '../backend/BackendProvider.tsx';
import { BESIDE_THE_PAGE } from '../tips/anchors.ts';
import { openSettings } from '../user-settings/openSettings.ts';
import { driveOf } from './DriveFolders.tsx';
import { hostName } from './RepoChooser.tsx';
import { useFolderAction, useStorageStatus } from './workspace-storage.ts';

/** What the notice asks of the user. */
type Ask = 'access' | 'upgrade' | 'review';

// The ports whose tab has answered each ask: one per tab, as its backend has one
const answered: Record<Ask, WeakSet<WorkspaceStorage>> = {
  access: new WeakSet(),
  upgrade: new WeakSet(),
  review: new WeakSet(),
};

/** What the notice asks of the user, as the folder and the port stand, if anything. */
function askOf(
  folder: WorkspaceFolder | undefined,
  storage: WorkspaceStorage | undefined
): Ask | undefined {
  if (!folder || folder.missing) return undefined;
  if (folder.access === 'prompt' && (folder.repo || storage?.allowFolder)) {
    return 'access';
  }
  if (folder.access !== 'granted') return undefined;
  if (folder.upgrade && storage?.upgradeFolder) return 'upgrade';
  if (folder.review && storage?.confirmSync) return 'review';
  return undefined;
}

/** What the notice says: the card's name, its title, its text and its button. */
interface NoticeWords {
  label: string;
  title: string;
  text: string;
  accept: string;
}

/** The notice's words for what it asks of the user about `folder`. */
function noticeWords(ask: Ask, folder: WorkspaceFolder): NoticeWords {
  switch (ask) {
    case 'access':
      return accessWords(folder);
    case 'upgrade':
      return {
        label: t('Folder upgrade'),
        title: t('Upgrade {folder}', { folder: folder.name }),
        text: t(
          "The folder {folder} uses an older layout, so it doesn't sync, and until it's upgraded changes stay only in this browser. Its old files move to its conflicts folder.",
          { folder: folder.name }
        ),
        accept: t('Upgrade folder'),
      };
    case 'review':
      return {
        label: t('Sync review'),
        title: t('Sync paused'),
        text: reviewText(folder),
        accept: t('Review sync'),
      };
  }
}

/** Access to the folder: a token for its repo's host, a sign-in to its drive, or the browser's permission. */
function accessWords(folder: WorkspaceFolder): NoticeWords {
  const { drive, repo } = folder;
  const label = t('Folder access');
  if (repo) {
    return {
      label,
      title: t('Add a {host} token', { host: hostName(repo.host) }),
      text: t(
        'The workspace is kept in the repo {repo} on {host} too. This browser has no {host} token, or it was refused, so until you add one changes stay only in this browser.',
        { repo: repo.path, host: hostName(repo.host) }
      ),
      accept: t('Add token'),
    };
  }
  if (drive) {
    return {
      label,
      title: t('Sign in to {drive, select, dagboard {your dagboard.ai account} other {{name}}}', driveOf(drive)),
      text: t(
        'The workspace is kept in the folder {folder} in {drive, select, dagboard {your dagboard.ai account} other {{name}}} too. Until you sign in to {drive, select, dagboard {your dagboard.ai account} other {{name}}} in this browser, changes stay only in this browser.',
        { ...driveOf(drive), folder: folder.name }
      ),
      accept: t('Sign in'),
    };
  }
  return {
    label,
    title: t('Allow access to {folder}', { folder: folder.name }),
    text: t(
      'The workspace is kept in the folder {folder} too. The browser asks for access on each visit, and until you allow it changes stay only in this browser.',
      { folder: folder.name }
    ),
    accept: t('Allow access'),
  };
}

/** Why the sync stopped for the user's word: the first sync with a place that keeps another workspace, or with a place just chosen, or work it would delete or replace. */
function reviewText(folder: WorkspaceFolder): string {
  if (folder.review?.first?.another) {
    return t(
      "The workspace doesn't sync with {folder}, which keeps another workspace, until you choose which one to keep.",
      { folder: folder.name }
    );
  }
  if (folder.review?.first) {
    return t(
      "The workspace doesn't sync with {folder} until you review what its first sync adds to it and to this browser.",
      { folder: folder.name }
    );
  }
  return t(
    "A sync would delete or replace work in this browser, so the workspace doesn't sync with {folder} until you review it.",
    { folder: folder.name }
  );
}

export function FolderAccessNotice() {
  const { storage } = useBackend();
  const { data } = useStorageStatus();
  const { run, working, failed } = useFolderAction();
  const [, setAnswered] = useState<Ask>();

  const folder = data?.location === 'folder' ? data.folder : undefined;
  const ask = askOf(folder, storage);
  if (!storage || !folder || !ask || answered[ask].has(storage)) return null;
  const repo = folder.repo;
  const words = noticeWords(ask, folder);

  const answer = () => {
    answered[ask].add(storage);
    setAnswered(ask);
  };
  // The request comes from the click. The card stays to say why when the sync fails.
  const accept = () => {
    if ((ask === 'access' && repo) || ask === 'review') {
      answer();
      openSettings('storage');
      return;
    }
    void run((port) =>
      ask === 'access' ? port.allowFolder!() : port.upgradeFolder!()
    ).then((done) => done && answer());
  };

  return (
    <Paper
      withBorder
      shadow="md"
      p="md"
      w={360}
      maw="calc(100vw - 2 * var(--mantine-spacing-md))"
      role="dialog"
      aria-label={words.label}
      // Beside the page, so N and Escape still work while it shows
      {...{ [BESIDE_THE_PAGE]: true }}
    >
      <Group justify="space-between" align="flex-start" wrap="nowrap">
        <Text fw={500}>{words.title}</Text>
        <CloseButton aria-label={t('Not now')} onClick={answer} />
      </Group>
      <Text size="sm" c="dimmed" mt={4}>
        {words.text}
      </Text>
      {failed && (
        <Text size="xs" c="red" mt={4}>
          {failed}
        </Text>
      )}
      <Group gap="xs" mt="md">
        <Button size="xs" loading={working} onClick={accept}>
          {words.accept}
        </Button>
        <Button size="xs" variant="default" onClick={answer}>
          {t('Not now')}
        </Button>
      </Group>
    </Paper>
  );
}
