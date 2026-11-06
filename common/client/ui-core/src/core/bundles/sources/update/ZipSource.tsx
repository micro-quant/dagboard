// What the update says of a source added from a .zip, which it can't update.
import { Button, Group, Stack, Text } from '@mantine/core';
import type { BundleOrigin } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';

import useOverlayStore from '../../../hooks/useOverlayStore.ts';

/**
 * A source added from a .zip, before dagboards were shared only from a place with a URI:
 * its dagboards stay in the workspace, and it isn't updated, but its dagboards can be added again
 * from a repo or a folder.
 */
export function ZipSource({
  origin,
}: {
  origin: Extract<BundleOrigin, { kind: 'file' }>;
}) {
  const setActiveOverlay = useOverlayStore((state) => state.setActiveOverlay);
  return (
    <Stack gap="xs" data-testid="source-zip">
      <Text size="sm">
        {t(
          "{name} is a .zip, which can't be updated: your workspace keeps its dagboards as they are. To update them, add them from a repo or a folder.",
          { name: origin.name }
        )}
      </Text>
      <Group justify="flex-end">
        <Button
          variant="default"
          onClick={() => setActiveOverlay({ type: 'addSource' })}
        >
          {t('Add from a repo or folder')}
        </Button>
      </Group>
    </Stack>
  );
}
