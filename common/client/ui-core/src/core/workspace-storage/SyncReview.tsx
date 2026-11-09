// A sync that stopped for the user's word, as the storage's sync row shows it: what it would
// delete in this browser, since the folder no longer has it, and what it would replace with the
// folder's versions, by kind, with their names. Continue does it, once the backend has copied each
// to the folder's conflicts folder, Keep them writes this browser's versions back to the folder
// instead, and Cancel leaves the workspace as it is: the folder doesn't sync until the user
// decides, as the row says. Once the user continues, until the next sync they confirm, the row says
// what Undo last sync brings back, here and then in the folder. The first sync with a folder just
// chosen stops too, deleting nothing, and says what it adds to the folder and to this browser,
// with Continue and Cancel alone, since it keeps all of this browser's work already. Where that
// folder keeps another workspace, which the sync doesn't merge, it names both workspaces, and the
// user keeps this browser's, keeps the folder's, or cancels.
import type { RefObject } from 'react';
import { Button, Group, Stack, Text } from '@mantine/core';
import type { WorkspaceFolder, WorkspaceSyncReview } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';

import type { FolderAction } from './workspace-storage.ts';
import { AnotherWorkspacePrompt } from './sync-review/AnotherWorkspacePrompt.tsx';
import { FirstSyncPrompt } from './sync-review/FirstSyncPrompt.tsx';
import { kindLines } from './sync-review/kind-lines.ts';
import { ReviewPanel } from './sync-review/ReviewPanel.tsx';

export { SyncUndoNote } from './sync-review/SyncUndoNote.tsx';

export function SyncReviewPrompt({
  folder,
  review,
  action,
  canKeep,
  onCancel,
  onContinued,
  leaveTo,
}: {
  folder: WorkspaceFolder;
  review: WorkspaceSyncReview;
  action: FolderAction;
  /** Whether the backend can keep this browser's versions instead, which Keep them asks for. */
  canKeep: boolean;
  onCancel: () => void;
  /** Called once Continue's sync is done. */
  onContinued?: () => void;
  /** Where the focus goes as the review goes, while it was in the review. */
  leaveTo?: RefObject<HTMLElement | null>;
}) {
  const { run, working } = action;
  if (review.first?.another) {
    return (
      <AnotherWorkspacePrompt
        folder={folder}
        first={review.first}
        action={action}
        canKeep={canKeep}
        onCancel={onCancel}
        onContinued={onContinued}
        leaveTo={leaveTo}
      />
    );
  }
  if (review.first) {
    return (
      <FirstSyncPrompt
        folder={folder}
        first={review.first}
        action={action}
        onCancel={onCancel}
        onContinued={onContinued}
        leaveTo={leaveTo}
      />
    );
  }
  return (
    <ReviewPanel leaveTo={leaveTo} busy={working}>
      <Stack gap={6}>
        {review.deleted.length > 0 && (
          <>
            <Text size="sm" fw={500}>
              {t(
                'This sync would delete from this browser what {folder} no longer has:',
                { folder: folder.name }
              )}
            </Text>
            {kindLines(review.deleted).map((line) => (
              <Text key={line} size="xs">
                {line}
              </Text>
            ))}
          </>
        )}
        {review.replaced.length > 0 && (
          <>
            <Text size="sm" fw={500}>
              {t(
                'It would replace these in this browser with the versions in {folder}:',
                { folder: folder.name }
              )}
            </Text>
            {kindLines(review.replaced).map((line) => (
              <Text key={line} size="xs">
                {line}
              </Text>
            ))}
          </>
        )}
        <Text size="xs" c="dimmed">
          {canKeep
            ? t(
                "Continue copies each to the conflicts folder in {folder} first. Keep them writes this browser's versions back to {folder} instead. Cancel leaves the workspace as it is, and it doesn't sync until you decide.",
                { folder: folder.name }
              )
            : t(
                "Continue copies each to the conflicts folder in {folder} first. Cancel leaves the workspace as it is, and it doesn't sync until you decide.",
                { folder: folder.name }
              )}
        </Text>
        <Group gap="xs">
          <Button
            size="xs"
            color="red"
            loading={working}
            onClick={() =>
              void run((port) => port.confirmSync!()).then(
                (ok) => ok && onContinued?.()
              )
            }
          >
            {t('Continue')}
          </Button>
          {canKeep && (
            <Button
              size="xs"
              variant="light"
              disabled={working}
              onClick={() => void run((port) => port.keepSync!())}
            >
              {t('Keep them')}
            </Button>
          )}
          <Button
            size="xs"
            variant="default"
            disabled={working}
            onClick={onCancel}
          >
            {t('Cancel')}
          </Button>
        </Group>
      </Stack>
    </ReviewPanel>
  );
}
