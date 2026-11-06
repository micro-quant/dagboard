import { Anchor, Button, Group, List, Stack, Text } from '@mantine/core';
import type { HostedRepo, RepoPush } from '@microquant/contracts/bundles';
import { t } from '@microquant/model/core/i18n/locale';

import { commitLink, pushSummary } from '../share-repo.ts';

/** How a push went: its commit, or the commits a moved branch has since, and Push on top. */
export function Pushed({
  repo,
  push,
  busy,
  onTop,
}: {
  repo: HostedRepo;
  push: RepoPush;
  busy: boolean;
  onTop: () => void;
}) {
  if (push.kind !== 'moved') {
    return (
      <Text size="sm" data-testid="push-outcome">
        {pushSummary(push)}{' '}
        <Anchor
          href={commitLink(repo, push.commit)}
          target="_blank"
          rel="noopener noreferrer"
          size="sm"
        >
          {t('See the commit')}
        </Anchor>
      </Text>
    );
  }
  return (
    <Stack gap={6} data-testid="push-outcome">
      <Text size="sm">{pushSummary(push)}</Text>
      {push.commits.length > 0 && (
        <List size="sm">
          {push.commits.map((commit, i) => (
            <List.Item key={i}>{commit.split('\n')[0]}</List.Item>
          ))}
        </List>
      )}
      <Text size="xs" c="dimmed">
        {t(
          "Pushing on top replaces the workspace's files on {branch} and keeps its other files.",
          { branch: push.branch }
        )}
      </Text>
      <Group>
        <Button
          size="xs"
          variant="default"
          fw={400}
          disabled={busy}
          onClick={onTop}
        >
          {t('Push on top')}
        </Button>
      </Group>
    </Stack>
  );
}
