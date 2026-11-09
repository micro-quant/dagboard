import type { RefObject } from 'react';
import { Button, Group, Stack, Text } from '@mantine/core';
import type { WorkspaceFolder, WorkspaceSyncFirst } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';

import type { FolderAction } from '../workspace-storage.ts';
import { kindLines } from './kind-lines.ts';
import { ReviewPanel } from './ReviewPanel.tsx';

// The first sync's review: what it adds to each side, with Continue and Cancel
export function FirstSyncPrompt({
  folder,
  first,
  action,
  onCancel,
  onContinued,
  leaveTo,
}: {
  folder: WorkspaceFolder;
  first: WorkspaceSyncFirst;
  action: FolderAction;
  onCancel: () => void;
  onContinued?: () => void;
  /** Where the focus goes as the review goes, while it was in the review. */
  leaveTo?: RefObject<HTMLElement | null>;
}) {
  const { run, working } = action;
  return (
    <ReviewPanel leaveTo={leaveTo} busy={working}>
      <Stack gap={6}>
        {first.toFolder.length > 0 && (
          <>
            <Text size="sm" fw={500}>
              {t('The first sync with {folder} adds these to it from this browser:', {
                folder: folder.name,
              })}
            </Text>
            {kindLines(first.toFolder).map((line) => (
              <Text key={line} size="xs">
                {line}
              </Text>
            ))}
          </>
        )}
        {first.toBrowser.length > 0 && (
          <>
            <Text size="sm" fw={500}>
              {first.toFolder.length > 0
                ? t('It adds these to this browser from {folder}:', {
                    folder: folder.name,
                  })
                : t(
                    'The first sync with {folder} adds these to this browser from it:',
                    { folder: folder.name }
                  )}
            </Text>
            {kindLines(first.toBrowser).map((line) => (
              <Text key={line} size="xs">
                {line}
              </Text>
            ))}
          </>
        )}
        <Text size="xs" c="dimmed">
          {t(
            "It deletes nothing. Continue syncs them. Cancel leaves the workspace as it is, and it doesn't sync with {folder} until you decide.",
            { folder: folder.name }
          )}
        </Text>
        <Group gap="xs">
          <Button
            size="xs"
            loading={working}
            onClick={() =>
              void run((port) => port.confirmSync!()).then(
                (ok) => ok && onContinued?.()
              )
            }
          >
            {t('Continue')}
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
