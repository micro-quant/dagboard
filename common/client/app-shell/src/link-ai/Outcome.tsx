// How the form's last change went, said in the form, since ui-kit's notifications load their
// icons from Iconify.
import { Text } from '@mantine/core';
import type { KeyChangeOutcome } from './useKeyChange.ts';

export function Outcome({ outcome }: { outcome?: KeyChangeOutcome }) {
  if (outcome === undefined) {
    return null;
  }
  return (
    <Text size="sm" c={outcome.failed ? 'red' : 'dimmed'} role={outcome.failed ? 'alert' : 'status'}>
      {outcome.text}
    </Text>
  );
}
