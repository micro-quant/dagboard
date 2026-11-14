// Settings' Sources' Previous versions, for a backend that keeps the history of the workspace's
// lock: the states the lock has had, the newest first, each with when it was last the lock and the
// version of each git library the workspace's dagboards used then, a tag where the commit had one.
// The state the lock is in now is marked. Roll back on an earlier state moves the workspace back to
// it as a library's update moves it forward: the backend keeps that state's commits again, then
// each library whose version differs is checked across the workspace's dagboards, one library after
// the other, and only the dagboards that pass move back (LibraryUpdate.tsx), so the lock follows
// them. The state before the rollback stays in the list, to go forward to again. A state names the
// forks its dagboards used too, the user's own commits that replaced a library, and a rollback moves
// the dagboards off the forks the state didn't have, but never onto one.
import { useState } from 'react';
import { Box, Group, ScrollArea, Stack, Text } from '@mantine/core';
import type { LockVersion } from '@microquant/contracts/sources';
import { formatDate, t } from '@microquant/model/core/i18n/locale';
import { useQuery } from '@tanstack/react-query';

import { useBackend } from '../backend/BackendProvider.tsx';
import { rejectionMessage } from '../backend/errors.ts';
import { useKeptFailure } from '../hooks/useKeptFailure.ts';
import useOverlayStore from '../hooks/useOverlayStore.ts';
import {
  CardButton,
  SETTINGS_RULE,
  SettingsGroup,
} from '../user-settings/SettingsParts.tsx';
import { ListFailure, useRetryFocus } from './settings/ListFailure.tsx';
import { versionText } from './workspace-sources.ts';

export const LOCK_HISTORY_KEY = ['lock-history'];

/** The list's height at most, past which it scrolls. */
const VERSIONS_LIST_HEIGHT = 240;

/**
 * The lock's history, read again each time Settings shows it, since a save, an update or a sync
 * moves the lock between two openings.
 */
function useLockHistory() {
  const { workspaceSources } = useBackend();
  return useQuery({
    queryKey: LOCK_HISTORY_KEY,
    queryFn: () => workspaceSources!.lockHistory!(),
    enabled: workspaceSources?.lockHistory !== undefined,
    refetchOnMount: 'always',
  });
}

/** A library's version, as a state lists it: its tag, or else its short commit. */
export function libraryVersionText({
  repo,
  commit,
  tag,
}: LockVersion['libraries'][number]): string {
  return t('{repo} {version}', {
    repo,
    version: tag ?? versionText(commit) ?? commit,
  });
}

/** A fork, as a state lists it: the user's change, by its short commit. */
export function forkVersionText({
  repo,
  commit,
}: LockVersion['libraries'][number]): string {
  return t('{repo}, your change {commit}', { repo, commit: commit.slice(0, 7) });
}

/** What a state lists: its libraries' versions, then its forks. */
export const lockVersionText = ({ libraries, forks = [] }: LockVersion) =>
  [...libraries.map(libraryVersionText), ...forks.map(forkVersionText)].join(
    ', '
  );

