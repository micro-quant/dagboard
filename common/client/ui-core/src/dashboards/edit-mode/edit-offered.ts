import { useMediaQuery } from '@mantine/hooks';

import { NARROW } from '../../core/layouts/main-layout/drawers/drawer-store.ts';

/**
 * A phone's screen, where a dagboard is to view and run, not to build: the layout's grid, the
 * graph's wires, the pickers and the code editor need more room than a phone has, and a long-press
 * there turned edit mode on by accident. It's the shell's own narrow query, so a tablet's 768 px
 * upright, where the sidebar docks, keeps edit mode.
 */
const PHONE = NARROW;

/** Whether the screen is a phone's, for code outside React, such as the layout store's. */
export function isPhoneScreen(): boolean {
  try {
    return window.matchMedia(PHONE).matches;
  } catch {
    return false;
  }
}

/**
 * The edit mode a new dagboard opens in: the layout's, so the user can start building at once,
 * except on a phone's screen, which has no edit mode, where it opens to view as any dagboard does.
 */
export function newDagboardEditMode(): 'layout' | undefined {
  return isPhoneScreen() ? undefined : 'layout';
}

/**
 * Whether edit mode can be turned on here: not on a phone's screen. Edit mode that was already on
 * when the window narrowed stays on, with its Save and Discard, so no change is lost.
 */
export function useEditOffered(): boolean {
  const phone =
    useMediaQuery(PHONE, false, { getInitialValueInEffect: false }) ?? false;
  return !phone;
}
