// The sidebar's collapse and expand buttons, over the left drawer's store.
import { useLeftDrawer } from '@microquant/ui-core/core/layouts/main-layout/drawers/drawer-store.ts';

/** Collapses the sidebar to its rail, or expands it, which the device remembers. */
export const setRail = (rail: boolean) => useLeftDrawer.getState().setState(rail ? 'rail' : 'open');

/** Collapses the sidebar to its rail, or on a phone, where it has none, puts its sheet away. */
export const collapse = (narrow: boolean) => (narrow ? useLeftDrawer.getState().close() : setRail(true));