/** Sources' Previous versions: a ruled group, for a backend that keeps the lock's history and can update a library across the workspace. */
export function PreviousVersions() {
  const { workspaceSources } = useBackend();
  const { data, error, errorUpdatedAt, isFetching, refetch } =
    useLockHistory();
  const failure = useKeptFailure({ error, errorUpdatedAt, isFetching });
  const { list, retried } = useRetryFocus<HTMLDivElement>(data !== undefined);
  const setActiveOverlay = useOverlayStore((state) => state.setActiveOverlay);
  // The state being rolled back to, while the backend keeps its commits, and what the last try said
  const [busy, setBusy] = useState<string>();
  const [said, setSaid] = useState<{ failed: boolean; text: string }>();
  if (
    workspaceSources?.lockHistory === undefined ||
    workspaceSources.rollBackLock === undefined ||
    workspaceSources.checkLibraryUpdate === undefined ||
    workspaceSources.applyLibraryUpdate === undefined
  ) {
    return null;
  }
  const { rollBackLock } = workspaceSources;

  const rollBack = async (version: LockVersion) => {
    setBusy(version.id);
    setSaid(undefined);
    try {
      const { libraries } = await rollBackLock({ version: version.id });
      const [first, ...rest] = libraries.map(({ repo, to, tag, forks }) => ({
        repo,
        to,
        version: tag ?? versionText(to) ?? to,
        ...(forks !== undefined && { forks }),
      }));
      if (first === undefined) {
        setSaid({
          failed: false,
          text: t('Your dagboards use these versions already.'),
        });
        void refetch();
        return;
      }
      // The update takes the dialog's place, and closes back to Settings' Sources
      setActiveOverlay({
        type: 'libraryUpdate',
        ...first,
        rollBack: true,
        next: rest,
      });
    } catch (err) {
      setSaid({ failed: true, text: await rejectionMessage(err) });
    } finally {
      setBusy(undefined);
    }
  };

  const title = t('Previous versions');
  const versions = data?.versions ?? [];
  return (
    <SettingsGroup>
      <Box component="section" aria-label={title}>
        <Text size="sm" fw={500}>
          {title}
        </Text>
        <Text size="xs" c="dimmed" mb="xs">
          {t(
            'The versions of the git libraries your dagboards used, the latest first. Roll back checks each dagboard at the earlier version, and moves those that pass.'
          )}
        </Text>
        {failure.error && (
          <Box mb="xs">
            <ListFailure
              text={t("Couldn't list the previous versions.")}
              failedAt={failure.failedAt}
              reading={isFetching}
              onRetry={() => {
                retried();
                void refetch();
              }}
              data-testid="lock-history-failed"
            />
          </Box>
        )}
        {data !== undefined && versions.length === 0 && (
          <Text size="xs" data-testid="lock-history-empty">
            {t(
              'None yet: the versions show here once your dagboards use a git library.'
            )}
          </Text>
        )}
        {versions.length > 0 && (
          <ScrollArea.Autosize
            mah={VERSIONS_LIST_HEIGHT}
            type="auto"
            offsetScrollbars="y"
            styles={{ content: { '&&&': { minWidth: 0 } } }}
            style={{
              border: SETTINGS_RULE,
              borderRadius: 'var(--mantine-radius-md)',
            }}
          >
            <Stack ref={list} gap={0} data-testid="lock-history">
              {versions.map((version) => (
                <Group
                  key={version.id}
                  justify="space-between"
                  wrap="nowrap"
                  px="sm"
                  py={6}
                  data-testid="lock-version"
                  data-version={version.id}
                  data-current={version.current === true || undefined}
                >
                  <Box miw={0}>
                    <Text size="sm">
                      {version.current === true
                        ? t('{date}, now', {
                            date: formatDate(new Date(version.at), true),
                          })
                        : formatDate(new Date(version.at), true)}
                    </Text>
                    <Text size="xs" c="dimmed" data-testid="lock-version-libraries">
                      {lockVersionText(version)}
                    </Text>
                  </Box>
                  {version.current !== true && (
                    <CardButton
                      disabled={busy !== undefined}
                      onClick={() => void rollBack(version)}
                      data-testid="lock-version-roll-back"
                      style={{ flexShrink: 0 }}
                    >
                      {t('Roll back')}
                    </CardButton>
                  )}
                </Group>
              ))}
            </Stack>
          </ScrollArea.Autosize>
        )}
        {said !== undefined && (
          <Text
            size="xs"
            mt="xs"
            {...(said.failed ? { c: 'red', role: 'alert' } : { role: 'status' })}
            data-testid="lock-rollback-said"
          >
            {said.text}
          </Text>
        )}
      </Box>
    </SettingsGroup>
  );
}
