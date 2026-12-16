// A compact graph box's tooltip.
import { Text } from '@mantine/core';

/**
 * A compact box's tooltip: its full name, the line under it, what the full view's mark
 * says, as an error or a private brick, and what a click on it shows
 */
export function BoxTooltip({
  name,
  line,
  note,
  hint,
}: {
  name: string;
  line: string;
  note?: string;
  /** What a click on the box shows, such as a brick's code */
  hint?: string;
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
      {hint && (
        <Text size="xs" fs="italic" mt={4}>
          {hint}
        </Text>
      )}
    </>
  );
}
