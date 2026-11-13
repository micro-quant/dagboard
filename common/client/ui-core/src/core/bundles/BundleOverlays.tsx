// The bundles' overlays, for a backend with bundles: Share via git's modal, Import from a repo or
// folder's and Update's, for a backend with sources, the trust dialog of a bundle from outside, the
// workspace's download under way or failed, with the notice that asks to allow access to the
// workspace's folder again above it, and the warning on the first save of a dagboard, in place of
// the export reminder's line. The notifications show above the cards at the bottom right.
// CombinedOverlays loads them lazily, as it loads the Settings dialog. They report inline and show
// no Iconify icon, except the warning, a notification with the warnings' own.
import { t } from '@microquant/model/core/i18n/locale';
import {
  Affix,
  CloseButton,
  Group,
  Loader,
  Paper,
  Stack,
  Text,
} from '@mantine/core';

import { cornerCard } from '../overlays/corner-cards.ts';
import { FolderAccessNotice } from '../workspace-storage/FolderAccessNotice.tsx';
import { FirstSaveWarning } from './FirstSaveWarning.tsx';
import { ShareRepoModal } from './ShareRepoModal.tsx';
import { AddSourceModal } from './sources/AddSourceModal.tsx';
import { UpdateSourceModal } from './sources/UpdateSourceModal.tsx';
import { BundleTrustDialog } from './untrusted/BundleTrustDialog.tsx';
import { useBundleStore } from './useBundleExport.ts';

export default function BundleOverlays() {
  return (
    <>
      <ShareRepoModal />
      <AddSourceModal />
      <UpdateSourceModal />
      <BundleTrustDialog />
      <FirstSaveWarning />
      <Affix
        position={{
          bottom: 'var(--mantine-spacing-md)',
          right: 'var(--mantine-spacing-md)',
        }}
      >
        {/* The notifications show above the cards */}
        <Stack ref={cornerCard} gap="sm" align="flex-end">
          <ExportStatusCard />
          <FolderAccessNotice />
        </Stack>
      </Affix>
    </>
  );
}

/** The workspace's export under way, or the backend's message once it failed. */
function ExportStatusCard() {
  const status = useBundleStore((state) => state.status);
  const setStatus = useBundleStore((state) => state.setStatus);
  if (!status) return null;
  return (
    <Paper
      withBorder
      shadow="md"
      p="md"
      w={360}
      maw="calc(100vw - 2 * var(--mantine-spacing-md))"
      role="status"
    >
      {status.failed === undefined ? (
        <Group gap="sm" wrap="nowrap">
          <Loader size="sm" />
          <Text size="sm">{t('Exporting the workspace…')}</Text>
        </Group>
      ) : (
        <Group justify="space-between" align="flex-start" wrap="nowrap">
          <Text size="sm" c="red">
            {t("Couldn't export the workspace: {error}", { error: status.failed })}
          </Text>
          <CloseButton aria-label={t('Close')} onClick={() => setStatus(null)} />
        </Group>
      )}
    </Paper>
  );
}
