// The app's routes: studio's shared pages at its root org, with the same search params,
// under ui-core's shell, and nothing else. A dagboard's and a brick's pages are at
// @microquant/contracts/names' routes, which name no _private or _root, and
// studio's earlier paths redirect to them. The pages load lazily, inside the sidebar's layout,
// which is in the entry, so the first frame has it.
import { t } from '@microquant/model/core/i18n/locale';
import { ScrollArea } from '@mantine/core';
import { ModalsProvider } from '@mantine/modals';
import type { Backend } from '@microquant/api-core';
import { leavable } from '@microquant/app-shell/leaving.ts';
import { shellRoutes } from '@microquant/app-shell/routes/shell-routes.ts';
import SidebarLayout, { SIDEBAR_LAYOUT } from '@microquant/app-shell/sidebar/SidebarLayout.tsx';
import { HANDOFF_PATH } from '@microquant/contracts/handoff';
import { encodedPath, isOwn, refOfRoute, type Ref } from '@microquant/contracts/names';
import { CommonLoadingScreen } from '@microquant/ui-core/core/common/common-loaders/CommonLoadingScreen.tsx';
import useLayoutStore from '@microquant/ui-core/core/hooks/useLayoutStore.ts';
import MainLayout from '@microquant/ui-core/core/layouts/main-layout/MainLayout.tsx';
import { listingOrg } from '@microquant/ui-core/core/tenant/scope.ts';
import { PageError } from '@microquant/ui-core/core/types/PageError.ts';
import ErrorPage from '@microquant/ui-core/core/utility-pages/ErrorPage.tsx';
import NotFoundPage from '@microquant/ui-core/core/utility-pages/NotFoundPage.tsx';
import { ensureAll } from '@microquant/ui-core/core/utils/ensureAll.ts';
import { rpcCodeFromResponse } from '@microquant/ui-core/core/utils/rpc-utils.ts';
import { NoDagboardFound } from '@microquant/ui-core/dashboards/components/NoDagboardFound.tsx';
import { getSize, SCREEN_SIZES, type Size } from '@microquant/ui-core/dashboards/gridstack/gridsize-util.ts';
import { allDashboardSearchMetadataQueryOptions } from '@microquant/ui-core/dashboards/hooks/useAllDashboardSearchMetadata.ts';
import { dashboardQueryOptions } from '@microquant/ui-core/dashboards/hooks/useDashboard.ts';
import { isNewBrickKind, type NewBrickKind } from '@microquant/ui-core/functions/brick-draft.ts';
import { functionInfoQueryOptions } from '@microquant/ui-core/functions/hooks/useFunctionInfo.ts';
import { runtimesQueryOptions } from '@microquant/ui-core/functions/hooks/useRuntimes.ts';
import { removeSplash } from '@microquant/ui-kit/core/common/common-loaders/brand-loader.ts';
import { modals } from '@microquant/ui-kit/core/common/modals/types/ContextModals.tsx';
import { NEW_PAGE_ID } from '@microquant/ui-kit/core/utils/constants.ts';
import type { QueryClient } from '@tanstack/react-query';
import {
  createRootRouteWithContext, createRoute, createRouter, lazyRouteComponent, notFound, Outlet, redirect, useParams,
  type RouterHistory,
} from '@tanstack/react-router';
import { trackEvent } from './analytics.ts';
import { reportError } from './error-reports.ts';
import { appQueryClient as queryClient } from './query-client.ts';
import { receiveHandOff } from './handoff.ts';
import { SampleError } from './SampleError.tsx';
import { importSample, sampleDagboard, samplesQueryOptions } from './samples.ts';
import { APP_LINKS, APP_SCOPE, brickIdOf, brickIdOfRef, brickPageOf, movedBrickPage } from './scope.ts';

