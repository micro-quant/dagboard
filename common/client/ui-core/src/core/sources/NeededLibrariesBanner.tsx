// The git libraries a dagboard pins whose code the user hasn't trusted, as a dagboard brought
// in from a source names those its source's lock lists: nothing is trusted or added for the user, so
// their bricks don't run, and the dagboard opens read-only, under this banner, which names each
// library at its commit, the bricks of it the dagboard uses, and where its code is. The user vets
// and trusts each one on its own, in a confirmation that says what trusting it does; the dagboard
// runs once all are. Only a backend with sources side by side answers, so the multi-user edition
// shows none.
import { useState } from 'react';
import { Alert, Anchor, Button, Group, List, Modal, Stack, Text } from '@mantine/core';
import type { DagboardRef } from '@microquant/api-core';
import type { NeededLibraries, NeededLibrary } from '@microquant/contracts/sources';
import { formatList, t } from '@microquant/model/core/i18n/locale';
import { tNodes } from '@microquant/ui-kit/core/i18n/useT.ts';
import { NEW_PAGE_ID } from '@microquant/ui-kit/core/utils/constants.ts';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { useBackend } from '../backend/BackendProvider.tsx';
import { rejectionMessage } from '../backend/errors.ts';
import { refreshImported } from '../bundles/imported-queries.ts';
import { useBusyFocus } from '../hooks/useBusyFocus.ts';
import { useFocusReturnOnMount } from '../hooks/useFocusReturnOnMount.ts';

/** The libraries a dagboard waits on, or none. A read that fails counts as none, as the library note's does. */
export function useNeededLibraries({ org, bucket, id }: DagboardRef) {
  const { workspaceSources } = useBackend();
  return useQuery({
    queryKey: ['needed-libraries', org, bucket, id],
    queryFn: (): Promise<NeededLibrary[]> =>
      workspaceSources!.neededLibraries!({ org, bucket, id }).then(
        ({ libraries }: NeededLibraries) => libraries,
        (e: unknown) => {
          console.error('Error reading the libraries the dagboard needs', e);
          return [];
        }
      ),
    enabled:
      workspaceSources?.neededLibraries !== undefined &&
      id !== NEW_PAGE_ID &&
      id !== '',
  });
}

/** Where a library's code is at its commit, on its host. */
export function libraryCodeUrl({ repo, commit }: Pick<NeededLibrary, 'repo' | 'commit'>): string {
  return repo.startsWith('gitlab.com/')
    ? `https://${repo}/-/tree/${commit}`
    : `https://${repo}/tree/${commit}`;
}

/** What the banner says of a library: where it is, and the bricks of it the dagboard uses. */
export function neededLibraryText({ repo, commit, bricks }: NeededLibrary): string {
  return t('{repo} at {commit}, for {bricks}', {
    repo,
    commit: commit.slice(0, 7),
    bricks: formatList(bricks),
  });
}

export function NeededLibrariesBanner({
  dagboard,
  libraries,
}: {
  dagboard: string;
  libraries: NeededLibrary[];
}) {
  const [vetting, setVetting] = useState<NeededLibrary>();
  return (
    <Alert
      color="yellow"
      radius={0}
      title={t(
        '{count, plural, one {A library to review} other {# libraries to review}}',
        { count: libraries.length }
      )}
      data-testid="needed-libraries"
      className="display-none-during-browser-print"
    >
      <Stack gap="xs">
        <Text size="sm">
          {t(
            "{dagboard} uses Logic Bricks from {count, plural, one {a library} other {libraries}} you haven't trusted, so it opens read-only and they don't run. Nothing is trusted for you: review each one's code, and trust it if you know where it comes from.",
            { dagboard, count: libraries.length }
          )}
        </Text>
        <List size="sm" spacing={4}>
          {libraries.map((library) => (
            <List.Item key={`${library.repo}@${library.commit}`} data-testid="needed-library">
              <Group gap="xs" wrap="wrap">
                <Text size="sm" style={{ overflowWrap: 'anywhere' }}>
                  {neededLibraryText(library)}
                </Text>
                <Anchor
                  size="sm"
                  href={libraryCodeUrl(library)}
                  target="_blank"
                  rel="noreferrer"
                >
                  {t('See its code')}
                </Anchor>
                <Button
                  size="compact-xs"
                  variant="default"
                  onClick={() => setVetting(library)}
                  data-testid="trust-library"
                >
                  {t('Trust…')}
                </Button>
              </Group>
            </List.Item>
          ))}
        </List>
      </Stack>
      {vetting !== undefined && (
        <TrustLibrary library={vetting} onClose={() => setVetting(undefined)} />
      )}
    </Alert>
  );
}

// The confirmation that trusts a library's commit, which says what that does
function TrustLibrary({
  library,
  onClose,
}: {
  library: NeededLibrary;
  onClose: () => void;
}) {
  const { workspaceSources } = useBackend();
  const queryClient = useQueryClient();
  const [trusting, setTrusting] = useState(false);
  const [failed, setFailed] = useState<string>();
  const short = library.commit.slice(0, 7);

  const trust = async () => {
    setTrusting(true);
    setFailed(undefined);
    try {
      await workspaceSources!.trustGitVersion!({
        repo: library.repo,
        commit: library.commit,
      });
      refreshImported(queryClient);
      onClose();
    } catch (error) {
      setFailed(await rejectionMessage(error));
    } finally {
      setTrusting(false);
    }
  };

  // Mounted open and gone once closed, so Mantine can't give the focus back itself
  useFocusReturnOnMount();
  // Trust and run takes back the focus the browser takes from it while it's busy, where trusting fails
  const trustRef = useBusyFocus(trusting);

  return (
    <Modal
      opened
      // Once sent, the trust can't be called back, so the dialog stays until it ends, where a
      // failure shows: Cancel and every other way out wait for it
      onClose={() => {
        if (!trusting) onClose();
      }}
      closeOnEscape={!trusting}
      closeOnClickOutside={!trusting}
      closeButtonProps={{ disabled: trusting }}
      title={t('Trust {repo} at {commit}?', { repo: library.repo, commit: short })}
      size="lg"
    >
      <Stack gap="sm">
        <Text size="sm">
          {t(
            'Its code comes from outside the app. Once you trust it, this workspace keeps it at commit {commit}, which never changes, and its Logic Bricks run here, in a Python of their own, for every dagboard that uses it. They may reach the hosts their code names.',
            { commit: short }
          )}
        </Text>
        <Text size="sm">
          {library.kept
            ? t('The workspace has its files already, so it runs offline.')
            : t('The app reads its files from {host} first.', {
                host: library.repo.split('/')[0]!,
              })}{' '}
          {tNodes('{review} before you trust it.', {
            review: (
              <Anchor size="sm" href={libraryCodeUrl(library)} target="_blank" rel="noreferrer">
                {t('Review its code')}
              </Anchor>
            ),
          })}
        </Text>
        {failed !== undefined && (
          <Text size="sm" c="red" role="alert">
            {failed}
          </Text>
        )}
        <Group justify="flex-end" gap="sm">
          <Button variant="default" onClick={onClose} disabled={trusting}>
            {t('Cancel')}
          </Button>
          <Button ref={trustRef} loading={trusting} onClick={() => void trust()} data-testid="trust-library-confirm">
            {t('Trust and run')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
