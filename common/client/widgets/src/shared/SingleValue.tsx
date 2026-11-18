import type { ReactNode } from 'react';
import { Box, Text } from '@mantine/core';

import { PRINT_FIT_CLASS } from './report-layout.ts';

/**
 * The layout of a widget that shows one value, such as Text Output or Int Output: the value centred
 * in the whole panel, and in its own text's direction, right to left for Arabic or Hebrew.
 * The value centres by its auto margins rather than by the panel's centring, so that a value taller
 * or wider than the panel scrolls from its start: centred by the panel, it would overflow on
 * both sides, and the part above or left of the panel could never be scrolled to.
 * It never grows wider than the panel, so a long text wraps.
 * A print lets the panel grow to the value (PRINT_FIT_CLASS).
 */
export function SingleValue({ children }: { children: ReactNode }) {
  return (
    <Box
      className={PRINT_FIT_CLASS}
      style={{ display: 'flex', height: '100%', overflow: 'auto' }}
    >
      <Text dir="auto" style={{ margin: 'auto', maxWidth: '100%' }}>
        {children}
      </Text>
    </Box>
  );
}
