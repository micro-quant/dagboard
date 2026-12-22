// Which page is open, for the rows and the rail's entries that show the one open selected.
import { useLocation } from '@tanstack/react-router';

/**
 * The router's links to the home say they're the page open (aria-current) only at the home, with any
 * search: by default the home's would on every page, which is under it.
 */
export const HOME_ACTIVE = { exact: true, includeSearch: false };

/** The same for the shell's entries: a link to the root isn't the page open on every page under it. */
export const LINK_ACTIVE = HOME_ACTIVE;

/** Whether a link goes to the page open now. */
export function useIsOpen(): (href: string) => boolean {
  const pathname = useLocation({ select: (location) => location.pathname });
  return (href) => samePage(href, pathname);
}

/** Whether a link's path and the open page's are the same, either of them encoded or not. */
export function samePage(href: string, pathname: string): boolean {
  return decoded(href) === decoded(pathname);
}

/** The path decoded, or as it is when it isn't a valid encoding. */
function decoded(path: string): string {
  try {
    return decodeURI(path);
  } catch {
    return path;
  }
}
