// The banners above a dagboard from outside the app: a bundle's, in its preview, which says the
// source the user added that it came from, with the data files the app left out of it, and
// offers to review and trust it or discard it, whose dagboard runs in the bundle's sandbox, apart
// from the workspace, once that's open, and runs nothing until then;
// and a dagboard of the workspace whose bricks, or whose widgets' files, another import has
// changed since the user trusted it, which runs nothing, and offers to review them, with what checks
// of them find, and trust it again.
import { Alert, Group, Loader, Stack, Text } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';

import { originText } from '../sources/sources.ts';
import type { OutsideBundle, SandboxState } from './untrusted-store.ts';
import { BundleActions } from './UntrustedBanner/BundleActions.tsx';
import { Missing, Skipped } from './UntrustedBanner/BundleNotes.tsx';

export { ChangedSourceBanner } from './UntrustedBanner/ChangedSourceBanner.tsx';

/**
 * The banner of a preview that runs nothing: where the bundle came from, and what the user can do
 * with it, with its sandbox opening, or why it couldn't open.
 */
export function UntrustedPreviewBanner({
  bundle,
  dashboardId,
  sandbox,
}: {
  bundle: OutsideBundle;
  dashboardId: string;
  sandbox: SandboxState;
}) {
  return (
    <Alert
      color="orange"
      radius={0}
      title={t('Preview: nothing in this dagboard runs')}
      data-testid="untrusted-banner"
      className="display-none-during-browser-print"
    >
      <Stack gap="xs">
        <Text size="sm">
          {t(
            '{name} is from {origin}. It shows its saved results, with its inputs, Refresh, Save and Logic Bricks off until you review its code and trust its author.',
            { name: dashboardId, origin: originText(bundle.origin) }
          )}
        </Text>
        <Missing bundle={bundle} dashboardId={dashboardId} />
        <Skipped bundle={bundle} />
        {sandbox.state === 'opening' && (
          <Group gap="xs" data-testid="sandbox-opening">
            <Loader size="xs" />
            <Text size="sm">{t('Opening it in a sandbox…')}</Text>
          </Group>
        )}
        {sandbox.state === 'failed' && (
          <Text size="sm" data-testid="sandbox-failed">
            {t("Couldn't open it in a sandbox: {error}", {
              error: sandbox.message,
            })}
          </Text>
        )}
        <BundleActions
          bundle={bundle}
          dashboardId={dashboardId}
          primary={t('Review and trust…')}
        />
      </Stack>
    </Alert>
  );
}

/**
 * The banner of a preview that runs in the bundle's sandbox, which asks nothing before it
 * runs: where the bundle came from, what its bricks can reach there, its code, and saving a copy,
 * which the trust dialog asks for.
 */
export function SandboxBanner({
  bundle,
  dashboardId,
}: {
  bundle: OutsideBundle;
  dashboardId: string;
}) {
  return (
    <Alert
      color="blue"
      radius={0}
      title={t('From outside, running in a sandbox')}
      data-testid="sandbox-banner"
      className="display-none-during-browser-print"
    >
      <Stack gap="xs">
        <Text size="sm">
          {t(
            '{name} is from {origin}. Its Logic Bricks run in a sandbox that can reach the internet, but not the workspace or anything in it. Nothing is kept until you save a copy and trust its author.',
            { name: dashboardId, origin: originText(bundle.origin) }
          )}
        </Text>
        <Missing bundle={bundle} dashboardId={dashboardId} />
        <Skipped bundle={bundle} />
        <BundleActions
          bundle={bundle}
          dashboardId={dashboardId}
          primary={t('Save a copy…')}
          viewCode
        />
      </Stack>
    </Alert>
  );
}
