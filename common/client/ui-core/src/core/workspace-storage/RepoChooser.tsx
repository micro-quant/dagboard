// The repo on a git host that the workspace is kept in too, chosen in place under "Where
// it's kept": the repo by its path, such as ada/dagboards, or its URL, the branch, or else the
// repo's default one, and the user's own token for the host, which the window keeps as Share via
// git's push does (HostTokenField.tsx) and hands the monoserver for the syncs, or the token of a
// one-click sign-in to the host, where the app offers one. A repo whose token the host
// refused, or that this browser has no token for, takes a new one in place too. Others reach a
// repo, so a workspace whose library is still unnamed names it there first (LibraryNameField.tsx).
//
// A repo on a git server the user names by its URL is chosen by the repo's URL: `https://`
// on any host, or a server on this device, at `http://localhost`, `127.0.0.1` or `[::1]`. Its
// token is the server's own, which may be left out where the server asks for none.
import { useState } from 'react';
import { Group, Stack, Text, TextInput } from '@mantine/core';
import type { GitHost, RepoHost } from '@microquant/api-core';
import { gitServer, type GitServer } from '@microquant/contracts/storage';
import { t } from '@microquant/model/core/i18n/locale';
import { useQueryClient } from '@tanstack/react-query';

import { useBackend } from '../backend/BackendProvider.tsx';
import {
  HostTokenField,
  tokenStatusKey,
  useHostToken,
  useRepoToken,
} from '../bundles/HostTokenField.tsx';
import { RepoOwnToken } from '../bundles/RepoOwnToken.tsx';
import { hostTokenInfo } from '../bundles/share-repo.ts';
import { withoutQuery } from '../bundles/sources/sources.ts';
import { CardButton } from '../user-settings/SettingsParts.tsx';
import { LibraryNameField, useAskedLibrary } from './LibraryNameField.tsx';
import type { FolderAction } from './workspace-storage.ts';

/** The host's name, as a sentence says it: GitHub, or a git server's host, such as localhost:3000. */
export const hostName = (host: RepoHost) => hostTokenInfo(host).label;

/** Where a git server by its URL is: on any host, at an `https://` URL, or on this device. */
export type ServerKind = 'url' | 'local';

// The hosts of a server on this device, as URL writes them
const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];

/** A kind of git server by its URL, as Storage's and Add a source's dropdowns name it. */
export const serverLabel = (kind: ServerKind) =>
  kind === 'local' ? t('Git server on this device') : t('Git server by URL');

/** Whether a git server is on this device, or anywhere else. */
export const serverKind = (server: GitServer): ServerKind =>
  LOOPBACK.includes(new URL(server).hostname) ? 'local' : 'url';

/** Whether the host is a git server by its URL, rather than GitHub or GitLab. */
export const isServer = (host: RepoHost): host is GitServer =>
  host !== 'github.com' && host !== 'gitlab.com';

// A repo's path on a git server: its URL's path, of names git and the servers allow
const SERVER_PATH = /^[\w.~-]+(\/[\w.~-]+)*$/;

/**
 * The git server and the repo's path there that a repo's URL names, such as
 * https://git.example.com/ada/dagboards.git, or undefined for a URL that isn't one of `kind`: an
 * `https://` URL for `url`, and one on this device for `local`.
 */
export function serverRepo(
  kind: ServerKind,
  typed: string
): { host: GitServer; path: string } | undefined {
  const host = gitServer(typed);
  if (host === undefined) return undefined;
  const url = new URL(typed.trim());
  if (kind === 'url' ? url.protocol !== 'https:' : serverKind(host) !== 'local') {
    return undefined;
  }
  const path = url.pathname.replace(/^\/+|\/+$/g, '');
  return SERVER_PATH.test(path) &&
    !path.split('/').some((part) => part === '.' || part === '..')
    ? { host, path }
    : undefined;
}

/**
 * A repo's path from what the user typed: its path, or its URL on the host, without `.git` and
 * without a query or fragment, such as GitHub's `?tab=readme-ov-file`.
 */
