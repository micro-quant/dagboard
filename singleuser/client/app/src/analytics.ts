// Analytics: when the build names a Plausible site (vite/reports.ts), the page
// counts its page views and a few events with Plausible's tracker, from the app's own bundle:
// aggregate counts with no cookie, no storage and no personal data, so no consent banner. A page
// view names the route's pattern, such as /dashboards/:bucket/:dashboardId, never the page's own
// path, which holds the names of the user's dagboards and bricks, nor its query but for the
// parameters that Plausible reads a visit's source from (SOURCE_PARAMS), such as a launch's
// `?ref=` or `utm_source=` link's, and the referrer keeps only its origin. The tracker also counts how long each page was open and how far it was
// scrolled, under that pattern. It sends nothing from localhost, from a browser under automation,
// such as the browser tests', or while localStorage's plausible_ignore is "true". With no site,
// as in dev and the tests, nothing starts and trackEvent() does nothing.
import type { ShellEvents, ShellSlots } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import { init, track, type PlausibleRequestPayload } from '@plausible-analytics/tracker';
import type { AnyRouter } from '@tanstack/react-router';

/**
 * The events the app counts besides page views, with each one's props: the shared shell's, the
 * prompt's Go and an AI linked, which it counts through the shell slots' `track` (shell-slots.ts).
 */
interface AnalyticsEvents extends ShellEvents {
  /** A sample opened from the gallery, the home or its link (router/pages.tsx), by its file name. */
  'Sample opened': { sample: string };
}

/** The page's URL as the analytics name it: the route's pattern under the app's base, on the page's origin. */
let page: string | undefined;

/** How many segments `path` has. */
const segments = (path: string) => path.split('/').filter(Boolean).length;

/** The route's pattern for the router's matches, with :name for each param and * for the rest of a path, or /404. */
export function routePattern(router: AnyRouter): string {
  const { location, matches } = router.state;
  const fullPath = matches.at(-1)?.fullPath ?? '/';
  // A page whose loader found nothing, such as a dagboard the workspace lacks, or a path no route
  // has: the not-found page's route, the splat at the root, or where the router matches the routes
  // the path starts with and leaves the rest unmatched
  if (
    matches.some((match) => match.status === 'notFound') ||
    fullPath === '/$' ||
    segments(matches.at(-1)?.pathname ?? '/') < segments(location.pathname)
  ) {
    return '/404';
  }
  return fullPath.replace(/\$([A-Za-z_]\w*)/g, ':$1').replace(/\/\$$/, '/*');
}

/** The query parameters that Plausible reads a visit's source from, which a page view keeps. */
export const SOURCE_PARAMS = ['ref', 'source', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as const;

/** `search`'s SOURCE_PARAMS, as a query with its `?`, or nothing. */
export function sourceQuery(search: string): string {
  const kept = new URLSearchParams([...new URLSearchParams(search)].filter(([name]) => (SOURCE_PARAMS as readonly string[]).includes(name)));
  const query = kept.toString();
  return query && `?${query}`;
}

/** `pattern`'s URL under the app's base. */
const patternUrl = (pattern: string) => `${location.origin}${import.meta.env.BASE_URL.replace(/\/$/, '')}${pattern}`;

/** The referrer's origin, or nothing for the app's own or none. */
function referrerOrigin(referrer: string | null | undefined): string | null {
  if (!referrer) return null;
  try {
    const { origin } = new URL(referrer);
    return origin === location.origin ? null : origin;
  } catch {
    return null;
  }
}

/** Whatever an event says, it names the page's pattern only, and the referrer's origin. */
const scrub = (payload: PlausibleRequestPayload): PlausibleRequestPayload => ({ ...payload, u: page ?? patternUrl('/'), r: referrerOrigin(payload.r) });

let started = false;

interface AnalyticsOptions {
  /** The Plausible site, which the build names. */
  domain: string;
  /** The app's router, whose pages are counted as they resolve. */
  router: AnyRouter;
}

/**
 * Starts the tracker, once, and counts a page view of `router`'s each time its path changes, until
 * the function it returns is called.
 */
export function startAnalytics({ domain, router }: AnalyticsOptions): () => void {
  if (!started) {
    started = true;
    init({ domain, autoCapturePageviews: false, bindToWindow: false, logging: false, transformRequest: scrub });
  }
  return router.subscribe('onResolved', ({ pathChanged }) => {
    if (!pathChanged) return;
    page = `${patternUrl(routePattern(router))}${sourceQuery(router.state.location.searchStr)}`;
    track('pageview', { url: page });
  });
}

/** Counts `name`, with `props`, on the page's pattern, once the analytics have started. */
export function trackEvent<E extends keyof AnalyticsEvents>(name: E, ...[props]: AnalyticsEvents[E] extends Record<string, never> ? [] : [AnalyticsEvents[E]]) {
  count(name, props);
}

/** Counts one of the shared shell's events, as `trackEvent` does: the shell slots' `track`. */
export const trackShellEvent: NonNullable<ShellSlots['track']> = (name, props) => count(name, Object.keys(props).length > 0 ? props : undefined);

function count(name: string, props: Record<string, string> | undefined) {
  if (!started) return;
  track(name, { url: page ?? patternUrl('/'), ...(props && { props }) });
}
