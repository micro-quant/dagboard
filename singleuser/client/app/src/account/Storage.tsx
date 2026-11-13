// Your storage, in Settings → Account: what the subscriber's files on our servers use,
// against what their plan allows, in bytes and dagboards, with a clear line once they reach a
// limit, past which the app keeps changes in this browser only, and Download everything, the
// archive of the account with the workspace's files. It points to Storage, where the workspace
// is kept in the account, or, on a plan with no account storage, such as Free, in the
// user's own storage. Where the service keeps no files, it shows nothing.
import { Alert, Anchor, Button, Stack, Text } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import { tNodes } from '@microquant/ui-kit/core/i18n/useT.ts';
import type { StorageUsage } from '@microquant/contracts/account-storage';
import { useBusyFocus } from '@microquant/ui-core/core/hooks/useBusyFocus.ts';
import { openSettings } from '@microquant/ui-core/core/user-settings/openSettings.ts';
import { formatBytes } from '@microquant/ui-core/core/workspace-storage/format-bytes.ts';
import { useEffect, useState } from 'react';
import { messageOf } from '../errors.ts';
import type { AccountConfig } from './config.ts';
import { files } from './data.ts';
import { accountArchive, archiveFileName, storageLimit, storageUsage } from './storage.ts';
import type { Session } from './types.ts';

/** What the files use, of what the plan allows, as a sentence. */
function usageText({ usedBytes, allowedBytes, dagboards, maxDagboards }: StorageUsage): string {
  const used = formatBytes(usedBytes);
  return allowedBytes === null
    ? maxDagboards === null
      ? t('{used} used, no limit, {dagboards, plural, one {# dagboard} other {# dagboards}}.', { used, dagboards })
      : t('{used} used, no limit, {dagboards} of {max, plural, one {# dagboard} other {# dagboards}}.', { used, dagboards, max: maxDagboards })
    : maxDagboards === null
      ? t('{used} of {allowed} used, {dagboards, plural, one {# dagboard} other {# dagboards}}.', { used, allowed: formatBytes(allowedBytes), dagboards })
      : t('{used} of {allowed} used, {dagboards} of {max, plural, one {# dagboard} other {# dagboards}}.', {
          used,
          allowed: formatBytes(allowedBytes),
          dagboards,
          max: maxDagboards,
        });
}

/** What the app keeps in this browser only, once the files reach a limit of the plan's. */
function limitText(usage: StorageUsage): string | undefined {
  switch (storageLimit(usage)) {
    case 'bytes':
      return t('Storage full. Until you delete files, changes are kept in this browser only.');
    case 'dagboards':
      return t(
        '{max, plural, =1 {The plan’s one dagboard is used. Until you delete it, a new dagboard is kept in this browser only.} other {All # of the plan’s dagboards are used. Until you delete one, a new dagboard is kept in this browser only.}}',
        { max: usage.maxDagboards ?? 0 },
      );
    case undefined:
      return undefined;
  }
}

interface StoragePanelProps {
  config: AccountConfig;
  session: Session;
}

/** The subscriber's storage on our servers, with Download everything. */
export function StoragePanel({ config, session }: StoragePanelProps) {
  // Undefined while it loads, and null where the service keeps no files
  const [usage, setUsage] = useState<StorageUsage | null>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const downloadRef = useBusyFocus(busy);

  useEffect(() => {
    let live = true;
    storageUsage(config, session).then(
      (got) => live && setUsage(got),
      (problem: unknown) => live && setError(t('Couldn’t read storage: {problem}', { problem: messageOf(problem) })),
    );
    return () => {
      live = false;
    };
    // Once, for this subscriber
  }, [config, session]);

  const download = async () => {
    setBusy(true);
    setError(undefined);
    try {
      files.saveBlob(archiveFileName(), await accountArchive(config, session));
    } catch (problem) {
      setError(t('Couldn’t download everything: {problem}', { problem: messageOf(problem) }));
    } finally {
      setBusy(false);
    }
  };

  if (usage === null) {
    return null;
  }
  return (
    <Stack gap="xs" align="flex-start" data-testid="account-storage">
      <Text size="sm" fw={500}>
        {t('Account storage')}
      </Text>
      {usage === undefined && !error && (
        <Text size="xs" c="dimmed">
          {t('Checking storage…')}
        </Text>
      )}
      {usage && usage.allowedBytes === 0 && (
        <Text size="xs" c="dimmed" data-testid="account-storage-usage">
          {t('The plan doesn’t include storage.')}{' '}
          <Anchor component="button" size="xs" onClick={() => openSettings('storage')} data-testid="account-storage-own">
            {t('Keep your workspace in your own storage')}
          </Anchor>
        </Text>
      )}
      {usage && usage.allowedBytes !== 0 && (
        <>
          <Text size="xs" c="dimmed" data-testid="account-storage-usage">
            {usageText(usage)}{' '}
            {tNodes('To sync the workspace across browsers, keep it in the account, under {storage}.', {
              storage: (
                <Anchor component="button" size="xs" onClick={() => openSettings('storage')}>
                  {t('Storage')}
                </Anchor>
              ),
            })}
          </Text>
          {limitText(usage) !== undefined && (
            <Text size="xs" c="red" data-testid="account-storage-full">
              {limitText(usage)}
            </Text>
          )}
        </>
      )}
      {usage && (
        <Button ref={downloadRef} size="xs" variant="default" loading={busy} onClick={() => void download()} data-testid="account-archive">
          {t('Download everything')}
        </Button>
      )}
      {error !== undefined && (
        <Alert color="red" variant="light" data-testid="account-storage-error">
          {error}
        </Alert>
      )}
    </Stack>
  );
}
