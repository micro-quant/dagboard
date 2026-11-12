// The token a git source's row asks for in place, while the source waits for the user's token for
// its host: to push the saves made in it, as after a reload that forgot a token kept without
// Remember, or to read its private repo, or a new one in place of a token the host refused, as a
// wrong or expired one, or of one the host showed no such repo, as a token that may not see the repo
// yet. The window keeps the token as Share's push and Add a source do (HostTokenField.tsx): it goes
// to the host alone, and the field never shows it back. Where the source's repo has a token of its
// own, which its reads send in place of the host's, the field replaces or forgets that one.
import { useState } from 'react';
import { Group, Stack, Text } from '@mantine/core';
import type { TokenRepo } from '@microquant/api-core';
import type { SourceTokenAsk } from '@microquant/contracts/sources';
import { t } from '@microquant/model/core/i18n/locale';
import { useQueryClient } from '@tanstack/react-query';

import {
  HostTokenField,
  useHostToken,
  useRepoToken,
} from '../../bundles/HostTokenField.tsx';
import { CardButton } from '../../user-settings/SettingsParts.tsx';
import { WORKSPACE_SOURCES_KEY } from '../workspace-sources.ts';
import { tokenText } from './source-row.ts';

/**
 * The host's token field and Add token, or Replace token where the window keeps one, which keeps the
 * token pasted and lists the sources again, so that the source is read, or its saves pushed, with
 * it, and Remove token, which forgets it and lists the sources again too. Connect, where the app
 * offers it, does the same once the window keeps the sign-in's token. `change` runs each, as the
 * row's other actions.
 *
 * A token the host refused, or showed no such repo, is said as an alert, with what to do next, and
 * again after each new token the host refuses or shows no such repo too. The field keeps what was
 * pasted, so the button keeps the focus. With `own`, the source's repo, whose own token the window
 * keeps, the field replaces that one, and Forget token falls back to the host's.
 */
export function SourceToken({
  ask,
  own,
  busy,
  change,
}: {
  ask: SourceTokenAsk;
  own?: TokenRepo;
  busy: boolean;
  change: (call: () => Promise<unknown>) => Promise<void>;
}) {
  const hostToken = useHostToken(ask.host);
  const repoToken = useRepoToken(own);
  const ownKept = own !== undefined && repoToken.status?.set === true;
  const token = ownKept
    ? { ...repoToken, remove: repoToken.forget }
    : hostToken;
  const queryClient = useQueryClient();
  const [pasted, setPasted] = useState('');
  // The tokens given here, whose count keys the refusal, so that it's said again once the sources
  // are listed again after a new token the host refused too
  const [given, setGiven] = useState(0);
  if (token.status === undefined) return null;
  // A token the window gave that didn't do, which a new one replaces
  const replaces = ask.refused === true || ask.unseen === true;
  return (
    <Stack gap="xs" data-testid="source-token">
      {replaces && (
        <Text
          key={given}
          size="xs"
          c="red"
          role="alert"
          data-testid="source-token-refused"
        >
          {tokenText(ask, ownKept)}
        </Text>
      )}
      <HostTokenField
        host={ask.host}
        status={token.status}
        token={pasted}
        busy={busy}
        onToken={setPasted}
        onRemember={(on) => void token.remember(on)}
        // Removed, the token goes from the source's reads, which the list then says
        onRemove={() => void change(() => token.remove())}
        reads={ask.to === 'read'}
        own={ownKept}
        // The window handed the backend the sign-in's token as it kept it
        onConnected={() => void change(async () => {})}
      />
      <Group gap="xs">
        <CardButton
          variant="filled"
          loading={busy}
          disabled={pasted.trim() === ''}
          onClick={() =>
            void change(async () => {
              await token.keep(pasted);
              // What the source says with the new token, before the refusal is said again
              await queryClient.refetchQueries({
                queryKey: WORKSPACE_SOURCES_KEY,
              });
              setGiven((count) => count + 1);
            })
          }
          data-testid="source-token-use"
        >
          {replaces || token.status.set
            ? t('Replace token')
            : t('Add token')}
        </CardButton>
      </Group>
    </Stack>
  );
}
