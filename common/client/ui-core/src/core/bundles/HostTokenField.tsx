// The user's token for a git host, which Share via git's push and Publish my changes
// both take: the field only takes a new token and never shows the one kept, Remember
// applies at once, and Remove token forgets it. The window keeps the token, which goes to the
// host alone, with the push that needs it, or with the syncs of a repo the workspace is kept in,
// or the reads of a private repo added as a source. Where the app offers it, Connect
// {host} signs in to the host in a window of its own instead, whose token replaces a
// pasted one: GitHub's app reaches only the repos the user installs it on, and GitLab's asks to
// read only, for a source. A git server the user names by its URL takes a token of its
// own, which may be left empty where the server asks for none, and offers no sign-in. How to make
// one shows under the field, setting by setting, with the docs' section on it, where the app has
// the docs' pages. A repo may have a token of its own, which its calls send in place of the
// host's: the same field takes it, pasted, with no sign-in, and Forget token falls back to the host's.
import { useState } from 'react';
import {
  Alert,
  Anchor,
  Button,
  Checkbox,
  Collapse,
  Group,
  List,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import type { HostTokenStatus, RepoHost, TokenRepo } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { useBackend } from '../backend/BackendProvider.tsx';
import { MoreText } from '../common/MoreText.tsx';
import { rejectionMessage } from '../backend/errors.ts';
import { useBusyFocus } from '../hooks/useBusyFocus.ts';
import { useShellSlotsIfAny } from '../layouts/main-layout/ShellSlots.tsx';
import { hostTokenInfo, TOKEN_DOCS } from './share-repo.ts';

/** The query of whether the window keeps a token for `host`. */
export const tokenStatusKey = (host: RepoHost) => ['hostTokens', host] as const;

/**
 * Whether the window keeps a token for `host`, and the changes to it, each of which shows its new
 * status at once. `keep` keeps a token pasted, before the push that needs it, and does nothing for
 * an empty one.
 */
export function useHostToken(host: RepoHost) {
  const { hostTokens } = useBackend();
  const queryClient = useQueryClient();
  const { data: status } = useQuery({
    queryKey: tokenStatusKey(host),
    queryFn: () => hostTokens!.status(host),
    staleTime: Infinity,
  });
  const shown = async (next: Promise<HostTokenStatus>) => {
    queryClient.setQueryData(tokenStatusKey(host), await next);
  };
  return {
    status,
    keep: async (token: string) => {
      if (token.trim() !== '') await shown(hostTokens!.set(host, { token }));
    },
    remember: (on: boolean) => shown(hostTokens!.set(host, { remember: on })),
    remove: async () => {
      await hostTokens!.clear(host);
      await shown(hostTokens!.status(host));
    },
  };
}

/** The query of whether the window keeps a token of its own for `repo`, under its host's, so that a change to the host's reads it again too. */
export const repoTokenStatusKey = ({ host, path }: TokenRepo) =>
  ['hostTokens', host, path] as const;

/**
 * Whether the window keeps a token of its own for `repo`, and the changes to it, as useHostToken's
 * are for a host's, with `forget`, which falls back to the host's. Its status stays undefined
 * without a repo, or where the window keeps no repo's own token.
 */
export function useRepoToken(repo: TokenRepo | undefined) {
  const { hostTokens } = useBackend();
  const queryClient = useQueryClient();
  const offered =
    repo !== undefined &&
    hostTokens?.repoStatus !== undefined &&
    hostTokens.setRepo !== undefined &&
    hostTokens.clearRepo !== undefined;
  const key = repoTokenStatusKey(repo ?? { host: 'github.com', path: '' });
  const { data } = useQuery({
    queryKey: key,
    queryFn: () => hostTokens!.repoStatus!(repo!),
    staleTime: Infinity,
    enabled: offered,
  });
  const shown = async (next: Promise<HostTokenStatus>) => {
    queryClient.setQueryData(key, await next);
  };
  return {
    status: offered ? data : undefined,
    keep: async (token: string) => {
      if (token.trim() !== '') await shown(hostTokens!.setRepo!(repo!, { token }));
    },
    remember: (on: boolean) => shown(hostTokens!.setRepo!(repo!, { remember: on })),
    forget: async () => {
      await hostTokens!.clearRepo!(repo!);
      await shown(hostTokens!.repoStatus!(repo!));
    },
  };
}

export function HostTokenField({
  host,
  status,
  token,
  busy,
  onToken,
  onRemember,
  onRemove,
  syncs = false,
  reads = false,
  own = false,
  onConnected,
}: {
  host: RepoHost;
  status: HostTokenStatus;
  token: string;
  busy: boolean;
  onToken: (token: string) => void;
  onRemember: (on: boolean) => void;
  onRemove: () => void;
  /** Whether the token is for the syncs of a repo the workspace is kept in, not for pushes. */
  syncs?: boolean;
  /** Whether the token is for the reads of a private repo added as a source, which need no write access. */
  reads?: boolean;
  /** Whether the token is a repo's own, which is pasted, with no sign-in, and forgotten rather than removed. */
  own?: boolean;
  /** Hears that the user connected the host with one click, once the window keeps its token. */
  onConnected?: () => void;
}) {
  const named = hostTokenInfo(host);
  const { hostTokens } = useBackend();
  const queryClient = useQueryClient();
  // A repo's own token is pasted: the sign-in stays the host's
  const offered = own
    ? undefined
    : hostTokens?.signIns?.find((one) => one.host === host);
  const [connecting, setConnecting] = useState(false);
  // Connect takes back the focus the browser takes from it while it's busy, as where the sign-in fails
  const connectRef = useBusyFocus(connecting || busy);
  const [failed, setFailed] = useState<string>();
  const [guided, setGuided] = useState(false);
  const steps = named.steps?.(reads);
  const { docs, sitePages } = useShellSlotsIfAny();
  // The docs' section on tokens, in a tab of its own, so the dialog stays as it is
  const tokenDocs =
    sitePages &&
    docs?.pages.some((page) => page.path === TOKEN_DOCS.page) &&
    `${sitePages.docs(TOKEN_DOCS.page)}#${TOKEN_DOCS.section}`;
  // Connected with what this use needs: a read-only sign-in won't sync or push
  const connected =
    !own &&
    (status.connected === 'write' || (reads && status.connected === 'read'));
  // Called at once, while the click's activation lasts, which alone may open the host's window
  const connect = (signIn: NonNullable<typeof offered>) => {
    setFailed(undefined);
    setConnecting(true);
    hostTokens!
      .signIn!(signIn.host, reads ? 'read' : 'write')
      .then(
        (next) => {
          if (next === undefined) return;
          queryClient.setQueryData(tokenStatusKey(host), next);
          onToken('');
          onConnected?.();
        },
        async (error: unknown) => setFailed(await rejectionMessage(error))
      )
      .finally(() => setConnecting(false));
  };
  const install = offered?.install && (
    <Text size="xs" c="dimmed">
      {t('dagboard.ai reaches only the repos you install its app on.')}{' '}
      <Anchor
        href={offered.install}
        target="_blank"
        rel="noopener noreferrer"
        size="xs"
      >
        {t('Choose them on {host}', { host: named.label })}
      </Anchor>
    </Text>
  );

  if (connected) {
    return (
      <Stack gap="xs" data-testid="host-connected">
        <Group justify="space-between" gap="xs">
          <Text size="sm">
            {t('Connected to {host}.', { host: named.label })}
          </Text>
          <Button
            variant="subtle"
            color="red"
            size="compact-sm"
            disabled={busy}
            onClick={onRemove}
          >
            {t('Disconnect')}
          </Button>
        </Group>
        {install}
        <Text size="xs" c="dimmed">
          {host === 'github.com'
            ? t(
                "The sign-in stays in this browser until you disconnect, and goes only to github.com, and to dagboard.ai's server to renew it. Any script on this page, browser extensions included, can read it."
              )
            : t(
                'The sign-in stays in this browser until you disconnect, and goes only to {host}. Any script on this page, browser extensions included, can read it.',
                { host }
              )}
        </Text>
      </Stack>
    );
  }

  return (
    <Stack gap="xs">
      {offered && hostTokens?.signIn && (
        <Stack gap="xs" data-testid="host-connect">
          {failed && (
            <Alert
              color="red"
              title={t("Couldn't connect {host}", { host: named.label })}
            >
              {failed}
            </Alert>
          )}
          {status.connected === 'read' && (
            <Text size="xs" c="dimmed">
              {t(
                'Connected to {host} to read only. Connect again to let the app write too.',
                { host: named.label }
              )}
            </Text>
          )}
          <Group gap="xs">
            <Button
              ref={connectRef}
              size="xs"
              loading={connecting}
              disabled={busy}
              onClick={() => connect(offered)}
            >
              {t('Connect {host}', { host: named.label })}
            </Button>
            <Text size="xs" c="dimmed">
              {t('or paste a token below.')}
            </Text>
          </Group>
          {install}
        </Stack>
      )}
      <TextInput
        label={
          own
            ? t('A token for this repo alone')
            : t('Your {host} token', { host: named.label })
        }
        description={
          <>
            {reads ? named.reads : named.needs}
            {named.create && (
              <>
                {' '}
                <Anchor
                  href={named.create}
                  target="_blank"
                  rel="noopener noreferrer"
                  size="xs"
                >
                  {t('Make one on {host}', { host: named.label })}
                </Anchor>
              </>
            )}
            {steps && (
              <>
                {' · '}
                <Anchor
                  component="button"
                  type="button"
                  size="xs"
                  aria-expanded={guided}
                  data-testid="host-token-how"
                  onClick={() => setGuided((open) => !open)}
                >
                  {t('How to make one')}
                </Anchor>
              </>
            )}
          </>
        }
        type="password"
        autoComplete="off"
        spellCheck={false}
        // The token is never shown back: the field only takes a new one
        placeholder={
          status.set
            ? t('A token is set. Paste another to replace it.')
            : t('Paste your {host} token', { host: named.label })
        }
        value={token}
        disabled={busy}
        data-testid="host-token"
        onChange={(event) => onToken(event.currentTarget.value)}
      />
      {steps && (
        <Collapse expanded={guided}>
          <Stack gap={4} data-testid="host-token-guide">
            <Text size="xs">
              {t('Make it on {host} like this:', { host: named.label })}
            </Text>
            <List type="ordered" size="xs" spacing={2}>
              {steps.map((step) => (
                <List.Item key={step}>{step}</List.Item>
              ))}
            </List>
            <Text size="xs" c="dimmed">
              {t(
                "The token needs nothing else, since the app {use, select, read {only reads the repo} other {reads the repo and commits to it}} through {host}'s API.",
                { host: named.label, use: reads ? 'read' : 'write' }
              )}
              {tokenDocs && (
                <>
                  {' '}
                  <Anchor
                    href={tokenDocs}
                    target="_blank"
                    rel="noopener"
                    size="xs"
                  >
                    {t('More in the docs')}
                  </Anchor>
                </>
              )}
            </Text>
          </Stack>
        </Collapse>
      )}
      <Group justify="space-between" gap="xs">
        <Checkbox
          label={t('Remember on this device')}
          checked={status.remember}
          disabled={busy}
          onChange={(event) => onRemember(event.currentTarget.checked)}
        />
        {status.set && (
          <Button
            variant="subtle"
            color="red"
            size="compact-sm"
            disabled={busy}
            onClick={onRemove}
          >
            {own ? t('Forget token') : t('Remove token')}
          </Button>
        )}
      </Group>
      {/* Where the token goes, in sight; who else can read it and how long it stays, a click away */}
      <MoreText
        testId="host-token-kept"
        line={t(
          'The token stays in this browser and goes only to {host}, with each {use, select, read {read of the repo} sync {sync} other {push}}.',
          { host, use: reads ? 'read' : syncs ? 'sync' : 'push' }
        )}
      >
        {t(
          "Any script on this page, browser extensions included, can read it. With Remember on, it stays unencrypted until you remove it or clear the site's data. With it off, it goes when you close the tab."
        )}
      </MoreText>
    </Stack>
  );
}
