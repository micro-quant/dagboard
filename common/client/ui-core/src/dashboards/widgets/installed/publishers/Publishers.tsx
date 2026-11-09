// The publishers packages may come from, for a backend that keeps them: npm scopes, such as
// `@acme`, and npm users, such as `acme-bot`, none until the user allows one, and Remove, which
// keeps the packages installed. A backend whose publishers the user can't change lists them with
// no Allow or Remove, in the edition's words. A change that's made takes away the button that had
// the focus, or disables it, so the focus goes to where the user carries on, rather than to the page.
import { useRef } from 'react';
import {
  Button,
  Group,
  Input,
  Paper,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import type { AllowedPublisher } from '@microquant/api-core';
import { formatDate, t } from '@microquant/model/core/i18n/locale';

import { useBackend } from '../../../../core/backend/BackendProvider.tsx';
import { useBusyFocus } from '../../../../core/hooks/useBusyFocus.ts';
import { isSubmitEnter } from '../../../../core/utils/keyboard.ts';
import {
  placesAfterGoing,
  refocusIfLost,
  useFocusChecks,
} from '../../../../core/utils/menu-focus.ts';
import { useWidgetSources } from '../useWidgetSources.ts';
import { usePublishersEditor } from './usePublishersEditor.ts';

/**
 * The publishers packages may come from: npm scopes, such as `@acme`, and npm users, such as
 * `acme-bot`, none until the user allows one, and Remove, which keeps the packages installed.
 */
export function Publishers() {
  const { widgets } = useBackend();
  const { words } = useWidgetSources();
  const { add: canAllow, remove: canRemove } = widgets!.publishers!;
  const {
    publishers,
    isPending,
    error,
    publisher,
    setPublisher,
    allowing,
    removing,
    failed,
    submit,
    remove,
  } = usePublishersEditor();
  // Where Allow or Remove fails, the button pressed takes back the focus
  const busyRef = useBusyFocus<HTMLDivElement>(allowing || removing);
  const keepFocus = useFocusChecks();
  const publisherRef = useRef<HTMLInputElement>(null);
  const noneRef = useRef<HTMLParagraphElement>(null);

  // Once allowed, the field empties and Allow is disabled, so the field has the focus for the next
  const allowTyped = async () => {
    if (await submit()) {
      keepFocus(() => refocusIfLost(() => [publisherRef.current]));
    }
  };
  // Once removed, its row goes with its Remove: the next row's Remove has the focus, else the one
  // before, else None yet
  const removeOne = async (name: string, button: HTMLElement) => {
    const places = placesAfterGoing(button, REMOVE);
    if ((await remove(name)) && places) {
      keepFocus(() => refocusIfLost(() => [...places(), noneRef.current]));
    }
  };

  return (
    <Input.Wrapper
      ref={busyRef}
      label={t('Publishers')}
      description={
        canAllow
          ? t(
              'The npm scopes, such as @acme, and npm users, such as acme-bot, that packages may come from. Removing one keeps its packages.'
            )
          : words.publishersHelp
      }
    >
      {!isPending && error === null && publishers.length === 0 && (
        <Text
          ref={noneRef}
          size="sm"
          mt={4}
          tabIndex={-1}
          data-testid="no-publishers"
        >
          {t('None yet.')}
        </Text>
      )}
      <Stack gap="xs" mt={4}>
        {publishers.map((entry) => (
          <PublisherRow
            key={entry.publisher}
            entry={entry}
            removable={!!canRemove}
            removing={removing}
            onRemove={(button) => void removeOne(entry.publisher, button)}
          />
        ))}
      </Stack>
      {canAllow && (
        <Group gap="xs" mt="xs" wrap="nowrap">
          <TextInput
            ref={publisherRef}
            size="xs"
            style={{ flex: 1 }}
            aria-label={t('Publisher')}
            // eslint-disable-next-line i18n/no-literal-text -- an npm scope, as typed
            placeholder="@acme"
            value={publisher}
            data-testid="publisher"
            onChange={(event) => setPublisher(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (isSubmitEnter(event) && publisher.trim() !== '')
                void allowTyped();
            }}
          />
          <Button
            variant="default"
            size="xs"
            fw={400}
            loading={allowing}
            disabled={publisher.trim() === ''}
            data-testid="allow-publisher"
            onClick={() => void allowTyped()}
          >
            {t('Allow')}
          </Button>
        </Group>
      )}
      {error !== null && (
        <Text size="xs" c="red" mt={4} data-testid="publishers-failed">
          {t("Couldn't list the publishers.")}
        </Text>
      )}
      {failed !== undefined && (
        <Text size="xs" c="red" mt={4} data-testid="publisher-failed">
          {t("Couldn't change the publishers: {error}", { error: failed })}
        </Text>
      )}
    </Input.Wrapper>
  );
}

/** The publishers' Remove buttons, among which the focus moves as one goes. */
const REMOVE = '[data-testid="remove-publisher"]';

/** What the user reads of a publisher: an npm scope or an npm user. */
const publisherKind = ({ publisher }: AllowedPublisher) =>
  publisher.startsWith('@') ? 'scope' : 'user';

/**
 * A publisher: its name, whether it's a scope or a user with when it was allowed, and Remove, named
 * for the publisher, since a screen reader may list the buttons without their rows.
 */
function PublisherRow({
  entry,
  removable,
  removing,
  onRemove,
}: {
  entry: AllowedPublisher;
  removable: boolean;
  removing: boolean;
  onRemove: (button: HTMLElement) => void;
}) {
  return (
    <Paper withBorder p="xs" data-testid="allowed-publisher">
      <Group justify="space-between" wrap="nowrap">
        <Stack gap={2}>
          <Text size="sm" fw={500}>
            {entry.publisher}
          </Text>
          <Text size="xs" c="dimmed">
            {t(
              '{kind, select, scope {npm scope} other {npm user}}, allowed on {date}',
              {
                kind: publisherKind(entry),
                date: formatDate(new Date(entry.added)),
              }
            )}
          </Text>
        </Stack>
        {removable && (
          <Button
            variant="subtle"
            color="red"
            size="xs"
            loading={removing}
            aria-label={t('Remove {name}', { name: entry.publisher })}
            data-testid="remove-publisher"
            onClick={(event) => onRemove(event.currentTarget)}
          >
            {t('Remove')}
          </Button>
        )}
      </Group>
    </Paper>
  );
}
