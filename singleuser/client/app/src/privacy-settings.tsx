// Settings → Privacy, the app's section of ui-core's Settings dialog: the switch that turns error
// reports off in this browser, at once, with on as the default (error-reports.ts); the user's data
// in this browser: Download your data, the workspace's export as a .zip without the AI key, which
// says why here when it fails, since the dialog covers the bundles' overlays; Delete
// your data, which clears everything this browser keeps for the app; and Restore factory settings,
// which clears the settings only (browser-data.ts), both asking first and reloading the app; and
// microQuant's privacy policy, the site's page of it, which loads in this tab.
import { useId, type ReactNode } from 'react';
import { Anchor, Stack, Switch, Text } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import { useBackend } from '@microquant/ui-core/core/backend/BackendProvider.tsx';
import { useBundleExport, useBundleStore } from '@microquant/ui-core/core/bundles/useBundleExport.ts';
import type { SettingsSection } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import { useUserSettingsMutations } from '@microquant/ui-core/core/user-settings/hooks/useUserSettingsSaver.ts';
import { CardButton, SettingsGroup } from '@microquant/ui-core/core/user-settings/SettingsParts.tsx';
import { openConfirmModal } from '@microquant/ui-kit/core/common/modals/useConfirmModal.tsx';
import { Link } from '@tanstack/react-router';
import { clearOnReload } from './browser-data.ts';
import { SENDS_ERROR_REPORTS, setErrorReports, useErrorReports } from './error-reports.ts';
import { legalPage } from './legal.ts';

// Over the Settings dialog, whose z-index is 202, so that each confirmation shows above it
const OVER_SETTINGS = 203;

/**
 * One of the data's actions: its label, its line where it needs one, its button, and what it says
 * after. It's a group named by its label, so that a screen reader names the action with its button,
 * whose own word, such as Delete, doesn't say what it acts on.
 */
function DataAction({ label, text, button, children }: { label: string; text?: string; button: ReactNode; children?: ReactNode }) {
  const id = useId();
  return (
    <SettingsGroup>
      <Stack gap={4} align="flex-start" role="group" aria-labelledby={`${id}-label`} aria-describedby={text === undefined ? undefined : `${id}-text`}>
        <Text id={`${id}-label`} size="sm" fw={500}>
          {label}
        </Text>
        {text !== undefined && (
          <Text id={`${id}-text`} size="xs" c="dimmed">
            {text}
          </Text>
        )}
        {button}
        {children}
      </Stack>
    </SettingsGroup>
  );
}

function PrivacySettingsForm() {
  const on = useErrorReports();
  const { bundles } = useBackend();
  const exportBundle = useBundleExport();
  const exporting = useBundleStore(({ status }) => status);
  const { setColorScheme, setSpotlightResults } = useUserSettingsMutations();

  const confirmDelete = () =>
    openConfirmModal({
      title: t('Delete your data?'),
      onConfirm: () => clearOnReload('everything'),
      alert: {
        text: t('This deletes the workspace this browser keeps, its settings and the AI key. A folder or repo the workspace syncs to stays as it is.'),
        color: 'red',
      },
      confirmBtn: { label: t('Delete'), color: 'red', icon: 'tabler:trash' },
      zIndex: OVER_SETTINGS,
    });

  const confirmRestore = () =>
    openConfirmModal({
      title: t('Restore factory settings?'),
      onConfirm: () =>
        void (async () => {
          // The workspace keeps these two, so they go back to their defaults before the reload
          await Promise.allSettled([setColorScheme(undefined), setSpotlightResults('global')]);
          clearOnReload('settings');
        })(),
      alert: { text: t('The settings go back to their defaults. The workspace, its storage and sources, and the AI key stay as they are.') },
      confirmBtn: { label: t('Restore'), icon: 'tabler:restore' },
      zIndex: OVER_SETTINGS,
    });

  return (
    <Stack gap={0}>
      <SettingsGroup>
        <Switch
          label={t('Error reports')}
          description={SENDS_ERROR_REPORTS ? t('Send errors to help improve the app.') : t('Send errors to help improve the app. This build sends none.')}
          checked={on}
          onChange={(event) => setErrorReports(event.currentTarget.checked)}
        />
      </SettingsGroup>
      {bundles !== undefined && (
        <DataAction
          label={t('Download your data')}
          text={t('The workspace as a .zip, without the AI key.')}
          button={
            <CardButton mt="xs" loading={exporting !== null && exporting.failed === undefined} onClick={() => void exportBundle()} data-testid="download-data">
              {t('Download')}
            </CardButton>
          }
        >
          {exporting?.failed !== undefined && (
            <Text size="xs" c="red" role="alert" data-testid="export-failed">
              {t("Couldn't export the workspace: {error}", { error: exporting.failed })}
            </Text>
          )}
        </DataAction>
      )}
      <DataAction
        label={t('Delete your data')}
        button={
          <CardButton mt="xs" variant="light" color="red" onClick={confirmDelete} data-testid="delete-data">
            {t('Delete')}
          </CardButton>
        }
      />
      <DataAction
        label={t('Restore factory settings')}
        button={
          <CardButton mt="xs" onClick={confirmRestore} data-testid="restore-settings">
            {t('Restore')}
          </CardButton>
        }
      />
      <SettingsGroup>
        <Anchor component={Link} to={legalPage('privacy')} reloadDocument size="sm">
          {t('Privacy Policy')}
        </Anchor>
      </SettingsGroup>
    </Stack>
  );
}

/** Whether error reports are on, as the list says it. */
function usePrivacyStatus(): string {
  return useErrorReports() ? t('Error reports on') : t('Error reports off');
}

export const PRIVACY_SETTINGS: SettingsSection = {
  id: 'privacy',
  get label() {
    return t('Privacy');
  },
  icon: 'tabler:shield-lock',
  useStatus: usePrivacyStatus,
  Component: PrivacySettingsForm,
};
