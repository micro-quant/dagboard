import { useMediaQuery } from '@mantine/hooks';

import { useWidth } from './useWidth.ts';
import { COMPACT, isCompact, NARROW } from './widths.ts';

/**
 * Whether the toolbar is narrow, as on a phone, and compact, with what comes after Share in ⋯,
 * and the ref that measures its width.
 */
export function useToolbarWidth() {
  const narrow =
    useMediaQuery(NARROW, false, { getInitialValueInEffect: false }) ?? false;
  const compactScreen =
    useMediaQuery(COMPACT, false, { getInitialValueInEffect: false }) ?? false;
  const [measured, width] = useWidth();
  const compact = isCompact(width, compactScreen);
  return { narrow, compact, measured };
}
