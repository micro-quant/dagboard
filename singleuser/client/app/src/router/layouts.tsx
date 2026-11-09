// The layout routes every page is under.
import SidebarLayout from '@microquant/app-shell/sidebar/SidebarLayout.tsx';
import MainLayout from '@microquant/ui-core/core/layouts/main-layout/MainLayout.tsx';
import { DocumentTitleSyncronizer } from '@microquant/ui-core/core/overlays/DocumentTitleSyncronizer.tsx';
import NotFoundPage from '@microquant/ui-core/core/utility-pages/NotFoundPage.tsx';
import type { Size } from '@microquant/ui-core/dashboards/gridstack/gridsize-util.ts';
import { createRootRouteWithContext, createRoute, Outlet } from '@tanstack/react-router';
import type { RouterContext } from './context.ts';
import { aLayout, oneOf, searchParams } from './search.ts';

// The search params of every page, as studio's: the dagboard's layout, and a forced color scheme
export const rootRoute = createRootRouteWithContext<RouterContext>()({
  validateSearch: searchParams<{ layout: Size; forcedTheme: 'light' | 'dark' }>({
    layout: aLayout,
    forcedTheme: oneOf(['light', 'dark']),
  }),
  notFoundComponent: RootNotFound,
});

// Every path has a route under the layout, the not-found page's for a path the app has no page at,
// and each route whose page can find nothing at its path has a not-found page of its own, so this
// shows only for a not-found that no route below takes. It's outside the main layout, whose
// overlays keep the tab's title, so it keeps the title itself, rather than the page's before it
function RootNotFound() {
  return (
    <>
      <NotFoundPage />
      <DocumentTitleSyncronizer />
    </>
  );
}

export const mainLayout = createRoute({
  id: '_main',
  getParentRoute: () => rootRoute,
  component: () => (
    <MainLayout>
      <Outlet />
    </MainLayout>
  ),
});

// Every page, with the sidebar in place of the header. A dagboard's and a
// brick's open with it collapsed to the rail, so the dagboard keeps its width (`staticData.rail`)
export const withSidebar = createRoute({
  id: '_sidebar',
  getParentRoute: () => mainLayout,
  component: SidebarLayout,
});
