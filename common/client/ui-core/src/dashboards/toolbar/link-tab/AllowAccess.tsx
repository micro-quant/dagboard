// The Link tab's views for a place the app can't read in this browser until the user acts: a
// folder to allow again, or a cloud drive to sign in to, a folder source to allow again, and a
// repo whose host needs a token.
import { useState } from 'react';
import { Button, Stack, Text } from '@mantine/core';
import type { DagboardShare } from '@microquant/api-core';
import type { Source } from '@microquant/contracts/sources';
import { t } from '@microquant/model/core/i18n/locale';

import { useBackend } from '../../../core/backend/BackendProvider.tsx';
import { rejectionMessage } from '../../../core/backend/errors.ts';
import { useBusyFocus } from '../../../core/hooks/useBusyFocus.ts';
import {
  mayAllowAccess,
  useSourceChanges,
} from '../../../core/sources/workspace-sources.ts';
import {
  hostName,
  RepoTokenPrompt,
} from '../../../core/workspace-storage/RepoChooser.tsx';
import {
  useFolderAction,
  useStorageStatus,
} from '../../../core/workspace-storage/workspace-storage.ts';

/**
 * A folder the app may not read until the user allows it again, or signs in again to its cloud
 * drive, which needs a click. Its button takes back the focus that the browser takes from it while
 * it's busy, where the browser doesn't allow it.
 */
export function AllowFolder({
  folder,
  onAllowed,
}: {
  folder: string;
  onAllowed: () => void;
}) {
  const { storage } = useBackend();
  const { data } = useStorageStatus();
  const { run, working, failed } = useFolderAction();
  const ref = useBusyFocus(working);
  const drive = data?.folder?.drive;
  return (
    <Stack align="flex-start">
      <Text size="sm">
        {drive
          ? t(
              'The workspace is kept in the folder {folder} in {drive}. Sign in to {drive} in this browser to read it.',
              { folder, drive: drive.name }
            )
          : t(
              'The workspace is kept in the folder {folder}. Allow access again to read it.',
              { folder }
            )}
      </Text>
      {storage?.allowFolder && (
        <Button
          ref={ref}
          size="xs"
          variant="default"
          loading={working}
          onClick={() =>
            void run((port) => port.allowFolder!()).then(
              (ok) => ok && onAllowed()
            )
          }
        >
          {drive
            ? t('Sign in to {drive}', { drive: drive.name })
            : t('Allow access to {folder}', { folder })}
        </Button>
      )}
      {failed && (
        <Text size="xs" c="red" role="alert">
          {failed}
        </Text>
      )}
    </Stack>
  );
}

/**
 * Asks the browser to let the app read the folder of `source` again, and then lists the sources
 * again and calls `onAllowed`, or says why it didn't.
 */
function useAllowSource(
  source: Source,
  folder: string,
  onAllowed: () => void
) {
  const { sources, refresh } = useSourceChanges();
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState<string>();
  const allow = async () => {
    setWorking(true);
    setFailed(undefined);
    try {
      if (await sources!.allowFolder!(source)) {
        refresh();
        onAllowed();
      } else {
        setFailed(
          t("The browser didn't allow access to {folder}.", { folder })
        );
      }
    } catch (error) {
      setFailed(await rejectionMessage(error));
    } finally {
      setWorking(false);
    }
  };
  return {
    /** Whether the sources' port can ask the browser at all */
    canAllow: sources?.allowFolder !== undefined,
    allow,
    working,
    failed,
  };
}

/**
 * A folder source the app may not read until the user allows it again, which the browser asks
 * for on a click, as Settings' Sources does. Its sources are listed again once it's allowed, and
 * its button takes back the focus that the browser takes from it while it's busy, where it isn't.
 */
export function AllowSource({
  source,
  folder,
  onAllowed,
}: {
  source: Source;
  folder: string;
  onAllowed: () => void;
}) {
  const { canAllow, allow, working, failed } = useAllowSource(
    source,
    folder,
    onAllowed
  );
  const ref = useBusyFocus(working);
  return (
    <Stack align="flex-start">
      <Text size="sm">
        {t(
          'The source {source} is kept in the folder {folder}. Allow access again to read it.',
          { source: source.title, folder }
        )}
      </Text>
      {mayAllowAccess(source) && canAllow && (
        <Button
          ref={ref}
          size="xs"
          variant="default"
          loading={working}
          onClick={() => void allow()}
        >
          {t('Allow access to {folder}', { folder })}
        </Button>
      )}
      {failed && (
        <Text size="xs" c="red" role="alert">
          {failed}
        </Text>
      )}
    </Stack>
  );
}

/** A repo the app can't read in this browser until the user gives a token for its host. */
export function AllowRepo({
  share: { repo },
  onAllowed,
}: {
  share: Extract<DagboardShare, { where: 'repo' }>;
  onAllowed: () => void;
}) {
  const action = useFolderAction();
  return (
    <Stack align="flex-start">
      <Text size="sm">
        {t(
          'The workspace is kept in the repo {repo} on {host}. This browser has no {host} token, or it was refused. Add one to read the repo.',
          { repo: repo.path, host: hostName(repo.host) }
        )}
      </Text>
      <RepoTokenPrompt host={repo.host} action={action} onGiven={onAllowed} />
      {action.failed && (
        <Text size="xs" c="red" role="alert">
          {action.failed}
        </Text>
      )}
    </Stack>
  );
}
