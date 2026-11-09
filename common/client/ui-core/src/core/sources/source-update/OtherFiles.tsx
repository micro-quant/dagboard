import { Stack, Text } from '@mantine/core';
import type { SourceUpdateReview } from '@microquant/contracts/sources';
import { t } from '@microquant/model/core/i18n/locale';

import { fileKind } from './files.ts';

/** The files the dialog doesn't list that the update changes, and the data files it leaves out. */
export function OtherFiles({
  review,
}: {
  review: Pick<SourceUpdateReview, 'files' | 'skipped'>;
}) {
  const others = review.files.filter(({ path }) => !fileKind(path));
  const data = others.filter(({ path }) => path.startsWith('data/'));
  const rest = others.filter(({ path }) => !path.startsWith('data/'));
  if (data.length + rest.length + review.skipped.length === 0) return null;
  return (
    <Stack gap={4} data-testid="update-other-files">
      {data.length > 0 && (
        <Text size="sm">
          {t('It also changes the data files {files}.', {
            files: data.map(({ path }) => path).join(', '),
          })}
        </Text>
      )}
      {rest.length > 0 && (
        <Text size="sm">
          {t(
            'It also changes {files}, {count, plural, one {which says} other {which say}} what the source holds.',
            {
              files: rest.map(({ path }) => path).join(', '),
              count: rest.length,
            }
          )}
        </Text>
      )}
      {review.skipped.length > 0 && (
        <Text size="sm">
          {t(
            'It leaves out the data files {files}, which are over the size limit for a source.',
            { files: review.skipped.join(', ') }
          )}
        </Text>
      )}
    </Stack>
  );
}
