// A source's actions, in its row once opened: those of a source the user added or a default source.
// They're one line: the toggle of its dagboards' list first, which the list opens under, then what
// the source asks of the user, such as a sign-in, as buttons that stand out, then Check for updates
// and Remove, quiet, since a source is mostly read and seldom changed. Where the line wraps, as on a
// phone, the toggle goes under the rest, so that it stays just above the list it opens.
import { Group } from '@mantine/core';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';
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
 * and Remove; after Dagboards, which lists its dagboards, or a default source's Samples. Each but
 * Dagboards waits while a change runs.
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
  const samples = source.default === true && (source.samples?.length ?? 0) > 0;
  return (
    <Group justify="space-between" gap="xs" wrap="wrap-reverse">
      <CardButton
        variant="subtle"
        color="gray"
        px={6}
        leftSection={
          <CustomIconWrapper
            icon={listing ? 'tabler:chevron-down' : 'tabler:chevron-right'}
            size="xs"
          />
        }
        onClick={onListing}
        aria-expanded={listing}
        data-testid="source-dagboards-toggle"
      >
        {samples ? t('Samples') : t('Dagboards')}
      </CardButton>
      <Group gap="xs" wrap="wrap">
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
                      'The browser blocked writing there. Allow it to save changes.',
                    ),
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
                    }),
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
            variant="subtle"
            color="gray"
            leftSection={<CustomIconWrapper icon="tabler:refresh" size="xs" />}
            disabled={busy}
            onClick={onCheckUpdates}
            data-testid="source-check-updates"
          >
            {t('Check for updates')}
          </CardButton>
        )}
        <CardButton
          variant="subtle"
          color="red"
          leftSection={<CustomIconWrapper icon="tabler:trash" size="xs" />}
          disabled={busy}
          onClick={onRemove}
          data-testid="source-remove"
        >
          {t('Remove')}
        </CardButton>
      </Group>
    </Group>
  );
}
