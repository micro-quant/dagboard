// Add a source's repo on a git host: its URL on the host picked, GitHub or GitLab, or
// a page of it at a branch, as the import from a link takes one (repoInput), and the branch, tag or commit
// to read, or its default branch. The backend reads it as the source is added. A private repo is read with the
// user's own token, which the window keeps: a token pasted is kept just before the source is added,
// for that repo alone, so that a token made to read it leaves the host's, which the
// workspace's syncs and Share via git's push send (HostTokenField.tsx), as it is. With none
// pasted, the repo is read with the host's.
import { useState } from 'react';
import { Checkbox, Stack, Text, TextInput } from '@mantine/core';
import type { GitHost } from '@microquant/api-core';
import type { HostedRepo } from '@microquant/contracts/bundles';
import { isRef } from '@microquant/contracts/bundles';
import { t } from '@microquant/model/core/i18n/locale';
import { useQueryClient } from '@tanstack/react-query';

import { useBackend } from '../backend/BackendProvider.tsx';
import {
  HostTokenField,
  tokenStatusKey,
  useHostToken,
} from '../bundles/HostTokenField.tsx';
import { HOST_TOKENS } from '../bundles/share-repo.ts';
import { repoInput } from '../bundles/sources/sources.ts';
import type { LocatedRequest, SourcePlaceProps } from './source-places.ts';

export function GitSourceTab({
  host,
  onRequest,
}: SourcePlaceProps & { host: GitHost }) {
  const { hostTokens } = useBackend();
  const queryClient = useQueryClient();
  const [url, setUrl] = useState('');
  const [ref, setRef] = useState('');
  const [hidden, setHidden] = useState(false);
  const [pasted, setPasted] = useState('');
  // A repo on the host picked
  const parsed = repoInput(url);
  const input = parsed?.repo.host === host ? parsed : undefined;
  const { label } = HOST_TOKENS[host];
  const refError =
    ref.trim() !== '' && !isRef(ref.trim())
      ? t("That's not a branch, tag or commit name.")
      : undefined;

  const change = (
    nextUrl: string,
    nextRef: string,
    token = hidden ? pasted : ''
  ) => {
    setUrl(nextUrl);
    setRef(nextRef);
    setPasted(token);
    const request = gitRequest(host, nextUrl, nextRef);
    const repo = repoInput(nextUrl)?.repo;
    onRequest(
      request,
      request === undefined || repo === undefined || token.trim() === ''
        ? undefined
        : () => keepToken(repo, token)
    );
  };
  // The window hands the token to the backend as it keeps it: the repo's own, where it keeps those
  const keepToken = async (repo: HostedRepo, token: string) => {
    if (hostTokens!.setSource) {
      await hostTokens!.setSource(repo, token);
      return;
    }
    queryClient.setQueryData(
      tokenStatusKey(repo.host),
      await hostTokens!.set(repo.host, { token })
    );
  };

  return (
    <Stack gap="xs">
      <TextInput
        label={t('A repo on {host}', { host: label })}
        placeholder={exampleRepo(host)}
        value={url}
        required
        onChange={(event) => change(event.currentTarget.value, ref)}
        error={
          url.trim() !== '' && !input
            ? t("That's not a {host} repo URL. Paste one such as {example}.", {
                host: label,
                example: exampleRepo(host),
              })
            : undefined
        }
        spellCheck={false}
        autoComplete="off"
        data-testid="source-repo"
      />
      <TextInput
        label={t('Branch, tag or commit')}
        description={
          input?.ref
            ? t('The URL names {ref}.', { ref: input.ref })
            : t('Leave it empty for the default branch.')
        }
        value={ref}
        onChange={(event) => change(url, event.currentTarget.value)}
        error={refError}
        spellCheck={false}
        autoComplete="off"
        data-testid="source-ref"
      />
      {hostTokens && (
        <Checkbox
          label={t('Private repo, read with my token')}
          checked={hidden}
          onChange={(event) => {
            setHidden(event.currentTarget.checked);
            if (!event.currentTarget.checked) change(url, ref, '');
          }}
          data-testid="source-private"
        />
      )}
      {hostTokens && hidden && input && (
        <PrivateRepoToken
          host={host}
          token={pasted}
          onToken={(token) => change(url, ref, token)}
        />
      )}
    </Stack>
  );
}

// A repo's URL on the host, the same in every language
const exampleRepo = (host: GitHost) => `https://${host}/you/dagboards`;

// The token field for the repo's host, which says whether the window keeps one already
// A token pasted is the repo's own, so the field offers no removal of the host's and says that, with
// none, the repo is read with the host's
function PrivateRepoToken({
  host,
  token,
  onToken,
}: {
  host: GitHost;
  token: string;
  onToken: (token: string) => void;
}) {
  const { hostTokens } = useBackend();
  const kept = useHostToken(host);
  if (!kept.status) return null;
  const own = hostTokens?.setSource !== undefined;
  return (
    <Stack gap={4}>
      <HostTokenField
        host={host}
        status={own ? { ...kept.status, set: false } : kept.status}
        token={token}
        busy={false}
        reads
        onToken={onToken}
        onRemember={(on) => void kept.remember(on)}
        onRemove={() => void kept.remove()}
      />
      {own && kept.status.set && !kept.status.connected && (
        <Text size="xs" c="dimmed" data-testid="source-host-token">
          {t(
            'Leave it empty to read the repo with the {host} token the app keeps for syncs and pushes.',
            { host: HOST_TOKENS[host].label }
          )}
        </Text>
      )}
    </Stack>
  );
}

/** The source the inputs name, on the host picked, or undefined while they name none. */
function gitRequest(
  host: GitHost,
  url: string,
  ref: string
): LocatedRequest | undefined {
  const input = repoInput(url);
  const given = ref.trim() || input?.ref;
  if (input?.repo.host !== host || (given !== undefined && !isRef(given))) {
    return undefined;
  }
  return {
    kind: 'git',
    repo: `https://${input.repo.host}/${input.repo.path}`,
    ...(given !== undefined && { ref: given }),
  };
}
