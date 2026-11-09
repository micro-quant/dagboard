import { Alert, List, Stack, Text } from '@mantine/core';
import type { SourceUpdateReview } from '@microquant/contracts/sources';
import { t } from '@microquant/model/core/i18n/locale';

/**
 * The source's dagboards whose nodes the update would put out of sync with their Logic Bricks, by
 * the metadata the source keeps, each with those bricks, by their module paths.
 */
export function OutOfSync({ review }: { review: SourceUpdateReview }) {
  const dagboards = review.outOfSync ?? [];
  if (dagboards.length === 0) return null;
  return (
    <Alert
      color="yellow"
      title={t(
        '{count, plural, one {It would put a dagboard out of sync} other {It would put # dagboards out of sync}}',
        { count: dagboards.length }
      )}
      data-testid="update-out-of-sync"
    >
      <Stack gap={4}>
        <Text size="sm">
          {t(
            'It removes Logic Bricks they use, or changes their inputs or outputs. After the update, their nodes say what to fix.'
          )}
        </Text>
        <List size="sm">
          {dagboards.map(({ id, bricks }) => (
            <List.Item key={id}>
              {id}:{' '}
              {bricks
                .map((brick) => brick.replace(/^_private\//, ''))
                .join(', ')}
            </List.Item>
          ))}
        </List>
      </Stack>
    </Alert>
  );
}