/** What the router gives every route's loader. */
export interface RouterContext {
  queryClient: QueryClient;
  backend: Backend;
  /**
   * Whether the router has yet to load the page the app opened at, where Settings → Home's start
   * page applies, and whether that page is the home, until the home has shown it.
   */
  opening: { now: boolean; home: boolean };
}

/**
 * A route's validateSearch: the search params `reads` names, each read as the page takes it, and
 * no others, as a zod object of optional fields read them. A value the page can't take is left out,
 * as undefined, so that the router drops it from the address too, rather than making the link the
 * error page, which a reload can't leave. Plain checks rather than zod's, which would put all
 * of zod in the first visit's JavaScript.
 */
function searchParams<S extends Record<string, unknown>>(reads: { [K in keyof S]: (value: unknown) => S[K] | undefined }) {
  return (search: Record<string, unknown>): Partial<S> => {
    const valid: Partial<S> = {};
    for (const name of Object.keys(reads) as (keyof S & string)[]) {
      if (search[name] !== undefined) {
        valid[name] = reads[name](search[name]);
      }
    }
    return valid;
  };
}

const oneOf = <T extends string>(values: readonly T[]) => (value: unknown): T | undefined =>
  (values as readonly unknown[]).includes(value) ? (value as T) : undefined;
const aString = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);
// The router reads a search value as JSON first, so a hand-written ?subdag=2 is the number 2
const aName = (value: unknown): string | undefined => (typeof value === 'number' && Number.isFinite(value) ? String(value) : aString(value));
const aLayout = oneOf(Object.keys(SCREEN_SIZES) as Size[]);

// The search params of every page, as studio's: the dagboard's layout, and a forced color scheme
const rootRoute = createRootRouteWithContext<RouterContext>()({
  validateSearch: searchParams<{ layout: Size; forcedTheme: 'light' | 'dark' }>({
    layout: aLayout,
    forcedTheme: oneOf(['light', 'dark']),
  }),
});

// A dagboard's, and its preview's: the subdagboard it shows
const subdagSearch = searchParams<{ subdag: string }>({ subdag: aName });

const mainLayout = createRoute({
  id: '_main',
  getParentRoute: () => rootRoute,
  component: () => (
    <MainLayout>
      <Outlet />
    </MainLayout>
  ),
});

// The dagboards, which the list shows
const prefetchDagboards = ({ context }: { context: RouterContext }) => {
  void context.queryClient.prefetchQuery(
    allDashboardSearchMetadataQueryOptions(context.backend.dagboardRepository, listingOrg(APP_SCOPE)),
  );
};

// Every page, with the sidebar in place of the header. A dagboard's and a
// brick's open with it collapsed to the rail, so the dagboard keeps its width (`staticData.rail`)
const withSidebar = createRoute({
  id: '_sidebar',
  getParentRoute: () => mainLayout,
  component: SidebarLayout,
});

// The welcome while the workspace has no dagboard, else the dagboards. The app opened here shows
// the welcome instead when that's Settings → Home's start page; only the first page counts, so
// going home later shows the dagboards.
const index = createRoute({
  path: '/',
  getParentRoute: () => withSidebar,
  loader: ({ context, preload }) => {
    if (!preload && context.opening.now) {
      context.opening.now = false;
      context.opening.home = true;
    }
    prefetchDagboards({ context });
  },
  component: lazyRouteComponent(leavable(() => import('@microquant/app-shell/routes/HomeRoute.tsx'))),
});

const dagboards = createRoute({
  path: 'dagboards',
  getParentRoute: () => withSidebar,
  loader: prefetchDagboards,
  component: lazyRouteComponent(leavable(() => import('@microquant/app-shell/routes/DagboardsRoute.tsx'))),
});

// A dagboard's layout: the one the user chose last, else the screen's
function savedLayout<T extends { layout?: Size }>({ search, next }: { search: T; next: (search: T) => T }): T {
  let saved: Size | undefined;
  try {
    saved = JSON.parse(localStorage.getItem('selectedDashboardLayout') ?? 'null')?.savedLayout;
  } catch {
    // A layout the app can't read is no layout
  }
  const layout = saved || getSize(window.innerWidth);
  const given = next(search);
  // A layout the page can't take, such as ?layout=XL, is the one it would choose
  return given.layout === undefined || aLayout(given.layout) !== undefined ? { layout, ...given } : { ...given, layout };
}

