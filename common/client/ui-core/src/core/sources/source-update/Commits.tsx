import { ScrollArea, Stack, Text, Title } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';

/** A git source's commits since the version the app reads, oldest first, by the first line of each message. */
export function Commits({ commits }: { commits: string[] }) {
  if (commits.length === 0) return null;
  return (
    <Stack gap={4} data-testid="update-commits">
      <Title order={6}>
        {t(
          '{count, plural, one {Its commit} other {Its # commits, oldest first}}',
          { count: commits.length }
        )}
      </Title>
      <ScrollArea.Autosize mah={120} type="auto">
        {commits.map((message, i) => (
          <Text key={i} size="sm" truncate>
            {message.split('\n')[0]}
          </Text>
        ))}
      </ScrollArea.Autosize>
    </Stack>
  );
}
