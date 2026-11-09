import type { ReactNode } from 'react';
import {
  Button,
  Group,
  Stack,
  Text,
  TextInput,
  VisuallyHidden,
} from '@mantine/core';
import type { HostedRepo } from '@microquant/contracts/bundles';
import { t } from '@microquant/model/core/i18n/locale';

import { useBusyFocus } from '../../hooks/useBusyFocus.ts';
import { HostTokenField } from '../HostTokenField.tsx';
import { pushSummary } from '../share-repo.ts';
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
    <PushParts busy={busy}>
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
        required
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
      {/* How the push went, for screen readers: a status region there before the push, since one
          that appears with its text isn't reliably said */}
      <VisuallyHidden role="status" data-testid="push-status">
        {pushed ? pushSummary(pushed) : ''}
      </VisuallyHidden>
      {pushed && (
        <Pushed
          repo={repo}
          push={pushed}
          busy={busy}
          onTop={() => void push(true)}
        />
      )}
      {failed && (
        <Text size="sm" c="red" role="alert" data-testid="push-failed">
          {failed}
        </Text>
      )}
    </PushParts>
  );
}

/**
 * The step's parts. While it pushes, their buttons are disabled, which takes the focus from the one
 * pressed in Chrome, so it takes it back once the push is done, as the step stays to say how it went.
 */
function PushParts({ busy, children }: { busy: boolean; children: ReactNode }) {
  const ref = useBusyFocus<HTMLDivElement>(busy);
  return (
    <Stack ref={ref} gap="xs">
      {children}
    </Stack>
  );
}