// The parts of a page's path, as its route's params give them
interface PageParams {
  owner?: string;
  space?: string;
  dashboardId?: string;
  _splat?: string;
}

// The ref of the page at a route's params, or undefined for a path that isn't a dagboard's or a brick's.
// The router gives the params decoded, so each is encoded again, as routeFor wrote it.
const pageRef = (section: 'bricks' | 'dagboards', { owner, space, dashboardId, _splat }: PageParams): Ref | undefined =>
  refOfRoute(
    [owner, space, section, dashboardId]
      .filter((part) => part !== undefined)
      .map(encodeURIComponent)
      .concat(_splat === undefined ? [] : [encodedPath(_splat)])
      .join('/'),
  );

// The dagboard of a dagboard's page, which its route's loader finds. The app has the one org, so no
// org's dagboard has a page.
async function loadDagboard(context: RouterContext, ref: Ref | undefined) {
  if (ref?.kind !== 'dagboard' || ref.org !== APP_SCOPE.org) {
    throw notFound();
  }
  // A dagboard the repository can't read has no page either
  const dashboard = await context.queryClient
    .ensureQueryData(dashboardQueryOptions(context.backend.dagboardRepository, ref.org, ref.bucket, ref.name))
    .catch(() => undefined);
  if (!dashboard) {
    throw notFound();
  }
  return { org: ref.org, bucket: ref.bucket, dashboardId: ref.name };
}

// A dagboard's page: the user's own at /dagboards/<id>, and another bucket's at
// /<bucket>/dagboards/<id>, such as a source's the user added beside the workspace
const dagboardPage = (path: 'dagboards/$dashboardId' | '$space/dagboards/$dashboardId') =>
  createRoute({
    path,
    getParentRoute: () => withSidebar,
    staticData: { rail: true },
    validateSearch: subdagSearch,
    search: { middlewares: [savedLayout] },
    loader: ({ context, params }) => loadDagboard(context, pageRef('dagboards', params as PageParams)),
    notFoundComponent: DagboardNotFound,
    component: lazyRouteComponent(leavable(() => import('@microquant/app-shell/routes/DagboardRoute.tsx'))),
  });

const dagboard = dagboardPage('dagboards/$dashboardId');
const bucketDagboard = dagboardPage('$space/dagboards/$dashboardId');

// The preview of a dagboard from outside the app, which runs in its sandbox, and which the
// app holds until the user trusts it or discards it. Nothing of it is stored, so a reload shows there's nothing to preview.
const preview = createRoute({
  path: 'preview/$dashboardId',
  getParentRoute: () => withSidebar,
  staticData: { rail: true },
  validateSearch: subdagSearch,
  search: { middlewares: [savedLayout] },
  component: lazyRouteComponent(leavable(() => import('./routes/PreviewRoute.tsx'))),
});

// The hand-off, /new#prompt=…&provider=…, or #file=<id>&… for a
// file the hand-off page kept: the text goes in the home's prompt, or the file in the conversion,
// and the home replaces this page, so the fragment leaves the URL and the history, and Back
// doesn't hand it off again. The home waits for the dagboards' list, so its prompt shows at once
// where it stays. Nothing goes to the AI vendor until the user says so (src/handoff.ts).
const handOff = createRoute({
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
    throw redirect({ to: '/', replace: true });
  },
});

// A link that opens a dagboard where it lives, as openLink writes it, /open?src=…: a
// repo's opens in the preview at once, and a folder's once the user chooses it. Its query is the
// link's own, which the page reads as it is.
const open = createRoute({
  path: 'open',
  getParentRoute: () => withSidebar,
  component: lazyRouteComponent(leavable(() => import('./routes/OpenRoute.tsx'))),
});

