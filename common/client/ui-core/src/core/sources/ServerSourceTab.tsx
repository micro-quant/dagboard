// Add a source's repo on a git server by its URL: the repo's URL, an `https://` one on any
// host, or one on this device, as Storage's server repo takes it (RepoChooser.tsx), the branch, tag
// or commit to read, or its default branch, and the server's own token, which the user may leave
// out where the server asks for none. The window keeps a token pasted just before the source is
// added, by the server's origin, as it keeps a git host's (HostTokenField.tsx).
import { useState } from 'react';
import { Stack, TextInput } from '@mantine/core';
import { isRef } from '@microquant/contracts/bundles';
import type { GitServer } from '@microquant/contracts/storage';
import { t } from '@microquant/model/core/i18n/locale';
import { useQueryClient } from '@tanstack/react-query';

import { useBackend } from '../backend/BackendProvider.tsx';
import {
  HostTokenField,
  tokenStatusKey,
  useHostToken,
} from '../bundles/HostTokenField.tsx';
import {
  serverRepo,
  type ServerKind,
} from '../workspace-storage/RepoChooser.tsx';
import type { LocatedRequest, SourcePlaceProps } from './source-places.ts';

export function ServerSourceTab({
  server,
  onRequest,
}: SourcePlaceProps & { server: ServerKind }) {
  const { hostTokens } = useBackend();
  const queryClient = useQueryClient();
  const [url, setUrl] = useState('');
  const [ref, setRef] = useState('');
  const [pasted, setPasted] = useState('');
  const repo = serverRepo(server, url);
  const refError =
    ref.trim() !== '' && !isRef(ref.trim())
      ? t("That's not a branch, tag or commit name.")
      : undefined;

  const change = (nextUrl: string, nextRef: string, token = pasted) => {
    setUrl(nextUrl);
    setRef(nextRef);
    setPasted(token);
    const named = serverRepo(server, nextUrl);
    const given = nextRef.trim();
    const request: LocatedRequest | undefined =
      named === undefined || (given !== '' && !isRef(given))
        ? undefined
        : {
            kind: 'git',
            repo: `${named.host}/${named.path}`,
            ...(given !== '' && { ref: given }),
          };
    onRequest(
      request,
      request === undefined || token.trim() === '' || !hostTokens
        ? undefined
        : () => keepToken(named!.host, token)
    );
  };
  // The window hands the token to the backend as it keeps it
  const keepToken = async (host: GitServer, token: string) => {
    queryClient.setQueryData(
      tokenStatusKey(host),
      await hostTokens!.set(host, { token })
    );
  };

  return (
    <Stack gap="xs">
      <TextInput
        label={t('Repo URL')}
        description={
          server === 'local'
            ? t('On this device, at localhost or 127.0.0.1.')
            : t('An https URL.')
        }
        placeholder={
          server === 'local'
            ? 'http://localhost:3000/you/dagboards.git'
            : 'https://git.example.com/you/dagboards.git'
        }
        value={url}
        required
        onChange={(event) => change(event.currentTarget.value, ref)}
        error={
          url.trim() !== '' && !repo
            ? server === 'local'
              ? t("That's not a repo URL on this device.")
              : t("That's not a repo's https URL.")
            : undefined
        }
        spellCheck={false}
        autoComplete="off"
        data-testid="source-repo"
      />
      <TextInput
        label={t('Branch, tag or commit')}
        description={t('Leave it empty for the default branch.')}
        value={ref}
        onChange={(event) => change(url, event.currentTarget.value)}
        error={refError}
        spellCheck={false}
        autoComplete="off"
        data-testid="source-ref"
      />
      {hostTokens && repo && (
        <ServerToken
          host={repo.host}
          token={pasted}
          onToken={(token) => change(url, ref, token)}
        />
      )}
    </Stack>
  );
}

// The server's token field, which says whether the window keeps one already
function ServerToken({
  host,
  token,
  onToken,
}: {
  host: GitServer;
  token: string;
  onToken: (token: string) => void;
}) {
  const kept = useHostToken(host);
  if (!kept.status) return null;
  return (
    <HostTokenField
      host={host}
      status={kept.status}
      token={token}
      busy={false}
      reads
      onToken={onToken}
      onRemember={(on) => void kept.remember(on)}
      onRemove={() => void kept.remove()}
    />
  );
}
