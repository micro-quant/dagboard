// Where a request goes. A path at the host's root whose first part starts with an underscore,
// such as Firebase Hosting's reserved pages under /__/, the subscribers' sign-in's /__/auth/
// handler and frame among them, is reserved for the hosting layer: the host, or a proxy that
// stands in front of it and answers its own pages, such as its sign-out, before the host sees them.
// No route or file of the app's starts so, so these go to the network, navigations included: a
// cached index in their place would hide the hosting layer's page, and keep a user signed in that
// asked to sign out. So does a navigation to one of the host's own pages that the
// release names, such as the site's docs, whose files no release lists. Any other navigation in
// the scope gets the release's listed file it names, or its index.

import { isHostPage } from '../protocol.ts';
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

/** The URL of the file a navigation to `url` gets: a file the release lists opens as itself, and every other page is the index. */
export function pageUrl(url: URL, files: ReadonlyMap<string, unknown>, indexUrl: string): string {
  const page = url.origin + url.pathname;
  return files.has(page) ? page : indexUrl;
}