function DagboardNotFound() {
  const params = useParams({ strict: false }) as PageParams;
  const ref = pageRef('dagboards', params);
  return <NoDagboardFound bucket={ref?.bucket} dashboardId={ref?.name ?? params.dashboardId} containerHeight="100svh" withBackButton />;
}

// A published source's page that isn't there: its dagboard's, as a dagboard's page says it, or the
// not-found page for any other
function PublishedNotFound({ host }: { host: string }) {
  const { _splat = '' } = useParams({ strict: false }) as PageParams;
  const ref = refOfRoute(`${host}/${encodedPath(_splat)}`);
  return ref?.kind === 'dagboard' ? (
    <NoDagboardFound bucket={ref.bucket} dashboardId={ref.name} containerHeight="100svh" withBackButton />
  ) : (
    <NotFoundPage />
  );
}

// The brick of a brick's page, which its route's loader finds, with the runtimes
async function loadBrick(context: RouterContext, ref: Ref | undefined) {
  if (ref?.kind !== 'function') {
    throw notFound();
  }
  // A new brick has no id yet
  const functionId = isOwn(ref) && ref.name === NEW_PAGE_ID ? '' : brickIdOfRef(ref);
  try {
    const loaded = await ensureAll({
      functionInfo: () => context.queryClient.ensureQueryData(functionInfoQueryOptions(context.backend.functionCatalog, functionId)),
      runtimes: () => context.queryClient.ensureQueryData(runtimesQueryOptions(context.backend.runtimeCatalog, listingOrg(APP_SCOPE), '*', '*')),
    });
    if (loaded.runtimes.length === 0) {
      throw new PageError(t('There is no runtime to run Logic Bricks in.'), 500);
    }
    return { functionInfo: loaded.functionInfo, functionId };
  } catch (error) {
    const [code] = await rpcCodeFromResponse(error);
    if (code === 'NOT_FOUND' || code === 'INVALID_ARGUMENT') {
      throw notFound();
    }
    throw error;
  }
}

// A brick's page: the user's own at /bricks/<name>, a new one at /bricks/_new, a built-in at
// /microquant/<library>/bricks/<module.path>, and another bucket's at /<bucket>/bricks/[<environment>/]<path>,
// such as a source's the user added beside the workspace, or a default source's library's. A
// built-in's page whose library is a default source's redirects there, with its query. A new
// one's kind, such as /bricks/_new?kind=link, starts it from that kind's template.
const brickPage = (path: 'bricks/$' | '$space/bricks/$' | '$owner/$space/bricks/$') =>
  createRoute({
    path,
    getParentRoute: () => withSidebar,
    staticData: { rail: true },
    validateSearch: searchParams<{ loadData: string; kind: NewBrickKind }>({ loadData: aString, kind: (value) => (isNewBrickKind(value) ? value : undefined) }),
    beforeLoad: ({ params, location }) => {
      const to = movedBrickPage(pageRef('bricks', params as PageParams));
      if (to !== undefined) {
        throw redirect({ to, search: location.search, replace: true });
      }
    },
    loader: ({ context, params }) => loadBrick(context, pageRef('bricks', params as PageParams)),
    component: lazyRouteComponent(leavable(() => import('@microquant/app-shell/routes/BrickRoute.tsx'))),
  });

const brick = brickPage('bricks/$');
const bucketBrick = brickPage('$space/bricks/$');
const libraryBrick = brickPage('$owner/$space/bricks/$');

