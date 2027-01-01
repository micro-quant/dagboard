// Analytics: when the build names a Plausible site (vite/reports.ts), the page
// counts its page views and a few events with Plausible's tracker, from the app's own bundle:
// aggregate counts with no cookie, no storage and no personal data, so no consent banner. A page
// view names the route's pattern, such as /dashboards/:bucket/:dashboardId, never the page's own
// path, which holds the names of the user's dagboards and bricks, nor its query but for the
// parameters that Plausible reads a visit's source from (SOURCE_PARAMS), such as a launch's
// `?ref=` or `utm_source=` link's, and the referrer keeps only its origin. The tracker also counts how long each page was open and how far it was
// scrolled, under that pattern. It sends nothing from localhost, from a browser under automation,
// such as the browser tests', or while localStorage's plausible_ignore is "true". With no site,
// as in dev and the tests, nothing starts and trackEvent() does nothing. An event's props are a
// few fixed words, never what the user wrote or named.
import type { Backend, WorkspaceStorageStatus } from '@microquant/api-core';
import type { ShellEvents, ShellSlots } from '@microquant/ui-core/core/layouts/main-layout/ShellSlots.tsx';
import { init, track, type PlausibleRequestPayload } from '@plausible-analytics/tracker';
import type { AnyRouter } from '@tanstack/react-router';
import { HOME_PATH } from './home-path.ts';

/**
 * The events the app counts besides page views, with each one's props: the shared shell's, such as
 * the prompt's Go, an AI linked, a dagboard computed again after an edit, a conversion imported and
 * a dagboard shared, which it counts through the shell slots' `track` (shell-slots.ts), and the app's own.
 */
interface AnalyticsEvents extends ShellEvents {
  /** A sample opened from the gallery, the home or its link (router/pages.tsx), by its file name. */
  'Sample opened': { sample: string };
  /** A dagboard saved, by where the workspace is kept (`withSaveEvents`). */
  'Dagboard saved': { kind: StorageKind };
  /** A local AI app connected through dagboard.ai's MCP server, once a page (local-ai/local-ai.ts). */
  'MCP connected': Record<string, never>;
  /** An AI app on the internet connected through dagboard.ai's hosted relay, once a page (local-ai/local-ai.ts). */
  'MCP relay connected': Record<string, never>;
}

/** Where the workspace is kept, as the events name it. */
export type StorageKind = 'browser' | 'folder' | 'git' | 'drive' | 'unknown';

/**
 * Where `status` says the workspace is kept: in this browser alone, or there and in a folder on
 * the device, a git repo, on a git host or a folder git keeps, or a cloud drive's folder.
 */
export function storageKind(status: WorkspaceStorageStatus | undefined): StorageKind {
  if (status === undefined) return 'unknown';
  const folder = status.location === 'folder' ? status.folder : undefined;
  if (folder === undefined) return 'browser';
  if (folder.drive !== undefined) return 'drive';
  if (folder.repo !== undefined || folder.history === true || folder.ownGit === true) return 'git';
  return 'folder';
}

/**
 * The backend, whose dagboard saves count as Dagboard saved, by where the workspace is kept, once
 * they've succeeded. The page's saves are the user's, from a dagboard's Save and Duplicate: the
 * assistant's, a conversion's import and a sample's open write in the monoserver, or import a bundle.
 */
export function withSaveEvents<B extends Backend>(backend: B, track: (kind: StorageKind) => void = (kind) => trackEvent('Dagboard saved', { kind })): B {
  const { dagboardRepository, storage } = backend;
  return {
    ...backend,
    dagboardRepository: {
      ...dagboardRepository,
      put: async (...args) => {
        const saved = await dagboardRepository.put(...args);
        void (storage?.status() ?? Promise.resolve(undefined)).then(storageKind, () => 'unknown' as const).then(track);
        return saved;
      },
    },
  };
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
const scrub = (payload: PlausibleRequestPayload): PlausibleRequestPayload => ({ ...payload, u: page ?? patternUrl(HOME_PATH), r: referrerOrigin(payload.r) });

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

/** What follows the events as the app counts them, whether or not the analytics have started. */
const followers = new Set<(name: keyof AnalyticsEvents) => void>();

/**
 * Calls `follow` with each event's name as the app counts it, though the build names no Plausible
 * site, such as for a note after the user's first rerun after an edit. Returns what stops it.
 */
export function followEvents(follow: (name: keyof AnalyticsEvents) => void): () => void {
  followers.add(follow);
  return () => void followers.delete(follow);
}

function count(name: string, props: Record<string, string> | undefined) {
  [...followers].forEach((follow) => follow(name as keyof AnalyticsEvents));
  if (!started) return;
  track(name, { url: page ?? patternUrl(HOME_PATH), ...(props && { props }) });
}
