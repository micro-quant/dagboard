// The public repository's star count, which the welcome shows beside "Open source": one request to
// GitHub's public REST API, which the page's policy allows already, since the app reads public
// repos from it. It sends no cookie or credential, and its answer is kept for the page's life. A
// count that doesn't come, as when GitHub limits the requests or the browser is offline, leaves
// the link without it, and nothing fails. Only the release build asks, so `vite dev` and the
// unit tests make no request but those they fake; and even there, the build's copy of the home
// doesn't (prerendering.ts), nor does a browser under automation, such as a crawler's or the browser
// tests', since the count is for people.
import { useQuery } from '@tanstack/react-query';
import { PRERENDER } from '../prerendering.ts';

/** GitHub's API's address of the repo at `repoUrl`, `https://github.com/<owner>/<repo>`, or undefined for another URL. */
export function repoApiUrl(repoUrl: string): string | undefined {
  const match = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(repoUrl);
  return match === null ? undefined : `https://api.github.com/repos/${match[1]}/${match[2]}`;
}

/** The star count that GitHub's API gives at `apiUrl`, or null for none. */
export async function fetchStars(apiUrl: string, fetcher: typeof fetch = fetch): Promise<number | null> {
  try {
    const answer = await fetcher(apiUrl, { credentials: 'omit' });
    if (!answer.ok) return null;
    const { stargazers_count: stars } = (await answer.json()) as { stargazers_count?: unknown };
    return typeof stars === 'number' && Number.isInteger(stars) && stars >= 0 ? stars : null;
  } catch {
    return null;
  }
}

/** Whether the page asks GitHub for the count: in a release, but not in the build's copy, nor under automation. */
export const asksForStars = (release: unknown = __RELEASE__): boolean =>
  release !== null && !PRERENDER.active && typeof navigator !== 'undefined' && !navigator.webdriver;

/** The repo's star count, once GitHub has given it, or undefined. `asks` says whether to ask. */
export function useGitHubStars(repoUrl: string | undefined, asks: boolean = asksForStars()): number | undefined {
  const apiUrl = repoUrl === undefined ? undefined : repoApiUrl(repoUrl);
  const { data } = useQuery({
    queryKey: ['github-stars', apiUrl],
    queryFn: () => fetchStars(apiUrl!),
    enabled: apiUrl !== undefined && asks,
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
  });
  return data ?? undefined;
}
