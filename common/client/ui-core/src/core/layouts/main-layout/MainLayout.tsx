import {
  Suspense,
  useEffect,
  useLayoutEffect,
  useState,
  type ReactNode,
} from 'react';
import { AppShell, Box, Overlay } from '@mantine/core';
import { useHotkeys, useViewportSize } from '@mantine/hooks';
import { lazyPart } from '../../common/lazy-part.tsx';
import { onAnyLayout } from '@microquant/ui-kit/core/utils/layout-keys.ts';
import { cv } from '@microquant/ui-kit/core/utils/constants.ts';
import { useLocation } from '@tanstack/react-router';

import { useHasAssistant } from '../../ai-assistant/hooks/useAskAssistant.ts';
import useLayoutStore, { useHeaderShown } from '../../hooks/useLayoutStore.ts';
import useOverlayStore from '../../hooks/useOverlayStore.ts';
import { RendererLogger } from '../../logging/utils/logger.ts';
import { guardFileDrops } from '../../utils/file-drops.ts';
import { useFocusChecks } from '../../utils/menu-focus.ts';
import { CombinedOverlays } from '../../overlays/CombinedOverlays.tsx';
import { MainAside } from './aside/MainAside.tsx';
import {
  ASSISTANT_WIDTH,
  drawerShown,
  drawnWidth,
  focusAfterDialog,
  putSheetAwayForDialog,
  useLeftDrawer,
  useRightDrawer,
  useWide,
} from './drawers/drawer-store.ts';
import { SideDrawer } from './drawers/SideDrawer.tsx';
import { MainHeader } from './header/MainHeader.tsx';

const MenuDrawer = lazyPart(() => import('./drawers/MenuDrawer.tsx'));

interface MainLayoutProps {
  children: ReactNode;
}

/**
 * The shell: the header, unless the page shows its navbar in its place, and the two drawers,
 * which work the same way (`drawers/`): the left one, the menu, with the page's navbar, and the
 * right one, the assistant's, where the edition has one. Both dock on a wide screen, so the
 * page between them narrows, and are sheets over the page on a phone, one at a time, over a scrim
 * that closes them. A sheet is modal: the page and the header under the scrim are inert while it's
 * open, so Tab stays in the sheet and a screen reader reads only it. The dagboard's full view
 * hides both, and keeps their toggles.
 */
