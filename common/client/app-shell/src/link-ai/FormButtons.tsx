// The form's main button and, in the dialog, the other one.
import { Button, Group } from '@mantine/core';
import CustomIconWrapper from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

export function FormButtons({ action, dismiss, onDismiss, busy, ready }: {
  /** The main action, which submits the form. */
  action: string;
  /** The other button, which Settings doesn't have. */
  dismiss?: string;
  onDismiss?: () => void;
  busy: boolean;
  /** Whether the main action can link the AI shown. */
  ready: boolean;
}) {
  return (
    <Group gap={10} mt={6}>
      <Button
        type="submit"
        size="md"
        h={48}
        radius={12}
        style={{ flex: '1 1 220px' }}
        rightSection={<CustomIconWrapper icon="tabler:arrow-right" size="sm" />}
        loading={busy}
        disabled={!ready}
      >
        {action}
      </Button>
      {dismiss !== undefined && (
        <Button variant="default" size="md" h={48} radius={12} fw={550} style={{ flex: '1 1 160px' }} onClick={onDismiss} disabled={busy}>
          {dismiss}
        </Button>
      )}
    </Group>
  );
}
