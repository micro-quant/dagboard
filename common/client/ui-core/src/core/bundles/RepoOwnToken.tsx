// A repo's own token, in place of its host's, where the app reads, pushes or syncs a repo: a git
// source's row, and Storage's repo that the workspace is kept in. It says which token the repo's
// calls send, its own or the host's, and offers a different token for this repo alone, as a
// fine-grained token that reaches one owner's repos, then Replace token, and Forget token, which
// falls back to the host's. The token is pasted, with no one-click sign-in, kept as the host's is
// (HostTokenField.tsx), and the field never shows it back.
import { useState } from 'react';
import { Group, Stack, Text } from '@mantine/core';
import type { TokenRepo } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';

import { CardButton } from '../user-settings/SettingsParts.tsx';
import { HostTokenField, useHostToken, useRepoToken } from './HostTokenField.tsx';
import { hostTokenInfo } from './share-repo.ts';

/** Which token a repo's calls send, as its row says it: its own, or the host's, where the window keeps either. */
export function usedTokenText(
  own: boolean,
  hostSet: boolean,
  host: TokenRepo['host']
): string | undefined {
  return own
    ? t('Uses a token of its own.')
    : hostSet
      ? t('Uses your {host} token.', { host: hostTokenInfo(host).label })
      : undefined;
}

/**
 * The repo's own token: which token it uses, and the offer of one of its own, `offer`, or once it
 * has one, Replace token and Forget token. `change` runs each, as the place's other actions, so the
 * place reads the repo again with the token it now uses. Nothing shows where the window keeps no
 * repo's own token.
 */
export function RepoOwnToken({
  repo,
  offer,
  reads = false,
  syncs = false,
  busy,
  change,
}: {
  repo: TokenRepo;
  /** What the offer says, such as "Use a different token for this source". */
  offer: string;
  /** Whether the repo's calls only read it, as a read-only source's do. */
  reads?: boolean;
  /** Whether the repo is the one the workspace is kept in, which syncs. */
  syncs?: boolean;
  busy: boolean;
  change: (call: () => Promise<unknown>) => Promise<void>;
}) {
  const own = useRepoToken(repo);
  const host = useHostToken(repo.host);
  const [offered, setOffered] = useState(false);
  const [pasted, setPasted] = useState('');
  if (!own.status) return null;
  const set = own.status.set;
  const used = usedTokenText(set, host.status?.set === true, repo.host);
  return (
    <Stack gap="xs" data-testid="repo-own-token">
      {used && (
        <Text size="xs" c="dimmed" data-testid="repo-token-used">
          {used}
        </Text>
      )}
      {!set && !offered ? (
        <Group gap="xs">
          <CardButton
            disabled={busy}
            onClick={() => setOffered(true)}
            data-testid="repo-token-offer"
          >
            {offer}
          </CardButton>
        </Group>
      ) : (
        <>
          <HostTokenField
            host={repo.host}
            status={own.status}
            token={pasted}
            busy={busy}
            onToken={setPasted}
            onRemember={(on) => void own.remember(on)}
            // Forgotten, the repo's calls send the host's token again
            onRemove={() =>
              void change(async () => {
                await own.forget();
                setOffered(false);
              })
            }
            reads={reads}
            syncs={syncs}
            own
          />
          <Group gap="xs">
            <CardButton
              variant="filled"
              loading={busy}
              disabled={pasted.trim() === ''}
              onClick={() =>
                void change(async () => {
                  await own.keep(pasted);
                  setPasted('');
                })
              }
              data-testid="repo-token-use"
            >
              {set ? t('Replace token') : t('Use token')}
            </CardButton>
            {!set && (
              <CardButton
                disabled={busy}
                onClick={() => {
                  setOffered(false);
                  setPasted('');
                }}
              >
                {t('Cancel')}
              </CardButton>
            )}
          </Group>
        </>
      )}
    </Stack>
  );
}
