// A compact graph box's tooltip.
import { Text } from '@mantine/core';

/**
 * A compact box's tooltip: its full name, the line under it, and what the full view's mark
 * says, as an error or a private brick
 */
export function BoxTooltip({
  name,
  line,
  note,
}: {
  name: string;
  line: string;
  note?: string;
}) {
  return (
    <>
      <Text
        size="xs"
        fw={600}
        ff="monospace"
        style={{ wordBreak: 'break-all' }}
      >
        {name}
      </Text>
      <Text size="xs">{line}</Text>
      {note && <Text size="xs">{note}</Text>}
    </>
  );
}
