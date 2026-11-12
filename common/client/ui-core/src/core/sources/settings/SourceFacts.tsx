import { Box, Text } from '@mantine/core';
import type { Source } from '@microquant/contracts/sources';
import { t } from '@microquant/model/core/i18n/locale';

import { cloneText, privateText, whereText } from '../workspace-sources.ts';
import { lapsedText } from './source-row.ts';

/**
 * What a source's row says of it once opened: its namespace, where it is, a local git clone's
 * branch and files to commit, whether its code came from outside, whether it's private or one of
 * the app's default sources, and why it needs the user.
 */
export function SourceFacts({
  source,
  lapsed,
  failed,
}: {
  source: Source;
  lapsed: boolean;
  /** Why the row's last change failed. */
  failed: string | undefined;
}) {
  const clone = cloneText(source);
  return (
    <Box>
      <Text size="xs" c="dimmed" data-testid="source-namespace">
        {source.namespace}
      </Text>
      <Text size="xs" c="dimmed" data-testid="source-where">
        {whereText(source)}
      </Text>
      {clone && (
        <Text size="xs" c="dimmed" data-testid="source-clone">
          {clone}
        </Text>
      )}
      {source.untrusted && (
        <Text size="xs" c="dimmed" data-testid="source-untrusted">
          {t(
            'Its code is from outside the app, so its Logic Bricks run apart from the workspace.'
          )}
        </Text>
      )}
      {source.private && (
        <Text size="xs" c="dimmed" data-testid="source-private">
          {privateText()}
        </Text>
      )}
      {source.default && (
        <Text size="xs" c="dimmed" data-testid="source-default">
          {t(
            "One of the app's default libraries, which a new workspace starts with. Check for updates takes a newer release, and if you remove it, Add the default libraries back puts it back."
          )}
        </Text>
      )}
      {source.status.error && (
        <Text size="xs" c="red" data-testid="source-error">
          {source.status.error}
        </Text>
      )}
      {lapsed && (
        <Text size="xs" c="dimmed">
          {lapsedText()}
        </Text>
      )}
      {/* Said as it shows, since the press that failed changes nothing else the user hears */}
      {failed && (
        <Text size="xs" c="red" role="alert" data-testid="source-failed-change">
          {failed}
        </Text>
      )}
    </Box>
  );
}
