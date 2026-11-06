// The update's step while the source is read again.
import { Group, Loader, Text } from '@mantine/core';
import type { BundleOrigin } from '@microquant/api-core';
import { t } from '@microquant/model/core/i18n/locale';

import { originText } from '../sources.ts';

export function ReadingSource({ origin }: { origin: BundleOrigin }) {
  return (
    <Group gap="sm">
      <Loader size="sm" />
      <Text size="sm">
        {t('Reading {name}…', { name: originText(origin) })}
      </Text>
    </Group>
  );
}