export function repoPath(host: GitHost, typed: string): string {
  return withoutQuery(typed.trim())
    .replace(/^https?:\/\//, '')
    .replace(new RegExp(`^(www\\.)?${host.replace('.', '\\.')}/`), '')
    .replace(/\.git$/, '')
    .replace(/^\/+|\/+$/g, '');
}

// A repo's owner and name, or a GitLab project's groups, which may hold groups, and name
const REPO_PATH = /^[\w.-]+\/[\w.-]+$/;
const PROJECT_PATH = /^[\w.-]+(\/[\w.-]+)+$/;
const isRepoPath = (host: GitHost, path: string) =>
  (host === 'gitlab.com' ? PROJECT_PATH : REPO_PATH).test(path);

export function RepoChooser({
  host,
  action: { run, working },
  onChosen,
  onCancel,
}: {
  host: GitHost;
  /** The folder actions of the card, whose message says why keeping it there failed. */
  action: FolderAction;
  onChosen: () => void;
  onCancel: () => void;
}) {
  const named = hostName(host);
  const token = useHostToken(host);
  const [repo, setRepo] = useState('');
  const [branch, setBranch] = useState('');
  const [pasted, setPasted] = useState('');
  const path = repoPath(host, repo);
  const example = host === 'gitlab.com' ? t('group/name') : t('owner/name');
  // The name the app suggests for a new repo, as it names a new folder in a drive
  const suggested =
    host === 'gitlab.com'
      ? t('group/dagboard.workspace')
      : t('owner/dagboard.workspace');
  const repoError =
    repo.trim() !== '' && !isRepoPath(host, path)
      ? t("That's not a {host} repo. Type it as {example}, or paste its URL.", {
          host: named,
          example,
        })
      : undefined;
  // Others reach the repo, so a library still unnamed is named first
  const library = useAskedLibrary(path);
  const ready =
    isRepoPath(host, path) &&
    (token.status?.set === true || pasted.trim() !== '') &&
    library.error === undefined;

  // The token pasted reaches the monoserver before the repo is named to it
  const keep = () =>
    void run(async (port) => {
      await token.keep(pasted);
      setPasted('');
      return port.useRepo!({
        host,
        path,
        ...(branch.trim() !== '' && { branch: branch.trim() }),
        ...(library.library !== undefined && { library: library.library }),
      });
    }).then((ok) => ok && onChosen());

  return (
    <Stack gap="xs" data-testid="repo-chooser">
      <Text size="sm" fw={500}>
        {t('Keep in a {host} repo', { host: named })}
      </Text>
      <Text size="xs" c="dimmed">
        {t(
          'An empty repo gets the workspace as files, and one that has a workspace opens as it is. Changes are committed as you work, and commits made elsewhere come in.'
        )}
      </Text>
      <TextInput
        size="xs"
        label={t('Repo')}
        placeholder={suggested}
        value={repo}
        required
        error={repoError}
        disabled={working}
        data-testid="repo-path"
        onChange={(event) => setRepo(event.currentTarget.value)}
      />
      <TextInput
        size="xs"
        label={t('Branch')}
        placeholder={t('Default branch')}
        value={branch}
        disabled={working}
        data-testid="repo-branch"
        onChange={(event) => setBranch(event.currentTarget.value)}
      />
      <LibraryNameField library={library} disabled={working} />
      {token.status && (
        <HostTokenField
          host={host}
          status={token.status}
          token={pasted}
          busy={working}
          onToken={setPasted}
          onRemember={(on) => void token.remember(on)}
          onRemove={() => void token.remove()}
          syncs
        />
      )}
      <Group gap="xs">
        <CardButton
          variant="filled"
          loading={working}
          disabled={!ready}
          onClick={keep}
        >
          {t('Use this repo')}
        </CardButton>
        <CardButton disabled={working} onClick={onCancel}>
          {t('Cancel')}
        </CardButton>
      </Group>
    </Stack>
  );
}

/**
 * A repo on a git server by its URL, chosen in place as RepoChooser chooses one on a git
 * host: the repo's URL, the branch, and the server's own token, which the user may leave out.
 */
export function ServerRepoChooser({
  kind,
  action: { run, working },
  onChosen,
  onCancel,
}: {
  kind: ServerKind;
  action: FolderAction;
  onChosen: () => void;
  onCancel: () => void;
}) {
  const { hostTokens } = useBackend();
  const queryClient = useQueryClient();
  const [url, setUrl] = useState('');
  const [branch, setBranch] = useState('');
  const [pasted, setPasted] = useState('');
  const repo = serverRepo(kind, url);
  // Others may reach a server, so a library still unnamed is named first
  const library = useAskedLibrary(repo?.path ?? '');

  // The token pasted reaches the monoserver before the repo is named to it
  const keep = (host: GitServer, path: string) =>
    void run(async (port) => {
      if (pasted.trim() !== '') {
        queryClient.setQueryData(
          tokenStatusKey(host),
          await hostTokens!.set(host, { token: pasted })
        );
      }
      setPasted('');
      return port.useRepo!({
        host,
        path,
        ...(branch.trim() !== '' && { branch: branch.trim() }),
        ...(library.library !== undefined && { library: library.library }),
      });
    }).then((ok) => ok && onChosen());

  return (
    <Stack gap="xs" data-testid="repo-chooser">
      <Text size="sm" fw={500}>
        {kind === 'local'
          ? t('Keep in a repo on a git server on this device')
          : t('Keep in a repo on a git server')}
      </Text>
      <Text size="xs" c="dimmed">
        {t(
          "The server must speak git over HTTP, as Gitea, Forgejo and git http-backend do, and allow this app's origin (CORS). An empty repo gets the workspace as files, and one that has a workspace opens as it is."
        )}
      </Text>
      <TextInput
        size="xs"
        label={t('Repo URL')}
        description={
          kind === 'local'
            ? t('On this device, at localhost or 127.0.0.1.')
            : t('An https URL.')
        }
        placeholder={
          kind === 'local'
            ? 'http://localhost:3000/ada/dagboard.workspace.git'
            : 'https://git.example.com/ada/dagboard.workspace.git'
        }
        value={url}
        required
        error={
          url.trim() !== '' && !repo
            ? kind === 'local'
              ? t("That's not a repo URL on this device.")
              : t("That's not a repo's https URL.")
            : undefined
        }
        disabled={working}
        data-testid="repo-url"
        onChange={(event) => setUrl(event.currentTarget.value)}
      />
      <TextInput
        size="xs"
        label={t('Branch')}
        placeholder={t('Default branch')}
        value={branch}
        disabled={working}
        data-testid="repo-branch"
        onChange={(event) => setBranch(event.currentTarget.value)}
      />
      <LibraryNameField library={library} disabled={working} />
      {repo && (
        <ServerToken
          host={repo.host}
          token={pasted}
          busy={working}
          onToken={setPasted}
        />
      )}
      <Group gap="xs">
        <CardButton
          variant="filled"
          loading={working}
          disabled={repo === undefined || library.error !== undefined}
          onClick={() => repo && keep(repo.host, repo.path)}
        >
          {t('Use this repo')}
        </CardButton>
        <CardButton disabled={working} onClick={onCancel}>
          {t('Cancel')}
        </CardButton>
      </Group>
    </Stack>
  );
}

// The server's token field, for the server the URL names so far
function ServerToken({
  host,
  token: pasted,
  busy,
  onToken,
}: {
  host: GitServer;
  token: string;
  busy: boolean;
  onToken: (token: string) => void;
}) {
  const token = useHostToken(host);
  return token.status ? (
    <HostTokenField
      host={host}
      status={token.status}
      token={pasted}
      busy={busy}
      onToken={onToken}
      onRemember={(on) => void token.remember(on)}
      onRemove={() => void token.remove()}
      syncs
    />
  ) : null;
}

/**
 * A new token for the host of the repo the workspace is kept in, where this browser has none, or
 * the host refused it, or for the repo's own, where the window keeps one, which its syncs send in
 * place of the host's: the window hands it to the monoserver, whose folder syncs at once.
 */
export function RepoTokenPrompt({
  host,
  path,
  action: { run, working },
  onGiven,
}: {
  host: RepoHost;
  /** The repo's path on the host, whose own token, where the window keeps one, the prompt replaces. */
  path?: string;
  action: FolderAction;
  /** Hears that the token was given, and the status read again. */
  onGiven?: () => void;
}) {
  const hostToken = useHostToken(host);
  const repoToken = useRepoToken(
    path === undefined ? undefined : { host, path }
  );
  const own = repoToken.status?.set === true;
  const token = own ? { ...repoToken, remove: repoToken.forget } : hostToken;
  const [pasted, setPasted] = useState('');
  const give = () =>
    void run(async (port) => {
      await token.keep(pasted);
      setPasted('');
      return port.status();
    }).then((ok) => ok && onGiven?.());
  // The window handed the monoserver the sign-in's token as it kept it
  const connected = () =>
    void run((port) => port.status()).then((ok) => ok && onGiven?.());

  return (
    <Stack gap="xs" data-testid="repo-token">
      {token.status && (
        <HostTokenField
          host={host}
          status={token.status}
          token={pasted}
          busy={working}
          onToken={setPasted}
          onRemember={(on) => void token.remember(on)}
          onRemove={() => void token.remove()}
          onConnected={connected}
          syncs
          own={own}
        />
      )}
      <Group gap="xs">
        <CardButton
          variant="filled"
          loading={working}
          disabled={pasted.trim() === ''}
          onClick={give}
        >
          {t('Use token')}
        </CardButton>
      </Group>
    </Stack>
  );
}

/**
 * The token of the repo the workspace is kept in: which one its syncs send, its own or the
 * host's, and one of its own for this repo alone, which the monoserver's folder syncs with at once.
 * While the prompt asks for a new token, it replaces the repo's own, so this offers none then.
 */
export function RepoOwnSyncToken({
  repo,
  prompted,
  action: { run, working },
}: {
  repo: { host: RepoHost; path: string };
  /** Whether RepoTokenPrompt asks for a new token. */
  prompted: boolean;
  action: FolderAction;
}) {
  // The repo alone, whichever branch the workspace is kept in
  const { host, path } = repo;
  const own = useRepoToken({ host, path });
  if (prompted && own.status?.set) return null;
  return (
    <RepoOwnToken
      repo={{ host, path }}
      offer={t('Use a different token for this repo')}
      syncs
      busy={working}
      change={async (call) => {
        await run(async (port) => {
          await call();
          return port.status();
        });
      }}
    />
  );
}
