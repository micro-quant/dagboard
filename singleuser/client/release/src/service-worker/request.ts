// Where a request goes. Firebase Hosting's reserved pages under /__/, such as the subscribers'
// sign-in's /__/auth/ handler and frame, are the host's, never the app's, so they go to the
// network, navigations included. So does a navigation to one of the host's own pages that the
// release names, such as the site's docs, whose files no release lists. Any other navigation in
// the scope gets the release's listed file it names, or its index.

import { isHostPage } from '../protocol.ts';
import type { ScopeNames } from './names.ts';

/** Firebase Hosting's reserved paths, at the host's root, which it serves itself. */
export const RESERVED = '/__/';

/** Whether `url` is one of Firebase Hosting's reserved pages on the app's `origin`. */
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
