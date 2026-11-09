// A source's actions, in its row once opened: those of a source the user added, and a default
// source's Samples.
import { Group } from '@mantine/core';
import type { WorkspaceSources } from '@microquant/api-core';
import type { Source } from '@microquant/contracts/sources';
import { t } from '@microquant/model/core/i18n/locale';

import { useBackend } from '../../backend/BackendProvider.tsx';
import { CardButton } from '../../user-settings/SettingsParts.tsx';

/**
 * A source the user added's actions: Allow writing, for a folder the browser no longer lets the app
 * write to; Allow access, for a read-only folder the browser asks again for before the app may read
 * it, as after a reload; Sign in, for a cloud folder the app reads only once the user signs in to its drive
 * again, as after the drive's sign-in expired; Check for updates, for one read at a version;
 * Dagboards, which lists its dagboards; and Remove. Each but Dagboards waits while a change runs.
 */
export function SourceActions({
  source,
  sources,
  lapsed,
  unread,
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
  /** Whether the browser asks again before the app may read the source's folder, which is read-only. */
  unread: boolean;
  busy: boolean;
  change: (call: () => Promise<unknown>) => Promise<void>;
  /** Whether its dagboards are listed. */
  listing: boolean;
  onListing: () => void;
  onCheckUpdates: () => void;
  onRemove: () => void;
}) {
  const { storage } = useBackend();
  const signIn = source.status.signIn;
  const drive =
    signIn === undefined
      ? undefined
      : storage?.drives?.find(({ id }) => id === signIn);
  return (
    <Group gap="xs">
      {drive && storage?.signInDrive && (
        <CardButton
          disabled={busy}
          // The drive's sign-in opens at once, while the click's activation lasts, and the sources
          // are listed again after it, so that the source is read with the new sign-in
          onClick={() => void change(() => storage.signInDrive!(drive.id))}
          data-testid="source-sign-in"
        >
          {t('Sign in to {drive}', { drive: drive.name })}
        </CardButton>
      )}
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
      {unread && sources.allowFolder && (
        <CardButton
          disabled={busy}
          // Asked at once, while the click's activation lasts, for reading alone, and the sources are
          // listed again after it, so that the row reads the folder again
          onClick={() =>
            void change(async () => {
              if (!(await sources.allowFolder!(source))) {
                throw new Error(
                  t("The browser didn't allow access to {folder}.", {
                    folder: source.title,
                  })
                );
              }
            })
          }
          data-testid="source-allow-access"
        >
          {t('Allow access')}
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
