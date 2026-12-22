// Where a request goes. A path at the host's root whose first part starts with an underscore,
// such as Firebase Hosting's reserved pages under /__/, the subscribers' sign-in's /__/auth/
// handler and frame among them, is reserved for the hosting layer: the host, or a proxy that
// stands in front of it and answers its own pages, such as its sign-out, before the host sees them.
// No route or file of the app's starts so, so these go to the network, navigations included: a
// cached page in their place would hide the hosting layer's page, and keep a user signed in that
// asked to sign out. So does a navigation to one of the host's own pages that the
// release names, such as the site's docs, whose files no release lists, and one to the scope's root
// in a release whose host has a landing page there. Any other navigation in the scope gets the
// release's listed file it names, or the app's page.

import { INDEX_FILE, isHostPage } from '../protocol.ts';
import type { ScopeNames } from './names.ts';

/** The start of the hosting layer's reserved paths, at the host's root: a first part that starts with an underscore. */
export const RESERVED = '/_';

/** Whether `url` is one of the hosting layer's reserved pages on the app's `origin`, such as Firebase Hosting's under /__/. */
export const isReserved = (url: URL, origin: string): boolean => url.origin === origin && url.pathname.startsWith(RESERVED);

/** Whether `url` is in the Service Worker's `scope`, on its `origin`. */
export const inScope = (url: URL, origin: string, scope: string): boolean => url.origin === origin && url.href.startsWith(scope);

/** Whether a navigation to `url` is to one of the host's own `pages`, which the release names. */
export function isHostNavigation(url: URL, { origin, scopePath }: Pick<ScopeNames, 'origin' | 'scopePath'>, pages: readonly string[] | undefined): boolean {
  return url.origin === origin && url.pathname.startsWith(scopePath) && isHostPage(url.pathname.slice(scopePath.length), pages);
}

/**
 * Whether a navigation to `url` is to the host's landing page, at the root of `scope`, for a release
 * whose page is `appUrl`: where that's the root's own index, the host has no landing page.
 */
export function isLandingNavigation(url: URL, scope: string, appUrl: string): boolean {
  const index = new URL(INDEX_FILE, scope).href;
  const page = url.origin + url.pathname;
  return appUrl !== index && (page === scope || page === index);
}

/** The URL of the file a navigation to `url` gets: a file the release lists opens as itself, and every other page is the app's, `appUrl`. */
export function pageUrl(url: URL, files: ReadonlyMap<string, unknown>, appUrl: string): string {
  const page = url.origin + url.pathname;
  return files.has(page) ? page : appUrl;
}
