// Where a request goes. Firebase Hosting's reserved pages under /__/, such as the subscribers'
// sign-in's /__/auth/ handler and frame, are the host's, never the app's, so they go to the
// network, navigations included. So do the pages of Google's Identity-Aware Proxy, when one stands
// in front of the host, as on a test deployment: its paths under /_gcp_iap/ and any URL whose query
// names a gcp-iap-mode, such as ?gcp-iap-mode=CLEAR_LOGIN_COOKIE, which signs the user out. The
// proxy answers them before the host sees them, so a cached index in their place would keep the
// user signed in. So does a navigation to one of the host's own pages that the
// release names, such as the site's docs, whose files no release lists. Any other navigation in
// the scope gets the release's listed file it names, or its index.

import { isHostPage } from '../protocol.ts';
import type { ScopeNames } from './names.ts';

/** Firebase Hosting's reserved paths, at the host's root, which it serves itself. */
export const RESERVED = '/__/';

/** Whether `url` is one of Firebase Hosting's reserved pages on the app's `origin`. */
export const isReserved = (url: URL, origin: string): boolean => url.origin === origin && url.pathname.startsWith(RESERVED);

/** The path under which Google's Identity-Aware Proxy serves its own pages, at the host's root. */
export const PROXY_PATH = '/_gcp_iap/';

/** The query parameter that asks Google's Identity-Aware Proxy for one of its modes, such as signing out. */
export const PROXY_PARAM = 'gcp-iap-mode';

/** Whether `url` is one of the Identity-Aware Proxy's pages on the app's `origin`, which the proxy answers itself. */
export const isProxyPage = (url: URL, origin: string): boolean =>
  url.origin === origin && (url.pathname.startsWith(PROXY_PATH) || url.searchParams.has(PROXY_PARAM));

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
