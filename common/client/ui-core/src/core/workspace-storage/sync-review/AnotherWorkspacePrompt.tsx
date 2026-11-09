import type { RefObject } from 'react';
import { Button, Group, Stack, Text } from '@mantine/core';
import type { WorkspaceFolder, WorkspaceSyncFirst } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';

import type { FolderAction } from '../workspace-storage.ts';
import { kindLines } from './kind-lines.ts';
import { ReviewPanel } from './ReviewPanel.tsx';

// The first sync's review where the folder keeps another workspace: each side's, with Keep this
// browser's, Keep the one in the folder and Cancel
export function AnotherWorkspacePrompt({
  folder,
  first,
  action,
  canKeep,
  onCancel,
  onContinued,
  leaveTo,
}: {
  folder: WorkspaceFolder;
  first: WorkspaceSyncFirst;
  action: FolderAction;
  canKeep: boolean;
  onCancel: () => void;
  onContinued?: () => void;
  /** Where the focus goes as the review goes, while it was in the review. */
  leaveTo?: RefObject<HTMLElement | null>;
}) {
  const { run, working } = action;
  return (
    <ReviewPanel leaveTo={leaveTo} busy={working}>
      <Stack gap={6}>
        <Text size="sm" fw={500}>
          {t(
            "{folder} keeps another workspace, with nothing in common with this browser's. Which one do you keep?",
            { folder: folder.name }
          )}
        </Text>
        <Text size="sm">{t("This browser's has:")}</Text>
        {kindLines(first.toFolder).map((line) => (
          <Text key={line} size="xs">
            {line}
          </Text>
        ))}
        <Text size="sm">
          {t('The one in {folder} has:', { folder: folder.name })}
        </Text>
        {kindLines(first.toBrowser).map((line) => (
          <Text key={line} size="xs">
            {line}
          </Text>
        ))}
        <Text size="xs" c="dimmed">
          {canKeep
            ? t(
                "Keep this browser's writes it to {folder} in place of the one there. Keep the one in {folder} replaces this browser's with it, which Undo last sync can take back. Either copies what it replaces to the conflicts folder in {folder} first. Cancel leaves both as they are, and the workspace doesn't sync with {folder} until you decide.",
                { folder: folder.name }
              )
            : t(
                "Keep the one in {folder} replaces this browser's with it, which Undo last sync can take back, after copying this browser's to the conflicts folder in {folder}. Cancel leaves both as they are, and the workspace doesn't sync with {folder} until you decide.",
                { folder: folder.name }
              )}
        </Text>
        <Group gap="xs">
          {canKeep && (
            <Button
              size="xs"
              loading={working}
              onClick={() =>
                void run((port) => port.keepSync!()).then(
                  (ok) => ok && onContinued?.()
                )
              }
            >
              {t("Keep this browser's")}
            </Button>
          )}
          <Button
            size="xs"
            color="red"
            variant="light"
            disabled={working}
            onClick={() =>
              void run((port) => port.confirmSync!()).then(
                (ok) => ok && onContinued?.()
              )
            }
          >
            {t('Keep the one in {folder}', { folder: folder.name })}
          </Button>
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
