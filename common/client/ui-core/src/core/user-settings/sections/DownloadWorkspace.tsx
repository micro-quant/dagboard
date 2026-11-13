import { useId } from 'react';
import { Stack, Text } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';

import {
  useBundleExport,
  useBundleStore,
} from '../../bundles/useBundleExport.ts';
import { CardButton, SettingsGroup } from '../SettingsParts.tsx';

/**
 * Storage's Download workspace, for a backend with bundles: the workspace as a .zip, with the code
 * of the git libraries' commits its lock pins, so it needs no repo to run, and without the AI key
 * or a host's token. It's the app's one zip of the workspace, and an export only: the user unzips
 * it into a folder or a repo and chooses that as the workspace's storage to use it again, so
 * Storage offers no import. The dialog covers the bundles' overlays, so a failed download says why
 * here, as an alert.
 */
export function DownloadWorkspace() {
  const exportBundle = useBundleExport();
  const status = useBundleStore((state) => state.status);
  const id = useId();
  return (
    <SettingsGroup>
      <Stack
        gap={4}
        align="flex-start"
        role="group"
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-text`}
      >
        <Text id={`${id}-label`} size="sm" fw={500}>
          {t('Download workspace')}
        </Text>
        <Text id={`${id}-text`} size="xs" c="dimmed">
          {t(
            "A .zip of the workspace, with its libraries' code, without the AI key. To use it again, unzip it into a folder or a repo, and keep the workspace there."
          )}
        </Text>
        <CardButton
          mt="xs"
          loading={status !== null && status.failed === undefined}
          onClick={() => void exportBundle()}
          data-testid="download-workspace"
        >
          {t('Download')}
        </CardButton>
        {status?.failed !== undefined && (
          <Text size="xs" c="red" role="alert" data-testid="export-failed">
            {t("Couldn't export the workspace: {error}", {
              error: status.failed,
            })}
          </Text>
        )}
      </Stack>
    </SettingsGroup>
  );
}
