import { Button, Group, Stack, Text, TextInput } from '@mantine/core';
import type { HostedRepo } from '@microquant/contracts/bundles';
import { t } from '@microquant/model/core/i18n/locale';

import { HostTokenField } from '../HostTokenField.tsx';
import { Pushed } from './Pushed.tsx';
import { usePush } from './usePush.ts';

/**
 * The app's own commit and push, once the URL names a repo: the user's token for its host,
 * the commit's message, and how the push went.
 */
export function PushStep({ repo }: { repo?: HostedRepo }) {
  if (!repo) {
    return (
      <Text size="xs" c="dimmed">
        {t("Add the repo's URL first.")}
      </Text>
    );
  }
  // Starts again for another repo
  return <Pusher key={`${repo.host}/${repo.path}`} repo={repo} />;
}

/**
 * The token field, the commit's message and Commit and push, which keeps the token pasted first.
 * A push refused because the branch moved offers to push on top of it.
 */
function Pusher({ repo }: { repo: HostedRepo }) {
  const {
    status,
    token,
    setToken,
    message,
    setMessage,
    busy,
    pushed,
    failed,
    push,
    remember,
    remove,
  } = usePush(repo);

  if (!status) return null;

  return (
    <Stack gap="xs">
      <HostTokenField
        host={repo.host}
        status={status}
        token={token}
        busy={busy}
        onToken={setToken}
        onRemember={(on) => void remember(on)}
        onRemove={() => void remove()}
      />
      <TextInput
        label={t('Commit message')}
        value={message}
        disabled={busy}
        data-testid="push-message"
        onChange={(event) => setMessage(event.currentTarget.value)}
      />
      <Group>
        <Button
          size="xs"
          loading={busy}
          disabled={
            (!status.set && token.trim() === '') || message.trim() === ''
          }
          onClick={() => void push(false)}
        >
          {t('Commit and push')}
        </Button>
      </Group>
      {pushed && (
        <Pushed
          repo={repo}
          push={pushed}
          busy={busy}
          onTop={() => void push(true)}
        />
      )}
      {failed && (
        <Text size="sm" c="red" data-testid="push-failed">
          {failed}
        </Text>
      )}
    </Stack>
  );
}
