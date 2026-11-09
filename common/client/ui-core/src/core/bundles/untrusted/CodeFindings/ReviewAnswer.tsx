// The AI vendor's review, shown as its opinion: its summary, its concerns by severity, what each
// file does and the hosts it contacts, and what it thinks of an update's commit messages.
import { Badge, Group, Stack, Text, Title } from '@mantine/core';
import type { CodeReviewConcern, CodeReviewResult } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';

const SEVERITIES: Record<CodeReviewConcern['severity'], string> = {
  high: 'red',
  medium: 'orange',
  low: 'yellow',
};

export function ReviewAnswer({
  review,
  vendor,
  label,
}: {
  review: CodeReviewResult;
  vendor: string;
  label: (path: string) => string;
}) {
  return (
    <Stack gap={4} data-testid="code-review">
      <Title order={6}>{t("{vendor}'s review", { vendor })}</Title>
      <Text size="xs" c="dimmed">
        {t(
          "This is {vendor}'s opinion, from an AI model that read the code. It can be wrong, and it doesn't make the code safe.",
          { vendor }
        )}
      </Text>
      <Text size="sm">{review.summary}</Text>
      {review.concerns.length === 0 ? (
        <Text size="sm">{t('It raised no concerns.')}</Text>
      ) : (
        review.concerns.map(({ severity, file, line, concern }, i) => (
          <Group key={i} gap="xs" wrap="nowrap" align="baseline">
            <Badge
              size="xs"
              variant="light"
              color={SEVERITIES[severity]}
              style={{ flex: '0 0 auto' }}
            >
              {t('{severity, select, high {high} medium {medium} other {low}}', {
                severity,
              })}
            </Badge>
            <Text size="sm" data-testid="code-review-concern">
              {file !== null && (
                <Text span size="xs" c="dimmed" ff="monospace">
                  {label(file)}
                  {line !== null && `:${line}`}{' '}
                </Text>
              )}
              {concern}
            </Text>
          </Group>
        ))
      )}
      {review.bricks.map(({ file, summary, hosts, mismatches }) => (
        <Stack key={file} gap={2} data-testid="code-review-brick">
          <Text size="xs" c="dimmed" ff="monospace">
            {label(file)}
          </Text>
          <Text size="sm">{summary}</Text>
          {hosts.map(({ host, why }) => (
            <Text size="sm" key={host}>
              {t('It contacts {host}: {why}', { host, why })}
            </Text>
          ))}
          {mismatches.map((mismatch, i) => (
            <Text size="sm" c="orange" key={i}>
              {t('Not as described: {mismatch}', { mismatch })}
            </Text>
          ))}
        </Stack>
      ))}
      {review.commits !== null && (
        <Text size="sm">
          <Text span fw={500}>
            {t('The commit messages:')}{' '}
          </Text>
          {review.commits}
        </Text>
      )}
    </Stack>
  );
}
