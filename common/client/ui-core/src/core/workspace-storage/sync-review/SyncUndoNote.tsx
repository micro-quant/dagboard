import { Stack, Text } from '@mantine/core';
import type { WorkspaceFolder, WorkspaceSyncUndo } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';

import { kindLines } from './kind-lines.ts';

/** What Undo last sync brings back in this browser and then in the folder, by kind, with their names. */
export function SyncUndoNote({
  folder,
  undo,
}: {
  folder: WorkspaceFolder;
  undo: WorkspaceSyncUndo;
}) {
  return (
    <Stack gap={2} data-testid="storage-sync-undo">
      <Text size="xs" c="dimmed">
        {t(
          'Undo last sync brings back what it deleted or replaced, in this browser and then in {folder}:',
          { folder: folder.name }
        )}
      </Text>
      {kindLines([...undo.deleted, ...undo.replaced]).map((line) => (
        <Text key={line} size="xs" c="dimmed">
          {line}
        </Text>
      ))}
    </Stack>
  );
}
