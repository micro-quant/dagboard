// Add a source's form: the source's title, suggested from the place's choice, its name where it
// isn't published, what access it opens with, and adding it.
import { Button, Group, Stack, Text, TextInput } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';

import { suggestedTitle, type LocatedRequest } from '../source-places.ts';

export function SourceDetails({
  request,
  published,
  title,
  onTitle,
  name,
  onName,
  nameError,
  adding,
  onAdd,
}: {
  request: LocatedRequest | undefined;
  published: boolean;
  title: string;
  onTitle: (title: string) => void;
  name: string;
  onName: (name: string) => void;
  nameError: string | undefined;
  adding: boolean;
  onAdd: () => void;
}) {
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onAdd();
      }}
    >
      <Stack gap="xs">
        <TextInput
          label={t('Title')}
          description={t('What the app calls it.')}
          placeholder={(request && suggestedTitle(request)) ?? ''}
          value={title}
          onChange={(event) => onTitle(event.currentTarget.value)}
          data-testid="source-title"
        />
        {!published && (
          <TextInput
            label={t('Name')}
            description={t(
              "Starts its bricks' names, as in rates/fx.convert. Leave empty to use its library's name."
            )}
            value={name}
            onChange={(event) => onName(event.currentTarget.value)}
            error={nameError}
            spellCheck={false}
            autoComplete="off"
            data-testid="source-name"
          />
        )}
        <Text size="xs" c="dimmed" data-testid="source-access-text">
          {t(
            'It opens read-write where you can change it, and read-only otherwise. A repo is read-write at a branch your token may push to.'
          )}
        </Text>
        <Group justify="flex-end">
          <Button
            type="submit"
            loading={adding}
            disabled={!request || nameError !== undefined}
            data-testid="source-add"
          >
            {t('Add source')}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
