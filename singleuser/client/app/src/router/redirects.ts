// The routes that only redirect: the root, the hand-off, and studio's earlier paths.
import { HANDOFF_PATH } from '@microquant/contracts/handoff';
import { listingOrg } from '@microquant/ui-core/core/tenant/scope.ts';
import { allDashboardSearchMetadataQueryOptions } from '@microquant/ui-core/dashboards/hooks/useAllDashboardSearchMetadata.ts';
import NotFoundPage from '@microquant/ui-core/core/utility-pages/NotFoundPage.tsx';
import { createRoute, notFound, redirect } from '@tanstack/react-router';
import { receiveHandOff } from '../handoff.ts';
import { HOME_PATH } from '../home-path.ts';
import { APP_LINKS, APP_SCOPE, brickIdOf, brickPageOf } from '../scope.ts';
import { mainLayout, withSidebar } from './layouts.tsx';

// The root, which the host answers with the site's landing page. The app gets it where there's no
// landing: from a shared component's link to /, offline, where the Service Worker serves the app in
// its place, and in `vite dev`. It leads to the home, with its query.
export const root = createRoute({
  path: '/',
  getParentRoute: () => withSidebar,
  beforeLoad: ({ location }) => {
    throw redirect({ to: HOME_PATH, search: location.search, replace: true });
  },
});

// The hand-off, /new#prompt=…&provider=…, or #file=<id>&… for a
// file the hand-off page kept: the text goes in the home's prompt, or the file in the conversion,
// and the home replaces this page, so the fragment leaves the URL and the history, and Back
// doesn't hand it off again. The home waits for the dagboards' list, so its prompt shows at once
// where it stays. Nothing goes to the AI vendor until the user says so (src/handoff.ts).
export const handOff = createRoute({
  path: HANDOFF_PATH,
  getParentRoute: () => mainLayout,
  loader: async ({ context, location, preload }) => {
    if (preload) {
      return;
    }
    await Promise.all([
      receiveHandOff(location.hash),
      context.queryClient.ensureQueryData(allDashboardSearchMetadataQueryOptions(context.backend.dagboardRepository, listingOrg(APP_SCOPE))),
    ]);
    throw redirect({ to: HOME_PATH, replace: true });
  },
});

// Studio's paths, which the app had before and which named _private and _root, redirect
// to the pages, with their query: /dashboards, /dashboards/<bucket>/<id> and /functions/<id>,
// where a library's brick was also /functions/<library>/<module.path>
const earlierPage = (path: 'dashboards' | 'dashboards/$bucket/$dashboardId' | 'functions/$', page: (params: Record<string, string>) => string | undefined) =>
  createRoute({
    path,
    getParentRoute: () => withSidebar,
    // Its own, so it shows under the sidebar's layout rather than the root's, outside it
    notFoundComponent: NotFoundPage,
    beforeLoad: ({ params, location }) => {
      const to = page(params as Record<string, string>);
      if (to === undefined) {
        throw notFound();
      }
      throw redirect({ to, search: location.search, replace: true });
    },
  });

export const earlierDagboards = earlierPage('dashboards', () => APP_LINKS.dashboards());
export const earlierDagboard = earlierPage('dashboards/$bucket/$dashboardId', ({ bucket = '', dashboardId = '' }) =>
  APP_LINKS.storedDashboard(APP_SCOPE.org, bucket, dashboardId));
export const earlierBrick = earlierPage('functions/$', ({ _splat = '' }) => {
  try {
    return brickPageOf(brickIdOf(_splat));
  } catch {
    return undefined;
  }
});
