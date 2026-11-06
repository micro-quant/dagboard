import { t } from '@microquant/model/core/i18n/locale';
import { Alert, List, Stack, Text } from '@mantine/core';

import { breaks } from '../git-versions.ts';
import {
  apiText,
  plannedKey,
  type Planned,
  type VersionMove,
} from './move-plan.ts';

/** The API check of each brick the version changes, by the metadata the repo keeps. */
export function ApiCheck({
  planned,
  move,
  unkept,
}: {
  planned: Planned[];
  move: VersionMove;
  unkept: string[];
}) {
  if (planned.length + unkept.length === 0) return null;
  const flagged = planned.some(({ flagged: f }) => f);
  return (
    <Alert
      color={
        flagged
          ? 'red'
          : planned.some(({ change }) => change === undefined || breaks(change))
            ? 'yellow'
            : 'gray'
      }
      title={
        flagged
          ? t('{version} changes an API it may not', { version: move.name })
          : t('Inputs and outputs')
      }
      data-testid="version-api-check"
    >
      <Stack gap={4}>
        <List size="sm">
          {planned.map((brick) => (
            <List.Item key={plannedKey(brick)}>
              {apiText(brick, move)}
            </List.Item>
          ))}
        </List>
        {unkept.length > 0 && (
          <Text size="sm">
            {t("The repo keeps no inputs and outputs for {paths} at {version}, so they're checked once you trust it.", {
              paths: unkept.join(', '),
              version: move.name,
            })}
          </Text>
        )}
      </Stack>
    </Alert>
  );
}
