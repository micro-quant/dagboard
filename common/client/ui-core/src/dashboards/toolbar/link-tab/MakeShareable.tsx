// The Link tab's view for a dagboard kept in the browser alone: "Make it shareable", which keeps
// the workspace in a folder, where the browser can, or puts it in a git repo, with Share via git.
// The link appears once either is done, as the tab checks again. The folder's first sync waits
// for the user's word, so the view shows what it adds to the folder and to this browser, with
// Continue and Cancel, or, for a folder that keeps another workspace, both workspaces, with a
// choice of the one to keep, as Storage does, and checks again once the user answers. The review's
// buttons go with it, so the focus moves to the view that follows.
import { useState, type RefObject } from 'react';
import { Button, Stack, Text } from '@mantine/core';
import type { WorkspaceFolder } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';

import { useBackend } from '../../../core/backend/BackendProvider.tsx';
import { useBusyFocus } from '../../../core/hooks/useBusyFocus.ts';
import { WayCards, type ShareWay } from '../../../core/bundles/ShareParts.tsx';
import { SyncReviewPrompt } from '../../../core/workspace-storage/SyncReview.tsx';
import { useFolderAction } from '../../../core/workspace-storage/workspace-storage.ts';
import { useShareViaGit } from './useShareViaGit.ts';

type Way = 'folder' | 'git';

/**
 * The ways the backend offers to put the dagboard where others can reach it, as cards, and the
 * chosen one, the first until the user picks another.
 */
function useShareWays() {
  const { storage, bundles } = useBackend();
  const ways: ShareWay<Way>[] = [
    ...(storage?.chooseFolder
      ? [
          {
            value: 'folder' as const,
            icon: 'tabler:folder-share',
            title: t('A shared folder'),
            hint: t('Dropbox, OneDrive, Google Drive or a network folder'),
          },
        ]
      : []),
    ...(bundles
      ? [
          {
            value: 'git' as const,
            icon: 'tabler:brand-git',
            title: t('A git repo'),
            hint: t('On GitHub or GitLab'),
          },
        ]
      : []),
  ];
  const [chosen, setChosen] = useState(ways[0]?.value);
  const way = ways.find(({ value }) => value === chosen) ?? ways[0];
  return { ways, way, choose: setChosen };
}

/**
 * Only in this browser: the ways to put it where others can reach it, as cards, and the chosen
 * one's details and button, or the folder's first sync to review. `onShared` checks again.
 * `leaveTo` takes the focus as the review goes, while it was in the review.
 */
export function MakeShareable({
  dagboard,
  onShared,
  onClose,
  leaveTo,
}: {
  dagboard: string;
  onShared: () => void;
  onClose: () => void;
  leaveTo?: RefObject<HTMLElement | null>;
}) {
  const { storage } = useBackend();
  const action = useFolderAction();
  const { run, working, failed } = action;
  const shareViaGit = useShareViaGit(onClose);
  // The folder just chosen, whose first sync waits for the user's word
  const [firstSync, setFirstSync] = useState<WorkspaceFolder>();
  const { ways, way, choose } = useShareWays();

  // Chooses the folder, and checks again unless its first sync waits for the user's word
  const keepInFolder = () => {
    let reviewing = false;
    void run(async (port) => {
      const status = await port.chooseFolder!();
      reviewing = status?.folder?.review?.first !== undefined;
      if (reviewing) setFirstSync(status!.folder);
      return status;
    }).then((ok) => ok && !reviewing && onShared());
  };

  return (
    <Stack gap="md">
      <Text size="sm">
        {t('{name} is only in this browser. Keep it somewhere shared to get a link.', {
          name: dagboard,
        })}
      </Text>
      {firstSync?.review ? (
        <SyncReviewPrompt
          folder={firstSync}
          review={firstSync.review}
          action={action}
          canKeep={storage?.keepSync !== undefined}
          onCancel={onShared}
          onContinued={onShared}
          leaveTo={leaveTo}
        />
      ) : way && (
        <WayCards
          label={t('Where to keep it')}
          ways={ways}
          value={way.value}
          onChange={choose}
        >
          {way.value === 'folder' ? (
            <FolderWay
              working={working}
              failed={failed}
              onKeep={keepInFolder}
            />
          ) : (
            <GitWay onShare={shareViaGit} />
          )}
        </WayCards>
      )}
    </Stack>
  );
}

/**
 * A shared folder's details, with its button, and the backend's message when choosing one
 * failed. The button takes back the focus that the browser takes from it while it's busy, as when
 * the user cancels the folder picker.
 */
function FolderWay({
  working,
  failed,
  onKeep,
}: {
  working: boolean;
  failed?: string;
  onKeep: () => void;
}) {
  const ref = useBusyFocus(working);
  return (
    <Stack gap="xs" align="flex-start">
      <Text size="xs" c="dimmed">
        {t(
          'The workspace syncs to the folder as you work. Its link opens it for those who have the folder.'
        )}
      </Text>
      <Button ref={ref} loading={working} onClick={onKeep}>
        {t('Keep in a folder')}
      </Button>
      {failed && (
        <Text size="xs" c="red" role="alert">
          {failed}
        </Text>
      )}
    </Stack>
  );
}

/** A git repo's details, with the button that opens Share via git. */
function GitWay({ onShare }: { onShare: () => void }) {
  return (
    <Stack gap="xs" align="flex-start">
      <Text size="xs" c="dimmed">
        {t(
          'Publish the dagboards and Logic Bricks. Its link opens it for anyone who can read the repo.'
        )}
      </Text>
      <Button onClick={onShare}>{t('Share via git…')}</Button>
    </Stack>
  );
}