export default function MainLayout({ children }: MainLayoutProps) {
  RendererLogger().info('MainLayout');
  // ** global state ** //
  const left = useLeftDrawer();
  const right = useRightDrawer();
  const wide = useWide();
  const hasAssistant = useHasAssistant();
  // Whether the page offers the assistant, which its robot opens
  const assistantOffered = useRightDrawer((drawer) => drawer.offered);
  const Navbar = useLayoutStore((s) => s.Navbar);
  const navbarWidth = useLayoutStore((s) => s.navbarWidth);
  const railWidth = useLayoutStore((s) => s.navbarRailWidth);
  const navbarInPlace = useLayoutStore((s) => !s.header);
  const headerShown = useHeaderShown();
  const pathname = useLocation({ select: (location) => location.pathname });
  // Draws again as the window resizes, since a drawer takes half of it at most
  useViewportSize();

  // ** local state ** //
  // While a handle is dragged, the page follows the drawer's edge at once
  const [resizing, setResizing] = useState(false);

  // ** local vars ** //
  // A page with the header has the main menu in the left drawer, above its own navbar if it has one
  const hasLeft = !navbarInPlace || Navbar !== null;
  const leftShown = hasLeft && drawerShown(left, wide);
  const rightShown = hasAssistant && drawerShown(right, wide);
  // On a phone, the sheet that's open covers the page and its header
  const sheetOpen = !wide && (leftShown || rightShown);
  // The widths they're drawn at, which a narrower window than the one they were set in narrows
  const leftWidth = drawnWidth('left', left, navbarWidth, railWidth);
  const rightWidth = drawnWidth('right', right, ASSISTANT_WIDTH);

  // ** effects ** //
  // The left drawer has a rail where the page's navbar has one, as the single-user app's sidebar,
  // and collapses to it rather than closing. Before the page paints, so a drawer kept as
  // closed shows as its rail at once
  useLayoutEffect(() => {
    useLeftDrawer.getState().setHasRail(railWidth !== undefined);
  }, [railWidth]);

  // Ctrl/⌘+I toggles the assistant, on any layout, beside a page that offers it
  useHotkeys(
    hasAssistant && assistantOffered ? onAnyLayout('mod+I', () => useRightDrawer.getState().toggle()) : []
  );

  // A file dropped where no place takes it stays out of the tab, which the browser would open it in
  useEffect(() => guardFileDrops(), []);

  // A link in the left sheet closes it
  useEffect(() => {
    useLeftDrawer.setState({ sheet: false });
  }, [pathname]);

  // A dialog it opens closes it too, as Settings, and so do those that Settings hands over to, such
  // as Add a source, which would open under the sheet. Once the last of them closes, the focus goes
  // to the menu button that opened the sheet, as the row that opened the dialog is out of reach
  const keepFocus = useFocusChecks();
  useEffect(
    () =>
      useOverlayStore.subscribe(({ activeOverlay }, previous) => {
        if (activeOverlay && activeOverlay !== previous.activeOverlay) {
          putSheetAwayForDialog();
        } else if (!activeOverlay && previous.activeOverlay) {
          keepFocus(focusAfterDialog);
        }
      }),
    [keepFocus]
  );

  return (
    <AppShell
      header={headerShown ? { height: 60 } : undefined}
      navbar={{
        width: { sm: leftWidth },
        breakpoint: 'sm',
        collapsed: {
          desktop: !(wide && leftShown),
          mobile: !(!wide && leftShown),
        },
      }}
      aside={{
        width: { sm: rightWidth },
        breakpoint: 'sm',
        collapsed: {
          desktop: !(wide && rightShown),
          mobile: !(!wide && rightShown),
        },
      }}
      padding={0}
      transitionDuration={resizing ? 0 : undefined}
    >
      {/* MainHeader is the AppShell.Header itself, so the page has one banner */}
      {headerShown && <MainHeader inert={sheetOpen} />}

      {/* On a phone, under the sheet that's open, over the page and its header */}
      {sheetOpen && (
        <Overlay
          fixed
          zIndex={201}
          backgroundOpacity={0.35}
          data-testid="drawer-scrim"
          onClick={() => (leftShown ? left : right).close()}
        />
      )}

      <SideDrawer
        side="left"
        name="menu"
        width={leftWidth}
        onResizing={setResizing}
        data-testid="main-navbar"
      >
        {navbarInPlace ? (
          Navbar && <Navbar />
        ) : (
          <>
            <Box
              style={{
                flex: Navbar ? '0 1 auto' : '1 1 auto',
                maxHeight: Navbar ? '45%' : undefined,
                minHeight: 0,
                overflowY: 'auto',
              }}
            >
              <Suspense fallback={null}>
                <MenuDrawer />
              </Suspense>
            </Box>
            {Navbar && (
              <Box
                style={{
                  flex: '1 1 0',
                  minHeight: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  borderTop: '1px solid var(--mantine-color-default-border)',
                }}
              >
                <Navbar />
              </Box>
            )}
          </>
        )}
      </SideDrawer>

      <AppShell.Main h={cv.mainContentHeight} w="100%" inert={sheetOpen}>
        {children}
      </AppShell.Main>

      {hasAssistant && (
        <SideDrawer
          side="right"
          name="assistant"
          width={rightWidth}
          onResizing={setResizing}
          data-testid="main-aside"
        >
          <MainAside />
        </SideDrawer>
      )}

      <CombinedOverlays />
    </AppShell>
  );
}
