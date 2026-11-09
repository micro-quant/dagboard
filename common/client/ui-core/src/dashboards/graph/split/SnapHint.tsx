import { Box, Paper, Text } from '@mantine/core';

import type { Snap } from './divider-moves.ts';
import { SNAP_HINTS } from './snap.ts';

/**
 * Over the pane that a drag of the divider would take away, as it's released, a veil that fades it
 * and says so
 */
export function SnapHint({ snap }: { snap: Snap }) {
  return (
    <Box
      pos="absolute"
      inset={0}
      display="flex"
      className="display-none-during-browser-print"
      style={{
        zIndex: 2,
        alignItems: 'center',
        justifyContent: 'center',
        pointerEvents: 'none',
        backgroundColor:
          'color-mix(in srgb, var(--mantine-color-body) 70%, transparent)',
      }}
      data-tour="dagboard-split-hint"
      data-snap={snap}
    >
      <Paper role="status" shadow="sm" withBorder px="md" py="xs">
        <Text size="sm" fw={500}>
          {SNAP_HINTS[snap]()}
        </Text>
      </Paper>
    </Box>
  );
}
