// Storage, for a backend with storage or bundles, with a one-line intro first. Its groups are
// Workspace storage, where the workspace is kept, read and written, with its syncs, and the space
// the site uses; Download workspace, the workspace as a .zip; the places dagboards came from, a
// repo or folder; and, under Advanced, how the workspace's files name its library. Your data and
// Data, Storage's earlier ids, open it (openSettings.ts).
import { Stack } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';

import { useBackend } from '../../backend/BackendProvider.tsx';
import {
  storageLabel,
  WorkspaceStorage,
} from '../../workspace-storage/StorageRows.tsx';
import { useStorageStatus } from '../../workspace-storage/workspace-storage.ts';
import { SectionIntro, SettingsGroup } from '../SettingsParts.tsx';
import { Advanced } from './Advanced.tsx';
import { DownloadWorkspace } from './DownloadWorkspace.tsx';
import { ImportedFrom } from './ImportedFrom.tsx';
import type { SharedSection } from './shared-section.ts';

/** Where the workspace is kept, where the backend has storage. */
function useStorageSectionStatus(): string | undefined {
  const { data } = useStorageStatus();
  return data && storageLabel(data);
}

/**
 * Storage's parts, each a ruled group as the other sections' are: Workspace storage and the space
 * used, for a backend with storage, Download workspace and where dagboards were imported from, for
 * one with bundles, and Advanced.
 */
function Storage() {
  const { bundles, storage } = useBackend();
  return (
    <Stack gap={0}>
      <SectionIntro>{t('Where the workspace is kept and synced.')}</SectionIntro>
      {storage && <WorkspaceStorage />}
      {bundles && <DownloadWorkspace />}
      {bundles && <ImportedFrom />}
      <SettingsGroup>
        <Advanced />
      </SettingsGroup>
    </Stack>
  );
}

export const STORAGE: SharedSection = {
  id: 'storage',
  get label() {
    return t('Storage');
  },
  icon: 'tabler:database',
  useStatus: useStorageSectionStatus,
  Component: Storage,
};
