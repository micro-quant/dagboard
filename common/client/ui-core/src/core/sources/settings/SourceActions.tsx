// A source's actions, in its row once opened: those of a source the user added, and a default
// source's Samples.
import { Group } from '@mantine/core';
import type { WorkspaceSources } from '@microquant/api-core';
import type { Source } from '@microquant/contracts/sources';
import { t } from '@microquant/model/core/i18n/locale';

import { CardButton } from '../../user-settings/SettingsParts.tsx';

/**
 * A source the user added's actions: Allow writing, for a folder the browser no longer lets the app
 * write to; Check for updates, for one read at a version; Dagboards, which lists its dagboards; and
 * Remove. Each but Dagboards waits while a change runs.
 */
export function SourceActions({
  source,
  sources,
  lapsed,
  busy,
  change,
  listing,
  onListing,
  onCheckUpdates,
  onRemove,
}: {
  source: Source;
  sources: WorkspaceSources;
  lapsed: boolean;
  busy: boolean;
  change: (call: () => Promise<unknown>) => Promise<void>;
  /** Whether its dagboards are listed. */
  listing: boolean;
  onListing: () => void;
  onCheckUpdates: () => void;
  onRemove: () => void;
}) {
  return (
    <Group gap="xs">
      {lapsed && sources.allowFolder && (
        <CardButton
          disabled={busy}
          onClick={() =>
            void change(async () => {
              if (!(await sources.allowFolder!(source))) {
                throw new Error(
                  t(
                    'The browser blocked writing there. Allow it to save changes.'
                  )
                );
              }
            })
          }
          data-testid="source-allow"
        >
          {t('Allow writing')}
        </CardButton>
      )}
      {source.status.version !== undefined && (
        <CardButton
          disabled={busy}
          onClick={onCheckUpdates}
          data-testid="source-check-updates"
        >
          {t('Check for updates')}
        </CardButton>
      )}
      <CardButton
        onClick={onListing}
        aria-expanded={listing}
        data-testid="source-dagboards-toggle"
      >
        {t('Dagboards')}
      </CardButton>
      <CardButton
        disabled={busy}
        onClick={onRemove}
        data-testid="source-remove"
      >
        {t('Remove')}
      </CardButton>
    </Group>
  );
}

/** A default source's Samples, which lists the sample dagboards it holds. */
export function SamplesButton({
  listing,
  onListing,
}: {
  listing: boolean;
  onListing: () => void;
}) {
  return (
    <Group gap="xs">
      <CardButton
        onClick={onListing}
        aria-expanded={listing}
        data-testid="source-dagboards-toggle"
      >
        {t('Samples')}
      </CardButton>
    </Group>
  );
}
