// What Remove asks of an installed package, in place below it.
import type { Ref } from 'react';
import { Alert, Button, Group, Text } from '@mantine/core';
import { t } from '@microquant/model/core/i18n/locale';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

import type { WidgetRemoval } from '../../../../core/layouts/main-layout/ShellSlots.tsx';

/**
 * Remove's question: that dagboards using the package show a placeholder, or, for a package that
 * goes with others, what the edition's `removal` says, with Cancel and Remove. `cancelRef` is
 * Cancel's, which takes the focus as the question takes Remove's place.
 */
export function RemoveConfirm({
  name,
  removal,
  onCancel,
  onConfirm,
  cancelRef,
}: {
  name: string;
  removal: WidgetRemoval | undefined;
  onCancel: () => void;
  onConfirm: () => void;
  cancelRef?: Ref<HTMLButtonElement>;
}) {
  return (
    <Alert
      color="orange"
      mt="xs"
      p="xs"
      title={removal?.title ?? t('Remove {name}?', { name })}
      data-testid="confirm-remove-widget"
    >
      {removal === undefined ? (
        <Text size="xs">
          {t(
            "Dagboards that use it show a placeholder until it's installed again, and keep their values."
          )}
        </Text>
      ) : (
        <Text size="xs">{removal.text}</Text>
      )}
      <Group gap="xs" mt="xs" justify="flex-end">
        <Button ref={cancelRef} variant="default" size="xs" onClick={onCancel}>
          {t('Cancel')}
        </Button>
        <Button
          color="red"
          size="xs"
          leftSection={<CustomIconWrapper icon="tabler:trash" size="sm" />}
          onClick={onConfirm}
        >
          {t('Remove')}
        </Button>
      </Group>
    </Alert>
  );
}
