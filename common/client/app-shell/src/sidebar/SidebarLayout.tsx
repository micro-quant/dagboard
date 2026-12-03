// Every page has the sidebar: the route around them sets it in ui-core's navbar
// slot, the left drawer, with its rail, and turns its header off, and leaving it clears them.
// A dagboard's page and a brick's take the drawer's state from their own memory, where the rail is
// first. The dagboard's full view hides it. Make's dialog is here, so it opens on every
// page with the sidebar, from the spotlight too. The edition's router opens with this layout
// in the store, so the shell draws it from the first frame, never ui-core's header and menu.
// The dialog's chunk loads as it first opens, since the first load has no room for it.
import { Suspense, useLayoutEffect, useState } from 'react';
import { lazyPart } from '@microquant/ui-core/core/common/lazy-part.tsx';
import { useInitializedLayoutStore, type LayoutStoreState } from '@microquant/ui-core/core/hooks/useLayoutStore.ts';
import { useLeftDrawer, useRightDrawer } from '@microquant/ui-core/core/layouts/main-layout/drawers/drawer-store.ts';
import { Outlet, useLocation } from '@tanstack/react-router';
import { closeMakeDialog, useMakeDialog } from '../make/make.ts';
import { DAGBOARD_MEMORY, RAIL_WIDTH, SIDEBAR_WIDTH, useRailFirst } from './rail.ts';
import { Sidebar } from './Sidebar.tsx';

const MakeDialog = lazyPart(() => import('../make/MakeDialog.tsx').then((m) => ({ default: m.MakeDialog })), {
  fallback: { dialog: { useOpened: () => useMakeDialog((state) => state.opened), close: closeMakeDialog } },
});

const CLEARED: (keyof LayoutStoreState)[] = ['Navbar', 'navbarWidth', 'navbarRailWidth', 'header'];

/** The shell's layout on every page with the sidebar. */
export const SIDEBAR_LAYOUT: Partial<LayoutStoreState> = { Navbar: Sidebar, navbarWidth: SIDEBAR_WIDTH, navbarRailWidth: RAIL_WIDTH, header: false };

export default function SidebarLayout() {
  const railFirst = useRailFirst();
  const pathname = useLocation({ select: (location) => location.pathname });
  const makeAsked = useMakeDialog((state) => state.opened);
  // Kept once opened, so the dialog closes as a Modal does and opens again at once
  const [makeUsed, setMakeUsed] = useState(false);
  if (makeAsked && !makeUsed) {
    setMakeUsed(true);
  }
  useInitializedLayoutStore(SIDEBAR_LAYOUT, CLEARED);
  // Before the page paints, so it doesn't slide from one to the other
  useLayoutEffect(() => {
    useLeftDrawer.getState().remember(railFirst ? DAGBOARD_MEMORY : '', railFirst ? 'rail' : 'open');
  }, [railFirst]);
  // On each page, as one that Make opened the assistant on offers it until the next. A phone's sheet
  // closes, rather than cover the next dagboard as it opens
  useLayoutEffect(() => {
    useRightDrawer.setState(railFirst ? { offered: true } : { offered: false, sheet: false });
  }, [railFirst, pathname]);
  // Pages outside this layout offer it as the shell does
  useLayoutEffect(() => () => useRightDrawer.setState({ offered: true }), []);
  return (
    <>
      <Outlet />
      {makeUsed && (
        <Suspense fallback={null}>
          <MakeDialog />
        </Suspense>
      )}
    </>
  );
}
