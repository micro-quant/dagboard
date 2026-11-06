import { t } from '@microquant/model/core/i18n/locale';
import { Alert, Code, ScrollArea, Stack, Text } from '@mantine/core';
import type { GitVersionReview } from '@microquant/contracts/sources';

import type { VersionMove } from './move-plan.ts';

/**
 * The user's own change that a move from it leaves out, file by file, as its diff from the
 * version it starts on: the app merges none of it, so the user makes it again by hand.
 */
export function LocalChanges({
  files,
  move,
}: {
  files: GitVersionReview['files'];
  move: VersionMove;
}) {
  return (
    <Alert
      color="yellow"
      title={t('Your change, which {version} leaves out', { version: move.name })}
      data-testid="version-local-changes"
    >
      <Stack gap={4}>
        <Text size="sm">
          {t("The app doesn't merge it: once the brick moves, make it again by hand, with Edit this brick…, if you still need it.")}
        </Text>
        {files.map(({ path, change, diff }) => (
          <Stack key={path} gap={2}>
            <Text size="sm" fw={500}>
              {path} ({change})
            </Text>
            {diff !== undefined && (
              <ScrollArea.Autosize mah={200} type="auto">
                <Code block>{diff}</Code>
              </ScrollArea.Autosize>
            )}
          </Stack>
        ))}
      </Stack>
    </Alert>
  );
}
