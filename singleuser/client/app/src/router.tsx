// The app's routes: studio's shared pages at its root org, with the same search params,
// under ui-core's shell, and nothing else. A dagboard's and a brick's pages are at
// @microquant/contracts/names' routes, which name no _private or _root, and
// studio's earlier paths redirect to them. The pages load lazily, inside the sidebar's layout,
// which is in the entry, so the first frame has it.
//
// The routes' parts are in router/ beside it: the context every loader gets (context.ts), the
// search params' readers (search.ts), the ref of a page's path (page-ref.ts), the loaders
// (loaders.ts), the not-found pages (not-found.tsx), the layout routes (layouts.tsx), the pages'
// routes (pages.tsx), and the routes that only redirect (redirects.ts).
import { ScrollArea, type ScrollAreaAutosizeProps } from '@mantine/core';
import { ModalsProvider } from '@mantine/modals';
import type { Backend } from '@microquant/api-core';
import { leavable } from '@microquant/app-shell/leaving.ts';
import { shellRoutes } from '@microquant/app-shell/routes/shell-routes.ts';
import { SIDEBAR_LAYOUT } from '@microquant/app-shell/sidebar/SidebarLayout.tsx';
import { CommonLoadingScreen } from '@microquant/ui-core/core/common/common-loaders/CommonLoadingScreen.tsx';
import useLayoutStore from '@microquant/ui-core/core/hooks/useLayoutStore.ts';
import ErrorPage from '@microquant/ui-core/core/utility-pages/ErrorPage.tsx';
import NotFoundPage from '@microquant/ui-core/core/utility-pages/NotFoundPage.tsx';
import { removeSplash } from '@microquant/ui-kit/core/common/common-loaders/brand-loader.ts';
import { modals } from '@microquant/ui-kit/core/common/modals/types/ContextModals.tsx';
import { createRoute, createRouter, lazyRouteComponent, type RouterHistory } from '@tanstack/react-router';
import { PAID } from '#paid';
import { reportError } from './error-reports.ts';
import { appQueryClient as queryClient } from './query-client.ts';
import { mainLayout, rootRoute, withSidebar } from './router/layouts.tsx';
import {
  brick, bucketBrick, bucketDagboard, dagboard, dagboards, githubPage, gitlabPage, index, libraryBrick, open, preview, sample, unknownPage,
} from './router/pages.tsx';
import { earlierBrick, earlierDagboard, earlierDagboards, handOff } from './router/redirects.ts';

// Pro & Enterprise, which Learn more opens: the tiers to come, beyond free
const pro = createRoute({
  path: 'pro',
  getParentRoute: () => withSidebar,
  component: lazyRouteComponent(leavable(() => import('./routes/ProRoute.tsx'))),
});

// The paid side's pages, which Learn more lists, where `#paid` gives its screens, or the app's own
const paidPages =
  PAID.ui === undefined
    ? [pro]
    : PAID.ui.pages.map((page) =>
        createRoute({ path: page.path, getParentRoute: () => withSidebar, component: lazyRouteComponent(leavable(page.load)) }),
      );

// Learn more's pages, which the shell has: About, the keyboard shortcuts and the third-party
// licences. The docs and microQuant's legal documents are the site's pages.
const learnMore = shellRoutes({ docs: false });

const routeTree = rootRoute.addChildren([
  // The hand-off has no page: it redirects home
  mainLayout.addChildren([
    withSidebar.addChildren([
      index, dagboards, dagboard, bucketDagboard, preview, open, brick, bucketBrick, libraryBrick, githubPage, gitlabPage, sample, ...paidPages,
      earlierDagboards, earlierDagboard, earlierBrick, ...learnMore.map((route) => route(withSidebar)), unknownPage,
    ]),
    handOff,
  ]),
]);

interface AppRouterOptions {
  backend: Backend;
  /** The browser's history by default. */
  history?: RouterHistory;
}

/** The app's router, under Vite's base path. */
/**
 * A dialog's scroll area, which grows with its content up to the window's height. Its content takes
 * the dialog's width, where an autosized area's is at least its min-content, so a form's rows wrap
 * and shrink inside the dialog on a narrow screen rather than scrolling sideways. Content wider than
 * the dialog, such as a table, still scrolls sideways.
 */
function DialogScrollArea(props: ScrollAreaAutosizeProps) {
  // Above Mantine's own rule for an autosized area's content
  return <ScrollArea.Autosize {...props} styles={{ content: { '&&&': { minWidth: 0 } } }} />;
}

export function createAppRouter({ backend, history }: AppRouterOptions) {
  const opening = { now: true, home: false };
  // The shell starts with the sidebar's layout, as every page has it, rather than ui-core's header
  // and menu until the first page's layout sets it
  useLayoutStore.getState().setAppLayout(SIDEBAR_LAYOUT);
  const router = createRouter({
    routeTree,
    history,
    basepath: import.meta.env.BASE_URL,
    context: { queryClient, backend, opening },
    defaultNotFoundComponent: NotFoundPage,
    defaultErrorComponent: ErrorPage,
    // The error a page shows goes to the error reports, when they're on
    defaultOnCatch: reportError,
    defaultPendingComponent: CommonLoadingScreen,
    defaultPreload: 'intent',
    // A link to the site's page of a folder, such as /docs/, keeps its slash, so the host serves the
    // page with no redirect
    trailingSlash: 'preserve',
    // As in studio: the loaders read through React Query, so the router calls them on every preload and visit
    defaultPreloadStaleTime: 0,
    defaultStructuralSharing: true,
    InnerWrap: ({ children }) => (
      <ModalsProvider modals={modals} modalProps={{ scrollAreaComponent: DialogScrollArea }}>
        {children}
      </ModalsProvider>
    ),
  });
  // A first page other than the home ends the opening, so going home later shows the home. Not in
  // the root's beforeLoad: a root that loads shows the pending page outside any match, which breaks it
  router.subscribe('onBeforeLoad', ({ toLocation }) => {
    if (!router.matchRoutes(toLocation.pathname, toLocation.search).some((match) => match.routeId === index.id)) {
      opening.now = false;
    }
  });
  // The first page replaces index.html's splash, when no pending screen has taken it over,
  // once it has rendered: the router resolves a page before React shows it
  const shown = router.subscribe('onRendered', () => {
    removeSplash();
    shown();
  });
  return router;
}

export type AppRouter = ReturnType<typeof createAppRouter>;
