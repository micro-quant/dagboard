import {
  MAX_SPLIT_SIZE,
  MIN_SPLIT_SIZE,
} from '../../../core/hooks/useLayoutStore.ts';

/** Where a drag of the divider takes the graph past its ends: closed, or expanded */
export type Snap = 'close' | 'expand';

// What an arrow key moves the divider by, in percent, and with Shift
const STEP = 2;
const BIG_STEP = 10;

// A drag closes the graph once it's under this share of the split, in percent, or the divider this
// near the top, in px, and expands it as near the bottom
const SNAP_SIZE = 10;
const SNAP_PX = 48;

/**
 * Where a drag that gives the graph's pane `height` px of the split's `room` px would take the
 * graph, were it released now: closed near the top, expanded near the bottom, or nowhere
 */
export function dragSnap(height: number, room: number): Snap | undefined {
  const share = (height / room) * 100;
  return share < SNAP_SIZE || height < SNAP_PX
    ? 'close'
    : share > 100 - SNAP_SIZE || room - height < SNAP_PX
      ? 'expand'
      : undefined;
}

/** Where Home or End takes the graph, pressed again with the divider already at their end */
export function keyEnd(key: string, size: number): Snap | undefined {
  return (
    (key === 'Home' && size <= MIN_SPLIT_SIZE && 'close') ||
    (key === 'End' && size >= MAX_SPLIT_SIZE && 'expand') ||
    undefined
  );
}

/**
 * The graph's share, in percent, that a key moves the divider to from `size`: an arrow by a step,
 * a bigger one with Shift, and Home and End to their end. Other keys move nothing.
 */
export function keySize(
  key: string,
  size: number,
  shiftKey: boolean
): number | undefined {
  const step = shiftKey ? BIG_STEP : STEP;
  return key === 'ArrowUp'
    ? size - step
    : key === 'ArrowDown'
      ? size + step
      : key === 'Home'
        ? MIN_SPLIT_SIZE
        : key === 'End'
          ? MAX_SPLIT_SIZE
          : undefined;
}