// A published source's dagboards and bricks, under its namespace, a repo's URI on GitHub or
// GitLab: /github.com/<owner>/<repo>/dagboards/<id> and …/bricks/<module.path>, whose parts before
// the page are as many as the repo's path has
const publishedPage = (host: 'github.com' | 'gitlab.com') =>
  createRoute({
    path: `${host}/$`,
    getParentRoute: () => withSidebar,
    staticData: { rail: true },
    validateSearch: searchParams<{ subdag: string; loadData: string }>({ subdag: aName, loadData: aString }),
    search: { middlewares: [savedLayout] },
    loader: async ({ context, params }) => {
      const ref = refOfRoute(`${host}/${encodedPath(params._splat ?? '')}`);
      return ref?.kind === 'dagboard'
        ? { page: 'dagboard' as const, ...(await loadDagboard(context, ref)) }
        : { page: 'brick' as const, ...(await loadBrick(context, ref)) };
    },
    notFoundComponent: () => <PublishedNotFound host={host} />,
    component: lazyRouteComponent(leavable(() => import('./routes/PublishedRoute.tsx'))),
  });

const githubPage = publishedPage('github.com');
const gitlabPage = publishedPage('gitlab.com');

// Studio's paths, which the app had before and which named _private and _root, redirect
// to the pages, with their query: /dashboards, /dashboards/<bucket>/<id> and /functions/<id>,
// where a library's brick was also /functions/<library>/<module.path>
const earlierPage = (path: 'dashboards' | 'dashboards/$bucket/$dashboardId' | 'functions/$', page: (params: Record<string, string>) => string | undefined) =>
  createRoute({
    path,
    getParentRoute: () => withSidebar,
    beforeLoad: ({ params, location }) => {
      const to = page(params as Record<string, string>);
      if (to === undefined) {
        throw notFound();
      }
      throw redirect({ to, search: location.search, replace: true });
    },
  });

const earlierDagboards = earlierPage('dashboards', () => APP_LINKS.dashboards());
const earlierDagboard = earlierPage('dashboards/$bucket/$dashboardId', ({ bucket = '', dashboardId = '' }) =>
  APP_LINKS.storedDashboard(APP_SCOPE.org, bucket, dashboardId));
const earlierBrick = earlierPage('functions/$', ({ _splat = '' }) => {
  try {
    return brickPageOf(brickIdOf(_splat));
  } catch {
    return undefined;
  }
});

// A sample, by its file name, from the gallery, the site's page at /samples/: imported into the workspace, keeping the user's copy if there's one,
// and opened at its dagboard's URL, which replaces this one, so Back doesn't import it again
const sample = createRoute({
  path: 'samples/$file',
  getParentRoute: () => withSidebar,
  loader: async ({ context, params: { file }, preload }) => {
    // Only a visit imports, not a link's preload
    if (preload) {
      return;
    }
    const found = (await context.queryClient.ensureQueryData(samplesQueryOptions)).find((it) => it.file === file);
    if (found === undefined) {
      throw notFound();
    }
    await importSample(context.backend, context.queryClient, found, 'skip');
    trackEvent('Sample opened', { sample: found.file });
    throw redirect({ ...sampleDagboard(found), replace: true });
  },
  errorComponent: SampleError,
});

// Pro & Enterprise, which Learn more opens: the tiers to come, beyond free
const pro = createRoute({
  path: 'pro',
  getParentRoute: () => withSidebar,
  component: lazyRouteComponent(leavable(() => import('./routes/ProRoute.tsx'))),
});

// Learn more's pages, which the shell has: About, the keyboard shortcuts and the third-party
// licences. The docs and microQuant's legal documents are the site's pages.
const learnMore = shellRoutes({ docs: false });

const routeTree = rootRoute.addChildren([
  // The hand-off has no page: it redirects home
  mainLayout.addChildren([
    withSidebar.addChildren([
      index, dagboards, dagboard, bucketDagboard, preview, open, brick, bucketBrick, libraryBrick, githubPage, gitlabPage, sample, pro,
      earlierDagboards, earlierDagboard, earlierBrick, ...learnMore.map((route) => route(withSidebar)),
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
      <ModalsProvider modals={modals} modalProps={{ scrollAreaComponent: ScrollArea.Autosize }}>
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
