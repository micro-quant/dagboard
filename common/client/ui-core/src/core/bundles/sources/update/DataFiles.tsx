// The data files an update writes, and those it keeps since the user changed them too.
import { Stack, Text } from '@mantine/core';
import type { UpdatedFile } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';

/** The data files the update writes, and those it keeps since the user changed them too. */
export function DataFiles({ files }: { files: UpdatedFile[] }) {
  const taken = files.filter(({ kept }) => !kept).map(({ id }) => id);
  const kept = files.filter(({ kept }) => kept).map(({ id }) => id);
  return (
    <Stack gap={4} data-testid="update-data">
      {taken.length > 0 && (
        <Text size="sm">
          {t('It also updates the data files {files}.', {
            files: taken.join(', '),
          })}
        </Text>
      )}
      {kept.length > 0 && (
        <Text size="sm">
          {t('Your workspace keeps its own {files}, which you changed too.', {
            files: kept.join(', '),
          })}
        </Text>
      )}
    </Stack>
  );
}
