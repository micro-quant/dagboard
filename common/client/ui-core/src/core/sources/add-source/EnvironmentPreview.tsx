// Add a source's preview step, where the source's environment differs from the workspace's: how
// it differs, the update the backend proposes, and adding the source as it is.
import { Alert, Button, Group, ScrollArea, Stack, Text } from '@mantine/core';
import type { SourcePreview } from '@microquant/contracts/sources';
import { t } from '@microquant/model/core/i18n/locale';

import { differenceLines } from './difference-lines.ts';

/**
 * Where a source's environment differs from the workspace's, as its preview found it, with the
 * update the backend proposes, and adding it as it is.
 */
export function EnvironmentPreview({
  preview,
  adding,
  back,
  confirm,
}: {
  preview: SourcePreview;
  adding: boolean;
  back: () => void;
  confirm: (update: boolean) => void;
}) {
  const { update } = preview;
  return (
    <Stack gap="xs" data-testid="source-preview">
      <Alert
        color="yellow"
        title={t("Its environment differs from the workspace's")}
      >
        <ScrollArea.Autosize mah={240} type="auto">
          <Stack gap={4}>
            {differenceLines(preview.differences).map((line) => (
              <Text size="sm" key={line} data-testid="source-difference">
                {line}
              </Text>
            ))}
          </Stack>
        </ScrollArea.Autosize>
      </Alert>
      {update !== undefined && (
        <Text size="xs" data-testid="source-update-text">
          {t(
            'Updating the workspace to {release} checks each of your dagboards on it first, and moves the workspace only once you confirm.',
            { release: update }
          )}
        </Text>
      )}
      <Text size="xs" c="dimmed" data-testid="source-anyway-text">
        {t(
          'Added as it is, its Logic Bricks may fail, or give other results than where it was made.'
        )}
      </Text>
      <Group justify="flex-end">
        <Button
          variant="default"
          onClick={back}
          disabled={adding}
          data-testid="source-preview-back"
        >
          {t('Back')}
        </Button>
        <Button
          variant={update === undefined ? 'filled' : 'default'}
          color={update === undefined ? 'yellow' : undefined}
          onClick={() => confirm(false)}
          loading={adding}
          data-testid="source-add-anyway"
        >
          {t('Add anyway')}
        </Button>
        {update !== undefined && (
          <Button
            onClick={() => confirm(true)}
            loading={adding}
            data-testid="source-add-update"
          >
            {t('Add and update to {release}', { release: update })}
          </Button>
        )}
      </Group>
    </Stack>
  );
}
