// The update's step when the source changes none of the workspace's files.
import { Button, Group, Stack, Text } from '@mantine/core';
import type { BundleOrigin, SourceRead } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';

import { originKey, originText } from '../sources.ts';

/**
 * Nothing to update: OK records the commit a repo is at now, where it moved, and otherwise just
 * closes.
 */
export function SourceCurrent({
  read,
  origin,
  trusting,
  close,
  trust,
}: {
  /** The source as read now. */
  read: SourceRead;
  /** The source as the user trusted it. */
  origin: BundleOrigin;
  trusting: boolean;
  close: () => void;
  trust: (source: SourceRead) => Promise<void>;
}) {
  return (
    <Stack>
      <Text size="sm" data-testid="source-current">
        {t(
          'Nothing to update: {name} has what your workspace has of its dagboards.',
          { name: originText(read.origin) }
        )}
      </Text>
      <Group justify="flex-end">
        <Button
          loading={trusting}
          onClick={() =>
            // A folder's origin, or a repo still at the same commit, has nothing to record
            originKey(read.origin) === originKey(origin)
              ? close()
              : void trust(read)
          }
        >
          {t('OK')}
        </Button>
      </Group>
    </Stack>
  );
}
