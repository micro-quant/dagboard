// The git history of a folder on the device that the workspace is kept in: a commit for each sync
// that changes the folder, which a switch turns off as the folder is chosen, or on and off while
// it's kept.
import { Stack, Switch, Text } from '@mantine/core';
import type { WorkspaceFolder } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';

import { useBackend } from '../backend/BackendProvider.tsx';
import { useFolderAction } from './workspace-storage.ts';

/** The switch for a folder's git history, a commit per sync that changes the folder. */
export function HistorySwitch({
  checked,
  disabled,
  onChange,
}: {
  checked: boolean;
  disabled: boolean;
  onChange: (history: boolean) => void;
}) {
  return (
    <Switch
      size="xs"
      label={t('Keep a git history in the folder')}
      description={t('A commit for each sync that changes the folder.')}
      checked={checked}
      disabled={disabled}
      onChange={(event) => onChange(event.currentTarget.checked)}
      data-testid="storage-history"
    />
  );
}

/**
 * The git history of the folder on the device that the workspace is kept in, while the app
 * may write it: on, from the next sync, or off, which leaves the folder's `.git` as it is. A folder
 * whose `.git` is the user's own shows it off, and can't turn it on.
 */
export function FolderHistory({ folder }: { folder: WorkspaceFolder }) {
  const { storage } = useBackend();
  const { run, working, failed } = useFolderAction();
  if (
    !storage?.folderHistory ||
    folder.drive ||
    folder.repo ||
    folder.access !== 'granted' ||
    folder.missing ||
    folder.upgrade
  ) {
    return null;
  }
  return (
    <Stack gap={4} mt={4}>
      <HistorySwitch
        checked={folder.history === true}
        disabled={working || folder.ownGit === true}
        onChange={(history) =>
          void run((port) => port.folderHistory!(history))
        }
      />
      {folder.ownGit && (
        <Text size="xs" c="dimmed" data-testid="storage-own-git">
          {t('The folder has its own git repo, which the app leaves alone.')}
        </Text>
      )}
      {failed && (
        <Text size="xs" c="red" role="alert" data-testid="storage-history-failed">
          {failed}
        </Text>
      )}
    </Stack>
  );
}
