// The routes of the app's own pages, under the sidebar's layout.
import { leavable } from '@microquant/app-shell/leaving.ts';
import { encodedPath, refOfRoute } from '@microquant/contracts/names';
import NotFoundPage from '@microquant/ui-core/core/utility-pages/NotFoundPage.tsx';
import { isNewBrickKind, type NewBrickKind } from '@microquant/ui-core/functions/brick-draft.ts';
import { createRoute, lazyRouteComponent, notFound, redirect } from '@tanstack/react-router';
import { trackEvent } from '../analytics.ts';
import { HOME_SEGMENT } from '../home-path.ts';
import { SampleError } from '../SampleError.tsx';
import { importSample, sampleDagboard, samplesQueryOptions } from '../samples.ts';
import { movedBrickPage } from '../scope.ts';
import { withSidebar } from './layouts.tsx';
import { loadBrick, loadDagboard, prefetchDagboards } from './loaders.ts';
import { DagboardNotFound, PublishedNotFound } from './not-found.tsx';
import { pageRef, type PageParams } from './page-ref.ts';
import { aName, aString, savedLayout, searchParams, subdagSearch } from './search.ts';

// The welcome while the workspace has no dagboard, else the dagboards. The app opened here shows
// the welcome instead when that's Settings → Home's start page; only the first page counts, so
// going home later shows the dagboards. The root is the site's landing page's (redirects.ts).
export const index = createRoute({
  path: HOME_SEGMENT,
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

export const dagboards = createRoute({
  path: 'dagboards',
  getParentRoute: () => withSidebar,
  loader: prefetchDagboards,
  component: lazyRouteComponent(leavable(() => import('@microquant/app-shell/routes/DagboardsRoute.tsx'))),
});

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

export const dagboard = dagboardPage('dagboards/$dashboardId');
export const bucketDagboard = dagboardPage('$space/dagboards/$dashboardId');

// The preview of a dagboard from outside the app, which runs in its sandbox, and which the
// app holds until the user trusts it or discards it. Nothing of it is stored, so a reload shows there's nothing to preview.
export const preview = createRoute({
  path: 'preview/$dashboardId',
  getParentRoute: () => withSidebar,
  staticData: { rail: true },
  validateSearch: subdagSearch,
  search: { middlewares: [savedLayout] },
  component: lazyRouteComponent(leavable(() => import('../routes/PreviewRoute.tsx'))),
});

// A link that opens a dagboard where it lives, as openLink writes it, /open?src=…: a
// repo's opens in the preview at once, and a folder's once the user chooses it. Its query is the
// link's own, which the page reads as it is.
export const open = createRoute({
  path: 'open',
  getParentRoute: () => withSidebar,
  component: lazyRouteComponent(leavable(() => import('../routes/OpenRoute.tsx'))),
});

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
    // Its own, so it shows under the sidebar's layout rather than the root's, outside it
    notFoundComponent: NotFoundPage,
    component: lazyRouteComponent(leavable(() => import('@microquant/app-shell/routes/BrickRoute.tsx'))),
  });

export const brick = brickPage('bricks/$');
export const bucketBrick = brickPage('$space/bricks/$');
export const libraryBrick = brickPage('$owner/$space/bricks/$');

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
    component: lazyRouteComponent(leavable(() => import('../routes/PublishedRoute.tsx'))),
  });

export const githubPage = publishedPage('github.com');
export const gitlabPage = publishedPage('gitlab.com');

// A sample, by its file name, from the gallery, the site's page at /samples/: imported into the workspace, keeping the user's copy if there's one,
// and opened at its dagboard's URL, which replaces this one, so Back doesn't import it again
export const sample = createRoute({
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

// Any other path, which the app has no page at: the not-found page, under the sidebar's layout as
// every page is. A path no route matches would otherwise show it at the root, outside the layout,
// where nothing says it and the sidebar is gone. Every other route's path is more specific, so
// takes its paths first.
export const unknownPage = createRoute({
  path: '$',
  getParentRoute: () => withSidebar,
  component: NotFoundPage,
});
